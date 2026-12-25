import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import * as cardWrite from "@/lib/domain/card-write";
import { stripComments, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * n13 / n14, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 23 Dec 2026): THE ONE RULE AND ITS WORDS, BY HAND.
 * Final design `design-redraw-race-final-2026-12-22.md`, amended 23 Dec: section 1 (the pure rule), 1A (the ONE list of
 * words), section 10 rows 35, 56 and 57. RED on main: `src/lib/domain/drawn-as-seen.ts` does not exist and
 * `card-write.ts` has no `holesListed` or `matchWord`. Each row says so in its first failing check, never by a crash.
 *
 * Worked from the design's rules, not from any code (there is none yet):
 *   - a pair sent, SLOTTED (a match): the same ids in the same slots, so a redraw that only swaps the slots refuses;
 *   - a pair sent, NOT slotted (a knockout tie): the same two ids in any order;
 *   - no pair: taken only while the match has never been drawn again;
 *   - a pair the door cannot read is "bad", never none.
 *
 *   npx vitest run src/lib/__tests__/drawn-as-seen-and-its-words.test.ts
 */

type Sides = readonly [string, string];
type Row = { teamAId: string; teamBId: string; playerAId: string; playerBId: string };
type RuleModule = {
  sidesOf: (row: Row) => Sides;
  cleanSeen: (raw: unknown) => Sides | null | "bad";
  drawnAsSeen: (input: { now: Sides; seen: Sides | null; slotted: boolean; drawnAgain: boolean }) => boolean;
  asDrawn: (seen: Sides | null, row: { teamAId: string; teamBId: string }) => Record<string, string>;
  STAMPED: unknown;
  readDrawnFrom: (json: string) => { a: string; b: string; at: string }[];
  copyIsForThisDraw: (input: { copySeen: Sides | null; page: Sides; drawnAgain: boolean }) => boolean;
};
const HOME = join(process.cwd(), "src", "lib", "domain", "drawn-as-seen.ts");
/** The ONE rule (design section 1). Not on main: the row says which file is missing. */
async function theRule(): Promise<RuleModule> {
  expect(existsSync(HOME), "src/lib/domain/drawn-as-seen.ts does not exist (design section 1: the ONE rule, pure)").toBe(true);
  const id = "@/lib/domain/drawn-as-seen";
  const mod = (await import(/* @vite-ignore */ id)) as Record<string, unknown>;
  for (const name of ["sidesOf", "cleanSeen", "drawnAsSeen", "asDrawn", "readDrawnFrom", "copyIsForThisDraw"]) {
    expect(typeof mod[name], `drawn-as-seen.ts has no ${name} (design section 1)`).toBe("function");
  }
  return mod as unknown as RuleModule;
}
/**
 * THE ONE ADAPTER for the two word helpers whose arguments the design does not write out (1A, 1-f and 1-g). Assumed:
 * `holesListed(holes: number[])` and `matchWord(round: "final" | "third" | "other")`. A builder whose helper takes
 * another shape changes these two lines and nothing else.
 */
const words = cardWrite as unknown as Record<string, unknown>;
function holesListed(holes: number[]): string {
  expect(typeof words.holesListed, "card-write.ts has no holesListed (1A, 1-f: one function, phone and club)").toBe("function");
  return (words.holesListed as (h: number[]) => string)(holes);
}
function matchWord(round: "final" | "third" | "other"): string {
  expect(typeof words.matchWord, "card-write.ts has no matchWord (1A, 1-g)").toBe("function");
  return (words.matchWord as (r: string) => string)(round);
}

const ANN = "zz-ann-id";
const BEA = "zz-bea-id";
const CAT = "zz-cat-id";

