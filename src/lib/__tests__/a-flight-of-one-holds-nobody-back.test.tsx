import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A FLIGHT THAT HOLDS ONE PLAYER (the Golf Product Lead's rulings of 24 Dec 2026, section 6 of the third sheet as corrected by
 * section 8 of the fourth): the places, the move and the words. What the presses do on real rows is `a-flight-of-one.audit.test.ts`'s.
 *
 * The player of a flight of one has no match to play. The app never makes her the winner; the other flights' places stand without
 * hers; her own place is kept, so nobody moves when the club records her; and a flight whose Final is still to be played holds
 * the list back exactly as it always has.
 *
 * EVERY PLACE IS WORKED BY HAND: how many finished ahead of him, plus one. In a flight of four won by the first seed that is the
 * winner, the beaten finalist, and the two beaten semi-finalists level on third; everybody in a flight above is ahead of him.
 */
const club = vi.hoisted(() => ({ sent: [] as string[], fails: null as Error | null }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} }));
/** The press may be filed with the tournament's actions or with the knockout's results: either is heard. */
const actions = vi.hoisted(() => () => {
  const sends =
    (name: string) =>
    async (...given: unknown[]) => {
      club.sent.push(`${name} ${JSON.stringify(given)}`);
      if (club.fails) throw club.fails;
      return { ok: true };
    };
  const names = ["divideIntoFlights", "clearFlights", "moveFlightPlayer", "renameFlight", "reseedFlight", "undoTieResult", "setBracketWinner", "setBracketResult", "recordWinnerWithoutAMatch", "takeBackWinnerWithoutAMatch"];
  return Object.fromEntries(names.map((name) => [name, sends(name)]));
});
vi.mock("@/app/actions/tournament", () => actions());
vi.mock("@/app/actions/knockout-results", () => actions());

import { BracketClient } from "@/components/BracketClient";
import { BracketFlights } from "@/components/BracketFlights";
import { BracketPrint } from "@/components/BracketPrint";
import { TheDraw } from "@/components/TheDraw";
import { bracketFinishOrderAll, bracketFinishOrderCombined, buildBracket, drawBrackets, drawTakesMorePlayers, flightKind, plateField, vacateTitle, type BracketView } from "@/lib/domain/bracket";
import { parseFlightPlan, planWithPlayerAdded, planWithPlayerMoved, serializeFlightPlan, type FlightPlan } from "@/lib/domain/bracket-flights";
import type { LoneChoices } from "@/lib/domain/flight-of-one";
import { myTieCard } from "@/lib/domain/knockout-play-by";
import { myTie, myTieLine } from "@/lib/domain/my-tie";
import { firstPlaceLineOf } from "@/lib/domain/prize-line";
import type { Player } from "@/lib/domain/types";
import { wordsOnThePage } from "./drawn-words";
import { act, pressable } from "./pressable";
import { phoneHasNoSignal } from "./the-press-check";

const people = (names: readonly string[]): Player[] => names.map((name, i) => ({ id: name.toLowerCase(), name: `zz-${name}`, handicap: i, seed: i + 1 }));

/** The flight at `at` (0 the first), its players in seed order; `won` lists the tie won by each, as "round-tie". */
const flight = (at: number, names: readonly string[], won: Record<string, string> = {}): BracketView =>
  buildBracket(flightKind(at), people(names), Object.fromEntries(Object.entries(won).map(([tie, who]) => [`${flightKind(at)}-${tie}`, who.toLowerCase()])));
/** Four, seeds 1 v 4 and 2 v 3: both semi-finals and the Final won by the better seed. */
const allPlayed = (names: readonly string[]) => ({ "0-0": names[0], "0-1": names[1], "1-0": names[0] });
const finalOpen = (names: readonly string[]) => ({ "0-0": names[0], "0-1": names[1] });

const read = (places: ReadonlyArray<{ name: string; rank: number }>) => places.map((p) => `${p.rank} ${p.name.replace("zz-", "")}`).sort();

const ONE = ["Dee"];
const FOUR = ["Eve", "Fay", "Gil", "Hal"];
const OTHER_FOUR = ["Ann", "Ben", "Cal", "Gus"];

