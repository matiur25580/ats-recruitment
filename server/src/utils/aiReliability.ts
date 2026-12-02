export interface AiProviderRequestOptions {
  timeout: number;
}

export interface AiProviderReliabilityConfig {
  requestTimeoutMs: number;
  maxAttempts: number;
  retryBaseDelayMs: number;
  maxConcurrentRequests: number;
}

export interface AiProviderMetrics {
  requests: number;
  successes: number;
  failures: number;
  retries: number;
  timeouts: number;
  rejectedBusy: number;
  inFlight: number;
  observedSince: string;
}

export class AiProviderBusyError extends Error {
  constructor() {
    super('AI provider concurrency limit reached');
    this.name = 'AiProviderBusyError';
  }
}

const DEFAULT_CONFIG: AiProviderReliabilityConfig = {
  requestTimeoutMs: 12_000,
  maxAttempts: 2,
  retryBaseDelayMs: 250,
  maxConcurrentRequests: 3,
};

const metrics: AiProviderMetrics = {
  requests: 0,
  successes: 0,
  failures: 0,
  retries: 0,
  timeouts: 0,
  rejectedBusy: 0,
  inFlight: 0,
  observedSince: new Date().toISOString(),
};

const boundedInteger = (
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number => {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback;
};

export const getAiProviderReliabilityConfig = (
  env: NodeJS.ProcessEnv = process.env,
): AiProviderReliabilityConfig => ({
  requestTimeoutMs: boundedInteger(env.GEMINI_REQUEST_TIMEOUT_MS, DEFAULT_CONFIG.requestTimeoutMs, 1_000, 30_000),
  maxAttempts: boundedInteger(env.GEMINI_MAX_ATTEMPTS, DEFAULT_CONFIG.maxAttempts, 1, 2),
  retryBaseDelayMs: boundedInteger(env.GEMINI_RETRY_BASE_DELAY_MS, DEFAULT_CONFIG.retryBaseDelayMs, 50, 2_000),
  maxConcurrentRequests: boundedInteger(env.GEMINI_MAX_CONCURRENT_REQUESTS, DEFAULT_CONFIG.maxConcurrentRequests, 1, 10),
});

const readErrorField = (error: unknown, field: string): unknown => {
  if (!error || typeof error !== 'object') return undefined;
  return (error as Record<string, unknown>)[field];
};

const readStatus = (error: unknown): number | undefined => {
  const status = readErrorField(error, 'status') ?? readErrorField(error, 'statusCode');
  return typeof status === 'number' && Number.isInteger(status) ? status : undefined;
};

export const isAiProviderTimeout = (error: unknown): boolean => {
  const name = readErrorField(error, 'name');
  const message = readErrorField(error, 'message');
  return name === 'AbortError' ||
    name === 'TimeoutError' ||
    (typeof message === 'string' && /\b(?:timed?\s*out|timeout)\b/i.test(message));
};

export const isRetryableAiProviderError = (error: unknown): boolean => {
  const status = readStatus(error);
  if (status !== undefined) return [408, 429, 500, 502, 503, 504].includes(status);

  const code = readErrorField(error, 'code');
  if (typeof code === 'string' && [
    'ECONNRESET',
    'ECONNREFUSED',
    'ETIMEDOUT',
    'EAI_AGAIN',
    'ENOTFOUND',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
  ].includes(code)) return true;

  if (isAiProviderTimeout(error)) return true;
  const message = readErrorField(error, 'message');
  return typeof message === 'string' && /\bfetch failed\b/i.test(message);
};

const wait = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const emitMetric = (
  outcome: 'success' | 'failed' | 'timeout' | 'rejected_busy',
  durationMs: number,
  attempts: number,
  config: AiProviderReliabilityConfig,
): void => {
  // Deliberately exclude provider errors, prompts, resume text, candidate data and model output.
  console.info(JSON.stringify({
    event: 'ai_provider_request_completed',
    outcome,
    durationMs: Math.max(0, Math.round(durationMs)),
    attempts,
    retries: Math.max(0, attempts - 1),
    requestTimeoutMs: config.requestTimeoutMs,
    activeRequests: metrics.inFlight,
    maxConcurrentRequests: config.maxConcurrentRequests,
  }));
};

export const getAiProviderMetrics = (): AiProviderMetrics => ({ ...metrics });

export const runAiProviderRequest = async <T>(
  operation: (options: AiProviderRequestOptions) => Promise<T>,
  config: AiProviderReliabilityConfig = getAiProviderReliabilityConfig(),
): Promise<T> => {
  metrics.requests += 1;
  const startedAt = Date.now();

  if (metrics.inFlight >= config.maxConcurrentRequests) {
    metrics.rejectedBusy += 1;
    emitMetric('rejected_busy', 0, 0, config);
    throw new AiProviderBusyError();
  }

  metrics.inFlight += 1;
  let attempts = 0;
  try {
    while (attempts < config.maxAttempts) {
      attempts += 1;
      try {
        const result = await operation({ timeout: config.requestTimeoutMs });
        metrics.successes += 1;
        emitMetric('success', Date.now() - startedAt, attempts, config);
        return result;
      } catch (error: unknown) {
        const timedOut = isAiProviderTimeout(error);
        if (timedOut) metrics.timeouts += 1;
        const retryable = isRetryableAiProviderError(error);
        if (retryable && attempts < config.maxAttempts) {
          metrics.retries += 1;
          await wait(config.retryBaseDelayMs * attempts);
          continue;
        }

        metrics.failures += 1;
        emitMetric(timedOut ? 'timeout' : 'failed', Date.now() - startedAt, attempts, config);
        throw error;
      }
    }
    throw new Error('AI provider request exhausted its retry budget');
  } finally {
    metrics.inFlight = Math.max(0, metrics.inFlight - 1);
  }
};
