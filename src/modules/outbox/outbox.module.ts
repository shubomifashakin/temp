import { Module } from '@nestjs/common';

import { OutboxService } from './outbox.service';

import { SqsModule, DatabaseModule, MailerModule } from '../../core';

@Module({
  providers: [OutboxService],
  imports: [DatabaseModule, SqsModule, MailerModule],
})
export class OutboxModule {}
