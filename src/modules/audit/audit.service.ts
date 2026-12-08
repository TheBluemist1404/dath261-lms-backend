import { BadRequestException, Injectable } from '@nestjs/common';
import type { AuditEntry, Prisma } from '../../generated/prisma/client.js';
import { AuditAction, AuditEntityType } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service.js';
import type {
  AuditEntryItemDto,
  PaginatedAuditEntriesResponseDto,
} from './dto/audit-entry-item.dto.js';
import type { ListAuditEntriesQueryDto } from './dto/list-audit-entries-query.dto.js';

export interface RecordAuditDto {
  actorId: string;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  metadata?: Prisma.InputJsonValue;
}

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;

const auditActorSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  role: true,
} as const;

function displayName(user: { email: string; firstName: string | null; lastName: string | null }) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return name || user.email;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(data: RecordAuditDto, tx?: Prisma.TransactionClient): Promise<AuditEntry> {
    const createData = {
      actorId: data.actorId,
      action: data.action,
      entityType: data.entityType,
      entityId: data.entityId,
      ...(data.metadata !== undefined && {
        metadata: data.metadata,
      }),
    };

    if (tx) {
      return tx.auditEntry.create({
        data: createData,
      });
    }

    return this.prisma.auditEntry.create({
      data: createData,
    });
  }

  async list(query: ListAuditEntriesQueryDto): Promise<PaginatedAuditEntriesResponseDto> {
    const page = query.page ?? DEFAULT_PAGE;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;

    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;

    if (from && to && from > to) {
      throw new BadRequestException('`from` must not be after `to`.');
    }

    const where: Prisma.AuditEntryWhereInput = {};

    if (query.action) where.action = query.action;
    if (query.entityType) where.entityType = query.entityType;
    if (query.entityId) where.entityId = query.entityId;
    if (query.actorId) where.actorId = query.actorId;

    if (from || to) {
      where.createdAt = {
        ...(from && { gte: from }),
        ...(to && { lte: to }),
      };
    }

    if (query.actor) {
      where.actor = {
        OR: [
          { email: { contains: query.actor, mode: 'insensitive' } },
          { firstName: { contains: query.actor, mode: 'insensitive' } },
          { lastName: { contains: query.actor, mode: 'insensitive' } },
        ],
      };
    }

    const [total, entries] = await Promise.all([
      this.prisma.auditEntry.count({ where }),
      this.prisma.auditEntry.findMany({
        where,
        include: { actor: { select: auditActorSelect } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const labels = await this.resolveEntityLabels(entries);

    const items: AuditEntryItemDto[] = entries.map((entry) => ({
      id: entry.id,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      entityLabel: labels.get(`${entry.entityType}:${entry.entityId}`) ?? null,
      metadata: entry.metadata ?? null,
      actor: entry.actor,
      createdAt: entry.createdAt,
    }));

    return { items, page, pageSize, total };
  }

  /** Looks up readable names for the users, courses and blocks on one page of entries. */
  private async resolveEntityLabels(
    entries: Array<{ entityType: AuditEntityType; entityId: string }>,
  ): Promise<Map<string, string>> {
    const idsOf = (type: AuditEntityType) => [
      ...new Set(entries.filter((e) => e.entityType === type).map((e) => e.entityId)),
    ];

    const userIds = idsOf(AuditEntityType.USER);
    const courseIds = idsOf(AuditEntityType.COURSE);
    const blockIds = idsOf(AuditEntityType.COURSE_BLOCK);

    const [users, courses, blocks] = await Promise.all([
      userIds.length
        ? this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, email: true, firstName: true, lastName: true },
          })
        : [],
      courseIds.length
        ? this.prisma.course.findMany({
            where: { id: { in: courseIds } },
            select: { id: true, title: true },
          })
        : [],
      blockIds.length
        ? this.prisma.courseBlock.findMany({
            where: { id: { in: blockIds } },
            select: { id: true, title: true },
          })
        : [],
    ]);

    const labels = new Map<string, string>();
    for (const user of users) labels.set(`${AuditEntityType.USER}:${user.id}`, displayName(user));
    for (const course of courses)
      labels.set(`${AuditEntityType.COURSE}:${course.id}`, course.title);
    for (const block of blocks)
      labels.set(`${AuditEntityType.COURSE_BLOCK}:${block.id}`, block.title);
    return labels;
  }
}
