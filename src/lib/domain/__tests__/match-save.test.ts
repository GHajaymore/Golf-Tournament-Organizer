import { describe, expect, it } from "vitest";
import { writeWhatChanged } from "../card-write";
import { keptCopy } from "../kept-typing";
import {
  SLOTS, afterMatchSave, afterTap, clubAfter, goesAfterTheCards, keptOfMatch, matchAtStart, nextMatch, refusedOverOurOwn, sideToSend, standsOver, strokeOver, waitingNow, whatIsWaiting, wordsAfter,
  type MatchCard, type MatchEvent, type MatchNow, type MatchPress, type MatchStep, type OnScreen, type SaveAnswer, type SentMatch, type Slot,
} from "../match-save";
import { MAX_STARTING_CARDS, cardRevision, overwritesUnseenFromAll } from "../pending-card";
import { NO_NINES, resultOnlyColumn } from "../result-only";
import { resultOver } from "../result-over-holes";
import type { HoleResult } from "../types";

/**
 * WHAT SCORE ENTRY SHOWS AFTER A SAVE, EVERY COMBINATION (19 Dec 2026). The listed cases were put right three times and the next
 * one was found each time, so this walks all of them and holds each to four promises, worked here from what a person would have on
 * paper beside the screen and from what the club was sent, not from the code:
 *   1. nothing a person entered is lost without words;
 *   2. nothing is shown as saved that the club does not hold;
 *   3. a hole tapped on and off never replaces a result the club holds, or one still waiting;
 *   4. nothing nobody entered is ever sent.
 */
const n = null;
/** By hand, over four holes: 2&1 is over on the 3rd; 1 UP is the last hole won. */
const TWO_AND_ONE: MatchCard = { card: ["H", "A", "A", n], result: { winner: "A", margin: "2&1", nines: NO_NINES } };
const ONE_UP: MatchCard = { card: ["H", "H", "H", "A"], result: { winner: "A", margin: "1 UP", nines: NO_NINES } };
const BLANK: MatchCard = { card: [n, n, n, n], result: null };
const ONE_HOLE: MatchCard = { card: ["A", n, n, n], result: null };
/** The very holes 2&1 is written out in, and these were played. */
const PLAYED: MatchCard = { card: ["H", "A", "A", n], result: null };
const EVERY = [BLANK, ONE_HOLE, PLAYED, TWO_AND_ONE, ONE_UP];
/** A match as a person would read it out: the holes, and whether it is a result. */
const read = (m: MatchCard) => `${m.card.map((h) => h ?? "-").join("")}${m.result ? ` (${m.result.margin})` : ""}`;

describe("one answer, every combination", () => {
  const presses: MatchPress[] = ["result", "tap", "again"];
  const answers: SaveAnswer[] = ["saved", "refused", "lost"];
  const sentBefore = (...cards: MatchCard[]): SentMatch[] => cards.map((c, i) => ({ ...c, tapped: true, seq: i + 1 }));
  const unansweredBefore = [[], sentBefore(ONE_HOLE), sentBefore(TWO_AND_ONE), sentBefore(ONE_HOLE, TWO_AND_ONE), sentBefore(TWO_AND_ONE, BLANK)];

  it("keeps the four promises in all of them", () => {
    const broken: string[] = [];
    let looked = 0;
    for (const held of EVERY) for (const unanswered of unansweredBefore) for (const was of EVERY) for (const tapped of [true, false])
      for (const next of EVERY) for (const press of presses) for (const since of [null, ...EVERY]) for (const answer of answers) for (const strokesWaiting of [true, false]) {
        if ((press === "result" && !next.result) || (press === "tap" && next.result)) continue;
        looked += 1;
        const before: OnScreen = { ...was, tapped };
        const sent: SentMatch = { ...next, tapped: true, seq: 9 };
        const typedSince: OnScreen | null = since && { ...since, tapped: true };
        const after = afterMatchSave({ held, unanswered, before, sent, press, since: typedSince, answer, strokesWaiting });
        const { shown } = after;
        const wrong = (what: string) =>
          broken.push(`${what}: held ${read(held)}, unanswered [${unanswered.map(read).join(", ")}], before ${read(was)}${tapped ? "" : " (worked out)"}, ${press} sent ${read(next)}, since ${since ? read(since) : "nothing"}, ${answer}${strokesWaiting ? ", strokes waiting" : ""}`);

        // What the club may hold now: the save it took, or any it has not answered.
        const mayHold = answer === "saved" ? [next] : answer === "lost" ? [held, ...unanswered, next] : [held, ...unanswered];
        if (read(after.held) !== read(mayHold[0]) || after.unanswered.map(read).join() !== mayHold.slice(1).map(read).join()) wrong("what the club may hold");

        // What was entered last stays on the screen, but for a result refused at the press that typed it.
        const offAgain = answer === "refused" && press === "result" && !since;
        if (read(shown) !== read(since ?? (offAgain ? was : next))) wrong(`the screen shows ${read(shown)}`);

        // 1. Entered, known not to be stored, and not on the screen: the words ask for it.
        const gone = answer === "refused" && press === "result" && read(shown) !== read(next);
        if (gone !== (after.words === "enter-again")) wrong(`words ${after.words}`);
        if ((answer === "saved") !== (after.words === "saved")) wrong(`words ${after.words}`);

        // 2. Put there by hand, or with a save unanswered: not waiting means the club holds exactly this, whichever save landed.
        const known = mayHold.every((m) => read(m) === read(shown));
        const byHand = shown.tapped || shown.result !== null;
        if (byHand || (mayHold.length > 1 && !strokesWaiting)) {
          if (after.waiting === known) wrong(after.waiting ? "a button for nothing" : "shown as saved");
        }
        if (after.words === "save-now" && !after.waiting && !strokesWaiting) wrong("words name a button that is not there");
        if (after.words === "nothing-waiting" && (after.waiting || strokesWaiting)) wrong("words say nothing is waiting");

        // 4. What goes again is what is on the screen, and it goes whenever the club may not have it.
        if (after.again && read(after.again) !== read(shown)) wrong(`would send ${read(after.again)}`);
        if ((after.again !== null) !== (after.waiting || (strokesWaiting && byHand))) wrong("what goes again");
      }
    expect(looked, "CONTROL: combinations looked at").toBeGreaterThan(40_000);
    expect(broken.slice(0, 5)).toEqual([]);
  });
});

