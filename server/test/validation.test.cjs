const test = require('node:test');
const assert = require('node:assert/strict');
const { isValidEmail, isValidPassword, isValidPdfBuffer } = require('../dist/utils/validation');

test('email validation accepts a conventional address', () => {
  assert.equal(isValidEmail('candidate@example.com'), true);
});

test('email validation rejects malformed addresses and whitespace', () => {
  for (const value of ['not-an-email', 'candidate@', '@example.com', 'candidate @example.com', '']) {
    assert.equal(isValidEmail(value), false, value);
  }
});

test('password validation enforces the 12-code-point minimum and 72-byte maximum', () => {
  assert.equal(isValidPassword('12345678901'), false, '11 code points must be rejected');
  assert.equal(isValidPassword('123456789012'), true, '12 code points must be accepted');
  assert.equal(isValidPassword('a'.repeat(72)), true, 'the 72-byte bcrypt boundary must be accepted');
  assert.equal(isValidPassword('a'.repeat(73)), false, 'passwords beyond 72 UTF-8 bytes must be rejected');
  assert.equal(isValidPassword('অ'.repeat(24)), true, '24 Bengali code points fit exactly within 72 UTF-8 bytes');
  assert.equal(isValidPassword('অ'.repeat(25)), false, 'multibyte passwords exceeding 72 UTF-8 bytes must be rejected');
});

test('PDF validation checks the file signature, not only the MIME type', () => {
  assert.equal(isValidPdfBuffer(Buffer.from('%PDF-1.7 body')), true);
  assert.equal(isValidPdfBuffer(Buffer.from('not a PDF')), false);
  assert.equal(isValidPdfBuffer(Buffer.from('%PD')), false);
});
