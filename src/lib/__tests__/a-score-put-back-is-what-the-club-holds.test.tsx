import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { cardConflictWords, writeWhatChanged, type CardCell } from "@/lib/domain/card-write";
import type { HoleSync } from "@/lib/domain/pending-card";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * A SCORE PUT BACK IS WHAT THE CLUB HOLDS, ON EVERY SCORE CARD (19 Dec 2026, faults A, B, C, D and both phone cards).
 *
 * By hand: the club holds a 4. A 5 goes and lands, and its answer is lost. The scorer puts the 4 back. The club's last WORD was
 * the 4, so every card took the 4 for nothing to send, and the club was left with a 5 nobody's screen showed; in a match, with
 * the wrong winner. What the club holds is not known until it answers, so the 4 goes. The real screens, against a club that
 * writes as the server does (`writeWhatChanged`). Every case first proves the 5 is AT the club.
 */
type Cell = CardCell;
type Hole = { cards: Record<string, (number | null)[]>; onSet: (id: string, hole: number, v: number | null) => void; sync?: HoleSync[] };
type Taps = { holes: HoleResult[]; onPick: (hole: number, v: HoleResult) => void; sync: HoleSync[] };
const drawn = vi.hoisted(() => ({ strokes: null as unknown, taps: null as unknown }));
const club = vi.hoisted(() => ({
  signal: true,
  answers: true,
  held: {} as Record<string, unknown[]>,
  sends: [] as string[],
  save: null as null | ((id: string, sent: unknown[], read: unknown[]) => { ok: boolean; stored: never[]; words: string }),
}));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: unknown) => ((drawn.strokes = p), null) }));
vi.mock("@/components/HoleResultCard", () => ({ HoleResultCard: (p: unknown) => ((drawn.taps = p), null) }));
vi.mock("@/app/actions/tournament", () => {
  type Sent = { teamId: string; playerId: string; matchId: string; strokes: unknown[]; read?: unknown[] };
  const team = (c: Sent) => {
    const res = club.save!(`${c.teamId}:${c.matchId}:${c.playerId}`, c.strokes, c.read!);
    return res.ok ? { ok: true, stored: res.stored } : { ok: false, error: res.words, theirs: res.stored };
  };
  const none = (card: unknown[]) => card.map(() => null);
  return {
    saveScorecard: async (_s: string, id: string, sent: unknown[], _r: unknown, read: unknown[]) => {
      const res = club.save!(id, sent, read);
      return res.ok
        ? { ok: true, stored: res.stored, storedPickUps: none(res.stored) }
        : { ok: false, conflict: { strokes: res.stored, pickUps: none(res.stored), words: res.words } };
    },
    saveScorecards: async (_s: string, cards: { playerId: string; strokes: unknown[]; read: unknown[] }[]) =>
      cards.map((c) => {
        const res = club.save!(c.playerId, c.strokes, c.read);
        return res.ok
          ? { playerId: c.playerId, ok: true, stored: res.stored, pickUps: none(res.stored) }
          : { playerId: c.playerId, ok: false, theirs: res.stored, error: res.words };
      }),
    saveTeamScorecard: async (teamId: string, playerId: string, matchId: string, strokes: unknown[], _p: unknown, read: unknown[]) =>
      team({ teamId, playerId, matchId, strokes, read }),
    saveTeamScorecards: async (cards: Sent[]) => cards.map(team),
    readScorecardPhoto: vi.fn(),
    approveScorecard: vi.fn(),
  };
});
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/entry", useSearchParams: () => new URLSearchParams() }));

let phone: Awaited<ReturnType<typeof pressable>>;
const n = null;
const four = { pars: [4, 4, 4, 4], strokeIndex: [1, 2, 3, 4], holes: 4 };
const wait = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const strokes = () => drawn.strokes as Hole;
const taps = () => drawn.taps as Taps;
const put = (id: string, hole: number, v: number | null) => act(() => strokes().onSet(id, hole - 1, v));
const press = async (name: string | RegExp) => {
  phone.press(phone.button(name));
  await wait(10);
};
/** The page drawn afresh: whatever the club holds now, and whatever this device kept. */
const open = async (screen: () => ReactElement) => {
  phone.show(<i />);
  phone.show(screen());
  await wait(10);
};
/** The page left with no signal, and opened again with it back. */
const openAgain = async (screen: () => ReactElement) => {
  club.signal = false;
  phone.show(<i />);
  await wait(10);
  Object.assign(club, { signal: true, answers: true });
  await open(screen);
};

beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  Object.assign(club, { signal: true, answers: true, held: {}, sends: [] });
  club.save = (id, sent, read) => {
    if (!club.signal) throw new TypeError("Failed to fetch");
    const verdict = writeWhatChanged<Cell>({ read: read as Cell[], sent: sent as Cell[], stored: (club.held[id] ?? [n, n, n, n]) as Cell[] });
    club.sends.push(`${id} sent ${JSON.stringify(sent)} read ${JSON.stringify(read)}`);
    if (verdict.ok) club.held[id] = verdict.card;
    if (!club.answers) throw new TypeError("Failed to fetch");
    return { ok: verdict.ok, stored: (club.held[id] ?? [n, n, n, n]) as never[], words: verdict.ok ? "" : cardConflictWords(verdict.conflicts) };
  };
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const of = (id: string) => (club.held[id] ?? [n, n, n, n]) as (number | null)[];
const annsCard = (casual: boolean) =>
  function AnnsCard() {
    return <StrokePlayEntry {...four} casual={casual} yards={[]} stageId="r1" players={[{ id: "ann", name: "Ann Zz", handicap: 0 }] as never} cardsByPlayer={{ ann: of("ann") }} />;
  };
type Member = { teamId: string; playerId: string; name: string };
const ANN: Member = { teamId: "t1", playerId: "ann", name: "Ann Zz" };
const BEA: Member = { teamId: "t2", playerId: "bea", name: "Bea Zz" };
const keyOf = (m: Member) => `${m.teamId}:m1:${m.playerId}`;
const sides = (casual: boolean, members: Member[]) => function Sides() { return (
  <TeamEntryClient {...four} casual={casual} stageId="r1" round="Four-Ball" note=""
    teams={members.map((m) => ({ teamId: m.teamId, teamName: `${m.name} side`, matchId: "m1", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0, cards: [{ playerId: m.playerId, playerName: m.name, handicap: 0, strokes: of(keyOf(m)) }] })) as never}
  />
); };

/** Every card of strokes: how it is drawn, which card at the club is its own, and how a score on it is sent. */
const cards = [
  { name: "the console's stroke card", screen: annsCard(false), id: "ann", set: "ann", send: () => press(/Save scorecard/), keeps: true },
  { name: "a casual round's stroke card", screen: annsCard(true), id: "ann", set: "ann", send: () => wait(1_000), keeps: true },
  { name: "the console's side card", screen: sides(false, [ANN]), id: keyOf(ANN), set: keyOf(ANN), send: () => press(/Save scores/), keeps: true },
  { name: "a casual round's side card", screen: sides(true, [ANN]), id: keyOf(ANN), set: keyOf(ANN), send: () => wait(1_000), keeps: true },
  {
    name: "a player's phone, on strokes",
    screen: () => (
      <MatchStrokeKeeper {...four} yards={[]} firstHole={1} stageId="r1" holderId="ann" holderName="Ann Zz"
        save={async (_id, sent, read) => {
          const res = club.save!("ball", sent, read);
          return res.ok ? { ok: true, card: res.stored, cells: res.stored } : { ok: false, error: res.words, card: res.stored, theirs: res.stored };
        }}
        match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "", bTeam: "", aHandicap: 0, bHandicap: 0, holes: [n, n, n, n] }}
        card={{ strokes: of("ball"), pickUps: true, shots: [], sideBall: false }}
      />
    ),
    id: "ball",
    set: "me",
    send: () => wait(1_000),
    keeps: false,
  },
];

