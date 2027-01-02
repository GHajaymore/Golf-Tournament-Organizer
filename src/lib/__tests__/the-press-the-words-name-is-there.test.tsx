import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A CUT MADE AGAIN, ON THE SCREEN (review of 24 Dec 2026, F2 and F3). Two promises of the words staff read:
 *
 *  - the flights panel names a press that is on it. "Divide the field again" was said to a club that had divided by handicap, by
 *    qualifying score or into its own sizes, and there was no such button for any of them;
 *  - a press that made the cut again says what became of the draw, and a round deleted says it after its own card has gone. Where the
 *    draw could not be asked, the one press it names is the one the Bracket has for that state (`DrawNotChecked`), and no other.
 *
 * What each press does on real rows is `a-cut-player-is-never-drawn-more.audit.test.ts`'s; which press works, `dividedAgainAs`'s.
 */
type Answer = { ok: boolean; error?: string; said?: string };
const club = vi.hoisted(() => ({ sent: [] as string[], answer: { ok: true } as { ok: boolean; error?: string; said?: string } }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/tournament", () => {
  const sends =
    (name: string) =>
    async (...given: unknown[]) => {
      club.sent.push(`${name} ${JSON.stringify(given)}`);
      return club.answer;
    };
  const own: Record<string, unknown> = {};
  for (const name of ["divideIntoFlights", "clearFlights", "moveFlightPlayer", "renameFlight", "reseedFlight", "generateNextRound", "removeStage"]) own[name] = sends(name);
  return own;
});
vi.mock("@/app/actions/knockout-results", () => ({
  checkTheDraw: async () => {
    club.sent.push("checkTheDraw");
    return club.answer;
  },
  recordWinnerWithoutAMatch: async () => club.answer,
  takeBackWinnerWithoutAMatch: async () => club.answer,
}));

import { BracketFlights } from "@/components/BracketFlights";
import { DrawNotChecked } from "@/components/DrawNotChecked";
import { DrawRound } from "@/components/DrawRound";
import { RemoveWarning } from "@/components/rounds/RemoveWarning";
import { RemovedSaid } from "@/components/rounds/RemovedSaid";
import { RoundDeleteButton } from "@/components/rounds/RoundDeleteButton";
import type { RoundCtx } from "@/components/rounds/use-round-ctx";
import type { DividedAgain } from "@/lib/domain/bracket-flights";
import { act, pressable } from "./pressable";

let screen: Awaited<ReturnType<typeof pressable>>;
const aMoment = () => act(() => new Promise<void>((r) => void setTimeout(r, 0)));
const buttons = () => screen.box.all().filter((n) => n.nodeName === "BUTTON").map((n) => n.textContent.trim());
const times = (words: string) => screen.box.textContent.split(words).length - 1;

beforeEach(() => {
  club.sent.length = 0;
  club.answer = { ok: true };
});
afterEach(() => screen.close());

describe("the flights panel after a cut made again: the press its words name is on it", () => {
  type Props = ComponentProps<typeof BracketFlights>;
  const flight = (name: string, ...who: string[]) => ({ name, size: 4, byes: 0, rounds: 2, players: who.map((w) => ({ id: w.toLowerCase(), name: w, index: "" })) });
  const panel = (again: DividedAgain, over: Partial<Props> = {}) => (
    <BracketFlights
      fieldSize={5} criteria={[]} shapes={[]} criterion={again.criterion} again={again}
      flights={[flight("Championship flight", "Ann", "Ben", "Cal"), flight("First flight", "Dee")]}
      unplaced={[{ id: "fay", name: "Fay" }]} madeTheCut cutOut={[{ flight: "First flight", names: ["Eve"] }]}
      published={false} departed={[]} lockBy={null} readOnly={false} finished={false} {...over}
    />
  );
  /** The two presses that make the flights again, of those on the screen. */
  const offered = () => buttons().filter((b) => b === "Divide again" || b === "Draw again");

  it.each([
    { criterion: "handicap" as const, counts: [3, 2], says: "Divide the field again as the cut now stands, or put Fay in one below." },
    { criterion: "qualifying" as const, counts: [2, 3], says: "Divide the field again so the flights follow the qualifying scores, or put Fay in one below." },
    { criterion: "flights" as const, counts: [], says: "Divide the field again so the flights follow the qualifying scores, or put Fay in one below." },
  ])("divided by $criterion: Divide again, sending the shape it had", async ({ criterion, counts, says }) => {
    screen = await pressable(panel({ press: "divide", criterion, counts }));
    expect([times(says), offered()]).toEqual([1, ["Divide again"]]);
    screen.press(screen.button(/Divide again$/));
    screen.press(screen.button(/Divide the field again$/));
    await aMoment();
    expect(club.sent).toEqual([`divideIntoFlights ${JSON.stringify([criterion, counts])}`]);
  });

  it("divided at random: Draw again, sending the shape it had and not the four who are left", async () => {
    screen = await pressable(panel({ press: "draw", criterion: "random", counts: [3, 2] }));
    expect([times("Press Draw again, or put Fay in one below."), offered()]).toEqual([1, ["Draw again"]]);
    screen.press(screen.button(/Draw again$/));
    await aMoment();
    expect(club.sent, "one press asks, and draws nothing").toEqual([]);
    screen.press(screen.button(/Draw every flight again$/));
    await aMoment();
    expect(club.sent).toEqual(['divideIntoFlights ["random",[3,2]]']);
  });

  it("no shape fits: neither is offered nor named, and Start again and the place by hand are both there", async () => {
    screen = await pressable(panel({ press: "start", criterion: "handicap", counts: [] }));
    expect([times("Put Fay in one below, or press Start again and divide the field again."), offered()]).toEqual([1, []]);
    expect(buttons()).toEqual(expect.arrayContaining(["Start again", "Move"]));
  });

  it("once the draw is out the published sentence names the same press", async () => {
    screen = await pressable(panel({ press: "draw", criterion: "random", counts: [3, 2] }, { published: true }));
    expect([times("press Draw again, so the players see the corrected draw."), offered()]).toEqual([1, ["Draw again"]]);
  });

  it("CONTROL: with no cut made again nothing is offered but what always was, and a random draw keeps its sizes", async () => {
    const whole = { unplaced: [], cutOut: [], flights: [flight("Championship flight", "Ann", "Ben", "Cal"), flight("First flight", "Dee", "Eve")] };
    screen = await pressable(panel({ press: "divide", criterion: "handicap", counts: [3, 2] }, whole));
    expect(offered()).toEqual([]);
    screen.close();
    screen = await pressable(panel({ press: "draw", criterion: "random", counts: [3, 2] }, whole));
    screen.press(screen.button(/Draw again$/));
    await aMoment();
    expect(club.sent, "one press asks, and draws nothing").toEqual([]);
    screen.press(screen.button(/Draw every flight again$/));
    await aMoment();
    expect(club.sent).toEqual(['divideIntoFlights ["random",[3,2]]']);
  });
});

