/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { Readable } from 'stream';

import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';

import { SchedulerService } from './scheduler.service';

import {
  S3Service,
  SqsService,
  DatabaseService,
  AppConfigService,
} from '../../core';

const mockScanStream = jest.fn();

jest.mock('clamscan', () => {
  return jest.fn().mockImplementation(() => ({
    init: jest.fn().mockResolvedValue(undefined),
    scanStream: mockScanStream,
  }));
});

const mockDatabaseService = {
  $transaction: jest.fn(),
  file: {
    deleteMany: jest.fn(),
    updateMany: jest.fn(),
    findFirst: jest.fn(),
  },
  outboxEvent: {
    create: jest.fn(),
  },
};

const mockS3Service = {
  getObjectStream: jest.fn(),
};

const mockSqsService = {
  receiveMessages: jest.fn(),
  deleteMessage: jest.fn(),
  pushMessage: jest.fn(),
};

const mockAppConfigService = {
  ScanQueueUrl: {
    data: 'https://sqs.test/scan-queue',
    success: true,
    error: null,
  },
  InfectedFilesQueueUrl: {
    data: 'https://sqs.test/infected-queue',
    success: true,
    error: null,
  },
  S3BucketName: { data: 'test-bucket', success: true, error: null },
  FileDeletionQueueUrl: {
    data: 'https://sqs.test/deletion-queue',
    success: true,
    error: null,
  },
  ClamavHost: { data: '127.0.0.1', success: true, error: null },
  ClamavPort: { data: 3310, success: true, error: null },
};

const makeSqsBody = (key: string) =>
  JSON.stringify({ Records: [{ s3: { object: { key } } }] });

const createMockStream = () =>
  new Readable({
    read() {
      this.push(null);
    },
  });

