/**
 * Structured server logging.
 *
 * Emits one JSON object per event so logs stay greppable in Docker. Comment
 * bodies, tokens, passwords and absolute filesystem paths must never be passed
 * in -- only ids, codes and durations.
 */

type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogFields {
  action: string;
  resourceId?: string;
  userId?: string;
  durationMs?: number;
  resultCode?: string;
  [key: string]: unknown;
}

const REDACTED_KEYS = /^(password|token|secret|authorization|cookie|tokenhash|storagekey)$/i;

function scrub(fields: LogFields): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (REDACTED_KEYS.test(key)) continue;
    if (value === undefined) continue;
    output[key] = value;
  }
  return output;
}

function emit(level: LogLevel, fields: LogFields): void {
  const payload = { level, time: new Date().toISOString(), ...scrub(fields) };
  const line = JSON.stringify(payload);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (fields: LogFields) => {
    if (process.env.NODE_ENV !== "production") emit("debug", fields);
  },
  info: (fields: LogFields) => emit("info", fields),
  warn: (fields: LogFields) => emit("warn", fields),
  error: (fields: LogFields) => emit("error", fields),
};

/** Times an operation and logs its outcome, rethrowing any failure. */
export async function timed<T>(
  action: string,
  fields: Omit<LogFields, "action">,
  run: () => Promise<T>,
): Promise<T> {
  const started = performance.now();
  try {
    const result = await run();
    logger.info({ ...fields, action, durationMs: Math.round(performance.now() - started) });
    return result;
  } catch (error) {
    logger.error({
      ...fields,
      action,
      durationMs: Math.round(performance.now() - started),
      resultCode: error instanceof Error ? error.name : "unknown",
    });
    throw error;
  }
}
