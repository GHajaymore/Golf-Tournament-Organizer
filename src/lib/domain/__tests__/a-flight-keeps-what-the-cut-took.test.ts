import { describe, expect, it } from "vitest";
import {
  parseFlightPlan,
  planFlights,
  planHolding,
  planReseeded,
  planWithPlayerAdded,
  serializeFlightPlan,
  type FlightPlan,
} from "../bracket-flights";
import { cutMadeAgainWords, throughOnePlayOff, throughOnePlayOffWords } from "../who-may-be-drawn";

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

describe("what staff are told of a cut made again (G4)", () => {
  const out = [{ flight: "Flight B", names: ["Eve"] }];
  it("before the draw is out: who is out of which flight's draw", () => {
    expect(cutMadeAgainWords({ out, comeIn: ["Fay"], published: false, canChange: true })).toEqual([
      "Eve missed the cut as it now stands, so Eve is no longer in Flight B's draw.",
    ]);
    expect(cutMadeAgainWords({ out: [{ flight: "Flight B", names: ["Eve", "Gus"] }], comeIn: [], published: false, canChange: true })).toEqual([
      "Eve and Gus missed the cut as it now stands, so they are no longer in Flight B's draw.",
    ]);
  });
  it("once it is out: both halves in one sentence, and what to do only where the flights can still change", () => {
    expect(cutMadeAgainWords({ out, comeIn: ["Fay"], published: true, canChange: true })).toEqual([
      "The cut was made again after the draw was published. Eve is out and Fay is in: divide the field again, so the players see the corrected draw.",
    ]);
    expect(cutMadeAgainWords({ out, comeIn: ["Fay"], published: true, canChange: false })).toEqual([
      "The cut was made again after the draw was published. Eve is out and Fay is in.",
    ]);
  });
  it("nothing to say where the cut took nobody out and let nobody in", () => {
    expect(cutMadeAgainWords({ out: [], comeIn: [], published: true, canChange: true })).toEqual([]);
    expect(cutMadeAgainWords({ out: [], comeIn: ["Fay"], published: false, canChange: true }), "who comes in is inNoFlightWords' to say").toEqual([]);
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
