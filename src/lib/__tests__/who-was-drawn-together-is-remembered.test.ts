import { describe, expect, it, vi } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource, stripComments, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import type { TeeSheet } from "../domain/tee-sheet";
import { KEPT_FROM_READS } from "@/lib/db";

/** The setting is read, and no client is made. */
vi.mock("@prisma/client", () => ({ PrismaClient: class {} }));

/**
 * THE CLUB REMEMBERS WHO WAS DRAWN TOGETHER (23 Dec 2026): the hard cases for the two pure pieces of the cure of a partner's unsent
 * stroke scores, written before the build.
 *
 * A round's tee sheet is written over by every change, so once a player is moved nothing at the club says who kept score for him that
 * morning. The round keeps it from now on: the groups a change to a SHOWN sheet leaves behind.
 *
 *   groupsLeftBehind    each group of two or more on a shown sheet that loses a member; on a hide, every such group
 *   onceDrawnTogether   true where the sheet as it stands, or a group left behind, holds both
 *
 * WHAT IS ASKED is what one says of the other's answer: a round is taken through its changes, and then two players are asked about. How
 * an entry is written down is the builder's, but for the two things the design names, `at` and `players`.
 *
 * THE ADAPTER (`columnAfter`, `made`). The design gives the maker as `groupsLeftBehind(previous, next, { wasPublished, hides, at })` and has
 * it leave out a group that is already the newest entry, which it can only know from the entries there are. They are handed to it as
 * `was`. If the builder hands them over another way, it is changed there and nowhere else.
 *
 * All red until the build, each with "not built yet" as its reason, but the two called CONTROL and the sweep, which hold today.
 */
type Entry = { at: string; players: string[] };
type Round = { teeSheet: string; teeSheetPublished: boolean; teeGroupsWas: string };
type Maker = (previous: TeeSheet | null, next: TeeSheet | null, how: { wasPublished: boolean; hides: boolean; at: string; was: string }) => unknown;
type Reader = (stage: Round, a: string, b: string) => boolean;

async function made(): Promise<{ maker: Maker; reader: Reader }> {
  const { groupsLeftBehind } = (await import("../domain/tee-sheet-change")) as unknown as { groupsLeftBehind?: Maker };
  const { onceDrawnTogether } = (await import("../domain/who-was-drawn-together")) as unknown as { onceDrawnTogether?: Reader };
  if (!groupsLeftBehind || !onceDrawnTogether) throw new Error("not built yet: groupsLeftBehind in domain/tee-sheet-change.ts, onceDrawnTogether in domain/who-was-drawn-together.ts");
  return { maker: groupsLeftBehind, reader: onceDrawnTogether };
}

/** The column after a change: the maker's answer is spread into the update, so an answer that does not name it leaves it as it was. */
function columnAfter(answer: unknown, was: string): string {
  if (typeof answer === "string") return answer;
  const named = answer && typeof answer === "object" ? (answer as { teeGroupsWas?: unknown }).teeGroupsWas : undefined;
  return typeof named === "string" ? named : was;
}

const sheet = (...groups: string[][]): TeeSheet =>
  ({ savedAt: "", startType: "tee", groups: groups.map((playerIds, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `${9 + i}:00 AM`, playerIds })) }) as TeeSheet;

const AT = (n: number) => new Date(Date.UTC(2026, 11, 23, 9, 0, n)).toISOString();

/** One round and the changes its desk makes to it, each a second after the last. */
async function roundOf(first: TeeSheet, shown = true) {
  const { maker, reader } = await made();
  const round: Round = { teeSheet: JSON.stringify(first), teeSheetPublished: shown, teeGroupsWas: "" };
  let sheetNow = first;
  let tick = 0;
  const change = (next: TeeSheet, showsAfter: boolean) => {
    tick += 1;
    const how = { wasPublished: round.teeSheetPublished, hides: round.teeSheetPublished && !showsAfter, at: AT(tick), was: round.teeGroupsWas };
    round.teeGroupsWas = columnAfter(maker(sheetNow, next, how), round.teeGroupsWas);
    round.teeSheet = JSON.stringify(next);
    round.teeSheetPublished = showsAfter;
    sheetNow = next;
  };
  return {
    round,
    /** A move, a replacement or a re-draw: the sheet stays as it was, shown or not. */
    changes: (next: TeeSheet) => change(next, round.teeSheetPublished),
    /** Unpublish; or a draft saved over the shown sheet, when it is given one. */
    hides: (next: TeeSheet = sheetNow) => change(next, false),
    shows: () => change(sheetNow, true),
    together: (a: string, b: string) => reader(round, a, b),
    /** What is written down: each entry's players in alphabetical order. */
    left: () => (JSON.parse(round.teeGroupsWas || "[]") as Entry[]).map((e) => [...e.players].sort()),
    entries: () => JSON.parse(round.teeGroupsWas || "[]") as Entry[],
  };
}

