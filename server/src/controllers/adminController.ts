/*
 * LEARNING NOTE: Admin-only platform metrics and audit evidence queries.
 * Audit exports are bounded, CSV-safe, and exclude actor email and untrusted request bodies.
 */
import { logRequestError } from '../utils/safeLogger';
import { Response } from 'express';
import mongoose from 'mongoose';
import User from '../models/User';
import Job from '../models/Job';
import Application from '../models/Application';
import AuditLog from '../models/AuditLog';
import { AuthRequest } from '../middlewares/authMiddleware';
import { getAiProviderMetrics, getAiProviderReliabilityConfig } from '../utils/aiReliability';

const MAX_AUDIT_EXPORT_ROWS = 5000;
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

type AuditFilter = Record<string, unknown>;

const queryString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const buildAuditFilter = (req: AuthRequest): { filter: AuditFilter; error?: string } => {
  const filter: AuditFilter = {};
  const action = queryString(req.query.action);
  const entityType = queryString(req.query.entityType);
  const actorId = queryString(req.query.actorId);
  const entityId = queryString(req.query.entityId);
  const requestId = queryString(req.query.requestId);
  const search = queryString(req.query.q);
  const from = queryString(req.query.from);
  const to = queryString(req.query.to);

  if (action && !/^[a-z][a-z0-9._-]{0,99}$/.test(action)) return { filter, error: 'Invalid action filter' };
  if (entityType && !/^[A-Za-z][A-Za-z0-9_-]{0,59}$/.test(entityType)) return { filter, error: 'Invalid entity type filter' };
  if (actorId && !OBJECT_ID_PATTERN.test(actorId)) return { filter, error: 'Invalid actor ID' };
  if (entityId && !OBJECT_ID_PATTERN.test(entityId)) return { filter, error: 'Invalid entity ID' };
  if (requestId && requestId.length > 80) return { filter, error: 'Request ID must be 80 characters or fewer' };
  if (search && (search.length > 80 || /[\u0000-\u001f]/.test(search))) return { filter, error: 'Search text must be 80 characters or fewer' };

  if (action) filter.action = action;
  if (entityType) filter.entityType = entityType;
  if (actorId) filter.actor = new mongoose.Types.ObjectId(actorId);
  if (entityId) filter.entityId = new mongoose.Types.ObjectId(entityId);
  if (requestId) filter.requestId = requestId;
  if (search) {
    const safeSearch = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ action: safeSearch }, { entityType: safeSearch }];
  }

  if (from || to) {
    const start = from ? new Date(from) : undefined;
    const end = to ? new Date(to) : undefined;
    if ((start && Number.isNaN(start.getTime())) || (end && Number.isNaN(end.getTime()))) return { filter, error: 'Invalid date range' };
    if (start && end && start.getTime() > end.getTime()) return { filter, error: 'Start date must be before end date' };
    filter.createdAt = {
      ...(start ? { $gte: start } : {}),
      ...(end ? { $lte: end } : {}),
    };
  }

  return { filter };
};

export const csvCell = (value: unknown): string => {
  let text = value === null || value === undefined
    ? ''
    : typeof value === 'string' ? value : JSON.stringify(value);
  // Prevent spreadsheet formula execution when a CSV is opened in office software.
  if (/^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
};

// Admin overview is intentionally read-only: it provides platform visibility without changing user data.
export const getAdminOverview = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const [totalUsers, totalCandidates, totalRecruiters, totalJobs, totalApplications, statusGroups, recentJobs, recentApplications] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ role: 'candidate' }),
      User.countDocuments({ role: 'recruiter' }),
      Job.countDocuments(),
      Application.countDocuments(),
      Application.aggregate([{ $group: { _id: '$status', value: { $sum: 1 } } }]),
      Job.find().select('title location jobType createdAt recruiter').populate('recruiter', 'name email').sort({ createdAt: -1 }).limit(5).lean(),
      Application.find().select('status createdAt job candidate').populate('job', 'title').populate('candidate', 'name email').sort({ createdAt: -1 }).limit(6).lean(),
    ]);

    const statusOrder = ['Pending', 'Reviewed', 'Accepted', 'Rejected'];
    const statusCounts = new Map<string, number>(statusGroups.map((item: { _id: string; value: number }) => [item._id, item.value] as [string, number]));

    res.json({
      totals: { users: totalUsers, candidates: totalCandidates, recruiters: totalRecruiters, jobs: totalJobs, applications: totalApplications },
      statusData: statusOrder.map((name) => ({ name, value: statusCounts.get(name) ?? 0 })),
      recentJobs,
      recentApplications,
    });
  } catch (error: unknown) {
    logRequestError('admin_overview_load_failed', error, _req, res, 'admin_overview');
    res.status(500).json({ message: 'Unable to load platform overview' });
  }
};

