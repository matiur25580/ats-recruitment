# Gemini provider reliability and observability

HireFlow's Gemini resume analysis is optional and advisory. A provider failure must not reject a candidate's application submission.

## Bounded request policy

The integration uses the Gemini SDK's native per-request timeout option and a bounded retry wrapper:

| Environment variable | Default | Allowed range | Purpose |
| --- | ---: | ---: | --- |
| `GEMINI_REQUEST_TIMEOUT_MS` | 12000 | 1000–30000 | Timeout for each Gemini HTTP attempt |
| `GEMINI_MAX_ATTEMPTS` | 2 | 1–2 | Total attempts, including the first request |
| `GEMINI_RETRY_BASE_DELAY_MS` | 250 | 50–2000 | Linear backoff base; attempt 1 waits one base interval |
| `GEMINI_MAX_CONCURRENT_REQUESTS` | 3 | 1–10 | In-flight provider operations per Node.js process |

Invalid values fall back to defaults; values outside the supported range are clamped. Retry is limited to HTTP 408, 429, 500, 502, 503 and 504, known transient network errors, and timeout errors. Client/authentication errors such as 400 and 401 are not retried. There is no unbounded retry loop.

The concurrency ceiling is process-local, not a cluster-wide quota. When the process is at capacity, a new AI analysis fails fast as unavailable; the application workflow continues. If multiple Node.js instances are deployed, the aggregate provider concurrency is the per-process ceiling multiplied by the number of instances.

## Operational events

Each logical provider operation emits one structured `ai_provider_request_completed` event with:
- outcome (`success`, `failed`, `timeout`, or `rejected_busy`)
- elapsed milliseconds, attempts, retries
- configured request timeout and current/max in-flight count

The event deliberately excludes prompts, resume text, candidate identifiers, model output, credentials, and raw provider error messages. The service's existing safe error logger records only bounded error name/code and operation context.

A process-local metrics snapshot is available through `getAiProviderMetrics()` and the admin-only `GET /api/admin/ai-provider-metrics` endpoint. The endpoint requires an authenticated admin session, sends `Cache-Control: no-store`, and returns only the configured non-secret policy and counters—never candidate, resume, prompt, provider response, or credential data. `observedSince` identifies when the current process began collecting counters. The snapshot resets when the process restarts; it is not a durable metrics backend or cross-instance aggregation. Timeout counters track timed-out attempts even when a later retry succeeds.

## Verification and limitations

Unit tests cover configuration bounds, transient retry, permanent-error no-retry, timeout classification, timeout-attempt accounting after recovery, concurrency rejection, and privacy-safe metrics. MongoDB-backed API integration tests verify that only admins can read the metrics endpoint. CI does not call the live Gemini API. Validate the configured timeout and provider behavior with a manual smoke test after deployment, and review real provider latency/error rates in the deployment's logging/metrics platform.

The SDK's client-side timeout aborts the HTTP request where supported, but aborting the client request does not guarantee that the provider stops processing or that usage charges are avoided. Retry attempts may incur additional provider usage; the two-attempt maximum bounds that exposure.