const FOUR = ["ann", "bea", "cat", "dan"];
const START = sheet(FOUR, ["eve", "fay"], ["gus"]);

describe("what a change to a shown sheet leaves behind", () => {
  it("one player moved: the group she left is written down, with the instant it is told, and nothing else is", async () => {
    const r = await roundOf(START);
    r.changes(sheet(["ann", "cat", "dan"], ["eve", "fay", "bea"], ["gus"]));
    expect(r.left()).toEqual([FOUR]);
    expect(r.entries()[0].at).toBe(AT(1));
  });

  it("she is still known to have been drawn with each of the three she left, and with nobody else but her new group", async () => {
    const r = await roundOf(START);
    r.changes(sheet(["ann", "cat", "dan"], ["eve", "fay", "bea"], ["gus"]));
    for (const old of ["ann", "cat", "dan"]) {
      expect(r.together(old, "bea"), `${old} kept score with bea before the move and is taken for a stranger`).toBe(true);
      expect(r.together("bea", old), "asked the other way round, the answer is another").toBe(true);
    }
    expect(r.together("eve", "bea"), "her group as it stands").toBe(true);
    for (const [a, b] of [["gus", "bea"], ["eve", "ann"], ["fay", "dan"], ["gus", "ann"]]) expect(r.together(a, b), `${a} and ${b} were never in one group`).toBe(false);
  });

  it("the history is kept across two moves", async () => {
    const r = await roundOf(START);
    r.changes(sheet(["ann", "cat", "dan"], ["eve", "fay", "bea"], ["gus"]));
    r.changes(sheet(["ann", "cat", "dan"], ["eve", "fay"], ["gus", "bea"]));
    expect(r.left()).toEqual([FOUR, ["bea", "eve", "fay"]]);
    expect(r.together("ann", "bea"), "the second move wrote over the first").toBe(true);
    expect(r.together("eve", "bea")).toBe(true);
    expect(r.together("gus", "bea")).toBe(true);
    expect(r.together("eve", "ann"), "two players who each had bea, and never each other").toBe(false);
  });

  it("a player replaced, and a player left off a sheet drawn again, are still known to the group they were in", async () => {
    const replaced = await roundOf(START);
    replaced.changes(sheet(["ann", "ivy", "cat", "dan"], ["eve", "fay"], ["gus"]));
    expect(replaced.left()).toEqual([FOUR]);
    expect(replaced.together("ann", "bea")).toBe(true);
    const drawnAgain = await roundOf(START);
    drawnAgain.changes(sheet(["ann", "eve"], ["cat", "fay"], ["dan", "gus"]));
    expect(drawnAgain.left().map((g) => g.join()).sort()).toEqual([FOUR.join(), "eve,fay"]);
    expect(drawnAgain.together("ann", "bea")).toBe(true);
    expect(drawnAgain.together("fay", "eve")).toBe(true);
  });

  it("a player put into a group takes nobody away, so nothing is written down", async () => {
    const r = await roundOf(START);
    r.changes(sheet(FOUR, ["eve", "fay"], ["gus", "ivy"]));
    expect(r.left()).toEqual([]);
  });

  it("a whole group given another slot has still been drawn together, and with nobody new", async () => {
    const r = await roundOf(START);
    r.changes(sheet(["eve", "fay"], FOUR, ["gus"]));
    expect(r.together("ann", "bea")).toBe(true);
    expect(r.together("eve", "fay")).toBe(true);
    expect(r.together("eve", "ann")).toBe(false);
  });

  it("a sheet nobody has been shown leaves nothing behind, however often it is drawn", async () => {
    const r = await roundOf(START, false);
    r.changes(sheet(["ann", "eve"], ["bea", "fay"], ["cat", "dan", "gus"]));
    r.hides(sheet(["ann", "gus"], ["bea", "fay"], ["cat", "dan", "eve"]));
    expect(r.left()).toEqual([]);
    expect(r.together("ann", "bea")).toBe(false);
  });
});