describe("row 35: drawnAsSeen, asDrawn, copyIsForThisDraw, cleanSeen, readDrawnFrom, sidesOf, by hand (RED on main: no drawn-as-seen.ts)", () => {
  /** Each row worked from design section 1's rules; the last column is the answer the Rules of the design give. */
  const DRAWN_AS_SEEN: { why: string; now: Sides; seen: Sides | null; slotted: boolean; drawnAgain: boolean; taken: boolean }[] = [
    { why: "the pair as it is, slotted", now: [ANN, BEA], seen: [ANN, BEA], slotted: true, drawnAgain: false, taken: true },
    { why: "the pair as it is, after a redraw back to it (A, B, A)", now: [ANN, BEA], seen: [ANN, BEA], slotted: true, drawnAgain: true, taken: true },
    { why: "the slots swapped only, slotted (a match): refused", now: [BEA, ANN], seen: [ANN, BEA], slotted: true, drawnAgain: true, taken: false },
    { why: "the slots swapped, NOT slotted (a knockout tie): the same tie", now: [BEA, ANN], seen: [ANN, BEA], slotted: false, drawnAgain: true, taken: true },
    { why: "another pair (Ann v Bea sent, Cat v Ann now), slotted", now: [CAT, ANN], seen: [ANN, BEA], slotted: true, drawnAgain: true, taken: false },
    { why: "another pair, NOT slotted", now: [CAT, ANN], seen: [ANN, BEA], slotted: false, drawnAgain: true, taken: false },
    { why: "no pair, never drawn again (a hole kept on a phone before the deploy)", now: [ANN, BEA], seen: null, slotted: true, drawnAgain: false, taken: true },
    { why: "no pair, drawn again: ALWAYS refused (1-k)", now: [CAT, ANN], seen: null, slotted: true, drawnAgain: true, taken: false },
    { why: "no pair, drawn back to the same pair: still refused (the phone cannot say which draw it saw)", now: [ANN, BEA], seen: null, slotted: true, drawnAgain: true, taken: false },
  ];
  it.each(DRAWN_AS_SEEN)("drawnAsSeen: $why", async ({ now, seen, slotted, drawnAgain, taken }) => {
    const { drawnAsSeen } = await theRule();
    expect(drawnAsSeen({ now, seen, slotted, drawnAgain })).toBe(taken);
  });

  it("stillThisDraw is drawnAsSeen, slotted, of the match's own row (asked before a press is judged in its order)", async () => {
    const mod = await theRule();
    const { stillThisDraw } = mod as RuleModule & { stillThisDraw: (row: Row & { drawnFrom: string }, seen: Sides | null) => boolean };
    for (const r of DRAWN_AS_SEEN.filter((x) => x.slotted)) {
      const row = { teamAId: "", teamBId: "", playerAId: r.now[0], playerBId: r.now[1], drawnFrom: r.drawnAgain ? '[{"a":"","b":"","at":""}]' : "" };
      expect(stillThisDraw(row, r.seen), r.why).toBe(r.taken);
    }
    const sides = { teamAId: "zz-oaks", teamBId: "zz-pines", playerAId: "", playerBId: "", drawnFrom: "" };
    expect([stillThisDraw(sides, ["zz-oaks", "zz-pines"]), stillThisDraw(sides, ["zz-pines", "zz-oaks"])], "a match of sides, by its team ids").toEqual([true, false]);
  });

  it("copyIsForThisDraw is drawnAsSeen, slotted (a copy on a phone is a match's)", async () => {
    const { copyIsForThisDraw, drawnAsSeen } = await theRule();
    for (const r of DRAWN_AS_SEEN.filter((x) => x.slotted)) {
      expect(copyIsForThisDraw({ copySeen: r.seen, page: r.now, drawnAgain: r.drawnAgain }), r.why).toBe(drawnAsSeen({ now: r.now, seen: r.seen, slotted: true, drawnAgain: r.drawnAgain }));
    }
    expect(copyIsForThisDraw({ copySeen: [ANN, BEA], page: [BEA, ANN], drawnAgain: true }), "a copy for Ann v Bea is not for Bea v Ann").toBe(false);
  });

  it("asDrawn: the sides go in the WHERE as sent; a match of sides by its team ids; no pair holds drawnFrom empty", async () => {
    const { asDrawn } = await theRule();
    expect(asDrawn([ANN, BEA], { teamAId: "", teamBId: "" })).toEqual({ playerAId: ANN, playerBId: BEA });
    expect(asDrawn(["zz-oaks", "zz-pines"], { teamAId: "zz-oaks", teamBId: "zz-pines" })).toEqual({ teamAId: "zz-oaks", teamBId: "zz-pines" });
    expect(asDrawn(null, { teamAId: "", teamBId: "" }), "a save with no pair must hold drawnFrom '' in its WHERE, so a redraw landing first leaves it 0 rows").toEqual({ drawnFrom: "" });
  });

  const CLEAN: { raw: unknown; is: Sides | null | "bad"; why: string }[] = [
    { raw: undefined, is: null, why: "nothing sent" },
    { raw: null, is: null, why: "null sent" },
    { raw: [ANN, BEA], is: [ANN, BEA], why: "two distinct ids" },
    { raw: [ANN], is: "bad", why: "one id" },
    { raw: [ANN, ANN], is: "bad", why: "the same id twice" },
    { raw: [ANN, BEA, CAT], is: "bad", why: "three ids" },
    { raw: 7, is: "bad", why: "a number" },
    { raw: [7, 8], is: "bad", why: "two numbers" },
    { raw: ["", BEA], is: "bad", why: "an empty id" },
    { raw: ["z".repeat(65), BEA], is: "bad", why: "65 characters" },
    { raw: ["z".repeat(64), BEA], is: ["z".repeat(64), BEA], why: "64 characters is still an id" },
    { raw: { 0: ANN, 1: BEA }, is: "bad", why: "an object shaped like a pair" },
  ];
  it.each(CLEAN)("cleanSeen: $why", async ({ raw, is }) => {
    const { cleanSeen } = await theRule();
    expect(cleanSeen(raw)).toEqual(is);
  });

  it("readDrawnFrom: '' and bad JSON are no history; the backfilled entry and the trigger's entry are read as written", async () => {
    const { readDrawnFrom } = await theRule();
    expect(readDrawnFrom("")).toEqual([]);
    expect(readDrawnFrom("{not json")).toEqual([]);
    expect(readDrawnFrom('{"a":"x"}'), "an object that is not a list").toEqual([]);
    expect(readDrawnFrom('[{"a":"","b":"","at":""}]'), "A075's backfill: sides unknown").toEqual([{ a: "", b: "", at: "" }]);
    expect(readDrawnFrom(`[{"a":"${ANN}","b":"${BEA}","at":"2026-12-23T10:00:00.000Z"}]`), "trigger 3(a)'s entry").toEqual([{ a: ANN, b: BEA, at: "2026-12-23T10:00:00.000Z" }]);
  });

  it("sidesOf: team ids on a match of sides, else player ids, in slot order", async () => {
    const { sidesOf } = await theRule();
    expect(sidesOf({ teamAId: "", teamBId: "", playerAId: ANN, playerBId: BEA })).toEqual([ANN, BEA]);
    expect(sidesOf({ teamAId: "zz-oaks", teamBId: "zz-pines", playerAId: "", playerBId: "" })).toEqual(["zz-oaks", "zz-pines"]);
  });

  it("STAMPED bumps writeNo by one (the data of every write that carries asDrawn)", async () => {
    const mod = await theRule();
    expect(mod.STAMPED).toEqual({ writeNo: { increment: 1 } });
  });
});

