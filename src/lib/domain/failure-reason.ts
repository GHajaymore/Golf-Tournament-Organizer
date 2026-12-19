/**
 * WHY SOMETHING FAILED, IN A WORD THAT IS SAFE TO PUBLISH (2026-12-18).
 *
 * The demo replay answered 503 once on 18 Dec 2026 with `{"ok":false}` and
 * nothing else, so what the database said that minute can never be known. Its
 * answer is printed in a GitHub log, and the repository is public: an error's
 * message can hold a host, a query or a row. So NOTHING here is copied from
 * the error unless it is one of a fixed set of published words: a Prisma error
 * code ("P" and four digits) or the name of a built-in JavaScript error.
 *
 * Prisma drops the code from a failure to connect and leaves only the class
 * (`PrismaClientInitializationError`), so that class has a word of its own.
 */
const PRISMA_CODE = /^P\d{4}$/;

const BUILT_IN = new Set(["TypeError", "RangeError", "SyntaxError", "ReferenceError"]);

export function failureReason(error: unknown): string {
  if (typeof error !== "object" || error === null) return "unknown";
  const { code, errorCode, name } = error as { code?: unknown; errorCode?: unknown; name?: unknown };
  for (const c of [code, errorCode]) if (typeof c === "string" && PRISMA_CODE.test(c)) return `database-${c}`;
  if (name === "PrismaClientInitializationError") return "database-connect";
  if (typeof name === "string" && name.startsWith("PrismaClient")) return "database";
  if (typeof name === "string" && BUILT_IN.has(name)) return `app-${name}`;
  return "unknown";
}