describe("the places of the other flights", () => {
  it("the first flight holds one and nobody is recorded: the second flight's four are 2nd, 3rd and two level on 4th", () => {
    expect(read(bracketFinishOrderAll([flight(0, ONE), flight(1, FOUR, allPlayed(FOUR))]))).toEqual(["2 Eve", "3 Fay", "4 Gil", "4 Hal"]);
  });

  it("she is recorded: she is 1st and nobody else has moved; taken back, the four are where they were", () => {
    const four = flight(1, FOUR, allPlayed(FOUR));
    expect(read(bracketFinishOrderAll([flight(0, ONE, { "0-0": "Dee" }), four]))).toEqual(["1 Dee", "2 Eve", "3 Fay", "4 Gil", "4 Hal"]);
    expect(read(bracketFinishOrderAll([flight(0, ONE), four])), "taken back").toEqual(["2 Eve", "3 Fay", "4 Gil", "4 Hal"]);
  });

  it("three flights, hers first, the second still out: the third flight's places start after her and the four above it", () => {
    expect(read(bracketFinishOrderAll([flight(0, ONE), flight(1, OTHER_FOUR, finalOpen(OTHER_FOUR)), flight(2, FOUR, allPlayed(FOUR))]))).toEqual(["6 Eve", "7 Fay", "8 Gil", "8 Hal"]);
  });

  it("CONTROL three flights, hers in the middle: 5th is kept for her, recorded or not", () => {
    const [above, below] = [flight(0, OTHER_FOUR, allPlayed(OTHER_FOUR)), flight(2, FOUR, allPlayed(FOUR))];
    const others = ["1 Ann", "2 Ben", "3 Cal", "3 Gus", "6 Eve", "7 Fay", "8 Gil", "8 Hal"];
    expect(read(bracketFinishOrderAll([above, flight(1, ONE), below]))).toEqual(others);
    expect(read(bracketFinishOrderAll([above, flight(1, ONE, { "0-0": "Dee" }), below]))).toEqual([...others, "5 Dee"].sort());
  });

  it("CONTROL three flights, hers last: 9th once she is recorded, and no place before", () => {
    const above = [flight(0, OTHER_FOUR, allPlayed(OTHER_FOUR)), flight(1, FOUR, allPlayed(FOUR))];
    const others = ["1 Ann", "2 Ben", "3 Cal", "3 Gus", "5 Eve", "6 Fay", "7 Gil", "7 Hal"];
    expect(read(bracketFinishOrderAll([...above, flight(2, ONE)]))).toEqual(others);
    expect(read(bracketFinishOrderAll([...above, flight(2, ONE, { "0-0": "Dee" })]))).toEqual([...others, "9 Dee"].sort());
  });

  it("the first two flights hold one each: the third flight's winner is 3rd", () => {
    expect(read(bracketFinishOrderAll([flight(0, ONE), flight(1, ["Ida"]), flight(2, FOUR, allPlayed(FOUR))]))).toEqual(["3 Eve", "4 Fay", "5 Gil", "5 Hal"]);
  });

  it("the first flight holds nobody, all of them cut: it has no place to keep, so the next flight starts at 1st", () => {
    expect(read(bracketFinishOrderAll([flight(0, []), flight(1, FOUR, allPlayed(FOUR))]))).toEqual(["1 Eve", "2 Fay", "3 Gil", "3 Hal"]);
  });

  it("CONTROL a first flight of four, or of two, with its Final unplayed still holds the whole list back", () => {
    const below = flight(1, FOUR, allPlayed(FOUR));
    expect(bracketFinishOrderAll([flight(0, OTHER_FOUR, finalOpen(OTHER_FOUR)), below])).toEqual([]);
    expect(bracketFinishOrderAll([flight(0, ["Ann", "Ben"]), below])).toEqual([]);
  });
});

