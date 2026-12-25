import { matchesStartedFrom, strokesStartedFrom } from "@/lib/domain/match-started-from";
import {
  SLOTS, goesOnceMore, matchAtStart, nextMatch, sideToSend, standsOverScore, waitingNow, wordsAfter,
  type MatchCard, type MatchEvent, type MatchNow, type MatchStep, type OnScreen, type Slot,
} from "@/lib/domain/match-save";
import { NO_NINES, readResultOnly, resultOnlyColumn, workedFromCardsColumn } from "@/lib/domain/result-only";
import type { Unheard } from "@/lib/domain/club-card";
import { heldAs, keptUnder, type HeldMatch } from "@/lib/domain/entry-under";
import { typedResultOf } from "@/lib/domain/typed-result";
import type { HoleResult } from "@/lib/domain/types";
import { clubClears, clubRow, clubTakesCard, clubTakesHoles, clubTakesResult, clubWorksTheCards, type ClubAnswer, type ClubMatch } from "./stand-in-match-club";

/**
 * ONE DESK, THE CLUB, AND ANOTHER PHONE (19 Dec 2026), for `match-save.test.ts`. Every press of Score entry (a hole, a Final
 * result, a stroke on either card, Save them now, Clear, another course), each answered in every way, with another phone
 * entering strokes or a result at any moment. The club is `stand-in-match-club.ts`. What must hold is worked out from its
 * record and from what was on the screen, never from the rule:
 *   (i)   a save of this desk never replaces a match, or a stroke, that the club holds and this desk was not shown;
 *   (ii)  what was entered by hand leaves the screen only by the person's own press, or by words that name it;
 *   (iii) where nothing is said to be waiting, the screen has what the club has, unless the other phone changed it unheard;
 *   (iv)  a match goes to the club only at a press that asks for it (a hole, Apply result, Save them now), and it is the one on
 *         the screen then;
 *   (v)   with no other phone, Save them now ends it: nothing waits, the club has the screen, and a match that was entered is
 *         still the one on it.
 */
type Strokes = (number | null)[];
/** Lost: the club took it, or refused it, and the desk hears nothing. */
export type Answer = "ok" | "refused" | "nosignal" | "lost";
type Send = NonNullable<MatchStep["send"]>;
/** What waits its turn behind a side's card that is out, as the screen has them wait. */
type Queued = { is: "side"; slot: Slot; second: boolean } | { is: "clear" } | { is: "venue"; to: number } | { is: "after" };
/** What is out, with all it names as it was when it went. */
type OnItsWay =
  | { is: "match"; save: Send }
  | { is: "side"; slot: Slot; second: boolean; sent: Strokes; had: Strokes; from: HoleResult[][] | undefined; stands: boolean }
  | { is: "clear"; from: HoleResult[][] | undefined; strokes: ReturnType<typeof strokesStartedFrom> }
  | { is: "venue"; to: number };
export interface World {
  desk: MatchNow;
  club: ClubMatch & { course: number };
  out: OnItsWay[];
  queue: Queued[];
  /** The course as the desk knows it. */
  course: number;
  /** What the other phone has changed and this desk has not heard of. */
  unheard: Record<"match" | Slot, boolean>;
  phoned: number;
  /** Every match this screen has said is gone. */
  said: string[];
  /** Every match, every two cards, and every score, that has been on this screen. */
  seen: string[];
  strokes: Record<Slot, string[]>;
  cells: string[];
  story: string[];
}

const n = null;
/** By hand, over four holes: 2&1 is over on the 3rd; 1 UP is the last hole won. */
export const TWO_AND_ONE: MatchCard = { card: ["H", "A", "A", n], result: { winner: "A", margin: "2&1", nines: NO_NINES } };
export const ONE_UP: MatchCard = { card: ["H", "H", "H", "A"], result: { winner: "A", margin: "1 UP", nines: NO_NINES } };
export const BLANK: MatchCard = { card: [n, n, n, n], result: null };
export const NO_STROKES: Strokes = [n, n, n, n];
const NAMES = { a: "Ann Zz", b: "Ben Yy" };
const ANSWERS: Answer[] = ["ok", "refused", "nosignal", "lost"];

/** A match as a person would read it out: the holes, and whether it is a result. */
export const read = (m: MatchCard): string => `${m.card.map((h) => h ?? "-").join("")}${m.result ? ` (${m.result.margin})` : ""}`;
export const clubHolds = (club: ClubMatch): MatchCard => ({ card: club.holes, result: typedResultOf(club.holes, readResultOnly(clubRow(club))) });

