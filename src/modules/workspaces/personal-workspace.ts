import type { Prisma } from '../../generated/prisma/client.js';
import { WorkspaceMemberRole, WorkspaceType } from '../../generated/prisma/enums.js';

export const PERSONAL_WORKSPACE_NAME = 'My personal workspace';

/**
 * Creates a user's personal workspace, owned by them, and records it as their
 * default. Callers run it inside a transaction that already holds the user row.
 */
export async function createPersonalWorkspace(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  const workspace = await tx.workspace.create({
    data: {
      name: PERSONAL_WORKSPACE_NAME,
      type: WorkspaceType.PERSONAL,
      createdById: userId,
      memberships: { create: { userId, role: WorkspaceMemberRole.OWNER } },
    },
  });

  await tx.user.update({ where: { id: userId }, data: { defaultWorkspaceId: workspace.id } });
}