describe("Two flights by number: half the qualifiers each, so two make 1 and 1 and three make 2 and 1", () => {
  const halves = (names: readonly string[], main: Record<string, string>, second: Record<string, string>) => {
    const drawn = drawBrackets(people(names), "split");
    return read(bracketFinishOrderCombined(buildBracket("winners", drawn.main, main), buildBracket("consolation", drawn.second, second)));
  };

  it("one each: nobody has a place until the club records one, and either may be recorded first", () => {
    expect(halves(["Ann", "Ben"], {}, {}), "CONTROL: nobody is placed by the app").toEqual([]);
    expect(halves(["Ann", "Ben"], {}, { "consolation-0-0": "ben" }), "Flight A's 1st is kept for Ann").toEqual(["2 Ben"]);
    expect(halves(["Ann", "Ben"], { "winners-0-0": "ann" }, { "consolation-0-0": "ben" })).toEqual(["1 Ann", "2 Ben"]);
  });

  // Who is in it: the cards of the rounds before it, until the last of them is closed; and where there is none, the entries, until the launch.
  const CLOSED = "2026-12-24T12:00:00.000Z";
  const FIELDS: Array<{ what: string; rounds: Array<string | null>; status: string; more: boolean }> = [
    { what: "its medal is open, launched", rounds: [null], status: "live", more: true },
    { what: "its medal is open, not launched", rounds: [null], status: "draft", more: true },
    { what: "the first of two rounds is still open", rounds: [null, CLOSED], status: "live", more: true },
    { what: "its medal is closed, launched", rounds: [CLOSED], status: "live", more: false },
    { what: "its medal is closed, not launched", rounds: [CLOSED], status: "draft", more: false },
    { what: "no round before it, not launched", rounds: [], status: "draft", more: true },
    { what: "no round before it, launched", rounds: [], status: "live", more: false },
  ];
  it.each(FIELDS)("somebody may still come into the draw: $what: $more", ({ rounds, status, more }) => {
    const before = rounds.map((closedAt) => ({ type: "Stroke Play Round", closedAt }));
    expect(drawTakesMorePlayers({ status }, [...before, { type: "Bracket Stage", closedAt: null }])).toBe(more);
  });

  it("CONTROL two and one: the Final's two, and the one of Flight B only when recorded", () => {
    expect(halves(["Ann", "Ben", "Cal"], { "winners-0-0": "ann" }, {})).toEqual(["1 Ann", "2 Ben"]);
    expect(halves(["Ann", "Ben", "Cal"], { "winners-0-0": "ann" }, { "consolation-0-0": "cal" })).toEqual(["1 Ann", "2 Ben", "3 Cal"]);
    expect(halves(["Ann", "Ben", "Cal"], {}, { "consolation-0-0": "cal" }), "Flight A's Final is still to be played").toEqual([]);
  });
});

describe("a plate is not a flight", () => {
  const field = people(OTHER_FOUR);
  /** The plate as the main draw's first round leaves it: a place for each first-round tie, waiting until its loser is known. */
  const plateOf = (won: Record<string, string>) => {
    const main = buildBracket("winners", field, won);
    return { main, plate: buildBracket("consolation", plateField(main, new Map(field.map((p) => [p.id, p]))), {}) };
  };

  it("CONTROL one loser in it so far, the main draw still on: nobody has a place", () => {
    const { main, plate } = plateOf({ "winners-0-0": "ann" });
    expect(bracketFinishOrderCombined(main, plate)).toEqual([]);
  });

  it("CONTROL the main draw finished: its own four places, and the plate adds nobody", () => {
    const { main, plate } = plateOf({ "winners-0-0": "ann", "winners-0-1": "ben", "winners-1-0": "ann" });
    expect(read(bracketFinishOrderCombined(main, plate))).toEqual(["1 Ann", "2 Ben", "3 Cal", "3 Gus"]);
  });
});

