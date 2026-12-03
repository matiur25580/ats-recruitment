/*
 * LEARNING NOTE: JWT authentication middleware: verifies bearer tokens, reloads the account, and attaches trusted identity to the request.
 * Interview tip: explain what data this layer owns and which layer calls it.
 */
import { Request, Response, NextFunction } from 'express';
import jwt, { JwtPayload } from 'jsonwebtoken';
import User, { IUser } from '../models/User';
import Session from '../models/Session';

export interface AuthRequest extends Request {
  /** Populated by protect before authenticated route handlers execute. */
  user?: IUser;
  sessionId?: string;
}

// Authentication gate: verify identity before protected controllers are allowed to run.
export const protect = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const authorization = req.headers.authorization;
  const match = authorization?.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    res.status(401).json({ message: 'Not authorized, bearer token required' });
    return;
  }

  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    res.status(503).json({ message: 'Authentication is not configured' });
    return;
  }

  let decoded: string | JwtPayload;
  try {
    decoded = jwt.verify(match[1], secret, { issuer: 'hireflow-api', audience: 'hireflow-client' });
  } catch {
    // Avoid logging token verification errors or token contents.
    res.status(401).json({ message: 'Not authorized, token invalid or expired' });
    return;
  }

  if (typeof decoded === 'string' || typeof decoded.id !== 'string') {
    res.status(401).json({ message: 'Not authorized, invalid token' });
    return;
  }

  try {
    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      res.status(401).json({ message: 'Not authorized, user not found' });
      return;
    }
    const tokenVersion = typeof decoded.tokenVersion === 'number' ? decoded.tokenVersion : 0;
    if (tokenVersion !== (user.tokenVersion || 0)) {
      res.status(401).json({ message: 'Session expired. Please sign in again.' });
      return;
    }

    const sessionId = decoded.sid;
    if (typeof sessionId !== 'string') {
      res.status(401).json({ message: 'Not authorized, session required' });
      return;
    }
    const activeSession = await Session.exists({ _id: sessionId, user: user._id, revokedAt: null, expiresAt: { $gt: new Date() } });
    if (!activeSession) {
      res.status(401).json({ message: 'Session expired or revoked. Please sign in again.' });
      return;
    }

    (req as AuthRequest).user = user;
    (req as AuthRequest).sessionId = sessionId;
    next();
  } catch (error) {
    next(error);
  }
};
