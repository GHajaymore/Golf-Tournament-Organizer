import { describe, expect, it } from "vitest";
import {
  firstPlaceLineOf,
  linesWhenRenamed,
  prizeBasis,
  prizeLineGoesWithFlight,
  prizeLineOf,
  prizeLineRenamed,
  prizeLinesGoneSaid,
  prizeOrder,
  prizeWaitsWords,
  prizesRenamedSaid,
  type PrizeNames,
  type PrizePerson,
  type PrizeRow,
} from "@/lib/domain/prize-line";

/**
 * A PRIZE LINE IS READ ONE WAY, BY EVERYTHING THAT READS IT (K3, piece B7, 27 Dec 2026).
 *
 * The winner lists and the renames were given one reader of a flight's name (QA and Golf, 20 Dec 2026). Since then three more things
 * read a line: the prizes for 1st that are asked again when a flight of one has its winner recorded (`firstPlaceLineOf`, 24 Dec), the
 * lines taken off with a flight that has gone (`takeOffLinesOfFlightsGone`, 24 Dec), and why a list gives nobody a place
 * (`prizeWaitsWords`, 24 Dec). These rows hold the three to the one reader, and say by hand where each is deliberately STRICTER than
 * a rename: taking a prize from its holder, and taking a line off the list, are not put right by looking down a list.
 *
 * Every expectation is read off the line by hand, word by word, never from the function.
 */
const AB = ["Flight A", "Flight B"];
const names = (flights: readonly string[]): PrizeNames => ({ flights, rounds: [], others: [], whole: [], tournament: "zz Autumn Medal", isCup: false });

describe("the prize for 1st of a flight says the flight in words", () => {
  it("“Winner in Flight B” is Flight B's 1st, and is neither a gross prize nor a net one", () => {
    expect(prizeLineOf("Winner in Flight B", AB, [])).toEqual({ flight: "Flight B", round: null, basis: null });
    expect(prizeBasis("Winner in Flight B", names(AB))).toBeNull();
    expect(firstPlaceLineOf("Winner in Flight B", AB)).toEqual({ flight: "Flight B" });
  });

  it("its winner list opens on Flight B's own places, then everybody else with none", () => {
    const b: PrizePerson[] = [{ id: "bea", name: "zz Bea", place: 1 }, { id: "bob", name: "zz Bob", place: 2 }];
    const field: PrizePerson[] = [{ id: "ann", name: "zz Ann", place: 1 }, { id: "bea", name: "zz Bea", place: 2 }, { id: "bob", name: "zz Bob", place: 3 }];
    const list = prizeOrder("Winner in Flight B", { players: field, flights: [{ label: "Flight B", players: b }], names: names(AB) });
    expect(list.map((p) => [p.id, p.place])).toEqual([["bea", 1], ["bob", 2], ["ann", null]]);
  });

  /**
   * The list of “B — Winner” opens on Flight B (Golf, 20 Dec). But recording a lone player as her flight's winner TAKES the prizes for
   * its 1st from whoever holds them, and “if the words do not say, leave it” (Golf, 24 Dec): a letter alone is left, as it was.
   */
  it.each(["B — Winner", "B: Winner", "Winner (B)"])("a flight known by its letter alone is left with whoever holds it: %s", (line) => {
    expect(prizeLineOf(line, AB, []).flight, "the winner list still opens on Flight B").toBe("Flight B");
    expect(firstPlaceLineOf(line, AB)).toBeNull();
  });

  it("CONTROL: the flight in words is its 1st, and no flight named is the tournament's", () => {
    expect(firstPlaceLineOf("Flight B — Winner", AB)).toEqual({ flight: "Flight B" });
    expect(firstPlaceLineOf("Winner", AB)).toEqual({ flight: null });
  });
});

