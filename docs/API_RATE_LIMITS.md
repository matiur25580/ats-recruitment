# HireFlow API rate-limit policies

Rate limits use atomic MongoDB counters shared across API instances. Each protected policy tracks the trusted client IP and, when authenticated, the account ID. Password-reset requests also track a SHA-256 digest of the normalized target email; raw email addresses are not stored in rate-limit keys.

| Operation | Limit | Window | Dimensions |
|---|---:|---:|---|
| Public job browsing | 120 | 1 minute | IP |
| Application submission (includes resume upload and AI analysis attempt) | 5 | 1 hour | IP + candidate account |
| Candidate profile resume upload | 5 | 1 hour | IP + candidate account |
| Resume signed-download URL issuance | 30 | 15 minutes | IP + authenticated account |
| Application status changes that trigger email notifications | 20 | 15 minutes | IP + recruiter account |
| Session refresh | 60 | 15 minutes | IP |
| Password-reset email requests | 5 | 1 hour | IP + normalized target email digest |

Authentication endpoints retain the existing additional limit of 10 requests per 15-minute window per IP and route. Session refresh has a separate 60-per-15-minute IP limit. The tighter password-reset policy is applied in addition to it.

## Response behavior

- Requests beyond a policy receive HTTP 429 and a Retry-After header.
- X-RateLimit-Limit, X-RateLimit-Remaining, and X-RateLimit-Reset are returned for policy-limited requests.
- If MongoDB cannot update the shared counter, the protected operation fails closed with HTTP 503; it is not allowed to bypass the limit silently.
- Client IP calculation depends on the explicitly configured Express TRUST_PROXY_HOPS setting. Do not set it to trust arbitrary forwarded headers.

## Operational notes

The fixed-window counters expire through the existing MongoDB TTL index on RateLimitBucket. Monitor api_rate_limit_unavailable structured log events and database health. If traffic patterns require different quotas, update the policy constants and integration tests together. These controls reduce abuse; they are not a substitute for WAF/DDoS protection, malware scanning, or provider-side quotas.

Fixed-window counters can permit a short burst across a window boundary. If traffic patterns require smoother shaping, evaluate a token-bucket or sliding-window policy while retaining shared atomic storage and the same identity dimensions.
