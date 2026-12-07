import { Cron, Interval, CronExpression } from '@nestjs/schedule';
import { Injectable, Logger } from '@nestjs/common';

import { makeError } from '../../common';
import { tracer, markSpanFailed } from '../../telemetry';
import {
  SqsService,
  MailerService,
  DatabaseService,
  AppConfigService,
  uploadsBlockedEmail,
} from '../../core';

import { ClaimedOutboxEvent, MailPayload } from './outbox.types';

const DISPATCH_INTERVAL_MS = 60 * 1000;

const DISPATCH_BATCH_SIZE = 100;

export const MAX_ATTEMPTS = 10;

const CLAIM_LEASE_SECONDS = 10 * 60;

const BASE_BACKOFF_SECONDS = DISPATCH_INTERVAL_MS / 1000;
const MAX_BACKOFF_SECONDS = 2 * 60 * 60;

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 1000;

export function backoffSeconds(attempts: number) {
  return Math.min(
    BASE_BACKOFF_SECONDS * 2 ** Math.max(attempts - 1, 0),
    MAX_BACKOFF_SECONDS,
  );
}

@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);
  private isDispatching = false;

  constructor(
    private readonly sqsService: SqsService,
    private readonly configService: AppConfigService,
    private readonly databaseService: DatabaseService,
    private readonly mailerService: MailerService,
  ) {}

  @Cron(CronExpression.EVERY_2_HOURS, {
    name: 'outbox-cleanup',
    waitForCompletion: true,
  })
  async handleOutboxCleanup() {
    const cutoff = new Date(Date.now() - RETENTION_MS);

    const deleted = await this.databaseService.outboxEvent.deleteMany({
      where: { processedAt: { lt: cutoff } },
      limit: CLEANUP_BATCH_SIZE,
    });

    this.logger.log({
      message: 'Outbox cleanup completed',
      eventsDeleted: deleted.count,
    });
  }

  @Interval(DISPATCH_INTERVAL_MS)
  async handleOutboxDispatch() {
    if (this.isDispatching) return;

    this.isDispatching = true;

    try {
      await tracer.startActiveSpan('outbox.dispatch', async (span) => {
        try {
          const events = await this.claimEvents();

          span.setAttribute('outbox.batch.size', events.length);

          if (!events.length) {
            this.logger.debug('No pending outbox events');

            return;
          }

          let failed = 0;

          for (const event of events) {
            const delivered = await this.processEvent(event);

            if (!delivered) failed++;
          }

          span.setAttribute('outbox.batch.failed', failed);
        } catch (error: unknown) {
          markSpanFailed(span, error);

          throw error;
        } finally {
          span.end();
        }
      });
    } finally {
      this.isDispatching = false;
    }
  }

  private claimEvents() {
    return this.databaseService.$queryRaw<ClaimedOutboxEvent[]>`
      UPDATE outbox_events
      SET available_at = (now() AT TIME ZONE 'UTC') + make_interval(secs => ${CLAIM_LEASE_SECONDS})
      WHERE id IN (
        SELECT id FROM outbox_events
        WHERE processed_at IS NULL
          AND available_at <= (now() AT TIME ZONE 'UTC')
          AND attempts < ${MAX_ATTEMPTS}
        ORDER BY available_at
        LIMIT ${DISPATCH_BATCH_SIZE}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, type::text AS type, payload, attempts
    `;
  }

  private async processEvent(event: ClaimedOutboxEvent): Promise<boolean> {
    return tracer.startActiveSpan('outbox.process', async (span) => {
      span.setAttributes({
        'outbox.event.id': event.id,
        'outbox.event.type': event.type,
        'outbox.event.attempt': event.attempts + 1,
      });

      try {
        await this.dispatch(event);

        await this.databaseService.outboxEvent.update({
          where: { id: event.id },
          data: { processedAt: new Date(), lastError: null },
        });

        return true;
      } catch (error: unknown) {
        markSpanFailed(span, error);

        const err = makeError(error);
        const attempts = event.attempts + 1;
        const exhausted = attempts >= MAX_ATTEMPTS;

        await this.databaseService.outboxEvent.update({
          where: { id: event.id },
          data: {
            attempts,
            lastError: err.message,
            availableAt: new Date(Date.now() + backoffSeconds(attempts) * 1000),
          },
        });

        const log = {
          eventId: event.id,
          type: event.type,
          attempts,
          error: err,
        };

        if (exhausted) {
          this.logger.error({
            ...log,
            message: 'Outbox event failed permanently, no retries left',
          });
        } else {
          this.logger.warn({
            ...log,
            message: 'Outbox event failed, will retry',
          });
        }

        return false;
      } finally {
        span.end();
      }
    });
  }

  private async dispatch(event: ClaimedOutboxEvent) {
    switch (event.type) {
      case 'file_infected':
        return this.pushS3Key(
          event,
          this.configService.InfectedFilesQueueUrl.data,
          'INFECTED_FILES_QUEUE_URL',
        );

      case 'file_deleted':
        return this.pushS3Key(
          event,
          this.configService.FileDeletionQueueUrl.data,
          'FILE_DELETION_QUEUE_URL',
        );

      case 'mail':
        return this.sendMail(event);

      default:
        throw new Error(`Unknown outbox event type: ${event.type as string}`);
    }
  }

  private async pushS3Key(
    event: ClaimedOutboxEvent,
    queueUrl: string | null,
    queueUrlEnv: string,
  ) {
    const s3Key = (event.payload as { s3Key?: unknown } | null)?.s3Key;

    if (typeof s3Key !== 'string') {
      throw new Error(`Invalid ${event.type} payload: missing s3Key`);
    }

    if (!queueUrl) {
      throw new Error(`${queueUrlEnv} not set`);
    }

    const { success, error } = await this.sqsService.pushMessage({
      queueUrl,
      message: { s3Key },
    });

    if (!success) throw error;
  }

  private async sendMail(event: ClaimedOutboxEvent) {
    const payload = event.payload as Partial<MailPayload> | null;

    if (
      payload?.template !== 'uploads_blocked' ||
      typeof payload.userId !== 'string' ||
      typeof payload.blockedUntil !== 'string'
    ) {
      throw new Error('Invalid mail payload');
    }

    const sender = this.configService.NotificationsMail;
    if (!sender.success) throw sender.error;

    const support = this.configService.SupportMail;
    if (!support.success) throw support.error;

    const user = await this.databaseService.user.findUnique({
      where: { id: payload.userId },
      select: { email: true, name: true },
    });

    if (!user) return;

    const { subject, html } = uploadsBlockedEmail({
      name: user.name,
      blockedUntil: new Date(payload.blockedUntil),
      supportMail: support.data,
    });

    const { success, error } = await this.mailerService.sendMail({
      sender: `Temp <${sender.data}>`,
      replyTo: `Temp Support <${support.data}>`,
      receiver: user.email,
      subject,
      html,
      idempotencyKey: event.id,
    });

    if (!success) throw error;
  }
}
