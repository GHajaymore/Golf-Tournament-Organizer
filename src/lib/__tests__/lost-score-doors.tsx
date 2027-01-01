import { createContext, type ComponentProps, type ReactElement } from "react";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { GroupScoring } from "@/components/GroupScoring";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { PlayCardStep } from "@/components/PlayCardStep";
import { PlayerCard } from "@/components/PlayerCard";
import type { PlayProps } from "@/components/PlayShell";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { cardConflictWords, tapConflictWords, writeWhatChanged, type CardCell, type HoleConflict } from "@/lib/domain/card-write";
import type { CardOpens } from "@/lib/domain/card-approval";
import type { HeldMatch } from "@/lib/domain/entry-under";
import { cardRevision, MATCH_CHANGED_ELSEWHERE, overwritesUnseen, overwritesUnseenFromAll, type HoleSync } from "@/lib/domain/pending-card";
import { holedIn, type KeptHole } from "@/lib/domain/phone-card";
import type { ResultOnly } from "@/lib/domain/result-only";
import { ordered, type OrderAnswer, type SaveFrom } from "@/lib/domain/save-order";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable, type Pressable } from "./pressable";

/**
 * THE SCREENS A SCORE IS ENTERED ON, AND A CLUB THAT ANSWERS WHEN THE TEST SAYS SO (20 Dec 2026). Shared by the rows of
 * `no-score-is-lost-between-two-sends` and the hard cases beside it. Import it BEFORE any screen: the stand-ins are here.
 *
 * The real screens, their queues, timers and the phone's own store. Each save waits on its way until the test lets it arrive,
 * be answered, be lost, or be refused.
 *
 * FOR WHOEVER BUILDS THE FIX: `clubWrites` is the one stand-in for the server's rule, and the stand-ins for the actions only
 * carry what a screen sends. If a save comes to say more than it does today (an order number, say), carry it through `Sent`.
 */
export type Cell = number | "A" | "B" | "H" | "P" | null;
export type Card = Cell[];
/** One save as it reaches the club: its card, and whichever of the three ways its screen says what it had read. */
export type Sent = { card: Card; read?: Card; revision?: string; from?: Card[]; id: string; clear?: boolean; /** The order of its presses. These pages are never told the club's number, so they say none: the ordered doors have rows of their own. */ order?: SaveFrom; /** It is a stroke card's own save, the kind a certificate stops, and what it says of one: "open" is Change my card, "change" the desk's yes. */ signs?: true; certificate?: unknown };
/** One side's card of a match, and whose concession its page drew (`concessionMark`): none is said where it drew none. */
export type SideSent = Sent & { concession?: string };
/**
 * `stored` null: refused in words, with no card in the answer. `mayHold`: not ok, and the card was in by then, as the server says
 * of a save that failed half way (`notTaken`). A save refused before it arrived has no such word, for nothing was written.
 */
export type Said = { ok: boolean; stored: Card | null; words: string; mayHold?: boolean; /** What the row says of the signature once the save is in, from a club that keeps one (`ordered-doors`). */ status?: string; /** Refused for the certificate on the card, and whether its player may still open it. */ certified?: CardOpens; /** `stored` is a Final result written out, by the column that says so: from a club that holds one (`aDeskOnTheMatch`). */ resultOnly?: string; /** The Final result the club keeps beneath the holes tapped over it. */ beneath?: { holes: string; resultOnly: string; forfeitedBy: string }; /** The match as the club holds it, with an answer to a side's strokes: from a row that has one. */ match?: HeldMatch } & OrderAnswer;
/** The match in one of Score entry's answers, from a club that says its number; the others here give none, as a page from before had none. */
const asHeld = ({ stored, writeNo, resultOnly = "", beneath }: Said) =>
  stored && writeNo !== undefined ? { match: { holes: JSON.stringify(stored), resultOnly, forfeitedBy: "", absentSide: "", scoreStatus: "pending", kept: beneath ? { ...beneath, by: "holes", absentSide: "", cards: {} } : null, writeNo } } : {};
