import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './env.validation.js';

const base = { DATABASE_URL: 'postgresql://x' };

describe('validateEnvironment mail settings', () => {
  it('defaults to the log transport and the first CORS origin as APP_URL', () => {
    const env = validateEnvironment({ ...base, CORS_ORIGIN: 'https://a.test/, https://b.test' });
    expect(env.MAIL_TRANSPORT).toBe('log');
    expect(env.APP_URL).toBe('https://a.test');
  });

  it('uses APP_URL without a trailing slash', () => {
    expect(validateEnvironment({ ...base, APP_URL: 'https://app.test//' }).APP_URL).toBe(
      'https://app.test',
    );
  });

  it('rejects an unknown transport', () => {
    expect(() => validateEnvironment({ ...base, MAIL_TRANSPORT: 'smtp' })).toThrow(
      /MAIL_TRANSPORT/,
    );
  });

  it('requires the Brevo key and sender for MAIL_TRANSPORT=brevo', () => {
    expect(() => validateEnvironment({ ...base, MAIL_TRANSPORT: 'brevo' })).toThrow(
      /BREVO_API_KEY/,
    );
    expect(() =>
      validateEnvironment({ ...base, MAIL_TRANSPORT: 'brevo', BREVO_API_KEY: 'k' }),
    ).toThrow(/MAIL_FROM_EMAIL/);
    expect(
      validateEnvironment({
        ...base,
        MAIL_TRANSPORT: 'brevo',
        BREVO_API_KEY: 'k',
        MAIL_FROM_EMAIL: 'noreply@nodus.test',
      }).MAIL_TRANSPORT,
    ).toBe('brevo');
  });

  it('requires the Maileroo key and sender for MAIL_TRANSPORT=maileroo', () => {
    expect(() => validateEnvironment({ ...base, MAIL_TRANSPORT: 'maileroo' })).toThrow(
      /MAILEROO_API_KEY is required when MAIL_TRANSPORT=maileroo/,
    );
    expect(() =>
      validateEnvironment({ ...base, MAIL_TRANSPORT: 'maileroo', MAILEROO_API_KEY: 'k' }),
    ).toThrow(/MAIL_FROM_EMAIL/);
    expect(
      validateEnvironment({
        ...base,
        MAIL_TRANSPORT: 'maileroo',
        MAILEROO_API_KEY: 'k',
        MAIL_FROM_EMAIL: 'no-reply@mail.nodus.test',
      }).MAIL_TRANSPORT,
    ).toBe('maileroo');
  });
});
