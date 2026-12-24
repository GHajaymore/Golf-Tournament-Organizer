import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { PlayerCard } from "@/components/PlayerCard";
import { writeWhatChanged } from "@/lib/domain/card-write";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * THE 18TH, TAPPED ON THE WAY OFF THE SCREEN (13 Dec 2026). A card waits 0.6 seconds after a tap before it goes, so a run
 * of taps is one save. A player who pressed Board, or locked the phone, inside that moment had the hole kept on the phone
 * and never sent, and was not told. `usePendingCard` is the one queue behind every card a phone keeps, so it is proved on
 * the plainest of them, a match kept by tapping.
 */
const drawn = vi.hoisted(() => ({ now: null as unknown }));
type Drawn = { onPick: (hole: number, v: HoleResult) => void };
const own = vi.hoisted(() => ({ grid: null as unknown, strokes: [] as (number | null)[], slow: 200 }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: unknown) => ((own.grid = p), null) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/" }));
vi.mock("@/app/actions/tournament", () => ({
  saveScorecard: async (_s: string, _p: string, strokes: (number | null)[]) => {
    await new Promise((r) => setTimeout(r, own.slow));
    own.strokes = strokes;
    return { ok: true, revision: "r", status: "entered", stored: strokes, storedPickUps: [] };
  },
  saveScorecards: vi.fn(), certifyScorecard: vi.fn(), disputeScorecard: vi.fn(),
}));
vi.mock("@/components/HoleResultCard", () => ({ HoleResultCard: (p: unknown) => ((drawn.now = p), null) }));

const n = null;
let club: { holes: HoleResult[]; signal: boolean; saves: number; tries: number };
let phone: Awaited<ReturnType<typeof pressable>>;
let onHide: (() => void)[] = [];
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const tap = (hole: number, v: HoleResult) => act(() => (drawn.now as Drawn).onPick(hole - 1, v));
const save = async (_id: string, holes: HoleResult[], read: HoleResult[]) => {
  club.tries += 1;
  await new Promise((r) => setTimeout(r, 200));
  if (!club.signal) throw new TypeError("Failed to fetch");
  club.saves += 1;
  const v = writeWhatChanged<HoleResult>({ read, sent: holes, stored: club.holes });
  if (v.ok) club.holes = v.card;
  return v.ok ? { ok: true, holes: club.holes } : { ok: false, error: "Changed elsewhere.", holes: club.holes };
};
const match = {
  id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines",
  aHandicap: 0, bHandicap: 0, holes: [n, n, n, n, n, n],
};

beforeEach(async () => {
  vi.useFakeTimers();
  onHide = [];
  club = { holes: [n, n, n, n, n, n], signal: true, saves: 0, tries: 0 };
  phone = await pressable(<i />);
  const was = window.addEventListener?.bind(window);
  window.addEventListener = ((t: string, f: () => void, o?: never) => {
    if (t === "pagehide") onHide.push(f);
    was?.(t, f, o);
  }) as never;
  phone.show(<MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null} match={match} holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={save} saveResult={vi.fn() as never} />);
  await wait(10);
});
afterEach(() => {
  phone.close();
  vi.useRealTimers();
});

describe("the last hole, tapped, and the screen left at once", () => {
  it("goes to the club", async () => {
    tap(6, "A");
    await wait(300);
    phone.show(<i />);
    await wait(5000);
    expect(club.holes, `on the phone: ${JSON.stringify([...phone.kept])}`).toEqual([n, n, n, n, n, "A"]);
    expect(club.saves).toBe(1);
  });

  it("goes when the phone is locked, once", async () => {
    tap(6, "A");
    await wait(100);
    expect(onHide.length).toBeGreaterThan(0);
    await act(async () => onHide.forEach((f) => f()));
    await wait(250);
    expect(club.holes).toEqual([n, n, n, n, n, "A"]);
    await wait(5000);
    expect(club.saves).toBe(1);
  });

  it("goes behind a save already on its way", async () => {
    tap(5, "B");
    await wait(700);
    tap(6, "A");
    await wait(10);
    phone.show(<i />);
    await wait(5000);
    expect(club.holes).toEqual([n, n, n, n, "B", "A"]);
  });

  it("no signal: it stays on the phone", async () => {
    club.signal = false;
    tap(6, "A");
    await wait(100);
    phone.show(<i />);
    await wait(5000);
    expect(club.tries).toBe(1);
    expect(JSON.stringify([...phone.kept])).toContain("A");
  });

  /**
   * React looks at the event in hand (`window.event`) each time it is told of a change, so counting the looks counts the
   * changes asked of a screen. In a test that has closed its window, one of those is an error after the last test.
   */
  const changesAsked = async (during: () => Promise<void>) => {
    let asked = 0;
    const was = Object.getOwnPropertyDescriptor(globalThis, "event");
    Object.defineProperty(globalThis, "event", { configurable: true, get: () => void (asked += 1) });
    await during();
    if (was) Object.defineProperty(globalThis, "event", was);
    else delete (globalThis as Record<string, unknown>).event;
    return asked;
  };
  const myCard = (
    <PlayerCard stageId="s1" playerId="ann" playerName="Ann Zz" roundLabel="Round 1" holes={4} pars={[4, 4, 4, 4]} yards={[]} strokeIndex={[1, 2, 3, 4]}
      shotsPerHole={[0, 0, 0, 0]} status="entered" initialStrokes={[4, 5, 3, null]} />
  );
  type Pad = { onSet: (player: string, hole: number, v: number | null) => void };
  const KEPT = {
    "a match": { press: () => tap(6, "A"), held: () => club.holes[5], is: "A" },
    "a player's own card": { press: () => (phone.show(myCard), act(() => (own.grid as Pad).onSet("ann", 3, 6))), held: () => own.strokes[3], is: 6 },
  };
  it.each(Object.entries(KEPT))("%s: the answer comes to a screen that is gone. The tap is at the club and off the phone, and the screen is told nothing", async (_name, card) => {
    own.strokes = [];
    card.press();
    await wait(100);
    expect([...phone.kept.keys()].length).toBeGreaterThan(0);
    phone.show(<i />);
    expect(await changesAsked(() => wait(5000))).toBe(0);
    expect(card.held()).toBe(card.is);
    expect([...phone.kept]).toEqual([]);
  });
  it.each(Object.entries(KEPT))("CONTROL, %s: on a screen still there, the same answer is told to it", async (_name, card) => {
    card.press();
    await wait(650);
    expect(await changesAsked(() => wait(5000))).toBeGreaterThan(0);
    expect(card.held()).toBe(card.is);
  });

  it("with nothing waiting, leaving sends nothing", async () => {
    tap(6, "A");
    await wait(2000);
    expect(club.saves).toBe(1);
    await act(async () => onHide.forEach((f) => f()));
    phone.show(<i />);
    await wait(5000);
    expect(club.saves).toBe(1);
  });
});
