# HireFlow Architecture & Security Audit

**Audit date:** 2026-12-02  
**Reviewed ref:** `main` at `d7c306759837717974b3e5239d6903a4e1ddc503`  
**Scope:** Static review of the Express/TypeScript API, Mongoose models, authentication and authorization middleware, file-upload flows, AI resume analysis, React API client, CI workflow, and existing integration tests.

> This is a source-level review, not a penetration test or production certification. No production credentials, live user data, external provider accounts, or deployed infrastructure were accessed. Findings below are confirmed from the reviewed code unless explicitly marked as a recommendation.

## Executive summary

HireFlow already has a meaningful security foundation: public registration forces the candidate role; protected routes reload the user from MongoDB; recruiter operations check job ownership; candidate and recruiter resume access is ownership-checked; resume files are stored as private Cloudinary resources and delivered with short-lived signed URLs; reset tokens are random, hashed, single-use, and expire; auth attempts use a MongoDB-backed rate limiter; and the CI suite exercises API authorization, ownership, password reset, and browser workflows.

The next hardening work should focus on reducing credential/session exposure, protecting all expensive endpoints, adding standard HTTP security controls, bounding untrusted content consistently, and making operational/audit guarantees explicit.

## Findings

### HFS-01 — Login reveals whether an account exists
**Severity:** Medium  
**Evidence:** `server/src/controllers/authController.ts` — `loginUser` returns HTTP 404 with “This email does not exist” for an unknown email, and HTTP 401 with “Incorrect password” for an existing account with a wrong password. The README also documents this behavior.

**Risk:** An unauthenticated caller can enumerate registered email addresses. This is especially sensitive for a recruitment platform where account membership may reveal candidate or recruiter relationships.

**Recommended change:** Return the same status and generic message for both unknown-account and wrong-password cases. Consider performing a bcrypt comparison against a fixed dummy hash when no user exists to reduce timing differences. Update integration tests and user-facing copy together.

### HFS-02 — Access JWT lifetime is 30 days and stored in localStorage
**Severity:** High  
**Evidence:** `server/src/utils/generateToken.ts` signs access tokens with `expiresIn: '30d'`. `client/src/services/api.ts` stores/reads the bearer token from `localStorage`.

**Risk:** A stolen token can remain usable for a long period. Browser JavaScript, including injected script after an XSS flaw, can read localStorage. The current token-version mechanism supports broad revocation after password reset, but there is no short-lived access-token plus refresh-token rotation/session-management flow.

**Recommended change:** Design a staged session migration: short-lived access tokens; refresh tokens stored as hashed server-side session records; refresh rotation and reuse detection; explicit logout/session revocation; session inventory/revocation; and secure, HttpOnly, SameSite cookie handling for refresh credentials with appropriate CSRF protection. Coordinate backend and frontend changes and test rotation, replay, expiry, logout, and password-reset revocation. Do not merely shorten the JWT expiry without implementing a usable renewal flow.

### HFS-03 — Standard HTTP security headers are not configured
**Severity:** Medium  
**Evidence:** `server/src/server.ts` configures CORS, JSON parsing, logging, routes, and health endpoints, but no Helmet/security-header middleware is present in the reviewed server setup.

**Risk:** The API does not centrally set common browser-facing security headers such as content-type sniffing protection, frame restrictions, and an appropriate referrer policy. CSP should be designed for the frontend hosting layer and not blindly copied to the API.

**Recommended change:** Add Helmet with an explicitly reviewed API-compatible policy. Verify headers with integration tests and confirm the frontend's own hosting headers separately.

### HFS-04 — Rate limiting is limited to authentication routes
**Severity:** Medium  
**Evidence:** `server/src/routes/authRoutes.ts` applies the MongoDB-backed `authRateLimit` to register/login/forgot/reset. Job search, application submission, AI resume analysis, resume upload/download-link issuance, and other API routes do not have a route-specific rate limit in the reviewed route setup.

**Risk:** Auth abuse is throttled, but expensive or data-heavy endpoints can still be called at high volume. Application submission can invoke Cloudinary and Gemini, while search and resume-link routes can consume database/provider resources.

**Recommended change:** Introduce route-class limits with distinct budgets for public reads, authenticated writes, file uploads, AI analysis, and email-triggering actions. Keep limits shared across instances (MongoDB or Redis), key by authenticated user where appropriate plus trusted client IP, and return Retry-After. Ensure proxy trust is correctly configured before relying on client IP.

### HFS-05 — Job content fields and requirements are not consistently bounded
**Severity:** Medium  
**Evidence:** `server/src/controllers/jobController.ts` validates that title/description are non-empty and requirements are strings, but does not cap title/description length, requirements count, or each requirement's length. `server/src/models/Job.ts` also has no maxlength constraints for title/description/requirements.

**Risk:** A recruiter can persist unusually large content within the 1 MB JSON body limit. This increases database/storage and search costs and can pass unexpectedly large text to the AI analysis prompt (which is later truncated, but the stored data remains unbounded at the field level).

**Recommended change:** Define explicit product limits (for example title 160, description 20,000, up to 50 requirements of 300 characters each, subject to UI compatibility), enforce them at the API boundary and schema, and add boundary tests. Keep limits aligned with AI prompt limits and documentation.

