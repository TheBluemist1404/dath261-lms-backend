import { ApiProperty } from '@nestjs/swagger';
import { AuditAction, AuditEntityType, UserRole } from '../../../generated/prisma/enums.js';

export class AuditActorDto {
  @ApiProperty({ example: 'cm123admin' })
  id!: string;

  @ApiProperty({ example: 'admin@example.com' })
  email!: string;

  @ApiProperty({ example: 'Nguyen', nullable: true })
  firstName!: string | null;

  @ApiProperty({ example: 'An', nullable: true })
  lastName!: string | null;

  @ApiProperty({ enum: UserRole, example: UserRole.ADMIN })
  role!: UserRole;
}

export class AuditEntryItemDto {
  @ApiProperty({ example: 'cm123audit' })
  id!: string;

  @ApiProperty({ enum: AuditAction, example: AuditAction.ACCOUNT_STATUS_CHANGED })
  action!: AuditAction;

  @ApiProperty({ enum: AuditEntityType, example: AuditEntityType.USER })
  entityType!: AuditEntityType;

  @ApiProperty({ example: 'cm123user' })
  entityId!: string;

  @ApiProperty({
    description:
      'Readable name of the affected entity (user name or email, course or block title), when it still exists.',
    example: 'student@example.com',
    nullable: true,
    type: String,
  })
  entityLabel!: string | null;

  @ApiProperty({
    description: 'Action-specific details recorded with the entry.',
    example: { from: 'ACTIVE', to: 'SUSPENDED' },
    nullable: true,
    type: Object,
  })
  metadata!: unknown;

  @ApiProperty({ type: AuditActorDto })
  actor!: AuditActorDto;

  @ApiProperty({ example: '2026-12-08T10:00:00.000Z' })
  createdAt!: Date;
}

export class PaginatedAuditEntriesResponseDto {
  @ApiProperty({ type: [AuditEntryItemDto] })
  items!: AuditEntryItemDto[];

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  pageSize!: number;

  @ApiProperty({ example: 125 })
  total!: number;
}
