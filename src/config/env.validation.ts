const NODE_ENV_VALUES = ['development', 'test', 'production'] as const;

type NodeEnvironment = (typeof NODE_ENV_VALUES)[number];

const MAIL_TRANSPORT_VALUES = ['log', 'brevo', 'maileroo'] as const;

type MailTransport = (typeof MAIL_TRANSPORT_VALUES)[number];

function firstOrigin(corsOrigin: string): string {
  const origin = corsOrigin.split(',')[0]?.trim();
  return origin && origin !== '*' ? origin : 'http://localhost:3000';
}

function parseBoolean(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  if (typeof value === 'boolean') {
    return value;
  }

  if (value === 'true') {
    return true;
  }

  if (value === 'false') {
    return false;
  }

  throw new Error('SWAGGER_ENABLED must be either "true" or "false".');
}

export function validateEnvironment(config: Record<string, unknown>): Record<string, unknown> {
  const nodeEnv = (config.NODE_ENV ?? 'development') as NodeEnvironment;

  if (!NODE_ENV_VALUES.includes(nodeEnv)) {
    throw new Error(`NODE_ENV must be one of: ${NODE_ENV_VALUES.join(', ')}.`);
  }

  const port = Number(config.PORT ?? 3001);

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  const corsOrigin = String(config.CORS_ORIGIN ?? 'http://localhost:3000').trim();

  if (!corsOrigin) {
    throw new Error('CORS_ORIGIN must not be empty.');
  }

  const databaseUrl = String(config.DATABASE_URL ?? '').trim();

  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required.');
  }

  const mailTransport = String(config.MAIL_TRANSPORT ?? 'log').trim() || 'log';

  if (!MAIL_TRANSPORT_VALUES.includes(mailTransport as MailTransport)) {
    throw new Error(`MAIL_TRANSPORT must be one of: ${MAIL_TRANSPORT_VALUES.join(', ')}.`);
  }

  const requiredMailKeys: Record<MailTransport, readonly string[]> = {
    log: [],
    brevo: ['BREVO_API_KEY', 'MAIL_FROM_EMAIL'],
    maileroo: ['MAILEROO_API_KEY', 'MAIL_FROM_EMAIL'],
  };

  for (const key of requiredMailKeys[mailTransport as MailTransport]) {
    if (!String(config[key] ?? '').trim()) {
      throw new Error(`${key} is required when MAIL_TRANSPORT=${mailTransport}.`);
    }
  }

  // Links in emails point at the frontend. Defaults to the first CORS origin.
  const appUrl = String(config.APP_URL ?? '').trim() || firstOrigin(corsOrigin);

  return {
    ...config,
    MAIL_TRANSPORT: mailTransport,
    APP_URL: appUrl.replace(/\/+$/, ''),
    NODE_ENV: nodeEnv,
    PORT: port,
    CORS_ORIGIN: corsOrigin,
    DATABASE_URL: databaseUrl,
    SWAGGER_ENABLED: parseBoolean(config.SWAGGER_ENABLED, nodeEnv !== 'production'),
  };
}
