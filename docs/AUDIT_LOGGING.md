# Audit Logging and Operational Guarantees

HireFlow records security-relevant and business-state events in the MongoDB \`AuditLog\` collection. The admin-only feed is available at \`GET /api/admin/audit-logs\`. New writes use a transactional outbox so the business mutation and its audit intent commit or roll back together.

## Event contract and privacy

Each event stores the actor, action, entity type and identifier, bounded metadata, an optional server-generated request correlation ID, and a server-generated creation timestamp. Events cover job creation/update/lifecycle changes, application submission/status changes/recruiter notes, and session creation/refresh/replay detection/logout/revocation/password reset.

Metadata is recursively bounded and sanitized. Keys associated with passwords, tokens, secrets, cookies, authorization headers, resumes, uploaded files/documents, request bodies, email, phone, addresses, and IP addresses are excluded. Values, nesting, arrays, and total serialized size are capped. Do not add raw candidate content, credentials, reset links, signed URLs, or uploaded document contents to audit metadata.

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
