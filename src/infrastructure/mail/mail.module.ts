import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BrevoMailer } from './brevo.mailer.js';
import { LogMailer } from './log.mailer.js';
import { Mailer } from './mailer.js';
import { MailerooMailer } from './maileroo.mailer.js';

export function createMailer(config: ConfigService): Mailer {
  const transport = config.get<string>('MAIL_TRANSPORT') ?? 'log';

  if (transport === 'brevo') {
    return new BrevoMailer({
      apiKey: config.getOrThrow<string>('BREVO_API_KEY'),
      fromEmail: config.getOrThrow<string>('MAIL_FROM_EMAIL'),
      fromName: config.get<string>('MAIL_FROM_NAME') ?? 'Nodus',
    });
  }

  if (transport === 'maileroo') {
    return new MailerooMailer({
      apiKey: config.getOrThrow<string>('MAILEROO_API_KEY'),
      fromEmail: config.getOrThrow<string>('MAIL_FROM_EMAIL'),
      fromName: config.get<string>('MAIL_FROM_NAME') ?? 'Nodus',
    });
  }

  return new LogMailer(config.get<string>('NODE_ENV') !== 'production');
}

@Module({
  imports: [ConfigModule],
  providers: [{ provide: Mailer, inject: [ConfigService], useFactory: createMailer }],
  exports: [Mailer],
})
export class MailModule {}