describe("moving the last player out of a flight", () => {
  const ids = (names: readonly string[]) => names.map((n) => n.toLowerCase());
  /** As the app keeps it: a flight left short by a cut made again carries the mark. */
  const namedPlan = (names: readonly string[], ...flights: ReadonlyArray<readonly string[]>): FlightPlan =>
    parseFlightPlan(
      JSON.stringify({ v: 2, criterion: "handicap", flights: flights.map((f, i) => ({ name: names[i], playerIds: ids(f), ...(f.length < 2 ? { cutShort: true } : {}) })) }),
    )!;
  const planOf = (...flights: ReadonlyArray<readonly string[]>): FlightPlan => namedPlan(["Flight A", "Flight B", "Flight C"], ...flights);

  it("she joins the other flight as its last seed, and the division can still be read back", () => {
    const moved = planWithPlayerMoved(planOf(OTHER_FOUR, ONE), "dee", 0);
    expect(moved.ok ? "" : moved.error, "the move is taken").toBe("");
    const kept = parseFlightPlan(serializeFlightPlan((moved as { plan: FlightPlan }).plan));
    expect(kept, "a plan that cannot be read back is no division at all").not.toBeNull();
    expect(kept!.brackets[0].playerIds).toEqual(ids([...OTHER_FOUR, "Dee"]));
    expect(kept!.brackets.filter((b) => b.playerIds.length > 0)).toHaveLength(1);
  });

  it("out of the middle of three: the third flight is still the third, because its results are filed under that number", () => {
    const moved = planWithPlayerMoved(planOf(OTHER_FOUR, ONE, FOUR), "dee", 2);
    expect(moved.ok ? "" : moved.error, "the move is taken").toBe("");
    const kept = parseFlightPlan(serializeFlightPlan((moved as { plan: FlightPlan }).plan));
    expect(kept?.brackets.findIndex((b) => b.playerIds.includes("eve"))).toBe(2);
    expect(kept?.brackets[2].playerIds).toEqual(ids([...FOUR, "Dee"]));
  });

  it("CONTROL a flight of two is not left with one, and a flight of three may be left with two", () => {
    expect(planWithPlayerMoved(planOf(OTHER_FOUR, ["Eve", "Fay"]), "eve", 0)).toEqual({ ok: false, error: "Flight B would be left with one player, who would have nobody to play." });
    expect(planWithPlayerMoved(planOf(OTHER_FOUR, ["Eve", "Fay", "Gil"]), "eve", 0).ok).toBe(true);
  });

  const GONE = "Flight B has nobody in it any more. Choose another flight, or make the flights again.";
  it("H20: nobody is moved into a flight that has gone, nor a late entry put in it", () => {
    const plan = planOf(OTHER_FOUR, [], FOUR);
    expect(planWithPlayerMoved(plan, "hal", 1)).toEqual({ ok: false, error: GONE });
    expect(planWithPlayerAdded(plan, "ida", 1)).toEqual({ ok: false, error: GONE });
    const championship = namedPlan(["Championship flight", "First flight"], [], FOUR);
    expect(planWithPlayerAdded(championship, "ida", 0)).toEqual({ ok: false, error: GONE.replace("Flight B", "The Championship flight") });
  });

  it("CONTROL a flight that still holds one takes another player: she has somebody to play", () => {
    const joined = planWithPlayerMoved(planOf(OTHER_FOUR, ONE), "gus", 1);
    expect(joined.ok && joined.plan.brackets.map((b) => b.playerIds)).toEqual([ids(["Ann", "Ben", "Cal"]), ids(["Dee", "Gus"])]);
    expect(planWithPlayerAdded(planOf(OTHER_FOUR, ONE), "ida", 1).ok).toBe(true);
  });
});

