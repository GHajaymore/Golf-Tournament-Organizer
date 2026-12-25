import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { balanced, entriesOf } from "./index-writes";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * EVERY SAVE OF A MEMBER'S MOBILE OR EMAIL ASKS "ALSO TEXT ME" AGAIN THROUGH ONE RULE (22 Dec 2026).
 *
 * A member's text choice stands for the number it was ticked for (`textChoiceStands` in `domain/sms.ts`).
 * A door that saved a new number and left the choice as it was would text a number nobody chose texts for,
 * so every write of a `Member` that can carry a phone or an email writes `smsOptIn: textChoiceAfter(…)` in
 * the same write. This reads every update of a member in `src` and refuses one that does not:
 *
 *  - an object handed to `data` that names `phone` or `email`, or spreads anything in (which a reader of
 *    the call alone cannot see into), must carry `smsOptIn: textChoiceAfter(`;
 *  - anything else handed to `data` must be the index (`storedIndex` / `heldIndex`) or a choice between
 *    literals that hold no phone, no email and no spread.
 *
 * What each door then stores is pressed against real rows in
 * `a-members-text-choice-follows-their-number.audit.test.ts`; the rule itself in
 * `domain/__tests__/a-text-choice-stands-for-its-own-number.test.ts`.
 */

const WRITE = /\.member\s*\.(update|updateMany|updateManyAndReturn|upsert)\(/g;
const CONTACT_KEY = /^["']?(phone|email)["']?\s*(:|$)/;
const ASKS = /^smsOptIn\s*:\s*textChoiceAfter\(/;
const THE_INDEX = /^(storedIndex|heldIndex)\(/;

const keyOf = (entry: string) => entry.match(/^["']?(\w+)["']?/)?.[1] ?? "";

/** What is wrong with one value handed to `data` (or an upsert's `update`), in words; null when it is right. */
function refusal(value: string): string | null {
  const v = value.trim();
  if (v.startsWith("{")) {
    const entries = entriesOf(v);
    const carriesContact = entries.some((e) => e.startsWith("...") || CONTACT_KEY.test(e));
    if (carriesContact && !entries.some((e) => ASKS.test(e))) return `writes ${v.slice(0, 70)} without smsOptIn: textChoiceAfter(…)`;
    return null;
  }
  if (THE_INDEX.test(v)) return null;
  const literalsOnly = /\?/.test(v) && v.includes("{") && !v.includes("...") && !/\b(phone|email)\b/.test(v);
  return literalsOnly ? null : `hands over ${v.slice(0, 70)}, which this cannot see into`;
}

/** Every member update in a file: where it is, and what is wrong with it. */
function writesIn(code: string): { at: string; refused: string | null }[] {
  return [...code.matchAll(WRITE)].flatMap((m) => {
    const args = balanced(code, m.index + m[0].length).trim();
    const at = `${m[1]} at ${code.slice(0, m.index).split("\n").length}`;
    if (!args.startsWith("{")) return [{ at, refused: `hands over ${args.slice(0, 70)}, which this cannot see into` }];
    const handed = entriesOf(args).filter((e) => {
      const key = keyOf(e);
      return key === "data" || (m[1] === "upsert" && key === "update");
    });
    return handed.map((e) => ({ at, refused: refusal(e === keyOf(e) ? e : e.slice(e.indexOf(":") + 1)) }));
  });
}

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "__tests__" ? [] : files(path);
    return /\.tsx?$/.test(e.name) ? [path] : [];
  });

describe("the reader refuses a contact write that does not ask (control)", () => {
  const refused = (code: string) => writesIn(code).filter((w) => w.refused).length;
  it("refuses each way a number or an email could be saved past the rule", () => {
    expect(refused(`await prisma.member.update({ where: { id }, data: { phone } })`)).toBe(1);
    expect(refused(`await prisma.member.update({ where: { id }, data: { phone: next, notes } })`)).toBe(1);
    expect(refused(`await tx.member.updateMany({ where: { id }, data: { "email": next } })`)).toBe(1);
    expect(refused(`await prisma.member.update({ where: { id }, data })`)).toBe(1);
    expect(refused(`await prisma.member.update({ where: { id }, data: patch })`)).toBe(1);
    expect(refused(`await prisma.member.update({ where: { id }, data: { ...patch } })`)).toBe(1);
    expect(refused(`await prisma.member.update({ where: { id }, data: { ...patch, smsOptIn: false } })`)).toBe(1);
    expect(refused(`await prisma.member.update({ where: { id }, data: contactOf(row) })`)).toBe(1);
    expect(refused(`await prisma.member.upsert({ where: { id }, create: { name }, update: { phone } })`)).toBe(1);
    // The call on the line after the table, as `upsertMember` writes it.
    expect(refused("await db.member\n  .update({ where: { id }, data: fill })")).toBe(1);
  });

  it("passes a write that asks, and one that holds no contact", () => {
    expect(refused(`await prisma.member.update({ where: { id }, data: { ...patch, smsOptIn: textChoiceAfter(held, next, "staff") } })`)).toBe(0);
    expect(refused(`await prisma.member.update({ where: { id }, data: { status: a ? "inactive" : "active" } })`)).toBe(0);
    expect(refused(`await prisma.member.update({ where: { id }, data: storedIndex(h, "18", "manual") })`)).toBe(0);
    expect(refused(`await prisma.member.updateMany({ where: { email }, data: optIn ? { smsOptIn: true } : { smsOptIn: false } })`)).toBe(0);
    // `where` may name the email: only what is written is read.
    expect(refused(`await prisma.member.updateMany({ where: { email: { equals: who } }, data: { messagesOptOut: true } })`)).toBe(0);
  });
});

describe("every update of a member in the app", () => {
  const read = files("src").map((file) => ({ file, code: readSource(file) }));

  it("asks textChoiceAfter wherever it can carry a phone or an email", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const found = read.flatMap(({ file, code }) => writesIn(code).map((w) => ({ file, ...w })));
    expect(found.filter((w) => w.refused).map((w) => `${w.file} ${w.at}: ${w.refused}`)).toEqual([]);
    // The sweep found the doors (a reader that saw none would be green too).
    expect(found.length).toBeGreaterThanOrEqual(9);
    const asking = read.filter(({ code }) => /smsOptIn\s*:\s*textChoiceAfter\(/.test(code)).map(({ file }) => file);
    expect(asking.sort()).toEqual(["src/app/actions/roster.ts", "src/lib/services/roster.ts"]);
    expect(readSource("src/app/actions/roster.ts").match(/smsOptIn\s*:\s*textChoiceAfter\(/g), "the import and Edit").toHaveLength(2);
  });

  it("no member row is updated by hand-written SQL, which this reader cannot see", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const raw = read.filter(({ code }) => /UPDATE\s+"?Member"?\s+SET/i.test(code)).map(({ file }) => file);
    expect(raw).toEqual([]);
  });
});
