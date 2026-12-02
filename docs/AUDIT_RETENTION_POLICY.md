# Audit Evidence Retention and Handling Policy

## Purpose and scope

This document defines the operational policy baseline for HireFlow audit logs, outbox records, signed checkpoints, CSV exports, and external backups. It is an implementation guide—not legal advice or a claim of regulatory certification.

## Retention decision

There is intentionally **no automatic TTL deletion** for audit records or checkpoints. A retention period must be approved by the organization after reviewing applicable employment, privacy, contractual, and jurisdictional requirements.

Before production use, the system owner must record:
- the approved retention duration for each record class;
- the business purpose and legal basis for retaining each field;
- the responsible data owner and approver;
- the deletion or archival process and its verification evidence;
- the jurisdictions and customer commitments that affect the schedule.

Do not treat a suggested duration in an example, ticket, or environment file as an approved legal requirement. Avoid retaining personal data longer than the documented purpose requires.

## Record classes and handling

| Record | Handling baseline |
| --- | --- |
| AuditLog | Append-only through the application model; restrict database write privileges; retain according to the approved schedule |
| AuditOutbox | Required for delivery/recovery; monitor pending/dead records; archive or purge only after delivery and approved retention review |
| AuditCheckpoint | Append-only signed evidence; retain at least as long as the audit range it attests to, subject to legal approval |
| CSV exports | Treat as sensitive evidence; store only in approved access-controlled storage; apply the same or shorter approved retention |
| Backups/archives | Encrypt, restrict access, record custody and restore tests; use immutable/object-lock storage where available |

The application does not currently implement automated retention deletion, legal-hold flags, or archival to object storage. Operators must not infer that a retention schedule is being enforced automatically.

## Legal hold and exception process

When litigation, an investigation, a regulator request, or an internal preservation instruction is received:
1. Record the hold owner, scope, reason, approval, start date, and review date in the organization's approved case-management system.
2. Suspend any scheduled deletion or archival expiry affecting the scoped records and exports.
3. Preserve the relevant date ranges and associated checkpoints in access-controlled storage.
4. Limit access to authorized personnel and record evidence access in the organization's case-management process.
5. Release the hold only with documented approval; then resume the approved retention schedule.

Because legal-hold state is not represented in the application database, the hold register must live in an independently controlled system. Do not add sensitive legal matter details to audit metadata.

## Integrity checkpoints

Administrators can create an HMAC-SHA256 checkpoint for a UTC date range of up to 31 days using POST /api/admin/audit-checkpoints with from and to ISO-8601 timestamps. A checkpoint covers at most 50,000 events. Narrow the range when the endpoint returns HTTP 413.

Set AUDIT_INTEGRITY_KEY to a randomly generated secret containing at least 32 bytes. Keep it in a secret manager, do not commit it, and restrict access separately from MongoDB. Losing or rotating this key prevents verification of checkpoints signed with the old key unless the old key is securely retained. Rotation therefore requires a documented key-version procedure; the current implementation uses checkpoint version 1 and one active key.

Verify a checkpoint with GET /api/admin/audit-checkpoints/:checkpointId/verify. Verification recomputes the event digest over the stored date range and checks the HMAC signature. A valid result means the currently queried records match the signed checkpoint and the signature matches the configured key. A mismatch requires investigation; do not silently replace the original checkpoint.

A checkpoint is a point-in-time integrity control, not a continuously replicated ledger. It cannot detect tampering that occurred before checkpoint creation, and a database administrator who can alter both records and checkpoint storage may defeat controls if the signing key is also compromised. Store signed checkpoint exports or checkpoint identifiers in an independent security boundary for stronger assurance.

## Compliance reporting

GET /api/admin/audit-compliance-report?from=<ISO>&to=<ISO> returns aggregate event counts by action, entity type, and UTC day for a range of up to 90 days. It excludes actor identity and event metadata. The report is an operational summary, not a determination that a legal or regulatory control has been satisfied.

## Access and operational controls

- Restrict audit, checkpoint, and report endpoints to authenticated platform administrators.
- Keep AUDIT_INTEGRITY_KEY outside source control and separate from database credentials.
- Use least-privilege database roles; application-level append-only hooks do not prevent privileged database operators from changing records.
- Encrypt backups and exported evidence at rest and in transit.
- Record who generated, verified, downloaded, transferred, and disposed of evidence using approved operational procedures.
- Test backup restoration and checkpoint verification periodically.
- Investigate any signature or digest mismatch as a potential integrity incident.

## Limitations

HireFlow does not provide legal advice, automatic retention enforcement, legal-hold automation, immutable cloud storage, a hardware security module, multi-key historical verification, or regulatory certification. These controls require deployment-specific operational and legal decisions.
