import { ConflictException, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Workspace, WorkspaceMembership } from '../../generated/prisma/client.js';
import { UserRole, WorkspaceMemberRole, WorkspaceType } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service.js';
import { CollaborationService } from '../collaboration/collaboration.service.js';
import type { WorkspaceResponseDto } from './dto/responses/workspace-response.dto.js';
import { createPersonalWorkspace } from './personal-workspace.js';
import { type WorkspaceAccess, WorkspaceAccessService } from './workspace-access.service.js';

const withCounts = { _count: { select: { pages: true, memberships: true } } } as const;

type WorkspaceWithCounts = Workspace & { _count: { pages: number; memberships: number } };

@Injectable()
export class WorkspacesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(WorkspacesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: WorkspaceAccessService,
    private readonly collaboration: CollaborationService,
  ) {}

  async list(userId: string, archived: boolean): Promise<WorkspaceResponseDto[]> {
    await this.ensurePersonalWorkspace(userId);

    const memberships = await this.prisma.workspaceMembership.findMany({
      where: { userId, workspace: { archivedAt: archived ? { not: null } : null } },
      include: { workspace: { include: withCounts } },
      orderBy: [{ workspace: { type: 'asc' } }, { workspace: { createdAt: 'asc' } }],
    });

    return memberships.map(({ workspace, ...membership }) => toResponse(workspace, membership));
  }

  async create(userId: string, name: string): Promise<WorkspaceResponseDto> {
    const workspace = await this.prisma.workspace.create({
      data: {
        name,
        type: WorkspaceType.COLLABORATIVE,
        createdById: userId,
        memberships: { create: { userId, role: WorkspaceMemberRole.OWNER } },
      },
      include: { ...withCounts, memberships: true },
    });

    return toResponse(workspace, workspace.memberships[0]);
  }

  async get(userId: string, workspaceId: string): Promise<WorkspaceResponseDto> {
    return this.present(await this.access.resolve(userId, workspaceId));
  }

  async rename(userId: string, workspaceId: string, name: string): Promise<WorkspaceResponseDto> {
    const access = await this.access.resolve(userId, workspaceId);
    this.access.assertOwner(access, 'rename');
    this.access.assertWritable(access.workspace);

    await this.prisma.workspace.update({ where: { id: workspaceId }, data: { name } });
    return this.get(userId, workspaceId);
  }

  async archive(userId: string, workspaceId: string): Promise<WorkspaceResponseDto> {
    const access = await this.access.resolve(userId, workspaceId);

    if (access.workspace.type === WorkspaceType.PERSONAL) {
      throw new ConflictException('The personal workspace cannot be archived');
    }
    this.access.assertOwner(access, 'archive');
    if (access.workspace.archivedAt) {
      throw new ConflictException('Workspace is already archived');
    }

    await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: { archivedAt: new Date() },
    });
    this.collaboration.workspaceStateChanged(workspaceId);
    return this.get(userId, workspaceId);
  }

  async restore(userId: string, workspaceId: string): Promise<WorkspaceResponseDto> {
    const access = await this.access.resolve(userId, workspaceId);
    this.access.assertOwner(access, 'restore');
    if (!access.workspace.archivedAt) {
      throw new ConflictException('Workspace is not archived');
    }

    await this.prisma.workspace.update({ where: { id: workspaceId }, data: { archivedAt: null } });
    this.collaboration.workspaceStateChanged(workspaceId);
    return this.get(userId, workspaceId);
  }

  /**
   * Gives every Student and Lecturer who has no personal workspace yet (accounts
   * created before signup started making one) their own. Safe to run on every
   * boot: users who already have one are skipped.
   */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const created = await this.backfillPersonalWorkspaces();
      if (created > 0) {
        this.logger.log(`Created ${created} missing personal workspace(s)`);
      }
    } catch (error) {
      // GET /workspaces still creates it lazily, so a failed backfill must not stop the app.
      this.logger.error('Personal workspace backfill failed', error as Error);
    }
  }

  async backfillPersonalWorkspaces(): Promise<number> {
    const users = await this.prisma.user.findMany({
      where: { defaultWorkspaceId: null, role: { in: [UserRole.STUDENT, UserRole.LECTURER] } },
      select: { id: true },
    });

    let created = 0;
    for (const { id } of users) {
      if (await this.ensurePersonalWorkspace(id)) {
        created += 1;
      }
    }
    return created;
  }

  /**
   * Creates the caller's personal workspace if they still have none (signup
   * normally creates it) and records it as their default. The user row is locked so concurrent first requests cannot
   * create two.
   */
  async ensurePersonalWorkspace(userId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const [user] = await tx.$queryRaw<{ default_workspace_id: string | null }[]>`
        SELECT default_workspace_id FROM users WHERE id = ${userId} FOR UPDATE
      `;

      if (!user || user.default_workspace_id) {
        return false;
      }

      await createPersonalWorkspace(tx, userId);
      return true;
    });
  }

  private async present({ workspace, membership }: WorkspaceAccess) {
    const counts = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspace.id },
      include: withCounts,
    });
    return toResponse(counts, membership);
  }
}

function toResponse(
  workspace: WorkspaceWithCounts,
  membership: WorkspaceMembership,
): WorkspaceResponseDto {
  return {
    id: workspace.id,
    name: workspace.name,
    type: workspace.type,
    currentUserRole: membership.role,
    pageCount: workspace._count.pages,
    memberCount: workspace._count.memberships,
    archivedAt: workspace.archivedAt,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  };
}