/** What Certify is answered. */
export type Signed = { ok: boolean; error?: string; writeNo?: number; /** Whether the card still opens, from a club that keeps a certificate (`ordered-doors`). */ opens?: CardOpens; cardChanged?: true; /** Where it was changed: the card the club holds. */ now?: { strokes: (number | null)[]; pickUps: (boolean | null)[]; writeNo: number } };
/** What a door passes on of a refusal, whichever shape its own answer has. */
const perhapsHeld = (res: Said) => (res.mayHold ? { mayHold: true } : {});
/** A club that keeps what was said of each hole beside its figure, for the one row that needs it: `savePlayCard`'s own answer. */
export type MarkedClub = (card: (number | null)[], marks: (boolean | null)[], read: (number | null)[], readMarks: (boolean | null)[]) => Record<string, unknown>;
/** A save that has left the phone. It reaches the club when it `arrive`s; the phone hears by `answer` or `refuse`, or never (`lose`). */
export type Save = { waiting: boolean; arrive: () => void; answer: () => void; lose: () => void; refuse: (words: string) => void };
export type Drawn = {
  holes?: Card | number;
  onPick?: (hole: number, v: Cell) => void;
  cards?: Record<string, Card>;
  onSet?: (id: string, hole: number, v: Cell) => void;
  pickedUp?: Record<string, boolean[]>;
  onPickUp?: (id: string, hole: number, on: boolean) => void;
  /** Where each hole is, on a phone's own card: "Sent", "On your phone". */
  sync?: readonly HoleSync[];
};

/** What each page has drawn last. Page 0 is this phone; page 1 is a second tab of the same browser. */
const drawn = vi.hoisted(() => ({
  pages: {} as Record<number, Drawn>,
  page: null as unknown,
  /** The real cards, where a row presses their buttons (`theRealCards`, `ordered-doors`). Null: only what each was given is kept. */
  draws: null as null | { HoleByHoleCard: (p: Drawn) => ReactElement | null; HoleResultCard: (p: Drawn) => ReactElement | null },
}));
const club = vi.hoisted(() => ({
  held: [] as Cell[],
  sends: [] as Save[],
  send: null as null | ((sent: Sent) => Promise<Said>),
  marked: null as null | MarkedClub,
  /** Every save that left the phone, as it was sent: what a row prints when one went that should not have. */
  carried: [] as Sent[],
  /** Every card signed. */
  signed: [] as string[],
  /** What the club makes of Certify. Null: every card is signed, and no number said. */
  signs: null as null | ((shown?: string) => Signed | Promise<Signed>),
  /** What the club makes of a flag. Null: it is taken, and the row says nothing of it. */
  flags: null as null | (() => Signed),
  /** Score entry's Final result, where a row has a club that takes one (`aDeskWithAResult`). */
  result: null as null | ((winner: "A" | "B" | "H", margin: string, from: HoleResult[][], order?: SaveFrom, nines?: ResultOnly | null) => Promise<unknown>),
  /** The mark sent beside each figure is read, and a hole said to be picked up is a "P" at the club. Only the rows that offer one ask for it. */
  marks: false,
  /** What is drawn where a page waits for another file (`next/dynamic`), by what that part is given. Null: nothing. */
  part: null as null | ((given: Record<string, unknown>) => ReactElement | null),
}));
export { club, drawn };
/** Certify, at either of its doors. `shown`: the card on the phone, by its revision. */
const certifies = async (door: string, shown?: string): Promise<Signed> => {
  const said: Signed = club.signs ? await club.signs(shown) : { ok: true };
  if (said.ok) club.signed.push(door);
  return said;
};
export const n = null;
const Page = createContext(0);
drawn.page = Page;

/**
 * THE CLUB, by the rule of the door the save came through:
 * - it says what it READ: the holes it changed are written where the club still holds what was read, else refused;
 * - it names the cards it may have STARTED FROM (Score entry's tapped match): the whole card, where one of them is held;
 * - it names a REVISION (the signed-in card): the whole card, where that revision is held;
 * - it is the Clear button: every hole comes off.
 */
