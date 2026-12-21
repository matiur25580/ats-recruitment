# HireFlow Architecture & Security Review

**Review date:** 2026-12-02  
**Reviewed ref:** `main` at `e7f4e073f908f871b76e6c8bb35a8b2808fb443f`  
**Review type:** Static source/configuration review of the current repository state.

> This is not a penetration test, independent security assessment, legal opinion, or production certification. No production credentials, live candidate data, provider accounts, or deployed infrastructure were accessed. Status labels below describe only the code inspected at this commit.

## Executive summary

Since the earlier review based on `d7c306759837717974b3e5239d6903a4e1ddc503`, HireFlow has materially improved its security posture. The current `main` includes generic login failures with a dummy bcrypt comparison, short-lived access tokens and refresh-session rotation/replay handling, session revocation, API security headers, shared MongoDB-backed route rate limits, bounded job fields, transactional audit outbox delivery, and signed audit checkpoints.

The older review must not be used as a description of current code: several of its highest-priority findings have been addressed. Remaining priorities are PDF content safety and resource controls, AI fairness/evaluation and provenance, and consistent data-minimized operational logging. The password boundary has since been strengthened to a 12-code-point minimum and a 72-byte UTF-8 maximum to avoid bcrypt truncation.

## Prior findings re-evaluated

| Earlier finding | Current status | Evidence and remaining boundary |
| --- | --- | --- |
| HFS-01 Login account enumeration | **Addressed in code** | `loginUser` returns the same 401 message for unknown email and wrong password and performs a dummy bcrypt comparison for unknown accounts. Registration may still disclose an already-registered email, which is a separate product/privacy decision. |
| HFS-02 Long-lived localStorage access JWT | **Addressed in code** | Current session architecture uses short-lived access credentials, refresh credentials in an HttpOnly cookie, hashed refresh-token persistence, rotation/replay detection, active-session revocation, and account/session checks. Review the deployment-specific cookie, origin, proxy, and CSRF assumptions before production rollout. |
| HFS-03 Missing API security headers | **Addressed in code** | `securityHeaders` is mounted before routes and sets nosniff, frame denial, referrer, permissions, and production HSTS headers. CSP remains a frontend-host responsibility. |
| HFS-04 Rate limits only on authentication | **Substantially addressed; verify coverage** | Shared MongoDB counters now provide policies for job browsing, application submission, resume upload/download, application notifications, session refresh, and password-reset email. Confirm every newly added expensive endpoint receives an appropriate policy and validate proxy/IP assumptions in the deployment environment. |
| HFS-05 Unbounded job fields | **Addressed in code** | API and Mongoose validation bound title, description, company name, location, requirements count/item length, and vacancies. Keep client-side validation aligned with the API limits. |
| HFS-06 PDF safety and in-memory upload pressure | **Improved; malware scanning remains open** | Both upload flows now share bounded multipart parsing (5 MiB, one file, bounded fields/parts), per-process concurrency control, PDF parser structural inspection, 50-page and 50,000-character limits, and a 5-second inspection deadline before remote storage/AI. These controls are not antivirus, do not sandbox the parser, and do not strictly cap parser-internal allocations. An isolated quarantine/scanning pipeline remains a production priority. |
| HFS-07 Best-effort audit persistence | **Addressed for instrumented database operations** | Business writes and audit outbox intent share a MongoDB transaction; a worker retries delivery and uses an idempotent event projection. This depends on replica-set/sharded transaction support and does not make external side effects transactional. |
| HFS-08 AI fairness/adversarial evaluation | **Open** | Prompt instructions and response-shape validation are not evidence of fairness, job relevance, robustness, or stable model behavior. No comprehensive evaluation corpus, fairness report, or independent validation was established by this source review. |
| HFS-09 Password policy minimum length | **Addressed in code; breached-password screening remains open** | Registration and password reset now require at least 12 Unicode code points and reject passwords exceeding bcrypt's 72-byte UTF-8 input boundary. Existing users can still sign in with their current password; the stricter rule applies when setting a new password. No breached-password screening is currently integrated. |
| HFS-10 Error/log data minimization | **Partially addressed** | Request logging and audit metadata sanitization avoid many sensitive fields, and several auth paths log safe error messages. Some controller and AI/upload failure paths still log raw error objects; standardize redaction and structured error codes. |

