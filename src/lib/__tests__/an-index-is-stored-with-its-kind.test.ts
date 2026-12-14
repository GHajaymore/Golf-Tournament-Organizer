import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { builtByHand, indexAssignments, indexWrites } from "./index-writes";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * NOBODY STORES AN INDEX WITHOUT SAYING WHICH INDEX IT IS (H13 5, 6, 7 and H17 F5, 13 Dec 2026).
 *
 * The figure and its kind are two columns, and four doors wrote the first and left the second as it was, or dropped it:
 * a nine-hole mark stayed beside a new 18-hole figure and the next round doubled it. `storedIndex(figure, kind, source)`
 * (`domain/stored-index.ts`) writes all three columns and cannot be called without the kind; `heldIndex(row)` copies all
 * three. This reads every write of a `Player` or a `Member` in `src` and refuses a second way. What each door then stores
 * is pressed for real in `matrix-nine-hole-index-every-door.test.ts`.
 */

/**
 * Writes that hand over a VARIABLE, which a reader of the call alone cannot see into. Each is named with why it is right,
 * and the file's own `const <name> = …` is read for an index put in by hand.
 */
const HANDED_OVER: Record<string, { writes: number; why: string }> = {
  "src/app/actions/roster.ts data": { writes: 3, why: "cleanMemberData, which holds no index; each write adds cleanIndex or storedIndex" },
  "src/app/actions/roster.ts patch": { writes: 1, why: "the import's filled cells, and storedIndex where a figure was read" },
  "src/app/actions/tournament.ts data": { writes: 1, why: "updateSignup: the index by Object.assign(data, storedIndex(…))" },
  "src/lib/services/roster.ts fill": { writes: 1, why: "upsertMember's gaps: the index by Object.assign(fill, storedIndex(…))" },
};
/** A choice between two literals with no index in either. */
const NO_INDEX_IN_IT = /^optIn\s*\?\s*\{ smsOptIn: true, smsOptInAt: now \}\s*:\s*\{ smsOptIn: false, smsOptOutAt: now \}$/;

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "__tests__" ? [] : files(path);
    return /\.tsx?$/.test(e.name) ? [path] : [];
  });

/** What is wrong with one file's writes, in words. `[]` is the promise kept. */
function faults(file: string, code: string, register = HANDED_OVER): string[] {
  const out: string[] = [];
  const handed = new Map<string, number>();
  for (const w of indexWrites(code)) {
    if (w.byHand.length) out.push(`${file}: ${w.op} writes ${w.byHand.join(", ")} by hand. Use storedIndex(figure, kind, source).`);
    for (const o of w.opaque) {
      if (NO_INDEX_IN_IT.test(o)) continue;
      handed.set(o, (handed.get(o) ?? 0) + 1);
    }
    // A new row with no index said takes the column's own "manual", 0 and 18: a scratch golfer nobody declared.
    if (/create|upsert/.test(w.op) && !w.whole) out.push(`${file}: ${w.op} stores no index. Use storedIndex(null, "18", "none") where there is none.`);
  }
  for (const [name, n] of handed) {
    if (register[`${file} ${name}`]?.writes !== n) out.push(`${file}: "${name}" is handed to ${n} write(s) and is not registered here for ${n}.`);
    if (/^\w+$/.test(name)) for (const text of builtByHand(code, name)) out.push(`${file}: "${name}" is built with an index by hand: ${text.trim().slice(0, 80)}`);
  }
  return out;
}

describe("the reader can see a write by hand (control)", () => {
  const bad = (code: string) => faults("zz.ts", code, {});
  it("finds each way an index went in without its kind, and passes the two functions", () => {
    // The four faults as they were written, then the ways round a plain search.
    expect(bad(`await tx.player.updateMany({ where: { handicap: f.from }, data: { handicap: index, handicapSource: "manual" } })`)[0]).toContain("handicap, handicapSource by hand");
    expect(bad(`await db.member.update({ where: { id }, data: { handicap: r.suggestion.handicap } })`)).toHaveLength(1);
    expect(bad(`await prisma.member.update({ where: { id }, data: patch })`)[0]).toContain('"patch" is handed to 1');
    expect(bad(`const patch = { handicap: 3 }; await prisma.member.update({ where: { id }, data: patch })`).some((f) => f.includes("built with an index by hand"))).toBe(true);
    expect(bad(`await prisma.player.create({ data: { eventId, handicap, ...storedIndex(1, "18", "manual") } })`)).toHaveLength(1);
    expect(bad(`await prisma.player.create({ data: { eventId, name } })`)[0]).toContain("stores no index");
    expect(bad(`await prisma.player.createMany({ data: rows })`).length).toBeGreaterThan(0);
    expect(bad(`await prisma.member.upsert({ where: { id }, create: { ...heldIndex(m) }, update: { handicapType: "9" } })`)).toHaveLength(1);
    // The table on one line and the write on the next, as `upsertMember` has it: the first reader went past it.
    expect(bad("await db.member\n  .create({ data: { handicap: 3 } })")[0]).toContain("member.create writes handicap by hand");
    expect(indexAssignments(`data.handicap = 3; if (a.handicap === 3) b.handicapType = "9"; x = (p) => p.handicap;`)).toHaveLength(2);

    expect(bad(`await prisma.player.create({ data: { name: "a, { b", ...storedIndex(1, "9", "manual") } })`)).toEqual([]);
    expect(bad(`await prisma.player.updateMany({ where: { handicap: 3 }, data: storedIndex(index, kind, "manual") })`)).toEqual([]);
    expect(bad(`await prisma.member.update({ where: { id }, data: { phone, notes: a ? "b" : c } })`)).toEqual([]);
  });
});

describe("every write of a player or a member in the app", () => {
  const read = files("src").map((file) => ({ file, code: readSource(file) }));

  it("stores its index through storedIndex or heldIndex, or writes none", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(read.flatMap(({ file, code }) => faults(file, code))).toEqual([]);
    // The sweep found the doors (a reader that saw none would be green too): the writers named in the pull request.
    const whole = read.flatMap(({ file, code }) => indexWrites(code).filter((w) => w.whole).map(() => file));
    for (const file of ["enter", "match-setup", "player-index", "register", "roster", "tee-sheet", "tournament"]) expect(whole, file).toContain(`src/app/actions/${file}.ts`);
    for (const file of ["demo-club", "guest-entry", "identity-repair", "roster"]) expect(whole, file).toContain(`src/lib/services/${file}.ts`);
  });

  it("nothing on the server assigns an index column on its own, past the function", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const server = read.filter(({ file }) => /^src\/(app\/(actions|api)|lib\/services)\//.test(file));
    expect(server.length).toBeGreaterThan(50);
    expect(server.flatMap(({ file, code }) => indexAssignments(code).map((a) => `${file}: ${a}`))).toEqual([]);
  });

  it("every name in the register is still a write", () => {
    for (const key of Object.keys(HANDED_OVER)) {
      const [file, name] = key.split(" ");
      expect(indexWrites(readSource(file)).some((w) => w.opaque.includes(name)), key).toBe(true);
    }
  });
});