/** Where a copy says it was made (Principal Engineer, 23 Dec, the ruling on PR 2's questions, section 1), beside `cleanSeen`. */
type WhereMade = {
  madeInOf: (at: { eventId: string; stageId?: string }) => string;
  cleanMadeIn: (raw: unknown) => string | null;
  madeHere: (madeIn: string | null, here: { eventId: string; stageId?: string }) => boolean;
};
/** Asked apart from the ONE rule above: they arrive in PR 2's second commit, and row 35 must not wait for them. */
async function whereMade(): Promise<WhereMade> {
  const mod = (await theRule()) as unknown as Record<string, unknown>;
  for (const name of ["madeInOf", "cleanMadeIn", "madeHere"]) expect(typeof mod[name], `drawn-as-seen.ts has no ${name} (the copy says where it was made)`).toBe("function");
  return mod as unknown as WhereMade;
}

describe("P4: the copy says where it was made, by hand (RED on main: madeInOf, cleanMadeIn and madeHere do not exist)", () => {
  /** 129 is an id of 64, a bar, and an id of 64: the longest a page can say. Anything else is read as absent. */
  const LONGEST = `${"e".repeat(64)}|${"s".repeat(64)}`;
  const CLEAN_MADE_IN: { why: string; raw: unknown; is: string | null }[] = [
    { why: "a number", raw: 7, is: null },
    { why: "an array", raw: ["zz-event-1"], is: null },
    { why: "an object", raw: { eventId: "zz-event-1" }, is: null },
    { why: "an empty string", raw: "", is: null },
    { why: "130 characters", raw: `${LONGEST}s`, is: null },
    { why: "129 characters is still an answer", raw: LONGEST, is: LONGEST },
    { why: "one character", raw: "e", is: "e" },
    { why: "nothing sent (an old page)", raw: undefined, is: null },
    { why: "null sent", raw: null, is: null },
  ];
  it.each(CLEAN_MADE_IN)("cleanMadeIn: $why", async ({ raw, is }) => {
    const { cleanMadeIn } = await whereMade();
    expect(LONGEST, "CONTROL: 64 + 1 + 64").toHaveLength(129);
    expect(cleanMadeIn(raw)).toBe(is);
  });

  it("madeInOf: the event's id on /me/match; the event's id, a bar and the round's id at the round code", async () => {
    const { madeInOf } = await whereMade();
    expect(madeInOf({ eventId: "zz-event-1" })).toBe("zz-event-1");
    expect(madeInOf({ eventId: "zz-event-1", stageId: "zz-round-1" })).toBe("zz-event-1|zz-round-1");
  });

  const MADE_HERE: { why: string; madeIn: string | null; here: { eventId: string; stageId?: string }; is: boolean }[] = [
    { why: "made on /me/match in this event", madeIn: "zz-event-1", here: { eventId: "zz-event-1" }, is: true },
    { why: "made at this round's code", madeIn: "zz-event-1|zz-round-1", here: { eventId: "zz-event-1", stageId: "zz-round-1" }, is: true },
    { why: "made in another event", madeIn: "zz-event-2", here: { eventId: "zz-event-1" }, is: false },
    { why: "made at another round's code", madeIn: "zz-event-1|zz-round-2", here: { eventId: "zz-event-1", stageId: "zz-round-1" }, is: false },
    { why: "made at another event's code", madeIn: "zz-event-2|zz-round-1", here: { eventId: "zz-event-1", stageId: "zz-round-1" }, is: false },
    { why: "compared whole: made at the code, read on /me/match", madeIn: "zz-event-1|zz-round-1", here: { eventId: "zz-event-1" }, is: false },
    { why: "compared whole: made on /me/match, read at the code", madeIn: "zz-event-1", here: { eventId: "zz-event-1", stageId: "zz-round-1" }, is: false },
    { why: "a copy that does not say is never here", madeIn: null, here: { eventId: "zz-event-1" }, is: false },
  ];
  it.each(MADE_HERE)("madeHere: $why", async ({ madeIn, here, is }) => {
    const { madeHere } = await whereMade();
    expect(madeHere(madeIn, here)).toBe(is);
  });
});

