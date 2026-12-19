import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { writeWhatChanged } from "@/lib/domain/card-write";
import { act, pressable } from "./pressable";

/**
 * A CASUAL ROUND, SCORED ON TWO PHONES (13 Dec 2026). The host's phone gives Ann a score and is locked, or the page is
 * left, within a second of the tap. Leaving sends the card again; the first answer had by then brought in the hole Ann's
 * own phone saved, and moved on what this phone had READ, while the card waiting to go was still the one from before it.
 * Her hole went to the club as a blank this phone had chosen. What is sent and what was read are now taken together.
 */
type Card = (number | null)[];
type Hole = { cards: Record<string, Card>; onSet: (id: string, hole: number, v: number | null) => void };
const drawn = vi.hoisted(() => ({ now: null as null | Hole }));
const club = vi.hoisted(() => ({ held: {} as Record<string, (number | null)[]>, saves: [] as string[] }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: Hole) => ((drawn.now = p), null) }));
const write = async (id: string, sent: Card, read: Card) => {
  await new Promise((r) => setTimeout(r, 300));
  const stored = club.held[id];
  const v = writeWhatChanged<number | null>({ read, sent, stored } as never) as { ok: boolean; card: Card };
  club.saves.push(`sent ${sent} read ${read} stored ${stored}`);
  if (v.ok) club.held[id] = v.card;
  return { ok: v.ok, stored: club.held[id] };
};
vi.mock("@/app/actions/tournament", () => ({
  saveScorecard: vi.fn(),
  saveTeamScorecard: vi.fn(),
  readScorecardPhoto: vi.fn(),
  approveScorecard: vi.fn(),
  saveScorecards: async (_stage: string, cards: { playerId: string; strokes: Card; read: Card }[]) =>
    Promise.all(
      cards.map(async (c) => {
        const r = await write(c.playerId, c.strokes, c.read);
        return r.ok
          ? { playerId: c.playerId, ok: true, stored: r.stored, pickUps: [null, null, null, null] }
          : { playerId: c.playerId, ok: false, theirs: r.stored, error: "Changed elsewhere." };
      }),
    ),
  saveTeamScorecards: async (cards: { teamId: string; playerId: string; matchId: string; strokes: Card; read: Card }[]) =>
    Promise.all(
      cards.map(async (c) => {
        const r = await write(`${c.teamId}:${c.matchId}:${c.playerId}`, c.strokes, c.read);
        return r.ok ? { ok: true, stored: r.stored } : { ok: false, error: "Changed elsewhere.", theirs: r.stored };
      }),
    ),
}));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

let phone: Awaited<ReturnType<typeof pressable>>;
let onHide: (() => void)[] = [];
const n = null;
const wait = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const put = (id: string, hole: number, v: number | null) => act(() => drawn.now!.onSet(id, hole - 1, v));
const lock = () => act(async () => onHide.forEach((f) => f()));

beforeEach(async () => {
  vi.useFakeTimers();
  onHide = [];
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  const was = window.addEventListener?.bind(window);
  window.addEventListener = ((t: string, f: () => void, o?: never) => {
    if (t === "pagehide") onHide.push(f);
    was?.(t, f, o);
  }) as never;
  Object.assign(club, { held: {}, saves: [] });
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const four = { pars: [4, 4, 4, 4], strokeIndex: [1, 2, 3, 4], holes: 4 };
const stroke = (card: Card) => (
  <StrokePlayEntry {...four} casual yards={[]} stageId="r1" players={[{ id: "ann", name: "Ann Zz", handicap: 0 }] as never} cardsByPlayer={{ ann: card }} />
);
const side = (card: Card) => (
  <TeamEntryClient
    {...({
      pars: [4, 4, 4, 4], strokeIndex: [1, 2, 3, 4], holes: 4, casual: true, yards: [], stageId: "r1", round: "R1", note: "",
      teams: [{
        teamId: "ta", teamName: "Ann & Bea", matchId: "", opponentName: "", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0,
        cards: [{ playerId: "ann", playerName: "Ann Zz", handicap: 0, strokes: card }],
      }],
    } as unknown as Parameters<typeof TeamEntryClient>[0])}
  />
);

describe.each([
  ["a stroke card", stroke, "ann"],
  ["a side's card", side, "ta::ann"],
] as const)("%s in a casual round, Ann's own phone has saved her 2nd", (_what, screen, id) => {
  /** Opened with `card`; the club has since been given `now` by Ann's phone; the host gives her a 5 on the 1st. */
  const opened = async (card: Card, now: Card) => {
    phone.show(screen(card));
    await wait(10);
    club.held[id] = now;
    put(id, 1, 5);
  };

  it("nobody leaves: both scores stand", async () => {
    await opened([n, n, n, n], [n, 3, n, n]);
    await wait(3000);
    expect(club.held[id], club.saves.join("\n")).toEqual([5, 3, n, n]);
  });

  it("the phone is locked while the save is out: both scores stand", async () => {
    await opened([n, n, n, n], [n, 3, n, n]);
    await wait(700);
    expect(onHide.length).toBeGreaterThan(0);
    await lock();
    await wait(3000);
    expect(club.held[id], club.saves.join("\n")).toEqual([5, 3, n, n]);
  });

  it("the phone is locked straight after the tap, and the page left: both scores stand", async () => {
    await opened([n, n, n, n], [n, 3, n, n]);
    await wait(100);
    await lock();
    phone.show(<i />);
    await wait(3000);
    expect(club.held[id], club.saves.join("\n")).toEqual([5, 3, n, n]);
  });

  it("a score Ann's phone corrected is not put back", async () => {
    await opened([n, 4, n, n], [n, 6, n, n]);
    await wait(700);
    await lock();
    phone.show(<i />);
    await wait(3000);
    expect(club.held[id], club.saves.join("\n")).toEqual([5, 6, n, n]);
  });

  it("a hole tapped while the save is out, and the page left: it goes too", async () => {
    await opened([n, n, n, n], [n, 3, n, n]);
    await wait(700);
    put(id, 3, 4);
    await wait(10);
    phone.show(<i />);
    await wait(3000);
    expect(club.held[id], club.saves.join("\n")).toEqual([5, 3, 4, n]);
  });
});
