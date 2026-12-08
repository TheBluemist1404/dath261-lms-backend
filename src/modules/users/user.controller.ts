import { Body, Controller, Get, Patch } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { UserProfileResponseDto } from './dto/responses/user-profile-response.dto.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { type PublicUser, UserService } from './user.service.js';

function toProfile(user: PublicUser): UserProfileResponseDto {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    status: user.status,
    firstName: user.firstName,
    lastName: user.lastName,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

@ApiTags('Users')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token.' })
@Controller('users')
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Get('me')
  @ApiOperation({ summary: "Get the signed-in user's profile" })
  @ApiOkResponse({ type: UserProfileResponseDto })
  async getMe(@CurrentUser() user: AuthenticatedUser): Promise<UserProfileResponseDto> {
    return toProfile(await this.userService.getUserById(user.userId));
  }

  @Patch('me')
  @ApiOperation({
    summary: "Update the signed-in user's profile",
    description:
      'Changes the first and/or last name. Email and role cannot be changed here. The new name appears in access tokens issued from the next refresh.',
  })
  @ApiOkResponse({ type: UserProfileResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid request body.' })
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<UserProfileResponseDto> {
    return toProfile(await this.userService.updateProfile(user.userId, dto));
  }
}
