import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { PlayCardStep } from "@/components/PlayCardStep";
import type { PlayProps } from "@/components/PlayShell";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { cardConflictWords, tapConflictWords, writeWhatChanged, type CardCell, type HoleConflict } from "@/lib/domain/card-write";
import { marginToHoles } from "@/lib/domain/match";
import type { KeptHole } from "@/lib/domain/phone-card";
import { NO_NINES, resultOnlyColumn } from "@/lib/domain/result-only";
import { refusedOver, resultOver, type ResultSaved } from "@/lib/domain/result-over-holes";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * THREE RARE WAYS A SCORE IS LOST WHILE SAVES ARE ON THEIR WAY (20 Dec 2026). Written before the fix.
 *
 *   1. A tap made between two sends is undone by the answer to the second.
 *   2. "Use theirs" pressed while a resend is out puts their OLD result over the one they have since put right.
 *   3. 4, then 5 (no answer came), then 4 again: the club ends on 5 while the phone says 4.
 *
 * The right answer in every row is the last thing a person typed for the hole, knowing what the screen showed them. Nothing
 * here is read off the code. The real screens, their queues, timers and the phone's own store; the rows marked EXPECTED RED
 * TODAY say in the name what the club or the screen ends on now.
 *
 * FOR WHOEVER BUILDS THE FIX: `clubWrites` is the stand-in for the server's rule, and the stand-ins for the actions below it
 * only carry what the screen sends. If a save comes to say more than its card and what it read (an order number, say), carry
 * it through there. The steps and the right answers stay as they are.
 */
type Cell = number | "A" | "B" | "H" | null;
type Card = Cell[];
type Said = { ok: boolean; stored: Card; words: string };
/** A save that has left the phone. It reaches the club when it `arrive`s; the phone hears by `answer`, or never (`lose`). */
type Save = { waiting: boolean; arrive: () => void; answer: () => void; lose: () => void };
type Drawn = {
  holes?: Card | number;
  onPick?: (hole: number, v: Cell) => void;
  cards?: Record<string, Card>;
  onSet?: (id: string, hole: number, v: Cell) => void;
};

const drawn = vi.hoisted(() => ({ now: null as null | Drawn }));
const club = vi.hoisted(() => ({
  held: [] as Cell[],
  sends: [] as Save[],
  send: null as null | ((sent: Cell[], read: Cell[]) => Promise<Said>),
}));
const n = null;

/** THE CLUB: the holes a phone changed are written where the club still holds what it read, and refused in words where not. */
const clubWrites = (sent: Card, read: Card): Said => {
  const verdict = writeWhatChanged<Cell>({ read, sent, stored: club.held });
  if (verdict.ok) {
    club.held = verdict.card;
    return { ok: true, stored: [...club.held], words: "" };
  }
  const tapped = verdict.conflicts.some((c) => typeof c.mine === "string" || typeof c.theirs === "string");
  const words = tapped ? tapConflictWords(verdict.conflicts) : cardConflictWords(verdict.conflicts as HoleConflict[]);
  return { ok: false, stored: [...club.held], words };
};

/** One request on its way. It is written once, when it arrives, whatever the phone has been told by then. */
const post = <T,>(write: () => T): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    let said: { answer: T } | null = null;
    const arrive = () => (said ??= { answer: write() }).answer;
    const one: Save = {
      waiting: true,
      arrive: () => void arrive(),
      answer: () => {
        one.waiting = false;
        resolve(arrive());
      },
      lose: () => {
        one.waiting = false;
        reject(new TypeError("Failed to fetch"));
      },
    };
    club.sends.push(one);
  });

/** Holed out in what was typed, as the row says of it (`pick-up-mark.ts`). */
const holedOut = (card: Card) => card.map((v) => (v === null ? null : false));

vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: Drawn) => ((drawn.now = p), null) }));
vi.mock("@/components/HoleResultCard", () => ({ HoleResultCard: (p: Drawn) => ((drawn.now = p), null) }));
vi.mock("@/components/PlayShell", () => ({ Shell: (p: { children: ReactElement }) => <div>{p.children}</div> }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("next/dynamic", () => {
  const Nothing = () => null;
  return { default: () => Nothing };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/actions/play", () => ({
  leavePlay: vi.fn(),
  certifyPlayCard: vi.fn(),
  savePlayCard: async (sent: Card, opts: { read: Card }) => {
    const res = await club.send!(sent, opts.read);
    return res.ok ? { ok: true, card: res.stored } : { ok: false, error: res.words, card: res.stored };
  },
}));
vi.mock("@/app/actions/tournament", () => ({
  readScorecardPhoto: vi.fn(),
  approveScorecard: vi.fn(),
  saveTeamScorecard: vi.fn(),
  saveScorecard: async (_stage: string, _id: string, sent: Card, _revision: unknown, read: Card) => {
    const res = await club.send!(sent, read);
    const pickUps = holedOut(res.stored);
    return res.ok ? { ok: true, stored: res.stored, storedPickUps: pickUps } : { ok: false, conflict: { strokes: res.stored, pickUps, words: res.words } };
  },
  saveScorecards: async (_stage: string, cards: { playerId: string; strokes: Card; read: Card }[]) =>
    Promise.all(
      cards.map(async ({ playerId, strokes, read }) => {
        const res = await club.send!(strokes, read);
        const pickUps = holedOut(res.stored);
        return res.ok ? { playerId, ok: true, stored: res.stored, pickUps } : { playerId, ok: false, error: res.words, theirs: res.stored, pickUps };
      }),
    ),
  saveTeamScorecards: async (cards: { strokes: Card; read: Card }[]) =>
    Promise.all(
      cards.map(async ({ strokes, read }) => {
        const res = await club.send!(strokes, read);
        return res.ok ? { ok: true, stored: res.stored } : { ok: false, error: res.words, theirs: res.stored };
      }),
    ),
}));

/**
 * One screen a score is entered on, and the figures its rows use. `mine` is this person's, `other` the other phone's,
 * `third` anything else; `one` and `oneAgain` are hole 1 as first entered and as put right; `three` is hole 3.
 */
type Door = {
  name: string;
  id: string;
  screen: () => ReactElement;
  /** The button that sends it, where nothing goes by itself. */
  save?: RegExp;
  mine: Cell;
  other: Cell;
  third: Cell;
  one: Cell;
  oneAgain: Cell;
  three: Cell;
};
const WON = { mine: "B", other: "A", third: "H", one: "A", oneAgain: "H", three: "H" } as const;
const STROKES = { mine: 4, other: 6, third: 7, one: 5, oneAgain: 3, three: 5 } as const;
const four = { pars: [4, 4, 4, 4], strokeIndex: [1, 2, 3, 4], holes: 4 };
const pair = { id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0 };
const figures = () => club.held as (number | null)[];

const TAPPED: Door = {
  ...WON,
  name: "a match tapped hole by hole",
  id: "",
  screen: () => (
    <MatchKeeper
      match={{ ...pair, holes: club.held as HoleResult[] }} holes={4} pars={four.pars} stageId="s1" saveResult={async () => ({ ok: true })}
      saveHoles={async (_id, holes, read) => {
        const res = await club.send!(holes, read);
        const stands = res.stored as HoleResult[];
        return res.ok ? { ok: true, holes: stands } : { ok: false, error: res.words, holes: stands };
      }}
    />
  ),
};
const onStrokes = (sideBall: boolean) => (
  <MatchStrokeKeeper
    {...four} yards={[]} firstHole={1} stageId="s1" holderId="ann" holderName="Ann Zz"
    match={{ ...pair, holes: [n, n, n, n] }} card={{ strokes: club.held as CardCell[], pickUps: sideBall, shots: [], sideBall }}
    save={async (_id: string, sent: CardCell[], read: CardCell[]) => {
      const res = await club.send!(sent as Card, read as Card);
      const stands = res.stored as (number | null)[];
      return res.ok ? { ok: true, card: stands, cells: stands } : { ok: false, error: res.words, card: stands, theirs: stands };
    }}
  />
);
const MATCH_CARD: Door = { ...STROKES, name: "a player's own card in a match", id: "me", screen: () => onStrokes(false) };
const SIDE_CARD: Door = { ...STROKES, name: "a side's one ball in a match, on a phone", id: "me", screen: () => onStrokes(true) };
const ROUND_CODE: Door = {
  ...STROKES,
  name: "a player's own card by round code",
  id: "me",
  screen: () => (
    <PlayCardStep {...({ stage: "card", stageId: "s1", playerId: "ann", playerName: "Ann Zz", holes: 4, pars: four.pars, card: figures() } as PlayProps)} />
  ),
};
const deskStrokes = (casual: boolean) => (
  <StrokePlayEntry
    {...four} casual={casual} yards={[]} stageId="s1" players={[{ id: "ann", name: "Ann Zz", handicap: 0 }] as never}
    cardsByPlayer={{ ann: figures().map((v) => (v === null ? null : `H${v}`)) as KeptHole[] }}
  />
);
const DESK_CASUAL: Door = { ...STROKES, name: "Score entry's stroke card that saves by itself", id: "ann", screen: () => deskStrokes(true) };
const DESK_SAVED: Door = { ...STROKES, name: "Score entry's stroke card with its Save button", id: "ann", screen: () => deskStrokes(false), save: /Save scorecard/ };
const DESK_SIDE: Door = {
  ...STROKES,
  name: "Score entry's side card that saves by itself",
  id: "ta::ann",
  screen: () => (
    <TeamEntryClient
      {...({
        ...four, casual: true, stageId: "s1", round: "R1", note: "",
        teams: [{
          teamId: "ta", teamName: "Ann & Bea", matchId: "", opponentName: "", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0,
          cards: [{ playerId: "ann", playerName: "Ann Zz", handicap: 0, strokes: figures() }],
        }],
      } as unknown as Parameters<typeof TeamEntryClient>[0])}
    />
  ),
};

let phone: Awaited<ReturnType<typeof pressable>>;
let door: Door;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const open = async (d: Door, held: Card) => {
  door = d;
  club.held = [...held];
  phone.show(d.screen());
  await wait(10);
};
const screen = (): Card => {
  const now = drawn.now!;
  return [...(now.onPick ? (now.holes as Card) : now.cards![door.id])];
};
/** The person gives a hole its score, and presses Save where the screen has one. */
const enter = async (hole: number, v: Cell) => {
  act(() => {
    const now = drawn.now!;
    if (now.onPick) now.onPick(hole - 1, v);
    else now.onSet!(door.id, hole - 1, v);
  });
  if (door.save) phone.press(phone.button(door.save));
  await wait(0);
};
const asking = () => phone.box.all().some((x) => x.nodeName === "BUTTON" && x.textContent === "Use theirs");
const out = () => club.sends.filter((s) => s.waiting);
/** The next save to leave the phone, still on its way. */
const nextOut = async (): Promise<Save> => {
  for (let i = 0; i < 40 && out().length === 0; i += 1) await wait(100);
  expect(out().length, "CONTROL: one save is on its way").toBe(1);
  return out()[0];
};
const doing = (f: () => void) => act(async () => f());
/** Every save that leaves now arrives and is answered, past the retry after fifteen seconds. */
const settle = async () => {
  for (let t = 0; t < 20_000; t += 500) {
    for (const s of out()) await doing(s.answer);
    await wait(500);
  }
};

beforeEach(async () => {
  vi.useFakeTimers();
  club.held = [];
  club.sends = [];
  club.send = (sent, read) => post(() => clubWrites(sent, read));
  phone = await pressable(<i />);
  const node = Object.getPrototypeOf(phone.box) as { scrollIntoView?: () => void };
  node.scrollIntoView = () => {};
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("confirm", () => true);
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/**
 * 1. A TAP BETWEEN TWO SENDS.
 *
 * Hole 2 is this phone's B, and the other phone has since made it A. The person taps hole 1 and puts it right while that
 * save is out, so a second save follows the first at once. The first answer brings the other phone's A onto the screen.
 * The person sees it, disagrees, and taps B back while the second save is still out.
 */
const twoSends = async (d: Door) => {
  await open(d, [n, d.mine, n, n]);
  club.held = [n, d.other, n, n];
  await enter(1, d.one);
  const first = await nextOut();
  await enter(1, d.oneAgain);
  await doing(first.answer);
  expect(screen(), "CONTROL: the other phone's hole 2 has come onto this screen").toEqual([d.oneAgain, d.other, n, n]);
  return nextOut();
};
/** What the club and the screen have once everything has been answered, and what the club has after the next hole. */
const afterwards = async (d: Door) => {
  await settle();
  const then = { club: [...club.held], screen: screen(), asked: asking() };
  await enter(3, d.three);
  await settle();
  return { ...then, clubAfterHole3: [...club.held] };
};
const stands = (d: Door, two: Cell) => ({ club: [d.oneAgain, two, n, n], screen: [d.oneAgain, two, n, n], asked: false, clubAfterHole3: [d.oneAgain, two, d.three, n] });
const tapsItBack = async (d: Door) => {
  const second = await twoSends(d);
  await enter(2, d.mine);
  await doing(second.answer);
  expect(await afterwards(d)).toEqual(stands(d, d.mine));
};

describe.each([TAPPED, MATCH_CARD, SIDE_CARD])("1. a tap between two sends: $name", (d) => {
  it("EXPECTED RED TODAY: hole 2 put back to mine while the second save is out stands (today the screen turns to the other phone's, and the next hole writes theirs over mine)", () => tapsItBack(d));
});
describe.each([ROUND_CODE, DESK_CASUAL, DESK_SIDE])("1. a tap between two sends: $name", (d) => {
  it("right today, must stay: hole 2 put back to mine while the second save is out stands", () => tapsItBack(d));
});
describe.each([TAPPED, MATCH_CARD, SIDE_CARD, ROUND_CODE, DESK_CASUAL, DESK_SIDE])("1. a tap between two sends, beside it: $name", (d) => {
  it("right today, must stay: hole 2 given a third score there stands", async () => {
    const second = await twoSends(d);
    await enter(2, d.third);
    await doing(second.answer);
    expect(await afterwards(d)).toEqual(stands(d, d.third));
  });

  it("right today, must stay: hole 2 left alone there is the other phone's, shown and kept, and nobody is asked", async () => {
    const second = await twoSends(d);
    await doing(second.answer);
    expect(await afterwards(d)).toEqual(stands(d, d.other));
  });
});

/**
 * 2. A CHOICE MADE WHILE A RESEND IS OUT.
 *
 * Both phones gave hole 2 a score: this one B, the other A. The person is asked, and taps hole 3 first, so the card goes
 * again with B still on it. While it is on its way they answer the question.
 */
const askedWithAResendOut = async (d: Door) => {
  await open(d, [n, n, n, n]);
  club.held = [n, d.other, n, n];
  await enter(2, d.mine);
  await doing((await nextOut()).answer);
  expect([asking(), club.held[1]], "CONTROL: asked, and nothing written over").toEqual([true, d.other]);
  await enter(3, d.three);
  return nextOut();
};
const press = async (name: string) => {
  phone.press(phone.button(name));
  await wait(0);
};

describe.each([TAPPED, MATCH_CARD, SIDE_CARD])("2. a choice made while a resend is out: $name", (d) => {
  /** Both people now say B. Today the club is left with A, which nobody says: the A this person took, and the other has put right. */
  it("EXPECTED RED TODAY: Use theirs, and the other phone has just changed theirs to mine: theirs stands (today their old score is written over it, and nobody is asked)", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Use theirs");
    club.held = [n, d.mine, n, n];
    await doing(resend.answer);
    await settle();
    expect(club.held).toEqual([n, d.mine, d.three, n]);
    expect(asking() || screen()[1] === d.mine, "the screen shows what the club holds, or asks").toBe(true);
  });

  it("right today, must stay: Use theirs, and nothing else has changed: theirs, with hole 3 in", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Use theirs");
    await doing(resend.answer);
    await settle();
    expect({ club: club.held, screen: screen(), asked: asking() }).toEqual({ club: [n, d.other, d.three, n], screen: [n, d.other, d.three, n], asked: false });
  });

  /** A fix that stops counting the resend's B as this phone's own leaves that B at the club: the person has taken it back. */
  it("right today, must stay: Use theirs, and the other phone has taken its score off, so the resend put mine in: mine does not stay", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Use theirs");
    club.held = [n, n, n, n];
    await doing(resend.arrive);
    expect(club.held, "CONTROL: the resend wrote my score where the other phone had cleared it").toEqual([n, d.mine, d.three, n]);
    await doing(resend.answer);
    await settle();
    expect(club.held).toEqual([n, d.other, d.three, n]);
    expect(screen()).toEqual([n, d.other, d.three, n]);
  });

  it("right today, must stay: Use theirs, and the other phone has given it a third score: the third stands and shows", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Use theirs");
    club.held = [n, d.third, n, n];
    await doing(resend.answer);
    await settle();
    expect(club.held).toEqual([n, d.third, d.three, n]);
    expect(screen()).toEqual([n, d.third, d.three, n]);
  });

  it("right today, must stay: Keep mine, and nothing else has changed: mine, with hole 3 in", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Keep mine");
    await doing(resend.answer);
    await settle();
    expect({ club: club.held, screen: screen(), asked: asking() }).toEqual({ club: [n, d.mine, d.three, n], screen: [n, d.mine, d.three, n], asked: false });
  });

  it("right today, must stay: Keep mine, and the other phone has just changed theirs to mine: mine, and nobody is asked again", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Keep mine");
    club.held = [n, d.mine, n, n];
    await doing(resend.answer);
    await settle();
    expect({ club: club.held, screen: screen(), asked: asking() }).toEqual({ club: [n, d.mine, d.three, n], screen: [n, d.mine, d.three, n], asked: false });
  });

  it("right today, must stay: Keep mine, and the other phone has given it a third score: nothing is written over it, and this person is asked again", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Keep mine");
    club.held = [n, d.third, n, n];
    await doing(resend.answer);
    await settle();
    expect([club.held[1], asking()]).toEqual([d.third, true]);
  });
});

