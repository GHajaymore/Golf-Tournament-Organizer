import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * EVERY WRITER OF A TEE SHEET ASKS THE ONE RULE (J12, state machine PR 7c).
 *
 * `teeSheetChangeAllowed` (`domain/tee-sheet-change.ts`) is the one answer to "may
 * this round's sheet be changed now"; its door is `teeSheetVerdictFor`
 * (`services/tee-sheet-change.ts`). A server action is a public endpoint, so a
 * writer written LATER that skips it reopens a completed tournament's sheet without
 * a screen ever showing it. The shape is banned, not the spelling: any exported
 * action whose body writes `Stage.teeSheet` or `Stage.teeSheetPublished` (itself, or through `showSheet`,
 * the one conditional write that shows or hides a sheet) must ask
 * the door BEFORE its first write, and none may ask the setup lock or the field
 * rule's "place-in-group" in its stead (a second answer to the same question).
 *
 * A SHOWN SHEET IS HIDDEN ONE WAY (23 Dec 2026): `hideSheet`, which asks the groups under the Event lock before it writes. So an
 * exported action shows a sheet with the word `true` and hides one only by calling it: a third press that hid a sheet its own way
 * would take the group from the phones that are keeping its scores.
 */

const ACTIONS = join(process.cwd(), "src", "app", "actions");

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

