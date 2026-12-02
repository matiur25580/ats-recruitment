const test = require('node:test');
const assert = require('node:assert/strict');
const { logSafeError } = require('../dist/utils/safeLogger');

test('safe logger records bounded operational context without error messages or stacks', () => {
  const originalError = console.error;
  let output = '';
  console.error = (value) => { output = String(value); };
  try {
    const error = new Error('token=super-secret resume text and candidate@example.com');
    error.name = 'ProviderError';
    error.stack = 'secret stack with prompt contents';
    error.code = 'UPSTREAM_FAILURE';
    logSafeError('ai_analysis_failed', error, {
      requestId: 'req-123',
      operation: 'resume_analysis',
      path: '/api/applications/abc',
    });
  } finally {
    console.error = originalError;
  }

  const record = JSON.parse(output);
  assert.equal(record.event, 'ai_analysis_failed');
  assert.equal(record.errorName, 'ProviderError');
  assert.equal(record.errorCode, 'UPSTREAM_FAILURE');
  assert.equal(record.requestId, 'req-123');
  assert.equal(record.operation, 'resume_analysis');
  assert.equal(output.includes('super-secret'), false);
  assert.equal(output.includes('candidate@example.com'), false);
  assert.equal(output.includes('prompt contents'), false);
});

test('safe logger handles unknown values and strips unsafe context characters', () => {
  const originalError = console.error;
  let output = '';
  console.error = (value) => { output = String(value); };
  try {
    logSafeError('request failed\nforged', 'not-an-error', { requestId: 'id\nforged' });
  } finally {
    console.error = originalError;
  }
  const record = JSON.parse(output);
  assert.equal(record.event, 'requestfailedforged');
  assert.equal(record.errorName, 'UnknownError');
  assert.equal(record.requestId, 'idforged');
  assert.equal(Object.hasOwn(record, 'errorMessage'), false);
  assert.equal(Object.hasOwn(record, 'stack'), false);
});
