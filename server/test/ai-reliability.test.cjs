const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AiProviderBusyError,
  getAiProviderMetrics,
  getAiProviderReliabilityConfig,
  isAiProviderTimeout,
  isRetryableAiProviderError,
  runAiProviderRequest,
} = require('../dist/utils/aiReliability');

const config = (overrides = {}) => ({
  requestTimeoutMs: 1200,
  maxAttempts: 2,
  retryBaseDelayMs: 50,
  maxConcurrentRequests: 3,
  ...overrides,
});

test('provider reliability config applies safe defaults and hard bounds', () => {
  assert.deepEqual(getAiProviderReliabilityConfig({}), {
    requestTimeoutMs: 12000,
    maxAttempts: 2,
    retryBaseDelayMs: 250,
    maxConcurrentRequests: 3,
  });
  assert.deepEqual(getAiProviderReliabilityConfig({
    GEMINI_REQUEST_TIMEOUT_MS: '999999',
    GEMINI_MAX_ATTEMPTS: '5',
    GEMINI_RETRY_BASE_DELAY_MS: '1',
    GEMINI_MAX_CONCURRENT_REQUESTS: '0',
  }), {
    requestTimeoutMs: 30000,
    maxAttempts: 2,
    retryBaseDelayMs: 50,
    maxConcurrentRequests: 1,
  });
  assert.equal(getAiProviderReliabilityConfig({ GEMINI_REQUEST_TIMEOUT_MS: 'invalid' }).requestTimeoutMs, 12000);
});

test('retries a transient provider error once with a bounded request timeout', async () => {
  let calls = 0;
  const observedTimeouts = [];
  const originalInfo = console.info;
  const events = [];
  console.info = (value) => events.push(JSON.parse(String(value)));
  try {
    const result = await runAiProviderRequest(async ({ timeout }) => {
      observedTimeouts.push(timeout);
      calls += 1;
      if (calls === 1) {
        const error = new Error('temporary provider outage');
        error.status = 503;
        throw error;
      }
      return 'ok';
    }, config());
    assert.equal(result, 'ok');
  } finally {
    console.info = originalInfo;
  }

  assert.equal(calls, 2);
  assert.deepEqual(observedTimeouts, [1200, 1200]);
  assert.equal(events.at(-1).outcome, 'success');
  assert.equal(events.at(-1).attempts, 2);
  assert.equal(events.at(-1).retries, 1);
  assert.equal(JSON.stringify(events).includes('temporary provider outage'), false);
});

test('does not retry permanent client errors', async () => {
  let calls = 0;
  await assert.rejects(runAiProviderRequest(async () => {
    calls += 1;
    const error = new Error('invalid API request');
    error.status = 400;
    throw error;
  }, config()), /invalid API request/);
  assert.equal(calls, 1);
});

test('recognizes retryable provider statuses and network errors only', () => {
  assert.equal(isRetryableAiProviderError({ status: 429 }), true);
  assert.equal(isRetryableAiProviderError({ statusCode: 503 }), true);
  assert.equal(isRetryableAiProviderError({ code: 'ECONNRESET' }), true);
  assert.equal(isRetryableAiProviderError({ status: 401 }), false);
  assert.equal(isRetryableAiProviderError({ status: 400 }), false);
  assert.equal(isAiProviderTimeout({ name: 'AbortError' }), true);
  assert.equal(isAiProviderTimeout(new Error('request timed out')), true);
});

test('fails fast when the per-process provider concurrency ceiling is reached', async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const first = runAiProviderRequest(() => pending, config({ maxConcurrentRequests: 1 }));
  await new Promise((resolve) => setImmediate(resolve));

  await assert.rejects(
    runAiProviderRequest(async () => 'should not run', config({ maxConcurrentRequests: 1 })),
    (error) => error instanceof AiProviderBusyError,
  );
  release('completed');
  assert.equal(await first, 'completed');
  assert.equal(getAiProviderMetrics().inFlight, 0);
});

test('timeout attempts remain observable when a bounded retry later succeeds', async () => {
  const before = getAiProviderMetrics();
  let calls = 0;
  const originalInfo = console.info;
  console.info = () => {};
  try {
    const result = await runAiProviderRequest(async ({ timeout }) => {
      assert.equal(timeout, 1200);
      calls += 1;
      if (calls === 1) {
        const error = new Error('request timed out');
        error.name = 'AbortError';
        throw error;
      }
      return 'recovered';
    }, config());
    assert.equal(result, 'recovered');
  } finally {
    console.info = originalInfo;
  }
  const after = getAiProviderMetrics();
  assert.equal(after.timeouts, before.timeouts + 1);
  assert.equal(after.retries, before.retries + 1);
  assert.equal(after.successes, before.successes + 1);
  assert.equal(after.inFlight, 0);
  assert.ok(Number.isFinite(Date.parse(after.observedSince)));
});

test('provider metrics expose counters only, never request payloads', async () => {
  const before = getAiProviderMetrics();
  await runAiProviderRequest(async () => 'private candidate content', config());
  const after = getAiProviderMetrics();
  assert.equal(after.successes, before.successes + 1);
  assert.equal(after.requests, before.requests + 1);
  assert.equal(after.inFlight, 0);
  assert.equal(Object.hasOwn(after, 'prompt'), false);
  assert.equal(Object.hasOwn(after, 'resumeText'), false);
});


test('retries a timed-out request only within the configured attempt budget', async () => {
  let calls = 0;
  await assert.rejects(runAiProviderRequest(async () => {
    calls += 1;
    const error = new Error('request timed out');
    error.name = 'AbortError';
    throw error;
  }, config({ maxAttempts: 2 })), /request timed out/);
  assert.equal(calls, 2);
});
