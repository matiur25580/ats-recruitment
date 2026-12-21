/*
 * LEARNING NOTE: Authentication handlers: validate signup/login data, persist users, compare password hashes, and issue JWTs.
 * Interview tip: explain what data this layer owns and which layer calls it.
 */
import { logRequestError } from '../utils/safeLogger';
import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import User from '../models/User';
import { issueSession } from '../utils/sessionService';
import Session from '../models/Session';
import { isValidEmail, isValidPassword } from '../utils/validation';
import { sendEmail } from '../utils/mailer';
import { enqueueAuditEvent, withAuditTransaction } from '../utils/audit';

const DUMMY_PASSWORD_HASH = bcrypt.hashSync('hireflow-dummy-password-not-used-for-login', 10);
const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password';

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;

// Registration handler: validate public signup data and create a candidate account safely.
export const registerUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!name || !email || !password) {
      res.status(400).json({ message: 'Name, email, and password are required' });
      return;
    }

    if (!isValidEmail(email)) {
      res.status(400).json({ message: 'Please provide a valid email address' });
      return;
    }

    if (!isValidPassword(password)) {
      res.status(400).json({ message: 'Password must contain at least 12 characters and no more than 72 UTF-8 bytes' });
      return;
    }

    const userExists = await User.findOne({ email });
    if (userExists) {
      res.status(409).json({ message: 'This email is already registered. Please log in.' });
      return;
    }

    // Public registration must never grant privileged roles.
    const user = await User.create({ name, email, password, role: 'candidate' });

    const session = await issueSession(user, req, res);
    res.status(201).json({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      token: session.token,
      sessionId: session.sessionId,
    });
  } catch (error: unknown) {
    if (isDuplicateKeyError(error)) {
      res.status(409).json({ message: 'User already exists' });
      return;
    }
    logRequestError('registration_failed', error, req, res, 'register');
    res.status(500).json({ message: 'Unable to register user' });
  }
};

export const loginUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({ message: 'Email and password are required' });
      return;
    }

    const user = await User.findOne({ email });
    // Perform comparable bcrypt work for unknown accounts to reduce account-enumeration timing signals.
    if (!user) {
      await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
      res.status(401).json({ message: INVALID_CREDENTIALS_MESSAGE });
      return;
    }

    // Compare the submitted password exactly once; bcrypt is intentionally expensive.
    const passwordMatches = await user.matchPassword(password);
    if (!passwordMatches) {
      res.status(401).json({ message: INVALID_CREDENTIALS_MESSAGE });
      return;
    }

    const session = await issueSession(user, req, res);
    res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      token: session.token,
      sessionId: session.sessionId,
    });
  } catch (error: unknown) {
    logRequestError('login_failed', error, req, res, 'login');
    res.status(500).json({ message: 'Unable to log in' });
  }
};


/**
 * Always return the same response to prevent the password-reset endpoint from
 * revealing whether an email address has an account.
 */
// Keep reset responses identical for existing and unknown emails to prevent account enumeration.
export const forgotPassword = async (req: Request, res: Response): Promise<void> => {
  const genericMessage = 'If an account exists for this email, password reset instructions will be sent shortly.';
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!isValidEmail(email)) {
      res.status(200).json({ message: genericMessage });
      return;
    }

    const user = await User.findOne({ email });
    if (user) {
      const rawToken = randomBytes(32).toString('hex');
      user.passwordResetTokenHash = createHash('sha256').update(rawToken).digest('hex');
      user.passwordResetExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await user.save();

      const frontendUrl = (process.env.CLIENT_URL || process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
      const resetUrl = `${frontendUrl}/reset-password#token=${encodeURIComponent(rawToken)}`;
      const delivered = await sendEmail(
        user.email,
        'Reset your HireFlow password',
        `We received a request to reset your HireFlow password. Use this one-time link within 30 minutes:\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`
      );
      if (!delivered) {
        console.warn('Password reset email could not be delivered; verify SMTP configuration.');
      }
    }
    res.status(200).json({ message: genericMessage });
  } catch (error: unknown) {
    logRequestError('password_reset_request_failed', error, req, res, 'forgot_password');
    res.status(200).json({ message: genericMessage });
  }
};

export const resetPassword = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!token || !isValidPassword(password)) {
      res.status(400).json({ message: 'A valid reset token and a password with at least 12 characters and no more than 72 UTF-8 bytes are required.' });
      return;
    }

    const tokenHash = createHash('sha256').update(token).digest('hex');
    const user = await User.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: new Date() },
    }).select('+passwordResetTokenHash +passwordResetExpiresAt');

    if (!user) {
      res.status(400).json({ message: 'This password reset link is invalid or has expired. Please request a new one.' });
      return;
    }

    await withAuditTransaction(async (session) => {
      user.password = password;
      user.passwordResetTokenHash = undefined;
      user.passwordResetExpiresAt = undefined;
      user.tokenVersion = (user.tokenVersion || 0) + 1;
      await user.save({ session });
      const revokedSessions = await Session.updateMany(
        { user: user._id, revokedAt: null },
        { $set: { revokedAt: new Date() } },
        { session },
      );
      await enqueueAuditEvent({
        actorId: user._id, action: 'auth.password_reset', entityType: 'User', entityId: user._id,
        metadata: { revokedSessions: revokedSessions.modifiedCount }, requestId: req.header('x-request-id'),
      }, session);
    });

    res.status(200).json({ message: 'Your password has been reset successfully. Please sign in with your new password.' });
  } catch (error: unknown) {
    logRequestError('password_reset_failed', error, req, res, 'reset_password');
    res.status(500).json({ message: 'Unable to reset password right now. Please try again.' });
  }
};
