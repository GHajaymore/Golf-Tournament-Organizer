import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import type { CardCell } from "@/lib/domain/card-write";
import { typedKey } from "@/lib/domain/kept-typing";
import { act, pressable } from "./pressable";

/**
 * SIDES' CARDS TYPED ON SCORE ENTRY WITH NO SIGNAL COME BACK, EVERY ONE (Test Engineer, 23 Dec 2026; list N-C2C).
 *
 * The screen says "Kept on this device only" of every card typed and not saved. Opened again it must put every one of them
 * back, say each is waiting, and still hold each on the device: the club has none of them. `typed-scores-survive.test.tsx`
 * proves one card of strokes. Club staff keep more than one, and a partner in a four-ball picks up.
 *
 * Seen in a browser first: in `e2e/lost-scores-part-2.spec.ts` two sides' cards were kept, and only the first came back.
 *
 * The two rows without CONTROL were wrong until 23 Dec 2026: the second card, and a pick-up, were read after the screen had gone
 * back to blank. CONTROL = right before the fix too, and must stay right.
 * The real screen with its own store and effects; only what draws the holes is stood in for, and the club holds nothing.
 */
type Hole = {
  cards: Record<string, (number | null)[]>;
  onSet: (id: string, hole: number, v: number | null) => void;
  pickedUp?: Record<string, boolean[]>;
  onPickUp?: (id: string, hole: number, on: boolean) => void;
};
const drawn = vi.hoisted(() => ({ now: null as null | Hole }));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: Hole) => {
    drawn.now = props;
    return null;
  },
}));
vi.mock("@/app/actions/tournament", () => ({ saveTeamScorecard: vi.fn(), saveTeamScorecards: vi.fn() }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));

const n = null;
const ANN = "t1:m1:ann";
const CAL = "t1:m1:cal";
const partner = (playerId: string, playerName: string) => ({ playerId, playerName, handicap: 0, strokes: [n, n, n, n], pickedUp: [false, false, false, false] });
/** A four-ball side's two cards, as the club holds them: blank. */
const screen = () => (
  <TeamEntryClient
    stageId="r1" round="Four-Ball" note="" pickUp pars={[4, 4, 4, 4]} strokeIndex={[1, 2, 3, 4]} holes={4}
    teams={[{ teamId: "t1", teamName: "Oaks", matchId: "m1", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0, cards: [partner("ann", "Ann Zz"), partner("cal", "Cal Zz")] }]}
  />
);

let phone: Awaited<ReturnType<typeof pressable>>;
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
/** The screen drawn afresh, which is what a reload is: the device's store is all that carries over. */
const open = async () => {
  phone.show(<i />);
  phone.show(screen());
  await settle();
};
const enter = (id: string, hole: number, v: number) => act(() => drawn.now!.onSet(id, hole - 1, v));
const pickUp = (id: string, hole: number) => act(() => drawn.now!.onPickUp!(id, hole - 1, true));
/** What the device holds of a card, or null: the only copy there is while the club has nothing. */
const onTheDevice = (id: string) => {
  const raw = phone.kept.get(typedKey("r1", id));
  return raw ? (JSON.parse(raw) as { cells: CardCell[] }).cells : null;
};

beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  await open();
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("sides' cards typed with no signal, and the page opened again", () => {
  it("CONTROL: one card of strokes: back on the screen, said to be waiting, still on the device", async () => {
    enter(ANN, 1, 5);
    await settle();
    await open();
    expect(drawn.now!.cards[ANN]).toEqual([5, n, n, n]);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole). Kept on this device only.");
    expect(onTheDevice(ANN)).toEqual([5, n, n, n]);
  });

  it("two partners' cards: BOTH are back, both are said to be waiting, and both are still on the device", async () => {
    enter(ANN, 1, 5);
    enter(CAL, 1, 4);
    enter(CAL, 2, 6);
    await settle();
    expect(phone.text(), "CONTROL: both cards are said to be kept").toContain("Not saved yet: Ann Zz (1 hole), Cal Zz (2 holes). Kept on this device only.");
    expect([onTheDevice(ANN), onTheDevice(CAL)], "CONTROL: both cards are on the device").toEqual([[5, n, n, n], [4, 6, n, n]]);
    await open();
    expect(drawn.now!.cards[ANN], "CONTROL: the first card is back").toEqual([5, n, n, n]);
    expect(drawn.now!.cards[CAL], "the second card came back blank").toEqual([4, 6, n, n]);
    expect(phone.text(), "a card not at the club is not said to be waiting").toContain("Not saved yet: Ann Zz (1 hole), Cal Zz (2 holes).");
    expect(onTheDevice(CAL), "the only copy of the second card was taken off the device").toEqual([4, 6, n, n]);
  });

  it("one card with a ball picked up on the 2nd: back as picked up, said to be waiting, still on the device", async () => {
    enter(ANN, 1, 5);
    pickUp(ANN, 2);
    await settle();
    expect(onTheDevice(ANN), "CONTROL: the pick-up is on the device").toEqual([5, "P", n, n]);
    await open();
    expect(drawn.now!.cards[ANN][0], "CONTROL: the 5 on the 1st is back").toBe(5);
    expect(drawn.now!.pickedUp![ANN], "the pick-up on the 2nd is gone, so the hole reads as not played").toEqual([false, true, false, false]);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (2 holes).");
    expect(onTheDevice(ANN), "the only record of the pick-up was taken off the device").toEqual([5, "P", n, n]);
  });
});