## Current positive controls observed

- Public registration assigns the candidate role server-side rather than trusting a submitted role.
- Login uses a generic invalid-credentials response and comparable bcrypt work for unknown accounts.
- Protected API requests re-check the current user/session state; refresh credentials are rotated and replay is handled by session revocation.
- Recruiter job mutations and candidate/recruiter resume access are checked server-side.
- API security headers are applied centrally; production proxy trust is explicitly bounded by configuration.
- Shared MongoDB-backed rate-limit policies are used for several public and expensive workflows and fail closed if the counter store is unavailable.
- Job content and requirements have API and schema-level bounds; public search escapes regex input and clamps pagination.
- Resume upload size/count are bounded; MIME and PDF header checks are present; private Cloudinary storage and short-lived signed delivery are used.
- Audit intent for instrumented business changes is written transactionally to an outbox; delivery retries are bounded and idempotent.
- Admin audit search/export, HMAC-SHA256 checkpoints, verification, and aggregate compliance reporting are available with explicit limits and documented integrity boundaries.
- CI runs backend build/integration tests, frontend lint/build, and browser checks.

## Remaining prioritized work

### 1. PDF malware scanning and parser isolation

The current implementation now performs structural parsing before storage, enforces file/page/text limits, a parser deadline, and a per-process multipart concurrency ceiling. These checks are not malware scanning. Before handling real candidate documents at scale, add an isolated quarantine/scanning pipeline, strict container CPU/memory limits, adversarial PDF fixtures, and a fail-closed state so a file cannot become recruiter-accessible until scanning succeeds.

### 2. AI matching governance and evaluation

Treat match scores as advisory only. Build a documented, representative evaluation set with job-relevance criteria, prompt-injection fixtures, repeatability checks, and review of subgroup performance where lawful and appropriate. Persist model/version and prompt/evaluation provenance if the product requires reproducibility. Make uncertainty and human-review expectations clear in the UI. Obtain qualified legal/privacy review before real-candidate use; this review does not assess compliance with employment or AI regulations.

### 3. Password policy follow-up

The API and registration/reset interfaces now enforce a 12-code-point minimum and a 72-byte UTF-8 maximum. Login remains backward-compatible for existing accounts. Consider breached-password screening as a separate enhancement; do not add arbitrary composition rules or silently invalidate existing credentials.

### 4. Structured operational logging

Replace raw error-object logging in controllers/provider integrations with structured, redacted fields (request/correlation ID, safe error code/name, operation, and non-sensitive context). Explicitly exclude tokens, cookies, reset links, passwords, resume contents, provider secrets, and unnecessary personal data. Add tests around log redaction where practical.

### 5. Operational assurance for audit evidence

The outbox and signed checkpoints improve traceability but do not create a tamper-proof ledger. Protect the signing key separately from MongoDB, export checkpoint evidence to an independent security boundary, preserve historical keys for verification, and define retention/legal-hold decisions operationally. Monitor dead-letter events and periodically test restore plus checkpoint verification.

## Verification and limitations

- Reviewed the current `main` source at the exact commit shown above, including authentication/session handling, route rate limits, job validation/schema, upload routes/controllers, AI service, audit outbox/checkpoint logic, and security headers.
- This was a static review. No penetration test, load test, malware scan, fairness evaluation, live provider test, or production deployment was performed.
- The post-merge main GitHub Actions run for this reviewed commit completed successfully: [run #46812580943](https://github.com/matiur25580/ats-recruitment/actions/runs/46812580943).
- Deployment remains a manual owner-controlled step and was not triggered.
