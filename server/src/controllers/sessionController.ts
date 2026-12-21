import { logRequestError } from '../utils/safeLogger';
import { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import User, { IUser } from '../models/User';
import Session from '../models/Session';
import generateToken from '../utils/generateToken';
import {
  clearRefreshCookie, hashToken, parseRefreshCookie, REFRESH_COOKIE_NAME,
  refreshCookieOptions, SESSION_TTL_MS,
} from '../utils/sessionService';
import { AuthRequest } from '../middlewares/authMiddleware';
import { enqueueAuditEvent, withAuditTransaction } from '../utils/audit';

const readCookie = (req: Request, name: string): string | undefined => {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      try { return decodeURIComponent(part.slice(separator + 1).trim()); } catch { return undefined; }
    }
  }
  return undefined;
};

const allowedOrigins = (): string[] => (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',').map((origin) => origin.trim()).filter(Boolean);

const hasTrustedOrigin = (req: Request): boolean => {
  const origin = req.get('origin');
  return origin ? allowedOrigins().includes(origin) : process.env.NODE_ENV !== 'production';
};

const publicUser = (user: IUser) => ({
  _id: user._id, name: user.name, email: user.email, role: user.role,
});

/**
 * Revoke a session only when the presented refresh credential has already been
 * rotated. The conditional update makes replay handling safe under concurrency:
 * a stale request cannot revoke a session unless its token is in the used-token
 * history and is no longer the current credential.
 */
const revokeReplayedRefreshToken = async (
  sessionId: string,
  userId: IUser['_id'],
  presentedHash: string,
  requestId?: string,
): Promise<boolean> => withAuditTransaction(async (dbSession) => {
  const revoked = await Session.findOneAndUpdate(
    {
      _id: sessionId,
      user: userId,
      revokedAt: null,
      refreshTokenHash: { $ne: presentedHash },
      usedRefreshTokenHashes: presentedHash,
    },
    { $set: { revokedAt: new Date() } },
    { new: true, session: dbSession },
  );
  if (!revoked) return false;

  await enqueueAuditEvent({
    actorId: userId,
    action: 'auth.session_refresh_replay_detected',
    entityType: 'Session',
    entityId: sessionId,
    metadata: { outcome: 'session_revoked' },
    requestId,
  }, dbSession);
  return true;
});

