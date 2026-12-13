import { describe, it, expect } from "vitest";
import {
  cardRoundFeeding,
  drawnMatch,
  matchHasBegun,
  resolveSingleMatch,
  standingHeldBy,
  storedResult,
  type SeededPlayer,
  type SingleMatchResolution,
  type SingleMatchRule,
} from "@/lib/domain/single-match";
import { qualifyingRoundOf } from "@/lib/domain/qualifying-round";

/**
 * THE SEEDED FINAL, THREE WAYS IT WENT WRONG AFTER #1650 (12 Dec 2026).
 *
 * 1. WHAT IT WAITS ON (N-SEEDREL). A round of matches can keep a player's strokes on the match, and the standing ranks
 *    those over the card typed at Score entry. The hold looked at the typed cards alone. By the Rules a score counts
 *    once its card is returned (Rule 3.3b), so whatever the standing ranks is what has to be finished.
 * 2. WHICH ROUND IT READS. The last round the field played, in its own unit; never the tournament's setting.
 * 3. THE MATCH ALREADY MADE, when the qualifying round is reopened or one of the two withdraws. Before its first hole
 *    the committee may draw it again; after it the qualifying is closed (Rule 20.2e(2)) and the match stands.
 */

const PARS = new Array(18).fill(4);
const holes = (n: number) => JSON.stringify(PARS.map((p, i) => (i < n ? p : null)));
const NONE = JSON.stringify(new Array(18).fill(null));
/** Cat 1 up after nine: three won, two lost, four halved, nine to play. Not over (Rule 3.2a(3): 1 is not more than 9). */
const THRU_9 = JSON.stringify(["A", "A", "A", "B", "B", "H", "H", "H", "H", ...new Array(9).fill(null)]);
/** 10 up after ten with eight to play: over. */
const OVER = JSON.stringify([...new Array(10).fill("A"), ...new Array(8).fill(null)]);

const match = (id: string, a: string, b: string, h: string, more: { forfeitedBy?: string; scoreStatus?: string; stageId?: string } = {}) => ({
  id,
  stageId: more.stageId ?? "r1",
  playerAId: a,
  playerBId: b,
  holes: h,
  forfeitedBy: more.forfeitedBy ?? "",
  scoreStatus: more.scoreStatus ?? "pending",
});
const onMatch = (matchId: string, slot: "A" | "B", n = 9) => ({ matchId, slot, strokes: holes(n) });
const typed = (playerId: string, status = "approved", n = 18) => ({ stageId: "r1", playerId, status, strokes: holes(n) });

const FOUR = ["ann", "bea", "cat", "dan"];
const held = (over: Partial<Parameters<typeof cardRoundFeeding>[0]>) =>
  standingHeldBy(
    [cardRoundFeeding({ stageId: "r1", label: "Round 1", closed: false, fieldIds: FOUR, field: new Set(FOUR), cards: [], matchCards: [], matches: [], ...over })],
    true,
  );

