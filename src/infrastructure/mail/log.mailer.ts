import { Logger } from '@nestjs/common';
import { Mailer, type MailMessage } from './mailer.js';

const OUTBOX_LIMIT = 50;

/**
 * Development/test transport: nothing leaves the server. Outside production the
 * message body is logged so links can be followed locally; in production only the
 * recipient and subject are logged, because bodies can carry secrets such as
 * password reset links.
 */
export class LogMailer extends Mailer {
  private readonly logger = new Logger('Mailer');
  /** Most recent messages, newest last. Used by tests and local debugging. */
  readonly outbox: MailMessage[] = [];

  constructor(private readonly logBodies: boolean) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    this.outbox.push(message);
    if (this.outbox.length > OUTBOX_LIMIT) this.outbox.shift();

    if (this.logBodies) {
      this.logger.log(`Email to ${message.to}: ${message.subject}\n${message.text}`);
    } else {
      this.logger.warn(
        `MAIL_TRANSPORT=log: email to ${message.to} ("${message.subject}") was not delivered.`,
      );
    }
  }
}