describe("the words", () => {
  const ALONE = "zz-Dee is the only player in Flight B. No match to play.";
  const HERS = "You are the only player in Flight B, so you have no match to play. The club will tell you what happens next.";
  const text = wordsOnThePage;
  const B = { label: "Flight B", view: flight(1, ONE) };
  const A = { label: "Flight A", view: flight(0, OTHER_FOUR) };

  // Her tab and her sheet are EMPTY without it (a bye is not drawn), so the sentence is asked for, never only that no bye is printed.
  it("FO-1: the draw says it, where it would otherwise show nothing", () => {
    const shown = text(renderToStaticMarkup(<BracketClient winners={A.view} consolation={B.view} draws={[B, A]} seeded={[true, true]} readOnly />));
    expect(shown).toContain(ALONE);
  });

  /** Golf ruling, 24 Dec 2026, batch b, row 2. No draw here is seeded, which the Bracket used to read as "drawn by lot". */
  it("over the flights stands what they are drawn on, as it is handed in, on the board of a straight knockout too", () => {
    const madeOn = "Each flight is its own knockout, by handicap for now, lowest first.";
    for (const straight of [false, true]) {
      const shown = text(renderToStaticMarkup(<BracketClient winners={A.view} consolation={B.view} draws={[A, B]} seeded={[false, false]} madeOn={madeOn} straight={straight} readOnly />));
      expect(shown).toContain(madeOn);
      expect(shown).not.toMatch(/Each flight is its own knockout, (?:drawn|seeded)/);
    }
  });

  it("the printed sheet says it too", () => {
    // `label` is asked for by this row: the sheet has only a title today, and the sentence names the flight.
    const sheet = { view: B.view, results: {}, title: "zz Cup: Flight B", printedOn: "", seeded: true, label: "Flight B" };
    expect(text(renderToStaticMarkup(<BracketPrint {...sheet} />))).toContain(ALONE);
  });

  it("CONTROL a flight of four says nothing of the kind", () => {
    const shown = text(renderToStaticMarkup(<BracketClient winners={A.view} consolation={B.view} draws={[A, B]} seeded={[true, true]} readOnly />));
    expect(shown).toContain("zz-Ann");
    expect(shown).not.toContain("only player");
  });

  it("CONTROL nor does a plate with one loser in it", () => {
    const field = people(OTHER_FOUR);
    const main = buildBracket("winners", field, { "winners-0-0": "ann" });
    const plate = buildBracket("consolation", plateField(main, new Map(field.map((p) => [p.id, p]))), {});
    const shown = text(renderToStaticMarkup(<BracketClient winners={plate} consolation={main} mainLabel="Plate" secondLabel="Main draw" seeded={[false, true]} readOnly />));
    expect(shown).not.toContain("only player");
  });

  it("her own line says she has no match, and does not promise an opponent", () => {
    const mine = myTie([A, B], "dee");
    expect(mine && myTieLine(mine)).toBe(HERS);
  });

  /** Her card as the player's board draws it, the Final to be played by the 14th and the club's day the 20th. */
  const cardOf = (draws: Array<{ label: string; view: BracketView }>, playerId: string) =>
    myTieCard({ draws, playerId, results: {}, dates: { 0: "2026-11-14", 1: "2026-11-07" }, today: "2026-11-20", locale: "en-GB", net: true, playing: () => 9 });

  it("H22: her card says that and nothing else: no opponent, no title to win, no strokes and no day to play by", () => {
    expect(cardOf([A, B], "dee")).toMatchObject({ line: HERS, intoThePlate: "", strokes: "", playBy: null, next: "" });
  });

  it("CONTROL a player with a Final to play is told whom, by when, and what it is for", () => {
    const final = { label: "Flight B", view: flight(1, ["Dee", "Eve"]) };
    expect(cardOf([A, final], "dee")).toMatchObject({ line: "Final (Flight B) v zz-Eve", next: "Win, and you are the champion.", playBy: { iso: "2026-11-14", overdue: true } });
  });

  /**
   * L4 of the review: once the committee has recorded her, no surface goes on saying she has no match. The words are the ruling's for
   * a win recorded, the ones the panel says already.
   */
  describe("once she is recorded", () => {
    const WON = "zz-Dee won Flight B without a match.";
    const won = flight(1, ONE, { "0-0": "Dee" });
    /** The secretary's draw, the printed sheet and the players' board, told who has left the tournament. */
    const surfaces = (view: BracketView, hasLeft: string[]) => {
      const reader = { hasLeft, staff: true };
      return {
        draw: text(renderToStaticMarkup(<BracketClient winners={view} consolation={A.view} draws={[{ label: "Flight B", view }, A]} seeded={[true, true]} hasLeft={hasLeft} staff readOnly />)),
        sheet: text(renderToStaticMarkup(<BracketPrint view={view} results={{}} title="zz Cup: Flight B" printedOn="" seeded label="Flight B" flight={reader} />)),
        board: text(renderToStaticMarkup(<TheDraw draws={[A, { label: "Flight B", view }].map((d) => ({ ...d, seeded: true, flight: { hasLeft, staff: false } }))} results={{}} />)),
      };
    };
    const on = (shown: ReturnType<typeof surfaces>, words: string) => Object.fromEntries(Object.entries(shown).map(([where, said]) => [where, said.includes(words)]));
    const [EVERYWHERE, NOWHERE] = [true, false].map((is) => ({ draw: is, sheet: is, board: is }));

    it.each([
      { and: "is still in the tournament", hasLeft: [] as string[] },
      { and: "withdrew afterwards, which takes no win from her", hasLeft: ["dee"] },
    ])("L4: the draw, the sheet and the board say she won, and not that she has no match: she $and", ({ hasLeft }) => {
      const shown = surfaces(won, hasLeft);
      expect({ won: on(shown, WON), alone: on(shown, "only player"), noMatch: on(shown, "No match to play") }).toEqual({ won: EVERYWHERE, alone: NOWHERE, noMatch: NOWHERE });
    });

    it("CONTROL recorded and then disqualified: staff read that she has left and the flight has no winner, players that it has no match, and nobody that she won", () => {
      const shown = surfaces(vacateTitle(won, new Set(["dee"])), ["dee"]);
      expect(on(shown, "zz-Dee was the only player in Flight B and has left the tournament. Flight B has no winner.")).toEqual({ draw: true, sheet: true, board: false });
      expect({ players: shown.board.includes("No match to play in Flight B."), won: on(shown, WON) }).toEqual({ players: true, won: NOWHERE });
    });

    it("CONTROL nobody recorded: they say she has no match", () => {
      expect(on(surfaces(B.view, []), ALONE)).toEqual(EVERYWHERE);
    });
  });

  /** "The" before a name that ends in "flight"; none before "Flight B", nor before a name the club chose. */
  it.each([
    { label: "Championship flight", inWords: "the Championship flight" },
    { label: "First flight", inWords: "the First flight" },
    { label: "Seniors", inWords: "Seniors" },
  ])("H21: $label is $inWords on the draw, on the sheet and on her own line", ({ label, inWords }) => {
    const alone = `zz-Dee is the only player in ${inWords}. No match to play.`;
    const hers = { label, view: flight(0, ONE) };
    const below = { label: "Flight B", view: flight(1, FOUR) };
    expect(text(renderToStaticMarkup(<BracketClient winners={hers.view} consolation={below.view} draws={[hers, below]} seeded={[true, true]} readOnly />))).toContain(alone);
    const sheet = { view: hers.view, results: {}, title: `zz Cup: ${label}`, printedOn: "", seeded: true, label };
    expect(text(renderToStaticMarkup(<BracketPrint {...sheet} />))).toContain(alone);
    expect(myTieLine(myTie([hers, below], "dee")!)).toBe(`You are the only player in ${inWords}, so you have no match to play. The club will tell you what happens next.`);
  });
});