const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
const NOT_CHECKED = "The knockout draw could not be checked just now, so the Bracket may be out of date. Press Check the draw on the Bracket.";
const saidIn = (mark: string) => screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute(mark) !== null).map((n) => `${n.getAttribute("role")}: ${n.textContent}`);

describe("drawing the round after a round robin says what became of the knockout's draw", () => {
  it.each([CHANGED, NOT_CHECKED])("beside the press, as news, until the next press: %s", async (said) => {
    club.answer = { ok: true, said };
    screen = await pressable(<DrawRound stage={{ id: "r2", type: "Stroke Play Round", matchCount: 0, cutEnabled: true, cutTies: "ties" }} label="Round 2" />);
    expect(saidIn("data-draw-said"), "CONTROL: nothing before the press").toEqual([]);
    screen.press(screen.button(/Give out Round 2's cards/));
    await aMoment();
    expect(saidIn("data-draw-said")).toEqual([`status: ${said}`]);
    club.answer = { ok: true } satisfies Answer;
    screen.press(screen.button(/Give out Round 2's cards/));
    await aMoment();
    expect(saidIn("data-draw-said"), "nothing said is nothing shown").toEqual([]);
  });
});

describe("a cut whose draw could not be checked: the press its words name is the Bracket's", () => {
  it("it is there by that name, it is the only one, and pressing it asks the draw and shows the answer", async () => {
    screen = await pressable(<DrawNotChecked owed="2026-06-06T19:00:00.000Z" />);
    expect(buttons().map((b) => NOT_CHECKED.includes(`Press ${b} on the Bracket.`))).toEqual([true]);
    expect(NOT_CHECKED, "never the round's own tick: that is another press for the same state").not.toMatch(/untick|This round is finished|Save this card/i);
    club.answer = { ok: true, said: CHANGED };
    screen.press(screen.button(buttons()[0]));
    await aMoment();
    expect([club.sent, buttons(), times(CHANGED)]).toEqual([["checkTheDraw"], [], 1]);
  });
});

describe("a round deleted says what became of the draw, after its card has gone", () => {
  /** What the two presses read of the round's own card. */
  const ctx = (over: Partial<Record<keyof RoundCtx, unknown>> = {}) =>
    ({
      stage: { id: "r2" }, caughtUp: (a: unknown) => a, thisRound: "Round 2", deleteShut: false, removeCost: null, setRemoveCost: () => {}, removeRefused: "", setRemoveRefused: () => {},
      removeWarningRef: () => {}, pending: false, startTransition: (run: () => unknown) => void run(), ...over,
    }) as unknown as RoundCtx;
  const PRESSES = [
    { called: "the bin", card: () => <RoundDeleteButton ctx={ctx()} />, press: "Delete Round 2" },
    { called: "Delete the round anyway", card: () => <RemoveWarning ctx={ctx({ removeCost: { cards: 0, stakes: 0, records: 0, drawn: "Round 2's pairings go with it." } })} />, press: "Delete the round anyway" },
  ];

  it.each(PRESSES)("$called", async ({ card, press }) => {
    club.answer = { ok: true, said: CHANGED };
    screen = await pressable(<RemovedSaid>{card()}</RemovedSaid>);
    expect(saidIn("data-removed-said"), "CONTROL: nothing before the press").toEqual([]);
    screen.press(screen.button(press));
    await aMoment();
    // The page is drawn again without the round, and the words stay.
    screen.show(<RemovedSaid>{null}</RemovedSaid>);
    expect([buttons(), saidIn("data-removed-said")]).toEqual([[], [`status: The round is deleted. ${CHANGED}`]]);
  });

  it("CONTROL: a delete that moved no draw says nothing", async () => {
    screen = await pressable(<RemovedSaid>{PRESSES[0].card()}</RemovedSaid>);
    screen.press(screen.button(PRESSES[0].press));
    await aMoment();
    expect([club.sent, saidIn("data-removed-said")]).toEqual([['removeStage ["r2"]'], []]);
  });
});
