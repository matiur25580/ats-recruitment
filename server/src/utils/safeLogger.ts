/**
 * Emit operational diagnostics without serializing provider/database error objects.
 * Error messages and stacks may contain credentials, prompts, document data, or PII.
 */
import type { Request, Response } from 'express';

type SafeLogContext = {
  requestId?: unknown;
  method?: unknown;
  path?: unknown;
  operation?: unknown;
  attempt?: unknown;
};

const safeToken = (value: unknown, maxLength = 128): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/[^a-zA-Z0-9._:/-]/g, '').slice(0, maxLength);
  return normalized || undefined;
};

export const logSafeError = (
  event: string,
  error: unknown,
  context: SafeLogContext = {},
): void => {
  const errorObject = error && typeof error === 'object'
    ? error as { name?: unknown; code?: unknown }
    : undefined;
  const rawName = errorObject?.name;
  const errorName = typeof rawName === 'string' && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(rawName)
    ? rawName
    : 'UnknownError';
  const rawCode = errorObject?.code;
  const code = typeof rawCode === 'number' && Number.isFinite(rawCode)
    ? rawCode
    : typeof rawCode === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(rawCode)
      ? rawCode
      : undefined;
  const requestId = safeToken(context.requestId, 80);
  const method = safeToken(context.method, 12);
  const path = safeToken(context.path, 160);
  const operation = safeToken(context.operation, 80);
  const attempt = typeof context.attempt === 'number' && Number.isInteger(context.attempt) && context.attempt >= 0 && context.attempt <= 100
    ? context.attempt
    : safeToken(context.attempt, 3);

  console.error(JSON.stringify({
    level: 'error',
    event: safeToken(event, 80) ?? 'operation_failed',
    ...(requestId ? { requestId } : {}),
    ...(method ? { method } : {}),
    ...(path ? { path } : {}),
    ...(operation ? { operation } : {}),
    ...(attempt !== undefined ? { attempt } : {}),
    errorName,
    ...(code !== undefined ? { errorCode: code } : {}),
  }));
};

/**
 * Log controller failures with a server-generated correlation ID and a route template.
 * Never record raw URLs, query strings, request bodies, or path parameter values.
 */
export const logRequestError = (
  event: string,
  error: unknown,
  req: Request,
  res: Response,
  operation?: string,
): void => {
  const routePath = typeof req.route?.path === 'string'
    ? `${req.baseUrl}${req.route.path}`
    : undefined;
  logSafeError(event, error, {
    requestId: res.getHeader('X-Request-Id'),
    method: req.method,
    path: routePath,
    operation,
  });
};
