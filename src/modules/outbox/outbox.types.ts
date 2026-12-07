import { OutboxEventType } from '../../../generated/prisma/enums';

export type OutboxPayloads = {
  file_infected: { s3Key: string };
  file_deleted: { s3Key: string };
};

export type ClaimedOutboxEvent = {
  id: string;
  type: OutboxEventType;
  payload: unknown;
  attempts: number;
};

export function makeOutboxEvent<T extends OutboxEventType>(
  type: T,
  payload: OutboxPayloads[T],
) {
  return { type, payload };
}
