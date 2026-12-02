import { logRequestError } from '../utils/safeLogger';
import { Response } from 'express';
import AuditOutbox from '../models/AuditOutbox';
import { AuthRequest } from '../middlewares/authMiddleware';

type StatusCount = { _id: string; count: number };

const PENDING_BACKLOG_WARNING = 100;
const PENDING_AGE_WARNING_SECONDS = 5 * 60;

export const getAuditOperations = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const now = new Date();
    const [groups, oldestPending, oldestProcessing, recentDeadLetters, latestDelivery] = await Promise.all([
      AuditOutbox.aggregate<StatusCount>([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      AuditOutbox.findOne({ status: 'pending' }).sort({ createdAt: 1 }).select('createdAt').lean(),
      AuditOutbox.findOne({ status: 'processing' }).sort({ lockedAt: 1 }).select('lockedAt createdAt').lean(),
      AuditOutbox.find({ status: 'dead' }).select('action attempts lastErrorCode createdAt').sort({ createdAt: -1 }).limit(5).lean(),
      AuditOutbox.findOne({ status: 'delivered' }).sort({ deliveredAt: -1 }).select('deliveredAt').lean(),
    ]);

    const counts = { pending: 0, processing: 0, delivered: 0, dead: 0 };
    for (const group of groups) {
      if (group._id in counts) counts[group._id as keyof typeof counts] = group.count;
    }

    const pendingAgeSeconds = oldestPending
      ? Math.max(0, Math.floor((now.getTime() - oldestPending.createdAt.getTime()) / 1000))
      : 0;
    const processingAgeSeconds = oldestProcessing?.lockedAt
      ? Math.max(0, Math.floor((now.getTime() - oldestProcessing.lockedAt.getTime()) / 1000))
      : 0;

    const alerts: { code: string; severity: 'critical' | 'warning'; message: string }[] = [];
    if (counts.dead > 0) alerts.push({ code: 'dead_letter_events', severity: 'critical', message: 'One or more audit events exhausted retries and require operator review.' });
    if (counts.pending >= PENDING_BACKLOG_WARNING) alerts.push({ code: 'pending_backlog', severity: 'warning', message: 'The pending audit queue has reached the configured backlog threshold.' });
    if (pendingAgeSeconds >= PENDING_AGE_WARNING_SECONDS) alerts.push({ code: 'pending_age', severity: 'warning', message: 'The oldest pending audit event has exceeded five minutes.' });
    if (processingAgeSeconds >= 60) alerts.push({ code: 'processing_lease_age', severity: 'warning', message: 'An audit event has held a processing lease for at least one minute.' });

    res.json({
      generatedAt: now.toISOString(),
      counts,
      pendingAgeSeconds,
      processingAgeSeconds,
      latestDeliveryAt: latestDelivery?.deliveredAt ?? null,
      alerts,
      recentDeadLetters: recentDeadLetters.map((event) => ({
        action: event.action,
        attempts: event.attempts,
        lastErrorCode: event.lastErrorCode ?? 'UnknownError',
        createdAt: event.createdAt,
      })),
      thresholds: { pendingBacklogWarning: PENDING_BACKLOG_WARNING, pendingAgeWarningSeconds: PENDING_AGE_WARNING_SECONDS },
    });
  } catch (error: unknown) {
    logRequestError('audit_operations_metrics_failed', error, _req, res, 'audit_operations_metrics');
    res.status(500).json({ message: 'Unable to load audit operations metrics' });
  }
};
