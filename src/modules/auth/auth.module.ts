import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from '../../infrastructure/database/prisma/prisma.module.js';
import { MailModule } from '../../infrastructure/mail/mail.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { UsersModule } from '../users/user.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AuthThrottlerGuard } from './guards/auth-throttler.guard.js';
import { PasswordResetService } from './password-reset.service.js';
import { AccessTokenStrategy } from './strategies/access-token.strategy.js';

@Module({
  imports: [
    ConfigModule,
    UsersModule,
    AuditModule,
    PrismaModule,
    MailModule,
    // Only applied where AuthThrottlerGuard is used; each route sets its own limit.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 15 * 60 * 1000, limit: 10 }]),
    PassportModule.register({
      defaultStrategy: 'access-token',
    }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        signOptions: {
          expiresIn: '15m',
          algorithm: 'HS256',
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, PasswordResetService, AuthThrottlerGuard, AccessTokenStrategy],
  exports: [AuthService],
})
export class AuthModule {}
