import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';

import { createClient, RedisClientType, SetOptions } from 'redis';

import { makeError } from '../../common/utils';
import { FnResult } from '../../types/common.types';
import { AppConfigService } from '../app-config/app-config.service';

// KEYS[1] strikes, KEYS[2] block; ARGV window, threshold, block seconds
const RECORD_STRIKE_SCRIPT = `
local strikes = redis.call('INCR', KEYS[1])
if strikes == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
if strikes == tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[3])
end
return strikes
`;

@Injectable()
export class RedisService implements OnModuleDestroy, OnModuleInit {
  private readonly client: RedisClientType;
  logger = new Logger(RedisService.name);

  constructor(private readonly configService: AppConfigService) {
    if (!configService.RedisUrl.success) {
      throw new Error('Redis URL not found');
    }

    this.client = createClient({
      name: configService.ServiceName.data!,
      url: configService.RedisUrl.data,
      commandOptions: { timeout: 10000 },
      socket: { keepAliveInitialDelay: 5000 },
      maintNotifications: 'disabled',
      disableOfflineQueue: true,
    });
  }

  async set(
    key: string,
    value: any,
    options?: SetOptions,
  ): Promise<FnResult<null>> {
    try {
      await this.client.set(key, JSON.stringify(value), options);

      return { success: true, data: null, error: null };
    } catch (error) {
      return { success: false, data: null, error: makeError(error) };
    }
  }

  async get<T>(key: string): Promise<FnResult<T | null>> {
    try {
      const result = await this.client.get(key);

      return {
        success: true,
        data: result ? (JSON.parse(result) as T) : null,
        error: null,
      };
    } catch (error) {
      return { success: false, data: null, error: makeError(error) };
    }
  }

  async recordStrike({
    strikesKey,
    blockKey,
    windowSeconds,
    threshold,
    blockSeconds,
  }: {
    strikesKey: string;
    blockKey: string;
    windowSeconds: number;
    threshold: number;
    blockSeconds: number;
  }): Promise<FnResult<{ strikes: number; justBlocked: boolean }>> {
    try {
      const strikes = (await this.client.eval(RECORD_STRIKE_SCRIPT, {
        keys: [strikesKey, blockKey],
        arguments: [
          String(windowSeconds),
          String(threshold),
          String(blockSeconds),
        ],
      })) as number;

      return {
        success: true,
        data: { strikes, justBlocked: strikes === threshold },
        error: null,
      };
    } catch (error) {
      return { success: false, data: null, error: makeError(error) };
    }
  }

  async exists(key: string): Promise<FnResult<boolean>> {
    try {
      const count = await this.client.exists(key);

      return { success: true, data: count > 0, error: null };
    } catch (error) {
      return { success: false, data: null, error: makeError(error) };
    }
  }

  async delete(key: string): Promise<FnResult<null>> {
    try {
      await this.client.del(key);

      return { success: true, data: null, error: null };
    } catch (error) {
      return { success: false, data: null, error: makeError(error) };
    }
  }

  async ratelimit(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
  ): Promise<ThrottlerStorageRecord> {
    try {
      const currentCount = await this.client.incr(key);

      if (currentCount === 1) {
        await this.client.expire(key, ttl);
      }
      const resetTime = Date.now() + ttl * 1000;
      const isBlocked = currentCount > limit;

      if (isBlocked && currentCount === limit + 1) {
        await this.client.expire(key, ttl + blockDuration);
      }

      const obj = {
        totalHits: currentCount,
        isBlocked: currentCount >= limit,
        timeToExpire: resetTime,
        timeToBlockExpire: resetTime + blockDuration * 1000,
      };

      return obj;
    } catch (error: unknown) {
      this.logger.error({
        message: 'Failed to increment rate limit',
        error,
      });
      //dont let redis issues block users from using the app

      return {
        totalHits: 0,
        isBlocked: false,
        timeToExpire: 0,
        timeToBlockExpire: 0,
      };
    }
  }

  async flushAll() {
    try {
      await this.client.flushAll();

      return { success: true, data: null, error: null };
    } catch (error) {
      return { success: false, data: null, error: makeError(error) };
    }
  }

  async onModuleInit() {
    await this.client.connect();

    this.client.on('error', (err: unknown) => {
      this.logger.error({
        message: 'Redis error',
        error: err,
      });
    });
  }

  async onModuleDestroy() {
    try {
      await this.client.quit();
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error: unknown) {
      this.client.destroy();
    }
  }
}