/** A Stage write whose data names the sheet: `stage.update` / `updateMany`, on prisma or a transaction; or a call to `showSheet` or `hideSheet`. */
const WRITES_SHEET = /await (?:show|hide)Sheet\(|\b(?:prisma|tx)\.stage\.update(?:Many)?\(\s*\{[^]*?data:\s*\{[^}]*\bteeSheet(?:Published)?\b/;

/** Names of the exported actions in `src` that write a sheet without asking the door first, or that ask another answer. */
export function sheetWritersThatSkipTheRule(src: string): string[] {
  const bad: string[] = [];
  for (const f of exported(src)) {
    const write = WRITES_SHEET.exec(f.body);
    if (!write) continue;
    const asks = f.body.search(/await teeSheetVerdictFor\(/);
    const second = /assertUnlocked\(|isSetupLocked\(|lockedRefusal\(|"place-in-group"/.test(f.body);
    if (asks === -1 || asks > write.index || second) bad.push(f.name);
  }
  return bad;
}

/** Exported actions that can hide a sheet without `hideSheet`: the flag written false or by a variable, or `showSheet` told anything but `true`. */
export function hidesItsOwnWay(src: string): string[] {
  const writes = /\bdata:\s*\{[^{}]*\bteeSheetPublished\b(?!:\s*true\b)/;
  return exported(src)
    .filter((f) => writes.test(f.body) || [...f.body.matchAll(/\bshowSheet\(([^)]*)\)/g)].some((m) => m[1].split(",")[3]?.trim() !== "true"))
    .map((f) => f.name);
}

/** What `hideSheet` does, in the order it must: each step on the transaction, and the answer returned before the write. */
const HIDES_IN_ORDER = [
  /prisma\.\$transaction\(async \(tx\)/,
  /await lockEventFirst\(tx, eventId\)/,
  /await refuseIfCompleted\(eventId, "teeSheet", "change the tee sheet", tx\)/,
  /await tx\.stage\.findFirst\(/,
  /await slotLocksFor\(eventId, stageId, \w+, tx\)/,
  /shownSheetStays\(/,
  /if \((?:stays|refused)\) return \{ ok: false, error: \w+ \}/,
  /await showSheet\(tx, eventId, stageId, false\b/,
];
/** The steps of `HIDES_IN_ORDER` that are missing from the hider's body or stand before the one above them. */
export function outOfOrder(body: string): number[] {
  const at = HIDES_IN_ORDER.map((step) => body.search(step));
  return at.flatMap((where, i) => (where === -1 || (i > 0 && where < at[i - 1]) ? [i] : []));
}
const hider = (src: string): string => src.split("async function hideSheet(")[1]?.split(/\n\}\r?\n/)[0] ?? "";

describe("every tee-sheet writer asks the one rule", () => {
  const files = readdirSync(ACTIONS).filter((f) => f.endsWith(".ts"));

  it("no exported action writes a sheet without asking teeSheetVerdictFor first", () => {
    const found = files.flatMap((f) => sheetWritersThatSkipTheRule(readSource("src", "app", "actions", f)).map((n) => `${f}: ${n}`));
    expect(found).toEqual([]);
  });

  it("the five known writers are all seen (so the sweep is not passing on nothing)", () => {
    const seen = exported(readSource("src", "app", "actions", "tee-sheet.ts"))
      .filter((f) => WRITES_SHEET.test(f.body))
      .map((f) => f.name)
      .sort();
    expect(seen).toEqual(["moveInTeeSheet", "placeInTeeGroup", "replaceInTeeSheet", "saveTeeSheet", "setTeeSheetPublished"]);
  });

  it("CONTROL: a writer that skips the rule is seen", () => {
    const skips = `export async function sneakySave(stageId: string) {\n  const session = await requireStaffSession();\n  await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: "{}" } });\n}\n`;
    expect(sheetWritersThatSkipTheRule(skips)).toEqual(["sneakySave"]);
    const shows = `export async function sneakyShow(stageId: string) {\n  const session = await requireStaffSession();\n  await showSheet(session.eventId, stageId, true);\n}\n`;
    expect(sheetWritersThatSkipTheRule(shows)).toEqual(["sneakyShow"]);
  });

  it("CONTROL: a writer that asks after writing, or asks the field rule instead, is seen", () => {
    const late = `export async function lateAsk(stageId: string) {\n  await prisma.stage.updateMany({ where: { id: stageId }, data: { teeSheetPublished: true } });\n  await teeSheetVerdictFor(e, stageId, { kind: "publish" });\n}\n`;
    const other = `export async function oldRule(stageId: string) {\n  await fieldRefusal(e, "place-in-group");\n  await teeSheetVerdictFor(e, stageId, { kind: "move" });\n  await prisma.stage.updateMany({ where: { id: stageId }, data: { teeSheet: "{}" } });\n}\n`;
    expect(sheetWritersThatSkipTheRule(late)).toEqual(["lateAsk"]);
    expect(sheetWritersThatSkipTheRule(other)).toEqual(["oldRule"]);
  });

  it("CONTROL: a writer that asks first is passed", () => {
    const ok = `export async function goodSave(stageId: string) {\n  const v = await teeSheetVerdictFor(e, stageId, { kind: "save", publish: false });\n  await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: "{}" } });\n}\n`;
    expect(sheetWritersThatSkipTheRule(ok)).toEqual([]);
  });
});

describe("a shown sheet is hidden one way, and the groups are asked under the lock", () => {
  it("no exported action hides a sheet its own way, and the two that hide one call hideSheet", () => {
    const files = readdirSync(ACTIONS).filter((f) => f.endsWith(".ts"));
    expect(files.flatMap((f) => hidesItsOwnWay(readSource("src", "app", "actions", f)).map((n) => `${f}: ${n}`))).toEqual([]);
    const hiding = exported(readSource("src", "app", "actions", "tee-sheet.ts")).filter((f) => /await hideSheet\(/.test(f.body));
    expect(hiding.map((f) => f.name).sort()).toEqual(["saveTeeSheet", "setTeeSheetPublished"]);
  });

  it("hideSheet locks the Event, reads the sheet and its groups on the transaction, answers, and only then writes", () => {
    expect(outOfOrder(hider(readSource("src", "app", "actions", "tee-sheet.ts"))), "a step is missing or out of its turn").toEqual([]);
  });

  it("CONTROL: a press that hides its own way is seen, and one that only shows is passed", () => {
    const flag = `export async function sneakyHide(id: string) {\n  await prisma.stage.updateMany({ where: { id }, data: { teeSheetPublished: false } });\n}\n`;
    const told = `export async function sneakyFlag(id: string, on: boolean) {\n  await showSheet(prisma, e, id, on);\n}\n`;
    const shows = `export async function goodShow(id: string) {\n  await showSheet(prisma, e, id, true, { teeSheet: json });\n  await hideSheet(e, id, null);\n}\n`;
    expect(hidesItsOwnWay(flag)).toEqual(["sneakyHide"]);
    expect(hidesItsOwnWay(told)).toEqual(["sneakyFlag"]);
    expect(hidesItsOwnWay(shows)).toEqual([]);
  });

  it("CONTROL: groups asked before the lock, off the transaction, or after the write are seen", () => {
    const [open, lock, read, ask] = ["prisma.$transaction(async (tx) => {", "await lockEventFirst(tx, eventId);", "const now = await tx.stage.findFirst({});", "const locks = await slotLocksFor(eventId, stageId, was, tx);"];
    const over = 'const completed = await refuseIfCompleted(eventId, "teeSheet", "change the tee sheet", tx);';
    const [says, back, write] = ["const stays = shownSheetStays(locks);", "if (stays) return { ok: false, error: stays };", "await showSheet(tx, eventId, stageId, false);"];
    const good = [open, lock, over, read, ask, says, back, write];
    expect(outOfOrder(good.join("\n"))).toEqual([]);
    expect(outOfOrder([open, over, read, ask, lock, says, back, write].join("\n"))).not.toEqual([]);
    expect(outOfOrder(good.join("\n").replace("was, tx)", "was)"))).toEqual([4]);
    expect(outOfOrder(good.join("\n").replace(over, "")), "completion not asked again").toEqual([2]);
    expect(outOfOrder([open, lock, over, read, ask, says, write, back].join("\n"))).toEqual([7]);
    expect(outOfOrder([open, over, read, ask, says, back, write].join("\n"))).toContain(1);
  });
});
