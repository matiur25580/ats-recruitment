/*
 * LEARNING NOTE: API rate limits use atomic MongoDB counters shared by all application instances.
 * Each policy tracks the trusted client IP and, when authenticated, the account ID. Optional
 * identities (such as a password-reset email) are hashed before persistence and never stored raw.
 */
import { createHash } from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import RateLimitBucket from '../models/RateLimitBucket';

export interface ApiRateLimitOptions {
  policy: string;
  windowMs: number;
  maxRequests: number;
  message: string;
  additionalIdentity?: (req: Request) => string | undefined;
}

const digest = (value: string): string => createHash('sha256').update(value).digest('hex');

export const createApiRateLimit = (options: ApiRateLimitOptions) => {
  if (!/^[a-z0-9_-]+$/i.test(options.policy) || !Number.isInteger(options.windowMs) || options.windowMs < 1000 ||
      !Number.isInteger(options.maxRequests) || options.maxRequests < 1) {
    throw new Error('Invalid API rate-limit policy configuration');
  }

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const now = Date.now();
    const windowStart = new Date(Math.floor(now / options.windowMs) * options.windowMs);
    const expiresAt = new Date(windowStart.getTime() + options.windowMs * 2);
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const userId = (req as Request & { user?: { _id?: { toString(): string } } }).user?._id?.toString();
    const identities = [
      `ip:${ip}`,
      userId ? `user:${userId}` : undefined,
      options.additionalIdentity?.(req),
    ].filter((identity): identity is string => Boolean(identity));
    const uniqueIdentities = [...new Set(identities)];

    try {
      const buckets = await Promise.all(uniqueIdentities.map(async (identity) => {
        const key = digest(`api:${options.policy}:${identity}`);
        const bucket = await RateLimitBucket.findOneAndUpdate(
          { key, windowStart },
          { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
          { new: true, upsert: true, setDefaultsOnInsert: true },
        );
        if (!bucket) throw new Error('Rate-limit counter could not be created');
        return bucket;
      }));

      const exceeded = buckets.some((bucket) => bucket.count > options.maxRequests);
      const remaining = Math.max(0, Math.min(...buckets.map((bucket) => options.maxRequests - bucket.count)));
      const resetAt = Math.ceil((windowStart.getTime() + options.windowMs) / 1000);
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(remaining));
      res.setHeader('X-RateLimit-Reset', String(resetAt));

      if (exceeded) {
        const retryAfter = Math.max(1, Math.ceil((windowStart.getTime() + options.windowMs - now) / 1000));
        res.setHeader('Retry-After', String(retryAfter));
        res.status(429).json({ message: options.message });
        return;
      }

      next();
    } catch (error) {
      // Fail closed: expensive operations must not proceed when their shared abuse counter is unavailable.
      console.error(JSON.stringify({
        level: 'error',
        event: 'api_rate_limit_unavailable',
        policy: options.policy,
        path: req.path,
        error: error instanceof Error ? error.message : 'Unknown error',
      }));
      res.status(503).json({ message: 'This operation is temporarily unavailable. Please try again shortly.' });
    }
  };
};

const minute = 60 * 1000;
const hour = 60 * minute;

export const jobBrowseRateLimit = createApiRateLimit({
  policy: 'job_browse', windowMs: minute, maxRequests: 120,
  message: 'Too many job searches. Please wait before trying again.',
});

export const applicationSubmitRateLimit = createApiRateLimit({
  policy: 'application_submit', windowMs: hour, maxRequests: 5,
  message: 'You have reached the application submission limit. Please try again later.',
});

export const profileResumeUploadRateLimit = createApiRateLimit({
  policy: 'profile_resume_upload', windowMs: hour, maxRequests: 5,
  message: 'Too many resume uploads. Please try again later.',
});

export const resumeDownloadRateLimit = createApiRateLimit({
  policy: 'resume_download', windowMs: 15 * minute, maxRequests: 30,
  message: 'Too many resume download requests. Please wait before trying again.',
});

export const applicationNotificationRateLimit = createApiRateLimit({
  policy: 'application_notification', windowMs: 15 * minute, maxRequests: 20,
  message: 'Too many application status notifications. Please wait before updating more applications.',
});

export const sessionRefreshRateLimit = createApiRateLimit({
  policy: 'session_refresh', windowMs: 15 * minute, maxRequests: 60,
  message: 'Too many session refresh attempts. Please sign in again later.',
});

export const passwordResetEmailRateLimit = createApiRateLimit({
  policy: 'password_reset_email', windowMs: hour, maxRequests: 5,
  message: 'Too many password reset requests. Please try again later.',
  additionalIdentity: (req) => typeof req.body?.email === 'string' ? `email:${req.body.email.trim().toLowerCase()}` : undefined,
});
