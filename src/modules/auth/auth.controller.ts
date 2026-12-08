import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { CurrentUser } from './decorators/current-user.decorator.js';
import { Public } from './decorators/public.decorator.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { AuthTokenResponseDto } from './dto/responses/auth-token-response.dto.js';
import { ForgotPasswordResponseDto } from './dto/responses/forgot-password-response.dto.js';
import { RegisterResponseDto } from './dto/responses/register-response.dto.js';
import { AuthThrottlerGuard } from './guards/auth-throttler.guard.js';
import { PasswordResetService } from './password-reset.service.js';
import type { AuthenticatedUser } from './types/authenticated-user.type.js';
import type { IssuedAuthTokens } from './types/issued-auth-tokens.type.js';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export const FORGOT_PASSWORD_MESSAGE =
  'If an account exists for that email, a password reset link is on its way.';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly passwordResetService: PasswordResetService,
    private readonly configService: ConfigService,
  ) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Register a new account',
    description:
      'Creates a Student or Lecturer account. Public registration cannot create an Admin account.',
  })
  @ApiCreatedResponse({
    description: 'Account successfully created.',
    type: RegisterResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Invalid request body.',
  })
  @ApiConflictResponse({
    description: 'An account with this email already exists.',
  })
  async register(@Body() dto: RegisterDto): Promise<RegisterResponseDto> {
    const { user } = await this.authService.register(dto);
    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status,
        firstName: user.firstName,
        lastName: user.lastName,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Log in',
    description:
      'Authenticates a user, returns an access token and sets a refresh token in an HttpOnly cookie.',
  })
  @ApiOkResponse({
    description:
      'Login successful. The refresh token is sent through Set-Cookie, not in the response body.',
    type: AuthTokenResponseDto,
    headers: {
      'Set-Cookie': {
        description: 'Sets the refresh_token cookie.',
        schema: { type: 'string' },
      },
    },
  })
  @ApiBadRequestResponse({
    description: 'Invalid request body.',
  })
  @ApiUnauthorizedResponse({
    description: 'Invalid email or password.',
  })
  @ApiForbiddenResponse({
    description: 'The account is suspended.',
  })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokenResponseDto> {
    const data: IssuedAuthTokens = await this.authService.login(dto);
    this.setRefreshCookie(res, data.refreshToken, data.refreshTokenExpiresAt);
    return { accessToken: data.accessToken };
  }

  private getRefreshCookieOptions() {
    const isProduction = this.configService.get<string>('NODE_ENV') === 'production';

    return {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict' as const,
      path: '/api/auth',
    };
  }

  private setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
    res.cookie('refresh_token', token, {
      ...this.getRefreshCookieOptions(),
      expires: expiresAt,
    });
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie('refresh_token', this.getRefreshCookieOptions());
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth('refreshToken')
  @ApiOperation({
    summary: 'Refresh access token',
    description: 'Validates and rotates the refresh token stored in the refresh_token cookie.',
  })
  @ApiOkResponse({
    description: 'Refresh successful. Returns a new access token and replaces the refresh cookie.',
    type: AuthTokenResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Refresh token is missing, invalid, revoked, or expired.',
  })
  @ApiForbiddenResponse({
    description: 'The account is suspended.',
  })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokenResponseDto> {
    const refreshToken = req.cookies?.refresh_token;

    if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const result = await this.authService.refreshToken(refreshToken);

    this.setRefreshCookie(res, result.refreshToken, result.refreshTokenExpiresAt);

    return {
      accessToken: result.accessToken,
    };
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth('refreshToken')
  @ApiOperation({
    summary: 'Log out',
    description:
      'Revokes the session associated with the refresh cookie, if present, and clears the cookie.',
  })
  @ApiNoContentResponse({
    description:
      'Logout completed. The refresh cookie is cleared and the associated session is revoked if present.',
    headers: {
      'Set-Cookie': {
        description: 'Clears the refresh_token cookie.',
        schema: { type: 'string' },
      },
    },
  })
  @ApiInternalServerErrorResponse({
    description: 'The server could not complete the logout operation.',
  })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const refreshToken: unknown = req.cookies?.refresh_token;

    this.clearRefreshCookie(res);

    if (typeof refreshToken === 'string' && refreshToken.length > 0) {
      await this.authService.logout(refreshToken);
    }
  }

  @Patch('password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Change password',
    description:
      "Changes the signed-in user's password after checking the current one. Every other session is signed out; the session behind this request's refresh cookie stays signed in. Lives under /auth so the browser sends that cookie.",
  })
  @ApiNoContentResponse({ description: 'Password changed.' })
  @ApiBadRequestResponse({
    description:
      'Invalid request body, the current password is wrong, or the new password equals the current one.',
  })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token.' })
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
  ): Promise<void> {
    const refreshToken: unknown = req.cookies?.refresh_token;
    await this.authService.changePassword(
      user.userId,
      dto,
      typeof refreshToken === 'string' && refreshToken.length > 0 ? refreshToken : undefined,
    );
  }

  @Public()
  @Post('password/forgot')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(AuthThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: FIFTEEN_MINUTES_MS } })
  @ApiOperation({
    summary: 'Request a password reset email',
    description:
      'Emails a single-use reset link valid for 30 minutes when the address belongs to an active account. The response is the same whether or not the account exists.',
  })
  @ApiAcceptedResponse({ type: ForgotPasswordResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid request body.' })
  @ApiTooManyRequestsResponse({ description: 'Too many requests from this client.' })
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<ForgotPasswordResponseDto> {
    await this.passwordResetService.requestReset(dto.email);
    return { message: FORGOT_PASSWORD_MESSAGE };
  }

  @Public()
  @Post('password/reset')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(AuthThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: FIFTEEN_MINUTES_MS } })
  @ApiOperation({
    summary: 'Set a new password with a reset token',
    description:
      'Redeems the token from the reset email, sets the new password and signs the account out everywhere.',
  })
  @ApiNoContentResponse({ description: 'Password changed and every session revoked.' })
  @ApiBadRequestResponse({
    description: 'Invalid body, or the token is invalid, used or expired.',
  })
  @ApiTooManyRequestsResponse({ description: 'Too many requests from this client.' })
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.passwordResetService.resetPassword(dto.token, dto.password);
  }
}
