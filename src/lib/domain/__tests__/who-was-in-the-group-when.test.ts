import { describe, expect, it } from "vitest";
import { groupsLeftBehind, movedOutOfTheirGroup } from "../tee-sheet-change";
import { onceDrawnTogether, onceOnTheSheet } from "../who-was-drawn-together";
import type { TeeSheet } from "../tee-sheet";

/**
 * WHO WAS IN THE GROUP WHEN (24 Dec 2026): one morning at the desk, press by press, and after each press what the club can still say of
 * every two players. The hard cases of the memory are in `who-was-drawn-together-is-remembered.test.ts`; this is the whole table, every
 * pair of every step, worked by hand from what was SHOWN and never from the code: two players were drawn together if at any moment so far a
 * sheet the field could see had them in one group.
 *
 * The second column is the other question the same press is asked: whose scores it can strand on somebody's phone (`movedOutOfTheirGroup`),
 * which is who the sentence after a move names.
 */
type Step = {
  desk: string;
  /** The groups after the press, each "time players". */
  sheet: string[];
  /** Whether players see it after the press. */
  shown: boolean;
  /** Pairs drawn together for the first time by this press. */
  met: string[];
  /** Whose scores the press can strand. Asked of a sheet players see, and of no other. */
  strands: string[];
};

/** A slot's name goes with its time: nothing here renames one. */
const NAMES: Record<string, string> = { "8:00": "Group 1", "8:10": "Group 2", "8:20": "Group 3" };
const sheetOf = (groups: readonly string[]): TeeSheet => ({
  savedAt: "",
  byHand: [],
  startType: "tee",
  groups: groups.map((said) => {
    const [time, ...playerIds] = said.split(" ");
    return { name: NAMES[time], startHole: 1, time: `${time} AM`, playerIds };
  }),
});

const MORNING: Step[] = [
  { desk: "draws it, and shows nobody", sheet: ["8:00 ann gus", "8:10 bea eve", "8:20 cat"], shown: false, met: [], strands: [] },
  { desk: "draws it again and shows it", sheet: ["8:00 ann bea cat", "8:10 eve fay", "8:20 gus"], shown: true, met: ["ann bea", "ann cat", "bea cat", "eve fay"], strands: [] },
  { desk: "gives Ann's whole group the last slot", sheet: ["8:00 gus", "8:10 eve fay", "8:20 ann bea cat"], shown: true, met: [], strands: [] },
  { desk: "moves Bea to Eve and Fay", sheet: ["8:00 gus", "8:10 eve fay bea", "8:20 ann cat"], shown: true, met: ["bea eve", "bea fay"], strands: ["bea"] },
  { desk: "swaps Cat and Fay", sheet: ["8:00 gus", "8:10 eve cat bea", "8:20 ann fay"], shown: true, met: ["cat eve", "ann fay"], strands: ["fay", "cat"] },
  { desk: "puts Gus, who was on his own, with Ann and Fay", sheet: ["8:10 eve cat bea", "8:20 ann fay gus"], shown: true, met: ["ann gus", "fay gus"], strands: [] },
  { desk: "takes Eve off the sheet: she cannot play", sheet: ["8:10 cat bea", "8:20 ann fay gus"], shown: true, met: [], strands: ["eve"] },
  { desk: "hides it", sheet: ["8:10 cat bea", "8:20 ann fay gus"], shown: false, met: [], strands: [] },
  { desk: "draws it again while it is hidden", sheet: ["8:10 cat gus", "8:20 ann bea fay eve"], shown: false, met: [], strands: [] },
  { desk: "shows that", sheet: ["8:10 cat gus", "8:20 ann bea fay eve"], shown: true, met: ["cat gus", "ann eve"], strands: [] },
];

const EVERYBODY = ["ann", "bea", "cat", "eve", "fay", "gus"];
const PAIRS = EVERYBODY.flatMap((a, i) => EVERYBODY.slice(i + 1).map((b) => `${a} ${b}`));
const inOrder = (pairs: Iterable<string>): string[] => [...pairs].sort();

describe("one morning at the desk", () => {
  it("after every press, every two players: together if the field ever saw them in one group, and not otherwise", () => {
    let round = { teeSheet: "", teeSheetPublished: false, teeGroupsWas: "" };
    let before: TeeSheet | null = null;
    const met = new Set<string>();
    MORNING.forEach((step, n) => {
      const next = sheetOf(step.sheet);
      const left = groupsLeftBehind(before, next, { wasPublished: round.teeSheetPublished, hides: round.teeSheetPublished && !step.shown, at: `2026-12-24T07:0${n}:00.000Z`, was: round.teeGroupsWas });
      round = { teeSheet: JSON.stringify(next), teeSheetPublished: step.shown, teeGroupsWas: left.teeGroupsWas ?? round.teeGroupsWas };
      before = next;
      step.met.forEach((pair) => met.add(pair));
      const together = PAIRS.filter((pair) => {
        const [a, b] = pair.split(" ");
        const said = onceDrawnTogether(round, a, b);
        expect(onceDrawnTogether(round, b, a), `${pair}, asked the other way round, after the desk ${step.desk}`).toBe(said);
        return said;
      });
      expect(inOrder(together), `after the desk ${step.desk}`).toEqual(inOrder(met));
    });
    // CONTROL: the morning leaves two who never met, or the table would pass on a rule that says yes to everybody.
    expect(PAIRS.filter((pair) => !met.has(pair))).toEqual(["bea gus", "cat fay", "eve gus"]);
  });

  it("each press names the players whose scores it can strand, and nobody they left", () => {
    MORNING.forEach((step, n) => {
      const before = MORNING[n - 1];
      if (!before?.shown) return;
      expect(movedOutOfTheirGroup(sheetOf(before.sheet), sheetOf(step.sheet)).sort(), `when the desk ${step.desk}`).toEqual([...step.strands].sort());
    });
  });
});

describe("who has, or had, a place in the round", () => {
  it("everybody on the sheet as it stands and everybody a change left behind, and nobody else", () => {
    const round = { teeSheet: JSON.stringify(sheetOf(["8:00 ann bea", "8:10 cat"])), teeGroupsWas: JSON.stringify([{ at: "2026-12-24T07:00:00.000Z", players: ["dan", "ann"] }]) };
    expect([...EVERYBODY, "dan"].filter((id) => onceOnTheSheet(round, id))).toEqual(["ann", "bea", "cat", "dan"]);
  });

  it("a round with no sheet has nobody", () => {
    for (const teeGroupsWas of ["", "not json"]) expect(EVERYBODY.filter((id) => onceOnTheSheet({ teeSheet: "", teeGroupsWas }, id))).toEqual([]);
  });
});

describe("whose scores a press can strand, where the slots say little", () => {
  it("two who go together to another group are both named: the one who kept their scores stayed behind", () => {
    expect(movedOutOfTheirGroup(sheetOf(["8:00 ann bea cat dan", "8:10 eve"]), sheetOf(["8:00 ann dan", "8:10 eve bea cat"]))).toEqual(["bea", "cat"]);
  });

  it("another player put in, or the order in a group changed, strands nobody", () => {
    expect(movedOutOfTheirGroup(sheetOf(["8:00 ann bea", "8:10 eve"]), sheetOf(["8:00 bea eve ann"]))).toEqual([]);
  });

  it("no sheet before, or none after, is not a move", () => {
    expect(movedOutOfTheirGroup(null, sheetOf(["8:00 ann bea"]))).toEqual([]);
    expect(movedOutOfTheirGroup(sheetOf(["8:00 ann bea"]), null)).toEqual([]);
  });
});
