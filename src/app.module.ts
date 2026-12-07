import { Request } from 'express';

import { JwtModule } from '@nestjs/jwt';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import {
  AuthModule,
  UsersModule,
  FilesModule,
  LinksModule,
  HealthModule,
  OutboxModule,
  WebhooksModule,
  SchedulerModule,
  SubscriptionsModule,
} from './modules';

import {
  S3Module,
  SqsModule,
  RedisModule,
  PolarModule,
  LoggerModule,
  RedisService,
  HasherModule,
  DatabaseModule,
  AppConfigModule,
  AppConfigService,
} from './core';

import { validateConfig } from './common';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: false,
      validate: (config) => {
        validateConfig(config);

        return config;
      },
    }),
    JwtModule.registerAsync({
      global: true,
      imports: [AppConfigModule],
      useFactory: (configService: AppConfigService) => {
        return {
          signOptions: {
            expiresIn: '10m',
            algorithm: 'RS256',
          },
          verifyOptions: {
            algorithms: ['RS256'],
          },
          secretOrKeyProvider() {
            return configService.JwtPrivateKey.data!;
          },
          secret: configService.JwtPrivateKey.data!,
          privateKey: configService.JwtPrivateKey.data!,
          publicKey: configService.JwtPublicKey.data!,
        };
      },
      inject: [AppConfigService],
    }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRootAsync({
      imports: [RedisModule],
      inject: [RedisService],
      useFactory: (cache: RedisService) => {
        return {
          throttlers: [
            {
              ttl: 15,
              limit: 30,
              name: 'default',
              blockDuration: 60,
            },
          ],
          errorMessage: 'Too many requests',
          generateKey: (ctx, _, throttlerName) => {
            const req = ctx.switchToHttp().getRequest<Request>();

            const key =
              req?.user?.id ||
              (req.headers['cf-connecting-ip'] as string) ||
              req?.ip ||
              'unknown-ip';

            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
            const route = req.route?.path || req.path;

            return `${throttlerName}:${route}:${key}`.toLowerCase();
          },

          storage: {
            async increment(key, ttl, limit, blockDuration) {
              return await cache.ratelimit(key, ttl, limit, blockDuration);
            },
          },
        };
      },
    }),
    AppConfigModule,
    LoggerModule,
    RedisModule,
    DatabaseModule,
    SqsModule,
    HasherModule,
    PolarModule,
    LinksModule,
    S3Module,
    AuthModule,
    SchedulerModule,
    OutboxModule,
    HealthModule,
    UsersModule,
    WebhooksModule,
    FilesModule,
    SubscriptionsModule,
  ],
  controllers: [],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