/** The match two cards make, by hand: the lower score has the hole. At the second course the 1st gives Ben two shots, so 5 against his 6 is his. */
export const works = (course: number) => (a: Strokes, b: Strokes): HoleResult[] =>
  [0, 1, 2, 3].map((i) => {
    const ann = a[i] ?? n;
    const ben = b[i] ?? n;
    if (ann === n || ben === n) return n;
    const net = ben - (course === 1 && i === 0 ? 2 : 0);
    return ann < net ? "A" : ann > net ? "B" : "H";
  });

/** How often each thing the promises are about came up, so a walk that reached none of it is not a pass. */
export const count = {
  looked: 0, atRest: 0, thenSent: 0, overAMatch: 0, refusedUnseen: 0, entryKept: 0, entryBack: 0, leftUnderIt: 0, saidElsewhere: 0, saidMoved: 0, enterAgain: 0, strokeKept: 0, ownAgain: 0, asked: 0, clearUnknown: 0, keptUnderTheirs: 0, backToTheCards: 0, workedUnheard: 0, saidAtLast: 0,
};
/** The first few broken promises, each with what led to it. */
export const broken: string[] = [];
const wrong = (w: World, why: string) => void (broken.length < 5 && broken.push(`${why}: ${w.story.join("; ")}`));
const copy = (w: World, what: string): World => ({ ...w, club: { ...w.club }, out: [...w.out], queue: [...w.queue], unheard: { ...w.unheard }, strokes: { ...w.strokes }, story: [...w.story, what] });
const add = (to: string[], what: unknown) => {
  const key = JSON.stringify(what);
  return to.includes(key) ? to : [...to, key];
};
const isBlank = (card: readonly unknown[]) => card.every((h) => h === null);
const byHand = (m: OnScreen) => m.tapped || m.result !== null;

/** What is on the screen now has been seen. A match by hand hides the one the two cards make. */
const look = (w: World) => {
  w.seen = add(w.seen, w.desk.shown.card);
  for (const slot of SLOTS) {
    const card = w.desk.sides[slot].now;
    card.forEach((v, i) => void (w.cells = add(w.cells, [slot, i, v])));
    if (!byHand(w.desk.shown)) w.strokes = { ...w.strokes, [slot]: add(w.strokes[slot], card) };
  }
};
const wasSeen = (w: World, card: HoleResult[]) =>
  w.seen.includes(JSON.stringify(card)) ||
  w.strokes.A.some((a) => w.strokes.B.some((b) => [w.course, w.club.course].some((course) => JSON.stringify(works(course)(JSON.parse(a), JSON.parse(b))) === JSON.stringify(card))));