/**
 * THE SAME PROMISES OVER A RUN OF PRESSES: results applied, holes tapped on and off, the button pressed, each taken, refused,
 * sent with no signal, or lost (stored, and the screen hears a failure). Every run of four, from a blank match, a hole and a result.
 */
describe("run after run of presses", () => {
  type How = "ok" | "refused" | "nosignal" | "lost";
  type State = {
    shown: OnScreen; held: MatchCard; unanswered: SentMatch[]; covered: MatchCard | null; seq: number;
    /** What the club really has, and what a person keeping paper has: the match, and the result under the holes tapped over it. */
    club: MatchCard; paper: MatchCard; under: MatchCard | null;
    story: string[];
  };
  const hows: How[] = ["ok", "refused", "nosignal", "lost"];

  const send = (s: State, next: MatchCard, press: MatchPress, how: How) => {
    const sent: SentMatch = { ...next, tapped: true, seq: s.seq + 1 };
    const answer: SaveAnswer = how === "ok" ? "saved" : how === "refused" ? "refused" : "lost";
    const after = afterMatchSave({ held: s.held, unanswered: s.unanswered, before: s.shown, sent, press, since: null, answer, strokesWaiting: false });
    const landed = how === "ok" || how === "lost";
    const state = { ...s, shown: after.shown, held: after.held, unanswered: after.unanswered, covered: how === "ok" ? null : s.covered, seq: sent.seq, club: landed ? next : s.club };
    return { state, after };
  };

  /** The paper, by hand: a result goes on unless it is refused; a hole goes over a result, and with none left the result is there again until the club has taken a hole. */
  const onPaper = ({ paper, under }: State, hole: number, how: How): { paper: MatchCard; under: MatchCard | null } => {
    const beneath = paper.result ? paper : under;
    const holes: HoleResult[] = paper.result ? [n, n, n, n] : [...paper.card];
    holes[hole] = holes[hole] ? n : "A";
    if (beneath && holes.every((h) => h === n)) return { paper: beneath, under: how === "ok" ? null : beneath };
    return { paper: { card: holes, result: null }, under: how === "ok" ? null : beneath };
  };

  it("keeps the four promises after every one", () => {
    const broken: string[] = [];
    const seen = new Set<string>();
    const first = (held: MatchCard): State =>
      ({ shown: { ...held, tapped: false }, held, unanswered: [], covered: null, seq: 0, club: held, paper: held, under: null, story: [`the club holds ${read(held)}`] });
    let now = [BLANK, ONE_HOLE, TWO_AND_ONE].map(first);
    for (let presses = 1; presses <= 4; presses += 1) {
      const next: State[] = [];
      for (const s of now) for (const how of hows) for (const what of ["apply 2&1", "apply 1 UP", "tap hole 1", "tap hole 2", "save them now"]) {
        let done: ReturnType<typeof send>;
        let paper = { paper: s.paper, under: s.under };
        let entered: MatchCard | null = null;
        if (what.startsWith("apply")) {
          entered = what === "apply 2&1" ? TWO_AND_ONE : ONE_UP;
          done = send(s, entered, "result", how);
          if (how !== "refused") paper = { paper: entered, under: null };
        } else if (what.startsWith("tap")) {
          const hole = what === "tap hole 1" ? 0 : 1;
          const covered = s.shown.result ? { card: s.shown.card, result: s.shown.result } : s.covered;
          const tap = afterTap({ shown: s.shown, covered, hole, value: "A" });
          done = send({ ...s, covered }, tap.next, tap.press, how);
          paper = onPaper(s, hole, how);
        } else {
          const { again } = whatIsWaiting({ shown: s.shown, held: s.held, unanswered: s.unanswered, strokesWaiting: false });
          if (!again) continue;
          done = send(s, again, "again", how);
          if (how === "ok") paper = { ...paper, under: null };
        }
        const state: State = { ...done.state, ...paper, story: [...s.story, `${what}: ${how}`] };
        const key = [state.shown, state.held, ...state.unanswered, state.club, state.paper].map(read).join("|") + `|${state.covered ? read(state.covered) : ""}|${state.under ? read(state.under) : ""}|${state.shown.tapped}`;
        if (seen.has(key)) continue;
        seen.add(key);
        next.push(state);

        const wrong = (why: string) => broken.push(`${why} — ${state.story.join("; ")}`);
        // 1 and 3. The screen has what the person has on paper: a result under a hole taken off again is there.
        if (read(state.shown) !== read(state.paper)) wrong(`the screen shows ${read(state.shown)}, entered ${read(state.paper)}`);
        if (entered && how === "refused" && read(state.shown) !== read(entered) && done.after.words !== "enter-again") wrong(`${read(entered)} went without words`);
        // 2. Nothing said to be waiting: the club holds what is shown.
        if (!done.after.waiting && read(state.shown) !== read(state.club)) wrong(`shown as saved, and the club holds ${read(state.club)}`);
        if (![state.held, ...state.unanswered].some((m) => read(m) === read(state.club))) wrong("the next save does not name what the club holds");
        if (done.after.waiting) {
          // 4. And the button, pressed, sends what is on the screen, and nothing is left.
          const pressed = send(state, done.after.again!, "again", "ok");
          if (read(pressed.state.club) !== read(state.paper) || read(pressed.state.shown) !== read(state.paper) || pressed.after.waiting) wrong("pressed, the club does not end with the screen");
        }
      }
      now = next;
    }
    expect(seen.size, "CONTROL: states reached").toBeGreaterThan(500);
    expect(broken.slice(0, 5)).toEqual([]);
  });
});

/**
 * ONE DESK, THE CLUB, AND ANOTHER PHONE (19 Dec 2026). Every press of Score entry (a hole, a Final result, a stroke on either card,
 * Save them now, Clear, another course), each answered in every way, with another phone entering strokes or a result at any moment.
 * The club keeps its own record by the server's own comparisons. What must hold is worked out from that record and from what was
 * on the screen, never from the rule:
 *   (i)   a save of this desk never replaces a match, or a stroke, that the club holds and this desk was not shown;
 *   (ii)  what was entered by hand leaves the screen only by the person's own press, or by words that name it;
 *   (iii) where nothing is said to be waiting, the screen has what the club has, unless the other phone changed it unheard;
 *   (iv)  a match Clear was to take off goes to the club again only by a press that asks for it: entered again, or "Save them now".
 */
