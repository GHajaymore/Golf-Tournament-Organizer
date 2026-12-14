import { describe, expect, it } from "vitest";
import {
  answerPlayoffs,
  cleanEndedAt,
  firstPlaceLine,
  playoffHonoursNote,
  playoffNote,
  playoffRecordedDetail,
  playoffTakenBackDetail,
  readInFlight,
  readPlayoffs,
  settleFirstPlaces,
  storePlayoffs,
  wonThePlayoff,
  type FirstPlaceRow,
  type PlayoffFact,
} from "../first-place";
import { placesWithin } from "../flight-places";

/**
 * A PLAY-OFF DECIDES A FIRST PLACE (Committee Procedures, Section 5A(6): the terms say how a tie is decided). Every order
 * below is written out from the sentence a committee would say ("Bea won it, the others keep their countback order, and
 * nobody below them moves"), never worked out by the code under test.
 */
interface R extends FirstPlaceRow {
  id: string;
  net: number;
  flight?: string;
}
const r = (id: string, rank: number, net: number, flight?: string): R => ({ id, rank, net, flight });
const fact = (winnerId: string, levelIds: string[], groupId = "", roundIds = ["s1"], endedAt = ""): PlayoffFact => ({ groupId, winnerId, levelIds, roundIds, endedAt });
const settle = (rows: R[], facts: PlayoffFact[], flights: string[] = []) =>
  settleFirstPlaces<R>({
    rows,
    who: (x) => ({ id: x.id, name: x.id, groupId: x.flight }),
    holds: (x) => x.rank > 0,
    level: (a, b) => a.net === b.net,
    score: (x) => `${x.net} net`,
    flights: flights.map((id) => ({ id, label: `Flight ${id}` })),
    roundIds: ["s1"],
    facts,
  });
const order = (rows: R[]) => rows.map((x) => `${x.rank} ${x.id}`);

describe("the tournament's own first place", () => {
  it("three level, countback Ann, Bea, Cat: Bea won it, so Bea, Ann, Cat, and Dot is still fourth", () => {
    const field = [r("Ann", 1, 70), r("Bea", 2, 70), r("Cat", 3, 70), r("Dot", 4, 71)];
    expect(order(settle(field, [fact("Bea", ["Ann", "Bea", "Cat"])]).rows)).toEqual(["1 Bea", "2 Ann", "3 Cat", "4 Dot"]);
    expect(order(settle(field, []).rows), "CONTROL: nobody said so").toEqual(["1 Ann", "2 Bea", "3 Cat", "4 Dot"]);
  });

  it("three the countback could not part: the winner is first and the two he beat share second", () => {
    const field = [r("Ann", 1, 70), r("Bea", 1, 70), r("Cat", 1, 70), r("Dot", 4, 71)];
    expect(order(settle(field, [fact("Cat", ["Ann", "Bea", "Cat"])]).rows)).toEqual(["1 Cat", "2 Ann", "2 Bea", "4 Dot"]);
  });

  it("nobody level for first: there is nothing to say, and a tie for second is not a first place", () => {
    const said = settle([r("Ann", 1, 69), r("Bea", 2, 70), r("Cat", 2, 70)], [fact("Cat", ["Bea", "Cat"])]);
    expect(order(said.rows)).toEqual(["1 Ann", "2 Bea", "2 Cat"]);
    expect(said.places).toEqual([]);
  });

  it("somebody with no place (a missed cut, no card) is not level with anybody, whatever his figure", () => {
    const said = settle([r("Ann", 1, 70), r("Bea", 0, 70)], []);
    expect(said.places).toEqual([]);
  });

  it("drops out by itself when who is level changes, or the rounds they were level over do, and asks again", () => {
    const corrected = [r("Bea", 1, 70), r("Ann", 2, 71)];
    expect(settle(corrected, [fact("Ann", ["Ann", "Bea"])])).toMatchObject({ rows: [{ id: "Bea", rank: 1 }, { id: "Ann", rank: 2 }], places: [] });
    const another = [r("Ann", 1, 70), r("Bea", 2, 70), r("Cat", 3, 70)];
    const asked = settle(another, [fact("Bea", ["Ann", "Bea"])]);
    expect(order(asked.rows)).toEqual(["1 Ann", "2 Bea", "3 Cat"]);
    expect(asked.places[0]).toMatchObject({ stale: true, playoff: null });
    const rounds = settle([r("Ann", 1, 70), r("Bea", 2, 70)], [fact("Bea", ["Ann", "Bea"], "", ["s1", "s2"])]);
    expect(rounds.places[0]).toMatchObject({ stale: true, playoff: null });
  });
});

