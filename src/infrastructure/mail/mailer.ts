export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Outbound email. Feature code depends on this token only; MailModule picks the
 * transport from MAIL_TRANSPORT (`log` by default; `brevo` or
 * `maileroo` for real delivery).
 */
export abstract class Mailer {
  abstract send(message: MailMessage): Promise<void>;
}