export const refreshSession = async (req: Request, res: Response): Promise<void> => {
  if (!hasTrustedOrigin(req)) {
    res.status(403).json({ message: 'Untrusted request origin' });
    return;
  }
  const parsed = parseRefreshCookie(readCookie(req, REFRESH_COOKIE_NAME));
  if (!parsed) {
    clearRefreshCookie(res);
    res.status(401).json({ message: 'Session expired. Please sign in again.' });
    return;
  }

  try {
    const session = await Session.findById(parsed.sessionId)
      .select('+refreshTokenHash +usedRefreshTokenHashes');
    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      clearRefreshCookie(res);
      res.status(401).json({ message: 'Session expired. Please sign in again.' });
      return;
    }

    const user = await User.findById(session.user).select('-password');
    if (!user || session.tokenVersion !== (user.tokenVersion || 0)) {
      await Session.updateOne({ _id: session._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
      clearRefreshCookie(res);
      res.status(401).json({ message: 'Session expired. Please sign in again.' });
      return;
    }

    const presentedHash = hashToken(parsed.token);
    if (session.refreshTokenHash !== presentedHash) {
      if (session.usedRefreshTokenHashes.includes(presentedHash)) {
        // A previously rotated token has been replayed: revoke this session immediately.
        await revokeReplayedRefreshToken(
          session.id,
          session.user,
          presentedHash,
          req.header('x-request-id'),
        );
      }
      clearRefreshCookie(res);
      res.status(401).json({ message: 'Session expired. Please sign in again.' });
      return;
    }

    const nextRefreshToken = randomBytes(48).toString('base64url');
    const nextHash = hashToken(nextRefreshToken);
    const now = new Date();
    let rotated;
    try {
      rotated = await withAuditTransaction(async (dbSession) => {
        const updated = await Session.findOneAndUpdate(
          { _id: session._id, refreshTokenHash: presentedHash, revokedAt: null, expiresAt: { $gt: now }, absoluteExpiresAt: { $gt: now } },
          {
            $set: { refreshTokenHash: nextHash, lastUsedAt: now, expiresAt: new Date(Math.min(now.getTime() + SESSION_TTL_MS, session.absoluteExpiresAt.getTime())) },
            $push: { usedRefreshTokenHashes: presentedHash },
          },
          { new: true, session: dbSession },
        );
        if (updated) await enqueueAuditEvent({
          actorId: session.user, action: 'auth.session_refreshed', entityType: 'Session', entityId: session._id,
          metadata: { outcome: 'rotated' }, requestId: req.header('x-request-id'),
        }, dbSession);
        return updated;
      });
    } catch (error) {
      // A concurrent refresh may cause a MongoDB write conflict before the
      // conditional update returns null. Re-check replay state before returning.
      const replayRevoked = await revokeReplayedRefreshToken(
        session.id,
        session.user,
        presentedHash,
        req.header('x-request-id'),
      );
      if (replayRevoked) {
        clearRefreshCookie(res);
        res.status(401).json({ message: 'Session expired. Please sign in again.' });
        return;
      }
      throw error;
    }

    if (!rotated) {
      // A stale concurrent request may lose the atomic rotation race after the
      // winning request has already stored this credential in replay history.
      await revokeReplayedRefreshToken(
        session.id,
        session.user,
        presentedHash,
        req.header('x-request-id'),
      );
      clearRefreshCookie(res);
      res.status(401).json({ message: 'Session expired. Please sign in again.' });
      return;
    }

    res.cookie(REFRESH_COOKIE_NAME, `${session.id}.${nextRefreshToken}`, refreshCookieOptions());
    res.json({
      token: generateToken(user._id.toString(), user.tokenVersion || 0, session.id),
      user: publicUser(user),
      expiresAt: rotated.expiresAt,
    });
  } catch (error: unknown) {
    logRequestError('session_refresh_failed', error, req, res, 'refresh_session');
    res.status(503).json({ message: 'Unable to refresh your session right now.' });
  }
};

export const logoutSession = async (req: Request, res: Response): Promise<void> => {
  if (!hasTrustedOrigin(req)) {
    res.status(403).json({ message: 'Untrusted request origin' });
    return;
  }
  const parsed = parseRefreshCookie(readCookie(req, REFRESH_COOKIE_NAME));
  if (parsed) {
    await withAuditTransaction(async (dbSession) => {
      const revoked = await Session.findOneAndUpdate(
        { _id: parsed.sessionId, revokedAt: null }, { $set: { revokedAt: new Date() } }, { new: true, session: dbSession },
      );
      if (revoked) await enqueueAuditEvent({
        actorId: revoked.user, action: 'auth.session_logged_out', entityType: 'Session', entityId: revoked._id,
        metadata: { outcome: 'revoked' }, requestId: req.header('x-request-id'),
      }, dbSession);
    });
  }
  clearRefreshCookie(res);
  res.status(204).send();
};

export const listSessions = async (req: Request, res: Response): Promise<void> => {
  const authReq = req as AuthRequest;
  const sessions = await Session.find({ user: authReq.user?._id, revokedAt: null, expiresAt: { $gt: new Date() } })
    .sort({ lastUsedAt: -1 })
    .select('_id userAgent lastUsedAt createdAt expiresAt');
  res.json(sessions.map((session) => ({
    id: session.id,
    userAgent: session.userAgent || 'Unknown device',
    lastUsedAt: session.lastUsedAt,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    current: session.id === authReq.sessionId,
  })));
};

export const revokeSession = async (req: Request, res: Response): Promise<void> => {
  const authReq = req as AuthRequest;
  const rawSessionId = req.params.sessionId;
  const sessionId = typeof rawSessionId === 'string' ? rawSessionId : '';
  if (!/^[a-f0-9]{24}$/i.test(sessionId)) {
    res.status(400).json({ message: 'Invalid session identifier' });
    return;
  }
  const revoked = await withAuditTransaction(async (dbSession) => {
    const updated = await Session.findOneAndUpdate(
      { _id: sessionId, user: authReq.user?._id, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { new: true, session: dbSession },
    );
    if (updated) await enqueueAuditEvent({
      actorId: authReq.user!._id, action: 'auth.session_revoked', entityType: 'Session', entityId: updated._id,
      metadata: { outcome: 'revoked', current: sessionId === authReq.sessionId }, requestId: req.header('x-request-id'),
    }, dbSession);
    return updated;
  });
  if (!revoked) {
    res.status(404).json({ message: 'Session not found' });
    return;
  }
  if (sessionId === authReq.sessionId) clearRefreshCookie(res);
  res.status(204).send();
};