describe("row 56: holesListed and matchWord by hand (1A, 1-f and 1-g; RED on main: neither exists)", () => {
  /** 1-f: a run of three or more is "1 to 3"; anything else is listed, the last joined by "and". */
  const LISTED: { holes: number[]; said: string }[] = [
    { holes: [1], said: "1" },
    { holes: [1, 2], said: "1 and 2" },
    { holes: [1, 2, 3], said: "1 to 3" },
    { holes: [1, 3, 5], said: "1, 3 and 5" },
    { holes: [1, 2, 3, 5], said: "1 to 3 and 5" },
    { holes: [1, 2, 4, 5], said: "1, 2, 4 and 5" },
    { holes: [16, 17, 18], said: "16 to 18" },
  ];
  it.each(LISTED)("holesListed($holes) says '$said' (with or without its leading Hole/Holes)", ({ holes, said }) => {
    expect(holesListed(holes)).toMatch(new RegExp(`^(Holes? )?${said}$`, "i"));
  });
  it("holesListed: the same answer whatever order the holes come in", () => {
    expect(holesListed([5, 1, 3, 2])).toBe(holesListed([1, 2, 3, 5]));
  });
  it("matchWord: 'final' for the round's one match, 'play-off for third' for round 0, 'match' for anything else", () => {
    expect(matchWord("final")).toBe("final");
    expect(matchWord("third")).toBe("play-off for third");
    expect(matchWord("other")).toBe("match");
  });
});

