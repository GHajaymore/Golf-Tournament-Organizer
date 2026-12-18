import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * WHOSE ROSTER AM I ON IS ASKED ONE WAY: `clubsOnRosterOf(email)` (14 Dec 2026).
 *
 * The list of tournaments read the roster with its own query; the check behind
 * every press, and the question sign-up asks, did not read it at all. So a
 * member saw their club's tournaments and was refused by each one. A second copy
 * is how that starts again: the next reader forgets `status: "active"`, or the
 * case of the address, or that the column is "" for a member with no email.
 *
 * The rule: a roster lookup by ADDRESS that names no club belongs in
 * `services/access.ts`. One that names its club ("is this address on MY
 * roster?") is a different question and is free.
 *
 * ITS LIMIT: it reads the `where` written inside the call. A `where` built in a
 * variable first, or a roster reached through a relation (`organization: {
 * members: { some: … } }`), is not seen; review holds those.
 *
 * The rows are in `a-rostered-member-sees-their-club.audit.test.ts` and
 * `a-rostered-member-signs-in.audit.test.ts`.
 */

/** Two copies older than the rule, each allowed for its own reason. Never a third. */
const ALLOWED = [
  // Whose branding an email wears: nothing is opened by it.
  "src/lib/email.ts",
  // `organizationIdsForPlayer`: still counts a lapsed member. To move onto `clubsOnRosterOf`.
  "src/lib/services/organization.ts",
];
const HOME = "src/lib/services/access.ts";

function sources(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules") continue;
      sources(rel, out);
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}

/** From the opening bracket at `from` to the one that closes it. */
function bracketed(text: string, from: number, open: string, close: string): string {
  let depth = 0;
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === open) depth += 1;
    else if (text[i] === close && --depth === 0) return text.slice(from, i + 1);
  }
  return "";
}

/** The `where` of every roster read in this source: a club named only in the `select` is not a club asked for. */
function rosterWheres(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(?:prisma|tx|db)\.member\.(?:findFirst|findFirstOrThrow|findMany|findUnique|count|groupBy|aggregate)\(/g)) {
    const argument = bracketed(text, (m.index ?? 0) + m[0].length - 1, "(", ")");
    const where = /\bwhere\s*:\s*\{/.exec(argument);
    out.push(where ? bracketed(argument, where.index + where[0].length - 1, "{", "}") : argument);
  }
  return out;
}

const asksByAddressAlone = (text: string) => rosterWheres(text).some((w) => /\bemail\b|\bbyAddress\(/.test(w) && !/\borganizationId\b/.test(w));

describe("whose roster am I on", () => {
  const files = sources("src");

  it("CONTROL: the sweep reads the app and knows the query it replaced from one that names its club", () => {
    expect(files.length).toBeGreaterThan(400);
    expect(files).toContain(HOME);
    for (const copy of [
      'await prisma.member.findMany({\n  where: { email: { equals: email, mode: "insensitive" }, status: "active", NOT: { email: "" } },\n  select: { organizationId: true },\n});',
      'prisma.member.count({ where: { ...byAddress(email), status: "active" } })',
      "tx.member.findFirst({ where: { email }, select: { organizationId: true } })",
    ]) {
      expect(asksByAddressAlone(copy), copy).toBe(true);
    }
    for (const free of [
      "prisma.member.findFirst({ where: { organizationId, email: data.email } })",
      "prisma.member.findMany({ where: { organizationId }, select: { id: true, email: true } })",
      "prisma.account.count({ where: { email } })",
    ]) {
      expect(asksByAddressAlone(free), free).toBe(false);
    }
    // The one place does ask it, so an empty answer below is not a blind sweep.
    expect(asksByAddressAlone(readSource(HOME))).toBe(true);
  });

  it("is asked by address only in services/access.ts", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const strays = files.filter((f) => f !== HOME && !ALLOWED.includes(f) && asksByAddressAlone(readSource(f)));
    expect(strays, "ask clubsOnRosterOf(email) in services/access.ts").toEqual([]);
  });

  it("the two older copies are still there: one that has gone leaves this list", () => {
    for (const f of ALLOWED) expect(asksByAddressAlone(readSource(f)), `${f} no longer asks: take it out of ALLOWED`).toBe(true);
  });
});
