/*
 * LEARNING NOTE: Shared boundary validators keep untrusted HTTP input checks consistent.
 * Interview tip: explain why validation belongs at the API boundary as well as in database schemas.
 */

export const isValidEmail = (value: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

// bcrypt only considers the first 72 UTF-8 bytes; reject longer inputs instead of silently hashing a truncated password.
export const MIN_PASSWORD_CODE_POINTS = 12;
export const MAX_PASSWORD_BYTES = 72;
export const isValidPassword = (value: string): boolean =>
  Array.from(value).length >= MIN_PASSWORD_CODE_POINTS && Buffer.byteLength(value, 'utf8') <= MAX_PASSWORD_BYTES;

export const isValidPdfBuffer = (value: Buffer): boolean =>
  value.length >= 5 && value.subarray(0, 5).toString('ascii') === '%PDF-';
