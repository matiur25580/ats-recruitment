const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../dist/models/User').default;
const Job = require('../dist/models/Job').default;
const Application = require('../dist/models/Application').default;
const AuditLog = require('../dist/models/AuditLog').default;
const AuditOutbox = require('../dist/models/AuditOutbox').default;
const { dispatchAuditOutboxBatch, enqueueAuditEvent, withAuditTransaction } = require('../dist/utils/audit');
const RateLimitBucket = require('../dist/models/RateLimitBucket').default;
const Session = require('../dist/models/Session').default;
const { hashToken, parseRefreshCookie } = require('../dist/utils/sessionService');
const cloudinary = require('../dist/config/cloudinary').default;
const mailer = require('../dist/utils/mailer');
let capturedResetEmail = null;
mailer.configureMailerTransport({ sendMail: async (options) => { capturedResetEmail = options; return { messageId: 'integration-message' }; } });
process.env.EMAIL_USER = process.env.EMAIL_USER || 'noreply@example.test';
process.env.CLIENT_URL = 'http://localhost:5173';

// Deterministic Cloudinary SDK contract stub: the application route, validation, persistence and URL signing are exercised without external credentials.
let cloudinaryUploadCount = 0;
const destroyedCloudinaryIds = [];
cloudinary.uploader.upload_stream = (_options, callback) => ({ end: (_buffer) => callback(null, { public_id: `integration/private-resume-${++cloudinaryUploadCount}` }) });
cloudinary.uploader.destroy = async (publicId) => { destroyedCloudinaryIds.push(publicId); return { result: 'ok' }; };
cloudinary.utils.private_download_url = () => 'https://download.example.test/signed-resume';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-secret-at-least-32-characters';
process.env.CLOUDINARY_CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME || 'test-cloud';
process.env.CLOUDINARY_API_KEY = process.env.CLOUDINARY_API_KEY || '123456789';
process.env.CLOUDINARY_API_SECRET = process.env.CLOUDINARY_API_SECRET || 'test-cloudinary-secret';

const { app } = require('../dist/server');
let server;
let baseUrl;
let candidate;
let recruiter;
let otherRecruiter;
let candidateToken;
let recruiterToken;
let otherRecruiterToken;
let job;
let application;

const request = async (path, options = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: { ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => null);
  return { response, body };
};

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

const createPdfBuffer = (content = 'HireFlow test resume') => {
  const escaped = content.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'binary');
};

