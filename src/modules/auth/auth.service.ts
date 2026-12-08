import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import {
  AccountStatus,
  AuditAction,
  AuditEntityType,
  UserRole,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { UserService } from '../users/user.service.js';
import type { ChangePasswordDto } from './dto/change-password.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import { type RegisterDto, RegisterRole } from './dto/register.dto.js';
import type { AccessTokenPayload } from './types/access-token-payload.type.js';
import type { IssuedAuthTokens } from './types/issued-auth-tokens.type.js';

interface AccessTokenUser {
  id: string;
  role: UserRole;
  email: string;
  firstName: string | null;
  lastName: string | null;
}

const registerRoleMap = {
  [RegisterRole.STUDENT]: UserRole.STUDENT,
  [RegisterRole.LECTURER]: UserRole.LECTURER,
} satisfies Record<RegisterRole, UserRole>;

/**
 * How long a rotated-out refresh token may still be exchanged. A page reload that
 * aborts an in-flight refresh drops the response's new cookie, so the browser's next
 * request still carries the old token. Within this window that token resumes the
 * same session instead of signing the user out.
 */
export const REFRESH_REUSE_WINDOW_MS = 30_000;

@Injectable()
export class AuthService {
  /** Rotated-out token hash -> its successor token, kept for REFRESH_REUSE_WINDOW_MS. */
  private readonly recentRotations = new Map<string, { successor: string; expiresAt: number }>();

  constructor(
    private readonly userService: UserService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async login(dto: LoginDto): Promise<IssuedAuthTokens> {
    const email = dto.email.trim().toLowerCase();
    const password = dto.password;

    const user = await this.userService.getUserByEmailForAuth(email);

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.status === AccountStatus.SUSPENDED) {
      await this.auditService.record({
        actorId: user.id,
        action: AuditAction.SECURITY_EVENT,
        entityType: AuditEntityType.USER,
        entityId: user.id,
        metadata: {
          event: 'SUSPENDED_LOGIN_ATTEMPT',
          email: user.email,
        },
      });

      throw new ForbiddenException('This account has been suspended.');
    }

    const accessToken = await this.generateAccessToken(user);

    const refresh = this.createRefreshToken();

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await this.prisma.authSession.create({
      data: {
        userId: user.id,
        refreshTokenHash: refresh.hash,
        expiresAt,
      },
    });
    return {
      accessToken,
      refreshToken: refresh.token,
      refreshTokenExpiresAt: expiresAt,
    };
  }

  async register(data: RegisterDto) {
    const passwordHash = await bcrypt.hash(data.password, 10);

    const user = await this.userService.createUser({
      email: data.email.trim().toLowerCase(),
      passwordHash,
      role: registerRoleMap[data.role],
      firstName: data.firstName.trim(),
      lastName: data.lastName.trim(),
    });

    return { user };
  }

  /**
   * Changes the signed-in user's password after checking the current one, then
   * signs out every other session. The session behind `refreshToken` (the caller's
   * own refresh cookie, when the browser sent it) stays signed in.
   */
  async changePassword(userId: string, dto: ChangePasswordDto, refreshToken?: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    // 400, not 401: a 401 would make the client treat its session as expired.
    if (!(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
      throw new BadRequestException('Current password is incorrect');
    }

    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('New password must differ from the current password');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    const keepHash = this.currentSessionHash(refreshToken);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });

      const revoked = await tx.authSession.updateMany({
        where: {
          userId,
          revokedAt: null,
          ...(keepHash && { refreshTokenHash: { not: keepHash } }),
        },
        data: { revokedAt: now },
      });

      // A reset link requested before the change must not undo it.
      await tx.passwordResetToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: now },
      });

      await this.auditService.record(
        {
          actorId: userId,
          action: AuditAction.SECURITY_EVENT,
          entityType: AuditEntityType.USER,
          entityId: userId,
          metadata: {
            event: 'PASSWORD_CHANGED',
            otherSessionsRevoked: revoked.count,
          },
        },
        tx,
      );
    });
  }

  /** Hash of the session a refresh cookie currently points at, following a just-made rotation. */
  private currentSessionHash(refreshToken?: string): string | null {
    if (!refreshToken) return null;
    const hash = this.hashRefreshToken(refreshToken);
    const rotation = this.recentRotations.get(hash);
    return rotation && rotation.expiresAt > Date.now()
      ? this.hashRefreshToken(rotation.successor)
      : hash;
  }

  private rememberRotation(oldHash: string, successor: string) {
    const now = Date.now();
    for (const [key, entry] of this.recentRotations) {
      if (entry.expiresAt <= now) this.recentRotations.delete(key);
    }
    this.recentRotations.set(oldHash, { successor, expiresAt: now + REFRESH_REUSE_WINDOW_MS });
  }

  /** Each rotated-out token can be reused once, and only inside the window. */
  private takeRecentRotation(oldHash: string): string | null {
    const entry = this.recentRotations.get(oldHash);
    if (!entry) return null;
    this.recentRotations.delete(oldHash);
    return entry.expiresAt > Date.now() ? entry.successor : null;
  }

  private hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private createRefreshToken() {
    const token = randomBytes(32).toString('base64url');
    return {
      token,
      hash: this.hashRefreshToken(token),
    };
  }

  async generateAccessToken(user: AccessTokenUser): Promise<string> {
    const payload: AccessTokenPayload = {
      sub: user.id,
      role: user.role,
      email: user.email,
      firstName: user.firstName ?? undefined,
      lastName: user.lastName ?? undefined,
    };

    return await this.jwtService.signAsync(payload, {
      secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: '15m',
    });
  }

  async refreshToken(refreshToken: string): Promise<IssuedAuthTokens> {
    if (!refreshToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const hash = this.hashRefreshToken(refreshToken);
    const now = new Date();

    const session = await this.prisma.authSession.findUnique({
      where: {
        refreshTokenHash: hash,
      },
      include: {
        user: {
          select: {
            id: true,
            role: true,
            status: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    if (!session) {
      // A token rotated out moments ago (lost response) continues through its
      // successor; the successor goes through every check below again.
      const successor = this.takeRecentRotation(hash);
      if (successor) {
        return this.refreshToken(successor);
      }
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (session.revokedAt !== null || session.expiresAt <= now) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (session.user.status === AccountStatus.SUSPENDED) {
      await this.prisma.$transaction(async (tx) => {
        await tx.authSession.updateMany({
          where: {
            id: session.id,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
          },
        });

        await this.auditService.record(
          {
            actorId: session.user.id,
            action: AuditAction.SECURITY_EVENT,
            entityType: AuditEntityType.USER,
            entityId: session.user.id,
            metadata: {
              event: 'SUSPENDED_SESSION_REVOKED',
              sessionId: session.id,
            },
          },
          tx,
        );
      });

      throw new ForbiddenException('This account has been suspended.');
    }

    const newToken = this.createRefreshToken();

    const accessToken = await this.generateAccessToken(session.user);

    const rotation = await this.prisma.authSession.updateMany({
      where: {
        id: session.id,
        refreshTokenHash: hash,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        refreshTokenHash: newToken.hash,
      },
    });

    if (rotation.count !== 1) {
      // Another request rotated this token first; follow it if it just did.
      const successor = this.takeRecentRotation(hash);
      if (successor) {
        return this.refreshToken(successor);
      }
      throw new UnauthorizedException('Invalid refresh token');
    }

    this.rememberRotation(hash, newToken.token);

    return {
      accessToken,
      refreshToken: newToken.token,
      refreshTokenExpiresAt: session.expiresAt,
    };
  }

  async logout(refreshToken?: string): Promise<void> {
    if (!refreshToken) {
      return;
    }

    const hash = this.hashRefreshToken(refreshToken);

    const revoked = await this.prisma.authSession.updateMany({
      where: {
        refreshTokenHash: hash,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    // Signing out with a just-rotated token still ends the session it moved to.
    if (revoked.count === 0) {
      const successor = this.takeRecentRotation(hash);
      if (successor) {
        await this.logout(successor);
      }
    }
  }
}
