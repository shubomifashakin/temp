import { OutboxEventType } from '../../../generated/prisma/enums';

export type OutboxPayloads = {
  file_infected: { s3Key: string };
  file_deleted: { s3Key: string };
  mail: MailPayload;
};

/** the recipient is resolved at send time, so a deleted account gets no mail */
export type MailPayload = {
  template: 'uploads_blocked';
  userId: string;
  blockedUntil: string;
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
