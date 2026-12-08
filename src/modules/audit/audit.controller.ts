import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { UserRole } from '../../generated/prisma/enums.js';
import { Roles } from '../authorization/roles.decorator.js';
import { RolesGuard } from '../authorization/roles.guard.js';
import { AuditService } from './audit.service.js';
import { PaginatedAuditEntriesResponseDto } from './dto/audit-entry-item.dto.js';
import { ListAuditEntriesQueryDto } from './dto/list-audit-entries-query.dto.js';

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Controller('admin/audit-logs')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @ApiOperation({ summary: 'List and filter audit log entries, newest first' })
  @ApiOkResponse({
    description: 'Paginated audit entries retrieved successfully.',
    type: PaginatedAuditEntriesResponseDto,
  })
  @ApiBadRequestResponse({ description: 'Invalid query parameters, or `from` is after `to`.' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token.' })
  @ApiForbiddenResponse({ description: 'Admin role required.' })
  list(@Query() query: ListAuditEntriesQueryDto) {
    return this.auditService.list(query);
  }
}
