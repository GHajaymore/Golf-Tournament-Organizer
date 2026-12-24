import { describe, expect, it } from "vitest";
import {
  dividedAgainAs,
  parseFlightPlan,
  planFlights,
  planHolding,
  planReseeded,
  planWithPlayerAdded,
  serializeFlightPlan,
  type DividedAgain,
  type FlightCriterion,
  type FlightEntrant,
  type FlightPlan,
} from "../bracket-flights";
import { cutMadeAgainWords, inNoFlightRefusal, inNoFlightWords, throughOnePlayOff, throughOnePlayOffWords } from "../who-may-be-drawn";

/**
 * A DIVISION THAT FOLLOWED A CUT MADE AGAIN KEEPS WHAT THE CUT TOOK, AND SAYS IT (the Golf Professional's rulings G4 and G1,
 * 22 Dec 2026). Pure: the plan's marks through every way it is rebuilt, and the words staff read. On real rows, pressed through
 * the app's own doors, in `a-cut-player-is-never-drawn-more.audit.test.ts` ("G4 and G1, as the organizer meets them").
 *
 * The flights are Golf's: A is Ann, Ben, Cal; B is Dee and Eve, and the cut made again takes Eve out of B.
 */
const divided: FlightPlan = {
  criterion: "flights",
  brackets: [
    { name: "A", playerIds: ["ann", "ben", "cal"], size: 4, byes: 1, rounds: 2 },
    { name: "B", playerIds: ["dee", "eve"], size: 2, byes: 0, rounds: 1 },
  ],
};
const afterTheCut = planHolding(divided, [["ann", "ben", "cal"], ["dee"]]);

describe("the plan keeps who a cut made again took out", () => {
  it("planHolding marks the flight it changed with who went, and leaves the other as it was", () => {
    expect(afterTheCut.brackets[0], "flight A was not touched").toBe(divided.brackets[0]);
    expect(afterTheCut.brackets[1]).toEqual({ name: "B", playerIds: ["dee"], size: 2, byes: 1, rounds: 1, cutShort: true, cutOut: ["eve"] });
  });

  it("the mark is stored and read back, and a mark that is not a list of ids is no mark", () => {
    expect(parseFlightPlan(serializeFlightPlan(afterTheCut))).toEqual(afterTheCut);
    const junk = JSON.stringify({ v: 2, criterion: "flights", flights: [{ name: "A", playerIds: ["ann", "ben"], cutOut: "eve" }] });
    expect(parseFlightPlan(junk)?.brackets[0].cutOut, "a string is not a list").toBeUndefined();
  });

  it("a reseed of the flight of one keeps the plan, and its mark", () => {
    const reseeded = planReseeded(afterTheCut, 1, ["dee"]);
    expect(reseeded.ok).toBe(true);
    const stored = reseeded.ok ? serializeFlightPlan(reseeded.plan) : "";
    // Without its marks a stored flight of one is no plan at all: the whole division would be lost.
    expect(parseFlightPlan(stored)?.brackets[1], "the reseed lost the division").toEqual(afterTheCut.brackets[1]);
  });

  it("putting somebody in by hand keeps the mark, less anybody now in the flight", () => {
    const fay = planWithPlayerAdded(afterTheCut, "fay", 1);
    expect(fay.ok && fay.plan.brackets[1]).toEqual({ name: "B", playerIds: ["dee", "fay"], size: 2, byes: 0, rounds: 1, cutOut: ["eve"] });
    const eveBack = planWithPlayerAdded(afterTheCut, "eve", 1);
    expect(eveBack.ok && eveBack.plan.brackets[1].cutOut, "Eve is in the flight, so she is not out of it").toBeUndefined();
  });

  it("dividing the field again starts with no marks", () => {
    const again = planFlights(
      [
        { id: "dee", name: "Dee", handicapIndex: 6, flight: "B", qualifyingRank: 1 },
        { id: "fay", name: "Fay", handicapIndex: 2, flight: "B", qualifyingRank: 2 },
      ],
      "flights",
      [],
    );
    expect(again.ok && again.plan.brackets).toEqual([{ name: "B", playerIds: ["dee", "fay"], size: 2, byes: 0, rounds: 1 }]);
  });
});

/**
 * HOW THE FLIGHTS ARE MADE AGAIN (review of 24 Dec 2026, F2): in the shape the organizer gave them, or not at all. Each shape is counted
 * by hand from who is still in the field. Entrants are in qualifying order, Ann first.
 */
