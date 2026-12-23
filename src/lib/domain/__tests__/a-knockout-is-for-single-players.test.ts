import { describe, it, expect } from "vitest";
import { roundShapeMismatch } from "../round-shape";
import { addFormatFor, formatChoicesFor, formatFitsRound } from "../round-choices";
import {
  RUNNING_CHOICES,
  defaultAnswers,
  draftAllowances,
  draftFromAnswers,
  parseSetupAnswers,
  reconcile,
  scoringChoices,
  sidesChoices,
  suggestedName,
  type SetupAnswers,
} from "../setup-questions";
import { GOLF_FORMATS } from "@/lib/formats";
import { STAGE_TYPES } from "@/lib/stage-types";
import { GUIDE_STEPS } from "@/lib/guide-steps";

/**
 * A KNOCKOUT IS FOR SINGLE PLAYERS UNTIL A REAL PAIRS DRAW EXISTS (product ruling, 22 Dec 2026).
 *
 * THE FAULT, PROVEN: a Four-Ball (pairs) knockout is drawn as single players, so two partners can be drawn against
 * each other — the QA test got two partners in one tie and two ties where there should be one. Match play between
 * sides is Rule 23 (Four-Ball) and Rule 22 (Foursomes): a SIDE is the unit drawn, and the app's draw does not know
 * sides. Until it does, the ruling is a refusal in ONE rule (`roundShapeMismatch`), so the picker, every server door,
 * the round card and Publish all say the same words.
 *
 * Written BEFORE the cure, from the ruling's words, never from the cure's code. Each row says what it is:
 *   RED TODAY   the fault, or the ruled words not yet in the app;
 *   CONTROL     green today and after the cure: what the rule must NOT touch.
 *
 * The side formats are listed BY HAND below (every format the Rules or a Committee play as a side of two or more),
 * not read from the catalogue's `sideSize`, which is the route the cure will take. A CONTROL holds the two lists equal,
 * so a pairs format added to the catalogue later is noticed here rather than quietly offered for a knockout.
 */

const PAIRS_KNOCKOUT =
  "Pairs knockouts are not ready yet: the draw could put two partners against each other. Use Match Play for a knockout of single players.";
const SET_UP_REFUSAL = "A knockout is for single players for now. Pairs knockouts are not ready yet.";
const KNOCKOUT_WHY = "Single players, match play: win and play on, lose and you are out. Pairs knockouts are not ready yet.";
const GUIDE_LINE =
  "A knockout is for single players. Pairs knockouts are not ready yet, so the app will not set one up; the draw could put partners against each other.";

/** Played as a side of two or more: Four-Ball (Rule 23), Foursomes (Rule 22) and the Committee's team forms. */
const SIDE_FORMATS = [
  "Four-Ball",
  "Best Ball",
  "Shamble",
  "Foursomes",
  "Alternate Shot",
  "Chapman / Pinehurst",
  "Greensomes",
  "Scramble",
  "Texas Scramble",
];
/** Played by one player against one: these are what a knockout of single players is. */
const SINGLES_MATCH_FORMATS = ["Match Play", "Nassau"];
const KNOCKOUT = "Bracket Stage";
const NOT_KNOCKOUTS = STAGE_TYPES.filter((t) => t !== KNOCKOUT);

describe("the one rule: a Bracket round in a format played by sides is refused, in the ruled words", () => {
  it.each(SIDE_FORMATS)("RED TODAY · a Bracket round in %s is refused with the ruled sentence", (format) => {
    expect(roundShapeMismatch(KNOCKOUT, format)?.message, `${format} on a Bracket: partners can be drawn against each other`).toBe(PAIRS_KNOCKOUT);
  });

  it("RED TODAY · a format stored in other letters (\"four-ball\") is the same format, and refused the same way", () => {
    // The catalogue's own lookup is case-insensitive: format names reach a reader from stored rows and imports.
    expect(roundShapeMismatch(KNOCKOUT, "four-ball")?.message).toBe(PAIRS_KNOCKOUT);
  });

  it("CONTROL · the hand list is every side format the catalogue holds, no more and no fewer", () => {
    const catalogue = GOLF_FORMATS.filter((f) => f.sideSize > 1).map((f) => f.name);
    expect([...catalogue].sort()).toEqual([...SIDE_FORMATS].sort());
  });

  it("CONTROL · a knockout of single players is untouched: Match Play and Nassau on a Bracket are fine", () => {
    for (const format of SINGLES_MATCH_FORMATS) expect(roundShapeMismatch(KNOCKOUT, format), format).toBeNull();
  });

  it("CONTROL · a card format on a Bracket keeps its own older refusal, not the pairs sentence", () => {
    const stroke = roundShapeMismatch(KNOCKOUT, "Stroke Play");
    expect(stroke?.message).toContain("Use a Stroke Play Round");
    expect(stroke?.message).not.toBe(PAIRS_KNOCKOUT);
  });

  it("CONTROL · every round that is not a knockout keeps every side format: round robin, cup session, single match, medal", () => {
    // A member-guest round robin is four-ball MATCHES, a cup session is four-balls and foursomes, a society day is
    // better-ball CARDS: all real golf, none of them a draw of single players that could split a pair.
    expect(NOT_KNOCKOUTS).toEqual(expect.arrayContaining(["Round Robin", "Team Session", "Single Match Stage", "Stroke Play Round"]));
    for (const type of NOT_KNOCKOUTS) {
      for (const format of SIDE_FORMATS) expect(roundShapeMismatch(type, format), `${type} + ${format}`).toBeNull();
    }
  });

  it("CONTROL · a format the app does not know is still no opinion, on a Bracket too", () => {
    expect(roundShapeMismatch(KNOCKOUT, "Zz Invented Format")).toBeNull();
  });
});

