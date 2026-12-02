/*
 * LEARNING NOTE: Job handlers enforce recruiter ownership and explicit lifecycle transitions at the API boundary.
 * Interview tip: explain why clients never supply the recruiter ID and why closed jobs cannot receive applications.
 */
import { logRequestError } from '../utils/safeLogger';
import { Request, Response } from 'express';
import Job from '../models/Job';
import { AuthRequest } from '../middlewares/authMiddleware';
import { enqueueAuditEvent, withAuditTransaction } from '../utils/audit';

const allowedJobTypes = ['Full-time', 'Part-time', 'Contract', 'Internship'] as const;
const allowedExperienceLevels = ['Entry', 'Mid', 'Senior'] as const;

const validJobDetails = (body: any): boolean =>
  typeof body.title === 'string' && !!body.title.trim() && body.title.trim().length <= 160 &&
  typeof body.description === 'string' && !!body.description.trim() && body.description.trim().length <= 20_000 &&
  (body.companyName === undefined || (typeof body.companyName === 'string' && body.companyName.length <= 120)) &&
  (body.vacancies === undefined || (Number.isInteger(Number(body.vacancies)) && Number(body.vacancies) >= 1)) &&
  typeof body.location === 'string' && !!body.location.trim() && body.location.trim().length <= 160 &&
  Number.isFinite(Number(body.salary)) && Number(body.salary) >= 0 &&
  allowedJobTypes.includes(body.jobType) &&
  allowedExperienceLevels.includes(body.experienceLevel) &&
  (body.requirements === undefined || (Array.isArray(body.requirements) && body.requirements.length <= 50 &&
    body.requirements.every((item: unknown) => typeof item === 'string' && item.trim().length <= 300)));

const normalizedJobDetails = (body: any) => ({
  title: body.title.trim(),
  description: body.description.trim(),
  companyName: typeof body.companyName === 'string' ? body.companyName.trim() : undefined,
  vacancies: body.vacancies !== undefined && body.vacancies !== '' ? Number(body.vacancies) : undefined,
  location: body.location.trim(),
  salary: Number(body.salary),
  jobType: body.jobType,
  experienceLevel: body.experienceLevel,
  requirements: (body.requirements ?? []).map((item: string) => item.trim()).filter(Boolean),
});

export const createJob = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!validJobDetails(req.body ?? {})) {
      res.status(400).json({ message: 'Please provide valid job details' });
      return;
    }
    const expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : undefined;
    if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date())) {
      res.status(400).json({ message: 'Job expiry must be a valid future date' });
      return;
    }
    const createdJob = await withAuditTransaction(async (session) => {
      const [job] = await Job.create([{
        ...normalizedJobDetails(req.body),
        ...(expiresAt ? { expiresAt } : {}),
        recruiter: req.user!._id,
      }], { session });
      await enqueueAuditEvent({ actorId: req.user!._id, action: 'job.created', entityType: 'Job', entityId: job._id, metadata: { status: job.status }, requestId: req.header('x-request-id') }, session);
      return job;
    });
    res.status(201).json(createdJob);
  } catch (error: unknown) {
    logRequestError('job_create_failed', error, req, res, 'create_job');
    res.status(500).json({ message: 'Unable to create job' });
  }
};

// Clamp pagination inputs so public job searches cannot request unbounded result sets.
const pagination = (query: Request['query']) => {
  const pageValue = Number(query.page ?? 1);
  const limitValue = Number(query.limit ?? 12);
  const page = Number.isInteger(pageValue) && pageValue > 0 ? pageValue : 1;
  const limit = Number.isInteger(limitValue) && limitValue > 0 ? Math.min(limitValue, 50) : 12;
  return { page, limit, skip: (page - 1) * limit };
};

// Escape user-provided search text before embedding it in a MongoDB regular expression.
const escapeRegex = (value: string): string => {
  const slash = String.fromCharCode(92);
  const special = '.+*?^$()[]{}|' + slash;
  return value.split('').map((character) => special.includes(character) ? slash + character : character).join('');
};

export const getJobs = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit, skip } = pagination(req.query);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const jobType = typeof req.query.jobType === 'string' ? req.query.jobType : '';
    const experienceLevel = typeof req.query.experienceLevel === 'string' ? req.query.experienceLevel : '';
    const location = typeof req.query.location === 'string' ? req.query.location.trim().slice(0, 100) : '';
    const filter: Record<string, unknown> = {
      status: { $in: ['Open', null] },
      $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: new Date() } }],
    };
    if (q) filter.$and = [{ $or: ['title', 'description', 'requirements'].map((field) => ({ [field]: { $regex: escapeRegex(q), $options: 'i' } })) }];
    if (jobType && allowedJobTypes.includes(jobType as typeof allowedJobTypes[number])) filter.jobType = jobType;
    if (experienceLevel && allowedExperienceLevels.includes(experienceLevel as typeof allowedExperienceLevels[number])) filter.experienceLevel = experienceLevel;
    if (location) filter.location = { $regex: escapeRegex(location), $options: 'i' };

    const [items, total] = await Promise.all([
      Job.find(filter).populate('recruiter', 'name').sort({ createdAt: -1 }).skip(skip).limit(limit),
      Job.countDocuments(filter),
    ]);
    res.json({ items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error: unknown) {
    logRequestError('job_list_failed', error, req, res, 'list_jobs');
    res.status(500).json({ message: 'Unable to retrieve jobs' });
  }
};

