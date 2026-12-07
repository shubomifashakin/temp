import { Module } from '@nestjs/common';

import { OutboxService } from './outbox.service';

import { SqsModule, DatabaseModule } from '../../core';

@Module({
  providers: [OutboxService],
  imports: [DatabaseModule, SqsModule],
})
export class OutboxModule {}