describe("the press that makes the flights again, and what it sends", () => {
  const plan = (criterion: FlightCriterion, ...flights: [string[], string[]?][]): FlightPlan => ({
    criterion,
    brackets: flights.map(([playerIds, cutOut], i) => ({ name: `F${i}`, playerIds, size: 4, byes: 0, rounds: 2, ...(cutOut ? { cutOut } : {}) })),
  });
  const field = (...ids: string[]): FlightEntrant[] => ids.map((id, i) => ({ id, name: id, handicapIndex: i, flight: id < "d" ? "A" : "B", qualifyingRank: i + 1 }));
  const cutEve = (by: FlightCriterion) => plan(by, [["ann", "ben", "cal"]], [["dee"], ["eve"]]);
  const fayIn = field("ann", "ben", "cal", "dee", "fay");

  it("one out and one in: the shape is what it was, Eve's place with it, and the press is the one for the way it was divided", () => {
    expect(dividedAgainAs(cutEve("handicap"), fayIn)).toEqual({ press: "divide", criterion: "handicap", counts: [3, 2] });
    expect(dividedAgainAs(cutEve("qualifying"), fayIn)).toEqual({ press: "divide", criterion: "qualifying", counts: [3, 2] });
    expect(dividedAgainAs(cutEve("random"), fayIn)).toEqual({ press: "draw", criterion: "random", counts: [3, 2] });
    expect(dividedAgainAs(cutEve("flights"), fayIn), "the tournament's own flights are the shape").toEqual({ press: "divide", criterion: "flights", counts: [] });
  });

  it("the cut read before it is written down: Eve is still stored in her flight, and counts as a place in it", () => {
    expect(dividedAgainAs(plan("handicap", [["ann", "ben", "cal"]], [["dee", "eve"]]), fayIn).counts).toEqual([3, 2]);
  });

  it("two out, nobody in: the flights that are left, where that is a shape; Gus's place is not kept for him", () => {
    const four = plan("handicap", [["ann", "ben"], ["gus"]], [["cal", "dee"], ["eve"]]);
    expect(dividedAgainAs(four, field("ann", "ben", "cal", "dee"))).toMatchObject({ press: "divide", counts: [2, 2] });
  });

  it("one cut, one withdrawn, two in: both places are kept", () => {
    const p = plan("handicap", [["ann", "ben", "cal"]], [["dee", "fay"], ["eve"]]);
    expect(dividedAgainAs(p, field("ann", "ben", "dee", "fay", "gus", "hal"))).toMatchObject({ press: "divide", counts: [3, 3] });
  });

  it("no shape fits: more let in than went out, a flight left with one, or a player in none of the club's flights", () => {
    const start = { press: "start", counts: [] };
    expect(dividedAgainAs(cutEve("handicap"), field("ann", "ben", "cal", "dee", "fay", "gus")), "six into five places").toMatchObject(start);
    expect(dividedAgainAs(cutEve("random"), field("ann", "ben", "cal", "dee")), "Dee would be alone").toMatchObject(start);
    expect(dividedAgainAs(cutEve("flights"), field("ann", "ben", "cal", "dee")), "Dee is alone in her own flight").toMatchObject(start);
    expect(dividedAgainAs(cutEve("flights"), [...fayIn.slice(0, 4), { ...fayIn[4], flight: null }]), "Fay is in no flight of the club's").toMatchObject(start);
  });
});