/**
 * WHICH PRIZE LINES ARE FOR 1ST (Golf, 24 Dec 2026: "If the words do not say, leave it"). Recording her asks these again and no others, so
 * a word the app does not know leaves the line with whoever holds it. Read by hand: the flight's name out first, then every word left.
 */
describe("a prize line for 1st says so, and says nothing else", () => {
  const forFirst = (line: string, flights: string[]) => firstPlaceLineOf(line, flights);
  const AB = ["Flight A", "Flight B"];

  it.each(["Winner", "1st place", "First prize", "Overall champion", "Club champion", "Tournament winner", "Winner's prize", "Champion of the event"])("the tournament's own: %s", (line) => {
    expect(forFirst(line, AB)).toEqual({ flight: null });
  });

  it.each(["Flight B — Winner", "Winner in Flight B", "Flight B - 1st prize", "Champion (Flight B)", "flight b: first place"])("Flight B's: %s", (line) => {
    expect(forFirst(line, AB)).toEqual({ flight: "Flight B" });
  });

  it.each([
    "Ladies winner",
    "Seniors champion",
    "Best guest winner",
    "Nearest the line winner",
    "Longest drive winner",
    "Twos winner",
    "Flight C — Winner",
    "Flight A and Flight B — Winner",
    "Gross winner",
    "Net — 1st",
    "Round 1 — Winner",
    "Week 3 winner",
    "Winner of the back nine",
    "Runner-up",
    "2nd prize",
    "Overall prize",
    "The committee's choice",
    // A flight, and not which one.
    "Flight winner",
    "Flight winners",
    "First flight prize",
    "First flight trophy",
    // Another cup the club plays for, or a flight of that name that has gone.
    "Cup winner",
    "Winner's trophy",
  ])("not for 1st, or it does not say: %s", (line) => {
    expect(forFirst(line, AB)).toBeNull();
  });

  // A flight may be called by one of the very words, or by a word that is not on the list. Its name is never one of the words read.
  it.each([
    { line: "First flight — Winner", flight: "First flight" },
    { line: "First flight — Trophy", flight: null },
    { line: "Championship — 1st prize", flight: "Championship" },
    { line: "Championship flight — Winner", flight: "Championship" },
    { line: "Championship — Prize", flight: null },
  ])("flights called First flight and Championship: $line", ({ line, flight }) => {
    expect(forFirst(line, ["First flight", "Championship"])).toEqual(flight === null ? null : { flight });
  });

  /** Golf's table of 24 Dec 2026, row by row, in a tournament of three flights called Flight A, Flight B and Championship. */
  const OF_THE_TABLE: ReadonlyArray<{ right: string; for1st: { flight: string | null } | null; lines: readonly string[] }> = [
    // "Champion of champions" is every word on the list, so it reads as 1st: accepted, and written here so it is known.
    { right: "the tournament's 1st", for1st: { flight: null }, lines: ["Winner", "1st place", "First prize", "Overall winner", "Club champion", "Tournament champion", "Champion of champions"] },
    { right: "Flight B's 1st", for1st: { flight: "Flight B" }, lines: ["Flight B winner", "Flight B — 1st"] },
    { right: "the Championship flight's 1st", for1st: { flight: "Championship" }, lines: ["Championship winner"] },
    { right: "left: a flight, and none of ours", for1st: null, lines: ["Flight winners", "Winner of the flight", "Flight C winner"] },
    { right: "left: the thing given", for1st: null, lines: ["Cup winner", "Trophy winner", "Title winner", "Captain's Cup winner"] },
    { right: "left: somebody else's first", for1st: null, lines: ["Ladies champion", "Senior winner", "Net winner", "Plate winner", "Winner's guest"] },
    { right: "left: not 1st place", for1st: null, lines: ["First runner-up", "Runner-up", "2nd", "First round winner"] },
  ];
  it.each(OF_THE_TABLE.flatMap(({ lines, ...row }) => lines.map((line) => ({ line, ...row }))))("$line: $right", ({ line, for1st }) => {
    expect(forFirst(line, ["Flight A", "Flight B", "Championship"])).toEqual(for1st);
  });
});

