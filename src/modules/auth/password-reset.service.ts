import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { AccountStatus, AuditAction, AuditEntityType } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service.js';
import { Mailer } from '../../infrastructure/mail/mailer.js';
import { AuditService } from '../audit/audit.service.js';
import { buildPasswordResetEmail } from './password-reset.email.js';

/** How long an emailed reset link works. The frontend copy says 30 minutes. */
export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
/** At most this many reset emails per account per window... */
export const PASSWORD_RESET_MAX_PER_WINDOW = 3;
export const PASSWORD_RESET_WINDOW_MS = 60 * 60 * 1000;
/** ...and never two within this cooldown. */
export const PASSWORD_RESET_COOLDOWN_MS = 60 * 1000;

export const INVALID_RESET_TOKEN_MESSAGE = 'This reset link is invalid or has expired.';

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: Mailer,
    private readonly config: ConfigService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Emails a reset link when the address belongs to an active account. Callers get
   * no signal either way, so the endpoint cannot be used to discover accounts.
   * Delivery is not awaited, so a slow provider does not reveal that an email was sent.
   */
  async requestReset(rawEmail: string): Promise<void> {
    const email = rawEmail.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, firstName: true, status: true },
    });

    if (!user || user.status !== AccountStatus.ACTIVE) {
      return;
    }

    const now = Date.now();
    const recent = await this.prisma.passwordResetToken.findMany({
      where: { userId: user.id, createdAt: { gt: new Date(now - PASSWORD_RESET_WINDOW_MS) } },
      select: { createdAt: true },
      orderBy: { createdAt: 'desc' },
    });

    if (
      recent.length >= PASSWORD_RESET_MAX_PER_WINDOW ||
      (recent[0] && now - recent[0].createdAt.getTime() < PASSWORD_RESET_COOLDOWN_MS)
    ) {
      return;
    }

    const token = randomBytes(32).toString('base64url');

    await this.prisma.$transaction([
      // Only the newest link works.
      this.prisma.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date(now) },
      }),
      this.prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(token),
          createdAt: new Date(now),
          expiresAt: new Date(now + PASSWORD_RESET_TTL_MS),
        },
      }),
    ]);

    const appUrl = this.config.get<string>('APP_URL') ?? 'http://localhost:3000';
    const link = `${appUrl}/reset-password?token=${encodeURIComponent(token)}`;
    const message = buildPasswordResetEmail({
      to: user.email,
      firstName: user.firstName,
      link,
      ttlMinutes: PASSWORD_RESET_TTL_MS / 60_000,
    });

    void this.mailer.send(message).catch((error: unknown) => {
      this.logger.error(
        `Could not send the password reset email for user ${user.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  }

  /**
   * Sets a new password from a reset token. The token works once; every refresh
   * session of the account is revoked so other devices must sign in again.
   */
  async resetPassword(token: string, password: string): Promise<void> {
    const tokenHash = hashToken(token);
    const now = new Date();

    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        usedAt: true,
        expiresAt: true,
        user: { select: { status: true } },
      },
    });

    if (
      !record ||
      record.usedAt !== null ||
      record.expiresAt <= now ||
      record.user.status !== AccountStatus.ACTIVE
    ) {
      throw new BadRequestException(INVALID_RESET_TOKEN_MESSAGE);
    }

    const passwordHash = await bcrypt.hash(password, 10);

    await this.prisma.$transaction(async (tx) => {
      // Claim the token; a concurrent redeem of the same link loses here.
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });

      if (claimed.count !== 1) {
        throw new BadRequestException(INVALID_RESET_TOKEN_MESSAGE);
      }

      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });

      const revoked = await tx.authSession.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: now },
      });

      await tx.passwordResetToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: now },
      });

      await this.auditService.record(
        {
          actorId: record.userId,
          action: AuditAction.SECURITY_EVENT,
          entityType: AuditEntityType.USER,
          entityId: record.userId,
          metadata: { event: 'PASSWORD_RESET', sessionsRevoked: revoked.count },
        },
        tx,
      );
    });
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
