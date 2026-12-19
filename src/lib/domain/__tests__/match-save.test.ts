import { describe, expect, it } from "vitest";
import { afterMatchSave, afterTap, clubAfter, strokeOver, whatIsWaiting, type MatchCard, type MatchPress, type OnScreen, type SaveAnswer, type SentMatch } from "../match-save";
import { MAX_STARTING_CARDS } from "../pending-card";
import { NO_NINES } from "../result-only";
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

  it("a stroke over a result: one neither there when the result was covered nor at the club", () => {
    const blank = [n, n];
    expect(strokeOver({ now: [5, n], covered: blank, held: blank })).toBe(true);
    expect(strokeOver({ now: blank, covered: blank, held: blank }), "taken off again").toBe(false);
    expect(strokeOver({ now: blank, covered: blank, held: [5, n] }), "taken off, and the club still has it").toBe(false);
    expect(strokeOver({ now: [5, n], covered: blank, held: [5, n] }), "the club's own stroke").toBe(false);
  });
});