/** Something happens on the desk, and (ii) and (iv) are asked of it. `unsaid`: a refusal nobody is told of, for the card goes again at once. */
const happens = (w: World, event: MatchEvent, unsaid = false): MatchStep => {
  const was = w.desk;
  const step = nextMatch(was, event, works(w.course));
  const { next, gone, send } = step;
  w.desk = next;
  if (send) {
    if (event.is !== "tap" && event.is !== "result" && event.is !== "again") wrong(w, `${read(send.match)} went to the club with nobody asking for it`);
    if (read(send.match) !== read(next.shown) && !isBlank(send.match.card)) wrong(w, `${read(send.match)} was sent, and the screen shows ${read(next.shown)}`);
    count.asked += 1;
  }
  const pressed = event.is === "tap" || event.is === "result" || event.is === "strokes" || (event.is === "cleared" && event.answer === "saved");
  if (byHand(was.shown) && !isBlank(was.shown.card) && !pressed && read(next.shown) !== read(was.shown)) {
    const named = gone.some(({ match }) => read(match) === read(was.shown));
    const mine = event.is === "answered" && event.answer === "refused" ? was.out.find((o) => o.sent.seq === event.seq) : undefined;
    const askedFor = mine?.press === "result" && read(mine.sent) === read(was.shown) && wordsAfter({ shown: next.shown, sent: mine.sent, press: "result", answer: "refused", waiting: false }) === "enter-again";
    if (askedFor) count.enterAgain += 1;
    // A Clear refused says which result stands.
    const clearSaid = event.is === "cleared" && event.answer === "refused" && read(next.shown) === read(clubHolds(w.club));
    // Another phone's score went over it, and the club keeps it: it comes back when that score is taken off.
    const stillKept = event.is !== "answered" && next.held.kept !== null && read(next.held.kept) === read(was.shown);
    if (stillKept) count.keptUnderTheirs += 1;
    // The hole tapped over the cards' match is off and saved: what is left is the one the cards make, and a score on them is off here.
    const { holes, sides, course } = w.club;
    const cardsMadeIt = event.is === "answered" && read(was.shown) === read({ card: holes, result: null }) && JSON.stringify(works(course)(sides.A, sides.B)) === JSON.stringify(holes);
    if (cardsMadeIt) count.backToTheCards += 1;
    // The person's own press is on the screen: still out, just taken, or waiting with the last hole off.
    const taken = event.is === "answered" && event.answer === "saved" ? was.out.filter((one) => one.sent.seq === event.seq) : [];
    const theirPress = [...next.out, ...taken].some((one) => read(one.sent) === read(next.shown)) || (next.holes !== null && isBlank(next.holes.card) && isBlank(next.shown.card));
    if (!named && !askedFor && !clearSaid && !stillKept && !cardsMadeIt && !theirPress) wrong(w, `${read(was.shown)} left the screen without words`);
  }
  for (const { match } of gone) w.said = [...w.said, read(match)];
  for (const { why } of gone) count[why === "moved" ? "saidMoved" : "saidElsewhere"] += 1;
  // Told that the match was changed, or refused because it was, the person who enters something again is answering that.
  if (gone.length > 0 || (event.is === "answered" && event.answer === "refused" && event.match)) w.seen = add(w.seen, next.held.card);
  // Its words name the scores that came in.
  if (event.is === "side-refused" && event.theirs) w.strokes = { A: add(w.strokes.A, next.sides.A.now), B: add(w.strokes.B, next.sides.B.now) };
  for (const slot of SLOTS) {
    was.sides[slot].now.forEach((v, i) => {
      const now = next.sides[slot].now[i] ?? null;
      const refused = event.is === "side-refused" && event.slot === slot ? event : null;
      const theirs = refused?.theirs?.[i] ?? null;
      if (refused?.theirs && now === v && v !== null && v !== (refused.sent[i] ?? null) && v !== theirs) count.strokeKept += 1;
      if (now === v || pressed) return;
      // The refusal names a stroke that was sent; one nobody had typed is only brought up to date.
      const named = !unsaid && refused?.theirs && now === theirs && (v === (refused.sent[i] ?? null) || v === (refused.read[i] ?? null));
      if (!named) wrong(w, `stroke ${String(v)} on hole ${i + 1} of ${slot} went without words`);
    });
  }
  look(w);
  return step;
};

/* The screen's own order: a save of the match goes at the press; a side's card, Clear and the course one at a time. */
const post = (w: World, { send }: MatchStep) => void (send && w.out.push({ is: "match", save: send }));
const nextInTurn = (w: World) => {
  while (w.queue.length > 0 && !w.out.some((o) => o.is !== "match")) {
    const turn = w.queue.shift()!;
    const { desk } = w;
    if (turn.is === "after") post(w, happens(w, { is: "again" }));
    else if (turn.is === "venue") w.out.push(turn);
    else if (turn.is === "clear") w.out.push({ ...turn, from: matchesStartedFrom(desk), strokes: strokesStartedFrom(desk) });
    else {
      const { card: sent, read: had } = sideToSend(desk, turn.slot);
      w.out.push({ ...turn, sent, had, from: matchesStartedFrom(desk), stands: standsOverScore(desk, turn.slot) });
    }
  }
};
const stroke = (slot: Slot, hole: number, value: number) => (w: World) => {
  const card = [...w.desk.sides[slot].now];
  card[hole] = card[hole] === value ? n : value;
  if (!happens(w, { is: "strokes", slot, card, at: [hole] }).refused) w.queue.push({ is: "side", slot, second: false });
};
export const PRESSES: Record<string, (w: World) => void> = {
  "Ben's 3rd tapped": (w) => post(w, happens(w, { is: "tap", hole: 2, value: "B" })),
  "Ann's 4th tapped": (w) => post(w, happens(w, { is: "tap", hole: 3, value: "A" })),
  "2&1 applied": (w) => post(w, happens(w, { is: "result", match: TWO_AND_ONE })),
  "Ann 5 on the 1st": stroke("A", 0, 5),
  "Ann 4 on the 1st": stroke("A", 0, 4),
  "Ann 6 on the 2nd": stroke("A", 1, 6),
  "Ben 6 on the 1st": stroke("B", 0, 6),
  "save them now": (w) => {
    const waits = SLOTS.filter((slot) => sideToSend(w.desk, slot).waits);
    if (w.desk.shut || (waits.length === 0 && !waitingNow(w.desk).again)) return;
    post(w, happens(w, { is: "again" }));
    for (const slot of waits) w.queue.push({ is: "side", slot, second: false });
    if (waits.length > 0) w.queue.push({ is: "after" });
  },
  clear: (w) => void (!happens(w, { is: "shut" }).refused && w.queue.push({ is: "clear" })),
  "the other course": (w) => void (!happens(w, { is: "shut" }).refused && w.queue.push({ is: "venue", to: 1 - w.course })),
};