test('MongoDB-backed API integration: auth, roles, job ownership, applications and private data', async (t) => {
  assert.ok(process.env.MONGO_URI, 'MONGO_URI must point to an isolated test database');
  await mongoose.connect(process.env.MONGO_URI);
  await Promise.all([User.init(), Job.init(), Application.init(), AuditLog.init(), AuditOutbox.init(), RateLimitBucket.init(), Session.init()]);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    await t.test('liveness and MongoDB readiness endpoints report deployment health accurately', async () => {
      const live = await request('/health');
      assert.equal(live.response.status, 200);
      assert.equal(live.body.ok, true);

      const ready = await request('/ready');
      assert.equal(ready.response.status, 200);
      assert.equal(ready.body.ok, true);
      assert.equal(ready.body.database, 'connected');
      assert.equal(live.response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(live.response.headers.get('x-frame-options'), 'DENY');
      assert.equal(live.response.headers.get('referrer-policy'), 'no-referrer');
    });

    await t.test('public registration always creates a candidate and login issues a usable token', async () => {
      const registered = await request('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name: 'Integration Candidate', email: 'candidate.integration@example.test', password: 'StrongPass123!', role: 'admin' }),
      });
      assert.equal(registered.response.status, 201);
      assert.equal(registered.body.role, 'candidate');
      assert.ok(registered.body.token);
      candidate = await User.findOne({ email: 'candidate.integration@example.test' });
      candidateToken = registered.body.token;

      const duplicate = await request('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name: 'Duplicate', email: 'candidate.integration@example.test', password: 'StrongPass123!' }),
      });
      assert.equal(duplicate.response.status, 409);
      assert.equal(duplicate.body.message, 'This email is already registered. Please log in.');

      const login = await request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'CANDIDATE.INTEGRATION@example.test', password: 'StrongPass123!' }),
      });
      assert.equal(login.response.status, 200);
      assert.equal(login.body.role, 'candidate');
      assert.ok(login.body.token);
      candidateToken = login.body.token;

      const unknownEmail = await request('/api/auth/login', {
        method: 'POST', body: JSON.stringify({ email: 'not.registered@example.test', password: 'StrongPass123!' }),
      });
      assert.equal(unknownEmail.response.status, 401);
      assert.equal(unknownEmail.body.message, 'Invalid email or password');

      const originalMatchPassword = User.prototype.matchPassword;
      let passwordComparisonCount = 0;
      User.prototype.matchPassword = async function (enteredPassword) {
        passwordComparisonCount += 1;
        return originalMatchPassword.call(this, enteredPassword);
      };
      let wrongPassword;
      try {
        wrongPassword = await request('/api/auth/login', {
          method: 'POST', body: JSON.stringify({ email: 'candidate.integration@example.test', password: 'WrongPass123!' }),
        });
      } finally {
        User.prototype.matchPassword = originalMatchPassword;
      }
      assert.equal(wrongPassword.response.status, 401);
      assert.equal(wrongPassword.body.message, unknownEmail.body.message);
      assert.equal(passwordComparisonCount, 1, 'an existing account password should be compared exactly once');
    });

    await t.test('missing, malformed and wrong-role credentials are rejected', async () => {
      const missing = await request('/api/jobs/mine');
      assert.equal(missing.response.status, 401);
      const invalid = await request('/api/jobs/mine', { headers: bearer('not-a-jwt') });
      assert.equal(invalid.response.status, 401);

      const malformedHeader = await request('/api/jobs/mine', { headers: { Authorization: 'Basic not-a-bearer-token' } });
      assert.equal(malformedHeader.response.status, 401);

      const expiredToken = jwt.sign(
        { id: String(candidate._id), tokenVersion: candidate.tokenVersion || 0 },
        process.env.JWT_SECRET,
        { expiresIn: -1 },
      );
      const expired = await request('/api/jobs/mine', { headers: bearer(expiredToken) });
      assert.equal(expired.response.status, 401);

      const invalidSignatureToken = jwt.sign(
        { id: String(candidate._id), tokenVersion: candidate.tokenVersion || 0 },
        'a-different-test-secret-that-is-long-enough',
      );
      const invalidSignature = await request('/api/jobs/mine', { headers: bearer(invalidSignatureToken) });
      assert.equal(invalidSignature.response.status, 401);

      const staleVersionToken = jwt.sign(
        { id: String(candidate._id), tokenVersion: (candidate.tokenVersion || 0) + 1 },
        process.env.JWT_SECRET,
      );
      const staleVersion = await request('/api/jobs/mine', { headers: bearer(staleVersionToken) });
      assert.equal(staleVersion.response.status, 401);

      const candidateAdminAccess = await request('/api/admin/overview', { headers: bearer(candidateToken) });
      assert.equal(candidateAdminAccess.response.status, 403);
      const candidateAiMetricsAccess = await request('/api/admin/ai-provider-metrics', { headers: bearer(candidateToken) });
      assert.equal(candidateAiMetricsAccess.response.status, 403);

      const candidateCreate = await request('/api/jobs', {
        method: 'POST', headers: bearer(candidateToken),
        body: JSON.stringify({ title: 'Forbidden', description: 'No', location: 'Remote', salary: 1, jobType: 'Full-time', experienceLevel: 'Entry' }),
      });
      assert.equal(candidateCreate.response.status, 403);
    });

    await t.test('recruiter can create and manage only their own jobs', async () => {
      recruiter = await User.create({ name: 'Recruiter One', email: 'recruiter.integration@example.test', password: 'StrongPass123!', role: 'recruiter' });
      otherRecruiter = await User.create({ name: 'Recruiter Two', email: 'other.recruiter.integration@example.test', password: 'StrongPass123!', role: 'recruiter' });
      const login = await request('/api/auth/login', {
        method: 'POST', body: JSON.stringify({ email: recruiter.email, password: 'StrongPass123!' }),
      });
      assert.equal(login.response.status, 200);
      recruiterToken = login.body.token;
      const otherLogin = await request('/api/auth/login', {
        method: 'POST', body: JSON.stringify({ email: otherRecruiter.email, password: 'StrongPass123!' }),
      });
      otherRecruiterToken = otherLogin.body.token;

      const oversizedJob = await request('/api/jobs', {
        method: 'POST', headers: bearer(recruiterToken),
        body: JSON.stringify({ title: 'T'.repeat(161), description: 'Valid description', location: 'Remote', salary: 1, jobType: 'Full-time', experienceLevel: 'Entry' }),
      });
      assert.equal(oversizedJob.response.status, 400);
      const tooManyRequirements = await request('/api/jobs', {
        method: 'POST', headers: bearer(recruiterToken),
        body: JSON.stringify({ title: 'Valid title', description: 'Valid description', location: 'Remote', salary: 1, jobType: 'Full-time', experienceLevel: 'Entry', requirements: Array.from({ length: 51 }, () => 'Skill') }),
      });
      assert.equal(tooManyRequirements.response.status, 400);

      const created = await request('/api/jobs', {
        method: 'POST', headers: bearer(recruiterToken),
        body: JSON.stringify({ title: 'Integration Engineer', description: 'Build reliable systems', location: 'Remote', salary: 90000, jobType: 'Full-time', experienceLevel: 'Mid' }),
      });
      assert.equal(created.response.status, 201);
      job = created.body;
      assert.equal(String(job.recruiter), String(recruiter._id));

      const paginatedJobs = await request('/api/jobs?page=1&limit=1&q=Integration&jobType=Full-time');
      assert.equal(paginatedJobs.response.status, 200);
      assert.equal(paginatedJobs.body.items.length, 1);
      assert.equal(paginatedJobs.body.pagination.total, 1);
      assert.equal(paginatedJobs.body.pagination.page, 1);

      const recruiterJobs = await request('/api/jobs/mine?page=1&limit=1&q=Integration&status=Open', { headers: bearer(recruiterToken) });
      assert.equal(recruiterJobs.response.status, 200);
      assert.equal(recruiterJobs.body.items.length, 1);
      assert.equal(recruiterJobs.body.pagination.total, 1);

      const forbiddenEdit = await request(`/api/jobs/${job._id}`, {
        method: 'PUT', headers: bearer(otherRecruiterToken),
        body: JSON.stringify({ title: 'Hijacked', description: 'No', location: 'Remote', salary: 1, jobType: 'Full-time', experienceLevel: 'Entry' }),
      });
      assert.equal(forbiddenEdit.response.status, 403);

      const closed = await request(`/api/jobs/${job._id}/status`, {
        method: 'PATCH', headers: bearer(recruiterToken), body: JSON.stringify({ status: 'Closed' }),
      });
      assert.equal(closed.response.status, 200);
      assert.equal(closed.body.job.status, 'Closed');
      const publicJobs = await request('/api/jobs');
      assert.equal(publicJobs.response.status, 200);
      assert.equal(publicJobs.body.items.some((item) => item._id === job._id), false);

      const closedApplyForm = new FormData();
      closedApplyForm.append('resume', new Blob([createPdfBuffer('closed job test resume')], { type: 'application/pdf' }), 'resume.pdf');
      const closedApply = await request(`/api/applications/${job._id}`, {
        method: 'POST', headers: bearer(candidateToken), body: closedApplyForm,
      });
      assert.equal(closedApply.response.status, 409);
    });

    await t.test('recruiter application access, notes privacy and resume authorization are enforced', async () => {
      const reopened = await request(`/api/jobs/${job._id}/status`, {
        method: 'PATCH', headers: bearer(recruiterToken), body: JSON.stringify({ status: 'Open' }),
      });
      assert.equal(reopened.response.status, 200);

      const applicationForm = new FormData();
      applicationForm.append('resume', new Blob([createPdfBuffer('integration application resume')], { type: 'application/pdf' }), 'resume.pdf');
      applicationForm.append('coverLetter', 'Integration test cover letter');
      const submitted = await request(`/api/applications/${job._id}`, {
        method: 'POST', headers: bearer(candidateToken), body: applicationForm,
      });
      assert.equal(submitted.response.status, 201);
      application = await Application.findById(submitted.body.application._id);
      assert.equal(application.resumePublicId, 'integration/private-resume-1');
      assert.equal(application.aiAnalysisStatus, 'unavailable');
      application.recruiterNotes.push({ author: recruiter._id, note: 'Internal screening note', createdAt: new Date() });
      await application.save();

      const duplicateForm = new FormData();
      duplicateForm.append('resume', new Blob([Buffer.from('%PDF-1.7 test')], { type: 'application/pdf' }), 'resume.pdf');
      const duplicateApply = await request(`/api/applications/${job._id}`, {
        method: 'POST', headers: bearer(candidateToken), body: duplicateForm,
      });
      assert.equal(duplicateApply.response.status, 400);

      const candidateApps = await request('/api/applications/my-applications', { headers: bearer(candidateToken) });
      assert.equal(candidateApps.response.status, 200);
      assert.equal(candidateApps.body.length, 1);
      assert.equal(Object.hasOwn(candidateApps.body[0], 'recruiterNotes'), false);
      assert.equal(Object.hasOwn(candidateApps.body[0], 'resumePublicId'), false);

      const recruiterApps = await request(`/api/applications/${job._id}`, { headers: bearer(recruiterToken) });
      assert.equal(recruiterApps.response.status, 200);
      assert.equal(recruiterApps.body.items[0].recruiterNotes[0].note, 'Internal screening note');
      assert.equal(recruiterApps.body.items[0].hasResume, true);
      assert.equal(Object.hasOwn(recruiterApps.body.items[0], 'resumePublicId'), false);

      const filteredApplicants = await request(`/api/applications/${job._id}?page=1&limit=1&q=Integration&status=Pending`, { headers: bearer(recruiterToken) });
      assert.equal(filteredApplicants.response.status, 200);
      assert.equal(filteredApplicants.body.items.length, 1);
      assert.equal(filteredApplicants.body.pagination.total, 1);

      const otherRecruiterApps = await request(`/api/applications/${job._id}`, { headers: bearer(otherRecruiterToken) });
      assert.equal(otherRecruiterApps.response.status, 403);

      const candidateResume = await request(`/api/applications/${application._id}/resume`, { headers: bearer(candidateToken) });
      assert.equal(candidateResume.response.status, 200);
      assert.equal(candidateResume.body.url, 'https://download.example.test/signed-resume');
      assert.ok(candidateResume.body.expiresAt > Math.floor(Date.now() / 1000));
      const unauthorizedResume = await request(`/api/applications/${application._id}/resume`, { headers: bearer(otherRecruiterToken) });
      assert.equal(unauthorizedResume.response.status, 403);
    });

    await t.test('status history is appended once and recruiter notes are recruiter-only', async () => {
      const updated = await request(`/api/applications/${application._id}/status`, {
        method: 'PUT', headers: bearer(recruiterToken), body: JSON.stringify({ status: 'Reviewed' }),
      });
      assert.equal(updated.response.status, 200);
      assert.equal(updated.body.application.statusHistory.length, 2);

      const repeated = await request(`/api/applications/${application._id}/status`, {
        method: 'PUT', headers: bearer(recruiterToken), body: JSON.stringify({ status: 'Reviewed' }),
      });
      assert.equal(repeated.response.status, 200);
      assert.equal(repeated.body.application.statusHistory.length, 2);

      const accepted = await request(`/api/applications/${application._id}/status`, {
        method: 'PUT', headers: bearer(recruiterToken), body: JSON.stringify({ status: 'Accepted' }),
      });
      assert.equal(accepted.response.status, 200);
      assert.equal(accepted.body.application.statusHistory.length, 3);

      const invalidTransition = await request(`/api/applications/${application._id}/status`, {
        method: 'PUT', headers: bearer(recruiterToken), body: JSON.stringify({ status: 'Reviewed' }),
      });
      assert.equal(invalidTransition.response.status, 409);

      const candidateStatusChange = await request(`/api/applications/${application._id}/status`, {
        method: 'PUT', headers: bearer(candidateToken), body: JSON.stringify({ status: 'Rejected' }),
      });
      assert.equal(candidateStatusChange.response.status, 403);

      const invalidNote = await request(`/api/applications/${application._id}/notes`, {
        method: 'POST', headers: bearer(recruiterToken), body: JSON.stringify({ note: '   ' }),
      });
      assert.equal(invalidNote.response.status, 400);

      const forbiddenNote = await request(`/api/applications/${application._id}/notes`, {
        method: 'POST', headers: bearer(otherRecruiterToken), body: JSON.stringify({ note: 'Should not be saved' }),
      });
      assert.equal(forbiddenNote.response.status, 403);

      const addedNote = await request(`/api/applications/${application._id}/notes`, {
        method: 'POST', headers: bearer(recruiterToken), body: JSON.stringify({ note: '  Interview shortlist  ' }),
      });
      assert.equal(addedNote.response.status, 201);
      assert.equal(addedNote.body.notes.at(-1).note, 'Interview shortlist');
    });

    await t.test('candidate profile resume upload, private download and deletion use private storage', async () => {
      const uploadCountBeforeInvalidPdf = cloudinaryUploadCount;
      const malformedForm = new FormData();
      malformedForm.append('resume', new Blob([Buffer.from('%PDF-1.7 malformed without EOF')], { type: 'application/pdf' }), 'malformed.pdf');
      const malformed = await request('/api/profile/resume', {
        method: 'POST', headers: bearer(candidateToken), body: malformedForm,
      });
      assert.equal(malformed.response.status, 400);
      assert.equal(cloudinaryUploadCount, uploadCountBeforeInvalidPdf, 'malformed PDFs must be rejected before remote storage');

      const oversizedForm = new FormData();
      oversizedForm.append('resume', new Blob([Buffer.alloc(5 * 1024 * 1024 + 1, 0x41)], { type: 'application/pdf' }), 'oversized.pdf');
      const oversized = await request('/api/profile/resume', {
        method: 'POST', headers: bearer(candidateToken), body: oversizedForm,
      });
      assert.equal(oversized.response.status, 413);
      assert.equal(cloudinaryUploadCount, uploadCountBeforeInvalidPdf, 'oversized files must be rejected before remote storage');

      const profileForm = new FormData();
      profileForm.append('resume', new Blob([createPdfBuffer('profile resume content')], { type: 'application/pdf' }), 'profile-resume.pdf');
      const uploaded = await request('/api/profile/resume', {
        method: 'POST', headers: bearer(candidateToken), body: profileForm,
      });
      assert.equal(uploaded.response.status, 200);
      assert.equal(uploaded.body.resumeFileName, 'profile-resume.pdf');

      const profile = await request('/api/profile', { headers: bearer(candidateToken) });
      assert.equal(profile.response.status, 200);
      assert.equal(profile.body.hasResume, true);
      assert.equal(Object.hasOwn(profile.body, 'resumePublicId'), false);

      const download = await request('/api/profile/resume', { headers: bearer(candidateToken) });
      assert.equal(download.response.status, 200);
      assert.equal(download.body.url, 'https://download.example.test/signed-resume');

      const deleted = await request('/api/profile/resume', { method: 'DELETE', headers: bearer(candidateToken) });
      assert.equal(deleted.response.status, 200);
      assert.ok(destroyedCloudinaryIds.includes('integration/private-resume-2'));
    });

    await t.test('application submissions are throttled per client and candidate account', async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const form = new FormData();
        form.append('resume', new Blob([createPdfBuffer('duplicate application attempt')], { type: 'application/pdf' }), 'resume.pdf');
        const duplicate = await request(`/api/applications/${job._id}`, {
          method: 'POST', headers: bearer(candidateToken), body: form,
        });
        assert.equal(duplicate.response.status, 400);
        assert.match(duplicate.body.message, /already applied/i);
      }

      const blockedForm = new FormData();
      blockedForm.append('resume', new Blob([createPdfBuffer('throttled application attempt')], { type: 'application/pdf' }), 'resume.pdf');
      const blocked = await request(`/api/applications/${job._id}`, {
        method: 'POST', headers: bearer(candidateToken), body: blockedForm,
      });
      assert.equal(blocked.response.status, 429);
      assert.ok(Number(blocked.response.headers.get('retry-after')) > 0);
      assert.equal(blocked.response.headers.get('x-ratelimit-limit'), '5');
      assert.equal(blocked.response.headers.get('x-ratelimit-remaining'), '0');
    });

    await t.test('refresh rotation, session listing, revocation and reuse detection work', async () => {
      const sessionUser = await User.create({ name: 'Session User', email: 'session.integration@example.test', password: 'StrongPass123!', role: 'candidate' });
      const login = await request('/api/auth/login', {
        method: 'POST', body: JSON.stringify({ email: sessionUser.email, password: 'StrongPass123!' }),
      });
      assert.equal(login.response.status, 200);
      const originalCookie = login.response.headers.get('set-cookie')?.split(';')[0];
      assert.ok(originalCookie?.startsWith('hireflow_session='));
      const originalToken = login.body.token;

      const listed = await request('/api/auth/sessions', { headers: bearer(originalToken) });
      assert.equal(listed.response.status, 200);
      assert.equal(listed.body.length, 1);
      assert.equal(listed.body[0].current, true);
      const sessionId = listed.body[0].id;
      const parsedCookie = parseRefreshCookie(originalCookie.slice('hireflow_session='.length));
      assert.ok(parsedCookie, 'refresh cookie should contain a valid opaque credential');
      assert.equal(parsedCookie.sessionId, sessionId);
      const persistedSession = await Session.findById(sessionId).select('+refreshTokenHash');
      assert.ok(persistedSession);
      assert.equal(persistedSession.refreshTokenHash, hashToken(parsedCookie.token));
      assert.equal(persistedSession.tokenVersion, sessionUser.tokenVersion || 0);
      assert.ok(persistedSession.expiresAt > new Date());

      const rotated = await request('/api/auth/refresh', { method: 'POST', headers: { Cookie: originalCookie } });
      assert.equal(rotated.response.status, 200, JSON.stringify(rotated.body));
      assert.notEqual(rotated.body.token, originalToken);
      const rotatedCookie = rotated.response.headers.get('set-cookie')?.split(';')[0];
      assert.ok(rotatedCookie);
      const parsedRotatedCookie = parseRefreshCookie(rotatedCookie.slice('hireflow_session='.length));
      assert.ok(parsedRotatedCookie, 'rotated response should set a valid refresh credential');
      const rotatedSession = await Session.findById(sessionId).select('+refreshTokenHash');
      assert.ok(rotatedSession);
      assert.notEqual(rotatedSession.refreshTokenHash, persistedSession.refreshTokenHash);
      assert.equal(rotatedSession.refreshTokenHash, hashToken(parsedRotatedCookie.token));

      const stillActive = await request('/api/profile', { headers: bearer(rotated.body.token) });
      assert.equal(stillActive.response.status, 200);

      const revoked = await request(`/api/auth/sessions/${sessionId}`, {
        method: 'DELETE', headers: bearer(rotated.body.token),
      });
      assert.equal(revoked.response.status, 204);
      const immediatelyRevoked = await request('/api/profile', { headers: bearer(rotated.body.token) });
      assert.equal(immediatelyRevoked.response.status, 401);

      const replayUser = await User.create({ name: 'Replay User', email: 'replay.integration@example.test', password: 'StrongPass123!', role: 'candidate' });
      const replayLogin = await request('/api/auth/login', {
        method: 'POST', body: JSON.stringify({ email: replayUser.email, password: 'StrongPass123!' }),
      });
      const replayCookie = replayLogin.response.headers.get('set-cookie')?.split(';')[0];
      const firstRefresh = await request('/api/auth/refresh', { method: 'POST', headers: { Cookie: replayCookie } });
      assert.equal(firstRefresh.response.status, 200);
      const replayAttempt = await request('/api/auth/refresh', { method: 'POST', headers: { Cookie: replayCookie } });
      assert.equal(replayAttempt.response.status, 401);
      const compromisedSession = await request('/api/profile', { headers: bearer(firstRefresh.body.token) });
      assert.equal(compromisedSession.response.status, 401);

      await t.test('simultaneous reuse of a refresh token revokes the winning session', async () => {
        const concurrentUser = await User.create({
          name: 'Concurrent Replay User',
          email: 'concurrent-replay.integration@example.test',
          password: 'StrongPass123!',
          role: 'candidate',
        });
        const concurrentLogin = await request('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: concurrentUser.email, password: 'StrongPass123!' }),
        });
        assert.equal(concurrentLogin.response.status, 200);
        const concurrentCookie = concurrentLogin.response.headers.get('set-cookie')?.split(';')[0];
        assert.ok(concurrentCookie);
        const parsedConcurrentCookie = parseRefreshCookie(
          concurrentCookie.slice('hireflow_session='.length),
        );
        assert.ok(parsedConcurrentCookie);

        const staleSession = await Session.findById(parsedConcurrentCookie.sessionId)
          .select('+refreshTokenHash +usedRefreshTokenHashes');
        assert.ok(staleSession);

        // Force both requests to read the same pre-rotation snapshot. This makes
        // the race deterministic instead of relying on network timing.
        const originalFindById = Session.findById;
        let staleReads = 0;
        Session.findById = function (id, ...args) {
          if (String(id) === parsedConcurrentCookie.sessionId && staleReads < 2) {
            staleReads += 1;
            return {
              select: async () => Session.hydrate(staleSession.toObject()),
            };
          }
          return originalFindById.call(this, id, ...args);
        };

        let concurrentResults;
        try {
          concurrentResults = await Promise.all([
            request('/api/auth/refresh', { method: 'POST', headers: { Cookie: concurrentCookie } }),
            request('/api/auth/refresh', { method: 'POST', headers: { Cookie: concurrentCookie } }),
          ]);
        } finally {
          Session.findById = originalFindById;
        }

        assert.equal(staleReads, 2, 'both requests should start from the same stale session snapshot');
        const successfulRefresh = concurrentResults.find((result) => result.response.status === 200);
        const rejectedRefresh = concurrentResults.find((result) => result.response.status === 401);
        assert.ok(successfulRefresh, 'one request may win the atomic refresh rotation');
        assert.ok(rejectedRefresh, 'the simultaneous reuse must be rejected');

        const revokedSession = await Session.findById(parsedConcurrentCookie.sessionId);
        assert.ok(revokedSession?.revokedAt, 'the concurrent replay must revoke the session');
        const invalidatedAccessToken = await request('/api/profile', {
          headers: bearer(successfulRefresh.body.token),
        });
        assert.equal(invalidatedAccessToken.response.status, 401);
      });
    });

    await t.test('password recovery uses one-time expiring tokens and revokes existing sessions', async () => {
      const recoveryUser = await User.create({ name: 'Recovery User', email: 'recovery.integration@example.test', password: 'OriginalPass123!', role: 'candidate' });
      const originalLogin = await request('/api/auth/login', {
        method: 'POST', body: JSON.stringify({ email: recoveryUser.email, password: 'OriginalPass123!' }),
      });
      assert.equal(originalLogin.response.status, 200);

      const requested = await request('/api/auth/forgot-password', {
        method: 'POST', body: JSON.stringify({ email: recoveryUser.email }),
      });
      assert.equal(requested.response.status, 200);
      assert.match(requested.body.message, /If an account exists/);
      assert.ok(capturedResetEmail?.text);
      const resetUrl = capturedResetEmail.text.match(/http:\/\/localhost:5173\/reset-password#token=([a-f0-9]+)/)?.[0];
      assert.ok(resetUrl, 'reset email should contain a frontend reset URL');
      const resetToken = new URL(resetUrl).hash.slice(1).split('=')[1];

      const oldRefreshCookie = originalLogin.response.headers.get('set-cookie')?.split(';')[0];
      const reset = await request('/api/auth/reset-password', {
        method: 'POST', body: JSON.stringify({ token: resetToken, password: 'NewStrongPass123!' }),
      });
      assert.equal(reset.response.status, 200);

      const oldRefresh = await request('/api/auth/refresh', { method: 'POST', headers: { Cookie: oldRefreshCookie } });
      assert.equal(oldRefresh.response.status, 401);
      const oldSession = await request('/api/jobs/mine', { headers: bearer(originalLogin.body.token) });
      assert.equal(oldSession.response.status, 401);
      const newLogin = await request('/api/auth/login', {
        method: 'POST', body: JSON.stringify({ email: recoveryUser.email, password: 'NewStrongPass123!' }),
      });
      assert.equal(newLogin.response.status, 200);

      const reused = await request('/api/auth/reset-password', {
        method: 'POST', body: JSON.stringify({ token: resetToken, password: 'AnotherStrong123!' }),
      });
      assert.equal(reused.response.status, 400);

      const unknown = await request('/api/auth/forgot-password', {
        method: 'POST', body: JSON.stringify({ email: 'unknown.recovery@example.test' }),
      });
      assert.equal(unknown.response.status, 200);
      assert.equal(unknown.body.message, requested.body.message);
    });

    await t.test('transactional outbox rolls back with business work and dispatches idempotently with retry recovery', async () => {
      const beforeRollback = await AuditOutbox.countDocuments();
      await assert.rejects(withAuditTransaction(async (session) => {
        await enqueueAuditEvent({
          actorId: recruiter._id, action: 'test.rollback', entityType: 'Job', entityId: job._id,
          metadata: { status: 'must-not-commit' },
        }, session);
        throw new Error('force transaction rollback');
      }), /force transaction rollback/);
      assert.equal(await AuditOutbox.countDocuments(), beforeRollback);

      await withAuditTransaction(async (session) => {
        await enqueueAuditEvent({
          actorId: recruiter._id, action: 'test.outbox_idempotency', entityType: 'Job', entityId: job._id,
          metadata: { status: 'queued' },
        }, session);
      });
      const queued = await AuditOutbox.findOne({ action: 'test.outbox_idempotency' });
      assert.ok(queued);
      const firstDispatch = await dispatchAuditOutboxBatch(100);
      assert.ok(firstDispatch.delivered >= 1);
      assert.equal((await AuditLog.find({ eventId: queued.eventId })).length, 1);

      await AuditOutbox.updateOne(
        { _id: queued._id },
        { $set: { status: 'pending', nextAttemptAt: new Date(0) }, $unset: { deliveredAt: 1 } },
      );
      await dispatchAuditOutboxBatch(100);
      assert.equal((await AuditLog.find({ eventId: queued.eventId })).length, 1);
      assert.equal((await AuditOutbox.findById(queued._id)).status, 'delivered');

      await withAuditTransaction(async (session) => {
        await enqueueAuditEvent({
          actorId: recruiter._id, action: 'test.outbox_retry', entityType: 'Job', entityId: job._id,
          metadata: { status: 'retry' },
        }, session);
      });
      const retryEvent = await AuditOutbox.findOne({ action: 'test.outbox_retry' });
      const originalSave = AuditLog.prototype.save;
      try {
        AuditLog.prototype.save = async function () { throw Object.assign(new Error('temporary write failure'), { code: 91 }); };
        const failedDispatch = await dispatchAuditOutboxBatch(100);
        assert.ok(failedDispatch.retried >= 1);
      } finally {
        AuditLog.prototype.save = originalSave;
      }
      const retryState = await AuditOutbox.findById(retryEvent._id);
      assert.equal(retryState.status, 'pending');
      assert.equal(retryState.attempts, 1);
      await AuditOutbox.updateOne({ _id: retryEvent._id }, { $set: { nextAttemptAt: new Date(0) } });
      await dispatchAuditOutboxBatch(100);
      assert.equal((await AuditOutbox.findById(retryEvent._id)).status, 'delivered');
      assert.equal((await AuditLog.find({ eventId: retryEvent.eventId })).length, 1);
    });

    await t.test('admin audit feed is role-protected, paginated and contains safe action metadata', async () => {
      await dispatchAuditOutboxBatch(100);
      const recruiterDenied = await request('/api/admin/audit-logs', { headers: bearer(recruiterToken) });
      assert.equal(recruiterDenied.response.status, 403);

      const admin = await User.create({ name: 'Platform Admin', email: 'admin.integration@example.test', password: 'StrongPass123!', role: 'admin' });
      const login = await request('/api/auth/login', {
        method: 'POST', body: JSON.stringify({ email: admin.email, password: 'StrongPass123!' }),
      });
      assert.equal(login.response.status, 200);
      const recruiterMetricsDenied = await request('/api/admin/ai-provider-metrics', { headers: bearer(recruiterToken) });
      assert.equal(recruiterMetricsDenied.response.status, 403);

      const aiMetricsResponse = await request('/api/admin/ai-provider-metrics', { headers: bearer(login.body.token) });
      assert.equal(aiMetricsResponse.response.status, 200);
      assert.equal(aiMetricsResponse.response.headers.get('cache-control'), 'no-store');
      assert.equal(aiMetricsResponse.body.scope, 'process-local');
      assert.equal(typeof aiMetricsResponse.body.metrics.requests, 'number');
      assert.equal(typeof aiMetricsResponse.body.metrics.timeouts, 'number');
      assert.equal(typeof aiMetricsResponse.body.metrics.retries, 'number');
      assert.ok(Date.parse(aiMetricsResponse.body.metrics.observedSince));
      assert.equal(Object.hasOwn(aiMetricsResponse.body.metrics, 'resumeText'), false);
      assert.equal(Object.hasOwn(aiMetricsResponse.body.metrics, 'prompt'), false);
      assert.equal(Object.hasOwn(aiMetricsResponse.body.config, 'apiKey'), false);
      const auditResponse = await request('/api/admin/audit-logs?page=1&limit=5', { headers: bearer(login.body.token) });
      assert.equal(auditResponse.response.status, 200);
      assert.ok(auditResponse.body.pagination.total >= 3);
      assert.equal(Object.hasOwn(auditResponse.body.items[0] || {}, 'requestBody'), false);

      for (const action of [
        'application.status_changed',
        'auth.session_created',
        'auth.session_refreshed',
        'auth.session_refresh_replay_detected',
        'auth.session_revoked',
        'auth.password_reset',
      ]) {
        const events = await request(`/api/admin/audit-logs?action=${action}&limit=100`, { headers: bearer(login.body.token) });
        assert.equal(events.response.status, 200);
        assert.ok(events.body.items.some((entry) => entry.action === action), `expected audit event ${action}`);
      }

      const appendOnlyEvent = await AuditLog.findOne({ action: 'application.status_changed' }).sort({ createdAt: -1 });
      assert.ok(appendOnlyEvent);
      await assert.rejects(
        AuditLog.updateOne({ _id: appendOnlyEvent._id }, { $set: { action: 'tampered' } }),
        /append-only/,
      );
      const unchangedEvent = await AuditLog.findById(appendOnlyEvent._id);
      assert.equal(unchangedEvent.action, 'application.status_changed');
    });
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await new Promise((resolve) => server.close(resolve));
  }
});
