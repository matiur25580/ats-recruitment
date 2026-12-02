import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export type IntegrityEvent = {
  _id: unknown;
  eventId?: string;
  actor: unknown;
  action: string;
  entityType: string;
  entityId: unknown;
  metadata?: unknown;
  requestId?: string;
  createdAt: Date | string;
};

const canonicalize = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const record = value as Record<string, unknown>;
  return Object.keys(record).sort().reduce<Record<string, unknown>>((result, key) => {
    result[key] = canonicalize(record[key]);
    return result;
  }, {});
};

const idString = (value: unknown): string => {
  if (value && typeof value === 'object' && 'toString' in value) return String(value);
  return String(value ?? '');
};

export const computeAuditDigest = (events: IntegrityEvent[]): string => {
  const hash = createHash('sha256');
  for (const event of events) {
    const canonicalEvent = {
      id: idString(event._id),
      eventId: event.eventId ?? null,
      actor: idString(event.actor),
      action: event.action,
      entityType: event.entityType,
      entityId: idString(event.entityId),
      metadata: canonicalize(event.metadata ?? {}),
      requestId: event.requestId ?? null,
      createdAt: new Date(event.createdAt).toISOString(),
    };
    hash.update(JSON.stringify(canonicalEvent), 'utf8');
    hash.update('\n', 'utf8');
  }
  return hash.digest('hex');
};

export const buildCheckpointPayload = (input: {
  rangeStart: Date;
  rangeEnd: Date;
  eventCount: number;
  digest: string;
  version?: number;
}): string => JSON.stringify({
  algorithm: 'HMAC-SHA256',
  version: input.version ?? 1,
  rangeStart: input.rangeStart.toISOString(),
  rangeEnd: input.rangeEnd.toISOString(),
  eventCount: input.eventCount,
  digest: input.digest,
});

export const signCheckpoint = (payload: string, key: string): string =>
  createHmac('sha256', key).update(payload, 'utf8').digest('hex');

export const safeHexEqual = (left: string, right: string): boolean => {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
};
