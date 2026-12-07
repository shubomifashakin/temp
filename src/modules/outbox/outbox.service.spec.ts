/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */

import { Test, TestingModule } from '@nestjs/testing';

import { OutboxService, backoffSeconds } from './outbox.service';

import {
  SqsService,
  MailerService,
  DatabaseService,
  AppConfigService,
} from '../../core';

const mockDatabaseService = {
  $queryRaw: jest.fn(),
  outboxEvent: {
    update: jest.fn(),
    deleteMany: jest.fn(),
  },
  user: {
    findUnique: jest.fn(),
  },
};

const mockSqsService = {
  pushMessage: jest.fn(),
};

const mockMailerService = {
  sendMail: jest.fn(),
};

const mockAppConfigService = {
  NotificationsMail: {
    data: 'notifications@temp.test',
    success: true,
    error: null,
  },
  SupportMail: {
    data: 'support@temp.test',
    success: true,
    error: null,
  },
  InfectedFilesQueueUrl: {
    data: 'https://sqs.test/infected-queue',
    success: true,
    error: null,
  },
};

const makeEvent = (attempts = 0) => ({
  id: 'event-1',
  type: 'file_infected',
  payload: { s3Key: 'uploads/user/malware.exe' },
  attempts,
});

const sqsFailure = {
  success: false,
  error: new Error('sqs unavailable'),
  data: null,
};

describe('OutboxService', () => {
  let service: OutboxService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OutboxService,
        { provide: AppConfigService, useValue: mockAppConfigService },
        { provide: DatabaseService, useValue: mockDatabaseService },
        { provide: SqsService, useValue: mockSqsService },
        { provide: MailerService, useValue: mockMailerService },
      ],
    }).compile();

    service = module.get<OutboxService>(OutboxService);

    jest.clearAllMocks();
  });

  it('should push file_infected events to the infected queue and mark them processed', async () => {
    mockDatabaseService.$queryRaw.mockResolvedValueOnce([makeEvent()]);
    mockSqsService.pushMessage.mockResolvedValueOnce({
      success: true,
      error: null,
      data: null,
    });

    await service.handleOutboxDispatch();

    expect(mockSqsService.pushMessage).toHaveBeenCalledWith({
      queueUrl: mockAppConfigService.InfectedFilesQueueUrl.data,
      message: { s3Key: 'uploads/user/malware.exe' },
    });
    expect(mockDatabaseService.outboxEvent.update).toHaveBeenCalledWith({
      where: { id: 'event-1' },
      data: { processedAt: expect.any(Date), lastError: null },
    });
  });

  it('should record the failure and back off when delivery fails', async () => {
    mockDatabaseService.$queryRaw.mockResolvedValueOnce([makeEvent(2)]);
    mockSqsService.pushMessage.mockResolvedValueOnce(sqsFailure);

    const before = Date.now();
    await service.handleOutboxDispatch();

    const { data } = mockDatabaseService.outboxEvent.update.mock.calls[0][0];

    expect(data.attempts).toBe(3);
    expect(data.lastError).toBe('sqs unavailable');
    expect(data.processedAt).toBeUndefined();
    expect((data.availableAt as Date).getTime()).toBeGreaterThanOrEqual(
      before + backoffSeconds(3) * 1000,
    );
  });

  it('should send the uploads-blocked mail to the user, keyed by the event id', async () => {
    mockDatabaseService.$queryRaw.mockResolvedValueOnce([
      {
        id: 'event-2',
        type: 'mail',
        payload: {
          template: 'uploads_blocked',
          userId: 'user-1',
          blockedUntil: new Date().toISOString(),
        },
        attempts: 0,
      },
    ]);
    mockDatabaseService.user.findUnique.mockResolvedValueOnce({
      email: 'user@temp.test',
      name: 'Ada',
    });
    mockMailerService.sendMail.mockResolvedValueOnce({
      success: true,
      error: null,
      data: null,
    });

    await service.handleOutboxDispatch();

    expect(mockMailerService.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        receiver: 'user@temp.test',
        sender: 'Temp <notifications@temp.test>',
        replyTo: 'Temp Support <support@temp.test>',
        idempotencyKey: 'event-2',
      }),
    );
    expect(mockDatabaseService.outboxEvent.update).toHaveBeenCalledWith({
      where: { id: 'event-2' },
      data: { processedAt: expect.any(Date), lastError: null },
    });
  });

  it('should delete processed events older than 7 days', async () => {
    mockDatabaseService.outboxEvent.deleteMany.mockResolvedValueOnce({
      count: 3,
    });

    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    await service.handleOutboxCleanup();

    const { where, limit } =
      mockDatabaseService.outboxEvent.deleteMany.mock.calls[0][0];

    expect(limit).toBe(1000);
    expect((where.processedAt.lt as Date).getTime()).toBeGreaterThanOrEqual(
      sevenDaysAgo,
    );
  });
});
