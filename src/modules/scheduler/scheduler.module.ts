import { Module } from '@nestjs/common';
import { SchedulerService } from './scheduler.service';

import { S3Module, SqsModule, DatabaseModule } from '../../core';

@Module({
  providers: [SchedulerService],
  imports: [DatabaseModule, S3Module, SqsModule],
})
export class SchedulerModule {}
