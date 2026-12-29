import { describe, it, expect } from "vitest";
import { byNameShown } from "../by-name-shown";
import { cardsAtTheClose } from "../cards-at-the-close";

/**
 * WHICH CARDS A CLOSE CLOSES OVER, worked from the Rules by counting holes, never by the code's own test (the Test
 * Engineer's "Pure rows", 28 Dec 2026; Golf rulings of 28 Dec 2026, sheet h, no. 1 to 5, and sheet i, part A).
 *
 *   Rule 3.3c    in stroke play a player must hole out at every hole of the round. A round of 18 has 18 holes to hole
 *                out and a round of 9 has 9: a card with 17 of 18, or 8 of 9, has one hole never holed out, so it is
 *                no score for the round. 18 of 18 and 9 of 9 leave none.
 *   Rule 21.1    in Stableford a hole not holed out scores 0 points: 17 holes are a score, on 17 holes' points.
 *   Rule 3.3b    a card is the player's once it is certified; one not certified (or, where the committee accepts
 *                cards, not approved) is still waiting, and the penalty is the Committee's to decide.
 *   Ruling 2     a player is named ONCE: for the hole, never again as unsigned.
 *   Ruling 5     names A to Z as shown.
 *
 * Each card below is written as the holes holed out, in order, so the count is on the page: `holed(17, 18)` is a card of
 * 18 with the 7th left blank.
 */

/** A card of `of` holes with `n` holed out: the 7th is the first left blank, then the holes from the end. */
function holed(n: number, of: 9 | 18 = 18): string {
  const card: (number | null)[] = new Array(of).fill(4);
  const fromTheEnd = Array.from({ length: of }, (_, i) => of - 1 - i).filter((i) => i !== 6);
  for (const i of [6, ...fromTheEnd].slice(0, of - n)) card[i] = null;
  return JSON.stringify(card);
}

const ANN = { id: "ann", name: "zz-Ann Lee" };
const BO = { id: "bo", name: "zz-Bo Park" };
const CY = { id: "cy", name: "zz-Cy Ode" };
const DI = { id: "di", name: "zz-Di Roe" };
const ABE = { id: "abe", name: "zz-Abe Fox" };
const BEA = { id: "bea", name: "zz-Bea Hill" };
const DEE = { id: "dee", name: "zz-Dee Marsh" };