describe("what staff are told of a cut made again (G4)", () => {
  const by = (press: DividedAgain["press"], criterion: FlightCriterion = "flights"): DividedAgain => ({ press, criterion, counts: [] });
  const DIVIDE = by("divide");
  const out = [{ flight: "Flight B", names: ["Eve"] }];
  it("before the draw is out: who is out of which flight's draw", () => {
    expect(cutMadeAgainWords({ out, comeIn: ["Fay"], published: false, canChange: true, again: DIVIDE })).toEqual([
      "Eve missed the cut as it now stands, so Eve is no longer in Flight B's draw.",
    ]);
    expect(cutMadeAgainWords({ out: [{ flight: "Flight B", names: ["Eve", "Gus"] }], comeIn: [], published: false, canChange: true, again: DIVIDE })).toEqual([
      "Eve and Gus missed the cut as it now stands, so they are no longer in Flight B's draw.",
    ]);
  });
  it("once it is out: both halves in one sentence, and what to do only where the flights can still change", () => {
    expect(cutMadeAgainWords({ out, comeIn: ["Fay"], published: true, canChange: true, again: DIVIDE })).toEqual([
      "The cut was made again after the draw was published. Eve is out and Fay is in: divide the field again, so the players see the corrected draw.",
    ]);
    expect(cutMadeAgainWords({ out, comeIn: ["Fay"], published: true, canChange: false, again: DIVIDE })).toEqual([
      "The cut was made again after the draw was published. Eve is out and Fay is in.",
    ]);
  });
  it("nothing to say where the cut took nobody out and let nobody in", () => {
    expect(cutMadeAgainWords({ out: [], comeIn: [], published: true, canChange: true, again: DIVIDE })).toEqual([]);
    expect(cutMadeAgainWords({ out: [], comeIn: ["Fay"], published: false, canChange: true, again: DIVIDE }), "who comes in is inNoFlightWords' to say").toEqual([]);
  });

  /** The words name the press that is there and works (F2, 24 Dec 2026): Divide again, Draw again, or neither. */
  it("once it is out, where the press is not Divide again", () => {
    const said = (comeIn: string[], press: DividedAgain["press"]) => cutMadeAgainWords({ out, comeIn, published: true, canChange: true, again: by(press) })[0].replace("The cut was made again after the draw was published. ", "");
    expect(said(["Fay"], "draw")).toBe("Eve is out and Fay is in: press Draw again, so the players see the corrected draw.");
    expect(said(["Fay"], "start")).toBe("Eve is out and Fay is in: put Fay in a flight below, or press Start again and divide the field again, so the players see the corrected draw.");
    expect(said(["Fay", "Gus"], "start")).toBe("Eve is out and Fay and Gus are in: put them in a flight below, or press Start again and divide the field again, so the players see the corrected draw.");
    expect(said([], "start")).toBe("Eve is out: press Start again and divide the field again, so the players see the corrected draw.");
  });

  it("who is in no flight, before the draw is out: how to put them in one", () => {
    const said = (names: string[], again: DividedAgain, canChange = true) => inNoFlightWords(names, { madeTheCut: true, canChange, again });
    const IN = "Fay made the cut as it now stands and is in no flight yet.";
    expect(said(["Fay"], by("divide", "flights"))).toBe(`${IN} Divide the field again so the flights follow the qualifying scores, or put Fay in one below.`);
    expect(said(["Fay"], by("divide", "qualifying"))).toBe(`${IN} Divide the field again so the flights follow the qualifying scores, or put Fay in one below.`);
    expect(said(["Fay"], by("divide", "handicap"))).toBe(`${IN} Divide the field again as the cut now stands, or put Fay in one below.`);
    expect(said(["Fay"], by("draw", "random"))).toBe(`${IN} Press Draw again, or put Fay in one below.`);
    expect(said(["Fay"], by("start", "handicap"))).toBe(`${IN} Put Fay in one below, or press Start again and divide the field again.`);
    expect(said(["Fay", "Gus"], by("start"))).toBe("Fay and Gus made the cut as it now stands and are in no flight yet. Put them in one below, or press Start again and divide the field again.");
    expect(said(["Fay"], by("divide"), false), "nothing to press where the flights are fixed").toBe(IN);
  });

  it("the close that is refused names the same press", () => {
    expect(inNoFlightRefusal(["Fay"], by("divide"))).toBe("Fay made the cut and is in no flight. Put Fay in one, or divide the field again, before the draw is published.");
    expect(inNoFlightRefusal(["Fay"], by("draw"))).toBe("Fay made the cut and is in no flight. Put Fay in one, or press Draw again, before the draw is published.");
    expect(inNoFlightRefusal(["Fay", "Gus"], by("start"))).toBe("Fay and Gus made the cut and are in no flight. Put them in one, or press Start again and divide the field again, before the draw is published.");
  });
});

describe("two level for the last place who came through one play-off at the cut (G1)", () => {
  const playOff = { cutTies: "playoff", decisions: [{ through: ["dee", "eve"] }] };
  it("is said only where every one of them went through on the same recorded play-off", () => {
    expect(throughOnePlayOff(["dee", "eve"], [playOff])).toBe(true);
    expect(throughOnePlayOff(["dee", "eve"], [{ ...playOff, cutTies: "countback" }]), "a countback or a lot is not a play-off").toBe(false);
    expect(throughOnePlayOff(["dee", "ann"], [playOff]), "Ann was never in the play-off").toBe(false);
    expect(throughOnePlayOff(["dee"], [playOff]), "one player is level with nobody").toBe(false);
  });
  it("in the Golf Professional's words", () => {
    expect(throughOnePlayOffWords(["Dee", "Eve"])).toBe("Dee and Eve both came through the play-off at the cut; it did not decide between them.");
    expect(throughOnePlayOffWords(["Dee", "Eve", "Fay"])).toBe("Dee, Eve and Fay all came through the play-off at the cut; it did not decide between them.");
  });
});