describe("a sheet hidden", () => {
  it("writes down every group of two or more, and not a player on their own", async () => {
    const r = await roundOf(START);
    r.hides();
    expect(r.left().map((g) => g.join()).sort()).toEqual([FOUR.join(), "eve,fay"]);
    expect(r.together("ann", "bea")).toBe(true);
    expect(r.together("eve", "fay")).toBe(true);
  });

  it("by a draft saved over it: the groups that were shown are written down, never the draft's", async () => {
    const r = await roundOf(START);
    r.hides(sheet(["ann", "gus"], ["bea", "eve"], ["cat", "dan", "fay"]));
    expect(r.left().map((g) => g.join()).sort()).toEqual([FOUR.join(), "eve,fay"]);
    expect(r.together("ann", "bea")).toBe(true);
    // A group on a draft has kept no score together: `a-marker-keeps-the-group-card.audit.test.ts` holds the door to it.
    expect(r.together("ann", "gus"), "two players are said to be drawn together on a sheet nobody has been shown").toBe(false);
  });

  it("and the same group shown again: the one group is known, and not written down twice", async () => {
    const r = await roundOf(sheet(["ann", "bea"]));
    r.hides();
    r.shows();
    expect(r.left(), "showing the sheet wrote something down").toEqual([["ann", "bea"]]);
    r.hides();
    expect(r.left(), "a group already the newest entry was written again").toEqual([["ann", "bea"]]);
    r.shows();
    expect(r.together("ann", "bea")).toBe(true);
  });

  it("the players of that group in another order are the same group", async () => {
    const r = await roundOf(sheet(["ann", "bea"]));
    r.hides();
    r.shows();
    r.hides(sheet(["bea", "ann"]));
    r.shows();
    r.hides();
    expect(r.left()).toEqual([["ann", "bea"]]);
  });

  it("with several groups, each is still known however often it is hidden and shown, and is written down once", async () => {
    const r = await roundOf(START);
    for (let i = 0; i < 3; i += 1) {
      r.hides();
      r.shows();
    }
    expect(r.left().map((g) => g.join()).sort(), "the same groups take the room of others").toEqual([FOUR.join(), "eve,fay"]);
    r.changes(sheet(["ann", "cat", "dan"], ["eve", "bea"], ["gus", "fay"]));
    for (const [a, b] of [["ann", "bea"], ["eve", "fay"], ["eve", "bea"]]) expect(r.together(a, b), `${a} and ${b}`).toBe(true);
    expect(r.together("fay", "bea")).toBe(false);
  });
});

describe("how much is kept", () => {
  /** `n` changes, each of which breaks up a pair met only then: pair 0 is the oldest. */
  async function afterPairs(n: number) {
    const pair = (i: number) => sheet([`old${i}`, `new${i}`]);
    const r = await roundOf(pair(0));
    for (let i = 1; i <= n; i += 1) r.changes(pair(i));
    return r;
  }

  it("the newest 300: the 301st takes the place of the oldest, and of no other", async () => {
    const full = await afterPairs(300);
    expect(full.entries()).toHaveLength(300);
    expect(full.together("old0", "new0"), "an entry went before there were 300").toBe(true);
    const over = await afterPairs(301);
    expect(over.entries()).toHaveLength(300);
    expect(over.together("old0", "new0"), "the oldest is still kept").toBe(false);
    expect(over.together("old1", "new1"), "the second oldest went too").toBe(true);
    expect(over.together("old300", "new300"), "the newest is the one that was dropped").toBe(true);
  });

  it("a group drawn together again and left again counts from the last time, not the first", async () => {
    const pair = (i: number) => sheet([`old${i}`, `new${i}`]);
    // Pairs 0 to 298 are left; then pair 0 is drawn again, and left with two more changes after it.
    const r = await afterPairs(299);
    for (const i of [0, 300, 301]) r.changes(pair(i));
    expect(r.entries()).toHaveLength(300);
    expect(r.together("old1", "new1"), "CONTROL: the oldest is gone").toBe(false);
    expect(r.together("old0", "new0"), "a group left a moment ago was dropped as the oldest").toBe(true);
  });

  it("and no page is handed it: a read of a round leaves it out unless it is named", () => {
    expect(KEPT_FROM_READS.stage).toMatchObject({ teeGroupsWas: true });
  });
});