describe("a line goes with a flight that has gone only where it can be nobody else's", () => {
  const FLIGHTS = ["Flight A", "Seniors"];
  const goes = (line: string, flights: readonly string[] = FLIGHTS, flight = "Seniors") => prizeLineGoesWithFlight(line, flights, flight);

  it.each(["Seniors — Winner", "Seniors: best net", "Best net (Seniors)", "Best net — Seniors", "Seniors flight best net"])("goes: %s", (line) => {
    expect(goes(line)).toBe(true);
  });

  /** A rename takes “Seniors best net” with it and shows its new words. Taken off, there would be nothing left to read. */
  it("“Seniors best net” follows a rename, and is left as typed when the Seniors have gone", () => {
    expect(prizeLineRenamed("Seniors best net", FLIGHTS, "Seniors", "Masters", 80)).toBe("Masters best net");
    expect(goes("Seniors best net")).toBe(false);
  });

  it.each(["Seniors Gold medal", "Club Seniors — Winner", "Flight A — Winner", "Nearest the pin"])("stays: %s", (line) => {
    expect(goes(line)).toBe(false);
  });

  it("a name that says flight can mean nothing else, and a letter alone is never enough", () => {
    expect(goes("Flight C Gold medal", ["Flight A", "Flight C"], "Flight C")).toBe(true);
    expect(goes("Best net (Championship flight)", ["Flight A", "Championship flight"], "Championship flight")).toBe(true);
    expect(goes("C — Winner", ["Flight A", "Flight C"], "Flight C")).toBe(false);
  });

  it("what is said names every line left as typed", () => {
    expect(prizeLinesGoneSaid({ flight: "Seniors", gone: ["Seniors — Winner"], given: [], ownFlights: [], left: ["Seniors best net", "Seniors best gross"] })).toBe(
      "Seniors has gone, and its prize with it: “Seniors — Winner”. 2 prizes were left as typed: “Seniors best net”, “Seniors best gross”. Check their names on Prizes.",
    );
  });
});

/**
 * The Seniors' one player was moved to Flight A and “Seniors — Winner” went with the flight. Two lines are still on the list: the one
 * left as typed, and nearest the pin, which zz Dee won as a Senior. The committee then calls the empty flight “Plate”.
 */
describe("a flight that has gone is renamed afterwards", () => {
  const prizes: PrizeRow[] = [
    { id: "p1", category: "Seniors best net", winnerId: null },
    { id: "p2", category: "Seniors — Nearest the pin", winnerId: "dee" },
  ];
  const done = linesWhenRenamed(prizes, {
    was: "Seniors",
    now: "Plate",
    before: ["Flight A", "Seniors"],
    after: ["Flight A", "Plate"],
    max: 80,
    inAnother: (playerId) => playerId === "dee",
  });

  it("the line nobody has won takes the new name and is shown; the one won by somebody now in Flight A keeps its name", () => {
    expect(done).toEqual({
      lines: [{ id: "p1", from: "Seniors best net", to: "Plate best net", won: false, noDash: true }],
      elsewhere: ["Seniors — Nearest the pin"],
      left: [],
      equal: [],
    });
    expect(prizesRenamedSaid(done, false)).toBe(
      "The prize “Seniors best net” is now “Plate best net”. The prize “Seniors — Nearest the pin” was won by somebody in another flight, so it keeps its name.",
    );
  });
});

describe("why a list gives nobody a place, where the name itself puts nobody first", () => {
  const anyone: PrizePerson[] = [{ id: "a", name: "zz A", place: 1 }];
  const orders = { players: anyone, flights: [], byScore: { gross: anyone, net: anyone }, waits: { nobody: "no order", net: "no net order" }, names: names(AB) };

  it("a prize for some of the players says only that: the card with no stroke index is not why nobody is first", () => {
    expect(prizeWaitsWords("Seniors — Best net", orders)).toBeNull();
    expect(prizeOrder("Seniors — Best net", orders).map((p) => p.place)).toEqual([null]);
  });

  it("CONTROL: a sponsor's prize keeps the field's order, so it still says why that order waits", () => {
    expect(prizeWaitsWords("Quillmere — Best net", orders)).toBe("no net order");
    expect(prizeWaitsWords("Best net", orders)).toBe("no net order");
    expect(prizeWaitsWords("Best gross", orders)).toBeNull();
  });
});
