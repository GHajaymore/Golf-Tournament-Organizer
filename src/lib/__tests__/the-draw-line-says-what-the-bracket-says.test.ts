import { describe, expect, it } from "vitest";
import { flightsDrawWords, qualifiedDrawWords } from "../domain/draw-seeding";
import { drawFace } from "../domain/rounds-rows";
import { readSource } from "./source";

/**
 * THE DRAW LINE OF ROUNDS & FORMATS SAYS WHAT THE BRACKET SAYS (QA, 20 Dec 2026). The redesigned screen said "The top 8, seeded from
 * the standings" over a knockout whose Round 1 was scored by hand, where the app puts the players in by handicap, lowest first (the
 * Golf Product Lead's ruling of 20 Dec: "Round 1 is scored by hand, so the draw is by handicap, lowest first"). The words now come
 * from the Bracket's own sentence (`qualifiedDrawWords`, asked once, by `drawMadeOn`), not a second copy.
 *
 * Worked from the ruling's table, not from the code:
 *   Round 1 scored by hand decides           "… go through. Round 1 is scored by hand, so the draw is by handicap, lowest first"
 *   nothing before the draw played yet        "… go through. No scores are in yet …, so it is by handicap for now, lowest first"
 *   a medal played                           "… go through. Seeded from qualification"
 *   the knockout is the first round           unchanged: everyone goes in
 *   the same, divided into flights            "Everyone goes in. Each flight is its own knockout, …" (sheet t of 24 Dec 2026, 2a)
 */
const read = (words: string) => words.split(String.fromCharCode(160)).join(" ");
const line = (madeOn: string, first = false, divided = false) =>
  read(drawFace({ mode: "single", label: "One bracket", first, divided, qualify: { mode: "overall", perFlight: 2, overall: 8 }, madeOn }).detail);

describe("the Draw line says what decides the draw", () => {
  it("Round 1 scored by hand: by handicap, lowest first, never the standings", () => {
    const said = line(qualifiedDrawWords({ byHand: "Round 1", played: false, anybody: true, notCounted: false }));
    expect(said).toBe("The top 8 go through. Round 1 is scored by hand, so the draw is by handicap, lowest first");
    expect(said).not.toMatch(/standings/i);
  });

  it("nothing before the draw has been played: by handicap for now", () => {
    expect(line(qualifiedDrawWords({ byHand: "", played: false, anybody: true, notCounted: false }))).toBe(
      "The top 8 go through. No scores are in yet for the rounds before the draw, so it is by handicap for now, lowest first",
    );
  });

  it("a medal that has been played: seeded from qualification, and a round by hand that does not count is said", () => {
    expect(line(qualifiedDrawWords({ byHand: "", played: true, anybody: true, notCounted: false }))).toBe("The top 8 go through. Seeded from qualification");
    expect(line(qualifiedDrawWords({ byHand: "", played: true, anybody: true, notCounted: true }))).toBe(
      "The top 8 go through. Seeded from qualification. A round scored by hand does not count towards the draw",
    );
  });

  it("control: a knockout that is the first round is not a qualified draw, and keeps its own words", () => {
    expect(line("Round 1 is scored by hand, so the draw is by handicap, lowest first.", true)).toBe("Everyone goes in, seeded in the order of the field");
  });
});

/**
 * A FIELD DIVIDED INTO FLIGHTS (golf rulings, 24 Dec 2026, batch b, row 2, and sheet t, 2a): the Bracket said "drawn by lot" of flights
 * that are by handicap because nobody has played, and the Draw line said something else of the same draw. "By lot" is true only of
 * "Evenly, at random". Off a round scored by hand, and with nothing before the knockout, the flights are by handicap for good, and
 * "seeded in order" named no order there.
 */
