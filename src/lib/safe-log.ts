import { maskEmail } from "@/lib/domain/csv-signups";

/**
 * THE ONE WAY A CAUGHT FAULT IS WRITTEN TO A SERVER LOG.
 *
 * A raw error message or object can embed the values a database refused (a Prisma unique-constraint message names
 * the email or the phone it tried to write), a provider's reply (which can echo an address or a token), or a code.
 * Server logs are kept by third parties, so none of that may reach them. This logs only: the tag (a STATIC string),
 * the error's CLASS name and its `name` when that differs (DOMException TimeoutError), a Prisma code (P2002), a
 * system code (ECONNREFUSED, UND_ERR_CONNECT_TIMEOUT) read from `code` or `cause.code`, and a few context fields that
 * are safe by their kind: ids, a status number, and an email address MASKED (`maskEmail`).
 * It never reads `.message`, `.stack` or `.meta` (Prisma's meta names the field values).
 *
 * Guarded by `src/lib/__tests__/server-logs-carry-no-raw-errors.test.ts`: a `console.error(err)`, `${e.message}`,
 * `.stack`, `.cause` or `.meta` in server code is refused there, and so is a tag that is not a static string.
 */

/** A Prisma error code. */
const PRISMA_CODE = /^P\d{4}$/;
/** A system or undici code: fixed words, never free text. */
const SYSTEM_CODE = /^(?:E[A-Z]+|UND_ERR_[A-Z_]+)$/;
/** The `name` an error carries ("TimeoutError", "validation_error"): a fixed word, never free text. */
const WORD = /^[A-Za-z_]{1,40}$/;
/** Context keys safe by their kind: an id, a status number, a fixed kind. Any other key is dropped, not printed. */
const SAFE_KEY = /^(?:id|[a-z][A-Za-z]*Id|status|statusCode|kind|eventType)$/;

/** What was thrown: its class, then its `name` when that is a different word; a fixed word for a plain object. */
export function faultName(fault: unknown): string {
  if (fault instanceof Error) {
    const cls = fault.constructor?.name || fault.name || "Error";
    const named = fault.name;
    return named && named !== "Error" && named !== cls && WORD.test(named) ? `${cls} ${named}` : cls;
  }
  if (fault && typeof fault === "object") {
    const named = (fault as { name?: unknown }).name;
    return typeof named === "string" && WORD.test(named) ? named : "Object";
  }
  return fault === null ? "null" : typeof fault;
}

/** The code of a thrown thing (Prisma `code` or `errorCode`, a system code on it or on its `cause`), or undefined. */
export function faultCode(fault: unknown): string | undefined {
  const read = (o: unknown, key: string): unknown =>
    o && typeof o === "object" ? (o as Record<string, unknown>)[key] : undefined;
  const candidates = [read(fault, "code"), read(fault, "errorCode"), read(read(fault, "cause"), "code")];
  for (const c of candidates) {
    if (typeof c === "string" && (PRISMA_CODE.test(c) || SYSTEM_CODE.test(c))) return c;
  }
  return undefined;
}

export type FaultContext = Record<string, string | number | null | undefined>;

/** A provider's status number and request id (Stripe's `statusCode`, `requestId`): handles, never content. */
export function providerIds(fault: unknown): FaultContext {
  const o = fault && typeof fault === "object" ? (fault as Record<string, unknown>) : {};
  return {
    statusCode: typeof o.statusCode === "number" ? o.statusCode : undefined,
    requestId: typeof o.requestId === "string" ? o.requestId : undefined,
  };
}

/** The line `logFault` writes. Exported so a test can read it without a console. */
export function faultLine(tag: string, fault: unknown, ctx?: FaultContext): string {
  const parts = [`[${tag}]`, faultName(fault)];
  const code = faultCode(fault);
  if (code) parts.push(code);
  for (const [key, value] of Object.entries(ctx ?? {})) {
    if (value === undefined || value === null) continue;
    if (key === "email") parts.push(`email=${maskEmail(String(value))}`);
    else if (SAFE_KEY.test(key) && (typeof value === "number" || /^[\w.-]{1,64}$/.test(value))) {
      parts.push(`${key}=${value}`);
    }
  }
  return parts.join(" ");
}

export function logFault(tag: string, fault: unknown, ctx?: FaultContext): void {
  console.error(faultLine(tag, fault, ctx));
}