describe("1. the final waits on the cards the standing ranks", () => {
  const cards = FOUR.map((p) => typed(p));
  const matchCards = [onMatch("m1", "A", 18), onMatch("m1", "B", 18), onMatch("m2", "A"), onMatch("m2", "B")];

  it("N-SEEDREL: four typed cards approved, one match behind the standing thru 9: held, and it names the match", () => {
    expect(held({ cards, matchCards, matches: [match("m1", "ann", "bea", OVER), match("m2", "cat", "dan", THRU_9)] })).toBe(
      "1 match isn't over yet in Round 1. The final is drawn from the standings once every card and match in Round 1 is final, or Round 1 is marked finished.",
    );
  });

  it("CONTROL: both matches over: nothing holds it, with or without the typed cards", () => {
    const matches = [match("m1", "ann", "bea", OVER), match("m2", "cat", "dan", OVER)];
    expect(held({ cards, matchCards, matches })).toBe("");
    expect(held({ matchCards, matches })).toBe("");
    // And a card typed beside a finished match, not approved, is not the one ranked: it holds nothing.
    expect(held({ cards: cards.map((c) => ({ ...c, status: "entered" })), matchCards, matches })).toBe("");
  });

  it("players kept on a match are never said to have no card", () => {
    const said = held({ matchCards, matches: [match("m1", "ann", "bea", THRU_9), match("m2", "cat", "dan", THRU_9)] });
    expect(said).toMatch(/^2 matches aren't over yet in Round 1\./);
    expect(said).not.toMatch(/no card/);
  });

  it("some on matches, some on typed cards: each player is asked for their own", () => {
    const one = { matchCards: matchCards.slice(0, 2), matches: [match("m1", "ann", "bea", OVER), match("m2", "cat", "dan", NONE)] };
    expect(held({ ...one, cards: [typed("cat"), typed("dan")] }), "a medal drawn in pairs: the unplayed match is nobody's card").toBe("");
    expect(held({ ...one, cards: [typed("cat")] })).toBe("1 player has no card yet in Round 1. Mark Round 1 finished when everyone is in.");
    expect(held({ ...one, cards: [typed("cat"), typed("dan", "entered")] })).toMatch(/^1 card is still out in Round 1 \(1 needs your approval\)\./);
  });

  it("a round robin owes each player every match: one not started holds it, one cannot be counted as played", () => {
    const matches = [match("m1", "ann", "bea", OVER), match("m2", "cat", "dan", OVER), match("m3", "ann", "cat", NONE)];
    expect(held({ matchCards, matches })).toMatch(/^1 match isn't over yet in Round 1\./);
  });

  it("a disputed match holds it and says so; a walkover is over; a round marked finished is released", () => {
    const two = (b: Parameters<typeof match>[4]) => [match("m1", "ann", "bea", OVER), match("m2", "cat", "dan", b?.forfeitedBy ? NONE : OVER, b)];
    expect(held({ matchCards, matches: two({ scoreStatus: "disputed" }) })).toMatch(/^1 match isn't over yet in Round 1 \(1 is disputed\)\./);
    expect(held({ matchCards, matches: two({ forfeitedBy: "dan" }) })).toBe("");
    expect(held({ closed: true, matchCards, matches: [match("m2", "cat", "dan", THRU_9)] })).toBe("");
  });

  it("withdrawn qualifier: Dan out of the field with their match thru 9 still holds Cat's, until it is recorded", () => {
    const three = { fieldIds: ["ann", "bea", "cat"], field: new Set(["ann", "bea", "cat"]), matchCards };
    expect(held({ ...three, matches: [match("m1", "ann", "bea", OVER), match("m2", "cat", "dan", THRU_9)] })).toMatch(/^1 match isn't over/);
    expect(held({ ...three, matches: [match("m1", "ann", "bea", OVER), match("m2", "cat", "dan", THRU_9, { forfeitedBy: "dan" })] })).toBe("");
    // Both out of it: their match is nobody's result.
    expect(held({ fieldIds: ["ann", "bea"], field: new Set(["ann", "bea"]), matchCards, matches: [match("m1", "ann", "bea", OVER), match("m2", "cat", "dan", THRU_9)] })).toBe("");
  });

  it("another round's cards and matches say nothing about this one", () => {
    expect(
      held({
        cards: [...cards, { ...typed("ann", "entered"), stageId: "r2" }],
        matchCards: [onMatch("m9", "A")],
        matches: [match("m9", "cat", "dan", THRU_9, { stageId: "r2" })],
      }),
    ).toBe("");
  });

  it("a stored result in dispute is read as no result", () => {
    expect(storedResult(match("m", "a", "b", OVER, { scoreStatus: "disputed", forfeitedBy: "a" }))).toEqual({ holes: "[]", forfeitedBy: "", disputed: true });
    expect(storedResult(match("m", "a", "b", OVER))).toEqual({ holes: OVER, forfeitedBy: "", disputed: false });
  });
});

describe("2. the round that qualifies the field, in its own unit", () => {
  const MEDAL = { type: "Stroke Play Round", format: "Stroke Play" };
  const ROBIN = { type: "Round Robin", format: "Match Play" };
  const ONE_MATCH = { type: "Single Match Stage", format: "Match Play" };

  it("a medal is read on its cards and a round robin of matches on its table", () => {
    expect(qualifyingRoundOf([MEDAL])).toEqual({ round: MEDAL, onCards: true });
    expect(qualifyingRoundOf([ROBIN])).toEqual({ round: ROBIN, onCards: false });
    expect(qualifyingRoundOf([{ ...ROBIN, format: "Stroke Play" }])?.onCards, "a round robin scored as a medal").toBe(true);
  });

  it("the LAST round decides; a single match or a knockout on the way is not a qualifier", () => {
    expect(qualifyingRoundOf([ROBIN, MEDAL])?.round).toBe(MEDAL);
    expect(qualifyingRoundOf([MEDAL, ROBIN])?.onCards).toBe(false);
    // Third against fourth played before the final: the medal still seeds it.
    expect(qualifyingRoundOf([MEDAL, ONE_MATCH])?.round).toBe(MEDAL);
    expect(qualifyingRoundOf([ONE_MATCH])).toBeNull();
    expect(qualifyingRoundOf([])).toBeNull();
  });
});

describe("a tie across the last qualifying place, in one flight and in three", () => {
  const RULE: SingleMatchRule = { kind: "seeds", a: 1, b: 2 };
  const at = (id: string, place: number): SeededPlayer => ({ id, name: id, place });
  const draw = (standing: SeededPlayer[]) =>
    resolveSingleMatch(RULE, { standing, standingHeld: "", winnerOfStage: () => null, fieldIds: standing.map((s) => s.id) });

  it("one flight: level on 2nd is the committee's", () => {
    const r = draw([at("Ann", 1), at("Bea", 2), at("Cat", 2)]);
    expect(r.pairing).toBeNull();
    expect(r.problem).toContain("Bea and Cat share 2nd place");
  });

  it("three flights, three flight winners level at the top: nobody is picked by flight order", () => {
    // Each won all their flight's matches: 1st shared by three, then 4th. Two seats, three players.
    const winners = [at("Ann", 1), at("Bea", 1), at("Cat", 1), at("Dan", 4)];
    for (const order of [winners, [...winners].reverse(), [winners[2], winners[0], winners[3], winners[1]]]) {
      const r = draw(order);
      expect(r.pairing).toBeNull();
      expect(r.problem).toContain("Ann, Bea and Cat share 1st place");
    }
  });
});

describe("3. the match already made, when the standings move under it", () => {
  const RULE: SingleMatchRule = { kind: "seeds", a: 1, b: 2 };
  const NAMES: Record<string, string> = { ann: "Ann", bea: "Bea", cat: "Cat" };
  const nameOf = (id: string) => NAMES[id] ?? "Unknown";
  const FIELD = ["ann", "bea", "cat"];
  const gives = (a: string, b: string): SingleMatchResolution => ({ pairing: { playerAId: a, playerBId: b }, problem: "" });
  const nobody: SingleMatchResolution = { pairing: null, problem: "1 card is still out in Round 1." };
  const made = { playerAId: "ann", playerBId: "bea", begun: false };

  it("nothing to say while it is the pair the rule gives, either way round, or while no match is made", () => {
    expect(drawnMatch(made, RULE, gives("ann", "bea"), nameOf, FIELD)).toBeNull();
    expect(drawnMatch(made, RULE, gives("bea", "ann"), nameOf, FIELD)).toBeNull();
    expect(drawnMatch(null, RULE, gives("ann", "cat"), nameOf, FIELD)).toBeNull();
    expect(drawnMatch(made, null, nobody, nameOf, FIELD)).toBeNull();
  });

  it("the round reopened and the standing not final: hold the match, naming it", () => {
    expect(drawnMatch(made, RULE, nobody, nameOf, FIELD)).toEqual({
      state: "unsettled",
      made: "Ann v Bea",
      notice: "This match was made as Ann v Bea. Who plays it is not settled now, so hold it until it is.",
    });
  });

  it("a corrected card puts Cat second: the match may be drawn again, both pairs named", () => {
    expect(drawnMatch(made, RULE, gives("ann", "cat"), nameOf, FIELD)).toEqual({
      state: "redraw",
      made: "Ann v Bea",
      notice: "This match was made as Ann v Bea. The rule now gives Ann v Cat. Draw it again before it is played.",
    });
  });

  it("once it has begun it stands (Rule 20.2e(2)), whatever the rule gives; nothing is said while the rule gives nobody", () => {
    expect(drawnMatch({ ...made, begun: true }, RULE, gives("ann", "cat"), nameOf, FIELD)).toEqual({
      state: "begun",
      made: "Ann v Bea",
      notice: "The rule now gives Ann v Cat, but this match has begun, so it stands: Ann v Bea.",
    });
    expect(drawnMatch({ ...made, begun: true }, RULE, nobody, nameOf, FIELD)).toBeNull();
  });

  it("a completed tournament whose final was played says nothing of it: no 'Draw this match again', no line that the standings moved", () => {
    const played = { ...made, begun: true };
    expect(drawnMatch({ ...played, completed: true }, RULE, gives("ann", "cat"), nameOf, FIELD)).toBeNull();
    expect(drawnMatch({ ...played, completed: false }, RULE, gives("ann", "cat"), nameOf, FIELD)?.state, "CONTROL: while it is open").toBe("begun");
  });

  it("a withdrawn finalist is named, and the committee's other answer, a walkover, is offered", () => {
    expect(drawnMatch(made, RULE, gives("ann", "cat"), nameOf, ["ann", "cat"])?.notice).toBe(
      "This match was made as Ann v Bea. Bea is no longer in the field. The rule now gives Ann v Cat. Draw it again before it is played. Or leave it as it is and record the walkover on Score entry.",
    );
    expect(drawnMatch(made, { kind: "named", a: "ann", b: "bea" }, nobody, nameOf, ["ann", "cat"])?.notice).toContain("Bea is no longer in the field.");
  });

  it("begun is a hole, a card, a walkover or a ruling; an empty match is not", () => {
    const blank = { holes: NONE, forfeitedBy: "", scoreStatus: "pending" };
    expect(matchHasBegun(blank, [])).toBe(false);
    expect(matchHasBegun({ ...blank, holes: "[]" }, [{ strokes: NONE }])).toBe(false);
    expect(matchHasBegun({ ...blank, holes: THRU_9 }, [])).toBe(true);
    expect(matchHasBegun(blank, [{ strokes: holes(1) }])).toBe(true);
    expect(matchHasBegun({ ...blank, forfeitedBy: "bea" }, [])).toBe(true);
    expect(matchHasBegun({ ...blank, scoreStatus: "disputed" }, [])).toBe(true);
    expect(matchHasBegun({ ...blank, holes: "not a card" }, [])).toBe(true);
  });
});