describe.each(cards)("$name: a 4 at the club, a 5 whose answer was lost, the 4 put back", ({ screen, id, set, send, keeps }) => {
  /** The 5 lands and its answer does not. */
  const lost = async () => {
    club.held[id] = [4, n, n, n];
    await open(screen);
    expect(strokes().cards[set], "CONTROL: the card opens on the club's 4").toEqual([4, n, n, n]);
    club.answers = false;
    put(set, 1, 5);
    await send();
    expect(club.held[id], "CONTROL: the 5 reached the club").toEqual([5, n, n, n]);
  };

  it("CONTROL: answered, the 4 put back is stored", async () => {
    club.held[id] = [4, n, n, n];
    await open(screen);
    put(set, 1, 5);
    await send();
    expect(club.held[id]).toEqual([5, n, n, n]);
    put(set, 1, 4);
    await send();
    expect(club.held[id]).toEqual([4, n, n, n]);
  });

  it("the 4 is what the club holds, and what the screen shows", async () => {
    await lost();
    club.answers = true;
    put(set, 1, 4);
    await send();
    expect(club.held[id], club.sends.join("\n")).toEqual([4, n, n, n]);
    expect(strokes().cards[set]).toEqual([4, n, n, n]);
    expect(phone.text()).not.toContain("Not saved yet");
  });

  it("the 4 put back with no signal, and the page opened again: it is still here, and it goes", async () => {
    await lost();
    club.signal = false;
    put(set, 1, 4);
    await send();
    await openAgain(screen);
    expect(strokes().cards[set], "the 4 was dropped for the club's 5").toEqual([4, n, n, n]);
    await send();
    expect(club.held[id], club.sends.join("\n")).toEqual([4, n, n, n]);
  });

  it("somebody else has put a 6 there since: asked, never settled in silence", async () => {
    await lost();
    Object.assign(club, { answers: true });
    club.held[id] = [6, n, n, n];
    put(set, 1, 4);
    await send();
    expect(club.held[id]).toEqual([6, n, n, n]);
    expect(phone.text()).toMatch(/This card (was )?changed (while you had it open|somewhere else)/);
    await press("Keep mine");
    await send();
    expect(club.held[id], club.sends.join("\n")).toEqual([4, n, n, n]);
  });

  it.runIf(keeps)("until it has gone, the screen says it is not saved", async () => {
    await lost();
    club.signal = false;
    put(set, 1, 4);
    await send();
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole)");
  });

  it.runIf(!keeps)("until the club has answered, the hole is not marked Sent", async () => {
    await lost();
    club.signal = false;
    put(set, 1, 4);
    await send();
    expect(strokes().sync![0]).toBe("phone");
    Object.assign(club, { signal: true, answers: true });
    await wait(40_000);
    expect(strokes().sync![0]).toBe("sent");
    expect(club.held[id]).toEqual([4, n, n, n]);
  });
});

describe("a player's phone, on who won each hole", () => {
  type SaveHoles = (id: string, sent: HoleResult[], read: HoleResult[]) => Promise<{ ok: boolean; error?: string; holes?: HoleResult[] }>;
  const atOnce: SaveHoles = async (_id, sent, read) => {
    const res = club.save!("match", sent, read);
    return { ok: res.ok, error: res.words, holes: res.stored };
  };
  const drawnWith = (saveHoles: SaveHoles) => function TapCard() { return (
    <MatchKeeper
      match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes: (club.held.match ?? [n, n, n, n]) as HoleResult[] }}
      holes={4} pars={[4, 4, 4, 4]} stageId="s1" saveResult={async () => ({ ok: true })} saveHoles={saveHoles}
    />
  ); };
  const screen = drawnWith(atOnce);
  const tap = async (hole: number, v: HoleResult) => {
    act(() => taps().onPick(hole - 1, v));
    await wait(1_000);
  };
  /** Ann won the 1st, at the club. Ben is tapped by mistake: it lands, and its answer is lost. */
  const lost = async () => {
    club.held.match = ["A", n, n, n];
    await open(screen);
    expect(taps().holes, "CONTROL: the card opens on Ann's hole").toEqual(["A", n, n, n]);
    club.answers = false;
    await tap(1, "B");
    expect(club.held.match, "CONTROL: Ben's hole reached the club").toEqual(["B", n, n, n]);
  };

  it("CONTROL: answered, the hole put back is stored", async () => {
    club.held.match = ["A", n, n, n];
    await open(screen);
    await tap(1, "B");
    expect(club.held.match).toEqual(["B", n, n, n]);
    await tap(1, "A");
    expect(club.held.match).toEqual(["A", n, n, n]);
  });

  it("put back, Ann's hole is what the club holds and what the screen shows", async () => {
    await lost();
    club.answers = true;
    await tap(1, "A");
    expect(club.held.match, club.sends.join("\n")).toEqual(["A", n, n, n]);
    expect(taps().holes).toEqual(["A", n, n, n]);
    expect(taps().sync[0]).toBe("sent");
  });

  it("until the club has answered, the hole is not marked Sent", async () => {
    await lost();
    club.signal = false;
    await tap(1, "A");
    expect(taps().sync[0]).toBe("phone");
  });

  it("put back with no signal, and the page opened again: it is still here, and it goes", async () => {
    await lost();
    club.signal = false;
    await tap(1, "A");
    await openAgain(screen);
    await wait(1_000);
    expect(club.held.match, club.sends.join("\n")).toEqual(["A", n, n, n]);
    expect(taps().holes).toEqual(["A", n, n, n]);
  });

  it.each([["left open", false], ["opened again", true]] as const)("put back while the save was still out, its answer lost after, the page %s: it goes all the same", async (_what, again) => {
    club.held.match = ["A", n, n, n];
    // Ben's hole is stored at once, and its answer is lost two seconds later.
    let first = true;
    await open(
      drawnWith(async (id, sent, read) => {
        const answer = await atOnce(id, sent, read);
        if (!first) return answer;
        first = false;
        await new Promise((r) => setTimeout(r, 2_000));
        club.signal = !again;
        throw new TypeError("Failed to fetch");
      }),
    );
    await tap(1, "B");
    expect(club.held.match, "CONTROL: Ben's hole reached the club").toEqual(["B", n, n, n]);
    await tap(1, "A");
    expect(first, "CONTROL: that save is still out").toBe(false);
    await wait(2_000);
    if (again) await openAgain(screen);
    await wait(40_000);
    expect(club.held.match, club.sends.join("\n")).toEqual(["A", n, n, n]);
  });

  it("the other side has tapped it halved since: asked", async () => {
    await lost();
    club.answers = true;
    club.held.match = ["H", n, n, n];
    await tap(1, "A");
    expect(club.held.match).toEqual(["H", n, n, n]);
    expect(phone.text()).toContain("Somebody else has a different result");
  });
});

