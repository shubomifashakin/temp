import { Injectable } from '@nestjs/common';
import { Resend, Attachment } from 'resend';

import { makeError } from '../../common/utils';
import { FnResult } from '../../types/common.types';
import { AppConfigService } from '../app-config/app-config.service';

@Injectable()
export class MailerService {
  private readonly client: Resend;

  constructor(private readonly appConfigService: AppConfigService) {
    const { success, data, error } = appConfigService.ResendApiKey;

    if (!success) {
      throw error;
    }

    this.client = new Resend(data);
  }

  async sendMail({
    receiver,
    sender,
    attachments,
    subject,
    html,
    replyTo,
    idempotencyKey,
  }: {
    receiver: string;
    sender: string;
    html: string;
    subject: string;
    replyTo?: string;
    attachments?: Attachment[];
    idempotencyKey?: string;
  }): Promise<FnResult<null>> {
    try {
      const { error } = await this.client.emails.send(
        { from: sender, to: receiver, replyTo, attachments, html, subject },
        { idempotencyKey },
      );

      if (error) {
        return { success: false, data: null, error: new Error(error.message) };
      }

      return { success: true, data: null, error: null };
    } catch (error) {
      return { success: false, data: null, error: makeError(error) };
    }
  }
}