describe("every press, every answer, and another phone at the club", () => {
  type Strokes = (number | null)[];
  type Answer = "ok" | "refused" | "nosignal" | "lost";
  type Send = NonNullable<MatchStep["send"]>;
  type OnItsWay =
    | { is: "match"; save: Send }
    | { is: "side"; slot: Slot; sent: Strokes; read: Strokes; matchToo: boolean }
    | { is: "clear" }
    | { is: "venue"; to: number };
  /** What waits its turn behind a side's card that is out, as the screen has them wait. */
  type Queued = { is: "side"; slot: Slot; matchToo: boolean } | { is: "after" } | { is: "clear" } | { is: "venue"; to: number };
  interface Club extends MatchCard {
    A: Strokes;
    B: Strokes;
    course: number;
    /** Tapped, or typed as a result, and not worked out from the two cards. */
    byHand: boolean;
  }
  interface World {
    desk: MatchNow;
    club: Club;
    out: OnItsWay[];
    queue: Queued[];
    /** The course as the desk knows it. */
    course: number;
    /** What the other phone has changed and this desk has not heard of. */
    unheard: Record<"match" | Slot, boolean>;
    phoned: number;
    /** Every match, and the strokes of every match, that has been on this screen. */
    seen: string[];
    /** Every match put there by hand that has been on this screen, and those of them Clear was to take off and nobody has asked for since. */
    hands: string[];
    cleared: string[];
    strokes: Record<Slot, string[]>;
    cells: string[];
    story: string[];
  }
  const ANSWERS: Answer[] = ["ok", "refused", "nosignal", "lost"];
  const NONE: Strokes = [n, n, n, n];

  /** The match two cards make, by hand: the lower score has the hole. At the second course the 1st gives Ben two shots, so 5 against his 6 is his. */
  const works = (course: number) => (a: Strokes, b: Strokes): HoleResult[] =>
    [0, 1, 2, 3].map((i) => {
      const ann = a[i] ?? n;
      const ben = b[i] ?? n;
      if (ann === n || ben === n) return n;
      const net = ben - (course === 1 && i === 0 ? 2 : 0);
      return ann < net ? "A" : ann > net ? "B" : "H";
    });

  const count = { overAMatch: 0, refusedUnseen: 0, saidElsewhere: 0, saidMoved: 0, enterAgain: 0, strokeKept: 0, ownAgain: 0, byItself: 0, askedAgain: 0, atRest: 0, thenSent: 0, looked: 0 };
  const broken: string[] = [];
  const wrong = (w: World, why: string) => void (broken.length < 5 && broken.push(`${why}: ${w.story.join("; ")}`));
  const copy = (w: World, what: string): World =>
    ({ ...w, club: { ...w.club }, out: [...w.out], queue: [...w.queue], unheard: { ...w.unheard }, strokes: { ...w.strokes }, story: [...w.story, what] });
  const add = (to: string[], what: unknown) => {
    const key = JSON.stringify(what);
    return to.includes(key) ? to : [...to, key];
  };
  const isByHand = (m: OnScreen) => m.tapped || m.result !== null;

  /** What is on the screen now has been seen. A match by hand hides the one the two cards make. */
  const look = (w: World) => {
    w.seen = add(w.seen, w.desk.shown.card);
    if (isByHand(w.desk.shown) && w.desk.shown.card.some((h) => h !== n)) w.hands = add(w.hands, read(w.desk.shown));
    for (const slot of SLOTS) {
      const card = w.desk.sides[slot].now;
      card.forEach((v, i) => void (w.cells = add(w.cells, [slot, i, v])));
      if (!isByHand(w.desk.shown)) w.strokes = { ...w.strokes, [slot]: add(w.strokes[slot], card) };
    }
  };
  const wasSeen = (w: World, card: HoleResult[]) =>
    w.seen.includes(JSON.stringify(card)) ||
    w.strokes.A.some((a) => w.strokes.B.some((b) => [w.course, w.club.course].some((course) => read({ card: works(course)(JSON.parse(a), JSON.parse(b)), result: null }) === read({ card, result: null }))));

  /** Something happens on the desk, and (ii) is asked of it. `unsaid`: a refusal nobody is told of, for the card goes again at once. */
  const happens = (w: World, event: MatchEvent, unsaid = false): MatchStep => {
    const was = w.desk;
    const step = nextMatch(was, event, works(w.course));
    w.desk = step.next;
    // Refused, it has taken nothing off. Answered or not, it was pressed after all that had been on the screen.
    if (event.is === "cleared" && event.answer !== "refused") w.cleared = w.hands;
    const pressed = event.is === "tap" || event.is === "result" || event.is === "strokes" || (event.is === "cleared" && event.answer === "saved");
    if (isByHand(was.shown) && !pressed && read(step.next.shown) !== read(was.shown)) {
      const named = step.gone !== null && read(step.gone.match) === read(was.shown);
      const mine = event.is === "answered" && event.answer === "refused" ? was.out.find((o) => o.sent.seq === event.seq) : undefined;
      const askedFor = mine?.press === "result" && read(mine.sent) === read(was.shown) && wordsAfter({ shown: step.next.shown, sent: mine.sent, press: "result", answer: "refused", waiting: false }) === "enter-again";
      if (askedFor) count.enterAgain += 1;
      if (!named && !askedFor) wrong(w, `${read(was.shown)} left the screen without words`);
    }
    if (step.gone) {
      count[step.gone.why === "moved" ? "saidMoved" : "saidElsewhere"] += 1;
      // Told that the match was changed, the person who enters something again is answering that.
      w.seen = add(w.seen, step.next.held.card);
    }
    for (const slot of SLOTS) {
      was.sides[slot].now.forEach((v, i) => {
        const now = step.next.sides[slot].now[i] ?? null;
        if (event.is === "side-refused" && event.slot === slot && now === v && v !== null && v !== (event.sent[i] ?? null) && v !== (event.theirs[i] ?? null)) count.strokeKept += 1;
        if (now === v || pressed) return;
        // The refusal names a stroke that was sent; one nobody had typed is only brought up to date.
        const named = !unsaid && event.is === "side-refused" && event.slot === slot && now === (event.theirs[i] ?? null) && (v === (event.sent[i] ?? null) || v === (event.read[i] ?? null));
        if (!named) wrong(w, `stroke ${String(v)} on hole ${i + 1} of ${slot} went without words`);
      });
    }
    look(w);
    return step;
  };

  /* The screen's own order: a save of the match goes at the press, a side's card, Clear and the course one at a time. */
  /** (iv) is asked here. A match goes because somebody asked for that one, because a hole was tapped, or by itself after another press. */
  const post = (w: World, { send }: MatchStep, by: "asked" | "itself" | { tapped: number }) => {
    if (!send) return;
    const it = JSON.stringify(read(send.match));
    const wasCleared = w.cleared.includes(it);
    // Taking the last hole off a result brings the result back: the tap did not ask for it.
    if (by === "asked" || send.press === "tap") {
      if (wasCleared) count.askedAgain += 1;
      // A hole tapped is asked for by itself too, whatever else is on the card with it.
      const alone = typeof by === "object" ? JSON.stringify(read({ card: send.match.card.map((h, i) => (i === by.tapped ? h : n)), result: null })) : it;
      w.cleared = w.cleared.filter((m) => m !== it && m !== alone);
    } else {
      count.byItself += 1;
      if (wasCleared) wrong(w, `${read(send.match)} was to be taken off by Clear, and went to the club with nobody asking for it`);
    }
    w.out.push({ is: "match", save: send });
  };
  /** `asked`: by the button. The two other places send it after a stroke. */
  const again = (w: World, asked: boolean) => post(w, happens(w, { is: "again", ...{ asked } }), asked ? "asked" : "itself");
  const nextInTurn = (w: World) => {
    while (w.queue.length > 0 && !w.out.some((o) => o.is !== "match")) {
      const turn = w.queue.shift()!;
      if (turn.is === "after") again(w, true);
      else if (turn.is !== "side") w.out.push(turn);
      else if (standsOver(w.desk, turn.slot)) {
        if (!turn.matchToo) again(w, false);
      } else {
        const { card, read: from } = sideToSend(w.desk, turn.slot);
        w.out.push({ ...turn, sent: card, read: from });
      }
    }
  };
  const stroke = (slot: Slot, hole: number, value: number) => (w: World) => {
    const card = [...w.desk.sides[slot].now];
    card[hole] = card[hole] === value ? n : value;
    if (!happens(w, { is: "strokes", slot, card }).refused) w.queue.push({ is: "side", slot, matchToo: false });
  };
  const PRESSES: Record<string, (w: World) => void> = {
    "Ben's 3rd tapped": (w) => post(w, happens(w, { is: "tap", hole: 2, value: "B" }), { tapped: 2 }),
    "Ann's 4th tapped": (w) => post(w, happens(w, { is: "tap", hole: 3, value: "A" }), { tapped: 3 }),
    "2&1 applied": (w) => post(w, happens(w, { is: "result", match: TWO_AND_ONE }), "asked"),
    "Ann 5 on the 1st": stroke("A", 0, 5),
    "Ann 4 on the 1st": stroke("A", 0, 4),
    "Ann 6 on the 2nd": stroke("A", 1, 6),
    "Ben 6 on the 1st": stroke("B", 0, 6),
    "save them now": (w) => {
      if (w.desk.shut) return;
      const waits = SLOTS.filter((slot) => sideToSend(w.desk, slot).waits);
      const matchToo = waitingNow(w.desk).again !== null;
      for (const slot of waits) w.queue.push({ is: "side", slot, matchToo });
      if (matchToo && waits.length > 0) w.queue.push({ is: "after" });
      else if (matchToo) again(w, true);
    },
    clear: (w) => void (!happens(w, { is: "shut" }).refused && w.queue.push({ is: "clear" })),
    "the other course": (w) => void (!happens(w, { is: "shut" }).refused && w.queue.push({ is: "venue", to: 1 - w.course })),
  };

  /** Another phone, at the club. */
  const fromItsCards = (club: Club) => Object.assign(club, { card: works(club.course)(club.A, club.B), result: null, byHand: false });
  const PHONE: Record<string, (w: World) => void> = {
    "the phone saves Ann 7 7 7 7": (w) => void (fromItsCards(Object.assign(w.club, { A: [7, 7, 7, 7] })), Object.assign(w.unheard, { A: true, match: true })),
    "the phone saves Ben 5 5 5 5": (w) => void (fromItsCards(Object.assign(w.club, { B: [5, 5, 5, 5] })), Object.assign(w.unheard, { B: true, match: true })),
    "the phone enters 1 UP": (w) => void (Object.assign(w.club, { ...ONE_UP, byHand: true }), (w.unheard.match = true)),
  };

  const refusedUnseen = (): false => {
    count.refusedUnseen += 1;
    return false;
  };
  /** The club takes a match, or does not. (i) is asked here. */
  const clubTakesMatch = (w: World, { match, from }: Send): boolean => {
    const { club } = w;
    const blank = club.card.every((h) => h === n);
    let same = cardRevision(club.card) === cardRevision(match.card);
    if (match.result) {
      const row = { holes: JSON.stringify(club.card), resultOnly: club.result ? resultOnlyColumn(club.card, NO_NINES) : "" };
      const over = resultOver({ row, total: 4, writing: { holes: match.card, resultOnly: resultOnlyColumn(match.card, NO_NINES) }, startedFrom: from });
      if (over !== "write" && over !== "already") return refusedUnseen();
      same = over === "already";
    } else if (overwritesUnseenFromAll(from.map(cardRevision), cardRevision(club.card), cardRevision(match.card))) return refusedUnseen();
    if (same) return true;
    if (!blank) {
      count.overAMatch += 1;
      if (!wasSeen(w, club.card)) wrong(w, `${read(match)} went over ${read(club)}, which this desk was never shown`);
    }
    Object.assign(club, { card: match.card, result: match.result, byHand: true });
    return true;
  };
  const clubTakesStrokes = (w: World, { slot, sent, read: from }: Extract<OnItsWay, { is: "side" }>): boolean => {
    const stored = w.club[slot];
    const wrote = writeWhatChanged<number | null>({ read: from, sent, stored });
    if (!wrote.ok) return false;
    for (const i of wrote.wrote) {
      const had = stored[i] ?? null;
      if (had !== null && !w.cells.includes(JSON.stringify([slot, i, had]))) wrong(w, `${slot}'s ${had} on hole ${i + 1} was replaced, and this desk was never shown it`);
    }
    w.club[slot] = wrote.card;
    fromItsCards(w.club);
    return true;
  };
  /** Moved. The match is worked again only where it came from the cards, and is said only where that changed it (`moveMatchTo`). */
  const clubMoves = ({ club }: World, to: number): HoleResult[] | null => {
    const cards = works(club.course)(club.A, club.B);
    const fromCards = !club.result && (club.card.every((h) => h === n) || JSON.stringify(cards) === JSON.stringify(club.card));
    const next = works(to)(club.A, club.B);
    club.course = to;
    if (!fromCards || JSON.stringify(next) === JSON.stringify(club.card)) return null;
    fromItsCards(club);
    return next;
  };

  /** The oldest save out is answered. `lost`: the club took it, or refused it, and the desk hears nothing. */
  const answer = (w: World, how: Answer) => {
    const o = w.out.shift()!;
    const reached = how === "ok" || how === "lost";
    const { unheard } = w;
    if (o.is === "match") {
      const took = reached && clubTakesMatch(w, o.save);
      if (how === "ok" && took) unheard.match = false;
      happens(w, { is: "answered", seq: o.save.match.seq, answer: how === "ok" ? (took ? "saved" : "refused") : how === "refused" ? "refused" : "lost" });
    } else if (o.is === "side") {
      const took = reached && clubTakesStrokes(w, o);
      if (how === "nosignal" || how === "lost") happens(w, { is: "side-lost", slot: o.slot, sent: o.sent });
      else if (how === "ok" && took) {
        happens(w, { is: "side-taken", slot: o.slot, sent: o.sent });
        unheard.match = unheard.A || unheard.B || w.course !== w.club.course;
        if (!o.matchToo && goesAfterTheCards(w.desk)) again(w, false);
      } else if (how === "ok") {
        const theirs = [...w.club[o.slot]];
        const ours = refusedOverOurOwn(w.desk, o.slot, { sent: o.sent, read: o.read, theirs });
        happens(w, { is: "side-refused", slot: o.slot, sent: o.sent, read: o.read, theirs }, ours);
        unheard[o.slot] = JSON.stringify(w.desk.sides[o.slot].read) !== JSON.stringify(theirs);
        // Strokes refused do not say whether a match put in by hand came before them or after.
        unheard.match = unheard.A || unheard.B || w.club.byHand || w.course !== w.club.course;
        // At the same press, before anything that waits behind it.
        if (ours) {
          count.ownAgain += 1;
          w.queue.unshift({ is: "side", slot: o.slot, matchToo: o.matchToo });
        }
      }
    } else if (o.is === "clear") {
      if (reached) Object.assign(w.club, { ...BLANK, A: NONE, B: NONE, byHand: false });
      happens(w, { is: "cleared", answer: how === "ok" ? "saved" : how === "refused" ? "refused" : "lost" });
      if (how === "ok") w.unheard = { match: false, A: false, B: false };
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

  /** Nothing is out: (iii). */
  const atRest = (w: World) => {
    count.atRest += 1;
    if (w.queue.length > 0 || w.desk.out.length > 0 || w.desk.shut) wrong(w, "something still waits for an answer that has come");
    const waits = (slot: Slot) => sideToSend(w.desk, slot).waits;
    const waiting = waitingNow(w.desk).waiting || SLOTS.some(waits);
    if (!waiting && !w.unheard.match && read(w.desk.shown) !== read(w.club)) wrong(w, `nothing is said to be waiting, the screen shows ${read(w.desk.shown)} and the club has ${read(w.club)}`);
    for (const slot of SLOTS) {
      if (!waits(slot) && !w.unheard[slot] && JSON.stringify(w.desk.sides[slot].now) !== JSON.stringify(w.club[slot])) wrong(w, `${slot}'s card is not the club's, and nothing says so`);
    }
    if (!waiting || w.phoned > 0 || w.unheard.match || w.course !== w.club.course) return;
    // With no other phone, the button ends it: the club has the screen, and a match put there by hand is still the one on it.
    count.thenSent += 1;
    const then = copy(w, "save them now, and all of it taken");
    PRESSES["save them now"](then);
    nextInTurn(then);
    settleAll(then);
    if (waitingNow(then.desk).waiting || SLOTS.some((slot) => sideToSend(then.desk, slot).waits)) wrong(then, "still waiting");
    if (read(then.desk.shown) !== read(then.club)) wrong(then, `the screen shows ${read(then.desk.shown)} and the club has ${read(then.club)}`);
    if (isByHand(w.desk.shown) && read(then.desk.shown) !== read(w.desk.shown)) wrong(then, `${read(w.desk.shown)} was on the screen, and is not`);
  };

  const walk = (from: World, step: string): World => {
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
  const opened = (what: string, held: MatchCard, A: Strokes, B: Strokes, ...before: string[]): World => {
    const w: World = {
      desk: matchAtStart({ holes: held.card, result: held.result, A, B }), club: { ...held, A, B, course: 0, byHand: held.result !== null }, out: [], queue: [], course: 0,
      unheard: { match: false, A: false, B: false }, phoned: 0, seen: [], hands: [], cleared: [], strokes: { A: [], B: [] }, cells: [], story: [what],
    };
    look(w);
    return before.reduce(walk, w);
  };
  /** Two ways of one state are walked once: saves are numbered from the last one, whatever came before. */
  const keyOf = ({ desk, club, out, queue, course, unheard, phoned, cleared }: World) =>
    JSON.stringify([desk, club, out, queue, course, unheard, phoned, cleared], (k, v: unknown) => ((k === "seq" || k === "entered" || k === "since") && typeof v === "number" ? v - desk.seq : v));
  const everyWay = (starts: World[], steps: number, waysFrom: (w: World) => World[]) => {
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
  const oneAtATime = (from: World): World[] => [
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

  type Held = [MatchCard, Strokes, Strokes];
  const STROKES: Held = [ONE_HOLE, [5, n, n, n], [6, n, n, n]];
  const NOTHING: Held = [BLANK, NONE, NONE];
  const RESULT: Held = [TWO_AND_ONE, NONE, NONE];
  /**
   * What can be on the screen when Clear is pressed: strokes or a result, at the club, waiting, taken off, lost, or one over the other.
   * Clear empties the match and BOTH cards at the club. With its answer lost it may have, or may not, and each is walked.
   */
  const BEFORE_CLEAR: { what: string; held: Held; before: string[] }[] = [
    { what: "strokes", held: STROKES, before: [] },
    { what: "strokes, Ann's taken off", held: STROKES, before: ["Ann 5 on the 1st", "refused"] },
    { what: "strokes, Ann's taken off and lost", held: STROKES, before: ["Ann 5 on the 1st", "lost"] },
    { what: "strokes, both taken off", held: STROKES, before: ["Ann 5 on the 1st", "refused", "Ben 6 on the 1st", "refused"] },
    { what: "strokes, Ann's changed", held: STROKES, before: ["Ann 4 on the 1st", "refused"] },
    { what: "a stroke lost", held: NOTHING, before: ["Ann 5 on the 1st", "lost"] },
    { what: "2&1", held: RESULT, before: [] },
    { what: "2&1 lost", held: NOTHING, before: ["2&1 applied", "lost"] },
    { what: "2&1 waiting over strokes", held: STROKES, before: ["2&1 applied", "nosignal"] },
    { what: "2&1 waiting over strokes, Ann's taken off", held: STROKES, before: ["Ann 5 on the 1st", "refused", "2&1 applied", "nosignal"] },
    { what: "a stroke waiting over 2&1", held: RESULT, before: ["Ann 5 on the 1st", "refused"] },
    { what: "Ben's stroke waiting over 2&1", held: RESULT, before: ["Ben 6 on the 1st", "refused"] },
    { what: "a hole waiting over 2&1", held: RESULT, before: ["Ben's 3rd tapped", "refused"] },
    { what: "a hole tapped and waiting", held: NOTHING, before: ["Ben's 3rd tapped", "refused"] },
    { what: "a stroke waiting over a hole tapped", held: NOTHING, before: ["Ben's 3rd tapped", "ok", "Ann 5 on the 1st", "refused"] },
    { what: "strokes, and the phone's card not heard of", held: STROKES, before: ["the phone saves Ann 7 7 7 7"] },
    { what: "strokes, and the phone's result not heard of", held: STROKES, before: ["the phone enters 1 UP"] },
    { what: "strokes at the other course", held: STROKES, before: ["the other course", "ok"] },
  ];

  it("by hand: 5 against 6 is Ann's 1st, and Ben's at the second course", () => {
    expect([works(0)(STROKES[1], STROKES[2]), works(1)(STROKES[1], STROKES[2])]).toEqual([["A", n, n, n], ["B", n, n, n]]);
  });

  it("each answered before the next: the four promises", () => {
    broken.length = 0;
    const starts = [
      opened("a blank match", BLANK, NONE, NONE),
      opened("the club has 2&1", TWO_AND_ONE, NONE, NONE),
      opened("the club has strokes", ...STROKES),
      opened("2&1 and Ann's 5 waiting", BLANK, NONE, NONE, "Ann 5 on the 1st", "refused", "2&1 applied", "nosignal"),
      opened("2&1 waiting over strokes, Ann's taken off", ...STROKES, "Ann 5 on the 1st", "refused", "2&1 applied", "nosignal"),
      opened("2&1 the club may have, with Ben's 6 waiting", TWO_AND_ONE, NONE, NONE, "Ben 6 on the 1st", "nosignal", "2&1 applied", "lost"),
    ];
    everyWay(starts, 3, oneAtATime);
    expect(broken).toEqual([]);
  }, 240_000);

  it.each(BEFORE_CLEAR)("Clear with its answer lost, over $what: the four promises, whether it landed or not", ({ what, held, before }) => {
    broken.length = 0;
    const landed = opened(what, ...held, ...before, "clear", "lost");
    const never = opened(what, ...held, ...before, "clear", "nosignal");
    expect([landed.club.card, landed.club.A, landed.club.B], "CONTROL: it landed").toEqual([NONE, NONE, NONE]);
    expect(read(never.desk.shown), "CONTROL: the screen is the same either way").toBe(read(landed.desk.shown));
    for (const w of [landed, never]) atRest(w);
    everyWay([landed, never], 2, oneAtATime);
    expect(broken).toEqual([]);
  }, 60_000);

  it("answers held back while more is pressed, and the other phone in between: the four promises", () => {
    broken.length = 0;
    const heldBack = (w: World) => [
      ...(w.out.length > 0 ? ANSWERS.map((how) => walk(w, how)) : []),
      ...(w.out.length + w.queue.length < 2 ? Object.keys(PRESSES).map((press) => walk(w, press)) : []),
      ...(w.phoned < 1 ? Object.keys(PHONE).map((what) => walk(w, what)) : []),
    ];
    everyWay([opened("the club has 2&1", TWO_AND_ONE, NONE, NONE), opened("the club has strokes", ...STROKES)], 5, heldBack);
    // Two presses out when the phone's card lands, which is where a later press could name the phone's match as one it had seen.
    everyWay([opened("a stroke and 2&1 both out", ...STROKES, "Ann 5 on the 1st", "2&1 applied", "the phone saves Ann 7 7 7 7")], 4, heldBack);
    expect(broken).toEqual([]);
  }, 240_000);

  it("CONTROL: the walks reached each thing the promises are about", () => {
    expect(count.looked).toBeGreaterThan(10_000);
    const never = Object.entries(count).filter(([, times]) => times === 0).map(([what]) => what);
    expect(never).toEqual([]);
  });
});

describe("the parts the runs above do not reach", () => {
  const held = TWO_AND_ONE;
  it("a stroke waiting under a result the club holds: the result goes again with it, for the club works it away", () => {
    const shown: OnScreen = { ...TWO_AND_ONE, tapped: true };
    expect(whatIsWaiting({ shown, held, unanswered: [], strokesWaiting: true })).toMatchObject({ waiting: false, again: TWO_AND_ONE });
    expect(whatIsWaiting({ shown, held, unanswered: [], strokesWaiting: false }).again, "CONTROL: none waiting").toBeNull();
    expect(whatIsWaiting({ shown: { ...ONE_HOLE, tapped: false }, held, unanswered: [], strokesWaiting: true }).again, "a match worked out from the strokes is not sent").toBeNull();
  });

  it("the nines are part of the result: the same margin with another nine is not the one the club holds", () => {
    const withFront: MatchCard = { ...TWO_AND_ONE, result: { ...TWO_AND_ONE.result!, nines: { front: "A", back: n } } };
    expect(whatIsWaiting({ shown: { ...withFront, tapped: true }, held, unanswered: [], strokesWaiting: false }).again).toEqual(withFront);
  });

  it("a save names no more cards than the club will read", () => {
    let club = { held, unanswered: [] as SentMatch[] };
    for (let seq = 1; seq <= 40; seq += 1) club = clubAfter({ ...club, sent: { ...ONE_HOLE, tapped: true, seq }, answer: "lost" });
    // With the card the club holds and the card before the next tap.
    expect(club.unanswered.length + 2).toBeLessThanOrEqual(MAX_STARTING_CARDS);
    expect(club.unanswered.at(-1)?.seq, "the latest are the ones kept").toBe(40);
  });

  /** One thing after another to a match, with no match made by the cards. */
  const after = (held: MatchCard, ...events: MatchEvent[]): MatchStep => {
    const blank = [n, n, n, n];
    const start = matchAtStart({ holes: held.card, result: held.result, A: blank, B: blank });
    return events.reduce<MatchStep>((step, event) => nextMatch(step.next, event, () => [n, n, n, n]), { next: start, send: null, gone: null, refused: false });
  };

  it("a stroke typed over a waiting result, and refused for another phone's card: the result it was over is said, not only the stroke", () => {
    const { next, gone } = after(
      BLANK,
      { is: "result", match: TWO_AND_ONE },
      { is: "answered", seq: 1, answer: "lost" },
      { is: "strokes", slot: "A", card: [5, n, n, n] },
      { is: "side-refused", slot: "A", sent: [5, n, n, n], read: [n, n, n, n], theirs: [7, n, n, n] },
    );
    expect(next.sides.A.now).toEqual([7, n, n, n]);
    expect(next.shown.result, "CONTROL: it is off the screen").toBeNull();
    expect(gone).toEqual({ match: { ...TWO_AND_ONE, tapped: true }, why: "elsewhere" });
  });

  it("both strokes taken off, and a Clear with its answer lost: the two cards wait, and no blank match is sent as if somebody had entered it", () => {
    const cards: MatchEvent[] = [
      { is: "strokes", slot: "A", card: [5, n, n, n] },
      { is: "side-taken", slot: "A", sent: [5, n, n, n] },
      { is: "strokes", slot: "A", card: [n, n, n, n] },
      { is: "shut" },
      { is: "cleared", answer: "lost" },
    ];
    const { next } = after(BLANK, ...cards);
    expect(next.shown).toEqual({ ...BLANK, tapped: false });
    expect(sideToSend(next, "A")).toEqual({ card: [n, n, n, n], read: [5, n, n, n], waits: true });
    expect(waitingNow(next).again).toBeNull();
  });

  it("a stroke typed over one that landed with its answer lost: it stands, and so does the waiting result under it", () => {
    const run: MatchEvent[] = [
      { is: "strokes", slot: "A", card: [5, n, n, n] },
      { is: "side-lost", slot: "A", sent: [5, n, n, n] },
      { is: "result", match: TWO_AND_ONE },
      { is: "answered", seq: 2, answer: "lost" },
      { is: "strokes", slot: "A", card: [4, n, n, n] },
    ];
    const refused = { sent: [4, n, n, n], read: [n, n, n, n], theirs: [5, n, n, n] };
    expect(refusedOverOurOwn(after(BLANK, ...run).next, "A", refused)).toBe(true);
    const { next, gone } = after(BLANK, ...run, { is: "side-refused", slot: "A", ...refused });
    expect(gone).toBeNull();
    expect(sideToSend(next, "A"), "it goes again, naming what the club has").toEqual({ card: [4, n, n, n], read: [5, n, n, n], waits: true });
    const back = nextMatch(next, { is: "strokes", slot: "A", card: [5, n, n, n] }, () => [n, n, n, n]).next;
    expect(back.shown, "as it was when the result went over it: the result is there, and waits").toEqual({ ...TWO_AND_ONE, tapped: true });
    expect(waitingNow(back).waiting).toBe(true);
  });

  it("refused over a stroke another phone entered as well as our own: theirs is put to the person, and the other typed one stays", () => {
    const run: MatchEvent[] = [
      { is: "strokes", slot: "A", card: [5, n, n, n] },
      { is: "side-lost", slot: "A", sent: [5, n, n, n] },
      { is: "strokes", slot: "A", card: [4, 6, n, n] },
    ];
    const refused = { sent: [4, 6, n, n], read: [n, n, n, n], theirs: [5, 7, n, n] };
    expect(refusedOverOurOwn(after(BLANK, ...run).next, "A", refused), "a person has to see the 7 first").toBe(false);
    const { next } = after(BLANK, ...run, { is: "side-refused", slot: "A", ...refused });
    expect(sideToSend(next, "A")).toEqual({ card: [4, 7, n, n], read: [5, 7, n, n], waits: true });
  });

  describe("what the device keeps after a Clear with no answer", () => {
    const CLEAR: MatchEvent[] = [{ is: "shut" }, { is: "cleared", answer: "lost" }];
    const NONE = [n, n, n, n];
    const ANN = [4, 6, 4, n];
    const BEN = [5, 5, 5, n];
    const TAPS: HoleResult[] = ["A", "B", "A", n];
    const worked = (a: (number | null)[], b: (number | null)[]): HoleResult[] => a.map((v, i) => (v === n || b[i] === n ? n : v < b[i]! ? "A" : v > b[i]! ? "B" : "H"));
    const run = (start: Parameters<typeof matchAtStart>[0], ...events: MatchEvent[]) => events.reduce((now, event) => nextMatch(now, event, worked).next, matchAtStart(start));
    const strokes = (...events: MatchEvent[]) => run({ holes: TAPS, result: null, A: ANN, B: BEN }, ...events);
    /** Each part there is a copy of. */
    const kept = (now: MatchNow) => Object.fromEntries(keptOfMatch(now).flatMap(({ part, ...card }) => { const copy = keptCopy(card); return copy ? [[part, copy]] : []; }));

    it("strokes: none of the old ones, though they wait on the screen", () => {
      const now = strokes(...CLEAR);
      expect(SLOTS.map((slot) => sideToSend(now, slot).waits), "CONTROL").toEqual([true, true]);
      expect(kept(now)).toEqual({});
    });

    it("strokes typed after it are kept: another hole, and the same score on the same hole", () => {
      expect(kept(strokes(...CLEAR, { is: "strokes", slot: "A", card: [4, 6, 4, 7], at: [3] }))).toEqual({ A: { cells: [4, 6, 4, 7], read: ANN, maybe: [NONE], off: [0, 1, 2] } });
      expect(kept(strokes(...CLEAR, { is: "strokes", slot: "A", card: ANN, at: [1] }))).toEqual({ A: { cells: ANN, read: [4, n, 4, n], maybe: [NONE], off: [0, 2, 3] } });
    });

    it("and not once a second Clear is pressed after them", () => {
      const now = strokes(...CLEAR, { is: "strokes", slot: "A", card: ANN, at: [1] }, ...CLEAR);
      expect(kept(now)).toEqual({});
    });

    it("holes tapped: the one tapped after it, and not the old ones", () => {
      const taps = { holes: TAPS, result: null, A: NONE, B: NONE };
      expect(kept(run(taps, ...CLEAR))).toEqual({});
      expect(kept(run(taps, ...CLEAR, { is: "tap", hole: 3, value: "A" }))).toEqual({ holes: { cells: ["A", "B", "A", "A"], read: TAPS, maybe: [NONE], off: [0, 1, 2] } });
    });

    it("a hole tapped after it over the old strokes: the holes those made are old ones too", () => {
      const now = strokes(...CLEAR, { is: "tap", hole: 3, value: "A" });
      expect(now.shown).toEqual({ card: ["A", "B", "A", "A"], result: null, tapped: true, off: [0, 1, 2] });
    });

    it("a stroke typed and a hole tapped after it: the two old cards made the other holes, so those are old ones too", () => {
      const now = strokes(...CLEAR, { is: "strokes", slot: "A", card: [4, 6, 3, n], at: [2] }, { is: "tap", hole: 3, value: "B" });
      expect(kept(now).holes).toEqual({ cells: ["A", "B", "A", "B"], read: TAPS, maybe: [NONE], off: [0, 1, 2] });
    });

    it("a result under a stroke never saved, and the stroke taken off after it: the result is not put back, on the screen or on the device", () => {
      const result = { holes: TWO_AND_ONE.card, result: TWO_AND_ONE.result, A: NONE, B: NONE };
      const five = [5, n, n, n];
      const now = run(result, { is: "strokes", slot: "A", card: five, at: [0] }, { is: "side-lost", slot: "A", sent: five }, ...CLEAR, { is: "strokes", slot: "A", card: NONE, at: [0] });
      expect(now.shown).toEqual({ ...BLANK, tapped: false });
      expect(waitingNow(now).again, "and nothing of it goes to the club").toBeNull();
      expect(sideToSend(now, "A").waits, "CONTROL: what is waiting is the stroke taken off").toBe(true);
      expect(kept(now).result).toBeUndefined();
    });

    // By hand: of Ann, Ben, Ann and the 4th to Ann, only the 4th was tapped after the Clear.
    it("a hole tapped after it, then a stroke typed over the holes and taken off: that hole is back, and none from before the Clear", () => {
      const taps = { holes: TAPS, result: null, A: NONE, B: NONE };
      const five = [5, n, n, n];
      const over = run(taps, ...CLEAR, { is: "tap", hole: 3, value: "A" }, { is: "strokes", slot: "A", card: five, at: [0] });
      expect(over.shown, "CONTROL: the stroke is over them").toEqual({ ...BLANK, tapped: false });
      const now = nextMatch(over, { is: "strokes", slot: "A", card: NONE, at: [0] }, worked).next;
      expect(now.shown).toEqual({ card: [n, n, n, "A"], result: null, tapped: true });
      expect(waitingNow(now).again).toEqual({ card: [n, n, n, "A"], result: null });
    });

    it("a result the club had is not kept; one it never had is, to be said; one applied after it is, to be put back", () => {
      const cells = ["A", 2, 1, n, n];
      const result: MatchEvent = { is: "result", match: TWO_AND_ONE };
      const none = { holes: NONE, result: null, A: NONE, B: NONE };
      expect(kept(run({ ...none, holes: TWO_AND_ONE.card, result: TWO_AND_ONE.result }, ...CLEAR))).toEqual({});
      const before = kept(run(none, result, { is: "answered", seq: 1, answer: "lost" }, ...CLEAR)).result;
      expect([before.cells, before.off?.length]).toEqual([cells, 9]);
      const since = kept(run(none, ...CLEAR, result)).result;
      expect([since.cells, since.off]).toEqual([cells, undefined]);
    });

    it("refused over a 9 entered since: the old 6 and 4 come off the screen with it, and what was typed after stays", () => {
      const refused = { sent: [4, 6, 4, 5], read: NONE, theirs: [9, n, n, n] };
      const now = strokes(...CLEAR, { is: "strokes", slot: "A", card: [4, 6, 4, 5], at: [3] }, { is: "side-refused", slot: "A", ...refused });
      expect(sideToSend(now, "A")).toEqual({ card: [9, n, n, 5], read: [9, n, n, n], waits: true });
    });
  });

  it("two results pressed one after the other, and both refused: the match under them is back, not the first of them", () => {
    const third: MatchCard = { card: ["B", "B", "B", n], result: { winner: "B", margin: "3&1", nines: NO_NINES } };
    const { next } = after(
      ONE_UP,
      { is: "result", match: TWO_AND_ONE },
      { is: "result", match: third },
      { is: "answered", seq: 1, answer: "refused" },
      { is: "answered", seq: 2, answer: "refused" },
    );
    expect(next.shown).toEqual({ ...ONE_UP, tapped: false });
    expect(waitingNow(next).waiting).toBe(false);
  });

  it("a stroke over a result: one neither there when the result was covered nor at the club", () => {
    const blank = [n, n];
    expect(strokeOver({ now: [5, n], covered: blank, held: blank })).toBe(true);
    expect(strokeOver({ now: blank, covered: blank, held: blank }), "taken off again").toBe(false);
    expect(strokeOver({ now: blank, covered: blank, held: [5, n] }), "taken off, and the club still has it").toBe(false);
    expect(strokeOver({ now: [5, n], covered: blank, held: [5, n] }), "the club's own stroke").toBe(false);
  });
});