describe("a flight's first place", () => {
  // Overall: 1 Ann 66 (B); 2 Bea 68 (A); 3 Cat 71 and 4 Dot 71 (both C); 5 Eve 72 (A).
  const field = [r("Ann", 1, 66, "B"), r("Bea", 2, 68, "A"), r("Cat", 3, 71, "C"), r("Dot", 4, 71, "C"), r("Eve", 5, 72, "A")];
  const inC = (rows: R[]) => order(placesWithin(rows.filter((x) => x.flight === "C")));

  it("settles that flight, and the overall places stay", () => {
    const said = settle(field, [fact("Dot", ["Cat", "Dot"], "C")], ["A", "B", "C"]);
    expect(order(said.rows)).toEqual(order(field));
    expect(inC(said.rows)).toEqual(["1 Dot", "2 Cat"]);
    expect(inC(settle(field, [], ["A", "B", "C"]).rows), "CONTROL: countback").toEqual(["1 Cat", "2 Dot"]);
    expect(said.places.map((p) => [p.label, p.level.map((x) => x.name)])).toEqual([["Flight C", ["Cat", "Dot"]]]);
  });

  it("its own table says the play-off parted them, on both rows, and a row of another flight keeps its own reason", () => {
    const { rows } = settle(field, [fact("Dot", ["Cat", "Dot"], "C")], ["A", "B", "C"]);
    const tie = (id: string) => readInFlight(rows.find((x) => x.id === id)!).tiedWith?.map((t) => `${t.playoff} ${t.name}`);
    expect([tie("Dot"), tie("Cat"), tie("Ann")]).toEqual([["won Cat"], ["lost Dot"], undefined]);
  });

  it("an overall play-off between the same two settles their flight, which is not asked about a second time", () => {
    const b = [r("Ann", 1, 64, "B"), r("Bea", 1, 64, "B"), r("Cat", 3, 70, "A")];
    const said = settle(b, [fact("Bea", ["Ann", "Bea"])], ["A", "B"]);
    expect(order(placesWithin(said.rows.filter((x) => x.flight === "B")))).toEqual(["1 Bea", "2 Ann"]);
    expect(said.places.map((p) => p.groupId)).toEqual([""]);
  });

  it("two of one flight level overall with a third who won it: their own flight is still theirs to play off for", () => {
    const b = [r("Ann", 1, 64, "B"), r("Bea", 2, 64, "B"), r("Cat", 3, 64, "A")];
    const said = settle(b, [fact("Cat", ["Ann", "Bea", "Cat"])], ["A", "B"]);
    expect(order(said.rows)).toEqual(["1 Cat", "2 Ann", "3 Bea"]);
    expect(said.places.map((p) => p.groupId)).toEqual(["", "B"]);
  });
});

