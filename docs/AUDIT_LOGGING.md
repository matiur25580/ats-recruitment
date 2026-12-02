# Audit Logging and Operational Guarantees

HireFlow records security-relevant and business-state events in the MongoDB `AuditLog` collection. The admin-only feed is available at `GET /api/admin/audit-logs`.

## Event contract

Each event stores the actor, action, entity type and identifier, a bounded metadata object, an optional request correlation ID, and a server-generated creation timestamp. Current business events include job creation/update/status changes, application submission/status changes, and recruiter-note creation. Authentication/session lifecycle events are recorded for session creation, successful refresh rotation, refresh-token replay detection, logout/revocation, and password reset.

Metadata is recursively bounded and sanitized. Keys associated with passwords, tokens, secrets, cookies, authorization headers, resumes, uploaded files/documents, request bodies, email, phone, addresses, and IP addresses are excluded. Values, nesting, arrays, and total serialized size are capped. Do not add raw candidate content, credentials, reset links, signed URLs, or uploaded document contents to audit metadata.

## Persistence guarantees and limitations

Audit writes request MongoDB majority acknowledgement and retry transient failures up to three times with a short bounded delay. A failed audit write emits a structured `audit_persistence_failed` operational log containing event identifiers and the failure message, but never credential or document data. Business requests are not converted into false failures after their primary database write has already committed.

**Important limitation:** business writes and audit inserts are not currently enclosed in a MongoDB transaction or transactional outbox. Therefore, a process crash or sustained MongoDB failure between the business commit and the audit insert can leave an event missing. Majority acknowledgement improves durability after acknowledgement; it does not make the two writes atomic. This implementation must not be represented as a tamper-proof ledger or a complete regulatory compliance certification.

For workloads requiring guaranteed event capture, introduce a transactional outbox and run MongoDB as a replica set or sharded cluster; publish/consume outbox records idempotently and alert on oldest pending age and retry exhaustion. Do not enable that architecture without validating the deployment topology and migration plan.

## Access, retention, and operations

- Only platform administrators can read the paginated audit feed.
- Audit records are append-only through the Mongoose application model. Database administrators with direct collection privileges can still modify records; use least-privilege database roles and external immutable backups for stronger tamper resistance.
- No TTL index is configured. Retention and deletion must follow an explicit legal, privacy, and operational policy.
- Monitor structured `audit_persistence_failed` logs and correlate with `requestId` / `X-Request-Id`.
- Back up the collection with the rest of the application database and verify restore procedures.
- Useful indexes support chronological, actor, action, and entity history queries.