/** Another phone, at the club, which has seen all of it. */
const onTheirPhone = (w: World, slot: Slot, sent: Strokes) => {
  clubTakesCard(w.club, slot, { sent, read: w.club.sides[slot], from: [w.club.holes], stands: false, works: works(w.club.course), names: NAMES });
  Object.assign(w.unheard, { [slot]: true, match: true });
};
export const PHONE: Record<string, (w: World) => void> = {
  "the phone saves Ann 7 7 7 7": (w) => onTheirPhone(w, "A", [7, 7, 7, 7]),
  "the phone saves Ben 5 5 5 5": (w) => onTheirPhone(w, "B", [5, 5, 5, 5]),
  "the phone enters 1 UP": (w) => {
    clubTakesResult(w.club, ONE_UP.card, NO_NINES, [w.club.holes], true);
    w.unheard.match = true;
  },
};

/** The club is asked, and (i) is asked of what it did. */
const clubTakes = (w: World, what: string, save: () => ClubAnswer): ClubAnswer => {
  const { holes, sides } = w.club;
  const kept = keptUnder(clubRow(w.club));
  const had = read(clubHolds(w.club));
  const hadByHand = clubHolds(w.club).result !== null || JSON.stringify(works(w.club.course)(sides.A, sides.B)) !== JSON.stringify(holes);
  const res = save();
  if (!res.ok) {
    if (!wasSeen(w, holes)) count.refusedUnseen += 1;
    return res;
  }
  const now = keptUnder(clubRow(w.club));
  if (kept && !now && read(clubHolds(w.club)) !== had && kept.entry.holes === JSON.stringify(w.club.holes)) count.entryBack += 1;
  if (!kept && now) count.entryKept += 1;
  // A match the cards made follows the cards: another's scores are still on theirs.
  if (!isBlank(holes) && read(clubHolds(w.club)) !== had && (what !== "a score" || hadByHand)) {
    count.overAMatch += 1;
    if (!wasSeen(w, holes)) wrong(w, `${what} went over ${had}, which this desk was never shown`);
  }
  for (const slot of SLOTS) {
    sides[slot].forEach((v, i) => {
      if (v === null || (w.club.sides[slot][i] ?? null) === v || w.cells.includes(JSON.stringify([slot, i, v]))) return;
      wrong(w, `${slot}'s ${v} on hole ${i + 1} was replaced, and this desk was never shown it`);
    });
  }
  return res;
};
/** Moved. The match is worked again only where it came from the cards, and is said only where that changed it (`moveMatchTo`). */
const clubMoves = ({ club }: World, to: number): HoleResult[] | null => {
  const { holes } = club;
  const fromCards = clubHolds(club).result === null && (isBlank(holes) || JSON.stringify(works(club.course)(club.sides.A, club.sides.B)) === JSON.stringify(holes));
  club.course = to;
  if (!fromCards || JSON.stringify(works(to)(club.sides.A, club.sides.B)) === JSON.stringify(holes)) return null;
  clubWorksTheCards(club, works(to));
  return club.holes;
};

