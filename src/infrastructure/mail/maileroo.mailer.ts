import { Mailer, type MailMessage } from './mailer.js';

export const MAILEROO_SEND_URL = 'https://smtp.maileroo.com/api/v2/emails';

export interface MailerooMailerOptions {
  apiKey: string;
  fromEmail: string;
  fromName: string;
  fetch?: typeof fetch;
}

/**
 * Maileroo email sending API (v2) over HTTPS, so it works on Render's free tier,
 * which blocks outbound SMTP ports. The sender must be on a domain verified in
 * Maileroo, and the key is that domain's sending key.
 */
export class MailerooMailer extends Mailer {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: MailerooMailerOptions) {
    super();
    this.fetchImpl = options.fetch ?? fetch;
  }

  async send(message: MailMessage): Promise<void> {
    const response = await this.fetchImpl(MAILEROO_SEND_URL, {
      method: 'POST',
      headers: {
        'x-api-key': this.options.apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        from: { address: this.options.fromEmail, display_name: this.options.fromName },
        to: [{ address: message.to }],
        subject: message.subject,
        plain: message.text,
        html: message.html,
        // Reset links must reach the user unchanged, so no click-tracking redirects.
        tracking: false,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const detail = await response.text().catch(() => '');
    let accepted = response.ok;
    if (accepted) {
      try {
        accepted = (JSON.parse(detail) as { success?: unknown }).success !== false;
      } catch {
        // A 2xx without a JSON body still means the email was accepted.
      }
    }

    if (!accepted) {
      throw new Error(`Maileroo rejected the email (${response.status}): ${detail.slice(0, 300)}`);
    }
  }
}
