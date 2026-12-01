import { Module } from '@nestjs/common';
import { CliController } from './cli.controller';
import { CliService } from './cli.service';

import { RedisModule, DatabaseModule } from '../../../core';

@Module({
  providers: [CliService],
  controllers: [CliController],
  imports: [DatabaseModule, RedisModule],
})
export class CliModule {}
