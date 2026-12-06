import type { UserRole } from '../../../generated/prisma/client.js';

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  /** Display claims so the client can show who is signed in without another request. */
  email?: string;
  firstName?: string;
  lastName?: string;
}
