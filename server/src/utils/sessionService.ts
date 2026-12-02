import { createHash, randomBytes } from 'node:crypto';
import { Request, Response } from 'express';
import { IUser } from '../models/User';
import Session from '../models/Session';
import generateToken from './generateToken';
import { enqueueAuditEvent, withAuditTransaction } from './audit';

export const REFRESH_COOKIE_NAME = 'hireflow_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: process.env.NODE_ENV === 'production' ? 'none' as const : 'lax' as const,
  path: '/api/auth',
  maxAge: SESSION_TTL_MS,
});

export const clearRefreshCookie = (res: Response): void => {
  const { maxAge: _maxAge, ...options } = refreshCookieOptions();
  res.clearCookie(REFRESH_COOKIE_NAME, options);
};

export const issueSession = async (user: IUser, req: Request, res: Response) => {
  const rawRefreshToken = randomBytes(48).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  const absoluteExpiresAt = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
  const session = await withAuditTransaction(async (dbSession) => {
    const [created] = await Session.create([{
      user: user._id,
      tokenVersion: user.tokenVersion || 0,
      refreshTokenHash: hashToken(rawRefreshToken),
      userAgent: req.get('user-agent')?.slice(0, 300),
      ipAddressHash: hashToken(req.ip || req.socket.remoteAddress || 'unknown'),
      lastUsedAt: new Date(),
      expiresAt,
      absoluteExpiresAt,
    }], { session: dbSession });
    await enqueueAuditEvent({ actorId: user._id, action: 'auth.session_created', entityType: 'Session', entityId: created._id, metadata: { expiresAt, absoluteExpiresAt }, requestId: req.header('x-request-id') }, dbSession);
    return created;
  });
  res.cookie(REFRESH_COOKIE_NAME, `${session.id}.${rawRefreshToken}`, refreshCookieOptions());
  return {
    token: generateToken(user._id.toString(), user.tokenVersion || 0, session.id),
    sessionId: session.id,
    expiresAt,
  };
};

export const parseRefreshCookie = (value?: string): { sessionId: string; token: string } | null => {
  if (!value || value.length > 256) return null;
  const separator = value.indexOf('.');
  if (separator < 1 || separator === value.length - 1) return null;
  const sessionId = value.slice(0, separator);
  const token = value.slice(separator + 1);
  if (!/^[a-f0-9]{24}$/i.test(sessionId) || !/^[A-Za-z0-9_-]{40,100}$/.test(token)) return null;
  return { sessionId, token };
};
