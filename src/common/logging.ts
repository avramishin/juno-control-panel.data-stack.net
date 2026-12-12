import type { LoggerService, LogLevel } from "@nestjs/common";
import { parseNodeErrorStack } from "./parse-node-error-stack";

type LogWriter = (line: string) => void;

interface JsonLoggerOptions {
  stdout?: LogWriter;
  stderr?: LogWriter;
}

const DEFAULT_LOG_LEVELS: LogLevel[] = [
  "fatal",
  "error",
  "warn",
  "log",
  "debug",
  "verbose",
];

/** Minimal Nest-compatible logger that emits exactly one JSON object per line. */
export class JsonLogger implements LoggerService {
  private levels = new Set<LogLevel>(DEFAULT_LOG_LEVELS);
  private readonly stdout: LogWriter;
  private readonly stderr: LogWriter;

  /** Creates a JSON logger with optional output writers for tests. */
  constructor(options: JsonLoggerOptions = {}) {
    /** Writes a default log line to standard output. */
    const writeStdout: LogWriter = (line) => process.stdout.write(line);
    /** Writes a default error line to standard error. */
    const writeStderr: LogWriter = (line) => process.stderr.write(line);
    this.stdout = options.stdout ?? writeStdout;
    this.stderr = options.stderr ?? writeStderr;
  }

  /** Replaces the set of emitted Nest log levels. */
  setLogLevels(levels: LogLevel[]): void {
    this.levels = new Set(levels);
  }

  /** Emits a standard informational record. */
  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write("log", message, optionalParams);
  }

  /** Emits an error record to the error stream. */
  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write("error", message, optionalParams);
  }

  /** Emits a warning record. */
  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write("warn", message, optionalParams);
  }

  /** Emits a debug record when that level is enabled. */
  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.write("debug", message, optionalParams);
  }

  /** Emits a verbose record when that level is enabled. */
  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.write("verbose", message, optionalParams);
  }

  /** Emits a fatal record to the error stream. */
  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.write("fatal", message, optionalParams);
  }

  /** Normalizes and writes one structured log record. */
  private write(
    level: LogLevel,
    message: unknown,
    optionalParams: unknown[],
  ): void {
    if (!this.levels.has(level)) {
      return;
    }

    const params = [...optionalParams];
    const context =
      typeof params.at(-1) === "string" ? String(params.pop()) : undefined;
    const extra = params.filter(
      /** Keeps parameters whose values were supplied. */
      (value) => value !== undefined,
    );
    const details = messageFields(message);
    const record: Record<string, unknown> = {
      level,
      ...(context ? { ctx: context } : {}),
      ...details,
    };
    record.level = level;
    if (context) {
      record.ctx = context;
    }

    if (extra.length > 0) {
      if (
        level === "error" &&
        extra.length === 1 &&
        typeof extra[0] === "string"
      ) {
        record.stack = extra[0];
      } else {
        record.parameters = extra;
      }
    }

    const line = `${safeStringify(record)}\n`;
    (level === "error" || level === "fatal" ? this.stderr : this.stdout)(line);
  }
}

export const jsonLogger = new JsonLogger();

/** Converts a supported log message into top-level record fields. */
function messageFields(message: unknown): Record<string, unknown> {
  if (message instanceof Error) {
    return { error: errorDetails(message) };
  }
  if (
    message !== null &&
    typeof message === "object" &&
    !Array.isArray(message)
  ) {
    return Object.fromEntries(
      Object.entries(message).map(
        /** Copies fields while replacing a direct self-reference. */
        ([key, value]) => [key, value === message ? "[Circular]" : value],
      ),
    );
  }
  return { message };
}

/** Serializes structured data while handling errors, bigints, and cycles. */
function safeStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  /** Converts one value to a JSON-safe representation. */
  function replaceValue(_key: string, current: unknown): unknown {
    if (typeof current === "bigint") {
      return current.toString();
    }
    if (current instanceof Error) {
      return errorDetails(current);
    }
    if (current !== null && typeof current === "object") {
      if (seen.has(current)) {
        return "[Circular]";
      }
      seen.add(current);
    }
    return current;
  }

  return JSON.stringify(value, replaceValue);
}

/** Converts an unknown failure into fields suitable for structured logs. */
export function errorDetails(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) {
    return { message: String(error) };
  }
  const details: Record<string, unknown> = {
    name: error.name,
    message: error.message,
    stack: parseNodeErrorStack(error.stack ?? ""),
  };
  const code = (error as Error & { code?: unknown }).code;
  if (code !== undefined) {
    details.code = code;
  }
  return details;
}

/** Writes a structured operation failure without consuming the exception. */
export function logError(
  logger: LoggerService,
  event: string,
  context: Record<string, unknown>,
  error: unknown,
): void {
  logger.error({ event, ...context, error: errorDetails(error) });
}
