/**
 * Emit operational diagnostics without serializing provider/database error objects.
 * Error messages and stacks may contain credentials, prompts, document data, or PII.
 */
type SafeLogContext = {
  requestId?: unknown;
  method?: unknown;
  path?: unknown;
  operation?: unknown;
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
  const code = typeof errorObject?.code === 'number' && Number.isFinite(errorObject.code)
    ? errorObject.code
    : safeToken(errorObject?.code, 40);

  console.error(JSON.stringify({
    level: 'error',
    event: safeToken(event, 80) ?? 'operation_failed',
    ...(safeToken(context.requestId) ? { requestId: safeToken(context.requestId) } : {}),
    ...(safeToken(context.method, 12) ? { method: safeToken(context.method, 12) } : {}),
    ...(safeToken(context.path, 160) ? { path: safeToken(context.path, 160) } : {}),
    ...(safeToken(context.operation, 80) ? { operation: safeToken(context.operation, 80) } : {}),
    errorName: safeToken(errorObject?.name, 80) ?? 'UnknownError',
    ...(code !== undefined ? { errorCode: code } : {}),
  }));
};
