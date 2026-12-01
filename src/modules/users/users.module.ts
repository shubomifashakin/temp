import { Module } from '@nestjs/common';

import { UsersService } from './users.service';
import { UsersController } from './users.controller';

import { RedisModule, DatabaseModule } from '../../core';

@Module({
  providers: [UsersService],
  controllers: [UsersController],
  imports: [DatabaseModule, RedisModule],
})
export class UsersModule {}
