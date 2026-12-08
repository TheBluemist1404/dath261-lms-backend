import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';

/**
 * Per-client rate limit for the public password recovery endpoints.
 *
 * Production traffic reaches the API through the Vercel rewrite and Render's proxy,
 * so the socket address is the proxy's and would put every user in one bucket. The
 * client address is taken from the first X-Forwarded-For entry instead. That value
 * can be forged, so this is a courtesy limit; the per-account limits in
 * PasswordResetService and the 256-bit tokens carry the security.
 */
@Injectable()
export class AuthThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const request = req as unknown as Request;
    const forwarded = request.headers['x-forwarded-for'];
    const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
    return first || request.ip || request.socket?.remoteAddress || 'unknown';
  }
}
