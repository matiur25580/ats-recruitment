import jwt from 'jsonwebtoken';

const generateToken = (userId: string, tokenVersion = 0, sessionId?: string) => {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters long');
  if (!sessionId) throw new Error('A persistent session ID is required to issue an access token');
  return jwt.sign({ id: userId, tokenVersion, sid: sessionId }, secret, {
    expiresIn: '10m',
    issuer: 'hireflow-api',
    audience: 'hireflow-client',
  });
};

export default generateToken;
