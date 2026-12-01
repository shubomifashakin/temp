import { sdk } from './instrumentation';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { NestExpressApplication } from '@nestjs/platform-express';
import {
  Logger,
  ValidationPipe,
  VersioningType,
  BadRequestException,
} from '@nestjs/common';

import cookieParser from 'cookie-parser';

import { AppModule } from './app.module';
import { AppLogger } from './core/logger/app-logger.service';
import { PrismaClientKnownRequestFilterFilter } from './common/filters/prisma-client-known-request.filter';
import { PrismaClientUnknownRequestFilterFilter } from './common/filters/prisma-client-unknown-request.filter';
import { AppConfigService } from './core/app-config/app-config.service';
import { makeError } from './common/utils';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    bufferLogs: true,
  });

  app.useLogger(app.get(AppLogger));

  const configService = app.get(AppConfigService);
  app.enableCors({
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    credentials: true,
    origin: [
      'http://localhost:3000',
      'http://localhost:3001',
      configService.FrontendUrl.data!,
    ],
  });

  if (configService.NodeEnv.data !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('Temp Api Docs')
      .setDescription('The Temp api documentation')
      .setVersion('1.0')
      .addCookieAuth('access_token')
      .build();

    const documentFactory = () => SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, documentFactory);
  }

  app.use(cookieParser());
  app.set('trust proxy', 1);

  app.enableVersioning({
    defaultVersion: '1',
    type: VersioningType.URI,
  });
  app.setGlobalPrefix('api', { exclude: ['health'] });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      stopAtFirstError: true,
      forbidNonWhitelisted: true,
      exceptionFactory: (errors) => {
        const firstError = errors[0];

        let message = 'Invalid Payload';

        if (firstError?.constraints) {
          message = Object.values(firstError.constraints)[0];
        }

        return new BadRequestException(message);
      },
    }),
  );

  app.useGlobalFilters(
    new PrismaClientKnownRequestFilterFilter(),
    new PrismaClientUnknownRequestFilterFilter(),
  );

  const shutdown = (signal: NodeJS.Signals) => {
    void (async () => {
      const logger = new Logger('Shutdown');

      logger.log({ message: 'Shutting down', signal });

      try {
        await app.close();
      } catch (error) {
        logger.error({
          message: 'Failed to close the app cleanly',
          error: makeError(error),
        });
      }

      try {
        await sdk.shutdown();
      } catch (error) {
        logger.error({
          message: 'Failed to flush telemetry',
          error: makeError(error),
        });
      }

      process.kill(process.pid, signal);
    })();
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  await app.listen(3000);
}
void bootstrap();
