import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { /*AuditEntry,*/ Prisma } from '../../../generated/prisma/client.js';
import { AuditAction, AuditEntityType, UserRole } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service.js';
import { AuditService } from '../audit.service.js';

describe('AuditService', () => {
  let service: AuditService;

  const mockPrisma = {
    auditEntry: {
      create: vi.fn(),
      count: vi.fn(),
      findMany: vi.fn(),
    },
    user: { findMany: vi.fn() },
    course: { findMany: vi.fn() },
    courseBlock: { findMany: vi.fn() },
  };

  const mockTx = {
    auditEntry: {
      create: vi.fn(),
    },
  };

  const actorId = 'actor-1';
  const entityId = 'course-1';

  const auditData = {
    actorId,
    action: AuditAction.COURSE_CREATED,
    entityType: AuditEntityType.COURSE,
    entityId,
    metadata: {
      source: 'course-service',
    },
  } satisfies {
    actorId: string;
    action: AuditAction;
    entityType: AuditEntityType;
    entityId: string;
    metadata: Prisma.InputJsonValue;
  };

  const auditEntry = {
    id: 'audit-1',
    ...auditData,
    createdAt: new Date(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuditService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile();

    service = moduleRef.get(AuditService);
  });

  it('records an audit entry using the supplied transaction client', async () => {
    mockTx.auditEntry.create.mockResolvedValue(auditEntry);

    const result = await service.record(auditData, mockTx as unknown as Prisma.TransactionClient);

    expect(result).toEqual(auditEntry);

    expect(mockTx.auditEntry.create).toHaveBeenCalledWith({
      data: auditData,
    });

    expect(mockPrisma.auditEntry.create).not.toHaveBeenCalled();
  });

  it('records an audit entry using PrismaService when no transaction is supplied', async () => {
    mockPrisma.auditEntry.create.mockResolvedValue(auditEntry);

    const result = await service.record(auditData);

    expect(result).toEqual(auditEntry);

    expect(mockPrisma.auditEntry.create).toHaveBeenCalledWith({
      data: auditData,
    });

    expect(mockTx.auditEntry.create).not.toHaveBeenCalled();
  });

  it('omits metadata when it is not provided', async () => {
    mockPrisma.auditEntry.create.mockResolvedValue({
      ...auditEntry,
      metadata: null,
    });

    const { metadata: _metadata, ...dataWithoutMetadata } = auditData;

    await service.record(dataWithoutMetadata);

    expect(mockPrisma.auditEntry.create).toHaveBeenCalledWith({
      data: {
        actorId,
        action: AuditAction.COURSE_CREATED,
        entityType: AuditEntityType.COURSE,
        entityId,
      },
    });
  });

  describe('list', () => {
    const actor = {
      id: 'admin-1',
      email: 'admin@example.com',
      firstName: 'Ada',
      lastName: 'Admin',
      role: UserRole.ADMIN,
    };
    const createdAt = new Date('2026-12-08T10:00:00.000Z');

    beforeEach(() => {
      mockPrisma.auditEntry.count.mockResolvedValue(0);
      mockPrisma.auditEntry.findMany.mockResolvedValue([]);
      mockPrisma.user.findMany.mockResolvedValue([]);
      mockPrisma.course.findMany.mockResolvedValue([]);
      mockPrisma.courseBlock.findMany.mockResolvedValue([]);
    });

    it('uses default pagination, newest first, with no filters', async () => {
      await expect(service.list({})).resolves.toEqual({
        items: [],
        page: 1,
        pageSize: 20,
        total: 0,
      });

      expect(mockPrisma.auditEntry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {},
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: 0,
          take: 20,
        }),
      );
      expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
    });

    it('builds the where clause from every filter', async () => {
      await service.list({
        action: AuditAction.ACCOUNT_STATUS_CHANGED,
        entityType: AuditEntityType.USER,
        entityId: 'user-1',
        actorId: 'admin-1',
        actor: 'ada',
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-31T23:59:59.999Z',
        page: 3,
        pageSize: 10,
      });

      const where = {
        action: AuditAction.ACCOUNT_STATUS_CHANGED,
        entityType: AuditEntityType.USER,
        entityId: 'user-1',
        actorId: 'admin-1',
        createdAt: {
          gte: new Date('2026-12-01T00:00:00.000Z'),
          lte: new Date('2026-12-31T23:59:59.999Z'),
        },
        actor: {
          OR: [
            { email: { contains: 'ada', mode: 'insensitive' } },
            { firstName: { contains: 'ada', mode: 'insensitive' } },
            { lastName: { contains: 'ada', mode: 'insensitive' } },
          ],
        },
      };

      expect(mockPrisma.auditEntry.count).toHaveBeenCalledWith({ where });
      expect(mockPrisma.auditEntry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where, skip: 20, take: 10 }),
      );
    });

    it('rejects a range where from is after to', async () => {
      await expect(
        service.list({ from: '2026-12-09T00:00:00.000Z', to: '2026-12-08T00:00:00.000Z' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.auditEntry.findMany).not.toHaveBeenCalled();
    });

    it('maps entries and resolves user, course and block labels in batches', async () => {
      mockPrisma.auditEntry.count.mockResolvedValue(4);
      mockPrisma.auditEntry.findMany.mockResolvedValue([
        {
          id: 'a1',
          actorId: actor.id,
          actor,
          action: AuditAction.ACCOUNT_STATUS_CHANGED,
          entityType: AuditEntityType.USER,
          entityId: 'user-1',
          metadata: { from: 'ACTIVE', to: 'SUSPENDED' },
          createdAt,
        },
        {
          id: 'a2',
          actorId: actor.id,
          actor,
          action: AuditAction.COURSE_CREATED,
          entityType: AuditEntityType.COURSE,
          entityId: 'course-1',
          metadata: null,
          createdAt,
        },
        {
          id: 'a3',
          actorId: actor.id,
          actor,
          action: AuditAction.COURSE_UPDATED,
          entityType: AuditEntityType.COURSE_BLOCK,
          entityId: 'block-1',
          metadata: { courseId: 'course-1' },
          createdAt,
        },
        {
          id: 'a4',
          actorId: actor.id,
          actor,
          action: AuditAction.REPORT_REVIEWED,
          entityType: AuditEntityType.REPORT,
          entityId: 'report-1',
          metadata: { status: 'DISMISSED' },
          createdAt,
        },
      ]);
      mockPrisma.user.findMany.mockResolvedValue([
        { id: 'user-1', email: 'no-name@example.com', firstName: null, lastName: null },
      ]);
      mockPrisma.course.findMany.mockResolvedValue([{ id: 'course-1', title: 'Algorithms' }]);
      mockPrisma.courseBlock.findMany.mockResolvedValue([{ id: 'block-1', title: 'Week 1' }]);

      const result = await service.list({});

      expect(result.total).toBe(4);
      expect(result.items.map((item) => item.entityLabel)).toEqual([
        'no-name@example.com',
        'Algorithms',
        'Week 1',
        null,
      ]);
      expect(result.items[0]).toEqual({
        id: 'a1',
        action: AuditAction.ACCOUNT_STATUS_CHANGED,
        entityType: AuditEntityType.USER,
        entityId: 'user-1',
        entityLabel: 'no-name@example.com',
        metadata: { from: 'ACTIVE', to: 'SUSPENDED' },
        actor,
        createdAt,
      });
      expect(mockPrisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: ['user-1'] } } }),
      );
    });
  });
});
