import type { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { BREVO_SEND_URL, BrevoMailer } from './brevo.mailer.js';
import { LogMailer } from './log.mailer.js';
import { createMailer } from './mail.module.js';
import { MAILEROO_SEND_URL, MailerooMailer } from './maileroo.mailer.js';

const message = { to: 'lan@example.com', subject: 'Hi', text: 'secret-link', html: '<p>x</p>' };

function configOf(values: Record<string, string>) {
  return {
    get: (key: string) => values[key],
    getOrThrow: (key: string) => {
      if (!(key in values)) throw new Error(`missing ${key}`);
      return values[key];
    },
  } as unknown as ConfigService;
}

describe('createMailer', () => {
  it('defaults to the log transport', () => {
    expect(createMailer(configOf({}))).toBeInstanceOf(LogMailer);
  });

  it('builds a Brevo mailer when configured', () => {
    const mailer = createMailer(
      configOf({ MAIL_TRANSPORT: 'brevo', BREVO_API_KEY: 'k', MAIL_FROM_EMAIL: 'a@b.c' }),
    );
    expect(mailer).toBeInstanceOf(BrevoMailer);
  });

  it('builds a Maileroo mailer when configured', () => {
    const mailer = createMailer(
      configOf({ MAIL_TRANSPORT: 'maileroo', MAILEROO_API_KEY: 'k', MAIL_FROM_EMAIL: 'a@b.c' }),
    );
    expect(mailer).toBeInstanceOf(MailerooMailer);
  });
});

describe('LogMailer', () => {
  it('keeps sent messages in its outbox', async () => {
    const mailer = new LogMailer(false);
    await mailer.send(message);
    expect(mailer.outbox).toEqual([message]);
  });
});

describe('BrevoMailer', () => {
  it('posts the message to the Brevo API', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 201 }));
    const mailer = new BrevoMailer({
      apiKey: 'key-1',
      fromEmail: 'noreply@nodus.test',
      fromName: 'Nodus',
      fetch: fetchMock as unknown as typeof fetch,
    });

    await mailer.send(message);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(BREVO_SEND_URL);
    expect((init.headers as Record<string, string>)['api-key']).toBe('key-1');
    expect(JSON.parse(init.body as string)).toEqual({
      sender: { email: 'noreply@nodus.test', name: 'Nodus' },
      to: [{ email: 'lan@example.com' }],
      subject: 'Hi',
      textContent: 'secret-link',
      htmlContent: '<p>x</p>',
    });
  });

  it('throws when Brevo rejects the request', async () => {
    const mailer = new BrevoMailer({
      apiKey: 'bad',
      fromEmail: 'noreply@nodus.test',
      fromName: 'Nodus',
      fetch: vi.fn(
        async () => new Response('unauthorized', { status: 401 }),
      ) as unknown as typeof fetch,
    });

    await expect(mailer.send(message)).rejects.toThrow(/401/);
  });
});

describe('MailerooMailer', () => {
  function mailerWith(response: Response) {
    const fetchMock = vi.fn(async () => response);
    const mailer = new MailerooMailer({
      apiKey: 'key-1',
      fromEmail: 'no-reply@mail.nodus.test',
      fromName: 'Nodus',
      fetch: fetchMock as unknown as typeof fetch,
    });
    return { mailer, fetchMock };
  }

  it('posts the message to the Maileroo v2 API', async () => {
    const { mailer, fetchMock } = mailerWith(
      new Response('{"success":true,"message":"queued","data":{"reference_id":"x"}}', {
        status: 200,
      }),
    );

    await mailer.send(message);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(MAILEROO_SEND_URL);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('key-1');
    expect(JSON.parse(init.body as string)).toEqual({
      from: { address: 'no-reply@mail.nodus.test', display_name: 'Nodus' },
      to: [{ address: 'lan@example.com' }],
      subject: 'Hi',
      plain: 'secret-link',
      html: '<p>x</p>',
      tracking: false,
    });
  });

  it('throws when Maileroo rejects the request', async () => {
    const { mailer } = mailerWith(
      new Response('{"success":false,"message":"Invalid API key."}', { status: 401 }),
    );
    await expect(mailer.send(message)).rejects.toThrow(/401.*Invalid API key/);
  });

  it('throws when a 2xx response reports success: false', async () => {
    const { mailer } = mailerWith(
      new Response('{"success":false,"message":"Domain not verified."}', { status: 200 }),
    );
    await expect(mailer.send(message)).rejects.toThrow(/Domain not verified/);
  });
});
