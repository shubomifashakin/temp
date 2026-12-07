import { ExecutionContext, ForbiddenException } from '@nestjs/common';

import { UploadBlockGuard } from './upload-block.guard';

import { RedisService } from '../../../../core';

const mockRedisService = { exists: jest.fn() };

const ctx = {
  switchToHttp: () => ({
    getRequest: () => ({ user: { id: 'user-1' } }),
  }),
} as unknown as ExecutionContext;

describe('UploadBlockGuard', () => {
  const guard = new UploadBlockGuard(
    mockRedisService as unknown as RedisService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('should refuse uploads while the user is blocked', async () => {
    mockRedisService.exists.mockResolvedValueOnce({
      success: true,
      data: true,
      error: null,
    });

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    expect(mockRedisService.exists).toHaveBeenCalledWith(
      'blocked:upload:user-1',
    );
  });

  it('should allow uploads when redis is unavailable', async () => {
    mockRedisService.exists.mockResolvedValueOnce({
      success: false,
      data: null,
      error: new Error('redis down'),
    });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });
});
