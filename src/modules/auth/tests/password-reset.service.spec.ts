import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('bcrypt', () => ({ hash: vi.fn(async () => 'new-hash') }));

import type { ConfigService } from '@nestjs/config';
import { AccountStatus, AuditAction } from '../../../generated/prisma/enums.js';
import type { PrismaService } from '../../../infrastructure/database/prisma/prisma.service.js';
import type { Mailer } from '../../../infrastructure/mail/mailer.js';
import type { AuditService } from '../../audit/audit.service.js';
import {
  INVALID_RESET_TOKEN_MESSAGE,
  PASSWORD_RESET_COOLDOWN_MS,
  PASSWORD_RESET_TTL_MS,
  PasswordResetService,
} from '../password-reset.service.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

describe('PasswordResetService', () => {
  const now = new Date('2026-12-08T12:00:00Z');

  const tx = {
    passwordResetToken: { updateMany: vi.fn() },
    user: { update: vi.fn() },
    authSession: { updateMany: vi.fn() },
  };

  const prisma = {
    user: { findUnique: vi.fn() },
    passwordResetToken: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn((args: unknown) => ({ op: 'invalidate', args })),
      create: vi.fn((args: unknown) => ({ op: 'create', args })),
    },
    $transaction: vi.fn(),
  };
  const mailer = { send: vi.fn() };
  const config = {
    get: vi.fn((key: string) => (key === 'APP_URL' ? 'https://app.test' : undefined)),
  };
  const audit = { record: vi.fn() };

  let service: PasswordResetService;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation(async (arg: unknown) =>
      typeof arg === 'function' ? arg(tx) : arg,
    );
    mailer.send.mockResolvedValue(undefined);
    service = new PasswordResetService(
      prisma as unknown as PrismaService,
      mailer as unknown as Mailer,
      config as unknown as ConfigService,
      audit as unknown as AuditService,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('requestReset', () => {
    const activeUser = {
      id: 'user-1',
      email: 'lan@example.com',
      firstName: 'Lan',
      status: AccountStatus.ACTIVE,
    };

    it('stores only the token hash and emails a link with the raw token', async () => {
      prisma.user.findUnique.mockResolvedValue(activeUser);
      prisma.passwordResetToken.findMany.mockResolvedValue([]);

      await service.requestReset('  Lan@Example.com ');

      expect(prisma.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { email: 'lan@example.com' } }),
      );
      expect(prisma.passwordResetToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', usedAt: null },
        data: { usedAt: now },
      });

      const created = prisma.passwordResetToken.create.mock.calls[0][0] as {
        data: { tokenHash: string; createdAt: Date; expiresAt: Date };
      };
      expect(created.data.createdAt).toEqual(now);
      expect(created.data.expiresAt).toEqual(new Date(now.getTime() + PASSWORD_RESET_TTL_MS));

      const message = mailer.send.mock.calls[0][0];
      expect(message.to).toBe('lan@example.com');
      const link = /https:\/\/app\.test\/reset-password\?token=\S+/.exec(message.text);
      const token = link ? (new URL(link[0]).searchParams.get('token') ?? '') : '';
      expect(token.length).toBeGreaterThanOrEqual(43);
      expect(created.data.tokenHash).toBe(sha256(token));
      expect(created.data.tokenHash).not.toContain(token);
      expect(message.html).toContain(token);
    });

    it.each([
      ['an unknown email', null],
      ['a suspended account', { ...activeUser, status: AccountStatus.SUSPENDED }],
    ])('does nothing for %s', async (_label, user) => {
      prisma.user.findUnique.mockResolvedValue(user);

      await expect(service.requestReset('lan@example.com')).resolves.toBeUndefined();

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(mailer.send).not.toHaveBeenCalled();
    });

    it('skips a second email inside the cooldown', async () => {
      prisma.user.findUnique.mockResolvedValue(activeUser);
      prisma.passwordResetToken.findMany.mockResolvedValue([
        { createdAt: new Date(now.getTime() - PASSWORD_RESET_COOLDOWN_MS + 1000) },
      ]);

      await service.requestReset('lan@example.com');

      expect(mailer.send).not.toHaveBeenCalled();
    });

    it('skips once the hourly limit is reached', async () => {
      prisma.user.findUnique.mockResolvedValue(activeUser);
      prisma.passwordResetToken.findMany.mockResolvedValue([
        { createdAt: new Date(now.getTime() - 10 * 60_000) },
        { createdAt: new Date(now.getTime() - 20 * 60_000) },
        { createdAt: new Date(now.getTime() - 30 * 60_000) },
      ]);

      await service.requestReset('lan@example.com');

      expect(mailer.send).not.toHaveBeenCalled();
    });

    it('does not fail the request when delivery fails', async () => {
      prisma.user.findUnique.mockResolvedValue(activeUser);
      prisma.passwordResetToken.findMany.mockResolvedValue([]);
      mailer.send.mockRejectedValue(new Error('provider down'));

      await expect(service.requestReset('lan@example.com')).resolves.toBeUndefined();
    });
  });

  describe('resetPassword', () => {
    const validRecord = {
      id: 'token-1',
      userId: 'user-1',
      usedAt: null,
      expiresAt: new Date(now.getTime() + 60_000),
      user: { status: AccountStatus.ACTIVE },
    };

    it('sets the password, burns the token, revokes sessions and audits', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue(validRecord);
      tx.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });
      tx.authSession.updateMany.mockResolvedValue({ count: 2 });

      await service.resetPassword('raw-token', 'new-password');

      expect(prisma.passwordResetToken.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { tokenHash: sha256('raw-token') } }),
      );
      expect(tx.passwordResetToken.updateMany).toHaveBeenNthCalledWith(1, {
        where: { id: 'token-1', usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      expect(tx.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { passwordHash: 'new-hash' },
      });
      expect(tx.authSession.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', revokedAt: null },
        data: { revokedAt: now },
      });
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.SECURITY_EVENT,
          metadata: { event: 'PASSWORD_RESET', sessionsRevoked: 2 },
        }),
        tx,
      );
    });

    it.each([
      ['unknown', null],
      ['used', { ...validRecord, usedAt: new Date(now.getTime() - 1000) }],
      ['expired', { ...validRecord, expiresAt: new Date(now.getTime() - 1) }],
      ['for a suspended account', { ...validRecord, user: { status: AccountStatus.SUSPENDED } }],
    ])('rejects a token that is %s', async (_label, record) => {
      prisma.passwordResetToken.findUnique.mockResolvedValue(record);

      await expect(service.resetPassword('raw-token', 'new-password')).rejects.toThrow(
        new BadRequestException(INVALID_RESET_TOKEN_MESSAGE),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects when a concurrent request claimed the token first', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue(validRecord);
      tx.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.resetPassword('raw-token', 'new-password')).rejects.toThrow(
        INVALID_RESET_TOKEN_MESSAGE,
      );
      expect(tx.user.update).not.toHaveBeenCalled();
    });
  });
});