/**
 * ROW 43's PICK-UP (ruled 23 Dec, the ruling on PR 2's questions, section 5). No door can be asked: a singles card refuses a
 * pick-up, and a match of sides is never drawn again in place. So the club's line is asked of the words alone.
 *
 * THE ONE ADAPTER: the design writes `sentForAnOldPairWords({ who, sent, was, now })` and the shape of `sent`, not the
 * shape of `was` and `now`, nor how the match word goes in. Assumed: the two names of each pair, and `match: "final"`. A
 * builder whose words take another shape changes this function and nothing else.
 */
type SentStrokes = { kind: "strokes"; changed: { hole: number; strokes: number | "P" | null }[]; whose: string };
function clubsLine(sent: SentStrokes): string {
  expect(typeof words.sentForAnOldPairWords, "card-write.ts has no sentForAnOldPairWords (1A: the club's line)").toBe("function");
  return (words.sentForAnOldPairWords as (input: Record<string, unknown>) => string)({
    who: "zz-Ann", sent, was: { a: "zz-Ann", b: "zz-Bea" }, now: { a: "zz-Cat", b: "zz-Ann" }, match: "final",
  });
}
describe("row 43: the club's line for a stroke card, by hand (1-d; RED on main: sentForAnOldPairWords does not exist)", () => {
  const CARDS: { why: string; changed: SentStrokes["changed"]; line: string }[] = [
    {
      why: "a pick-up is said, never left out and never a score", changed: [{ hole: 1, strokes: 5 }, { hole: 2, strokes: 4 }, { hole: 3, strokes: "P" }],
      line: "zz-Ann's phone sent zz-Ann's scores, hole 1: 5, hole 2: 4, hole 3: picked up, for zz-Ann v zz-Bea, after the final was drawn again as zz-Cat v zz-Ann. They were not saved.",
    },
    {
      why: "the same card with a score there (CONTROL: the line is not one fixed sentence)", changed: [{ hole: 1, strokes: 5 }, { hole: 2, strokes: 4 }, { hole: 3, strokes: 6 }],
      line: "zz-Ann's phone sent zz-Ann's scores, hole 1: 5, hole 2: 4, hole 3: 6, for zz-Ann v zz-Bea, after the final was drawn again as zz-Cat v zz-Ann. They were not saved.",
    },
  ];
  it.each(CARDS)("$why", ({ changed, line }) => {
    expect(clubsLine({ kind: "strokes", changed, whose: "zz-Ann" }).replace(/’/g, "'")).toBe(line);
  });
});

