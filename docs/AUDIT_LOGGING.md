# Audit Logging and Operational Guarantees

HireFlow records security-relevant and business-state events in the MongoDB \`AuditLog\` collection. The admin-only feed is available at \`GET /api/admin/audit-logs\`. New writes use a transactional outbox so the business mutation and its audit intent commit or roll back together.

## Event contract and privacy

Each event stores the actor, action, entity type and identifier, bounded metadata, an optional server-generated request correlation ID, and a server-generated creation timestamp. Events cover job creation/update/lifecycle changes, application submission/status changes/recruiter notes, and session creation/refresh/replay detection/logout/revocation/password reset.

Metadata is recursively bounded and sanitized. Keys associated with passwords, tokens, secrets, cookies, authorization headers, resumes, uploaded files/documents, request bodies, email, phone, addresses, and IP addresses are excluded. Values, nesting, arrays, and total serialized size are capped. Do not add raw candidate content, credentials, reset links, signed URLs, or uploaded document contents to audit metadata.

## Operational request and error logging

HTTP request logs use a server-generated request ID and Express route templates; raw URLs, query strings, and dynamic path parameter values are excluded. Controller/provider failures use the shared safe logger and record only bounded event/operation identifiers, safe error class/code, and available request correlation context. Error messages, stack traces, request bodies, prompts, resume content, tokens, cookies, and provider secrets are not serialized. See [the operational logging review](OPERATIONAL_LOGGING_REVIEW.md) for the field contract, regression tests, and deployment limitations.

## Transactional outbox architecture

- Each audited business mutation runs inside \`withAuditTransaction\`.
- The business document write and an immutable-payload \`AuditOutbox\` row are inserted in the same MongoDB transaction.
- If either operation fails, MongoDB aborts both; a committed business mutation cannot be missing its corresponding outbox intent.
- A background worker polls every two seconds, atomically claims pending work with a 60-second lease, and writes the final \`AuditLog\` record.
- \`AuditLog.eventId\` has a unique sparse index. If a worker crashes after inserting the audit row but before marking the outbox item delivered, the next attempt sees the duplicate event ID and safely acknowledges delivery without creating a duplicate.
- Outbox payload fields are immutable at the Mongoose schema layer. Mutable delivery state tracks pending, processing, delivered, or dead-letter status.

External side effects (email, Cloudinary uploads, AI calls) are deliberately outside database transactions. Their own retry/idempotency policies remain separate; this outbox covers database audit events, not external message delivery.

## Retry and recovery

Failed audit inserts are retried with exponential backoff beginning at one second and capped at one hour. After 12 failed attempts, the row moves to \`dead\` and a structured \`audit_outbox_dead_lettered\` log is emitted. Processing leases allow another worker to reclaim work after a process crash. The worker does not log event metadata, credentials, or document contents.

Operational checks (run against the application database):

\`\`\`javascript
db.auditoutboxes.countDocuments({ status: 'pending' })
db.auditoutboxes.countDocuments({ status: 'processing' })
db.auditoutboxes.countDocuments({ status: 'dead' })
db.auditoutboxes.find({ status: 'dead' }, { eventId: 1, action: 1, attempts: 1, lastErrorCode: 1, createdAt: 1 }).sort({ createdAt: 1 })
\`\`\`

After investigating the root cause, an operator may requeue a specific dead-letter event without changing its immutable payload:

\`\`\`javascript
db.auditoutboxes.updateOne(
  { eventId: '<verified-event-id>', status: 'dead' },
  { $set: { status: 'pending', attempts: 0, nextAttemptAt: new Date() }, $unset: { lastErrorCode: 1, lockedAt: 1, lockedBy: 1 } }
)
\`\`\`

Alert on non-zero dead-letter counts, sustained pending backlog, and structured \`audit_outbox_dispatch_failed\` / \`audit_outbox_dead_lettered\` logs. Review oldest pending age and retry exhaustion as part of operations.

## MongoDB topology and deployment requirements

Multi-document transactions require MongoDB running as a replica set or sharded cluster. The application checks topology during startup and fails fast on a standalone server. CI starts a single-node MongoDB 7 replica set; for local testing, run:

\`\`\`bash
mongod --replSet rs0 --bind_ip 127.0.0.1 --port 27017
\`\`\`

In a second terminal, initialize it once:

\`\`\`bash
mongosh --eval 'rs.initiate({_id: "rs0", members: [{_id: 0, host: "127.0.0.1:27017"}]})'
\`\`\`

Then use:

\`\`\`text
MONGO_URI=mongodb://127.0.0.1:27017/hireflow_integration_test?replicaSet=rs0
\`\`\`

Ensure the production MongoDB deployment is transaction-capable before deploying this application change. This repository change does not provision or modify production infrastructure.

## Access, retention, and integrity boundaries

- Only platform administrators can read the paginated audit feed.
- AuditLog records are append-only through the Mongoose application model. Database administrators with direct collection privileges can still modify records; use least-privilege database roles and external immutable backups for stronger tamper resistance.
- Outbox payload fields are immutable through Mongoose, but privileged database operators can still alter database records.
- No TTL index is configured. Retention and deletion must follow an explicit legal, privacy, and operational policy.
- Back up both \`AuditLog\` and \`AuditOutbox\` with the application database and verify restore procedures.
- This design makes business-write + audit-intent atomic and final audit projection idempotent; it is not a tamper-proof ledger or a regulatory compliance certification.

## Admin operations dashboard and alert signals

The administrator dashboard includes an audit pipeline panel backed by `GET /api/admin/audit-operations`. The endpoint is protected by the same bearer-session authentication and administrator role check as the other platform administration endpoints. It returns aggregate counts for pending, processing, delivered, and dead-letter events; the age of the oldest pending event and oldest active processing lease; the latest successful delivery time; and at most five recent dead-letter diagnostics.

The response deliberately excludes event IDs, actors, entity IDs, metadata, request IDs, and payload contents. Recent failure diagnostics are limited to action, attempt count, bounded error code, and creation time. The dashboard refreshes every 30 seconds and supports manual refresh. It is an operational snapshot, not a real-time streaming feed.

Alert evaluation currently uses these application defaults:

| Signal | Severity | Trigger |
| --- | --- | --- |
| Dead-letter events | Critical | One or more events have exhausted retries |
| Pending backlog | Warning | 100 or more pending events |
| Pending age | Warning | Oldest pending event is at least 5 minutes old |
| Processing lease age | Warning | Oldest processing lease is at least 60 seconds old |

These thresholds are intentionally conservative starting points and should be tuned against observed traffic. The worker also emits structured server logs for dispatch failures and dead-letter transitions. Route those logs to the deployment's log aggregation/alerting service and alert on `audit_outbox_dispatch_failed` and `audit_outbox_dead_lettered`. The dashboard endpoint does not send email, SMS, PagerDuty, or webhook notifications; an external notification destination must be configured separately by the operator.

### Operational response

1. Check database connectivity, replica-set health, application logs, and worker availability.
2. Inspect queue counts and oldest-event ages in the admin dashboard.
3. For dead-letter events, correlate the action, error code, and timestamp with structured logs. Do not expose or copy audit payloads into tickets or chat.
4. Fix the underlying database/index/availability issue before requeueing a dead-letter event.
5. Requeue only a specifically verified event using the documented database operation above. Confirm that it returns to pending and is subsequently delivered; do not bulk-reset all dead letters as a routine recovery action.
6. Record the incident and review whether thresholds or capacity need adjustment.

The dashboard is read-only. It does not retry, requeue, delete, or mutate outbox events.

## Audit search and evidence export

The admin dashboard provides an audit explorer backed by `GET /api/admin/audit-logs`. Supported filters are exact action, exact entity type, actor ObjectId, entity ObjectId, request correlation ID, date/time bounds, and bounded literal text search over action/entity type. Results are ordered newest-first with a stable secondary sort and a maximum page size of 100. Invalid identifiers, malformed filters, invalid dates, and inverted date ranges return HTTP 400 rather than silently broadening the query.

Administrators can export the same filtered result set through `GET /api/admin/audit-logs/export`. The CSV export is capped at the 5,000 newest matching records and exposes `X-Export-Truncated` when additional matching records were not included. CSV fields are quoted and spreadsheet formula prefixes are neutralized. Actor email addresses are excluded; exports include actor ID, display name/role, action, entity type/ID, timestamp, correlation ID, and sanitized metadata. Responses use `Cache-Control: no-store`.

Treat exported audit evidence as sensitive operational data. Store it only in approved access-controlled locations, share it on a need-to-know basis, and follow the organization's retention policy. CSV export is not a cryptographically signed or tamper-proof evidence package; use protected database backups and independent immutable storage where stronger integrity controls are required.


## Signed integrity checkpoints and compliance reports

Administrators can create a signed checkpoint with `POST /api/admin/audit-checkpoints` and a JSON body containing `from` and `to` ISO-8601 timestamps. The range is interpreted as UTC instants, limited to 31 days, and capped at 50,000 audit events. The endpoint returns HTTP 413 when the cap is exceeded. Each checkpoint stores the exact range, event count, deterministic SHA-256 digest, HMAC-SHA256 signature, algorithm/version, and creating administrator. The checkpoint model is append-only through Mongoose application operations.

The digest covers each event's MongoDB ID, event ID, actor ID, action, entity type, entity ID, canonicalized metadata, request correlation ID, and creation timestamp, in ascending `(createdAt, _id)` order. Object keys in nested metadata are sorted before hashing so semantically identical documents do not depend on key insertion order. Verification uses `GET /api/admin/audit-checkpoints/:checkpointId/verify`; it recomputes the digest over the original date range and checks the HMAC signature with `AUDIT_INTEGRITY_KEY`.

Set `AUDIT_INTEGRITY_KEY` to a randomly generated secret of at least 32 bytes in the runtime secret manager. It must not be committed or stored in the same database as the checkpoints. If it is missing or too short, checkpoint creation and verification return HTTP 503. The current implementation supports version 1 and one active key; preserve old keys securely before rotation if historical verification is required.

`GET /api/admin/audit-compliance-report?from=<ISO>&to=<ISO>` provides a bounded (maximum 90-day) aggregate report with counts by action, entity type, and UTC day. It intentionally excludes actors and event metadata and is not a legal compliance determination.

A checkpoint proves that the current records in its range match the signed digest at verification time, assuming the signing key remains protected. It does not detect tampering that predates checkpoint creation, prevent privileged database operators from changing both records and checkpoint storage, or provide a continuously replicated ledger. Export or copy checkpoint evidence to an independent security boundary for stronger assurance. See [AUDIT_RETENTION_POLICY.md](AUDIT_RETENTION_POLICY.md) for retention, legal-hold, and evidence-handling guidance.