### HFS-06 — File-upload endpoints rely on MIME metadata plus a PDF signature check
**Severity:** Medium  
**Evidence:** `server/src/routes/profileRoutes.ts` and `server/src/routes/applicationRoutes.ts` use in-memory Multer storage with a 5 MB limit and accept `application/pdf`; controllers check the `%PDF-` prefix before Cloudinary upload.

**Risk:** The signature check is useful but does not establish that a PDF is safe to parse or free of embedded active content, malformed structures, or parser resource-exhaustion cases. In-memory uploads also multiply memory pressure under concurrent requests.

**Recommended change:** Preserve the 5 MB bound; add upload-specific rate limits and concurrency controls; validate parsing/resource limits; consider malware scanning or quarantine before recruiter access; and avoid treating MIME/signature checks as malware protection. Add malformed and adversarial PDF test fixtures.

### HFS-07 — Audit event persistence is best-effort
**Severity:** Medium (higher if audit events are used for compliance evidence)  
**Evidence:** `server/src/utils/audit.ts` catches and logs AuditLog persistence errors without failing or retrying the associated business operation.

**Risk:** A job/application state change can succeed even when its corresponding audit event is lost. This is an intentional availability trade-off, but it means the current audit log is not a guaranteed compliance ledger.

**Recommended change:** Decide and document the guarantee. For compliance-grade traceability, use a transactional/outbox approach (where supported), durable retries, monitoring/alerting for failed audit writes, and tamper-resistant retention controls. Do not label the existing best-effort log as immutable or guaranteed.

### HFS-08 — AI matching output is validated structurally but needs fairness and adversarial evaluation
**Severity:** Medium  
**Evidence:** `server/src/utils/aiService.ts` bounds extracted text, instructs Gemini to ignore instructions embedded in resume/job data and not use protected characteristics, and validates the returned score/summary. The README correctly states that the score is advisory and not a hiring decision.

**Risk:** Prompt instructions and JSON validation do not prove that model outputs are unbiased, job-relevant, stable, or resistant to adversarial documents. A numeric score can be over-trusted by recruiters even with a disclaimer.

**Recommended change:** Add a documented evaluation set and rubric, job-relevant category breakdowns, prompt-injection fixtures, regression tests, model/version provenance, monitoring for missing/failed analysis, and a UI explanation that avoids presenting the score as an objective probability or automated decision. Obtain appropriate legal/privacy review before real-candidate use.

### HFS-09 — Password policy is minimum length only
**Severity:** Low–Medium  
**Evidence:** `server/src/utils/validation.ts` accepts any password with at least eight characters.

**Risk:** This is weaker than modern password guidance if users choose common or compromised passwords. Complexity rules alone are not a sufficient remedy.

**Recommended change:** Adopt a longer minimum (for example 12 characters), permit long passphrases, enforce a sensible maximum, and consider breached-password screening. Avoid arbitrary composition rules that harm usability.

### HFS-10 — Error and operational logging should be reviewed for data minimization
**Severity:** Low–Medium  
**Evidence:** Several controllers log raw error objects (for example upload, job, application, and AI failure paths), while central request logging is structured and avoids request bodies and credentials.

**Risk:** Provider/database exceptions may contain identifiers or operational details. Logging raw error objects can make log redaction and retention harder to reason about.

**Recommended change:** Standardize structured error logging with request ID, safe error code/name, and a redacted message. Never log tokens, resume text/bytes, passwords, reset links, or provider secrets.

## Positive controls observed

- Registration explicitly assigns `role: 'candidate'` and ignores client-supplied role values.
- Authentication verifies JWTs, reloads the current user, and checks token version.
- Recruiter job mutations and applicant/resume access check recruiter ownership server-side.
- Candidate application listing excludes recruiter notes and private resume identifiers.
- Resume storage uses private Cloudinary resources; download links are short-lived.
- Password-reset tokens are generated with cryptographic randomness, stored as SHA-256 hashes, expire, and are single-use.
- Authentication throttling uses atomic MongoDB counters and fails closed when its store is unavailable.
- Public job search escapes user-provided regular-expression input and clamps page size.
- CI includes backend build/tests and Playwright browser checks; integration tests cover several authorization and ownership boundaries.

## Recommended implementation order

1. **Immediate security patch:** generic login errors; add Helmet/security headers; strengthen bounded input validation for job fields; add tests.
2. **Abuse protection:** route-class rate limits, especially AI, uploads, application submission, and email-triggering endpoints.
3. **Session architecture:** short-lived access tokens plus refresh rotation, logout, session revocation, and frontend migration.
4. **Upload safety:** parser limits, adversarial fixtures, scanning/quarantine decision, and concurrency controls.
5. **Audit reliability:** durable outbox/retry and operational alerting if audit events are relied on for compliance.
6. **AI governance:** evaluation, explainability, model provenance, and human-review safeguards.

## Verification status and limitations

- Reviewed source files and repository configuration on the stated `main` commit.
- This document does not claim that a penetration test, live provider test, load test, malware scan, or production deployment was performed.
- The post-merge GitHub Actions CI run was still in progress at the time of this audit snapshot: [run #46802881080](https://github.com/matiur25580/ats-recruitment/actions/runs/46802881080).
- No production deployment was triggered or changed.
