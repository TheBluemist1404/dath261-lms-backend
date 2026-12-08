import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsDateString, IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { AuditAction, AuditEntityType } from '../../../generated/prisma/enums.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ListAuditEntriesQueryDto {
  @ApiPropertyOptional({ enum: AuditAction, example: AuditAction.ACCOUNT_STATUS_CHANGED })
  @IsOptional()
  @IsEnum(AuditAction)
  action?: AuditAction;

  @ApiPropertyOptional({ enum: AuditEntityType, example: AuditEntityType.USER })
  @IsOptional()
  @IsEnum(AuditEntityType)
  entityType?: AuditEntityType;

  @ApiPropertyOptional({ description: 'Exact id of the affected entity.', example: 'cm123course' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  entityId?: string;

  @ApiPropertyOptional({ description: 'Exact id of the user who performed the action.' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  actorId?: string;

  @ApiPropertyOptional({
    description: "Case-insensitive search across the actor's email, first name, and last name.",
    example: 'admin@',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  actor?: string;

  @ApiPropertyOptional({
    description: 'Only entries created at or after this ISO 8601 date-time.',
    example: '2026-12-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({
    description: 'Only entries created at or before this ISO 8601 date-time.',
    example: '2026-12-31T23:59:59.999Z',
  })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
