import { Module } from '@nestjs/common';

import { SubscriptionsService } from './subscriptions.service';
import { SubscriptionsController } from './subscriptions.controller';

import { RedisModule, PolarModule, DatabaseModule } from '../../core';

@Module({
  providers: [SubscriptionsService],
  controllers: [SubscriptionsController],
  imports: [DatabaseModule, PolarModule, RedisModule],
})
export class SubscriptionsModule {}
