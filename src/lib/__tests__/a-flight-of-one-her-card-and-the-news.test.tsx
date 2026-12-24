import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A FLIGHT OF ONE: HER CARD, THE ANSWER OF THE MOVE, AND THE PUBLIC BOARD'S NEWS, AS THEY ARE DRAWN (the Golf Product Lead's eighth
 * sheet, 24 Dec 2026, rows H28, H30 and H32). Written from the sheet before the cures were seen, by somebody who does not build them.
 * What the presses do on real rows is `a-flight-of-one-her-prizes-and-the-news.audit.test.ts`'s.
 *
 * Every word is the sheet's and is written out here. None is asked of the module that says it, which would agree with itself.
 */
/** What the club answers the Move with. */
const club = vi.hoisted(() => ({ sent: [] as string[], said: "" }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} }));
const actions = vi.hoisted(() => () => {
  const sends =
    (name: string) =>
    async (...given: unknown[]) => {
      club.sent.push(`${name} ${JSON.stringify(given)}`);
      return name === "moveFlightPlayer" && club.said ? { ok: true, said: club.said } : { ok: true };
    };
  const names = ["divideIntoFlights", "clearFlights", "moveFlightPlayer", "renameFlight", "reseedFlight", "undoTieResult", "setBracketWinner", "setBracketResult", "recordWinnerWithoutAMatch", "takeBackWinnerWithoutAMatch"];
  return Object.fromEntries(names.map((name) => [name, sends(name)]));
});
vi.mock("@/app/actions/tournament", () => actions());
vi.mock("@/app/actions/knockout-results", () => actions());

import { BracketFlights } from "@/components/BracketFlights";
import { KnockoutNews } from "@/components/KnockoutNews";
import { MyKnockoutTie } from "@/components/MyKnockoutTie";
import { buildBracket, flightKind, vacateTitle, type BracketView } from "@/lib/domain/bracket";
import { myTieCard } from "@/lib/domain/knockout-play-by";
import { myTie, myTieLine } from "@/lib/domain/my-tie";
import type { Player } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

