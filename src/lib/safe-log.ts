import { maskEmail } from "@/lib/domain/csv-signups";

/**
 * THE ONE WAY A CAUGHT FAULT IS WRITTEN TO A SERVER LOG.
 *
 * A raw error message or object can embed the values a database refused (a Prisma unique-constraint message names
 * the email or the phone it tried to write), a provider's reply (which can echo an address or a token), or a code.
 * Server logs are kept by third parties, so none of that may reach them. This logs only: the tag, the error's CLASS
 * name, a Prisma error code (P2002) if there is one, and a few context fields that are safe by their kind: ids,
 * a status number, and an email address MASKED (`maskEmail`).
 *
 * Guarded by `src/lib/__tests__/server-logs-carry-no-raw-errors.test.ts`: a `console.error(err)` or
 * `${e.message}` in server code is refused there, so this is the way, not one way.
 */

/** A Prisma error code, and nothing else a caught thing may carry that is safe to print. */
const PRISMA_CODE = /^P\d{4}$/;
/** The `name` a provider's plain error object carries ("validation_error"): a fixed word, never free text. */
const WORD = /^[A-Za-z_]{1,40}$/;
/** Context keys safe by their kind: an id, a status number. Any other key is dropped, not printed. */
const SAFE_KEY = /^(id|[a-z][A-Za-z]*Id|status|statusCode)$/;

/** The name of what was thrown: its class, or a fixed word for a provider's plain object. */
export function faultName(fault: unknown): string {
  if (fault instanceof Error) return fault.constructor?.name || fault.name || "Error";
  if (fault && typeof fault === "object") {
    const named = (fault as { name?: unknown }).name;
    return typeof named === "string" && WORD.test(named) ? named : "Object";
  }
  return fault === null ? "null" : typeof fault;
}

/** The Prisma code (P2002, P2028) of a thrown thing, or undefined. Never any other code. */
export function faultCode(fault: unknown): string | undefined {
  const code = fault && typeof fault === "object" ? (fault as { code?: unknown }).code : undefined;
  return typeof code === "string" && PRISMA_CODE.test(code) ? code : undefined;
}

export type FaultContext = Record<string, string | number | null | undefined>;

/** The line `logFault` writes. Exported so a test can read it without a console. */
export function faultLine(tag: string, fault: unknown, ctx?: FaultContext): string {
  const parts = [`[${tag}]`, faultName(fault)];
  const code = faultCode(fault);
  if (code) parts.push(code);
  for (const [key, value] of Object.entries(ctx ?? {})) {
    if (value === undefined || value === null) continue;
    if (key === "email") parts.push(`email=${maskEmail(String(value))}`);
    else if (SAFE_KEY.test(key) && (typeof value === "number" || /^[\w-]{1,64}$/.test(value))) {
      parts.push(`${key}=${value}`);
    }
  }
  return parts.join(" ");
}

export function logFault(tag: string, fault: unknown, ctx?: FaultContext): void {
  console.error(faultLine(tag, fault, ctx));
}
