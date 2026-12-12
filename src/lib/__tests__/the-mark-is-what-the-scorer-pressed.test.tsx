import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupScoring } from "@/components/GroupScoring";
import { PlayCardStep } from "@/components/PlayCardStep";
import { PlayerCard } from "@/components/PlayerCard";
import type { PlayProps } from "@/components/PlayShell";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { marksAfterWrite, type PickUpMark } from "@/lib/domain/pick-up-mark";
import { pendingKey } from "@/lib/domain/pending-card";
import { act, pressable } from "./pressable";

/**
 * A HOLE IS A PICK-UP ONLY WHERE SOMEBODY PRESSED PICKED UP (N-PK2, N-PK2B, N-PK3, 12 Dec 2026).
 *
 * Every screen that keeps a Stableford card sent the number alone, and the app took a 6 HOLED on a par 4 for a pick-up
 * because 6 is the figure a pick-up is recorded as: the player saw an X and lost the skin. Walked here on each screen,
 * with its real saves and the phone's own store, against a club that keeps the marks as the server does
 * (`marksAfterWrite`). What draws the holes is stood in for.
 *
 * Every card: par 4s, nobody receives a stroke, so a pick-up is recorded as 6 (Rule 21.1b: no points; Rules of
 * Handicapping 3.1b: net double bogey, 4 + 2).
 */
type Card = (number | null)[];
type Marks = PickUpMark[];
type Says = { pickUps?: Marks; readPickUps?: Marks; read?: Card; playerId?: string };
type Drawn = {
  cards: Record<string, Card>;
  pickedUp?: Record<string, boolean[]>;
  onSet: (id: string, hole: number, v: number | null) => void;
  onPickUp?: (id: string, hole: number, on: boolean) => void;
};
type Grid = { strokes: Card; pickedUp?: boolean[]; onSet?: (hole: number, v: number | null) => void; onPickUp?: (hole: number, on: boolean) => void };

