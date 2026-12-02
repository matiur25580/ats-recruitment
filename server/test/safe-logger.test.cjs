const test = require('node:test');
const assert = require('node:assert/strict');
const { logSafeError, logRequestError } = require('../dist/utils/safeLogger');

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


test('request error logger uses route templates and excludes raw URL values', () => {
  const originalError = console.error;
  let output = '';
  console.error = (value) => { output = String(value); };
  try {
    const error = new Error('candidate@example.com resume contents and secret token');
    logRequestError(
      'resume_link_failed',
      error,
      {
        method: 'GET',
        baseUrl: '/api',
        path: '/applications/private-candidate-id/resume?token=secret',
        route: { path: '/applications/:appId/resume' },
      },
      { getHeader: (name) => name === 'X-Request-Id' ? 'server-request-123' : undefined },
      'get_resume_link',
    );
  } finally {
    console.error = originalError;
  }

  const record = JSON.parse(output);
  assert.equal(record.requestId, 'server-request-123');
  assert.equal(record.method, 'GET');
  assert.equal(record.path, '/api/applications/:appId/resume');
  assert.equal(record.operation, 'get_resume_link');
  assert.equal(output.includes('private-candidate-id'), false);
  assert.equal(output.includes('candidate@example.com'), false);
  assert.equal(output.includes('resume contents'), false);
  assert.equal(output.includes('secret token'), false);
});

test('safe logger drops untrusted error names and codes', () => {
  const originalError = console.error;
  let output = '';
  console.error = (value) => { output = String(value); };
  try {
    logSafeError('provider_failure', { name: 'secret@example.com', code: 'token=private-value' });
  } finally {
    console.error = originalError;
  }
  const record = JSON.parse(output);
  assert.equal(record.errorName, 'UnknownError');
  assert.equal(Object.hasOwn(record, 'errorCode'), false);
  assert.equal(output.includes('secret@example.com'), false);
  assert.equal(output.includes('private-value'), false);
});
