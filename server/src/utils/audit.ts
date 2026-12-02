import mongoose from 'mongoose';
import AuditLog from '../models/AuditLog';

type AuditInput = {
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

// Audit writes use majority acknowledgement and bounded retries. They remain deliberately
// non-transactional: callers have already committed their business write, so failure is
// surfaced through structured operational logs rather than a misleading HTTP failure.
export const recordAuditEvent = async (input: AuditInput): Promise<boolean> => {
  const event = {
    actor: input.actorId,
    action: input.action.slice(0, 100),
    entityType: input.entityType.slice(0, 60),
    entityId: input.entityId,
    metadata: sanitizeAuditMetadata(input.metadata),
    ...(input.requestId ? { requestId: input.requestId.slice(0, 80) } : {}),
  };

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await new AuditLog(event).save({ w: 'majority', wtimeout: 5_000 });
      return true;
    } catch (error) {
      if (attempt === 3) {
        console.error(JSON.stringify({
          level: 'error',
          event: 'audit_persistence_failed',
          action: event.action,
          entityType: event.entityType,
          entityId: String(event.entityId),
          requestId: event.requestId,
          attempts: attempt,
          error: error instanceof Error ? error.message.slice(0, 300) : 'Unknown error',
        }));
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 100));
    }
  }
  return false;
};