const STROKE = { type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" };
const NINE = { ...STROKE, holes: 9 };
const STABLEFORD = { type: "Stroke Play Round", format: "Stableford", holes: 18, scoringBasis: "stableford" };

const card = (p: { id: string }, status: string, strokes: string) => ({ playerId: p.id, status, strokes });
/** Staff approve, cards are signed, and no first cut is made by this close: the ordinary medal. */
const ask = (o: {
  field: { id: string; name: string }[];
  cards: { playerId: string; status: string; strokes: string }[];
  round?: typeof STROKE;
  staffApproves?: boolean;
  signs?: boolean;
  cutFollows?: boolean;
}) =>
  cardsAtTheClose({
    field: o.field,
    cards: o.cards,
    round: o.round ?? STROKE,
    staffApproves: o.staffApproves ?? true,
    signs: o.signs ?? true,
    cutFollows: o.cutFollows ?? false,
  });

describe("the helper counts what it says (the fixture is read, not assumed)", () => {
  it("holed(17, 18) has 17 holes with a score and the 7th blank; holed(8, 9) has 8 of 9", () => {
    const seventeen = JSON.parse(holed(17)) as (number | null)[];
    expect([seventeen.length, seventeen.filter((h) => h !== null).length, seventeen[6]]).toEqual([18, 17, null]);
    const eight = JSON.parse(holed(8, 9)) as (number | null)[];
    expect([eight.length, eight.filter((h) => h !== null).length]).toEqual([9, 8]);
  });
});

describe("stroke play: a hole never holed out is no score for the round (Rule 3.3c)", () => {
  it("staff approve: zz-Cy Ode approved with 17 of 18 beside three approved with 18: he is short, nobody is unsigned", () => {
    const field = [ABE, BEA, CY, DEE];
    const cards = [card(ABE, "approved", holed(18)), card(BEA, "approved", holed(18)), card(CY, "approved", holed(17)), card(DEE, "approved", holed(18))];
    expect(ask({ field, cards })).toEqual({ short: ["zz-Cy Ode"], unsigned: [] });
  });

  it("staff approve: zz-Cy Ode ENTERED with 17 of 18 and zz-Di Roe entered with 18: he is named once, for the hole, and she as not approved", () => {
    const got = ask({ field: [CY, DI], cards: [card(CY, "entered", holed(17)), card(DI, "entered", holed(18))] });
    expect(got).toEqual({ short: ["zz-Cy Ode"], unsigned: ["zz-Di Roe"] });
    expect([...got.short, ...got.unsigned].filter((n) => n === "zz-Cy Ode"), "named twice").toHaveLength(1);
  });

  it("a DISPUTED card with 17 of 18 is in neither list: both doors refuse it before anything is asked", () => {
    expect(ask({ field: [CY], cards: [card(CY, "disputed", holed(17))] })).toEqual({ short: [], unsigned: [] });
  });

  it("a card opened with every hole blank is nobody's card yet", () => {
    expect(ask({ field: [CY], cards: [card(CY, "entered", holed(0))] })).toEqual({ short: [], unsigned: [] });
  });

  it("a card of a player not in the field (withdrawn) with 17 of 18 is nobody's result", () => {
    expect(ask({ field: [ANN], cards: [card(ANN, "approved", holed(18)), card(CY, "entered", holed(17))] })).toEqual({ short: [], unsigned: [] });
  });

  it("a card that cannot be read holds no hole", () => {
    expect(ask({ field: [CY], cards: [card(CY, "entered", "not a card")] })).toEqual({ short: [], unsigned: [] });
  });

  it("twelve of eighteen and one of eighteen are short alike; eighteen is not", () => {
    const got = ask({ field: [ANN, BO, CY], cards: [card(ANN, "approved", holed(12)), card(BO, "approved", holed(1)), card(CY, "approved", holed(18))] });
    expect(got).toEqual({ short: ["zz-Ann Lee", "zz-Bo Park"], unsigned: [] });
  });
});

describe("a round of nine holes owes nine", () => {
  it("9 of 9, approved: every hole holed out, nobody named", () => {
    expect(ask({ round: NINE, field: [CY], cards: [card(CY, "approved", holed(9, 9))] })).toEqual({ short: [], unsigned: [] });
  });

  it("8 of 9, approved: one hole never holed out, he is short", () => {
    expect(ask({ round: NINE, field: [CY], cards: [card(CY, "approved", holed(8, 9))] })).toEqual({ short: ["zz-Cy Ode"], unsigned: [] });
  });
});

describe("Stableford: a hole not holed out is 0 points, and the card is a score (Rule 21.1)", () => {
  it("staff approve: zz-Cy Ode approved with 17 of 18: nobody is named", () => {
    expect(ask({ round: STABLEFORD, field: [CY], cards: [card(CY, "approved", holed(17))] })).toEqual({ short: [], unsigned: [] });
  });

  it("players sign: zz-Cy Ode entered with 17 of 18: named as unsigned, never as short", () => {
    expect(ask({ round: STABLEFORD, staffApproves: false, field: [CY], cards: [card(CY, "entered", holed(17))] })).toEqual({ short: [], unsigned: ["zz-Cy Ode"] });
  });

  it("a Stableford format on a net basis is Stableford too (the seeded league's weeks)", () => {
    const round = { ...STABLEFORD, scoringBasis: "net" };
    expect(ask({ round, field: [CY], cards: [card(CY, "approved", holed(17))] })).toEqual({ short: [], unsigned: [] });
  });
});

describe("who signs, and the order of names", () => {
  it("players sign: the field handed in as Bo then Ann, both entered with 18: both unsigned, A to Z", () => {
    const got = ask({ staffApproves: false, field: [BO, ANN], cards: [card(BO, "entered", holed(18)), card(ANN, "entered", holed(18))] });
    expect(got).toEqual({ short: [], unsigned: ["zz-Ann Lee", "zz-Bo Park"] });
  });

  it("players sign: a certified card is final and is not named", () => {
    expect(ask({ staffApproves: false, field: [ANN, BO], cards: [card(ANN, "certified", holed(18)), card(BO, "entered", holed(18))] })).toEqual({ short: [], unsigned: ["zz-Bo Park"] });
  });

  it("staff approve: zz-Ann Lee certified with 18 and waiting is unsigned here (Make results final refuses her card before it asks)", () => {
    expect(ask({ field: [ANN], cards: [card(ANN, "certified", holed(18))] })).toEqual({ short: [], unsigned: ["zz-Ann Lee"] });
  });

  it("short cards are A to Z too, whatever order the cards were made in", () => {
    const got = ask({ field: [DI, CY], cards: [card(DI, "approved", holed(17)), card(CY, "approved", holed(17))] });
    expect(got.short).toEqual(["zz-Cy Ode", "zz-Di Roe"]);
  });

  it("a casual round's cards are signed by nobody: two empty lists, whatever they hold", () => {
    expect(ask({ signs: false, staffApproves: false, field: [CY], cards: [card(CY, "entered", holed(17))] })).toEqual({ short: [], unsigned: [] });
  });
});

describe("where this close makes the first cut, the cut's own sentence names a short card", () => {
  it("zz-Cy Ode approved with 17 of 18: `short` is empty, and he is not unsigned either", () => {
    expect(ask({ cutFollows: true, field: [CY], cards: [card(CY, "approved", holed(17))] })).toEqual({ short: [], unsigned: [] });
  });

  it("zz-Cy Ode ENTERED with 17 of 18 beside zz-Di Roe entered with 18: he is left to the cut, she is still unsigned", () => {
    const got = ask({ cutFollows: true, field: [CY, DI], cards: [card(CY, "entered", holed(17)), card(DI, "entered", holed(18))] });
    expect(got).toEqual({ short: [], unsigned: ["zz-Di Roe"] });
  });
});

describe("a round that is not individual stroke play is never short: one hole is “played it”", () => {
  it("a four-ball: a partner's card with 12 of 18 is a pick-up at six holes, not a failure (Rule 23.2b)", () => {
    const round = { type: "Stroke Play Round", format: "Four-Ball", holes: 18, scoringBasis: "net" };
    expect(ask({ round, field: [CY], cards: [card(CY, "approved", holed(12))] }).short).toEqual([]);
  });
});

describe("byNameShown", () => {
  it("orders as a person reads a list: case and accents do not move a name", () => {
    expect(["zz-bo Park", "zz-Ann Lee", "zz-Élise Roy", "zz-Di Roe"].sort(byNameShown)).toEqual(["zz-Ann Lee", "zz-bo Park", "zz-Di Roe", "zz-Élise Roy"]);
  });

  it("two names that differ only by case keep one order, whichever comes first", () => {
    expect(["zz-ann lee", "zz-Ann Lee"].sort(byNameShown)).toEqual(["zz-Ann Lee", "zz-ann lee"].sort(byNameShown));
  });
});
