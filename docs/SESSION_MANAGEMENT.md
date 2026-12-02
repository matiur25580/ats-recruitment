# HireFlow session management

## Design

HireFlow uses short-lived bearer access tokens and opaque rotating refresh credentials.

- Access JWT lifetime: 10 minutes.
- Refresh session: 30-day sliding inactivity window, bounded by a 90-day absolute lifetime.
- Refresh credential: 48 cryptographically random bytes; only its SHA-256 digest is persisted.
- Browser storage: refresh credential is an HttpOnly cookie scoped to `/api/auth`; access JWT remains in JavaScript memory and is never written to localStorage.
- Session persistence: MongoDB `Session` records are shared by all API instances and expire through a TTL index.
- JWT claims: user ID, account token version, session ID, issuer and audience.
- Protected API requests verify the JWT, reload the account, compare tokenVersion, and verify that the referenced session is still active.

## Refresh rotation and replay handling

A refresh request atomically replaces the current token digest and appends the previous digest to the session's replay history. A previously rotated credential presented again is treated as a replay and revokes that session. Refresh attempts are rate-limited. The client shares a single in-flight refresh promise so concurrent API 401 responses do not intentionally fan out refresh requests. Where supported, the browser Web Locks API serializes refresh operations across tabs as well.

Session records retain a bounded absolute lifetime to limit replay-history growth. Old session records are removed after their expiry by MongoDB TTL cleanup; TTL cleanup is asynchronous, while API authorization checks expiry synchronously.

## Cookie and cross-origin protections

The refresh cookie is HttpOnly, scoped to `/api/auth`, and uses Secure + SameSite=None in production so a separately hosted frontend can call the API with credentials. Local development uses SameSite=Lax without Secure. Credentialed CORS is restricted to configured `CORS_ORIGIN` values. Refresh and logout endpoints reject an explicit Origin that is not in that allowlist.

Deployments must use HTTPS and configure the exact frontend origin. Do not use wildcard CORS with credentials. Prefer frontend and API custom domains under the same registrable site (for example, app.example.com and api.example.com), or proxy API traffic through the frontend site; browsers may restrict cross-site cookies even with SameSite=None. Review proxy and cookie behavior in the actual hosting topology before production use.

## Lifecycle endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Create candidate account and initial session |
| POST | `/api/auth/login` | Verify credentials and create a session |
| POST | `/api/auth/refresh` | Rotate refresh credential and issue a new 10-minute access token |
| POST | `/api/auth/logout` | Revoke the refresh-cookie session and clear cookie |
| GET | `/api/auth/sessions` | List the authenticated user's active sessions |
| DELETE | `/api/auth/sessions/:sessionId` | Revoke one session owned by the authenticated user |

The session listing returns device user-agent and timestamps, not refresh-token digests or IP hashes. A user can revoke a single device; revocation is enforced immediately by the protected-request middleware.

## Credential changes

Password reset increments the account token version and revokes all active session records. Refresh also compares the session's stored token version with the current user record, providing a second invalidation check if a session-revocation write fails.

## Deployment migration note

The previous authentication design used long-lived bearer JWTs without persistent session IDs. Those legacy tokens are intentionally rejected by the new middleware. After deployment, existing users must sign in once to receive a session-bound access token and refresh cookie. Coordinate the frontend and API rollout so both versions are not mixed behind a live traffic split.

## Operational considerations

- MongoDB must be available for login, refresh, session listing and protected API authorization.
- A database outage must not silently bypass session checks.
- Access-token revocation is immediate because each protected request checks the session record; this adds a database read to authenticated requests.
- Session metadata contains user-agent and hashed IP data. Define retention and access policies appropriate to the deployment.
- This implementation is a portfolio-grade security control, not a penetration-test result or compliance certification.
- Production validation should include browser cookie tests across the actual frontend/API domains, concurrency tests, replay tests, clock-skew tests, and MongoDB failover tests.
