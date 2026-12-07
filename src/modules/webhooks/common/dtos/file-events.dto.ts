import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDate,
  IsEnum,
  IsString,
  IsNotEmpty,
  ValidateNested,
  IsArray,
} from 'class-validator';

export const FileEvents = {
  deleted: 'file:deleted',
} as const;

export type FileEvents = (typeof FileEvents)[keyof typeof FileEvents];

export class FileDeletedEventPayload {
  @ApiProperty({ description: 'the s3 keys of the files', type: [String] })
  @IsArray({ message: 'keys should be an array' })
  @IsString({ each: true, message: 'each key should be a string' })
  keys: string[];

  @ApiProperty({ description: 'the date the file was deleted' })
  @IsDate({ message: 'deletedAt should be a valid date' })
  @Type(() => Date)
  deletedAt: Date;
}

export class FileEventsDto {
  @ApiProperty({
    enum: FileEvents,
    enumName: 'FileEvents',
    example: FileEvents.deleted,
    description: 'The type of event this is',
  })
  @IsEnum(FileEvents, { message: 'invalid event type' })
  type: FileEvents;

  @ApiProperty({
    description: 'The timestamp of the event',
  })
  @IsDate({ message: 'timestamp should be a valid date' })
  @Type(() => Date)
  timestamp: Date;

  @ApiProperty({
    type: FileDeletedEventPayload,
    description: 'The payload data for the event',
  })
  @IsNotEmpty({ message: 'data payload cannot be empty' })
  @ValidateNested()
  @Type(() => FileDeletedEventPayload)
  data: FileDeletedEventPayload;
}