type Draws = Array<{ label: string; view: BracketView }>;
type News = ComponentProps<typeof KnockoutNews>["news"];
const text = (html: string) => html.replace(/<!--[^>]*-->/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

/**
 * THE ONE PLACE TO POINT AT WHAT THE BUILDER CHOSE. A name or a prop the cures may have given differently is reached from here and from
 * nowhere below. Each answers in the words a person reads.
 */
const APP = {
  /** Her line on Today, as `me/page.tsx` prints it; "" where she has none. */
  today: (draws: Draws, playerId: string): string => {
    const tie = myTie(draws, playerId);
    return tie ? myTieLine(tie) : "";
  },
  /** Her card at the top of the Board, all of it; "" where she has none. The Final is to be played by the 14th and the club's day is the 20th. */
  board: (draws: Draws, playerId: string): string => {
    const card = myTieCard({ draws, playerId, results: {}, dates: { 0: "2026-11-14", 1: "2026-11-07" }, today: "2026-11-20", locale: "en-GB", net: true, playing: () => 9 });
    return card ? text(renderToStaticMarkup(<MyKnockoutTie {...card} />)) : "";
  },
  /** The news the public board opens on. Told that the tournament is completed both ways the news could be, so that either is heard. */
  news: (news: News, completed: boolean): string => {
    const props = { news: { ...news, completed }, completed };
    return text(renderToStaticMarkup(<KnockoutNews {...props} />));
  },
};

const people = (names: readonly string[]): Player[] => names.map((name, i) => ({ id: name.toLowerCase(), name: `zz-${name}`, handicap: i, seed: i + 1 }));
/** The flight at `at` (0 the first), its players in seed order; `won` lists the tie won by each, as "round-tie". */
const flight = (at: number, names: readonly string[], won: Record<string, string> = {}): BracketView =>
  buildBracket(flightKind(at), people(names), Object.fromEntries(Object.entries(won).map(([tie, who]) => [`${flightKind(at)}-${tie}`, who.toLowerCase()])));

const ONE = ["Dee"];
const FOUR = ["Eve", "Fay", "Gil", "Hal"];
const A: Draws[number] = { label: "Flight A", view: flight(0, FOUR) };

describe("1. her own card once she is recorded", () => {
  const recorded = flight(1, ONE, { "0-0": "Dee" });
  const both = (line: string) => ({ today: line, board: `Your knockout ${line}` });
  const reads = (draws: Draws, playerId: string) => ({ today: APP.today(draws, playerId), board: APP.board(draws, playerId) });

  // The whole of each is asked for, so neither says Champion, nor a day to play by, nor whom she plays next, nor that she has no match.
  it("H28: Today and the Board say she won her flight without a match, and nothing else", () => {
    expect(reads([A, { label: "Flight B", view: recorded }], "dee")).toEqual(both("You won Flight B without a match."));
  });

  it.each([
    { label: "Championship flight", inWords: "the Championship flight" },
    { label: "First flight", inWords: "the First flight" },
    { label: "Seniors", inWords: "Seniors" },
  ])("H28b: $label is $inWords in it", ({ label, inWords }) => {
    const hers = { label, view: flight(0, ONE, { "0-0": "Dee" }) };
    expect(reads([hers, { label: "Flight B", view: flight(1, FOUR) }], "dee")).toEqual(both(`You won ${inWords} without a match.`));
  });

  it("H28 CONTROL: nobody recorded, or her record taken back: she is the only player in it", () => {
    const alone = "You are the only player in Flight B, so you have no match to play. The club will tell you what happens next.";
    expect(reads([A, { label: "Flight B", view: flight(1, ONE) }], "dee")).toEqual(both(alone));
  });

  it("H28c CONTROL: the winner of a Final that was played is the champion of her flight", () => {
    const played = { label: "Flight A", view: flight(0, FOUR, { "0-0": "Eve", "0-1": "Fay", "1-0": "Eve" }) };
    expect(reads([played, { label: "Flight B", view: recorded }], "eve")).toEqual(both("Champion (Flight A)"));
  });

  it("H28c CONTROL: so is one of two whose opponent gave her a walkover: hers was a flight of two", () => {
    expect(reads([A, { label: "Flight B", view: flight(1, ["Dee", "Ida"], { "0-0": "Dee" }) }], "dee")).toEqual(both("Champion (Flight B)"));
  });

  it("H28d CONTROL: recorded and then disqualified: no line of hers", () => {
    expect(reads([A, { label: "Flight B", view: vacateTitle(recorded, new Set(["dee"])) }], "dee")).toEqual({ today: "", board: "" });
  });
});

describe("3. what the Move did to her flight's prize lines is said on the panel", () => {
  type Props = ComponentProps<typeof BracketFlights>;
  const OTHER_FOUR = ["Ann", "Ben", "Cal", "Gus"];
  const summary = (name: string, key: string, ...who: string[]) => ({ name, key, size: 4, byes: 0, rounds: 2, players: who.map((w) => ({ id: w.toLowerCase(), name: `zz-${w}`, index: "" })) });
  const panel = (flights: Props["flights"]) => (
    <BracketFlights
      fieldSize={5} criteria={[]} shapes={[]} criterion="handicap" again={{ press: "start", criterion: "handicap", counts: [] }} flights={flights}
      unplaced={[]} madeTheCut={false} cutOut={[]} published={false} departed={[]} lockBy={null} readOnly={false} finished={false}
    />
  );
  let screen: Awaited<ReturnType<typeof pressable>> | null = null;
  afterEach(() => {
    screen?.close();
    screen = null;
    club.sent.length = 0;
    club.said = "";
  });
  /** Dee is chosen, Move is pressed, and the page is drawn again with her in Flight A and nobody in Flight B. */
  const moved = async () => {
    const on = await pressable(panel([summary("Flight A", "winners-0-0", ...OTHER_FOUR), summary("Flight B", "consolation-0-0", ...ONE)]));
    screen = on;
    on.fire(on.find("the player to move", (n) => n.nodeName === "SELECT" && n.getAttribute("aria-label") === "Move or add a player"), "onChange", { target: { value: "dee" } });
    on.press(on.button("Move"));
    await act(() => new Promise<void>((r) => void setTimeout(r, 0)));
    expect(club.sent, "SET-UP: she is moved to the first flight").toEqual(['moveFlightPlayer ["dee",0]']);
    on.show(panel([summary("Flight A", "winners-0-0", ...OTHER_FOUR, ...ONE), summary("Flight B", "consolation-0-0")]));
    return on;
  };

  it("H30: the club's answer is on the panel once, and is still there when the page is drawn again without her flight", async () => {
    club.said = "Flight B has gone, and its prize with it: “Flight B — Winner”.";
    const on = await moved();
    expect(on.text().split(club.said).length - 1).toBe(1);
  });

  it("H30e CONTROL: an answer that says nothing of a prize: nothing is said", async () => {
    expect((await moved()).text()).not.toContain("has gone");
  });
});

describe("6. the public board goes on showing what is still to play", () => {
  const SEMIS = { round: "Flight A · Semi-finals", playBy: null, ties: [{ key: "winners-0-0", pair: "zz-Eve v zz-Hal" }, { key: "winners-0-1", pair: "zz-Fay v zz-Gil" }] };
  /** The day the draw is out: Flight A of four with nothing played, and zz-Dee recorded in Flight B. */
  const FIRST_DAY: News = { latest: [], stillIn: 5, toPlay: [SEMIS], waiting: 1, champions: [{ draw: "Flight B", name: "zz-Dee" }] };
  const SHOWN = "Still to play";
  const has = (said: string, ...words: string[]) => words.map((w) => said.includes(w));

  it("H32: one flight has its winner and another has ties ready: both are shown", () => {
    expect(has(APP.news(FIRST_DAY, false), "Champion Flight B: zz-Dee", SHOWN, "5 players are still in. 2 ties are ready to play", "zz-Eve v zz-Hal", "zz-Fay v zz-Gil")).toEqual([true, true, true, true, true]);
  });

  it("H32: no tie is ready and one waits on a result: still shown", () => {
    expect(has(APP.news({ ...FIRST_DAY, toPlay: [] }, false), SHOWN)).toEqual([true]);
  });

  it("H32 CONTROL: nobody has won yet: shown as it always was, with no champion", () => {
    expect(has(APP.news({ ...FIRST_DAY, champions: [] }, false), SHOWN, "zz-Eve v zz-Hal", "Champion")).toEqual([true, true, false]);
  });

  it("H32b CONTROL: every Final is in: nothing is ready and nothing waits, so it is not shown", () => {
    const over: News = { ...FIRST_DAY, stillIn: 2, toPlay: [], waiting: 0, champions: [{ draw: "Flight A", name: "zz-Eve" }, { draw: "Flight B", name: "zz-Dee" }] };
    expect(has(APP.news(over, false), "Champions Flight A: zz-Eve Flight B: zz-Dee", SHOWN)).toEqual([true, false]);
  });

  it("H32b: the tournament is completed with ties that were never played: not shown, whether a flight was won or none was", () => {
    expect(has(APP.news(FIRST_DAY, true), "Champion Flight B: zz-Dee", SHOWN), "CONTROL: one was").toEqual([true, false]);
    expect(has(APP.news({ ...FIRST_DAY, champions: [] }, true), SHOWN), "none was").toEqual([false]);
  });
});
