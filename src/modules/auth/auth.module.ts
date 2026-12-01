import { Module } from '@nestjs/common';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

import { DatabaseModule, RedisModule } from '../../core';
import { CliModule } from './cli/cli.module';

@Module({
  providers: [AuthService],
  controllers: [AuthController],
  imports: [DatabaseModule, RedisModule, CliModule],
})
export class AuthModule {}