// Admin-only process-local AI provider diagnostics. No prompts, resumes, identities, or provider payloads are exposed.
export const getAiProviderObservability = (_req: AuthRequest, res: Response): void => {
  const metrics = getAiProviderMetrics();
  const config = getAiProviderReliabilityConfig();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    scope: 'process-local',
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    config,
    metrics,
  });
};

// Admin-only, paginated audit feed with validated exact filters and bounded text search.
export const getAuditLogs = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const pageValue = Number(req.query.page ?? 1);
    const limitValue = Number(req.query.limit ?? 25);
    if (!Number.isSafeInteger(pageValue) || pageValue < 1 || pageValue > 1000000) {
      res.status(400).json({ message: 'Invalid page number' });
      return;
    }
    if (!Number.isSafeInteger(limitValue) || limitValue < 1 || limitValue > 100) {
      res.status(400).json({ message: 'Limit must be between 1 and 100' });
      return;
    }

    const built = buildAuditFilter(req);
    if (built.error) {
      res.status(400).json({ message: built.error });
      return;
    }

    const [items, total] = await Promise.all([
      AuditLog.find(built.filter).populate('actor', 'name role').sort({ createdAt: -1, _id: -1 }).skip((pageValue - 1) * limitValue).limit(limitValue).lean(),
      AuditLog.countDocuments(built.filter),
    ]);
    res.json({ items, pagination: { page: pageValue, limit: limitValue, total, totalPages: Math.ceil(total / limitValue) } });
  } catch (error: unknown) {
    logRequestError('admin_audit_query_failed', error, req, res, 'query_audit_logs');
    res.status(500).json({ message: 'Unable to retrieve audit logs' });
  }
};

// CSV export is deliberately capped to keep admin requests bounded and avoid unbounded memory use.
export const exportAuditLogs = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const built = buildAuditFilter(req);
    if (built.error) {
      res.status(400).json({ message: built.error });
      return;
    }

    const items = await AuditLog.find(built.filter)
      .populate('actor', 'name role')
      .sort({ createdAt: -1, _id: -1 })
      .limit(MAX_AUDIT_EXPORT_ROWS + 1)
      .lean();

    const truncated = items.length > MAX_AUDIT_EXPORT_ROWS;
    const exportItems = items.slice(0, MAX_AUDIT_EXPORT_ROWS);
    const header = ['createdAt', 'actorId', 'actorName', 'actorRole', 'action', 'entityType', 'entityId', 'requestId', 'metadata'];
    const rows = exportItems.map((item: any) => [
      item.createdAt?.toISOString?.() ?? item.createdAt,
      item.actor?._id?.toString?.() ?? item.actor?.toString?.() ?? '',
      item.actor?.name ?? '',
      item.actor?.role ?? '',
      item.action,
      item.entityType,
      item.entityId?.toString?.() ?? item.entityId,
      item.requestId ?? '',
      item.metadata ?? {},
    ]);
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    const dateStamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="hireflow-audit-${dateStamp}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Export-Row-Limit', String(MAX_AUDIT_EXPORT_ROWS));
    res.setHeader('X-Export-Truncated', String(truncated));
    res.send(csv);
  } catch (error: unknown) {
    logRequestError('admin_audit_export_failed', error, req, res, 'export_audit_logs');
    res.status(500).json({ message: 'Unable to export audit logs' });
  }
};
