import { logRequestError } from '../utils/safeLogger';
import { Response } from 'express';
import mongoose from 'mongoose';
import AuditLog from '../models/AuditLog';
import AuditCheckpoint from '../models/AuditCheckpoint';
import { AuthRequest } from '../middlewares/authMiddleware';
import { buildCheckpointPayload, computeAuditDigest, safeHexEqual, signCheckpoint } from '../utils/auditIntegrity';

const MAX_CHECKPOINT_EVENTS = 50_000;
const MAX_CHECKPOINT_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;
const MAX_REPORT_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

const integrityKey = (): string | undefined => {
  const key = process.env.AUDIT_INTEGRITY_KEY;
  return key && Buffer.byteLength(key, 'utf8') >= 32 ? key : undefined;
};

const parseDate = (value: unknown): Date | undefined => {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
};

const getRange = (req: AuthRequest, maxWindow: number): { start?: Date; end?: Date; error?: string } => {
  const start = parseDate(req.body?.from ?? req.query.from);
  const end = parseDate(req.body?.to ?? req.query.to);
  if (!start || !end) return { error: 'Valid from and to ISO timestamps are required' };
  if (start.getTime() > end.getTime()) return { error: 'from must be earlier than or equal to to' };
  if (end.getTime() - start.getTime() > maxWindow) return { error: 'Requested date range exceeds the allowed window' };
  return { start, end };
};

const loadRangeEvents = async (start: Date, end: Date) => AuditLog.find({
  createdAt: { $gte: start, $lte: end },
})
  .select('_id eventId actor action entityType entityId metadata requestId createdAt')
  .sort({ createdAt: 1, _id: 1 })
  .limit(MAX_CHECKPOINT_EVENTS + 1)
  .lean();

export const createAuditCheckpoint = async (req: AuthRequest, res: Response): Promise<void> => {
  const key = integrityKey();
  if (!key) {
    res.status(503).json({ message: 'Audit integrity signing is not configured; set AUDIT_INTEGRITY_KEY to a random secret of at least 32 bytes.' });
    return;
  }
  const range = getRange(req, MAX_CHECKPOINT_WINDOW_MS);
  if (range.error || !range.start || !range.end) {
    res.status(400).json({ message: range.error });
    return;
  }

  try {
    const events = await loadRangeEvents(range.start, range.end);
    if (events.length > MAX_CHECKPOINT_EVENTS) {
      res.status(413).json({ message: `Checkpoint range exceeds the ${MAX_CHECKPOINT_EVENTS} event limit; use a narrower date range.` });
      return;
    }
    const digest = computeAuditDigest(events);
    const payload = buildCheckpointPayload({ rangeStart: range.start, rangeEnd: range.end, eventCount: events.length, digest });
    const signature = signCheckpoint(payload, key);
    const checkpoint = await AuditCheckpoint.create({
      rangeStart: range.start,
      rangeEnd: range.end,
      eventCount: events.length,
      digest,
      signature,
      algorithm: 'HMAC-SHA256',
      version: 1,
      createdBy: req.user!._id,
    });
    res.status(201).json({
      id: checkpoint._id,
      rangeStart: checkpoint.rangeStart,
      rangeEnd: checkpoint.rangeEnd,
      eventCount: checkpoint.eventCount,
      digest: checkpoint.digest,
      algorithm: checkpoint.algorithm,
      signature: checkpoint.signature,
      createdAt: checkpoint.createdAt,
    });
  } catch (error) {
    logRequestError('audit_checkpoint_create_failed', error, req, res, 'create_audit_checkpoint');
    res.status(500).json({ message: 'Unable to create audit integrity checkpoint' });
  }
};

export const verifyAuditCheckpoint = async (req: AuthRequest, res: Response): Promise<void> => {
  const key = integrityKey();
  if (!key) {
    res.status(503).json({ message: 'Audit integrity signing is not configured' });
    return;
  }
  if (!mongoose.isValidObjectId(req.params.checkpointId)) {
    res.status(400).json({ message: 'Invalid checkpoint ID' });
    return;
  }

  try {
    const checkpoint = await AuditCheckpoint.findById(req.params.checkpointId).lean();
    if (!checkpoint) {
      res.status(404).json({ message: 'Audit checkpoint not found' });
      return;
    }
    const events = await loadRangeEvents(checkpoint.rangeStart, checkpoint.rangeEnd);
    const withinLimit = events.length <= MAX_CHECKPOINT_EVENTS;
    const currentEvents = events.slice(0, MAX_CHECKPOINT_EVENTS);
    const currentDigest = computeAuditDigest(currentEvents);
    const payload = buildCheckpointPayload({
      rangeStart: checkpoint.rangeStart,
      rangeEnd: checkpoint.rangeEnd,
      eventCount: checkpoint.eventCount,
      digest: checkpoint.digest,
      version: checkpoint.version,
    });
    const expectedSignature = signCheckpoint(payload, key);
    const signatureValid = safeHexEqual(checkpoint.signature, expectedSignature);
    const digestMatches = withinLimit && currentEvents.length === checkpoint.eventCount && safeHexEqual(currentDigest, checkpoint.digest);
    res.json({
      checkpointId: checkpoint._id,
      valid: signatureValid && digestMatches,
      signatureValid,
      digestMatches,
      eventCountMatches: withinLimit && currentEvents.length === checkpoint.eventCount,
      recordedEventCount: checkpoint.eventCount,
      currentEventCount: events.length,
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    logRequestError('audit_checkpoint_verify_failed', error, req, res, 'verify_audit_checkpoint');
    res.status(500).json({ message: 'Unable to verify audit integrity checkpoint' });
  }
};

export const getAuditComplianceReport = async (req: AuthRequest, res: Response): Promise<void> => {
  const range = getRange(req, MAX_REPORT_WINDOW_MS);
  if (range.error || !range.start || !range.end) {
    res.status(400).json({ message: range.error });
    return;
  }

  try {
    const match = { createdAt: { $gte: range.start, $lte: range.end } };
    const [totalEvents, byAction, byEntityType, byDay, checkpoints] = await Promise.all([
      AuditLog.countDocuments(match),
      AuditLog.aggregate([{ $match: match }, { $group: { _id: '$action', count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 50 }]),
      AuditLog.aggregate([{ $match: match }, { $group: { _id: '$entityType', count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 50 }]),
      AuditLog.aggregate([
        { $match: match },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } }, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
      AuditCheckpoint.countDocuments({ rangeStart: { $gte: range.start }, rangeEnd: { $lte: range.end } }),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      generatedAt: new Date().toISOString(),
      range: { from: range.start.toISOString(), to: range.end.toISOString(), timezone: 'UTC' },
      totalEvents,
      checkpointCount: checkpoints,
      byAction: byAction.map((item: { _id: string; count: number }) => ({ action: item._id, count: item.count })),
      byEntityType: byEntityType.map((item: { _id: string; count: number }) => ({ entityType: item._id, count: item.count })),
      byUtcDay: byDay.map((item: { _id: string; count: number }) => ({ date: item._id, count: item.count })),
      privacy: 'Aggregate counts only; actor identities and event metadata are not included.',
    });
  } catch (error) {
    logRequestError('audit_compliance_report_failed', error, req, res, 'audit_compliance_report');
    res.status(500).json({ message: 'Unable to generate audit compliance report' });
  }
};