/**
 * 3. A SAVE WHOSE ANSWER WAS LOST.
 *
 * Hole 1 is 4. The person makes it 5, the phone loses the signal and never hears; they look again and make it 4. Only this
 * person has touched the hole, so the club has 4 whenever the 5 got there: before the 4, after it, or never.
 */
const backAgain = async (d: Door, then: Cell, the5: "never arrives" | "arrives first" | "arrives last", meanwhile: () => void = () => {}) => {
  await open(d, [d.mine, n, n, n]);
  await enter(1, d.other);
  const unheard = await nextOut();
  if (the5 === "arrives first") await doing(unheard.arrive);
  await doing(unheard.lose);
  meanwhile();
  await enter(1, then);
  await settle();
  if (the5 === "arrives last") await doing(unheard.arrive);
  await settle();
  return { club: club.held[0], screen: screen()[0] };
};
const EVERY_DOOR = [TAPPED, MATCH_CARD, SIDE_CARD, ROUND_CODE, DESK_CASUAL, DESK_SAVED, DESK_SIDE];

describe.each(EVERY_DOOR)("3. a save whose answer was lost: $name", (d) => {
  it("EXPECTED RED TODAY: changed and changed back, the lost save arriving LAST: the last score typed stands (today the club ends on the one taken back, and this screen says nothing)", async () => {
    expect(await backAgain(d, d.mine, "arrives last")).toEqual({ club: d.mine, screen: d.mine });
  });

  it("EXPECTED RED TODAY: changed and changed back, the lost save having arrived FIRST: the last score typed stands (today changing it back is read as no change, and the club keeps the one taken back)", async () => {
    expect(await backAgain(d, d.mine, "arrives first")).toEqual({ club: d.mine, screen: d.mine });
  });

  it("right today, must stay: changed and changed back, the lost save never arriving", async () => {
    expect(await backAgain(d, d.mine, "never arrives")).toEqual({ club: d.mine, screen: d.mine });
  });

  it("right today, must stay: changed to a third score, the lost save arriving last is refused", async () => {
    expect(await backAgain(d, d.third, "arrives last")).toEqual({ club: d.third, screen: d.third });
  });

  it("right today, must stay: another phone's hole, put in meanwhile, is untouched by the lost save arriving last", async () => {
    await backAgain(d, d.mine, "arrives last", () => {
      club.held = [club.held[0], n, d.three, n];
    });
    expect(club.held.slice(1)).toEqual([n, d.three, n]);
  });
});

