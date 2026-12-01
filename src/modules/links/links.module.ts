import { Module } from '@nestjs/common';

import { LinksService } from './links.service';
import { LinksController } from './links.controller';

import {
  S3Module,
  HasherModule,
  RedisModule,
  DatabaseModule,
  AppConfigModule,
} from '../../core';

@Module({
  controllers: [LinksController],
  providers: [LinksService],
  imports: [
    S3Module,
    RedisModule,
    HasherModule,
    DatabaseModule,
    AppConfigModule,
  ],
})
export class LinksModule {}
