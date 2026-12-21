const ISO_BRACKET_PREFIX_RE = /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\]/;

export function formatLogTimestamp(date: Date = new Date()): string {
  return `[${date.toISOString()}]`;
}

export function prefixLogArgs(args: unknown[], date: Date = new Date()): unknown[] {
  if (args.length > 0 && typeof args[0] === 'string' && ISO_BRACKET_PREFIX_RE.test(args[0])) {
    return args;
  }
  return [formatLogTimestamp(date), ...args];
}

export function formatRequestLogLine(
  method: string,
  urlPath: string,
  statusCode: number,
  durationMs: number,
  date: Date = new Date()
): string {
  const safeDuration = Math.max(0, Math.round(durationMs));
  return `${formatLogTimestamp(date)} ${method} ${urlPath} ${statusCode} ${safeDuration}ms`;
}
