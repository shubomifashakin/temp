import { Module } from '@nestjs/common';

import { FilesService } from './files.service';
import { FilesController } from './files.controller';

import {
  S3Module,
  RedisModule,
  HasherModule,
  DatabaseModule,
} from '../../core';

@Module({
  providers: [FilesService],
  controllers: [FilesController],
  imports: [DatabaseModule, RedisModule, S3Module, HasherModule],
})
export class FilesModule {}
