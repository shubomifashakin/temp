import { Cron, Interval } from '@nestjs/schedule';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import NodeClam from 'clamscan';
import { Span, SpanStatusCode } from '@opentelemetry/api';

import Stream from 'node:stream';

import {
  S3Service,
  SqsService,
  DatabaseService,
  AppConfigService,
  RedisService,
} from '../../core';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/client';

import { tracer, markSpanFailed } from '../../telemetry';
import { makeUploadBlockKey, makeUploadStrikesKey } from '../../common';
import { makeOutboxEvent } from '../outbox/outbox.types';

import { checkFileType, detectMimeType, MAGIC_BYTES_LENGTH } from './file-type';

const STRIKE_THRESHOLD = 3;
const STRIKE_WINDOW_SECONDS = 24 * 60 * 60;
const UPLOAD_BLOCK_SECONDS = 12 * 60 * 60;

type ScanResult =
  | 'clean'
  | 'infected'
  | 'rejected'
  | 'scan_error'
  | 's3_error'
  | 'config_error'
  | 'invalid_message'
  | 'not_found'
  | 'already_processed';

const FAILED_RESULTS: ReadonlySet<ScanResult> = new Set([
  'scan_error',
  's3_error',
  'config_error',
]);

const METADATA_CLEANUP_BATCH_SIZE = 100;

@Injectable()
export class SchedulerService implements OnModuleInit {
  private readonly logger = new Logger(SchedulerService.name);
  private isScanning = false;
  private readonly clamscan: NodeClam;

  constructor(
    private readonly s3Service: S3Service,
    private readonly sqsService: SqsService,
    private readonly configService: AppConfigService,
    private readonly databaseService: DatabaseService,
    private readonly redisService: RedisService,
  ) {
    if (
      !this.configService.ClamavHost.data ||
      !this.configService.ClamavPort.data
    ) {
      throw new Error('Clamav not configured');
    }

    this.clamscan = new NodeClam();
  }

  async onModuleInit() {
    await this.clamscan.init({
      removeInfected: false,
      clamdscan: {
        host: this.configService.ClamavHost.data!,
        port: this.configService.ClamavPort.data!,
        timeout: 600_000,
        localFallback: false,
        multiscan: true,
      },
      preference: 'clamdscan',
    });
  }

  @Cron('0 0 * * *', { name: 'metadata-cleanup', waitForCompletion: true })
  async handleMetadataCleanup() {
    await tracer.startActiveSpan('metadata_cleanup.run', async (span) => {
      try {
        this.logger.log({ message: 'Starting metadata cleanup task' });

        const files = await this.databaseService.file.deleteMany({
          where: {
            status: 'pending',
            createdAt: {
              lt: new Date(Date.now() - 24 * 60 * 60 * 1000),
            },
          },
          limit: METADATA_CLEANUP_BATCH_SIZE,
        });

        this.logger.log({
          message: 'Metadata cleanup task completed',
          filesDeleted: files.count,
        });

        span.setAttribute('metadata_cleanup.files_deleted', files.count);
        span.setAttribute(
          'metadata_cleanup.limit_reached',
          files.count >= METADATA_CLEANUP_BATCH_SIZE,
        );
      } catch (error: unknown) {
        markSpanFailed(span, error);

        throw error;
      } finally {
        span.end();
      }
    });
  }