describe("the format picker and Add round follow the same rule", () => {
  it("RED TODAY · Rounds & formats offers no side format for a Bracket round", () => {
    const offered = formatChoicesFor(KNOCKOUT).map((c) => c.name);
    for (const format of SIDE_FORMATS) expect(offered, `${format} offered for a knockout`).not.toContain(format);
    for (const format of SIDE_FORMATS) expect(formatFitsRound(KNOCKOUT, format), format).toBe(false);
  });

  it("RED TODAY · choosing Bracket while a Four-Ball is held re-picks Match Play", () => {
    expect(addFormatFor(KNOCKOUT, "Four-Ball")).toBe("Match Play");
  });

  it("CONTROL · Match Play is still offered for a Bracket, and Four-Ball for a round robin", () => {
    expect(formatChoicesFor(KNOCKOUT).map((c) => c.name)).toContain("Match Play");
    expect(formatChoicesFor("Round Robin").map((c) => c.name)).toContain("Four-Ball");
    expect(formatChoicesFor("Team Session").map((c) => c.name)).toContain("Foursomes");
  });

  it("CONTROL · a round already stored as a Four-Ball knockout still SHOWS its own format, never silently changed", () => {
    // The ruling: an existing event is told on its card, not rewritten. The picker keeps the stored value visible.
    expect(formatChoicesFor(KNOCKOUT, "Four-Ball").map((c) => c.name)).toContain("Four-Ball");
  });
});

// Wednesday 4 November 2026 at the club.
const TODAY = "2026-11-04";
const base = (patch: Partial<SetupAnswers>): SetupAnswers =>
  reconcile({ ...defaultAnswers("us", TODAY), name: "zz-pairs-ko setup", ...patch }, "us");

describe("the set-up questions: a knockout is for single players", () => {
  it("RED TODAY · a knockout offers only \"On their own\", so \"How do players play?\" is not asked", () => {
    // The screen asks the question only when there is more than one choice; a single choice (not none) also resets a
    // stale "In pairs" picked before the organizer changed to a knockout.
    expect(sidesChoices("knockout").map((c) => c.value)).toEqual(["own"]);
    expect(sidesChoices("knockout").map((c) => c.label)).not.toContain("In pairs");
  });

  it("RED TODAY · the knockout choice says so, in the ruled words", () => {
    expect(RUNNING_CHOICES.find((c) => c.value === "knockout")?.why).toBe(KNOCKOUT_WHY);
  });

  it("RED TODAY · \"In pairs\" picked first, then A knockout: the answer falls back to On their own", () => {
    const pairsDay = base({ running: "day", sides: "pairs", scoring: "four-ball" });
    expect(pairsDay.sides).toBe("pairs");
    const knockout = reconcile({ ...pairsDay, running: "knockout" }, "us");
    expect(knockout.sides).toBe("own");
    expect(knockout.firstDay, "every other answer is kept").toBe(pairsDay.firstDay);
  });

  it("RED TODAY · a hand-sent pairs knockout is refused at the boundary, in the ruled words", () => {
    const sent = { ...base({ running: "knockout" }), sides: "pairs" };
    expect(parseSetupAnswers(sent, "us")).toEqual({ ok: false, error: SET_UP_REFUSAL });
  });

  it("CONTROL · a singles knockout is taken as it always was", () => {
    const r = parseSetupAnswers({ ...base({ running: "knockout" }), sides: "own" }, "us");
    expect(r.ok).toBe(true);
    if (r.ok) expect([r.answers.running, r.answers.sides]).toEqual(["knockout", "own"]);
  });

  it("RED TODAY · even answers that skipped the boundary draft a knockout as singles Match Play, 100%, never Four-Ball", () => {
    // Singles match play is played off 100% of the difference (Rules of Handicapping, Appendix C): written as the
    // figure, never read back from the app's table.
    const d = draftFromAnswers({ ...base({ running: "knockout" }), sides: "pairs" });
    expect(d.rounds).toEqual([expect.objectContaining({ type: KNOCKOUT, format: "Match Play" })]);
    expect(draftAllowances(d)[0].percent).toBe(100);
  });

  it("RED TODAY · the suggested name is a Match Play Knockout, whatever was sent for the sides", () => {
    expect(suggestedName({ ...base({ running: "knockout" }), sides: "pairs" }, "us")).toBe("Match Play Knockout");
    expect(suggestedName({ ...base({ running: "knockout" }), sides: "own" }, "us")).toBe("Match Play Knockout");
  });

  it("CONTROL · pairs are still offered and drafted for a one-day event and a league", () => {
    for (const running of ["day", "league"] as const) {
      expect(sidesChoices(running).map((c) => c.value), running).toContain("pairs");
      expect(scoringChoices(running, "pairs", "us").map((c) => c.value), running).toContain("four-ball");
      const r = parseSetupAnswers(base({ running, sides: "pairs", scoring: "four-ball" }), "us");
      expect(r.ok, running).toBe(true);
      if (r.ok) expect(draftFromAnswers(r.answers).rounds[0], running).toMatchObject({ type: "Stroke Play Round", format: "Four-Ball" });
    }
  });

  it("CONTROL · a team cup's four-ball and foursomes sessions are untouched", () => {
    const d = draftFromAnswers(base({ running: "cup", count: 2 }));
    expect(d.rounds.map((r) => [r.type, r.format])).toEqual([
      ["Team Session", "Four-Ball"],
      ["Team Session", "Foursomes"],
      ["Team Session", "Match Play"],
    ]);
  });
});

describe("the organizer's guide says it", () => {
  it("RED TODAY · the guide carries the ruled line beside the knockout", () => {
    expect(JSON.stringify(GUIDE_STEPS)).toContain(GUIDE_LINE);
  });
});
