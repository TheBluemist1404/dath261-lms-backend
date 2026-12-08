import { Mailer, type MailMessage } from './mailer.js';

export const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';

export interface BrevoMailerOptions {
  apiKey: string;
  fromEmail: string;
  fromName: string;
  fetch?: typeof fetch;
}

/**
 * Brevo transactional email over HTTPS. HTTP rather than SMTP because Render's
 * free web services block outbound SMTP ports.
 */
export class BrevoMailer extends Mailer {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: BrevoMailerOptions) {
    super();
    this.fetchImpl = options.fetch ?? fetch;
  }

  async send(message: MailMessage): Promise<void> {
    const response = await this.fetchImpl(BREVO_SEND_URL, {
      method: 'POST',
      headers: {
        'api-key': this.options.apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: this.options.fromEmail, name: this.options.fromName },
        to: [{ email: message.to }],
        subject: message.subject,
        textContent: message.text,
        htmlContent: message.html,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Brevo rejected the email (${response.status}): ${detail.slice(0, 300)}`);
    }
  }
}
