const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeAuditMetadata } = require('../dist/utils/audit');

test('audit metadata removes credentials, personal contact data and document content', () => {
  const sanitized = sanitizeAuditMetadata({
    status: 'Accepted',
    password: 'must-not-persist',
    refreshToken: 'must-not-persist',
    authorization: 'Bearer secret',
    resumePublicId: 'private-resume-id',
    email: 'candidate@example.test',
    jobId: '507f1f77bcf86cd799439011',
    nested: { safe: 'value', resetToken: 'secret' },
  });
  assert.deepEqual(sanitized, {
    status: 'Accepted',
    jobId: '507f1f77bcf86cd799439011',
    nested: { safe: 'value' },
  });
});

test('audit metadata bounds depth, arrays, strings and total serialized size', () => {
  const deep = { a: { b: { c: { d: { e: 'too-deep' } } } } };
  const sanitizedDeep = sanitizeAuditMetadata(deep);
  assert.deepEqual(sanitizedDeep, { a: { b: { c: {} } } });

  const sanitized = sanitizeAuditMetadata({
    longText: 'x'.repeat(2_000),
    values: Array.from({ length: 80 }, (_, index) => index),
    large: 'y'.repeat(8_000),
    secondLarge: 'z'.repeat(8_000),
  });
  assert.ok(sanitized.longText.length <= 500);
  assert.equal(sanitized.values.length, 50);
  assert.ok(Buffer.byteLength(JSON.stringify(sanitized), 'utf8') <= 8_192);
});