/** The same, where the finished match is typed in: 2&1 is corrected to 3&2, nothing is heard, and it is put back to 2&1. */
describe("3. a save whose answer was lost: the Final result form", () => {
  const column = (margin: string) => {
    const holes = marginToHoles("A", margin, 6);
    return { holes, resultOnly: resultOnlyColumn(holes, NO_NINES) };
  };
  let row: { holes: string; resultOnly: string };
  const rowOf = (margin: string) => ({ holes: JSON.stringify(column(margin).holes), resultOnly: column(margin).resultOnly });
  /** The club's rule for a result over a match already entered (`resultOver`), as `applyMatchResult` asks it. */
  const clubWritesResult = (margin: string, startedFrom: HoleResult[][]): ResultSaved => {
    const over = resultOver({ row, total: 6, writing: column(margin), startedFrom });
    if (over !== "write" && over !== "already") return refusedOver(over);
    row = rowOf(margin);
    return { ok: true };
  };
  const save = async (margin: string) => {
    const input = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.inputMode === "text")[0];
    act(() => (input.props.onChange as (e: unknown) => void)({ target: { value: margin } }));
    phone.press(phone.button("Save result"));
    await wait(10);
  };
  const corrected = async (then: string, the32: "never arrives" | "arrives first" | "arrives last") => {
    row = rowOf("2&1");
    phone.show(
      <MatchKeeper
        match={{ ...pair, holes: column("2&1").holes, resultOnly: NO_NINES }} holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1"
        saveHoles={async () => ({ ok: true })} saveResult={(_id, _winner, margin, _nines, startedFrom) => post(() => clubWritesResult(margin, startedFrom))}
      />,
    );
    await wait(10);
    await save("3&2");
    const unheard = await nextOut();
    if (the32 === "arrives first") await doing(unheard.arrive);
    await doing(unheard.lose);
    await wait(10);
    await save(then);
    await settle();
    if (the32 === "arrives last") await doing(unheard.arrive);
    await settle();
    return row;
  };

  it("EXPECTED RED TODAY: 2&1, then 3&2 with no answer, then 2&1, the 3&2 arriving LAST: the club has 2&1 (today it ends on 3&2 under \"Result saved\")", async () => {
    expect(await corrected("2&1", "arrives last")).toEqual(rowOf("2&1"));
  });

  it("right today, must stay: the 3&2 having arrived first, the person is asked, and 2&1 stands", async () => {
    expect(await corrected("2&1", "arrives first")).toEqual(rowOf("2&1"));
  });

  it("right today, must stay: the 3&2 never arriving", async () => {
    expect(await corrected("2&1", "never arrives")).toEqual(rowOf("2&1"));
  });

  it("right today, must stay: changed to 1 UP instead, the 3&2 arriving last is refused", async () => {
    expect(await corrected("1 UP", "arrives last")).toEqual(rowOf("1 UP"));
  });
});