describe("a casual round's side card with one score on it", () => {
  it.each([
    ["CONTROL: one of two scores taken off", [4, 5, n, n], [n, 5, n, n]],
    ["the only score taken off", [4, n, n, n], [n, n, n, n]],
  ])("%s: the club is told", async (_what, before, after) => {
    club.held[keyOf(ANN)] = before;
    await open(sides(true, [ANN]));
    put(keyOf(ANN), 1, n);
    await wait(1_000);
    expect(club.held[keyOf(ANN)], club.sends.join("\n")).toEqual(after);
  });

  it("a card with nothing on it, here or at the club, is never sent", async () => {
    await open(sides(true, [ANN]));
    await wait(5_000);
    expect(club.sends).toEqual([]);
  });
});

describe.each([
  ["the console", false, () => press(/Save scores/)],
  ["a casual round", true, () => wait(1_000)],
] as const)("%s: a side drawn onto an open screen with four scores at the club", (_what, casual, send) => {
  const late = keyOf(BEA);
  const FOUR = [4, 5, 4, 3];
  const arrives = async () => {
    await open(sides(casual, [ANN]));
    expect(Object.keys(strokes().cards), "CONTROL: one side to start with").toEqual([keyOf(ANN)]);
    club.held[late] = FOUR;
    phone.show(sides(casual, [ANN, BEA])());
    await wait(10);
    expect(strokes().cards[late], "CONTROL: the late side is drawn with its scores").toEqual(FOUR);
  };

  it("nothing on it is said to be unsaved, and it is not sent by itself", async () => {
    await arrives();
    expect(phone.text()).not.toContain("Not saved yet");
    put(keyOf(ANN), 1, 5);
    await send();
    if (casual) expect(club.sends.filter((x) => x.startsWith(late))).toEqual([]);
    expect(club.held[late], club.sends.join("\n")).toEqual(FOUR);
  });

  it("one hole put right on it: the other three stand, here and at the club", async () => {
    await arrives();
    put(late, 1, 6);
    expect(strokes().cards[late]).toEqual([6, 5, 4, 3]);
    await send();
    expect(club.held[late], club.sends.join("\n")).toEqual([6, 5, 4, 3]);
  });

  it("the page opened again, and Save pressed with nothing typed: all four stand", async () => {
    await arrives();
    await open(sides(casual, [ANN, BEA]));
    expect(strokes().cards[late]).toEqual(FOUR);
    await send();
    expect(club.held[late], club.sends.join("\n")).toEqual(FOUR);
  });

  it("a hole on it cleared by hand is cleared, and that one alone", async () => {
    await arrives();
    put(late, 4, n);
    await send();
    expect(club.held[late], club.sends.join("\n")).toEqual([4, 5, 4, n]);
  });
});
