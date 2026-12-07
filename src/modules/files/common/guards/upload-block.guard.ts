import {
  Logger,
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Request } from 'express';

import { RedisService } from '../../../../core';
import { makeUploadBlockKey } from '../../../../common';

@Injectable()
export class UploadBlockGuard implements CanActivate {
  private readonly logger = new Logger(UploadBlockGuard.name);

  constructor(private readonly redisService: RedisService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request>();
    const userId = req.user.id;

    const blocked = await this.redisService.exists(makeUploadBlockKey(userId));

    if (!blocked.success) {
      this.logger.error({
        message: 'Failed to check upload block',
        userId,
        error: blocked.error,
      });

      return true;
    }

    if (blocked.data) {
      throw new ForbiddenException(
        'Uploads are paused on your account after repeated unsafe files. Try again later.',
      );
    }

    return true;
  }
}
