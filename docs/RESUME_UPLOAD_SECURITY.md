# Resume PDF Upload Security

## Request boundary

Both candidate profile resume uploads and job applications use the shared `resumeUpload` middleware. It applies these limits before controller work:

- PDF MIME type required; the controller independently checks the uploaded file exists and is PDF.
- Maximum file size: 5 MiB.
- One file per request.
- At most 8 multipart fields, 8 KiB per field, and 10 total parts.
- At most 4 in-flight resume upload requests per Node.js process. Requests above the local capacity receive HTTP 503 and can be retried.
- Existing shared IP/account rate limits remain in front of multipart parsing.

Multer buffers the accepted file in memory. The per-process concurrency ceiling bounds the approximate buffered file payload to 20 MiB per instance, excluding runtime and parser overhead. This is not a global cluster-wide semaphore; each application instance enforces its own ceiling.

Oversized files receive HTTP 413. Multipart limit violations receive HTTP 400. Upload capacity saturation receives HTTP 503. Slots are released on response finish/close and immediately on multipart parser errors.

## PDF structural inspection

Before any Cloudinary upload or AI analysis, the API:

1. Checks the PDF magic header and requires an EOF marker in the final 1 KiB.
2. Parses document information with the installed `pdf-parse` v2 API.
3. Requires 1–50 pages.
4. Extracts text to force page-content parsing and rejects extraction over 50,000 characters.
5. Applies a 5-second inspection deadline and destroys the parser in cleanup.

Malformed, unreadable, oversized-by-page-count, or over-limit text PDFs receive HTTP 400. No remote storage or AI request is made when inspection fails.

The text-length cap is applied after parser text extraction; it bounds accepted extracted content but does not guarantee a strict upper bound on parser-internal allocations. The file-size, page-count, per-instance concurrency and time limits provide additional controls, not a sandbox.

## Storage and AI flow

- Files are uploaded to private Cloudinary storage only after structural inspection.
- Application submission cleans up an unclaimed uploaded asset if database/audit persistence fails.
- Profile replacement uploads the new asset before switching the profile reference, then attempts to remove the previous asset.
- Existing private, short-lived signed download URLs and authorization checks remain in place.
- AI analysis remains advisory and occurs only after the upload has passed structural inspection; AI unavailability does not reject an otherwise valid application.

## Explicit limitations and production recommendations

This change is **not antivirus scanning** and does not prove a PDF is harmless. PDF parsing is attack-surface code; malformed or malicious documents may exploit parser vulnerabilities or consume resources. Before production use with real candidate documents, add an isolated quarantine/scanning service (for example, an independently maintained malware scanner), define fail-closed scan states, and ensure files cannot be downloaded by recruiters until scanning succeeds. Keep parser dependencies patched, apply OS/container CPU and memory limits, monitor rejected/time-out uploads, and test with a dedicated adversarial PDF corpus.

No external malware scanning service, OCR, sandbox, or deployment configuration is added by this milestone.
