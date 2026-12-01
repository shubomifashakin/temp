import { Module } from '@nestjs/common';

import { WebhooksService } from './webhooks.service';
import { WebhooksController } from './webhooks.controller';

import { RedisModule, PolarModule, DatabaseModule } from '../../core';

@Module({
  providers: [WebhooksService],
  controllers: [WebhooksController],
  imports: [DatabaseModule, RedisModule, PolarModule],
})
export class WebhooksModule {}
