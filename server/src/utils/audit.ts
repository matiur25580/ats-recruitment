import mongoose, { ClientSession } from 'mongoose';
import { randomUUID } from 'node:crypto';
import AuditLog from '../models/AuditLog';
import AuditOutbox from '../models/AuditOutbox';

export type AuditInput = {
  actorId: mongoose.Types.ObjectId | string;
  action: string;
  entityType: string;
  entityId: mongoose.Types.ObjectId | string;
  metadata?: Record<string, unknown>;
  requestId?: string;
};

const MAX_METADATA_BYTES = 8_192;
const REDACTED_KEY = /(password|token|secret|authorization|cookie|resume|document|file|body|content|email|phone|address|ipaddress)/i;

const sanitizeValue = (value: unknown, depth = 0): unknown => {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return value.slice(0, 500);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof mongoose.Types.ObjectId) return value.toString();
  if (depth >= 4 || typeof value !== 'object') return undefined;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1)).filter((item) => item !== undefined);
  const output: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>).slice(0, 50)) {
    if (REDACTED_KEY.test(key)) continue;
    const safeValue = sanitizeValue(nested, depth + 1);
    if (safeValue !== undefined) output[key.slice(0, 64)] = safeValue;
  }
  return output;
};

export const sanitizeAuditMetadata = (metadata?: Record<string, unknown>): Record<string, unknown> => {
  if (!metadata) return {};
  const sanitized = sanitizeValue(metadata);
  if (!sanitized || typeof sanitized !== 'object' || Array.isArray(sanitized)) return {};
  const output = sanitized as Record<string, unknown>;
  while (Buffer.byteLength(JSON.stringify(output), 'utf8') > MAX_METADATA_BYTES) {
    const lastKey = Object.keys(output).pop();
    if (!lastKey) return {};
    delete output[lastKey];
  }
  return output;
};

// The business write and its audit outbox event must share the same MongoDB transaction.
export const withAuditTransaction = async <T>(work: (session: ClientSession) => Promise<T>): Promise<T> => {
  const session = await mongoose.startSession();
  let result: T;
  try {
    await session.withTransaction(async () => {
      result = await work(session);
    }, {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
      readPreference: 'primary',
    });
    return result!;
  } finally {
    await session.endSession();
  }
};

export const enqueueAuditEvent = async (input: AuditInput, session: ClientSession): Promise<void> => {
  await AuditOutbox.create([{
    eventId: randomUUID(),
    actor: input.actorId,
    action: input.action.slice(0, 100),
    entityType: input.entityType.slice(0, 60),
    entityId: input.entityId,
    metadata: sanitizeAuditMetadata(input.metadata),
    ...(input.requestId ? { requestId: input.requestId.slice(0, 80) } : {}),
    status: 'pending',
    attempts: 0,
    nextAttemptAt: new Date(),
  }], { session });
};

const MAX_ATTEMPTS = 12;
const LEASE_MS = 60_000;
const BASE_RETRY_MS = 1_000;
const MAX_RETRY_MS = 60 * 60 * 1_000;

export type AuditDispatchResult = { delivered: number; retried: number; deadLettered: number };

export const dispatchAuditOutboxBatch = async (limit = 25): Promise<AuditDispatchResult> => {
  const result: AuditDispatchResult = { delivered: 0, retried: 0, deadLettered: 0 };
  const workerId = randomUUID();
  const now = new Date();

  for (let index = 0; index < Math.max(1, Math.min(limit, 100)); index += 1) {
    const event = await AuditOutbox.findOneAndUpdate(
      {
        $or: [
          { status: 'pending', nextAttemptAt: { $lte: now } },
          { status: 'processing', lockedAt: { $lte: new Date(now.getTime() - LEASE_MS) } },
        ],
      },
      { $set: { status: 'processing', lockedAt: new Date(), lockedBy: workerId } },
      { new: true, sort: { createdAt: 1 } },
    );

    if (!event) break;

    try {
      await AuditLog.create([{
        eventId: event.eventId,
        actor: event.actor,
        action: event.action,
        entityType: event.entityType,
        entityId: event.entityId,
        metadata: event.metadata,
        ...(event.requestId ? { requestId: event.requestId } : {}),
        createdAt: event.createdAt,
      }], { writeConcern: { w: 'majority', wtimeout: 5_000 } });
      await AuditOutbox.updateOne(
        { _id: event._id, status: 'processing', lockedBy: workerId },
        { $set: { status: 'delivered', deliveredAt: new Date() }, $unset: { lockedAt: 1, lockedBy: 1, lastErrorCode: 1 } },
      );
      result.delivered += 1;
    } catch (error) {
      // A duplicate eventId means a previous worker inserted the audit row but crashed
      // before acknowledging the outbox item. Treat this as successful, idempotent delivery.
      if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
        await AuditOutbox.updateOne(
          { _id: event._id, status: 'processing', lockedBy: workerId },
          { $set: { status: 'delivered', deliveredAt: new Date() }, $unset: { lockedAt: 1, lockedBy: 1, lastErrorCode: 1 } },
        );
        result.delivered += 1;
        continue;
      }

      const attempts = event.attempts + 1;
      const deadLetter = attempts >= MAX_ATTEMPTS;
      const backoff = Math.min(BASE_RETRY_MS * (2 ** Math.min(attempts - 1, 12)), MAX_RETRY_MS);
      const errorCode = error && typeof error === 'object' && 'code' in error
        ? String(error.code).slice(0, 80)
        : error instanceof Error ? error.name.slice(0, 80) : 'UnknownError';

      await AuditOutbox.updateOne(
        { _id: event._id, status: 'processing', lockedBy: workerId },
        {
          $set: {
            status: deadLetter ? 'dead' : 'pending',
            attempts,
            nextAttemptAt: new Date(Date.now() + backoff),
            lastErrorCode: errorCode,
          },
          $unset: { lockedAt: 1, lockedBy: 1 },
        },
      );
      if (deadLetter) {
        result.deadLettered += 1;
        console.error(JSON.stringify({ level: 'error', event: 'audit_outbox_dead_lettered', eventId: event.eventId, action: event.action, attempts }));
      } else {
        result.retried += 1;
      }
    }
  }
  return result;
};

let workerTimer: NodeJS.Timeout | undefined;
let workerRunning = false;

export const startAuditOutboxWorker = (intervalMs = 2_000): (() => void) => {
  if (workerTimer) return () => stopAuditOutboxWorker();
  const tick = async (): Promise<void> => {
    if (workerRunning || mongoose.connection.readyState !== 1) return;
    workerRunning = true;
    try {
      const result = await dispatchAuditOutboxBatch();
      if (result.deadLettered > 0) {
        console.error(JSON.stringify({ level: 'error', event: 'audit_outbox_batch_dead_lettered', count: result.deadLettered }));
      }
    } catch (error) {
      console.error(JSON.stringify({
        level: 'error',
        event: 'audit_outbox_dispatch_failed',
        error: error instanceof Error ? error.name : 'UnknownError',
      }));
    } finally {
      workerRunning = false;
    }
  };
  void tick();
  workerTimer = setInterval(() => { void tick(); }, intervalMs);
  workerTimer.unref();
  return () => stopAuditOutboxWorker();
};

export const stopAuditOutboxWorker = (): void => {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = undefined;
};