  @Interval(5 * 60 * 1000)
  async handleFileScan() {
    if (this.isScanning) return;

    await tracer.startActiveSpan('file_scan.run', async (span) => {
      try {
        this.logger.log({ message: 'Starting file scan task' });

        const scanQueueUrl = this.configService.ScanQueueUrl.data;

        if (!scanQueueUrl) {
          this.logger.error({
            message: 'SCAN_QUEUE_URL not set, skipping scan',
          });

          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: 'SCAN_QUEUE_URL not set',
          });

          return;
        }

        this.isScanning = true;

        const {
          success,
          data: messages,
          error,
        } = await this.sqsService.receiveMessages({
          queueUrl: scanQueueUrl,
          maxMessages: 5,
        });

        if (!success) {
          this.logger.error({
            message: 'Failed to receive messages from scan queue',
            error,
          });

          markSpanFailed(span, error);

          return;
        }

        if (!messages?.length) {
          this.logger.debug({ message: 'No messages to process' });

          span.setAttribute('file_scan.batch.size', 0);

          return;
        }

        span.setAttribute('file_scan.batch.size', messages.length);

        this.logger.log({ message: `Scanning ${messages.length} files` });

        for (const message of messages) {
          await this.processMessage(message, scanQueueUrl);
        }
      } catch (error: unknown) {
        markSpanFailed(span, error);

        throw error;
      } finally {
        this.isScanning = false;
        span.end();
      }
    });
  }

  private async processMessage(
    message: { body: string; receiptHandle: string },
    scanQueueUrl: string,
  ) {
    await tracer.startActiveSpan('file_scan.process', async (span) => {
      try {
        const result = await this.scanMessage(message, scanQueueUrl, span);

        span.setAttribute('file_scan.result', result);

        if (FAILED_RESULTS.has(result)) {
          span.setStatus({ code: SpanStatusCode.ERROR, message: result });
        }
      } catch (error: unknown) {
        span.setAttribute('file_scan.result', 'unexpected_error');

        markSpanFailed(span, error);
        throw error;
      } finally {
        span.end();
      }
    });
  }

  private async scanMessage(
    message: { body: string; receiptHandle: string },
    scanQueueUrl: string,
    span: Span,
  ): Promise<ScanResult> {
    const s3Key = this.extractS3Key(message.body);

    if (!s3Key) {
      this.logger.warn({
        message:
          'Could not extract S3 key from SQS message, invalid message, discarding',
      });

      await this.sqsService.deleteMessage({
        queueUrl: scanQueueUrl,
        receiptHandle: message.receiptHandle,
      });

      return 'invalid_message';
    }

    span.setAttribute('aws.s3.key', s3Key);

    const file = await this.databaseService.file.findFirst({
      where: { s3Key },
    });

    if (!file) {
      this.logger.warn({
        message: 'File does not exist in db, skipping',
        s3Key,
      });

      await this.sqsService.deleteMessage({
        queueUrl: scanQueueUrl,
        receiptHandle: message.receiptHandle,
      });

      return 'not_found';
    }

    if (file.status !== 'pending') {
      this.logger.log({
        message: 'File already processed, skipping',
        s3Key,
        status: file.status,
      });

      await this.sqsService.deleteMessage({
        queueUrl: scanQueueUrl,
        receiptHandle: message.receiptHandle,
      });

      return 'already_processed';
    }

    const bucket = this.configService.S3BucketName.data;
    if (!bucket) {
      this.logger.error({ message: 'S3_BUCKET_NAME not set' });

      return 'config_error';
    }

    // get and verify the actual mimetype of the file
    const verificationResult = await this.verifyFileType({
      userId: file.userId,
      s3Key,
      bucket,
      declaredType: file.contentType,
      receiptHandle: message.receiptHandle,
      scanQueueUrl,
      span,
    });

    if (verificationResult) return verificationResult;

    const { data: stream, error } = await this.s3Service.getObjectStream({
      key: s3Key,
      bucket,
    });

    if (error) {
      this.logger.error({
        message: 'Failed to stream S3 object',
        s3Key,
        error,
      });

      return 's3_error';
    }

    if (!stream) {
      this.logger.warn({ message: 'No stream exists for key', s3Key });

      return 's3_error';
    }

    let infected: boolean;
    try {
      infected = await this.scanStream(stream);
    } catch (error: unknown) {
      this.logger.error({ message: 'ClamAV scan failed', s3Key, error });
      return 'scan_error';
    }

    if (infected) {
      this.logger.warn({ message: 'Infected file detected', s3Key });

      await this.removeFile({
        s3Key,
        userId: file.userId,
        event: 'file_infected',
        strike: true,
      });
    } else {
      await this.databaseService.file.updateMany({
        where: { s3Key },
        data: { status: 'safe' },
      });
    }

    await this.sqsService.deleteMessage({
      queueUrl: scanQueueUrl,
      receiptHandle: message.receiptHandle,
    });

    return infected ? 'infected' : 'clean';
  }

  /** returns a result to stop at, or null if the file should go on to be scanned */
  private async verifyFileType({
    userId,
    s3Key,
    bucket,
    declaredType,
    receiptHandle,
    scanQueueUrl,
    span,
  }: {
    userId: string;
    s3Key: string;
    bucket: string;
    declaredType: string;
    receiptHandle: string;
    scanQueueUrl: string;
    span: Span;
  }): Promise<ScanResult | null> {
    // get the bytes required to detect the mimetype
    const head = await this.s3Service.getObjectHead({
      key: s3Key,
      bucket,
      length: MAGIC_BYTES_LENGTH,
    });

    if (!head.success) {
      this.logger.error({
        message: 'Failed to read S3 object head',
        s3Key,
        error: head.error,
      });

      return 's3_error';
    }

    const detected = await detectMimeType(head.data);
    const typeCheck = checkFileType(declaredType, detected);

    span.setAttribute('file.declared_type', declaredType);
    span.setAttribute('file.detected_type', detected ?? 'unknown');

    // if the file is not allowed, delete it from the db and from s3
    if (!typeCheck.allowed) {
      this.logger.warn({
        message: 'File type not allowed, rejecting',
        s3Key,
        declared: declaredType,
        detected: typeCheck.detected,
      });

      await this.removeFile({
        s3Key,
        userId,
        event: 'file_deleted',
        strike: true,
      });

      await this.sqsService.deleteMessage({
        queueUrl: scanQueueUrl,
        receiptHandle,
      });

      return 'rejected';
    }

    // if the file is allowed and the declared and detected content type match, proceed to scan
    if (typeCheck.contentType === declaredType) return null;

    // if the file is allowed and the declared and detected types dont match, update the metadata with the correct content type
    try {
      await this.databaseService.file.updateMany({
        where: { s3Key },
        data: { contentType: typeCheck.contentType },
      });

      return null;
    } catch (error: unknown) {
      // the user already has a file with this name and the real type
      if (
        error instanceof PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        this.logger.warn({
          message: 'Corrected content type conflicts with an existing file',
          s3Key,
          contentType: typeCheck.contentType,
        });

        // name clash isnt an abuse so it doesnt need a striek
        await this.removeFile({
          s3Key,
          userId,
          event: 'file_deleted',
          strike: false,
        });

        await this.sqsService.deleteMessage({
          queueUrl: scanQueueUrl,
          receiptHandle,
        });

        return 'rejected';
      }

      throw error;
    }
  }

  private async removeFile({
    s3Key,
    userId,
    event,
    strike,
  }: {
    s3Key: string;
    userId: string;
    event: 'file_infected' | 'file_deleted';
    strike: boolean;
  }) {
    const justBlocked = strike && (await this.recordUploadStrike(userId));
    const blockedUntil = new Date(Date.now() + UPLOAD_BLOCK_SECONDS * 1000);

    await this.databaseService.$transaction(async (tx) => {
      await tx.file.deleteMany({ where: { s3Key } });

      await tx.outboxEvent.create({
        data: makeOutboxEvent(event, { s3Key }),
      });

      // TODO: notification for the removed file

      if (justBlocked) {
        await tx.outboxEvent.create({
          data: makeOutboxEvent('mail', {
            template: 'uploads_blocked',
            userId,
            blockedUntil: blockedUntil.toISOString(),
          }),
        });
      }
    });
  }

  private async recordUploadStrike(userId: string): Promise<boolean> {
    const { success, data, error } = await this.redisService.recordStrike({
      strikesKey: makeUploadStrikesKey(userId),
      blockKey: makeUploadBlockKey(userId),
      windowSeconds: STRIKE_WINDOW_SECONDS,
      threshold: STRIKE_THRESHOLD,
      blockSeconds: UPLOAD_BLOCK_SECONDS,
    });

    // don't let a redis outage stop files being removed
    if (!success) {
      this.logger.error({
        message: 'Failed to record upload strike',
        userId,
        error,
      });

      return false;
    }

    if (data.justBlocked) {
      this.logger.warn({ message: 'User blocked from uploading', userId });
    }

    return data.justBlocked;
  }

  private extractS3Key(body: string): string | null {
    try {
      const parsed = JSON.parse(body) as {
        Records?: Array<{ s3?: { object?: { key?: string } } }>;
      };
      const key = parsed.Records?.[0]?.s3?.object?.key;
      return key ? decodeURIComponent(key.replace(/\+/g, ' ')) : null;
    } catch {
      return null;
    }
  }

  /** clamd is reached over a raw socket, which no auto-instrumentation covers. */
  private async scanStream(stream: NodeJS.ReadableStream): Promise<boolean> {
    return tracer.startActiveSpan('clamav.scan', async (span) => {
      try {
        const { isInfected } = await this.clamscan.scanStream(
          stream as Stream.Readable,
        );

        span.setAttribute('clamav.infected', isInfected);

        return isInfected;
      } catch (error: unknown) {
        markSpanFailed(span, error);
        throw error;
      } finally {
        span.end();
      }
    });
  }
}