/** The oldest save out is answered. */
const answer = (w: World, how: Answer) => {
  const o = w.out.shift()!;
  const reached = how === "ok" || how === "lost";
  const { unheard, club } = w;
  /** What the desk hears of the match, or nothing. */
  const hears = (res: ClubAnswer | null): HeldMatch | undefined => {
    if (how !== "ok" || !res) return undefined;
    unheard.match = false;
    return res.match;
  };
  const said = (res: ClubAnswer | null) => (how === "ok" ? (res?.ok ? "saved" : "refused") : how === "refused" ? "refused" : "lost");
  if (o.is === "match") {
    const { match, from } = o.save;
    const res = reached
      ? clubTakes(w, read(match), () => (match.result ? clubTakesResult(club, match.card, match.result.nines, from, true) : clubTakesHoles(club, match.card, from)))
      : null;
    happens(w, { is: "answered", seq: match.seq, answer: said(res), match: hears(res) });
  } else if (o.is === "side") {
    const { slot, sent, had, from, stands } = o;
    const was = read(clubHolds(club));
    const res = reached
      ? clubTakes(w, "a score", () => clubTakesCard(club, slot, { sent, read: had, from, stands, works: works(club.course), names: NAMES }))
      : null;
    if (res?.ok && stands && clubHolds(club).result && read(clubHolds(club)) === was) count.leftUnderIt += 1;
    if (how === "nosignal" || how === "lost") happens(w, { is: "side-lost", slot, sent });
    else if (res?.ok) happens(w, { is: "side-taken", slot, sent, match: hears(res) });
    else if (res) {
      const { theirs } = res;
      const before = w.desk;
      const event: MatchEvent = { is: "side-refused", slot, sent, read: had, theirs, match: hears(res) };
      const more = theirs !== undefined && goesOnceMore(before, nextMatch(before, event, works(w.course)).next, slot, { sent, read: had, theirs });
      happens(w, event, more);
      if (theirs) unheard[slot] = JSON.stringify(w.desk.sides[slot].read) !== JSON.stringify(theirs);
      if (more && o.second) wrong(w, `${slot}'s card was refused twice for this desk's own saves`);
      // At the same press, before anything that waits behind it.
      if (more && !o.second) {
        count.ownAgain += 1;
        w.queue.unshift({ is: "side", slot, second: true });
      }
    }
  } else if (o.is === "clear") {
    const res = reached ? clubTakes(w, "a Clear", () => clubClears(club, o.from, o.strokes, NAMES)) : null;
    happens(w, { is: "cleared", answer: said(res), match: hears(res) });
    if (how === "ok" && res?.ok) w.unheard = { match: false, A: false, B: false };
  } else {
    const reworked = reached ? clubMoves(w, o.to) : null;
    happens(w, { is: "moved", reworked: how === "ok" ? reworked : null });
    if (how === "ok") w.course = o.to;
    if (how === "ok" && reworked) unheard.match = false;
    if (how === "lost") unheard.match = true;
  }
  nextInTurn(w);
};
const settleAll = (w: World) => {
  for (let i = 0; i < 12 && w.out.length > 0; i += 1) answer(w, "ok");
};

const isWaiting = ({ desk }: World) => waitingNow(desk).again !== null || SLOTS.some((slot) => sideToSend(desk, slot).waits);
/** Nothing is out: (iii) and (v). */
export const atRest = (w: World): void => {
  count.atRest += 1;
  if (w.queue.length > 0 || w.desk.out.length > 0 || w.desk.shut) wrong(w, "something still waits for an answer that has come");
  const shown = read(w.desk.shown);
  const held = read(clubHolds(w.club));
  // A Clear with no answer is not yet known: what it was to take off is not drawn again by itself, and the screen says so at the Clear.
  const unknown = w.desk.doubted && isBlank(w.desk.shown.card);
  if (unknown) count.clearUnknown += 1;
  // The same two cards sent again, and no answer: the club may have worked the match from them, and no card differs.
  const workedUnheard = SLOTS.some((slot) => w.desk.sides[slot].unanswered.length > 0) && held === read({ card: works(w.club.course)(w.desk.sides.A.now, w.desk.sides.B.now), result: null });
  if (workedUnheard && !isWaiting(w) && shown !== held) count.workedUnheard += 1;
  if (!isWaiting(w) && !w.unheard.match && !unknown && !workedUnheard && shown !== held) wrong(w, `nothing is said to be waiting, the screen shows ${shown} and the club has ${held}`);
  for (const slot of SLOTS) {
    if (!sideToSend(w.desk, slot).waits && !w.unheard[slot] && JSON.stringify(w.desk.sides[slot].now) !== JSON.stringify(w.club.sides[slot])) wrong(w, `${slot}'s card is not the club's, and nothing says so`);
  }
  if (!isWaiting(w) || w.phoned > 0 || w.unheard.match || w.course !== w.club.course) return;
  count.thenSent += 1;
  const then = copy(w, "save them now, and all of it taken");
  PRESSES["save them now"](then);
  nextInTurn(then);
  settleAll(then);
  if (isWaiting(then)) wrong(then, "still waiting");
  if (read(then.desk.shown) !== read(clubHolds(then.club))) wrong(then, `the screen shows ${read(then.desk.shown)} and the club has ${read(clubHolds(then.club))}`);
  // A score on its way that the club had never had went over it there, and it is kept: off again, it comes back.
  const { kept } = then.desk.held;
  if (!byHand(w.desk.shown) || isBlank(w.desk.shown.card) || read(then.desk.shown) === shown || (kept && read(kept) === shown)) return;
  // Refused, and said: a score whose answer was lost had changed the match at the club.
  if (then.said.includes(shown)) count.saidAtLast += 1;
  else wrong(then, `${shown} was on the screen, and is not`);
};