describe("what the committee said, checked against who is level", () => {
  const { places } = settle([r("Ann", 1, 70), r("Bea", 2, 70), r("Cat", 3, 71)], []);
  it("keeps who was level and where it ended", () => {
    expect(answerPlayoffs(places, [], [{ groupId: "", winnerId: "Bea", endedAt: " at the 2nd extra hole. " }])).toMatchObject({
      ok: true,
      facts: [fact("Bea", ["Ann", "Bea"], "", ["s1"], "2nd extra hole")],
      changes: [{ moved: true, was: "" }],
    });
  });
  it("refuses somebody who was not level, and a place nobody is level for", () => {
    expect(answerPlayoffs(places, [], [{ groupId: "", winnerId: "Cat", endedAt: "" }])).toEqual({ ok: false, error: "Choose who won the play-off: Ann and Bea." });
    expect(answerPlayoffs(places, [], [{ groupId: "C", winnerId: "Ann", endedAt: "" }])).toMatchObject({ ok: false });
  });
  it("two answers in one Save that cannot both be true are refused: Bea won the tournament's, so Ann is not first in their flight", () => {
    // Ann and Bea of flight B and Cat of flight A, all on 64.
    const both = settle([r("Ann", 1, 64, "B"), r("Bea", 2, 64, "B"), r("Cat", 3, 64, "A")], [], ["A", "B"]).places;
    const say = (overall: string, flight: string) =>
      answerPlayoffs(both, [], [{ groupId: "B", winnerId: flight, endedAt: "" }, { groupId: "", winnerId: overall, endedAt: "" }]);
    expect(say("Bea", "Ann")).toEqual({ ok: false, error: "Bea won the play-off for the tournament, so is first in Flight B too. Choose the same winner for both." });
    expect(say("Bea", "Bea")).toMatchObject({ ok: true });
    // Cat is not of their flight: it is still theirs to play off for.
    expect(say("Cat", "Ann")).toMatchObject({ ok: true });
  });
  it("back on countback takes the line away, and leaves another flight's alone", () => {
    const kept = fact("x", ["x", "y"], "C");
    expect(answerPlayoffs(places, [fact("Bea", ["Ann", "Bea"]), kept], [{ groupId: "", winnerId: "", endedAt: "" }])).toMatchObject({ ok: true, facts: [kept] });
  });
  it("the play-off the countback's leader won moves nobody", () => {
    expect(answerPlayoffs(places, [], [{ groupId: "", winnerId: "Ann", endedAt: "" }])).toMatchObject({ ok: true, changes: [{ moved: false }] });
  });
  it("reads back what it stored, and nothing from what it cannot read", () => {
    const facts = [fact("Bea", ["Ann", "Bea"], "", ["s1"], "2nd extra hole")];
    expect(readPlayoffs(storePlayoffs(facts))).toEqual(facts);
    for (const bad of ["", "not json", "{}", '[{"winner":"z","level":["a","b"]}]', '[{"winner":"a","level":["a"]}]']) expect(readPlayoffs(bad), bad).toEqual([]);
    expect(storePlayoffs([])).toBe("");
  });
});

describe("the words, as the ruling wrote them", () => {
  const people = (...names: string[]) => names.map((name) => ({ id: name, name }));
  const place = (leaders: string[], label = "", winner?: string) => ({
    groupId: label, label, level: people("Kit Rowan", "Sam Oake"), leaders: people(...leaders), score: "140 gross", roundIds: ["s1"],
    playoff: winner ? { winner: { id: winner, name: winner }, endedAt: "" } : null, stale: false,
  });
  it("in the box", () => {
    expect(firstPlaceLine(place(["Kit Rowan"]))).toBe("First place: Kit Rowan, on countback.");
    expect(firstPlaceLine(place(["Kit Rowan", "Sam Oake"]))).toBe("Kit Rowan and Sam Oake share first place.");
    expect(firstPlaceLine(place(["Kit Rowan"], "Flight C"))).toBe("Flight C: Kit Rowan, on countback.");
    expect(firstPlaceLine(place(["Kit Rowan"], "", "Sam Oake"))).toBe("First place: Sam Oake, who won the play-off.");
  });
  it("on the board, the report, the honours board and the record", () => {
    expect(playoffNote([place(["Kit Rowan"], "", "Sam Oake"), place(["Kit Rowan"], "Flight C")])).toBe("Sam Oake won the play-off for first.");
    expect(wonThePlayoff("2nd extra hole")).toBe("won the play-off at the 2nd extra hole");
    expect(wonThePlayoff("after 3 holes")).toBe("won the play-off after 3 holes");
    expect(wonThePlayoff("")).toBe("won the play-off");
    expect(playoffHonoursNote("2nd extra hole")).toBe("Won the play-off at the 2nd extra hole");
    expect(playoffRecordedDetail(place(["Kit Rowan"]), "Sam Oake")).toBe("First place: Sam Oake won the play-off (Kit Rowan led on countback).");
    expect(playoffTakenBackDetail(place(["Kit Rowan"]), "Sam Oake")).toContain("back on countback");
    expect(cleanEndedAt("x".repeat(200)).length).toBe(60);
  });
});