describe("the flights panel", () => {
  type Props = ComponentProps<typeof BracketFlights>;
  const summary = (name: string, key: string, ...who: string[]) => ({ name, key, size: 4, byes: 0, rounds: 2, players: who.map((w) => ({ id: w.toLowerCase(), name: `zz-${w}`, index: "" })) });
  /** Her flight as the server hands it over: with what the committee may do about it, which the panel never works out for itself. */
  const alone = (name: string, key: string, choices: LoneChoices = "move") => ({ ...summary(name, key, ...ONE), choices });
  const panel = (over: Partial<Props> = {}) => (
    <BracketFlights
      fieldSize={5} criteria={[]} shapes={[]} criterion="handicap" again={{ press: "start", criterion: "handicap", counts: [] }}
      flights={[summary("Flight A", "winners-0-0", ...OTHER_FOUR), alone("Flight B", "consolation-0-0")]}
      unplaced={[]} madeTheCut={false} cutOut={[]} published={false} departed={[]} lockBy={null} readOnly={false} finished={false} {...over}
    />
  );
  /** Once a tie has a result. */
  const FIXED: Partial<Props> = { lockBy: "results", flights: [summary("Flight A", "winners-0-0", ...OTHER_FOUR), alone("Flight B", "consolation-0-0", "record")] };
  const NOW = "Flight B has one player, zz-Dee, so there is no match to play.";
  const BEFORE = `${NOW} Move zz-Dee to another flight, or record zz-Dee as the winner of Flight B.`;
  const AFTER = `${NOW} Record zz-Dee as the winner of Flight B, or leave the flight with no winner.`;
  const CONFIRM = "zz-Dee wins Flight B without a match. The flights cannot be changed after this, unless you take it back.";

  let screen: Awaited<ReturnType<typeof pressable>>;
  const times = (words: string) => screen.box.textContent.split(words).length - 1;
  const recordPresses = () => screen.box.all().filter((n) => n.nodeName === "BUTTON" && n.textContent.trim() === "Record zz-Dee as the winner").length;
  beforeEach(() => {
    club.sent.length = 0;
    club.fails = null;
  });
  afterEach(() => screen.close());

  it("before any result: move her, or record her, each said once", async () => {
    screen = await pressable(panel());
    expect([times(BEFORE), times(AFTER), recordPresses()]).toEqual([1, 0, 1]);
  });

  it("once a tie has a result the move is not named, and the press is still there", async () => {
    screen = await pressable(panel(FIXED));
    expect([times(BEFORE), times(AFTER), recordPresses()]).toEqual([0, 1, 1]);
  });

  it("one press and one confirm record her: nothing is sent by the first", async () => {
    screen = await pressable(panel());
    expect(recordPresses(), "there is a press that records her").toBe(1);
    screen.press(screen.button(/Record zz-Dee as the winner$/));
    expect([times(CONFIRM), club.sent]).toEqual([1, []]);
    screen.press(screen.button(/Record zz-Dee as the winner$/));
    await act(() => new Promise<void>((r) => void setTimeout(r, 0)));
    expect(club.sent).toHaveLength(1);
    expect(club.sent[0]).toMatch(/^recordWinnerWithoutAMatch \[.*"dee".*\]$/);
  });

  it.each([
    { press: "Record zz-Dee as the winner", recorded: false, not: "Not recorded" },
    { press: "Take back zz-Dee's win", recorded: true, not: "Not taken back" },
  ])("$press, with no signal: \"$not\" is said there once, with the reason and what to do", async ({ press, recorded, not }) => {
    const hers = { ...alone("Flight B", "consolation-0-0", "record"), recorded };
    screen = await pressable(panel({ ...FIXED, flights: [summary("Flight A", "winners-0-0", ...OTHER_FOUR), hers] }));
    phoneHasNoSignal();
    club.fails = new TypeError("Failed to fetch");
    for (let i = 0; i < 2; i += 1) screen.press(screen.button(new RegExp(`${press}$`)));
    await act(() => new Promise<void>((r) => void setTimeout(r, 0)));
    expect(club.sent, "SET-UP: it was pressed, and asked first").toHaveLength(1);
    expect(times(`${not}, because there is no signal. Press it again when the signal is back.`)).toBe(1);
  });

  // As for the only player left in the whole knockout, whom the door does not record: what may be done is the server's to say.
  it("a flight of one the server says nothing of: no sentence and no press", async () => {
    screen = await pressable(panel({ flights: [summary("Flight A", "winners-0-0"), summary("Flight B", "consolation-0-0", ...ONE)] }));
    expect(times("zz-Dee"), "SET-UP: she is on the panel").toBeGreaterThan(0);
    expect([times("there is no match to play"), recordPresses()]).toEqual([0, 0]);
  });

  it("H21: the Championship flight is said with \"the\", at the start of a sentence too, on the panel and in the confirm", async () => {
    const flights = (choices: LoneChoices) => [alone("Championship flight", "winners-0-0", choices), summary("First flight", "consolation-0-0", ...FOUR)];
    const has = "The Championship flight has one player, zz-Dee, so there is no match to play.";
    screen = await pressable(panel({ flights: flights("move") }));
    expect(times(`${has} Move zz-Dee to another flight, or record zz-Dee as the winner of the Championship flight.`)).toBe(1);
    screen.press(screen.button(/Record zz-Dee as the winner$/));
    expect(times("zz-Dee wins the Championship flight without a match. The flights cannot be changed after this, unless you take it back.")).toBe(1);
    screen.show(panel({ flights: flights("record"), lockBy: "results" }));
    expect(times(`${has} Record zz-Dee as the winner of the Championship flight, or leave the flight with no winner.`)).toBe(1);
  });

  it("H21: a name the club chose takes none", async () => {
    screen = await pressable(panel({ flights: [alone("Ladies", "winners-0-0"), summary("Seniors", "consolation-0-0", ...FOUR)] }));
    expect(times("Ladies has one player, zz-Dee, so there is no match to play. Move zz-Dee to another flight, or record zz-Dee as the winner of Ladies.")).toBe(1);
  });

  it("CONTROL two flights of players who all have a match: no sentence and no press", async () => {
    screen = await pressable(panel({ flights: [summary("Flight A", "winners-0-0", ...OTHER_FOUR), summary("Flight B", "consolation-0-0", "Eve", "Fay")] }));
    expect([times("there is no match to play"), times("Record ")]).toEqual([0, 0]);
  });

  it("CONTROL a completed tournament offers no press", async () => {
    screen = await pressable(panel({ finished: true, lockBy: "completed" }));
    expect(recordPresses()).toBe(0);
  });
});