export const walk = (from: World, step: string): World => {
  const w = copy(from, step);
  if (step in PRESSES) {
    PRESSES[step](w);
    nextInTurn(w);
  } else if (step in PHONE) {
    PHONE[step](w);
    w.phoned += 1;
  } else answer(w, step as Answer);
  return w;
};
/** The page opened on a match, and what had happened before the walk starts: presses, the phone, and answers. */
export const opened = (what: string, held: MatchCard, A: Strokes, B: Strokes, ...before: string[]): World => {
  const fromCards = !isBlank(held.card) && JSON.stringify(works(0)(A, B)) === JSON.stringify(held.card);
  const mark = held.result ? resultOnlyColumn(held.card, held.result.nines ?? NO_NINES) : fromCards ? workedFromCardsColumn(held.card) : "";
  const club: World["club"] = { holes: held.card, mark, sides: { A, B }, course: 0 };
  const w: World = {
    desk: matchAtStart({ holes: held.card, result: held.result, A, B, kept: heldAs(clubRow(club)).kept }), club, out: [], queue: [], course: 0,
    unheard: { match: false, A: false, B: false }, phoned: 0, said: [], seen: [], strokes: { A: [], B: [] }, cells: [], story: [what],
  };
  look(w);
  return before.reduce(walk, w);
};
/** Two ways of one state are walked once: saves are numbered from the last one, whatever came before. */
const keyOf = ({ desk, club, out, queue, course, unheard, phoned }: World) =>
  JSON.stringify([desk, club, out, queue, course, unheard, phoned], (k, v: unknown) =>
    // What was sent and not heard of, by hole: a Map says nothing of itself here. The values count, and the numbers of their saves do not.
    v instanceof Map ? [...(v as Unheard<HoleResult | number>)].map(([hole, sent]) => [hole, sent.map((u) => u.v)])
    : k === "seq" && typeof v === "number" ? v - desk.seq : v);
export const everyWay = (starts: World[], steps: number, waysFrom: (w: World) => World[]): void => {
  const done = new Set(starts.map(keyOf));
  let now = starts;
  for (let i = 0; i < steps; i += 1) {
    const next: World[] = [];
    for (const from of now) for (const w of waysFrom(from)) {
      count.looked += 1;
      // Nothing starts from the last step, so it is looked at and not kept.
      if (i < steps - 1) {
        const key = keyOf(w);
        if (done.has(key)) continue;
        done.add(key);
        next.push(w);
      }
      if (w.out.length === 0) atRest(w);
    }
    now = next;
  }
};

/** Each press, answered in each way before the next one, and the other phone in between. */
export const oneAtATime = (from: World): World[] => [
  ...Object.keys(PRESSES).flatMap((press) => {
    const pressed = walk(from, press);
    if (pressed.out.length === 0) return [pressed];
    return ANSWERS.map((how) => {
      const w = walk(pressed, how);
      settleAll(w);
      return w;
    });
  }),
  ...(from.phoned < 2 ? Object.keys(PHONE).map((what) => walk(from, what)) : []),
];
/** Presses made while the answers to others are still out. */
export const heldBack = (w: World): World[] => [
  ...(w.out.length > 0 ? ANSWERS.map((how) => walk(w, how)) : []),
  ...(w.out.length + w.queue.length < 2 ? Object.keys(PRESSES).map((press) => walk(w, press)) : []),
  ...(w.phoned < 1 ? Object.keys(PHONE).map((what) => walk(w, what)) : []),
];
