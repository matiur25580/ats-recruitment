/*
 * LEARNING NOTE: Express application factory keeps HTTP wiring separate from process startup.
 * Interview tip: explain why tests import createApp without opening a production listener or connecting to a real deployment database.
 */
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import authRoutes from './routes/authRoutes';
import jobRoutes from './routes/jobRoutes';
import applicationRoutes from './routes/applicationRoutes';
import statsRoutes from './routes/statsRoutes';
import profileRoutes from './routes/profileRoutes';
import adminRoutes from './routes/adminRoutes';
import { requestLogger } from './middlewares/requestLogger';
import { startAuditOutboxWorker, stopAuditOutboxWorker } from './utils/audit';
import AuditLog from './models/AuditLog';
import AuditOutbox from './models/AuditOutbox';
import AuditCheckpoint from './models/AuditCheckpoint';
import { securityHeaders } from './middlewares/securityHeaders';
import { errorHandler, notFoundHandler } from './middlewares/errorMiddleware';
import { logSafeError } from './utils/safeLogger';

dotenv.config();

export const createApp = (): express.Express => {
  const app = express();
  const configuredProxyHops = process.env.TRUST_PROXY_HOPS;
  const trustProxyHops = configuredProxyHops === undefined
    ? (process.env.NODE_ENV === 'production' ? 1 : 0)
    : Number(configuredProxyHops);

  if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 5) {
    throw new Error('TRUST_PROXY_HOPS must be an integer between 0 and 5');
  }
  // Render terminates TLS at its edge proxy; trust only the configured proxy hop count.
  app.set('trust proxy', trustProxyHops);

  const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(securityHeaders);
  app.use(cors({
    credentials: true,
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('Origin is not allowed by CORS'));
    },
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(requestLogger);

  app.use('/api/auth', authRoutes);
  app.use('/api/jobs', jobRoutes);
  app.use('/api/applications', applicationRoutes);
  app.use('/api/stats', statsRoutes);
  app.use('/api/profile', profileRoutes);
  app.use('/api/admin', adminRoutes);

  // Liveness: confirms the Node process and HTTP listener are responding.
  app.get('/health', (_req, res) => {
    res.json({ ok: true, message: 'HireFlow API is running' });
  });

  // Readiness: Render should route traffic only after the MongoDB connection is ready.
  app.get('/ready', (_req, res) => {
    const databaseReady = mongoose.connection.readyState === 1;
    res.status(databaseReady ? 200 : 503).json({
      ok: databaseReady,
      database: databaseReady ? 'connected' : 'disconnected',
    });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};

export const app = createApp();

export const startServer = async (): Promise<void> => {
  const mongoUri = process.env.MONGO_URI;
  const jwtSecret = process.env.JWT_SECRET;

  if (!mongoUri) throw new Error('MONGO_URI is required');
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('JWT_SECRET is required and must be at least 32 characters long');
  }

  await mongoose.connect(mongoUri);
  const topology = await mongoose.connection.db!.admin().command({ hello: 1 });
  if (!topology.setName && topology.msg !== 'isdbgrid') {
    await mongoose.disconnect();
    throw new Error('MongoDB replica set or sharded-cluster topology is required for transactional audit outbox');
  }
  await Promise.all([AuditLog.init(), AuditOutbox.init(), AuditCheckpoint.init()]);
  console.log('MongoDB connected successfully with transaction support');
  startAuditOutboxWorker();

  const PORT = Number(process.env.PORT) || 5000;
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ATS backend listening on port ${PORT}`);
  });

  const shutdown = (signal: string): void => {
    console.log(`${signal} received; shutting down gracefully`);
    server.close(() => {
      stopAuditOutboxWorker();
      void mongoose.disconnect().finally(() => process.exit(0));
    });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
};

// Importing this module from tests must never start a listener or connect to production data.
if (require.main === module) {
  startServer().catch((error: unknown) => {
    logSafeError('server_start_failed', error, { operation: 'startup' });
    process.exit(1);
  });
}