const drawn = vi.hoisted(() => ({ hole: null as unknown, grid: null as unknown }));
const club = vi.hoisted(() => ({ write: null as unknown as (strokes: (number | null)[], says: unknown) => unknown }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: unknown) => ((drawn.hole = p), null) }));
vi.mock("@/components/ScorecardTable", () => ({ ScorecardTable: (p: unknown) => ((drawn.grid = p), null) }));
vi.mock("@/components/PlayShell", () => ({ Shell: (p: { children: ReactElement }) => <div>{p.children}</div> }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/" }));
vi.mock("@/app/actions/tournament", () => ({
  saveScorecard: async (_stage: string, _player: string, strokes: Card, _revision: unknown, _read: unknown, says: Says) => {
    const w = club.write(strokes, says) as { stored: Card; marks: Marks };
    return { ok: true, revision: "r", status: "entered", stored: w.stored, storedPickUps: w.marks };
  },
  saveScorecards: async (_stage: string, cards: Array<{ playerId: string; strokes: Card } & Says>) =>
    cards.map((c) => {
      const w = club.write(c.strokes, c) as { stored: Card; marks: Marks };
      return { playerId: c.playerId, ok: true, stored: w.stored, pickUps: w.marks };
    }),
  certifyScorecard: vi.fn(),
  disputeScorecard: vi.fn(),
}));
vi.mock("@/app/actions/play", () => ({
  leavePlay: vi.fn(),
  certifyPlayCard: vi.fn(),
  savePlayCard: async (strokes: Card, says: Says) => {
    const w = club.write(strokes, says) as { stored: Card; marks: Marks };
    return { ok: true, card: w.stored, pickUps: w.marks };
  },
}));

/** A signed-in player is asked before holes found on the phone go; the other screens send them by themselves. */
const SEND_THESE = "Send these holes";
const HOLES = 3;
const PARS = [4, 4, 4];
const BLANK: Card = [null, null, null];
/** The row, and every save it was sent. */
let held: { strokes: Card; marks: Marks };
let sends: Array<{ strokes: Card; pickUps?: Marks }>;
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(async () => {
  vi.useFakeTimers();
  held = { strokes: BLANK, marks: [null, null, null] };
  sends = [];
  club.write = (strokes, says) => {
    const { pickUps } = says as Says;
    sends.push({ strokes, pickUps });
    const marks = marksAfterWrite({ storedStrokes: held.strokes, storedMarks: held.marks, written: strokes, said: pickUps ? { kind: "marks", marks: pickUps } : { kind: "not-said" } });
    held = { strokes, marks };
    return { stored: held.strokes, marks: held.marks };
  };
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  phone = await pressable(<i />);
  (Object.getPrototypeOf(phone.box) as { scrollIntoView?: () => void }).scrollIntoView = () => {};
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** One way of keeping a card: draw it, score a hole, pick one up, and look at what it shows. */
type Screen = {
  name: string;
  kept: string;
  show: (card: Card) => ReactElement;
  score: (hole: number, v: number | null) => void;
  pickUp: (hole: number, on: boolean) => void;
  shows: () => { figures: Card; up: boolean[] };
  send: () => Promise<void>;
};
const holeView = (id: string, kept: string) => {
  const now = () => drawn.hole as Drawn;
  return {
    kept,
    score: (hole: number, v: number | null) => act(() => now().onSet(id, hole - 1, v)),
    pickUp: (hole: number, on: boolean) => act(() => now().onPickUp!(id, hole - 1, on)),
    shows: () => ({ figures: now().cards[id], up: now().pickedUp![id] }),
    send: () => wait(2_000),
  };
};
const SCREENS: Screen[] = [
  {
    name: "the round code's card (/play)",
    ...holeView("me", pendingKey("s1", "ann")),
    show: (card) => (
      <PlayCardStep {...({ stage: "card", stageId: "s1", playerId: "ann", playerName: "Ann Zz", holes: HOLES, pars: PARS, strokeIndex: [1, 2, 3], card, scoringBasis: "net", roundFormat: "Stableford" } as PlayProps)} />
    ),
  },
  {
    name: "a signed-in player's own card (/me/card)",
    ...holeView("ann", pendingKey("s1", "ann")),
    show: (card) => (
      <PlayerCard
        stageId="s1" playerId="ann" playerName="Ann Zz" roundLabel="Round 1" holes={HOLES} pars={PARS} yards={[]} strokeIndex={[1, 2, 3]}
        shotsPerHole={[0, 0, 0]} status="entered" initialStrokes={card} pointsTable="standard"
      />
    ),
  },
  {
    name: "a partner's card on the marker's phone",
    ...holeView("ben", pendingKey("s1", "ben")),
    show: (card) => (
      <GroupScoring
        stageId="s1" holes={HOLES} pars={PARS} yards={[]} strokeIndex={[1, 2, 3]} me={{ id: "ann", name: "Ann Zz" }} myStrokes={BLANK} onSetMine={() => {}}
        mySync={["sent", "sent", "sent"]} holding={() => false} partners={[{ id: "ben", name: "Ben Zz", strokes: card, revision: "" }]} pointsTable="standard"
      />
    ),
  },
];
/** The console keeps no copy on the device: one grid, and a Save button. */
const CONSOLE: Screen = {
  name: "Score entry on the console",
  kept: "",
  show: (card) => (
    <StrokePlayEntry
      players={[{ id: "ann", name: "Ann Zz", handicap: 0 }]} pars={PARS} yards={[]} strokeIndex={[1, 2, 3]} holes={HOLES} stageId="s1"
      cardsByPlayer={{ ann: card }} scoringBasis="net" format="Stableford"
    />
  ),
  score: (hole, v) => act(() => (drawn.grid as Grid).onSet!(hole - 1, v)),
  pickUp: (hole, on) => act(() => (drawn.grid as Grid).onPickUp!(hole - 1, on)),
  shows: () => ({ figures: (drawn.grid as Grid).strokes, up: (drawn.grid as Grid).pickedUp! }),
  send: async () => {
    phone.press(phone.button(/Save scorecard/));
    await wait(500);
  },
};

/** A casual round's one screen: no Save button, every changed card sent in one request. */
const CASUAL: Screen = {
  name: "a casual round's card",
  ...holeView("ann", ""),
  show: (card) => (
    <StrokePlayEntry
      casual players={[{ id: "ann", name: "Ann Zz", handicap: 0 }]} pars={PARS} yards={[]} strokeIndex={[1, 2, 3]} holes={HOLES} stageId="s1"
      cardsByPlayer={{ ann: card }} scoringBasis="net" format="Stableford"
    />
  ),
};

for (const s of [...SCREENS, CONSOLE, CASUAL]) {
  describe(s.name, () => {
    const open = async (card: Card = BLANK) => {
      phone.show(s.show(card));
      await wait(0);
    };

    it("a 6 put in on a par 4 is a 6 holed: no X, and it is sent as one", async () => {
      await open();
      s.score(2, 6);
      expect(s.shows()).toEqual({ figures: [null, 6, null], up: [false, false, false] });
      await s.send();
      expect(held).toEqual({ strokes: [null, 6, null], marks: [null, false, null] });
      expect(s.shows().up, "and not after the club has answered").toEqual([false, false, false]);
    });

    it("Picked up is sent as one, with the figure the handicap record keeps", async () => {
      await open();
      s.pickUp(2, true);
      expect(s.shows()).toEqual({ figures: [null, 6, null], up: [false, true, false] });
      await s.send();
      expect(held).toEqual({ strokes: [null, 6, null], marks: [null, true, null] });
      expect(s.shows().up).toEqual([false, true, false]);
    });

    it("pressed by mistake and taken back, then holed in 6: the hole is a 6", async () => {
      await open();
      s.pickUp(2, true);
      s.pickUp(2, false);
      expect(s.shows()).toEqual({ figures: BLANK, up: [false, false, false] });
      s.score(2, 6);
      await s.send();
      expect(held).toEqual({ strokes: [null, 6, null], marks: [null, false, null] });
    });

    it("sent as a pick-up and put right to a 6 after: the same figure, and the mark moves", async () => {
      await open();
      s.pickUp(2, true);
      await s.send();
      s.score(2, 6);
      await s.send();
      expect(sends).toHaveLength(2);
      expect(held).toEqual({ strokes: [null, 6, null], marks: [null, false, null] });
    });

    it("CONTROL: a 6 from before the mark still reads as it did, and saying it was holed is something to send", async () => {
      held = { strokes: [null, 6, null], marks: [null, null, null] };
      await open([null, 6, null]);
      expect(s.shows().up).toEqual([false, true, false]);
      s.score(1, 4);
      await s.send();
      expect(held, "nothing is said for the hole nobody touched").toEqual({ strokes: [4, 6, null], marks: [false, null, null] });
      s.score(2, 6);
      await s.send();
      expect(held).toEqual({ strokes: [4, 6, null], marks: [false, false, null] });
    });
  });
}

for (const s of SCREENS) {
  describe(`${s.name}, with no signal`, () => {
    it("the mark is on the phone with the hole, and goes when the card is opened again", async () => {
      const online = club.write;
      club.write = () => {
        throw new TypeError("Failed to fetch");
      };
      phone.show(s.show(BLANK));
      await wait(0);
      s.pickUp(2, true);
      s.score(3, 6);
      await wait(1_000);
      expect(phone.kept.get(s.kept)).toBe('[null,"P6","H6"]');
      phone.show(<i />);
      club.write = online;
      phone.show(s.show(BLANK));
      await wait(0);
      if (s.name.includes("/me/card")) phone.press(phone.button(SEND_THESE));
      await wait(40_000);
      expect(held).toEqual({ strokes: [null, 6, 6], marks: [null, true, false] });
    });

    it("a hole kept by an older version of the page still lands, with nothing said of it", async () => {
      phone.kept.set(s.kept, "[4,6,null]");
      phone.show(s.show(BLANK));
      await wait(0);
      if (s.name.includes("/me/card")) phone.press(phone.button(SEND_THESE));
      await wait(40_000);
      expect(held).toEqual({ strokes: [4, 6, null], marks: [null, null, null] });
    });
  });
}
