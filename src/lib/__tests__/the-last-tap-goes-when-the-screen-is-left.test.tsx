import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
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
  phone.show(<MatchKeeper match={match} holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={save} saveResult={vi.fn() as never} />);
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