/**
 * Row 57: no sentence of 1A is assembled outside its two homes. The fragments are ones only 1A's sentences hold (each
 * absent from main's tree today, by `git grep`, 23 Dec). "side A" is NOT swept over the whole tree as the design's row
 * words it: it is on screen today in ten files for team sides (`MatchKeeper.tsx`, `guide-steps.ts`, `cup.ts`, ...), so
 * it is swept over the redraw's own homes only, where it would be the 7-e fault.
 */
/** `kept-copies.ts` is where the words of a card still on the phone live (`notSentYetWords`): moved out of `card-write.ts`, whole, for the weight of My card. */
const WORD_HOMES = ["lib/domain/card-write.ts", "lib/domain/kept-copies.ts", "lib/services/knockout-result.ts"];
const REDRAW_HOMES = [...WORD_HOMES, "lib/services/drawn-again.ts", "lib/services/single-match.ts", "lib/domain/drawn-as-seen.ts"];
const ONLY_1A = [
  /first-named player on its card/i,
  /did not say which pair/i,
  /which match that phone was scoring/i,
  /Report not taken:/i,
  /This page is out of date/i,
  /Typing kept on this computer/i,
  /This phone holds (holes|scores) entered/i,
  /no longer on the club['’]s list/i,
  /drawn again since this page was opened/i,
];
const SRC = join(process.cwd(), "src");
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__" || entry === "node_modules") continue;
      out.push(...sourceFiles(full));
    } else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}
/** The files (relative to src) outside the homes whose CODE (comments out) holds a fragment only 1A's sentences hold. */
export function assembledElsewhere(files: { file: string; src: string }[]): string[] {
  return files.filter(({ file, src }) => !WORD_HOMES.includes(file) && ONLY_1A.some((f) => f.test(stripComments(src)))).map(({ file }) => file);
}
/** The redraw's homes whose code says "side A" or "the pair drawn before" (7-e). */
export function claimsASide(files: { file: string; src: string }[]): string[] {
  return files.filter(({ file, src }) => REDRAW_HOMES.includes(file) && /side [AB]\b|pair drawn before/i.test(stripComments(src))).map(({ file }) => file);
}

describe("row 57: the words have ONE home (green on main for the absence; RED on main for the presence)", () => {
  it("CONTROL: the sweep sees a sentence built in a screen, and not one in a comment", () => {
    const planted = [
      { file: "components/MatchKeeper.tsx", src: "const s = `The phone did not say which pair it was for.`;" },
      { file: "components/PlayClient.tsx", src: "// The phone did not say which pair it was for." },
      { file: "lib/domain/card-write.ts", src: "const s = `The phone did not say which pair it was for.`;" },
    ];
    expect(assembledElsewhere(planted)).toEqual(["components/MatchKeeper.tsx"]);
    expect(claimsASide([{ file: "lib/services/drawn-again.ts", src: "const s = 'won by side A';" }])).toEqual(["lib/services/drawn-again.ts"]);
  });

  it("no file but card-write.ts and knockout-result.ts assembles a 1A sentence", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = sourceFiles(SRC).map((f) => ({ file: relative(SRC, f).split(sep).join("/"), src: readFileSync(f, "utf8") }));
    expect(assembledElsewhere(files)).toEqual([]);
    expect(claimsASide(files), "a redraw sentence names a side the phone never sent (7-e)").toEqual([]);
  });

  it("the two homes DO hold the ruled words (RED on main: not written yet)", () => {
    const home = (rel: string) => stripComments(readFileSync(join(SRC, ...rel.split("/")), "utf8"));
    const words = home("lib/domain/card-write.ts");
    for (const f of [/first-named player on its card/i, /did not say which pair/i, /This page is out of date/i, /Typing kept on this computer/i, /no longer on the club['’]s list/i]) {
      expect(words, `card-write.ts does not hold ${f}`).toMatch(f);
    }
    expect(home("lib/services/knockout-result.ts"), "knockout-result.ts does not hold 5.2-b's 'Report not taken:'").toMatch(/Report not taken:/);
  });
});