export const updateJob = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const result = await withAuditTransaction(async (session) => {
      const job = await Job.findById(req.params.jobId).session(session);
      if (!job) return { error: 'not_found' as const };
      if (job.recruiter.toString() !== req.user!._id.toString()) return { error: 'forbidden' as const };
      if (job.status === 'Archived') return { error: 'archived' as const };
      if (!validJobDetails(req.body ?? {})) return { error: 'invalid' as const };
      if (req.body.expiresAt !== undefined) {
        if (req.body.expiresAt === null || req.body.expiresAt === '') {
          job.expiresAt = undefined;
        } else {
          const expiry = new Date(req.body.expiresAt);
          if (!Number.isFinite(expiry.getTime()) || expiry <= new Date()) return { error: 'invalid_expiry' as const };
          job.expiresAt = expiry;
        }
      }
      Object.assign(job, normalizedJobDetails(req.body));
      await job.save({ session });
      await enqueueAuditEvent({ actorId: req.user!._id, action: 'job.updated', entityType: 'Job', entityId: job._id, metadata: { status: job.status }, requestId: req.header('x-request-id') }, session);
      return { job };
    });
    if ('error' in result) {
      const errors = {
        not_found: [404, 'Job not found'],
        forbidden: [403, 'Not authorized to manage this job'],
        archived: [409, 'Archived jobs cannot be edited'],
        invalid: [400, 'Please provide all valid job details'],
        invalid_expiry: [400, 'Job expiry must be a valid future date'],
      } as const;
      const [status, message] = errors[result.error as keyof typeof errors];
      res.status(status).json({ message });
      return;
    }
    res.json(result.job);
  } catch (error: unknown) {
    logRequestError('job_update_failed', error, req, res, 'update_job');
    res.status(500).json({ message: 'Unable to update job' });
  }
};

export const updateJobLifecycle = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const status = req.body?.status;
    if (!['Open', 'Closed', 'Archived'].includes(status)) {
      res.status(400).json({ message: 'Status must be Open, Closed, or Archived' }); return;
    }
    const result = await withAuditTransaction(async (session) => {
      const job = await Job.findById(req.params.jobId).session(session);
      if (!job) return { error: 'not_found' as const };
      if (job.recruiter.toString() !== req.user!._id.toString()) return { error: 'forbidden' as const };
      if (job.status === 'Archived' && status !== 'Archived') return { error: 'archived' as const };
      if (status === 'Open' && job.expiresAt && job.expiresAt <= new Date()) return { error: 'expired' as const };
      const previousStatus = job.status;
      job.status = status;
      await job.save({ session });
      await enqueueAuditEvent({ actorId: req.user!._id, action: 'job.status_changed', entityType: 'Job', entityId: job._id, metadata: { from: previousStatus, to: status }, requestId: req.header('x-request-id') }, session);
      return { job };
    });
    if ('error' in result) {
      const errors = {
        not_found: [404, 'Job not found'],
        forbidden: [403, 'Not authorized to manage this job'],
        archived: [409, 'Archived jobs cannot be reopened'],
        expired: [409, 'Update the expiry date before reopening this job'],
      } as const;
      const [statusCode, message] = errors[result.error as keyof typeof errors];
      res.status(statusCode).json({ message });
      return;
    }
    res.json({ message: `Job ${status.toLowerCase()} successfully`, job: result.job });
  } catch (error: unknown) {
    logRequestError('job_lifecycle_update_failed', error, req, res, 'update_job_lifecycle');
    res.status(500).json({ message: 'Unable to change job status' });
  }
};


export const getRecruiterJobs = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    await Job.updateMany({ recruiter: req.user!._id, status: { $exists: false } }, { $set: { status: 'Open' } });
    const { page, limit, skip } = pagination(req.query);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const filter: Record<string, unknown> = { recruiter: req.user!._id };
    if (q) filter.$or = ['title', 'description', 'location'].map((field) => ({ [field]: { $regex: escapeRegex(q), $options: 'i' } }));
    if (['Open', 'Closed', 'Archived'].includes(status)) filter.status = status;
    const [items, total] = await Promise.all([
      Job.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Job.countDocuments(filter),
    ]);
    res.json({ items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error: unknown) {
    logRequestError('recruiter_job_list_failed', error, req, res, 'list_recruiter_jobs');
    res.status(500).json({ message: 'Unable to retrieve your jobs' });
  }
};
