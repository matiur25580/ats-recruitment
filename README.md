<div align="center">

# HireFlow

**AI-assisted Applicant Tracking System for candidate discovery and recruiter workflows.**

[![CI](https://github.com/matiur25580/ats-recruitment/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/matiur25580/ats-recruitment/actions/workflows/ci.yml)
[![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-22-43853d?logo=node.js&logoColor=white)](https://nodejs.org/)
[![MongoDB](https://img.shields.io/badge/Database-MongoDB-47a248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)


</div>

## Contents

- [Overview](#overview)
- [Who HireFlow serves](#who-hireflow-serves)
- [Core capabilities](#features)
- [Illustrative dashboard gallery](#illustrative-dashboard-gallery)
- [Technology stack](#technology-stack)
- [Architecture](#architecture)
- [Repository structure](#repository-structure)
- [Local setup](#run-locally)
- [API overview](#api-overview)
- [Security, privacy, and responsible AI](#security-and-privacy)
- [Testing and CI](#testing-and-quality-checks)
- [Auditability and operational reliability](#search-pagination-and-auditability)
- [Production verification](#manual-integration-smoke-test)
- [Roadmap and known limitations](#production-readiness-checklist)
- [Contribution and license](#contribution-workflow)

---

## Overview

HireFlow is a full-stack recruitment platform that connects candidate and recruiter workflows in one application.

Candidates can build a professional profile, manage a private PDF resume, explore job openings, submit applications, and track their progress. Recruiters can publish roles, review applicants for their own vacancies, access candidate resumes securely, and manage application statuses.

The platform also includes **AI-assisted resume-to-job analysis** using Google Gemini. Its output is an advisory matching signal—not a hiring decision or a substitute for human review.

> **Project status:** HireFlow is an actively developed portfolio project. Core candidate and recruiter workflows, API integration tests, and browser checks are implemented. External services such as Cloudinary, Gemini, and SMTP require valid configuration and separate production verification. This demo is not a production hiring service; use test data only.

## Who HireFlow serves

| Persona | Primary workflow | Value |
|---|---|---|
| Candidates | Profile, resume, job discovery, application tracking | Keep career information and application progress organized |
| Recruiters | Vacancy management, applicant review, resume access | Manage job-specific hiring workflows |
| Administrators | Platform overview, audit explorer, compliance summaries | Review aggregate activity and audit evidence |

## Features

### Candidate experience
- Candidate registration and sign-in with clear validation and login feedback.
- Short-lived access tokens, rotating HttpOnly refresh cookies, replay detection, and device-level session revocation.
- Password recovery using hashed, single-use tokens that expire after 30 minutes.
- Editable profile with headline, summary, location, contact details, skills, work history, and education.
- Profile completion checklist.
- Private PDF resume upload, replacement, viewing, and deletion.
- Job discovery, application submission, and application status tracking.

### Recruiter experience
- Dashboard with job and application metrics.
- Create and manage job posts, including role details, requirements, location, salary, job type, and experience level.
- Review applicants for recruiter-owned jobs.
- Access resumes through short-lived private download links.
- Move applications through Pending, Reviewed, Accepted, and Rejected.
- Email notifications for new applications and status changes when SMTP is configured.

### AI-assisted resume matching
- Extract text from uploaded PDF resumes.
- Compare resume content with job descriptions and requirements using Gemini.
- Return a validated match score and concise summary.
- Handle unavailable AI configuration or analysis gracefully.
- Apply bounded provider timeouts, transient-only retries, and per-process concurrency limits.
- Emit limited operational metrics without recording prompts, resume text, model output, or credentials.

**Responsible use:** AI scores can be incomplete or biased. Recruiters should assess candidates using job-relevant evidence and human review, and must not use an AI score as the sole hiring criterion.

## Illustrative dashboard gallery

> **Visual disclaimer:** All 12 images below are illustrative SVG mockups with fictional/sample values. They are not screenshots captured from the deployed application and do not prove that every depicted screen or action is currently implemented. They communicate product direction and workflow concepts only.

### 01 · Candidate dashboard
A candidate home view concept for career activity, application progress, and profile readiness.

<p align="center"><img src="docs/images/dashboard-01.svg" alt="Illustrative candidate dashboard mockup" width="100%" /></p>

### 02 · Job discovery
A job-search concept for exploring opportunities and narrowing roles by relevant criteria.

<p align="center"><img src="docs/images/dashboard-02.svg" alt="Illustrative job discovery mockup" width="100%" /></p>

### 03 · Application tracker
A consolidated application-status concept that makes review progress easier to follow.

<p align="center"><img src="docs/images/dashboard-03.svg" alt="Illustrative application tracker mockup" width="100%" /></p>

### 04 · Candidate profile
A structured profile concept covering skills, experience, education, and resume readiness.

<p align="center"><img src="docs/images/dashboard-04.svg" alt="Illustrative candidate profile mockup" width="100%" /></p>

### 05 · AI resume insights
An advisory resume-to-role analysis concept that keeps human judgement central.

<p align="center"><img src="docs/images/dashboard-05.svg" alt="Illustrative AI resume insights mockup" width="100%" /></p>

### 06 · Application details
A timeline concept for application status and important review milestones.

<p align="center"><img src="docs/images/dashboard-06.svg" alt="Illustrative application details mockup" width="100%" /></p>

### 07 · Recruiter hiring overview
A recruiter summary concept for vacancies, incoming applications, and hiring activity.

<p align="center"><img src="docs/images/dashboard-07.svg" alt="Illustrative recruiter overview mockup" width="100%" /></p>

### 08 · Job management
A vacancy-management concept for organizing role details and publication status.

<p align="center"><img src="docs/images/dashboard-08.svg" alt="Illustrative job management mockup" width="100%" /></p>

### 09 · Applicant pipeline
A searchable applicant workflow concept with status-oriented review.

<p align="center"><img src="docs/images/dashboard-09.svg" alt="Illustrative applicant pipeline mockup" width="100%" /></p>

### 10 · Candidate review
A focused recruiter review concept bringing candidate profile and resume context together.

<p align="center"><img src="docs/images/dashboard-10.svg" alt="Illustrative candidate review mockup" width="100%" /></p>

### 11 · Application review
A human-led decision-support concept for status updates and recruiter notes.

<p align="center"><img src="docs/images/dashboard-11.svg" alt="Illustrative application review mockup" width="100%" /></p>

### 12 · Recruitment analytics
A high-level concept for hiring funnel trends and operational insights.

<p align="center"><img src="docs/images/dashboard-12.svg" alt="Illustrative recruitment analytics mockup" width="100%" /></p>

---

## Technology stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite |
| Styling and UI | Tailwind CSS 4, custom CSS, Lucide React, React Hot Toast |
| Routing and API | React Router, Axios |
| Visualization | Recharts |
| Backend | Node.js 22, Express 5, TypeScript |
| Database | MongoDB, Mongoose |
| Authentication | 10-minute JWT access tokens, rotating HttpOnly refresh cookies, MongoDB sessions, bcryptjs |
| Resume storage | Cloudinary private raw resources |
| AI analysis | Google Gemini API, pdf-parse v2 |
| Email | Nodemailer, configurable SMTP |
| CI | GitHub Actions |

## Architecture

```text
React + TypeScript (Vite)
          |
          | Axios + in-memory access JWT / HttpOnly refresh cookie
          v
     Express REST API
          |
          +-- Authentication and role middleware
          +-- Controllers and application workflows
          +-- Mongoose / MongoDB
          +-- Cloudinary (private PDF resumes)
          +-- Gemini (optional resume analysis)
          +-- Nodemailer (optional email notifications)
```

### Repository structure

```text
.
├── client/
│   └── src/
│       ├── pages/          # Candidate and recruiter screens
│       ├── services/       # Shared Axios API client
│       ├── components/     # Reusable UI components
│       └── App.tsx         # Routes and route guards
├── server/
│   └── src/
│       ├── config/         # Cloudinary configuration
│       ├── controllers/    # API business logic
│       ├── middlewares/    # Authentication and role checks
│       ├── models/         # Mongoose schemas
│       ├── routes/         # REST API routes
│       └── utils/          # AI, JWT, and email helpers
├── docs/
│   └── PROJECT_LEARNING_GUIDE.md
└── .github/workflows/
    └── ci.yml
```

## Run locally

### Prerequisites
- Node.js 22 or a compatible supported release
- npm
- MongoDB (local or hosted)
- Cloudinary account for private resume storage
- Gemini API key for AI resume analysis
- SMTP credentials for email notifications

Cloudinary, Gemini, and SMTP are optional if you are not testing their respective integrations.

### 1. Clone the repository

```bash
git clone https://github.com/matiur25580/ats-recruitment.git
cd ats-recruitment
```

### 2. Install backend dependencies

```bash
cd server
npm ci
```

### 3. Configure the backend

Create `server/.env`:

```dotenv
PORT=5000
MONGO_URI=mongodb://127.0.0.1:27017/ats_recruitment
JWT_SECRET=replace_with_a_random_secret_at_least_32_characters_long
CORS_ORIGIN=http://localhost:5173

# Optional: required to create and verify signed audit integrity checkpoints (32+ random bytes)
AUDIT_INTEGRITY_KEY=

# Required only for private resume upload and delivery
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

# Optional: AI resume analysis
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_REQUEST_TIMEOUT_MS=12000
GEMINI_MAX_ATTEMPTS=2
GEMINI_RETRY_BASE_DELAY_MS=250
GEMINI_MAX_CONCURRENT_REQUESTS=3

# Optional: email notifications
EMAIL_USER=
EMAIL_PASS=
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
EMAIL_FROM=
CLIENT_URL=http://localhost:5173
```

Use a strong, unique JWT secret. Keep real credentials out of source control.

### 4. Start the backend

From the `server` directory:

```bash
npm run dev
```

The API listens on port `5000` by default. Verify it at:

```text
http://localhost:5000/health
```

### 5. Install and start the frontend

In a second terminal:

```bash
cd client
npm ci
npm run dev
```

Open the Vite URL shown in the terminal (normally `http://localhost:5173`). During local development, Vite proxies `/api` requests to `http://localhost:5000`.

If the API uses a different origin, create `client/.env`:

```dotenv
VITE_API_URL=https://your-api-domain.example/api
```

When omitted, the frontend uses the relative `/api` base path.

## API overview

All endpoints are mounted under `/api`.

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/auth/register` | Public | Register a candidate |
| POST | `/auth/login` | Public | Sign in |
| POST | `/auth/forgot-password` | Public | Request password reset |
| POST | `/auth/reset-password` | Public | Reset password with one-time token |
| POST | `/auth/refresh` | Refresh cookie | Rotate refresh token and issue a new access token |
| POST | `/auth/logout` | Refresh cookie | Revoke current session |
| GET | `/auth/sessions` | Authenticated | List active sessions |
| DELETE | `/auth/sessions/:sessionId` | Authenticated | Revoke one owned session |
| GET | `/jobs` | Public | Browse job records |
| POST | `/jobs` | Recruiter | Create a job |
| POST | `/applications/:jobId` | Candidate | Apply for a job |
| GET | `/applications/my-applications` | Candidate | View own applications |
| GET | `/applications/:jobId` | Recruiter / owner | View applicants for an owned job |
| GET | `/applications/:appId/resume` | Candidate / owning recruiter | Get a short-lived resume URL |
| PUT | `/applications/:appId/status` | Recruiter / owner | Update application status |
| GET / PUT | `/profile` | Candidate | Read or update own profile |
| POST / GET / DELETE | `/profile/resume` | Candidate | Manage own resume |
| GET | `/stats/recruiter` | Recruiter | Read recruiter metrics |
| GET | `/admin/overview` | Admin | Read aggregate platform metrics |
| GET | `/admin/audit-logs` | Admin | Read filtered audit events |

Protected endpoints expect a JWT bearer token:

```http
Authorization: Bearer <your-jwt>
```

## Security and privacy

- Public registration creates a **candidate** account; the server ignores client-supplied role values.
- Passwords are hashed with bcrypt.
- Password-reset tokens are cryptographically random, stored as SHA-256 hashes, single-use, and expire after 30 minutes. Resetting a password increments the session version so previously issued JWTs stop working.
- Protected requests verify short-lived JWTs, load the current user, compare account token versions, and check the referenced MongoDB session is active.
- Refresh tokens are random opaque credentials stored only as SHA-256 hashes in MongoDB; the browser receives them only in HttpOnly cookies. Refresh rotation detects replay and revokes the affected session.
- Users can review active devices and revoke one session immediately. Password resets invalidate existing sessions.
- Role middleware restricts candidate and recruiter actions.
- Recruiter access to applications and resumes is scoped to jobs owned by that recruiter.
- Resume PDFs are stored as private Cloudinary resources. The API checks ownership before issuing short-lived download links.
- Upload endpoints enforce file-size limits and verify PDF content signatures.
- Shared MongoDB-backed rate limits apply per client IP and authenticated account to job browsing, application submissions (including the AI analysis path), resume uploads/download links, status-change notifications, and password-reset emails. Counters fail closed if the shared store is unavailable.
- Configure `CORS_ORIGIN` for the exact production frontend origin(s); store secrets in environment variables or deployment secret stores.

**Login privacy:** Unknown-email and incorrect-password attempts return the same generic response. The server also performs a dummy bcrypt comparison for unknown accounts to reduce timing-based account enumeration. Authentication endpoints remain rate-limited.

## Testing and quality checks

### Frontend (`client`)

| Command | Purpose |
|---|---|
| `npm run dev` | Start Vite |
| `npm run build` | Build frontend |
| `npm run lint` | Run Oxlint |
| `npm run preview` | Preview production build |
| `npx playwright test` | Run browser tests (install Playwright and Chromium first) |

### Backend (`server`)

| Command | Purpose |
|---|---|
| `npm run dev` | Start TypeScript API |
| `npm run build` | Compile TypeScript |
| `npm start` | Start compiled API |

The CI workflow runs backend validation and MongoDB-backed API integration tests, alongside Playwright browser checks for registration, login, password recovery, and candidate/recruiter dashboards across desktop and mobile viewports.

Cloudinary, SMTP, and Gemini provider calls are not treated as live checks in normal CI. The repository also includes a manual production integration smoke workflow for testing configured external services with real credentials.

## Search, pagination, and auditability

- Job listings support server-side pagination and search, with public filters for job type, experience level, and location.
- Recruiter job lists support status filtering.
- Recruiter applicant lists support pagination, candidate name/email or cover-letter search, and application status filtering.
- Admin audit logs support pagination, exact filters, bounded literal search, and safe CSV evidence export.
- Administrators can create HMAC-SHA256 checkpoints for bounded UTC audit ranges and verify the current records against the signed digest.
- Admin compliance reports summarize audit event volumes by action, entity type, and UTC day without exposing actor identities or event metadata.
- Audit evidence retention, legal-hold handling, key custody, and integrity limitations are documented in [the audit retention policy](docs/AUDIT_RETENTION_POLICY.md).
- Structured operational logging, request correlation, and sensitive-data redaction are documented in the [operational logging review](docs/OPERATIONAL_LOGGING_REVIEW.md).
- Gemini timeout, retry-budget, and admin-only provider metrics behavior are documented in [AI provider reliability](docs/AI_PROVIDER_RELIABILITY.md).
- Audit events cover job creation/updates/status changes, application submissions/status changes, and recruiter notes. Safe metadata is recorded—not resume bytes, credentials, or request bodies.
- SMTP supports Gmail or a generic provider. Notification delivery retries once; a failed notification does not roll back a saved application or status change.

### Manual integration smoke test

The `Production integration smoke test` workflow is manually dispatched. It checks the deployed API and frontend, uploads and downloads a temporary private PDF through Cloudinary, sends the PDF for Gemini analysis, and sends a test email through the configured SMTP provider. The temporary Cloudinary object is deleted after the run.

Before running it, configure the GitHub Actions environment `production-smoke` with these secrets:

- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `GEMINI_API_KEY`
- `EMAIL_USER`
- `EMAIL_PASS`
- `SMOKE_TEST_EMAIL` (a mailbox you control)

And these environment variables:

- `SMOKE_API_URL` (deployed API origin; the workflow checks `/health`)
- `SMOKE_FRONTEND_URL` (deployed frontend origin)
- Optional: `GEMINI_MODEL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `EMAIL_FROM`

A successful SMTP handoff does not prove inbox placement. Check the destination inbox and provider delivery logs.

## Production-readiness checklist

Before using real candidate data, additionally verify the production ClamAV-compatible scanner is reachable. Production scanner misconfiguration or unavailability is designed to fail closed; local development may run with scanning disabled when not configured.

Before treating a deployment as production-ready:

1. Run the integration smoke workflow with real Cloudinary, SMTP, and Gemini credentials; inspect the received email and provider logs.
2. Verify HTTPS, exact CORS origins, frontend API URL, secret configuration, and database connectivity.
3. Load-test production-like infrastructure and validate MongoDB backup and restore.
4. Define monitoring, incident response, privacy retention, and applicable compliance policies.
5. Consider email verification, account lifecycle controls, and optional MFA.

A passing CI run demonstrates that the checked-in code builds and the automated tests pass. A successful smoke run verifies only the external requests it exercises; neither is a certification of legal or compliance readiness.

## Roadmap and future product opportunities

The following are **planned directions, not shipped features**. They represent relevant enterprise ATS capabilities that could be added with appropriate authorization, audit coverage, tests, and operational controls:

1. Structured interview kits and scorecards for consistent, job-related feedback.
2. Candidate consent, retention, and deletion workflows for stronger privacy lifecycle management.
3. Recruiter collaboration, review assignments, and explicit ownership across hiring teams.
4. Calendar and email-provider integrations to reduce manual coordination.
5. Configurable hiring stages and workflow automation for organization-specific processes.
6. Deeper funnel and time-to-hire analytics for evidence-based process improvement.
7. Standards-based ATS/HRIS integration interfaces for enterprise interoperability.

## Contribution workflow

Keep feature work on a dedicated branch and open a pull request into `main`; do not push feature work directly to `main`.

Before opening a pull request:
1. Run frontend lint and production build.
2. Run the backend TypeScript build.
3. Add or update tests for changed behavior.
4. Review authorization and ownership checks for protected API routes.
5. Ensure no secrets or personal resume data are committed.

## License

No license file is currently included. Contact the repository owner before redistributing or reusing this project.

---

## Author

**Matiur Rahaman** · Full-Stack Developer

- GitHub: [@matiur25580](https://github.com/matiur25580)
- Email: [rahamanmatiur397@gmail.com](mailto:rahamanmatiur397@gmail.com)

Built as a solo project with React, TypeScript, Node.js, Express, MongoDB, JWT authentication, Cloudinary, and Gemini AI.