export const clubWrites = (sent: Sent): Said => {
  const refused = (words: string, stored: Card | null): Said => ({ ok: false, stored, words });
  // Change my card: the certificate comes off, and the figures that came with it are not looked at.
  if (sent.certificate === "open") return { ok: true, stored: [...club.held], words: "", status: "entered" };
  if (sent.clear) {
    club.held = club.held.map(() => null);
    return { ok: true, stored: [...club.held], words: "" };
  }
  if (sent.read) {
    const verdict = writeWhatChanged<Cell>({ read: sent.read, sent: sent.card, stored: club.held });
    if (!verdict.ok) {
      const tapped = verdict.conflicts.some((c) => typeof c.mine === "string" || typeof c.theirs === "string");
      return refused(tapped ? tapConflictWords(verdict.conflicts) : cardConflictWords(verdict.conflicts as HoleConflict[]), [...club.held]);
    }
    club.held = verdict.card;
    return { ok: true, stored: [...club.held], words: "" };
  }
  const [held, now] = [cardRevision(club.held), cardRevision(sent.card)];
  if (sent.from && overwritesUnseenFromAll(sent.from.map(cardRevision), held, now)) return refused(MATCH_CHANGED_ELSEWHERE, null);
  if (sent.revision !== undefined && overwritesUnseen(sent.revision, held, now)) return refused("", [...club.held]);
  club.held = [...sent.card];
  return { ok: true, stored: [...club.held], words: "" };
};

/** One request on its way. It is written once, when it arrives, whatever the phone has been told by then. */
export const post = <T,>(write: () => T, no: (words: string) => T): Promise<T> =>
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
      refuse: (words) => {
        one.waiting = false;
        resolve(no(words));
      },
    };
    club.sends.push(one);
  });

/** What the row says of each hole (`pick-up-mark.ts`): holed out in what was typed, or picked up. */
export const holedOut = (card: Card) => card.map((v) => (v === null ? null : v === "P"));
/** The figures the row has: a pick-up on a par 4 is recorded as a 6, and only its mark says that it was no score. */
export const recorded = (card: Card) => card.map((v) => (v === "P" ? 6 : v));
/** A card as it is sent, figures and marks apart, in one: a hole said to be picked up is a "P". */
const withMarks = (card: Card, marks: readonly (boolean | null)[] | undefined): Card => (club.marks && marks ? card.map((v, i) => (marks[i] === true ? "P" : v)) : card);
/** The other way: what the row's own column of figures has. */
const inFigures = (card: Card): Card => (club.marks ? recorded(card) : card);