describe('SchedulerService', () => {
  let service: SchedulerService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SchedulerService,
        { provide: AppConfigService, useValue: mockAppConfigService },
        { provide: DatabaseService, useValue: mockDatabaseService },
        { provide: S3Service, useValue: mockS3Service },
        { provide: SqsService, useValue: mockSqsService },
      ],
      imports: [ConfigModule.forRoot()],
    }).compile();

    service = module.get<SchedulerService>(SchedulerService);

    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('metadataCleanup', () => {
    it('should handle metadata cleanup', async () => {
      mockDatabaseService.file.deleteMany.mockResolvedValueOnce({ count: 0 });

      await service.handleMetadataCleanup();
      expect(mockDatabaseService.file.deleteMany).toHaveBeenCalled();
      expect(mockDatabaseService.file.deleteMany).toHaveBeenCalledWith({
        where: {
          status: 'pending',
          createdAt: {
            lt: expect.any(Date),
          },
        },
        limit: 100,
      });
    });
  });

  describe('handleFileScan', () => {
    it('should skip if already scanning', async () => {
      (service as any).isScanning = true;

      await service.handleFileScan();

      expect(mockSqsService.receiveMessages).not.toHaveBeenCalled();
    });

    it('should reset isScanning to false after completion', async () => {
      mockSqsService.receiveMessages.mockResolvedValueOnce({
        success: true,
        data: [],
      });

      await service.handleFileScan();

      expect((service as any).isScanning).toBe(false);
    });

    it('should skip if ScanQueueUrl is not set', async () => {
      const original = mockAppConfigService.ScanQueueUrl;
      mockAppConfigService.ScanQueueUrl = {
        data: null as unknown as string,
        success: false,
        error: null,
      };

      await service.handleFileScan();

      expect(mockSqsService.receiveMessages).not.toHaveBeenCalled();
      mockAppConfigService.ScanQueueUrl = original;
    });

    it('should do nothing when no messages are returned', async () => {
      mockSqsService.receiveMessages.mockResolvedValueOnce({
        success: true,
        data: [],
      });

      await service.handleFileScan();

      expect(mockS3Service.getObjectStream).not.toHaveBeenCalled();
    });

    it('should request up to 5 messages per run', async () => {
      mockSqsService.receiveMessages.mockResolvedValueOnce({
        success: true,
        data: [],
      });

      await service.handleFileScan();

      expect(mockSqsService.receiveMessages).toHaveBeenCalledWith({
        queueUrl: mockAppConfigService.ScanQueueUrl.data,
        maxMessages: 5,
      });
    });

    it('should mark file as safe when clamscan exits with 0', async () => {
      const key = 'uploads/user/image.png';
      mockSqsService.receiveMessages.mockResolvedValueOnce({
        success: true,
        data: [{ body: makeSqsBody(key), receiptHandle: 'rh-1' }],
      });
      mockDatabaseService.file.findFirst.mockResolvedValueOnce({
        s3Key: key,
        status: 'pending',
      });
      mockS3Service.getObjectStream.mockResolvedValueOnce({
        success: true,
        data: createMockStream(),
      });
      mockDatabaseService.file.updateMany.mockResolvedValueOnce({ count: 1 });
      mockSqsService.deleteMessage.mockResolvedValue({ success: true });
      mockScanStream.mockResolvedValueOnce({ isInfected: false });

      await service.handleFileScan();

      expect(mockDatabaseService.file.updateMany).toHaveBeenCalledWith({
        where: { s3Key: key },
        data: { status: 'safe' },
      });
      expect(mockSqsService.deleteMessage).toHaveBeenCalledWith({
        queueUrl: mockAppConfigService.ScanQueueUrl.data,
        receiptHandle: 'rh-1',
      });
    });

    it('should delete file and record a file_infected outbox event in one transaction when infected', async () => {
      const key = 'uploads/user/malware.exe';
      mockSqsService.receiveMessages.mockResolvedValueOnce({
        success: true,
        data: [{ body: makeSqsBody(key), receiptHandle: 'rh-2' }],
      });
      mockDatabaseService.file.findFirst.mockResolvedValueOnce({
        s3Key: key,
        status: 'pending',
      });
      mockS3Service.getObjectStream.mockResolvedValueOnce({
        success: true,
        data: createMockStream(),
      });
      mockDatabaseService.file.deleteMany.mockReturnValueOnce('delete-op');
      mockDatabaseService.outboxEvent.create.mockReturnValueOnce('outbox-op');
      mockDatabaseService.$transaction.mockResolvedValueOnce([]);
      mockSqsService.deleteMessage.mockResolvedValue({ success: true });
      mockScanStream.mockResolvedValueOnce({ isInfected: true });

      await service.handleFileScan();

      expect(mockDatabaseService.file.deleteMany).toHaveBeenCalledWith({
        where: { s3Key: key },
      });
      expect(mockDatabaseService.outboxEvent.create).toHaveBeenCalledWith({
        data: { type: 'file_infected', payload: { s3Key: key } },
      });
      expect(mockDatabaseService.$transaction).toHaveBeenCalledWith([
        'delete-op',
        'outbox-op',
      ]);

      expect(mockSqsService.deleteMessage).toHaveBeenCalledWith({
        queueUrl: mockAppConfigService.ScanQueueUrl.data,
        receiptHandle: 'rh-2',
      });
    });

    it('should not delete the scan message if the infected transaction fails', async () => {
      const key = 'uploads/user/malware.exe';
      mockSqsService.receiveMessages.mockResolvedValueOnce({
        success: true,
        data: [{ body: makeSqsBody(key), receiptHandle: 'rh-6' }],
      });
      mockDatabaseService.file.findFirst.mockResolvedValueOnce({
        s3Key: key,
        status: 'pending',
      });
      mockS3Service.getObjectStream.mockResolvedValueOnce({
        success: true,
        data: createMockStream(),
      });
      mockDatabaseService.$transaction.mockRejectedValueOnce(
        new Error('db down'),
      );
      mockScanStream.mockResolvedValueOnce({ isInfected: true });

      await service.handleFileScan().catch(() => {});

      expect(mockSqsService.deleteMessage).not.toHaveBeenCalled();
    });

    it('should skip and delete message when file is not found in the database', async () => {
      const key = 'uploads/user/ghost.png';
      mockSqsService.receiveMessages.mockResolvedValueOnce({
        success: true,
        data: [{ body: makeSqsBody(key), receiptHandle: 'rh-ghost' }],
      });
      mockDatabaseService.file.findFirst.mockResolvedValueOnce(null);
      mockSqsService.deleteMessage.mockResolvedValue({ success: true });

      await service.handleFileScan();

      expect(mockS3Service.getObjectStream).not.toHaveBeenCalled();
      expect(mockSqsService.deleteMessage).toHaveBeenCalledWith({
        queueUrl: mockAppConfigService.ScanQueueUrl.data,
        receiptHandle: 'rh-ghost',
      });
    });

    it('should discard a message with an invalid body and delete it from the queue', async () => {
      mockSqsService.receiveMessages.mockResolvedValueOnce({
        success: true,
        data: [{ body: 'not-valid-json', receiptHandle: 'rh-3' }],
      });
      mockSqsService.deleteMessage.mockResolvedValue({ success: true });

      await service.handleFileScan();

      expect(mockS3Service.getObjectStream).not.toHaveBeenCalled();
      expect(mockSqsService.deleteMessage).toHaveBeenCalledWith({
        queueUrl: mockAppConfigService.ScanQueueUrl.data,
        receiptHandle: 'rh-3',
      });
    });

    it('should decode URL-encoded S3 keys from SQS messages', async () => {
      const decoded = 'uploads/user/file name with spaces.png';
      const encoded = encodeURIComponent(decoded);
      mockSqsService.receiveMessages.mockResolvedValueOnce({
        success: true,
        data: [{ body: makeSqsBody(encoded), receiptHandle: 'rh-4' }],
      });
      mockDatabaseService.file.findFirst.mockResolvedValueOnce({
        s3Key: decoded,
        status: 'pending',
      });
      mockS3Service.getObjectStream.mockResolvedValueOnce({
        success: true,
        data: createMockStream(),
      });
      mockDatabaseService.file.updateMany.mockResolvedValueOnce({ count: 1 });
      mockSqsService.deleteMessage.mockResolvedValue({ success: true });
      mockScanStream.mockResolvedValueOnce({ isInfected: false });

      await service.handleFileScan();

      expect(mockS3Service.getObjectStream).toHaveBeenCalledWith({
        key: decoded,
        bucket: 'test-bucket',
      });
    });

    it('should process multiple messages sequentially per run', async () => {
      const keys = [
        'uploads/user/a.png',
        'uploads/user/b.png',
        'uploads/user/c.png',
      ];
      mockSqsService.receiveMessages.mockResolvedValueOnce({
        success: true,
        data: keys.map((key, i) => ({
          body: makeSqsBody(key),
          receiptHandle: `rh-${i}`,
        })),
      });
      mockDatabaseService.file.findFirst.mockResolvedValue({
        status: 'pending',
      });
      mockS3Service.getObjectStream.mockResolvedValue({
        success: true,
        data: createMockStream(),
      });
      mockDatabaseService.file.updateMany.mockResolvedValue({ count: 1 });
      mockSqsService.deleteMessage.mockResolvedValue({ success: true });
      mockScanStream.mockResolvedValue({ isInfected: false });

      await service.handleFileScan();

      expect(mockS3Service.getObjectStream).toHaveBeenCalledTimes(3);
      expect(mockSqsService.deleteMessage).toHaveBeenCalledTimes(3);
    });

    it('should reset isScanning to false even if an error occurs', async () => {
      mockSqsService.receiveMessages.mockRejectedValueOnce(
        new Error('SQS failure'),
      );

      await service.handleFileScan().catch(() => {});

      expect((service as any).isScanning).toBe(false);
    });

    it('should skip processing if file is not in pending state', async () => {
      const key = 'uploads/user/already-processed.png';
      mockSqsService.receiveMessages.mockResolvedValueOnce({
        success: true,
        data: [{ body: makeSqsBody(key), receiptHandle: 'rh-5' }],
      });
      mockS3Service.getObjectStream.mockResolvedValueOnce({
        success: true,
        data: createMockStream(),
      });
      mockDatabaseService.file.findFirst.mockResolvedValueOnce({
        s3Key: key,
        status: 'safe',
      });
      mockSqsService.deleteMessage.mockResolvedValue({ success: true });

      await service.handleFileScan();

      expect(mockDatabaseService.file.findFirst).toHaveBeenCalledWith({
        where: { s3Key: key },
      });
      expect(mockS3Service.getObjectStream).not.toHaveBeenCalled();
      expect(mockSqsService.deleteMessage).toHaveBeenCalledWith({
        queueUrl: mockAppConfigService.ScanQueueUrl.data,
        receiptHandle: 'rh-5',
      });
    });
  });
});
