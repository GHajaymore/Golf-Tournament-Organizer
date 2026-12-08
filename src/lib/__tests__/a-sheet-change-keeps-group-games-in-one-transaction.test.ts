import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * EVERY CHANGE TO WHO PLAYS IN WHICH GROUP KEEPS THE GROUPS' GAMES, IN THE SAME TRANSACTION AS THE WRITE
 * (A2.5; Security Lead S2 and S3, 8 Dec 2026).
 *
 * A group's opt-out game reads its people live from the sheet by the group's NAME, so any write that changes
 * a group's membership must first write the game's people down (`keepGroupGamesWithTheirPlayers`). S2: the
 * desk's Replace was the fourth writer and did not, so a substitute was entered by silence. S3: Place and
 * Move kept in a transaction of their own BEFORE the guarded write, so a write refused by another desk left a
 * keep behind that is never rewritten.
 *
 * The shape is held, not the spelling: every exported action in `tee-sheet.ts` whose body writes
 * `Stage.teeSheet` (the groups; publishing alone moves nobody) must write it on a transaction (`tx.stage…`)
 * and call `keepGroupGamesWithTheirPlayers(tx, …)` on that transaction BEFORE the write.
 */

/** Every exported async function in a source string, with its body. */
function exported(src: string): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = [];
  const re = /export async function (\w+)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const next = src.indexOf("\nexport ", m.index + 1);
    out.push({ name: m[1], body: src.slice(m.index, next === -1 ? undefined : next) });
  }
  return out;
}

/** A Stage write whose data names the groups (`teeSheet`, not only `teeSheetPublished`). */
const WRITES_GROUPS = /\b(prisma|tx)\.stage\.update(?:Many)?\(\s*\{[^]*?data:\s*\{[^}]*\bteeSheet\b/;
const KEEPS_ON_TX = /\bkeepGroupGamesWithTheirPlayers\(\s*tx\b/;

/** The exported actions in `src` that write the groups without keeping the games first on the same transaction. */
export function groupWritersThatDoNotKeep(src: string): string[] {
  const bad: string[] = [];
  for (const f of exported(src)) {
    const write = WRITES_GROUPS.exec(f.body);
    if (!write) continue;
    const keep = f.body.search(KEEPS_ON_TX);
    if (write[1] !== "tx" || keep === -1 || keep > write.index) bad.push(f.name);
  }
  return bad;
}

const writers = (src: string) =>
  exported(src)
    .filter((f) => WRITES_GROUPS.test(f.body))
    .map((f) => f.name)
    .sort();

describe("a change to the groups keeps their games in the same transaction", () => {
  const src = readSource("src", "app", "actions", "tee-sheet.ts");

  it("every writer of the groups keeps the games first, on the write's own transaction", () => {
    expect(groupWritersThatDoNotKeep(src)).toEqual([]);
  });

  it("the four writers of the groups are all seen (so the sweep is not passing on nothing)", () => {
    expect(writers(src)).toEqual(["moveInTeeSheet", "placeInTeeGroup", "replaceInTeeSheet", "saveTeeSheet"]);
  });

  it("CONTROL: a writer that keeps in a transaction of its own and then writes outside it is seen (S3)", () => {
    const apart = `export async function place(stageId: string) {\n  await prisma.$transaction((tx) => keepGroupGamesWithTheirPlayers(tx, e, stageId, was, next, who));\n  await prisma.stage.updateMany({ where: { id: stageId }, data: { teeSheet: next } });\n}\n`;
    expect(groupWritersThatDoNotKeep(apart)).toEqual(["place"]);
  });

  it("CONTROL: a writer that never keeps (S2), or keeps after writing, is seen", () => {
    const never = `export async function replace(stageId: string) {\n  await prisma.$transaction(async (tx) => {\n    await tx.stage.updateMany({ where: { id: stageId }, data: { teeSheet: next } });\n  });\n}\n`;
    const late = `export async function move(stageId: string) {\n  await prisma.$transaction(async (tx) => {\n    await tx.stage.updateMany({ where: { id: stageId }, data: { teeSheet: next } });\n    await keepGroupGamesWithTheirPlayers(tx, e, stageId, was, next, who);\n  });\n}\n`;
    expect(groupWritersThatDoNotKeep(never)).toEqual(["replace"]);
    expect(groupWritersThatDoNotKeep(late)).toEqual(["move"]);
  });

  it("CONTROL: a writer that keeps first on the same transaction passes; publishing alone is not a groups writer", () => {
    const ok = `export async function save(stageId: string) {\n  await prisma.$transaction(async (tx) => {\n    await keepGroupGamesWithTheirPlayers(tx, e, stageId, was, next, who);\n    await tx.stage.update({ where: { id: stageId }, data: { teeSheet: next } });\n  });\n}\n`;
    const publish = `export async function publish(stageId: string) {\n  await prisma.stage.updateMany({ where: { id: stageId }, data: { teeSheetPublished: true } });\n}\n`;
    expect(groupWritersThatDoNotKeep(ok)).toEqual([]);
    expect(writers(publish)).toEqual([]);
  });
});