describe("flights: by lot, by handicap for now, by handicap, or in order", () => {
  const MEDAL = [{ id: "medal", type: "Stroke Play Round" }, { id: "cup", type: "Bracket Stage" }];
  const CUP = [{ id: "cup", type: "Bracket Stage" }];
  const said = (stages: typeof MEDAL, played: string[], criterion: string, decides: string | null = null) =>
    flightsDrawWords({ stages, roundsWithResults: new Set(played), scoredByHand: { decides } }, criterion);
  const [LOT, FOR_NOW, BY_HANDICAP, IN_ORDER] = [
    "Each flight is its own knockout, drawn by lot.",
    "Each flight is its own knockout, by handicap for now, lowest first.",
    "Each flight is its own knockout, by handicap, lowest first.",
    "Each flight is its own knockout, seeded in order.",
  ];

  it("divided evenly, at random: drawn by lot, whatever has been played", () => {
    expect([said(MEDAL, [], "random"), said(MEDAL, ["medal"], "random"), said(CUP, [], "random"), said(MEDAL, [], "random", "medal")]).toEqual([LOT, LOT, LOT, LOT]);
  });

  it("the round before the knockout not yet played: by handicap for now, never by lot", () => {
    expect(["handicap", "flights", "qualifying"].map((criterion) => said(MEDAL, [], criterion))).toEqual([FOR_NOW, FOR_NOW, FOR_NOW]);
  });

  it("the round before the knockout has been played in the app: seeded in order", () => {
    expect(said(MEDAL, ["medal"], "handicap")).toBe(IN_ORDER);
  });

  it("nothing before the knockout: by handicap, lowest first, before a tie is played and after", () => {
    expect([said(CUP, [], "handicap"), said(CUP, ["cup"], "handicap"), said(CUP, [], "flights")]).toEqual([BY_HANDICAP, BY_HANDICAP, BY_HANDICAP]);
  });

  it("a result in the knockout itself is not a qualifying round played", () => {
    expect(said(MEDAL, ["cup"], "handicap")).toBe(FOR_NOW);
  });

  it("a round scored by hand decides it: by handicap, lowest first, and never \"for now\", for the app never holds a score for it", () => {
    expect(["handicap", "flights", "qualifying"].map((criterion) => said(MEDAL, [], criterion, "medal"))).toEqual([BY_HANDICAP, BY_HANDICAP, BY_HANDICAP]);
  });

  it("the Draw line says the same after who goes through", () => {
    expect(line(said(MEDAL, [], "handicap"))).toBe("The top 8 go through. Each flight is its own knockout, by handicap for now, lowest first");
    expect(line(said(MEDAL, [], "handicap", "medal"))).toBe("The top 8 go through. Each flight is its own knockout, by handicap, lowest first");
  });

  it("nothing before the knockout, and the field is divided: everyone goes in, and then what the Bracket says of the flights", () => {
    expect([line(said(CUP, [], "handicap"), true, true), line(said(CUP, [], "random"), true, true)]).toEqual([
      "Everyone goes in. Each flight is its own knockout, by handicap, lowest first",
      "Everyone goes in. Each flight is its own knockout, drawn by lot",
    ]);
  });

  it("both screens and the plain board ask the one function, and the Bracket has no words of its own", () => {
    expect(readSource("src/lib/services/bracket-view.ts")).toContain("if (state.flights) return flightsDrawWords(state, state.flights.plan.criterion);");
    expect(readSource("src/app/(app)/leaderboard/default-board.tsx")).toContain("madeOn={state.flights ? flightsDrawWords(state, state.flights.plan.criterion) : undefined}");
    expect(readSource("src/components/boards/BracketView.tsx")).toContain("madeOn={view.madeOn}");
    expect(readSource("src/components/BracketClient.tsx")).not.toMatch(/Each flight is its own knockout/);
  });
});

describe("one sentence, one place", () => {
  it("the Bracket and the Draw line both ask drawMadeOn, the one place the sentence is put together", () => {
    expect(readSource("src/lib/services/bracket-view.ts")).toContain("madeOn: drawMadeOn(state)");
    expect(readSource("src/app/(app)/stages/page.tsx")).toContain("drawMadeOn: drawMadeOn(state)");
    expect(readSource("src/components/rounds/RoundsCard.tsx")).toContain("madeOn: p.drawMadeOn");
    // Whether the field is divided is asked where the Bracket asks it (`state.flights`), never of the groups the players are in.
    expect(readSource("src/app/(app)/stages/page.tsx")).toContain("drawDivided: !!state.flights,");
    expect(readSource("src/components/rounds/RoundsCard.tsx")).toContain("divided: p.drawDivided");
    const asked = readSource("src/lib/services/bracket-view.ts").split("qualifiedDrawWords(").length - 1;
    expect(asked, "the Bracket's sentence is put together in more than one place").toBe(1);
  });

  it("the Draw line has no seeding words of its own", () => {
    expect(readSource("src/lib/domain/rounds-rows.ts")).not.toMatch(/seeded from the standings/i);
  });
});