describe("asked of a round with nothing written down", () => {
  it("the sheet as it stands answers alone, and a column that cannot be read is no history, never an error", async () => {
    const { reader } = await made();
    for (const teeGroupsWas of ["", "[]", "not json", "{}", '[{"players":"ann"}]', "null"]) {
      const round = { teeSheet: JSON.stringify(START), teeSheetPublished: true, teeGroupsWas };
      expect(reader(round, "ann", "bea"), `the shown sheet, with ${teeGroupsWas || "nothing"} written down`).toBe(true);
      expect(reader(round, "ann", "eve"), `strangers, with ${teeGroupsWas || "nothing"} written down`).toBe(false);
    }
  });

  it("a round with no sheet at all has drawn nobody together", async () => {
    const { reader } = await made();
    for (const teeSheetPublished of [true, false]) expect(reader({ teeSheet: "", teeSheetPublished, teeGroupsWas: "" }, "ann", "bea")).toBe(false);
  });
});

/**
 * EVERY PLACE THAT WRITES A SAVED ROUND'S SHEET IS ONE THAT CAN WRITE THIS DOWN. A sheet changed anywhere else would lose a group in
 * silence. Two files may: the tee sheet's own actions, and Publish to players, which only shows one. A copied tournament and the demo
 * club make their rounds and change none. That each press in `actions/tee-sheet.ts` does write it down is held on real rows, press by
 * press, in `scores-for-a-player-no-longer-in-the-group.audit.test.ts`.
 */
const MAY_WRITE_A_SHEET = ["src/app/actions/tee-sheet.ts", "src/lib/services/publish-to-players.ts"];

/** The text from the bracket at `open` to its match. */
function bracketed(code: string, open: number): string {
  const [up, down] = code[open] === "{" ? ["{", "}"] : ["(", ")"];
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    if (code[i] === up) depth += 1;
    else if (code[i] === down && --depth === 0) return code.slice(open, i + 1);
  }
  return code.slice(open);
}

/** How many of a source's writes to a stored round name the sheet or its flag in what they write (not in how they find the round). */
export function sheetWrites(code: string): number {
  let found = 0;
  for (const call of code.matchAll(/\bstage\.(?:update|updateMany|upsert)\s*\(/g)) {
    const args = bracketed(code, call.index! + call[0].length - 1);
    for (const data of args.matchAll(/\b(?:data|update)\s*:\s*\{/g)) {
      if (/\bteeSheet(?:Published)?\b/.test(bracketed(args, data.index! + data[0].length - 1))) {
        found += 1;
        break;
      }
    }
  }
  return found;
}

const SRC = join(process.cwd(), "src");
function sources(dir: string = SRC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.(test|spec)\./.test(name) ? [relative(process.cwd(), path).split("\\").join("/")] : [];
  });
}

describe("a stored sheet is changed only where the groups it leaves can be written down", () => {
  it("no other file writes one", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const writers = sources().filter((file) => sheetWrites(stripComments(readSource(...file.split("/")))) > 0);
    expect(writers.sort(), "a round's sheet is written somewhere that keeps no record of the groups it breaks up").toEqual(MAY_WRITE_A_SHEET);
  });

  it("CONTROL: a write is seen on the client or a transaction, and a read, or a round found by its sheet, is not taken for one", () => {
    expect(sheetWrites(`await prisma.stage.update({ where: { id }, data: { teeSheet: "" } });`)).toBe(1);
    expect(sheetWrites(`await tx.stage.updateMany({ where: { id }, data: { ...more, teeSheetPublished: false } });`)).toBe(1);
    expect(sheetWrites(`await prisma.stage.updateMany({ where: { id, teeSheet: was }, data: { closedAt: null } });`)).toBe(0);
    expect(sheetWrites(`await prisma.stage.findFirst({ where: { id }, select: { teeSheet: true } });`)).toBe(0);
  });
});
