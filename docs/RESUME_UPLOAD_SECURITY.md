# Resume PDF Upload Security

## Request boundary

Candidate profile resume uploads and job applications share `resumeUpload`. Before controller work, it enforces:

- PDF MIME type, independently rechecked by each controller.
- 5 MiB maximum; one file; at most 8 multipart fields, 8 KiB per field and 10 total parts.
- Four in-flight upload requests per Node.js process. Saturation returns HTTP 503.
- Existing IP/account rate limits run before multipart parsing.

Multer buffers files in memory. The local concurrency ceiling bounds file payload to approximately 20 MiB per instance, excluding parser/runtime overhead; it is not a cluster-wide semaphore.

Oversized files return HTTP 413, multipart violations HTTP 400, and local capacity saturation HTTP 503. Slots are released on response finish/close or parser errors.

## Malware scanning boundary

After multipart parsing and before either upload controller can call Cloudinary, persist an application, or invoke AI, the shared middleware sends the complete file to ClamAV `clamd` using its TCP `INSTREAM` protocol.

Configure these runtime environment variables:

- `RESUME_MALWARE_SCAN_HOST`: private hostname/service name for clamd.
- `RESUME_MALWARE_SCAN_PORT`: TCP port (default 3310).
- `RESUME_MALWARE_SCAN_TIMEOUT_MS`: bounded timeout (default 5000 ms; accepted range 500–15000 ms).

Production behavior is fail-closed: if the scanner host is missing, invalid, unreachable, times out, or returns an unrecognized response, the upload is rejected with HTTP 503. A positive malware match is rejected with HTTP 422. Only a clean scanner response proceeds to structural PDF inspection and the existing storage/AI flow.

In non-production environments, an unset scanner host explicitly disables the external scanner to keep local development/test workflows usable. This is not an acceptable production configuration. The scanner is a trusted internal service: keep it on a private network, restrict access to the application, maintain signature updates, monitor scanner health, and size it for upload throughput. The application sends bounded chunks and does not expose scanner response details to clients.

## PDF structural inspection

After a clean malware scan, before Cloudinary storage or AI analysis, the controllers:

1. Check the PDF magic header and require an EOF marker in the final 1 KiB.
2. Parse document information with the installed `pdf-parse` v2 API.
3. Require 1–50 pages.
4. Extract text and reject more than 50,000 characters.
5. Apply a 5-second inspection deadline and destroy the parser in cleanup.

Malformed, unreadable, over-page-limit or over-text-limit PDFs return HTTP 400. The text cap is applied after extraction and does not strictly bound parser-internal allocations; file-size, page-count, concurrency and timeout controls are additional safeguards, not a sandbox.

## Storage and AI flow

- Only scanner-clean, structurally valid PDFs reach private Cloudinary storage.
- Application submission removes an unclaimed uploaded asset if database/audit persistence fails.
- Profile replacement stores the new asset before switching the profile reference, then attempts to remove the previous asset.
- Private, short-lived signed download URLs and existing authorization checks remain in place.
- AI analysis remains advisory and runs only after scanning and structural inspection.

## Limitations and operational requirements

ClamAV detection is not a guarantee that a file is harmless; signatures can miss novel threats, and PDF parsing remains attack-surface code. Keep ClamAV and parser dependencies patched, isolate the scanner, apply OS/container CPU and memory limits, monitor rejections/timeouts, and maintain an adversarial PDF test corpus. A scanner outage blocks new uploads by design.

This milestone adds the application-side scanning integration boundary, not a deployed ClamAV service, production secret configuration, malware-signature operations, or a security certification. Deployment and scanner provisioning remain operator responsibilities.
