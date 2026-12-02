# Backend API integration tests

The integration suite uses a real MongoDB instance and the built Express application. It does not use the production database or real Cloudinary/SMTP credentials.

## Run locally

From the `server` directory:

```bash
npm ci
npm run build
MONGO_URI=mongodb://127.0.0.1:27017/hireflow_integration_test?replicaSet=rs0 \
JWT_SECRET=integration-test-secret-at-least-32-characters \
CLOUDINARY_CLOUD_NAME=test-cloud \
CLOUDINARY_API_KEY=123456789 \
CLOUDINARY_API_SECRET=test-cloudinary-secret \
npm test
```

Run MongoDB as a replica set before the test command (the suite exercises multi-document transactions):

```bash
mongod --replSet rs0 --bind_ip 127.0.0.1 --port 27017
# In another terminal, once per local data directory:
mongosh --eval 'rs.initiate({_id: "rs0", members: [{_id: 0, host: "127.0.0.1:27017"}]})'
```

Use a dedicated disposable test database. The integration suite drops that database when it finishes.

## Coverage

- Public registration cannot assign privileged roles; duplicate registration and login behavior
- Bearer token validation for missing, malformed, expired, incorrectly signed and stale-session tokens; role-based endpoint restrictions
- Login password verification is performed exactly once for an existing account with an incorrect password
- Recruiter job creation, ownership checks, job closing, and rejection of applications to closed jobs
- Duplicate application prevention before external resume storage is called
- Candidate response privacy (no recruiter notes or private storage identifiers)
- Recruiter-only application visibility and note creation
- Application and candidate-profile resume upload flows using a deterministic Cloudinary SDK stub, private download URL generation, and profile resume deletion
- Admin-only paginated audit feed, safe activity metadata, and transactional outbox rollback/retry/idempotency
- SMTP input validation, transient retry and permanent failure behavior using a fake transport
- Resume download authorization for the candidate and owning recruiter, with unrelated recruiters denied
- Resume upload rejection for malformed PDF envelopes before Cloudinary storage; structurally valid one-page PDF fixtures for profile/application upload integration tests
- Oversized resume files are rejected with HTTP 413 before Cloudinary storage; multipart field/part limits and per-process concurrency guard are enforced in middleware but still need dedicated load/abuse testing
- Application status history, idempotent updates, allowed transitions, and candidate write denial
- AI matching preprocessing and output validation: personal/demographic field minimization, bounded untrusted prompt data, injection-like fixtures, strict JSON schema, and protected-attribute summary rejection
- Gemini provider reliability: bounded per-attempt timeout, retryable vs permanent error classification, maximum retry budget, per-process concurrency ceiling, and privacy-safe operational event counters

Cloudinary is replaced with a deterministic SDK stub: tests exercise the upload controller, validation, persistence, authorization, URL generation and cleanup paths, but do not contact a real Cloudinary account or download a real remote file. SMTP retry behavior is tested with an injected fake transport; live delivery is not attempted. Gemini is not invoked against a live API, and the integration test uses a synthetic structurally valid one-page PDF fixture to verify graceful AI unavailability.

Resume upload validation uses the installed `pdf-parse` v2 parser. Tests use a small synthetic one-page PDF generated in the test file; they do not include malware scanning or adversarial parser corpus coverage. The local concurrency ceiling is process-local and should be load-tested against the deployment's memory limits.

The AI matching unit tests use synthetic fixtures only. They verify deterministic preprocessing and output validation, not statistical fairness or model behavior across real-world populations. A live provider evaluation and a governed fairness assessment remain separate operational activities.

Gemini provider reliability tests use injected operations and synthetic errors. They verify bounded retry/timeout configuration and in-process concurrency behavior without calling Gemini. The concurrency ceiling is per Node.js process, and structured event counters are ephemeral; production-wide aggregation requires the deployment's metrics/logging platform.