vi.mock("@/components/HoleByHoleCard", async () => {
  const { useContext } = await import("react");
  return {
    HoleByHoleCard: function HoleByHoleCard(p: Drawn) {
      drawn.pages[useContext(drawn.page as typeof Page)] = p;
      return drawn.draws?.HoleByHoleCard(p) ?? null;
    },
  };
});
vi.mock("@/components/HoleResultCard", async () => {
  const { useContext } = await import("react");
  return {
    HoleResultCard: function HoleResultCard(p: Drawn) {
      drawn.pages[useContext(drawn.page as typeof Page)] = p;
      return drawn.draws?.HoleResultCard(p) ?? null;
    },
  };
});
vi.mock("@/components/ScorecardTable", () => ({ ScorecardTable: () => null, ScoreCell: () => null }));
vi.mock("@/components/CoursePicker", () => ({ CoursePicker: () => null }));
vi.mock("@/components/PlayShell", () => ({ Shell: (p: { children: ReactElement }) => <div>{p.children}</div> }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { href?: string; children: ReactElement }) => <a href={p.href}>{p.children}</a> }));
vi.mock("next/dynamic", () => {
  const Part = (given: Record<string, unknown>) => club.part?.(given) ?? null;
  return { default: () => Part };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/actions/courses", () => ({ setMatchCourse: vi.fn() }));
vi.mock("@/app/actions/play", () => ({
  leavePlay: vi.fn(),
  certifyPlayCard: (_drawnFor?: unknown, shown?: string) => certifies("by round code", shown),
  savePlayCard: async (card: Card, opts: { read: Card; pickUps: (boolean | null)[]; readPickUps: (boolean | null)[]; playerId?: string; from?: SaveFrom; certificate?: unknown }) => {
    const marked = club.marked;
    if (marked) return post(() => marked(card as (number | null)[], opts.pickUps, opts.read as (number | null)[], opts.readPickUps), (error) => ({ ok: false, error }));
    const res = await club.send!({ card: withMarks(card, opts.pickUps), read: withMarks(opts.read, opts.readPickUps), id: opts.playerId ?? "", order: opts.from, signs: true, certificate: opts.certificate });
    // The certified card goes under a name of its own: a page from before reads `card` as two scores to choose between.
    if (res.certified && res.stored) return { ok: false, error: res.words, certified: res.certified, status: res.status, certifiedCard: { strokes: recorded(res.stored), pickUps: holedOut(res.stored) }, ...ordered(res) };
    const held = { ...(res.stored ? { card: recorded(res.stored), pickUps: holedOut(res.stored) } : {}), ...ordered(res) };
    return res.ok ? { ok: true, ...held, ...(res.status ? { status: res.status } : {}) } : { ok: false, error: res.words, ...perhapsHeld(res), ...held };
  },
}));
vi.mock("@/app/actions/tournament", () => {
  const unused = vi.fn();
  /** One side card's answer, the same from both of its doors. */
  const side = async (id: string, card: Card, read: Card, order?: SaveFrom) => {
    const res = await club.send!({ card, read, id, order });
    return res.ok ? { ok: true, stored: res.stored, ...ordered(res) } : { ok: false, error: res.words, ...perhapsHeld(res), ...(res.stored ? { theirs: res.stored } : {}), ...ordered(res) };
  };
  return {
    readScorecardPhoto: unused, approveScorecard: unused, certifyScorecard: (_stage: string, _player: string, _drawnFor?: unknown, shown?: string) => certifies("signed in", shown),
    disputeScorecard: async () => club.flags?.() ?? { ok: true },
    confirmMatch: unused, confirmMatches: unused, disputeMatch: unused, forfeitMatch: unused, reopenMatch: unused,
    clearMatch: async (id: string, _seen?: unknown, _from?: unknown, _concession?: unknown, _strokes?: unknown, _showed?: unknown, order?: SaveFrom) => {
      const res = await club.send!({ card: [], clear: true, id, order });
      return res.ok ? { ok: true, ...asHeld(res), ...ordered(res) } : { ok: false, error: res.words, ...asHeld(res), ...ordered(res) };
    },
    applyMatchResult: async (_id: string, winner: "A" | "B" | "H", margin: string, nines: ResultOnly | null, from: HoleResult[][], _seen?: unknown, _concession?: unknown, _unpressed?: unknown, order?: SaveFrom) =>
      club.result?.(winner, margin, from, order, nines),
    /** Score entry's card for one side of a match. What the match holds is worked from the two cards, so no answer says it here. */
    saveMatchScorecard: async (id: string, slot: string, card: Card, read: Card, _seen?: unknown, _from?: unknown, _stands?: unknown, concession?: string, order?: SaveFrom) => {
      const sent: SideSent = { card, read, id: `${id}:${slot}`, order, ...(concession ? { concession } : {}) };
      const res = await club.send!(sent);
      return res.ok
        ? { ok: true, ...(order && res.stored ? { card: res.stored } : {}), ...(res.match ? { match: res.match } : {}), ...ordered(res) }
        : { ok: false, error: res.words, ...perhapsHeld(res), ...(res.stored ? { theirs: res.stored } : {}), ...(res.match ? { match: res.match } : {}), ...ordered(res) };
    },
    saveMatchHoles: async (id: string, card: Card, from: Card[], _read?: unknown, _seen?: unknown, _concession?: unknown, order?: SaveFrom) => {
      const res = await club.send!({ card, from, id, order });
      return res.ok ? { ok: true, ...asHeld(res), ...ordered(res) } : { ok: false, error: res.words, ...asHeld(res), ...ordered(res) };
    },
    saveScorecard: async (_stage: string, id: string, card: Card, revision: string | undefined, read: Card | undefined, says?: { from?: SaveFrom; certificate?: unknown; pickUps?: (boolean | null)[]; readPickUps?: (boolean | null)[] }) => {
      const res = await club.send!({ card: withMarks(card, says?.pickUps), read: read && withMarks(read, says?.readPickUps), revision, id, order: says?.from, signs: true, certificate: says?.certificate });
      if (!res.stored) throw new Error(res.words);
      const pickUps = holedOut(res.stored);
      const now = cardRevision(res.stored);
      return res.ok
        ? { ok: true, revision: now, status: res.status ?? "entered", stored: recorded(res.stored), storedPickUps: pickUps, ...ordered(res) }
        : { ok: false, conflict: { strokes: recorded(res.stored), pickUps, revision: now, words: res.words || undefined }, ...(res.certified ? { refused: res.words, certified: res.certified, status: res.status } : {}), ...ordered(res) };
    },
    saveScorecards: async (_stage: string, cards: { playerId: string; strokes: Card; read: Card; from?: SaveFrom; certificate?: unknown; pickUps?: (boolean | null)[]; readPickUps?: (boolean | null)[] }[]) =>
      Promise.all(
        cards.map(async ({ playerId, strokes, read, from, certificate, pickUps, readPickUps }) => {
          const res = await club.send!({ card: withMarks(strokes, pickUps), read: withMarks(read, readPickUps), id: playerId, order: from, signs: true, certificate });
          const held = { ...(res.stored ? { pickUps: holedOut(res.stored), ...(res.ok ? { stored: inFigures(res.stored) } : { theirs: inFigures(res.stored) }) } : {}), ...ordered(res) };
          return res.ok ? { playerId, ok: true, ...held } : { playerId, ok: false, error: res.words, ...perhapsHeld(res), ...(res.certified ? { certified: res.certified } : {}), ...held };
        }),
      ),
    saveTeamScorecard: async (_team: string, playerId: string, _match: string, card: Card, pickUps: boolean[] | undefined, read: Card, _concession?: unknown, from?: SaveFrom) => side(playerId, withMarks(card, pickUps), read, from),
    saveTeamScorecards: async (cards: { playerId: string; strokes: Card; pickedUp?: boolean[]; read: Card; from?: SaveFrom }[]) =>
      Promise.all(cards.map(({ playerId, strokes, pickedUp, read, from }) => side(playerId, withMarks(strokes, pickedUp), read, from))),
  };
});

/**
 * One screen a score is entered on, and the figures its rows use. `mine` is this person's, `other` the other phone's,
 * `third` anything else; `one` and `oneAgain` are hole 1 as first entered and as put right; `three` is hole 3.
 */
export type Door = {
  key: string;
  name: string;
  id: string;
  screen: () => ReactElement;
  /** The same screen once this card has been signed, where a signed card takes nothing from this phone. */
  signed?: () => ReactElement;
  /** The button that sends it, where nothing goes by itself. */
  save?: RegExp;
  /** How this screen puts two figures to the person, where it is not the choice between them. Read off its words. */
  asks?: RegExp;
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
export const pair = { id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0 };
const figures = () => club.held as (number | null)[];
/** The club's card with what is said of each hole: holed out in it. */
const holed = () => figures().map((v) => (v === null ? null : holedIn(v))) as KeptHole[];

export const TAPPED: Door = {
  ...WON,
  key: "tapped",
  name: "a match tapped hole by hole",
  id: "",
  screen: () => (
    <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
      match={{ ...pair, holes: club.held as HoleResult[] }} holes={4} pars={four.pars} stageId="s1" saveResult={async () => ({ ok: true })}
      saveHoles={async (_id, card, read) => {
        const res = await club.send!({ card, read, id: "m1" });
        const held = res.stored ? { holes: res.stored as HoleResult[] } : {};
        return res.ok ? { ok: true, ...held } : { ok: false, error: res.words, ...perhapsHeld(res), ...held };
      }}
    />
  ),
};
const onStrokes = (sideBall: boolean) => (
  <MatchStrokeKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
    {...four} yards={[]} firstHole={1} stageId="s1" holderId="ann" holderName="Ann Zz"
    match={{ ...pair, holes: [n, n, n, n] }} card={{ strokes: club.held as CardCell[], pickUps: sideBall, shots: [], sideBall }}
    save={async (_id: string, card: CardCell[], read: CardCell[]) => {
      const res = await club.send!({ card: card as Card, read: read as Card, id: "ann" });
      if (!res.stored) return { ok: false, error: res.words, ...perhapsHeld(res) };
      const cells = res.stored as CardCell[];
      const stands = cells.map((v) => (typeof v === "number" ? v : null));
      return res.ok ? { ok: true, card: stands, cells } : { ok: false, error: res.words, card: stands, theirs: cells };
    }}
  />
);
export const MATCH_CARD: Door = { ...STROKES, key: "match card", name: "a player's own card in a match", id: "me", screen: () => onStrokes(false) };
export const SIDE_CARD: Door = { ...STROKES, key: "side card", name: "a side's one ball in a match, on a phone", id: "me", screen: () => onStrokes(true) };
/** `more`: the group this phone keeps the cards of, or the signature already on this one. */
export const byRoundCode = (more: Partial<PlayProps> = {}) => (
  <PlayCardStep {...({ stage: "card", stageId: "s1", playerId: "ann", playerName: "Ann Zz", holes: 4, pars: four.pars, card: figures(), ...more } as PlayProps)} />
);
export const ROUND_CODE: Door = {
  ...STROKES,
  key: "round code",
  name: "a player's own card by round code",
  id: "me",
  screen: () => byRoundCode(),
  signed: () => byRoundCode({ signed: true }),
};
/** `writeNo`: the club's number for the card, on a page that is told it. */
export const deskStrokes = (casual: boolean, writeNo?: number, more: Partial<ComponentProps<typeof StrokePlayEntry>> = {}) => (
  <StrokePlayEntry
    {...four} casual={casual} yards={[]} stageId="s1" players={[{ id: "ann", name: "Ann Zz", handicap: 0 }] as never}
    cardsByPlayer={{ ann: holed() }} {...(writeNo === undefined ? {} : { writeNoByPlayer: { ann: writeNo } })} {...more}
  />
);
export const DESK_CASUAL: Door = { ...STROKES, key: "desk casual", name: "Score entry's stroke card that saves by itself", id: "ann", screen: () => deskStrokes(true) };
export const DESK_SAVED: Door = { ...STROKES, key: "desk saved", name: "Score entry's stroke card with its Save button", id: "ann", screen: () => deskStrokes(false), save: /Save scorecard/ };
export const sideEntry = (casual: boolean, writeNo?: number) => (
  <TeamEntryClient
    {...({
      ...four, casual, stageId: "s1", round: "R1", note: "",
      teams: [{
        teamId: "ta", teamName: "Ann & Bea", matchId: "", opponentName: "", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0,
        cards: [{ playerId: "ann", playerName: "Ann Zz", handicap: 0, strokes: figures(), ...(writeNo === undefined ? {} : { writeNo }) }],
      }],
    } as unknown as Parameters<typeof TeamEntryClient>[0])}
  />
);
export const DESK_SIDE: Door = { ...STROKES, key: "desk side", name: "Score entry's side card that saves by itself", id: "ta::ann", screen: () => sideEntry(true) };
export const TEAM: Door = { ...STROKES, key: "team", name: "the team card with its Save button", id: "ta::ann", screen: () => sideEntry(false), save: /Save scores|Save card/ };
const tappedAtTheDesk = (casual: boolean) => {
  const match: EntryMatch = {
    id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
    holes: club.held as HoleResult[], status: "pending", aStrokes: [n, n, n, n], bStrokes: [n, n, n, n],
  };
  return <ScoreEntryClient pars={four.pars} strokeIndex={four.strokeIndex} matches={[match]} format="Match Play" isStaff scoreInput="hole-results" casual={casual} />;
};
export const DESK_TAPPED: Door = {
  ...WON,
  key: "desk tapped",
  name: "Score entry's tapped match",
  id: "",
  // There is no choice of the two on this screen: it says the match was changed, and nothing is written.
  asks: /changed elsewhere|has been changed since/i,
  screen: () => tappedAtTheDesk(true),
};
/** The same match at a club's desk, where the whole card is buttons and Clear is beside it. Pressed by name: there is no one-hole card to `enter` on. */
export const DESK_GRID: Door = { ...DESK_TAPPED, key: "desk grid", name: "Score entry's tapped match with its Clear button", screen: () => tappedAtTheDesk(false) };
/** The round code's save for a partner: it says what it READ. Signed in there is none, and `saveScorecard` is judged by REVISION. */
const savePartnerByCode: ComponentProps<typeof GroupScoring>["savePartner"] = async (_stage, id, card, _revision, read) => {
  const plain = (c: readonly KeptHole[]): Card => c.map((v) => (v === null ? null : Number(String(v).replace(/\D/g, ""))));
  const res = await club.send!({ card: plain(card), read: plain(read), id });
  if (!res.stored) throw new Error(res.words);
  const strokes = res.stored.map((v) => (v === null ? null : holedIn(v as number)));
  const revision = cardRevision(res.stored);
  return res.ok ? { ok: true, revision, stored: strokes } : { ok: false, conflict: { revision, strokes } };
};
const partnersCard = (savePartner: ComponentProps<typeof GroupScoring>["savePartner"], status?: string) => (
  <GroupScoring
    stageId="s1" holes={4} pars={four.pars} yards={[]} strokeIndex={[]} me={{ id: "me", name: "Ann Zz" }} myStrokes={[n, n, n, n]} onSetMine={() => {}} mySeenOn={() => null}
    mySync={["sent", "sent", "sent", "sent"]} holding={() => false}
    partners={[{ id: "ben", name: "Ben Zz", strokes: holed(), revision: cardRevision(figures()), status }]}
    savePartner={savePartner}
  />
);
/** A partner's card kept on this phone, by round code: theirs stands and is said, and the marker presses again to put it back. */
export const PARTNER: Door = {
  ...STROKES,
  key: "partner",
  name: "a partner's card kept on this phone",
  id: "ben",
  asks: /you had |had another score/i,
  screen: () => partnersCard(savePartnerByCode),
  signed: () => partnersCard(savePartnerByCode, "certified"),
};
/** The same card kept by a marker who is signed in, where the club judges the whole card by its revision. */
export const PARTNER_SIGNED_IN: Door = {
  ...PARTNER,
  key: "partner signed in",
  name: "a partner's card kept by a marker who is signed in",
  screen: () => partnersCard(undefined),
  signed: () => partnersCard(undefined, "certified"),
};
const myCard = (status: string, strokes: KeptHole[] = holed()) => (
  <PlayerCard
    stageId="s1" playerId="ann" playerName="Ann Zz" roundLabel="Round 1" holes={4} pars={four.pars} yards={[]} strokeIndex={four.strokeIndex}
    shotsPerHole={[0, 0, 0, 0]} status={status} initialStrokes={strokes} initialRevision={cardRevision(figures())}
  />
);
/** The same card signed, with figures from before the mark: nothing is said of any hole. */
export const mySignedCardUnmarked = () => myCard("certified", figures());
export const MY_CARD: Door = {
  ...STROKES,
  key: "my card",
  name: "the signed-in player's card",
  id: "ann",
  screen: () => myCard("entered"),
  signed: () => myCard("certified"),
};
export const EVERY_DOOR = [TAPPED, MATCH_CARD, SIDE_CARD, ROUND_CODE, PARTNER, MY_CARD, DESK_TAPPED, DESK_CASUAL, DESK_SAVED, DESK_SIDE, TEAM];
/** In a row's name: RED where it was wrong on main when the list was first run, STAY at the doors where it was `right` already. */
export const onMain = (d: Door, ...right: Door[]): "RED" | "STAY" => (right.includes(d) ? "STAY" : "RED");
/** A phone's own card: another save goes after twenty seconds without an answer. Score entry sends one and waits. */
export const ON_A_PHONE = [TAPPED, MATCH_CARD, SIDE_CARD, ROUND_CODE, PARTNER, MY_CARD];

/** What is on each page now, the phone it is all on, and the door the row is about. */
export let phone: Awaited<ReturnType<typeof pressable>>;
let door: Door = TAPPED;
let at = 0;
let pages: Record<number, ReactElement | null> = {};
/** A press of Save the screen would not take, because the last save was still going: the person presses it again. */
let owed = false;

export const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const draw = () =>
  phone.show(
    <>
      {Object.entries(pages).map(([page, screen]) => (
        <Page.Provider key={page} value={Number(page)}>
          <section aria-label={`page ${page}`}>{screen}</section>
        </Page.Provider>
      ))}
    </>,
  );
const showOn = async (page: number, screen: ReactElement | null) => {
  pages = { ...pages, [page]: screen };
  draw();
  await wait(10);
};
/** The screen opened on what the club holds. */
export const open = async (d: Door, held: Card) => {
  door = d;
  club.held = [...held];
  await showOn(at, d.screen());
};
/** The page is left and loaded again: what the phone kept is still in it, and the club's card is drawn. */
export const reload = async () => {
  await showOn(at, null);
  await showOn(at, door.screen());
};
/** The page is left, and one drawn earlier is shown again. */
export const backTo = async (old: ReactElement) => {
  await showOn(at, null);
  await showOn(at, old);
};
/** The page is closed, and not opened again. */
export const shut = () => showOn(at, null);
/** Another tab of the same browser, opened now where it has not been; everything after it is done there. */
export const onTab = async (page: number) => {
  at = page;
  if (!pages[page]) await showOn(page, door.screen());
};
const here = (): Pressable[] => phone.box.all().find((x) => x.getAttribute("aria-label") === `page ${at}`)?.all() ?? phone.box.all();
const buttons = (name: string | RegExp) =>
  here().filter((x) => {
    if (x.nodeName !== "BUTTON") return false;
    const said = x.getAttribute("aria-label") ?? x.textContent;
    return typeof name === "string" ? said === name : name.test(said);
  });
/** Everything this page says. */
export const says = () => here().filter((x) => x.nodeName === "#text").map((x) => x.nodeValue).join(" ");

export const screen = (): Card => {
  const now = drawn.pages[at];
  return [...(now.onPick ? (now.holes as Card) : now.cards![door.id])];
};
/** The hole is given its score, and nothing else is pressed. A match hole pressed twice alike is taken off again, so it never is. */
export const put = async (hole: number, v: Cell) => {
  const now = drawn.pages[at];
  if (now.onPick) {
    expect(screen()[hole - 1], "CONTROL: a press on the same answer would take it off").not.toBe(v);
    const pressed = v ?? screen()[hole - 1];
    if (pressed !== null) act(() => now.onPick!(hole - 1, pressed));
  } else act(() => now.onSet!(door.id, hole - 1, v));
  await wait(0);
};
/** Save, where the screen has one. Pressed again later where the last save is still going. */
export const pressSave = async () => {
  if (!door.save) return;
  const [button] = buttons(door.save);
  owed = !button || !!button.props.disabled;
  if (!owed) phone.press(button);
  await wait(0);
};
/** The person gives a hole its score, and presses Save where the screen has one. `null` clears it. */
export const enter = async (hole: number, v: Cell) => {
  await put(hole, v);
  await pressSave();
};
/** What a person does with a card that did not go: Save, or Try again. A phone sends it again by itself. */
export const tryAgain = async () => {
  await pressSave();
  const [button] = buttons("Try again");
  if (button && !button.props.disabled) phone.press(button);
  await wait(0);
};
export const press = async (name: string | RegExp) => {
  const [button, second] = buttons(name);
  expect([!!button, !!second], `CONTROL: one "${name}" on the screen`).toEqual([true, false]);
  phone.press(button);
  // Clear asks first, and its yes is on the line under it (1 Jan 2027).
  if (name === "Clear") phone.press(phone.button("Clear the match"));
  await wait(0);
};
/** The two figures are put to the person. */
export const asking = () => buttons("Use theirs").length > 0 || buttons("Discard them").length > 0 || buttons("Keep the certified card").length > 0 || (door.asks?.test(says()) ?? false);
/** The screen names the hole in words. The card itself is not drawn here, so nothing else does. */
export const named = (hole: number) => new RegExp(`\\bholes? (\\d+, )*${hole}\\b`, "i").test(says());

export const out = () => club.sends.filter((s) => s.waiting);
/** The next save to leave the phone, still on its way. */
export const nextOut = async (patience = 4_000): Promise<Save> => {
  for (let t = 0; t < patience && out().length === 0; t += 100) await wait(100);
  expect(out().length, "CONTROL: one save is on its way").toBe(1);
  return out()[0];
};
/** A second save, gone while the first is still out; undefined where the screen sends none. */
export const secondOut = async (first: Save): Promise<Save | undefined> => {
  for (let t = 0; t < 45_000 && out().length < 2; t += 500) await wait(500);
  return out().find((s) => s !== first);
};
export const doing = (f: () => void) => act(async () => f());
/** Every save that leaves now arrives and is answered, past the retry after fifteen seconds. */
export const settle = async () => {
  for (let t = 0; t < 20_000; t += 500) {
    if (owed) await pressSave();
    for (const s of out()) await doing(s.answer);
    await wait(500);
  }
};
/** What the club has, what the screen shows, and whether the person is asked. */
export const end = () => ({ club: [...club.held], screen: screen(), asked: asking() });

/** A phone with nothing on it before each row, and a club with nothing in it. */
export const aFreshPhoneForEachRow = () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    club.held = [];
    club.sends = [];
    club.marked = null;
    club.carried = [];
    club.signed = [];
    club.signs = null;
    club.flags = null;
    club.result = null;
    club.part = null;
    club.marks = false;
    drawn.draws = null;
    club.send = (sent) => {
      club.carried.push(sent);
      let wrote = false;
      const write = () => {
        const said = clubWrites(sent);
        wrote = said.ok;
        return said;
      };
      return post<Said>(write, (words) => ({ ok: false, stored: null, words, ...(wrote ? { mayHold: true } : {}) }));
    };
    drawn.pages = {};
    pages = {};
    at = 0;
    owed = false;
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
};
