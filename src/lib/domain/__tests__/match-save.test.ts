import { describe, expect, it } from "vitest";
import {
  BLANK, NO_STROKES, ONE_UP, TWO_AND_ONE, atRest, broken, clubHolds, count, everyWay, heldBack, oneAtATime, opened, read, walk, works, type World,
} from "@/lib/__tests__/one-desk-and-the-club";
import { clubRow } from "@/lib/__tests__/stand-in-match-club";
import { writeWhatChanged } from "../card-write";
import { memoryKept } from "../club-card";
import { heldAs, rulingOnTappedHoles, type HeldMatch, type RowHeld } from "../entry-under";
import { keptCopy } from "../kept-typing";
import { matchesStartedFrom } from "../match-started-from";
import {
  SLOTS, goesOnceMore, keptOfMatch, matchAtStart, nextMatch, sideToKeep, sideToSend, standsOverScore, theRestGoes, waitingNow,
  type MatchCard, type MatchEvent, type MatchNow, type MatchStep,
} from "../match-save";
import { marginToHoles } from "../match";
import { MAX_STARTING_CARDS } from "../pending-card";
import { NO_NINES, resultOnlyColumn } from "../result-only";
import type { HoleResult } from "../types";

/**
 * WHAT SCORE ENTRY SHOWS, SENDS AND SAYS (19 Dec 2026). The browser puts no match back and sends none by itself: the club keeps
 * a match somebody entered under the scores that go over it, and every answer says which match it holds. What is left here is
 * what the screen has while an answer is out, or never came.
 *
 * Every press is walked against every answer with a stand-in of the club and another phone beside it
 * (`lib/__tests__/one-desk-and-the-club.ts`, which states the promises). The single rows after it are the cases each rule was
 * written for, so a failure names one.
 */
type Strokes = (number | null)[];
type Held = [MatchCard, Strokes, Strokes];
const n = null;
const NONE: Strokes = NO_STROKES;
/** By hand: 5 against 6 is Ann's hole. */
const ONE_HOLE: MatchCard = { card: ["A", n, n, n], result: null };
const STROKES: Held = [ONE_HOLE, [5, n, n, n], [6, n, n, n]];
const NOTHING: Held = [BLANK, NONE, NONE];
const RESULT: Held = [TWO_AND_ONE, NONE, NONE];
const five: Strokes = [5, n, n, n];
const four: Strokes = [4, n, n, n];

describe("every press, every answer, and another phone at the club", () => {
  /**
   * What can be on the screen when Clear is pressed: strokes or a result, at the club, waiting, taken off, lost, or one over the
   * other. With its answer lost Clear may have emptied the match and both cards, or not, and each is walked.
   */
  const BEFORE_CLEAR: { what: string; held: Held; before: string[]; byThePhone?: true }[] = [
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
    { what: "a stroke over 2&1, at the club", held: RESULT, before: ["Ann 5 on the 1st", "ok"] },
    { what: "a hole over 2&1, at the club", held: RESULT, before: ["Ben's 3rd tapped", "ok"] },
    { what: "Ben's stroke waiting over 2&1", held: RESULT, before: ["Ben 6 on the 1st", "refused"] },
    { what: "a hole waiting over 2&1", held: RESULT, before: ["Ben's 3rd tapped", "refused"] },
    { what: "a hole tapped and waiting", held: NOTHING, before: ["Ben's 3rd tapped", "refused"] },
    { what: "a stroke waiting over a hole tapped", held: NOTHING, before: ["Ben's 3rd tapped", "ok", "Ann 5 on the 1st", "refused"] },
    // The club refuses this Clear: it names nothing of the phone's.
    { what: "strokes, and the phone's card not heard of", held: STROKES, before: ["the phone saves Ann 7 7 7 7"], byThePhone: true },
    { what: "strokes, and the phone's result not heard of", held: STROKES, before: ["the phone enters 1 UP"], byThePhone: true },
    { what: "strokes at the other course", held: STROKES, before: ["the other course", "ok"] },
  ];

  it("by hand: 5 against 6 is Ann's 1st, and Ben's at the second course", () => {
    expect([works(0)(STROKES[1], STROKES[2]), works(1)(STROKES[1], STROKES[2])]).toEqual([["A", n, n, n], ["B", n, n, n]]);
  });

  it("each answered before the next: the promises", () => {
    broken.length = 0;
    const starts = [
      opened("a blank match", ...NOTHING),
      opened("the club has 2&1", ...RESULT),
      opened("the club has strokes", ...STROKES),
      opened("2&1 and Ann's 5 waiting", ...NOTHING, "Ann 5 on the 1st", "refused", "2&1 applied", "nosignal"),
      opened("2&1 waiting over strokes, Ann's taken off", ...STROKES, "Ann 5 on the 1st", "refused", "2&1 applied", "nosignal"),
      opened("2&1 the club may have, with Ben's 6 waiting", ...RESULT, "Ben 6 on the 1st", "nosignal", "2&1 applied", "lost"),
      opened("Ann's 5 over 2&1, at the club", ...RESULT, "Ann 5 on the 1st", "ok"),
    ];
    everyWay(starts, 3, oneAtATime);
    expect(broken).toEqual([]);
  }, 300_000);

  it.each(BEFORE_CLEAR)("Clear with its answer lost, over $what: the promises, whether it landed or not", ({ what, held, before, byThePhone }) => {
    broken.length = 0;
    const landed = opened(what, ...held, ...before, "clear", "lost");
    const never = opened(what, ...held, ...before, "clear", "nosignal");
    expect(read(clubHolds(landed.club)) === "----" && SLOTS.every((slot) => landed.club.sides[slot].every((v) => v === n)), "CONTROL: it landed").toBe(!byThePhone);
    expect(read(never.desk.shown), "CONTROL: the screen is the same either way").toBe(read(landed.desk.shown));
    for (const w of [landed, never]) atRest(w);
    everyWay([landed, never], 2, oneAtATime);
    expect(broken).toEqual([]);
  }, 60_000);

  it("answers held back while more is pressed, and the other phone in between: the promises", () => {
    broken.length = 0;
    everyWay([opened("the club has 2&1", ...RESULT), opened("the club has strokes", ...STROKES)], 5, heldBack);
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

/** One thing after another, at a desk with a club and perhaps another phone: the story, and where it ends. */
const story = (held: Held, ...steps: string[]): World => opened("", ...held, ...steps);
const waits = ({ desk }: World) => ({ match: waitingNow(desk).again && read(waitingNow(desk).again!), A: sideToSend(desk, "A").waits, B: sideToSend(desk, "B").waits });
const ends = (w: World) => ({ shown: read(w.desk.shown), club: read(clubHolds(w.club)) });
const AT_REST = { match: null, A: false, B: false };

describe("a match somebody entered comes back, and the browser sends nothing for it", () => {
  const two = read(TWO_AND_ONE);

  it("a score over a result, and off again: the club has put it back, and the screen draws what the answer says", () => {
    const over = story(RESULT, "Ann 5 on the 1st", "ok");
    expect(ends(over)).toEqual({ shown: "----", club: "----" });
    expect(over.desk.held.kept && read(over.desk.held.kept), "CONTROL: the answer said what is kept").toBe(two);
    const off = walk(over, "Ann 5 on the 1st");
    expect(read(off.desk.shown), "at once: the last score over it is off").toBe(two);
    expect(off.out.map((o) => o.is), "only the card goes").toEqual(["side"]);
    const done = walk(off, "ok");
    expect([ends(done), waits(done), done.out]).toEqual([{ shown: two, club: two }, AT_REST, []]);
  });

  // Row 15 of the account: the second tap named only the hole before it, so the club took a blank card for a new one.
  it("a hole tapped over a result and off again, both answered: the second tap names the result, and the club puts it back", () => {
    const row: RowHeld = { holes: JSON.stringify(TWO_AND_ONE.card), resultOnly: resultOnlyColumn(TWO_AND_ONE.card, NO_NINES), forfeitedBy: "", absentSide: "", scoreStatus: "pending", under: "", enteredBy: "zz", enteredById: "" };
    const start = matchAtStart({ holes: TWO_AND_ONE.card, result: TWO_AND_ONE.result, A: NONE, B: NONE });
    const none = () => BLANK.card;
    const on = nextMatch(start, { is: "tap", hole: 0, value: "B" }, none);
    const first = rulingOnTappedHoles(row, JSON.stringify(on.send!.match.card), on.send!.from, 4);
    expect(first.then, "CONTROL: the hole is written over it").toBe("write");
    const over: RowHeld = { ...row, holes: JSON.stringify(on.send!.match.card), resultOnly: "", under: first.then === "write" ? first.under : "" };
    const answered = nextMatch(on.next, { is: "answered", seq: on.send!.match.seq, answer: "saved", match: heldAs(over) }, none).next;
    const { send } = nextMatch(answered, { is: "tap", hole: 0, value: "B" }, none);
    expect(send!.match.card).toEqual(BLANK.card);
    expect(send!.from).toContainEqual(TWO_AND_ONE.card);
    expect(rulingOnTappedHoles(over, JSON.stringify(send!.match.card), send!.from, 4)).toMatchObject({ then: "back" });
    expect(rulingOnTappedHoles(over, JSON.stringify(send!.match.card), [on.send!.match.card], 4).then, "CONTROL: naming only the hole, it does not").not.toBe("back");

    const done = story(RESULT, "Ben's 3rd tapped", "ok", "Ben's 3rd tapped", "ok");
    expect([ends(done), waits(done)]).toEqual([{ shown: two, club: two }, AT_REST]);
  });

  it("the page opened again on a score over a result, or a hole over one: the entry under it is named by the next save", () => {
    for (const steps of [["Ann 5 on the 1st", "ok"], ["Ben's 3rd tapped", "ok"]]) {
      const { club } = story(RESULT, ...steps);
      const kept = heldAs(clubRow(club)).kept;
      expect(kept?.by, "CONTROL").toBe(steps[0].startsWith("Ann") ? "cards" : "holes");
      const { holes, result } = { holes: club.holes, result: null };
      const again = matchAtStart({ holes, result, ...club.sides, kept });
      expect(matchesStartedFrom(again)).toContainEqual(TWO_AND_ONE.card);
      expect(waitingNow(again).again, "and nothing waits").toBeNull();
      expect(matchesStartedFrom(matchAtStart({ holes, result, ...club.sides })), "CONTROL: not served, it cannot be").not.toContainEqual(TWO_AND_ONE.card);
    }
  });

  it("an answer to a score sends nothing, whatever match it brings", () => {
    for (const how of ["ok", "refused", "nosignal", "lost"]) {
      const w = story(RESULT, "Ann 5 on the 1st", "2&1 applied", how);
      expect(w.out.map((o) => o.is), how).toEqual(["match"]);
    }
  });

  it("a result entered over a score: the next save of that card says the result stands over it, and one only taken off says nothing", () => {
    const over = story(NOTHING, "Ann 5 on the 1st", "refused", "2&1 applied", "ok");
    expect([read(over.desk.shown), standsOverScore(over.desk, "A")]).toEqual([two, true]);
    expect(standsOverScore(over.desk, "B"), "Ben's card has nothing new").toBe(false);
    const done = walk(walk(over, "save them now"), "ok");
    expect([ends(done), done.club.sides.A, waits(done)]).toEqual([{ shown: two, club: two }, five, AT_REST]);

    const off = story(STROKES, "2&1 applied", "ok", "Ann 5 on the 1st");
    expect([read(off.desk.shown), standsOverScore(off.desk, "A")]).toEqual([two, false]);
    expect(standsOverScore(story(STROKES, "Ann 4 on the 1st").desk, "A"), "no match by hand, nothing to stand").toBe(false);
  });
});

describe("the cases each rule was written for", () => {
  /** One thing after another to a match, with no match made by the cards. */
  const after = (held: MatchCard, ...events: MatchEvent[]): MatchStep => {
    const start = matchAtStart({ holes: held.card, result: held.result, A: NONE, B: NONE });
    return events.reduce<MatchStep>((step, event) => nextMatch(step.next, event, () => BLANK.card), { next: start, send: null, gone: [], theirs: false, refused: false });
  };
  const two = read(TWO_AND_ONE);

  it("the nines are part of the result: the same margin with another nine is not the one the club holds", () => {
    const withFront: MatchCard = { ...TWO_AND_ONE, result: { ...TWO_AND_ONE.result!, nines: { front: "A", back: n } } };
    const { next } = after(TWO_AND_ONE, { is: "result", match: withFront }, { is: "answered", seq: 1, answer: "lost" });
    expect(waitingNow(next).again).toMatchObject(withFront);
    const same = after(TWO_AND_ONE, { is: "result", match: TWO_AND_ONE }, { is: "answered", seq: 1, answer: "lost" });
    expect(waitingNow(same.next).again, "CONTROL: the very one it holds").toBeNull();
  });

  it("a save names no more cards than the club will read", () => {
    const lost = Array.from({ length: 40 }, (_, i): MatchEvent[] => [{ is: "tap", hole: i % 4, value: "A" }, { is: "answered", seq: i + 1, answer: "lost" }]).flat();
    const { next } = after(TWO_AND_ONE, ...lost);
    const { send } = nextMatch(next, { is: "tap", hole: 0, value: "B" }, () => BLANK.card);
    expect(send!.from.length).toBeLessThanOrEqual(MAX_STARTING_CARDS);
    expect(next.unanswered.at(-1)?.seq, "the latest are the ones kept").toBe(40);
  });

  describe("what was sent and never heard of", () => {
    const six: Strokes = [6, n, n, n];
    const noMatch = () => BLANK.card;
    const run = (now: MatchNow, ...events: MatchEvent[]) => events.reduce((m, event) => nextMatch(m, event, noMatch).next, now);
    /** The club has a 4 on Ann's 1st. */
    const drawn = matchAtStart({ holes: BLANK.card, result: null, A: four, B: NONE });
    const onDevice = (now: MatchNow, slot: "A" | "B" = "A") => memoryKept<number>(sideToKeep(now, slot).unheard);

    /** The club holds the 5 of the first try. The 4 the desk put back waits however often it is tried, and names the 5 it may go over. */
    it("a stroke that landed unheard, put back, and tried with no signal more often than a save names cards: it still waits", () => {
      const lost: MatchEvent = { is: "side-lost", slot: "A", sent: four };
      const now = run(
        drawn,
        { is: "strokes", slot: "A", card: five },
        { is: "side-lost", slot: "A", sent: five },
        { is: "strokes", slot: "A", card: four },
        ...new Array<MatchEvent>(MAX_STARTING_CARDS + 5).fill(lost),
      );
      expect(sideToSend(now, "A")).toEqual({ card: four, read: five, waits: true });
      const taken = run(now, { is: "side-taken", slot: "A", sent: four });
      expect(sideToSend(taken, "A"), "answered, so nothing is in doubt").toEqual({ card: four, read: four, waits: false });
    });

    /**
     * The page is left with a 5 unheard, a 6 still on its way and the 4 put back, and opened again (QA's ruling of 20 Dec 2026, item 4).
     * By hand: the club has the 5, so the save naming the 6 is refused. The 5 is this desk's own, nobody is asked, and the 4 goes over it.
     */
    it("one side's copy on the device has every stroke sent and not heard of, and brings them back when the page is opened again", () => {
      const left = run(drawn, { is: "strokes", slot: "A", card: five }, { is: "side-lost", slot: "A", sent: five }, { is: "strokes", slot: "A", card: four });
      const out = run(left, { is: "strokes", slot: "A", card: six }, { is: "side-sent", slot: "A", sent: six, read: five }, { is: "strokes", slot: "A", card: four });
      const copy = sideToKeep(out, "A");
      expect({ now: copy.now, read: copy.read, unheard: onDevice(out) }).toEqual({ now: four, read: four, unheard: [[0, [5, 6]]] });
      expect(onDevice(left), "with none on its way").toEqual([[0, [5]]]);

      const opened = run(drawn, { is: "kept-side", slot: "A", now: copy.now, read: copy.read, unheard: copy.unheard });
      const first = sideToSend(opened, "A");
      expect(first).toEqual({ card: four, read: six, waits: true });
      const refused = { sent: first.card, read: first.read, theirs: five };
      const next = run(opened, { is: "side-refused", slot: "A", ...refused });
      expect(goesOnceMore(opened, next, "A", refused), "nobody is asked").toBe(true);
      expect(sideToSend(next, "A")).toEqual({ card: four, read: five, waits: true });
    });

    /** By hand: the club has a 4. A 6 goes, and one of the four answers comes. Only an answer that never came leaves the 6 in doubt. */
    it.each<[string, MatchEvent, [number, number[]][]]>([
      ["taken", { is: "side-taken", slot: "A", sent: [6, n, n, n] }, []],
      ["refused, with the club's card", { is: "side-refused", slot: "A", sent: [6, n, n, n], read: [4, n, n, n], theirs: [7, n, n, n] }, []],
      ["refused in words", { is: "side-turned-away", slot: "A" }, []],
      ["lost", { is: "side-lost", slot: "A", sent: [6, n, n, n] }, [[0, [6]]]],
    ])("one side's card on its way is on the device's copy until it is answered: %s", (_how, answer, left) => {
      const typed = run(drawn, { is: "strokes", slot: "A", card: six });
      expect(onDevice(typed), "CONTROL: not gone yet").toEqual([]);
      const out = run(typed, { is: "side-sent", slot: "A", sent: six, read: four });
      expect(onDevice(out), "on its way").toEqual([[0, [6]]]);
      expect(onDevice(out, "B"), "the other side sent nothing").toEqual([]);
      expect(onDevice(run(out, answer))).toEqual(left);
    });

    // The club kept its card out of it: another match stands there. The 6 was refused, and the 5 that never came back may still land.
    it("a card refused for the match and not for its scores: only the one that was refused is out of doubt", () => {
      const before = run(drawn, { is: "strokes", slot: "A", card: five }, { is: "side-lost", slot: "A", sent: five }, { is: "strokes", slot: "A", card: six }, { is: "side-sent", slot: "A", sent: six, read: four });
      expect(onDevice(before), "CONTROL").toEqual([[0, [5, 6]]]);
      expect(onDevice(run(before, { is: "side-refused", slot: "A", sent: six, read: four }))).toEqual([[0, [5]]]);
    });

    it("a copy that says nothing had been sent, its stroke then put back: nothing waits", () => {
      const opened = run(drawn, { is: "kept-side", slot: "A", now: five, read: four, unheard: new Map() });
      expect(sideToSend(opened, "A").waits, "CONTROL: the 5 waits").toBe(true);
      expect(sideToSend(run(opened, { is: "strokes", slot: "A", card: four }), "A").waits).toBe(false);
    });

    it("a hole tapped, unheard, and tapped off, tried as often: the match still waits", () => {
      const lost = (now: MatchNow, event: MatchEvent): MatchNow => {
        const { next, send } = nextMatch(now, event, noMatch);
        expect(send, "CONTROL: each press sends it").not.toBeNull();
        return run(next, { is: "answered", seq: send!.match.seq, answer: "lost" });
      };
      const tap: MatchEvent = { is: "tap", hole: 0, value: "A" };
      let now = lost(lost(matchAtStart({ holes: BLANK.card, result: null, A: NONE, B: NONE }), tap), tap);
      for (let i = 0; i < 40; i += 1) now = lost(now, { is: "again" });
      expect(now.unanswered.some((u) => u.card[0] === "A"), "CONTROL: the card that landed is no longer one a save names").toBe(false);
      expect(waitingNow(now).again).toMatchObject(BLANK);
    });
  });

  it("a stroke refused for another phone's score on the next hole: an older one of this desk's, still unheard, stays in doubt", () => {
    const { next } = after(
      BLANK,
      { is: "strokes", slot: "A", card: five },
      { is: "side-lost", slot: "A", sent: five },
      { is: "strokes", slot: "A", card: NONE },
      { is: "strokes", slot: "A", card: [n, 6, n, n] },
      { is: "side-refused", slot: "A", sent: [n, 6, n, n], read: five, theirs: [n, 7, n, n] },
    );
    // The 5 may land after the 7 did. Taken off here, it is to come off there.
    expect(sideToSend(next, "A")).toEqual({ card: [n, 7, n, n], read: [5, 7, n, n], waits: true });
  });

  it("a stroke typed over a waiting result, and refused for another phone's card: the result it was over is said, not only the stroke", () => {
    const { next, gone } = after(
      BLANK,
      { is: "result", match: TWO_AND_ONE },
      { is: "answered", seq: 1, answer: "lost" },
      { is: "strokes", slot: "A", card: five },
      { is: "side-refused", slot: "A", sent: five, read: NONE, theirs: [7, n, n, n] },
    );
    expect(next.sides.A.now).toEqual([7, n, n, n]);
    expect(next.shown.result, "CONTROL: it is off the screen").toBeNull();
    expect(gone).toEqual([{ match: TWO_AND_ONE, why: "elsewhere" }]);
  });

  /**
   * ANOTHER DESK CLEARED THE MATCH (Golf Product Lead, 24 Dec 2026): the answer has no match in it, whatever was pressed here and whether
   * it was taken. The result that was on this screen is said, once, and in its own words (`cleared`), not as one changed elsewhere.
   */
  describe("the answer says that the result this screen showed is off the match", () => {
    const nothing = heldAs(clubRow({ holes: BLANK.card, mark: "", sides: { A: NONE, B: NONE } }));
    const tap: MatchEvent = { is: "tap", hole: 0, value: "B" };
    const answered = (seq: number, answer: "saved" | "refused"): MatchEvent => ({ is: "answered", seq, answer, match: nothing });
    const off = { match: TWO_AND_ONE, why: "cleared" };

    it("a hole tapped over it, and refused: both are said, and nothing waits", () => {
      const { next, gone } = after(TWO_AND_ONE, tap, answered(1, "refused"));
      expect(gone).toEqual([off, { match: { card: ["B", n, n, n], result: null }, why: "elsewhere" }]);
      expect([read(next.shown), waitingNow(next).again]).toEqual(["----", null]);
    });

    it("a hole on and off before any answer: said with the first, and not again with the second", () => {
      const first: MatchEvent[] = [tap, tap, answered(1, "refused")];
      expect(after(TWO_AND_ONE, ...first).gone).toEqual([off]);
      const { next, gone } = after(TWO_AND_ONE, ...first, answered(2, "saved"));
      expect([gone, read(next.shown), waitingNow(next).again]).toEqual([[], "----", null]);
    });

    it("a hole lost, and taken off with an answer: said, though nothing was refused; and a hole tapped since still waits", () => {
      const lost: MatchEvent = { is: "answered", seq: 1, answer: "lost" };
      expect(after(TWO_AND_ONE, tap, lost, tap, answered(2, "saved")).gone).toEqual([off]);
      const since = after(TWO_AND_ONE, tap, lost, tap, { is: "tap", hole: 1, value: "A" }, { is: "answered", seq: 3, answer: "lost" }, answered(2, "saved"));
      expect(since.gone).toEqual([off]);
      expect(waitingNow(since.next).again, "a hole tapped after it is waiting, and was dropped with the old result").toMatchObject({ card: [n, "A", n, n], result: null });
    });

    it("a hole the club took over it, and taken off after somebody's Clear: said, though the last answer had the result kept under the hole", () => {
      const over = after(TWO_AND_ONE, tap, { is: "answered", seq: 1, answer: "saved" });
      expect(over.gone, "CONTROL: nobody has cleared it").toEqual([]);
      expect(over.next.held.laid, "CONTROL: it is under the hole").toMatchObject(TWO_AND_ONE);
      expect(after(TWO_AND_ONE, tap, { is: "answered", seq: 1, answer: "saved" }, tap, answered(2, "saved")).gone).toEqual([off]);
    });

    it("a score that was taken: the result is said once, and as taken off", () => {
      const { gone } = after(TWO_AND_ONE, { is: "strokes", slot: "A", card: five }, { is: "side-taken", slot: "A", sent: five, match: nothing });
      expect(gone).toEqual([off]);
    });

    it("CONTROL: a score over it that the club keeps it under, and a match this desk's own Clear may have taken off, are not somebody else's Clear", () => {
      expect(story(RESULT, "Ann 5 on the 1st", "ok").said).toEqual([]);
      const ownClear = after(TWO_AND_ONE, { is: "cleared", answer: "lost" }, tap, tap, { is: "answered", seq: 3, answer: "lost" }, answered(4, "saved"));
      expect(ownClear.next.held.card, "CONTROL: the answer has come").toEqual(BLANK.card);
      expect(ownClear.gone.filter(({ why }) => why === "cleared")).toEqual([]);
    });
  });

  it("both strokes taken off, and a Clear with its answer lost: the two cards wait, and no blank match is sent as if somebody had entered it", () => {
    const { next } = after(
      BLANK,
      { is: "strokes", slot: "A", card: five },
      { is: "side-taken", slot: "A", sent: five },
      { is: "strokes", slot: "A", card: NONE },
      { is: "shut" },
      { is: "cleared", answer: "lost" },
    );
    expect(next.shown).toEqual({ ...BLANK, tapped: false });
    expect(sideToSend(next, "A")).toEqual({ card: NONE, read: five, waits: true });
    expect(waitingNow(next).again).toBeNull();
  });

  describe("refused over this screen's own earlier save", () => {
    const run: MatchEvent[] = [
      { is: "strokes", slot: "A", card: five },
      { is: "side-lost", slot: "A", sent: five },
      { is: "result", match: TWO_AND_ONE },
      { is: "answered", seq: 1, answer: "lost" },
      { is: "strokes", slot: "A", card: four },
    ];
    const refused = { sent: four, read: NONE, theirs: five };
    const was = after(BLANK, ...run).next;

    it("the score goes once more at the same press, and the waiting result under it is there when it is taken off", () => {
      const { next, gone } = after(BLANK, ...run, { is: "side-refused", slot: "A", ...refused });
      expect(goesOnceMore(was, next, "A", refused)).toBe(true);
      expect(gone).toEqual([]);
      expect(sideToSend(next, "A"), "it names what the club has").toEqual({ card: four, read: five, waits: true });
      const back = nextMatch(next, { is: "strokes", slot: "A", card: five }, () => BLANK.card).next;
      expect(back.shown, "as it was when the result went over it").toEqual({ ...TWO_AND_ONE, tapped: false });
      expect(waitingNow(back).again).toMatchObject(TWO_AND_ONE);
    });

    it("but not where the answer brought a match that stands over the score: a person looks at that first", () => {
      const start = after(BLANK, ...run.slice(0, 2), { is: "strokes", slot: "A", card: four }).next;
      const stands = (holes: HoleResult[], mark: string): HeldMatch => heldAs({ ...clubRow({ holes, mark, sides: { A: five, B: NONE } }) });
      const { next } = nextMatch(start, { is: "side-refused", slot: "A", ...refused, match: stands(ONE_UP.card, resultOnlyColumn(ONE_UP.card, NO_NINES)) }, () => BLANK.card);
      expect([read(next.shown), standsOverScore(next, "A")], "CONTROL: it is on the screen, over the 4").toEqual([read(ONE_UP), true]);
      expect(goesOnceMore(start, next, "A", refused)).toBe(false);
      const same = nextMatch(start, { is: "side-refused", slot: "A", ...refused, match: stands(BLANK.card, "") }, () => BLANK.card).next;
      expect(goesOnceMore(start, same, "A", refused), "CONTROL: with none, it goes").toBe(true);
    });

    it("over a stroke another phone entered as well as our own: theirs is put to the person, and the other typed one stays", () => {
      const both = { sent: [4, 6, n, n], read: NONE, theirs: [5, 7, n, n] };
      const before = after(BLANK, ...run.slice(0, 2), { is: "strokes", slot: "A", card: both.sent }).next;
      const { next } = nextMatch(before, { is: "side-refused", slot: "A", ...both }, () => BLANK.card);
      expect(goesOnceMore(before, next, "A", both), "a person has to see the 7 first").toBe(false);
      expect(sideToSend(next, "A")).toEqual({ card: [4, 7, n, n], read: [5, 7, n, n], waits: true });
    });

    /** One save carries every score typed while another was out, so one hole in dispute refuses all of it (26 Dec 2026). */
    describe("refused, with the 1st named as scored by somebody else since", () => {
      const theirs: Strokes = [7, n, n, n];
      const refusedAs = (typed: Strokes, match?: HeldMatch) => {
        const start = after(BLANK, { is: "strokes", slot: "A", card: typed }, { is: "side-sent", slot: "A", sent: typed, read: NONE }).next;
        const { next } = nextMatch(start, { is: "side-refused", slot: "A", sent: typed, read: NONE, theirs, disputed: [0], match }, () => BLANK.card);
        return { start, next };
      };

      it("theirs is on the 1st, and the 6 beside it goes", () => {
        const { start, next } = refusedAs([4, 6, n, n]);
        expect(sideToSend(next, "A"), "CONTROL: what goes, and what it names as read").toEqual({ card: [7, 6, n, n], read: theirs, waits: true });
        expect(theRestGoes(start, next, "A", theirs)).toBe(true);
      });

      it("nothing goes where the 1st was all there was", () => {
        const { start, next } = refusedAs([4, n, n, n]);
        expect(sideToSend(next, "A").card, "CONTROL: theirs is shown").toEqual(theirs);
        expect(theRestGoes(start, next, "A", theirs)).toBe(false);
      });

      it("nothing goes by itself where the answer brought a result that stands over the 6: a person looks at that first", () => {
        const result = heldAs({ ...clubRow({ holes: ONE_UP.card, mark: resultOnlyColumn(ONE_UP.card, NO_NINES), sides: { A: theirs, B: NONE } }) });
        const { start, next } = refusedAs([4, 6, n, n], result);
        expect([read(next.shown), sideToSend(next, "A").waits], "CONTROL: it is on the screen, and the 6 still waits").toEqual([read(ONE_UP), true]);
        expect(theRestGoes(start, next, "A", theirs)).toBe(false);
      });
    });

    /**
     * DECIDED (19 Dec 2026): a phone that entered the number this desk had typed there cannot be told from the desk's own lost save, so
     * the correction goes over it. The 5 here never reached the club; the one the club has is the phone's.
     */
    const SAME_NUMBER: { what: string; stored: Strokes; typed: Strokes; since: Strokes | null; ends: Strokes }[] = [
      { what: "the same 5", stored: five, typed: four, since: null, ends: four },
      { what: "the same 5, and the 6 being typed on the 2nd", stored: [5, 6, n, n], typed: [4, 6, n, n], since: null, ends: [4, 6, n, n] },
      { what: "the same 5, with a 3 typed while the 4 was out", stored: five, typed: four, since: [3, n, n, n], ends: [3, n, n, n] },
      // Entered and taken off again as the club was writing: refused, and the card that comes back is the one this desk had read.
      { what: "the same 5 and took it off", stored: NONE, typed: four, since: null, ends: four },
    ];
    it.each(SAME_NUMBER)("a 5 that never arrived, another phone entered $what, and the desk changed it: the club ends with what the desk has", ({ stored, typed, since, ends: end }) => {
      const onTheWay = after(BLANK, ...run.slice(0, 2), { is: "strokes", slot: "A", card: typed }).next;
      const first = sideToSend(onTheWay, "A");
      expect(first, "CONTROL: what goes first").toEqual({ card: typed, read: NONE, waits: true });
      if (stored[0] !== n) expect(writeWhatChanged<number | null>({ read: first.read, sent: first.card, stored }).ok, "CONTROL: the club refuses it").toBe(false);
      const none = () => BLANK.card;
      const now = since ? nextMatch(onTheWay, { is: "strokes", slot: "A", card: since }, none).next : onTheWay;
      const no = { sent: first.card, read: first.read, theirs: stored };
      const { next } = nextMatch(now, { is: "side-refused", slot: "A", ...no }, none);
      expect(goesOnceMore(now, next, "A", no), "nobody is asked").toBe(true);
      const second = sideToSend(next, "A");
      expect(second.card, "nothing typed has left the screen").toEqual(end);
      expect(writeWhatChanged<number | null>({ read: second.read, sent: second.card, stored })).toMatchObject({ ok: true, card: end });
    });
  });

  /** Seven rules no single case held (25 Dec 2026). Each is worked by hand on the first holes of the card. */
  describe("a match under scores, and one still on its way", () => {
    const lost = (seq: number): MatchEvent => ({ is: "answered", seq, answer: "lost" });
    const six: Strokes = [6, n, n, n];
    /** 2&1 at the club under Ann's 5 and Ben's 6, which give Ann the 1st, and the match there as said. */
    const over = (holes: HoleResult[]) =>
      matchAtStart({
        holes, result: null, A: five, B: six,
        kept: { holes: JSON.stringify(TWO_AND_ONE.card), resultOnly: resultOnlyColumn(TWO_AND_ONE.card, NO_NINES), forfeitedBy: "", absentSide: "", by: "cards", cards: { A: NONE, B: NONE } },
      });
    const bothOff = (now: MatchNow) =>
      (["A", "B"] as const).reduce((m, slot) => nextMatch(m, { is: "strokes", slot, card: NONE }, works(0)).next, now);

    it("a hole tapped over scores that have a result under them names that result too", () => {
      const { send } = nextMatch(over(ONE_HOLE.card), { is: "tap", hole: 2, value: "B" }, works(0));
      expect(send!.from).toEqual([ONE_HOLE.card, TWO_AND_ONE.card]);
    });

    it("both scores taken off: the result under them is drawn, unless the match there is one these two cards never made", () => {
      expect(bothOff(over(ONE_HOLE.card)).shown, "CONTROL").toEqual({ ...TWO_AND_ONE, tapped: false });
      expect(bothOff(over(["A", n, "B", n])).shown, "a result drawn over a match somebody else has begun").toEqual({ ...BLANK, tapped: false });
    });

    it("a score taken off and typed again before it went: the holes tapped at the club are drawn, and as tapped", () => {
      const holes: HoleResult[] = ["A", n, "B", n];
      const now = [NONE, five].reduce((m, card) => nextMatch(m, { is: "strokes", slot: "A", card }, works(0)).next, matchAtStart({ holes, result: null, A: five, B: NONE }));
      expect(now.shown).toEqual({ card: holes, result: null, tapped: true });
    });

    it("Save now while the hole is on its way sends nothing: one save of a match at a time", () => {
      const tap: MatchEvent = { is: "tap", hole: 0, value: "A" };
      expect(after(BLANK, tap, { is: "again" }).send).toBeNull();
      expect(after(BLANK, tap, lost(1), { is: "again" }).send, "CONTROL: with no answer to come, it goes").not.toBeNull();
    });

    // The 5 was on Ann's card when the hole was tapped. Another phone's card took it off; the hole was sent again; the 5 is typed back.
    it("a hole sent again has under it the scores it was entered over: one of them typed back does not go over it", () => {
      const start = matchAtStart({ holes: BLANK.card, result: null, A: four, B: NONE });
      const events: MatchEvent[] = [
        { is: "strokes", slot: "A", card: five },
        { is: "tap", hole: 2, value: "B" },
        lost(1),
        { is: "side-refused", slot: "A", sent: five, read: four, theirs: NONE },
      ];
      const off = events.reduce((m, event) => nextMatch(m, event, works(0)).next, start);
      expect(off.sides.A.now, "CONTROL: the 5 is off").toEqual(NONE);
      const again = nextMatch(off, { is: "again" }, works(0));
      expect(again.send?.match.card, "CONTROL: the hole goes again").toEqual([n, n, "B", n]);
      expect(nextMatch(again.next, { is: "strokes", slot: "A", card: five }, works(0)).next.shown.card).toEqual([n, n, "B", n]);
      expect(nextMatch(again.next, { is: "strokes", slot: "A", card: six }, works(0)).next.shown.card, "CONTROL: a 6 is new, and goes over it").toEqual(BLANK.card);
    });

    it("the same result entered again over a score, and refused: the score is still over the one the club holds", () => {
      const { next } = after(
        TWO_AND_ONE,
        { is: "strokes", slot: "A", card: five },
        { is: "side-sent", slot: "A", sent: five, read: NONE },
        { is: "result", match: TWO_AND_ONE },
        { is: "side-lost", slot: "A", sent: five },
        { is: "answered", seq: 1, answer: "refused" },
      );
      expect(next.sides.A.now, "CONTROL: the 5 is on the card").toEqual(five);
      expect(read(next.shown)).toBe("----");
    });

    it("the match worked again at another course: what waits here is said and waits no more, and nothing is said where no card gives a hole", () => {
      const waiting: MatchEvent[] = [{ is: "result", match: TWO_AND_ONE }, lost(1)];
      const { next, gone } = after(BLANK, ...waiting, { is: "moved", reworked: ONE_HOLE.card });
      expect([gone, waitingNow(next).again, read(next.shown)]).toEqual([[{ match: TWO_AND_ONE, why: "moved" }], null, "A---"]);
      const none = after(BLANK, ...waiting, { is: "moved", reworked: BLANK.card });
      expect(none.gone).toEqual([]);
      expect(waitingNow(none.next).again).toMatchObject(TWO_AND_ONE);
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
    expect(waitingNow(next).again).toBeNull();
  });

  it("a hole lost over a waiting result, and the club says it has the hole: the result entered before it waits no more", () => {
    const w = story(STROKES, "2&1 applied", "nosignal", "Ben's 3rd tapped", "lost", "Ann 4 on the 1st", "ok");
    expect(w.desk.typed).toBeNull();
    expect(waits(w).match === two).toBe(false);
  });

  it("the same score put back on a card, where the club never lost it: nothing new, and the match entered over it stands", () => {
    const back = story(STROKES, "2&1 applied", "ok", "Ann 5 on the 1st", "refused", "Ann 5 on the 1st");
    expect(read(back.desk.shown)).toBe(two);
    const lost = story(STROKES, "2&1 applied", "ok", "Ann 5 on the 1st", "lost", "Ann 5 on the 1st");
    expect(read(lost.desk.shown), "taken off, perhaps, at the club: it is a score typed over the result").not.toBe(two);
  });

  // The card is on its way without the 5 when the 5 is typed back: the answer is about the card, and nobody entered anything after the tap.
  it.each(["ok", "nosignal", "lost"])("a score off and on again while its first save is out (%s): the match on the screen stays there", (how) => {
    for (const entry of ["2&1 applied", "Ben's 3rd tapped"]) {
      for (const taken of ["ok", "nosignal"]) {
        const on = story(STROKES, entry, taken, "Ann 5 on the 1st", "Ann 5 on the 1st");
        expect(read(walk(on, how).desk.shown), `${entry}, ${taken}`).toBe(read(on.desk.shown));
      }
    }
  });

  it("a hole refused for a match nobody here has seen: what was entered is said as the screen had it, and the club's is shown", () => {
    const w = story(STROKES, "the phone enters 1 UP", "Ben's 3rd tapped", "ok");
    expect([read(w.desk.shown), w.said]).toEqual([read(ONE_UP), ["A-B-"]]);
  });

  it("a match the club holds and nobody here has been shown is never named as one a save started from", () => {
    const held = heldAs(clubRow({ holes: ONE_UP.card, mark: resultOnlyColumn(ONE_UP.card, NO_NINES), sides: { A: NONE, B: NONE } }));
    const out: MatchEvent[] = [{ is: "tap", hole: 0, value: "A" }, { is: "tap", hole: 1, value: "A" }, { is: "answered", seq: 1, answer: "refused", match: held }];
    const { next } = after(BLANK, ...out);
    expect(read(next.shown), "CONTROL: the second hole is still out, and drawn").toBe("AA--");
    expect(matchesStartedFrom(next)).not.toContainEqual(ONE_UP.card);
    const seen = after(BLANK, ...out, { is: "answered", seq: 2, answer: "refused", match: held }).next;
    expect([read(seen.shown), matchesStartedFrom(seen)?.some((card) => read({ card, result: null }) === "HHHA")], "CONTROL: drawn, it is").toEqual([read(ONE_UP), true]);
  });

  it("another phone's score over a match waiting here: the match is said, not left to go over it", () => {
    const w = story(STROKES, "2&1 applied", "nosignal", "the phone saves Ben 5 5 5 5", "Ben 6 on the 1st", "ok");
    expect(w.said).toContain(two);
    expect(waits(w).match).toBeNull();
  });

  describe("a score typed again after it was taken off goes over the match entered meanwhile, wherever the club may have lost it", () => {
    it("its taking-off was taken: the hole tapped before it waits under it, and the screen has what the club has", () => {
      const w = story(STROKES, "Ann's 4th tapped", "Ann 5 on the 1st", "nosignal", "ok", "Ann 5 on the 1st", "ok");
      expect([ends(w), waits(w)]).toEqual([{ shown: "A---", club: "A---" }, AT_REST]);
    });

    it("its taking-off had no answer, and the hole tapped since was taken", () => {
      const w = story(STROKES, "Ben 6 on the 1st", "lost", "Ann's 4th tapped", "ok");
      expect(read(w.desk.shown), "CONTROL: the hole, with Ben's 6 off").toBe("---A");
      expect(read(walk(w, "Ben 6 on the 1st").desk.shown)).toBe("A---");
    });

    it("another was saved in its place with no answer", () => {
      const w = story(STROKES, "Ann 4 on the 1st", "nosignal", "Ann's 4th tapped");
      expect(read(w.desk.shown), "CONTROL: the hole goes over the 4").toBe("A--A");
      expect(read(walk(w, "Ann 5 on the 1st").desk.shown)).toBe("A---");
    });
  });

  it("another phone's result, seen here once: a score put over it afterwards names it, and is taken", () => {
    const seen = story(STROKES, "the phone enters 1 UP", "Ben 6 on the 1st", "ok");
    expect(read(seen.desk.shown), "CONTROL: the answer showed it").toBe(read(ONE_UP));
    const w = walk(walk(seen, "Ann 4 on the 1st"), "ok");
    expect([ends(w), w.club.sides.A, waits(w)]).toEqual([{ shown: "----", club: "----" }, four, AT_REST]);
  });

  // QA, 20 Dec 2026. The club has nothing to refuse in a card with no hole on it, so its answer is "saved" with 3&2 in it.
  it("a hole taken off after another phone entered 3&2 and the desk signed it off: 3&2 is drawn, and is to be said", () => {
    const none = new Array<null>(18).fill(null);
    const theirs = marginToHoles("B", "3&2", 18);
    const answered = (seq: number, holes: HoleResult[], mark: string, status: string): MatchEvent => ({
      is: "answered", seq, answer: "saved", match: heldAs(clubRow({ holes, mark, status, sides: { A: none, B: none } })),
    });
    const tap: MatchEvent = { is: "tap", hole: 0, value: "A" };
    const steps: MatchStep[] = [];
    [tap, answered(1, ["A", ...none.slice(1)], "", "pending"), tap, answered(2, theirs, resultOnlyColumn(theirs, NO_NINES), "confirmed")].reduce((now, event) => {
      const step = nextMatch(now, event, () => none);
      steps.push(step);
      return step.next;
    }, matchAtStart({ holes: none, result: null, A: none, B: none }));
    expect(steps.map((step) => step.theirs), "only the answer that brought it").toEqual([false, false, false, true]);
    expect(steps[3].next.shown).toMatchObject({ card: theirs, result: { winner: "B", margin: "3&2" } });
    expect(steps[3].gone, "nothing entered here has gone").toEqual([]);
  });

  // The club's match is under a score that waits here, so it is never drawn: the refusal told her of it.
  it("a hole refused over a match that is not drawn: tapped again by the person who was told, it is taken", () => {
    const told = story(STROKES, "the phone saves Ben 5 5 5 5", "Ben 6 on the 1st", "lost", "Ann's 4th tapped", "ok");
    expect([told.said, read(told.desk.shown), read(clubHolds(told.club))], "CONTROL").toEqual([["---A"], "----", "H---"]);
    const w = walk(walk(told, "Ann's 4th tapped"), "ok");
    expect(ends(w)).toEqual({ shown: "---A", club: "---A" });
  });

  // Of the two holes sent, the 1st was one the Clear was to take off: a stroke typed since has left only the 3rd.
  it("a hole refused after a Clear with no answer: what is named is the hole tapped since", () => {
    const w = story(STROKES, "clear", "nosignal", "Ben's 3rd tapped", "the phone saves Ben 5 5 5 5", "Ann 4 on the 1st", "ok");
    expect(w.said).toEqual(["--B-"]);
  });

  it("a hole tapped over a result and off again before any answer: the card is blank until the club says which it has", () => {
    const w = story(RESULT, "Ben's 3rd tapped", "Ben's 3rd tapped");
    expect([read(w.desk.shown), waits(w).match]).toEqual(["----", "----"]);
    expect(ends(walk(walk(w, "refused"), "refused")), "neither was taken").toEqual({ shown: two, club: two });
    expect(ends(walk(walk(w, "ok"), "ok")), "both were").toEqual({ shown: two, club: two });
  });

  describe("what the device keeps after a Clear with no answer", () => {
    const CLEAR: MatchEvent[] = [{ is: "shut" }, { is: "cleared", answer: "lost" }];
    const ANN = [4, 6, 4, n];
    const BEN = [5, 5, 5, n];
    const TAPS: HoleResult[] = ["A", "B", "A", n];
    const worked = (a: Strokes, b: Strokes): HoleResult[] => a.map((v, i) => (v === n || b[i] === n ? n : v < b[i]! ? "A" : v > b[i]! ? "B" : "H"));
    const run = (start: Parameters<typeof matchAtStart>[0], ...events: MatchEvent[]) => events.reduce((now, event) => nextMatch(now, event, worked).next, matchAtStart(start));
    const strokes = (...events: MatchEvent[]) => run({ holes: TAPS, result: null, A: ANN, B: BEN }, ...events);
    /** Each part there is a copy of, with what the club may hold of it as it is written on the device. */
    const kept = (now: MatchNow) =>
      Object.fromEntries(keptOfMatch(now).flatMap(({ part, ...card }) => {
        const copy = keptCopy(card);
        return copy ? [[part, { ...copy, ...(copy.unheard ? { unheard: memoryKept(copy.unheard) } : {}) }]] : [];
      }));
    /** The Clear with no answer: any of the four holes may be blank at the club. */
    const BLANKED = [0, 1, 2, 3].map((hole) => [hole, [n]]);

    it("strokes: none of the old ones, though they wait on the screen", () => {
      const now = strokes(...CLEAR);
      expect(SLOTS.map((slot) => sideToSend(now, slot).waits), "CONTROL").toEqual([true, true]);
      expect(kept(now)).toEqual({});
    });

    it("strokes typed after it are kept: another hole, and the same score on the same hole", () => {
      expect(kept(strokes(...CLEAR, { is: "strokes", slot: "A", card: [4, 6, 4, 7], at: [3] }))).toEqual({ A: { cells: [4, 6, 4, 7], read: ANN, unheard: BLANKED, off: [0, 1, 2] } });
      expect(kept(strokes(...CLEAR, { is: "strokes", slot: "A", card: ANN, at: [1] }))).toEqual({ A: { cells: ANN, read: ANN, unheard: BLANKED, off: [0, 2, 3] } });
    });

    it("and not once a second Clear is pressed after them", () => {
      const now = strokes(...CLEAR, { is: "strokes", slot: "A", card: ANN, at: [1] }, ...CLEAR);
      expect(kept(now)).toEqual({});
    });

    it("holes tapped: the one tapped after it, and not the old ones", () => {
      const taps = { holes: TAPS, result: null, A: NONE, B: NONE };
      expect(kept(run(taps, ...CLEAR))).toEqual({});
      expect(kept(run(taps, ...CLEAR, { is: "tap", hole: 3, value: "A" }))).toEqual({ holes: { cells: ["A", "B", "A", "A"], read: TAPS, unheard: BLANKED, off: [0, 1, 2] } });
    });

    it("a hole tapped after it over the old strokes: the holes those made are old ones too", () => {
      const now = strokes(...CLEAR, { is: "tap", hole: 3, value: "A" });
      expect(now.shown).toEqual({ card: ["A", "B", "A", "A"], result: null, tapped: true, off: [0, 1, 2] });
    });

    it("a stroke typed and a hole tapped after it: the two old cards made the other holes, so those are old ones too", () => {
      const now = strokes(...CLEAR, { is: "strokes", slot: "A", card: [4, 6, 3, n], at: [2] }, { is: "tap", hole: 3, value: "B" });
      expect(kept(now).holes).toEqual({ cells: ["A", "B", "A", "B"], read: TAPS, unheard: BLANKED, off: [0, 1, 2] });
    });

    it("a result under a stroke never saved, and the stroke taken off after it: the result is not put back, on the screen or on the device", () => {
      const result = { holes: TWO_AND_ONE.card, result: TWO_AND_ONE.result, A: NONE, B: NONE };
      const now = run(result, { is: "strokes", slot: "A", card: five, at: [0] }, { is: "side-lost", slot: "A", sent: five }, ...CLEAR, { is: "strokes", slot: "A", card: NONE, at: [0] });
      expect(now.shown).toEqual({ ...BLANK, tapped: false });
      // The club may have it still, so the blank card waits: "nothing is waiting" was said of a result standing at the club.
      expect(waitingNow(now).again, "and no result goes to the club").toMatchObject({ ...BLANK, off: [0, 1, 2, 3] });
      expect(sideToSend(now, "A").waits, "CONTROL: the stroke taken off waits too").toBe(true);
      expect(kept(now).result).toBeUndefined();
    });

    // By hand: of Ann, Ben, Ann and the 4th to Ann, only the 4th was tapped after the Clear.
    it("a hole tapped after it, then a stroke typed over the holes and taken off: that hole is back, and none from before the Clear", () => {
      const taps = { holes: TAPS, result: null, A: NONE, B: NONE };
      const over = run(taps, ...CLEAR, { is: "tap", hole: 3, value: "A" }, { is: "strokes", slot: "A", card: five, at: [0] });
      expect(over.shown, "CONTROL: the stroke is over them").toEqual({ ...BLANK, tapped: false });
      const now = nextMatch(over, { is: "strokes", slot: "A", card: NONE, at: [0] }, worked).next;
      expect(now.shown).toEqual({ card: [n, n, n, "A"], result: null, tapped: true });
      expect(waitingNow(now).again).toMatchObject({ card: [n, n, n, "A"], result: null });
    });

    it("a result the club had is not kept; one it never had is, to be said; one applied after it is, to be put back", () => {
      const cells = ["A", 2, 1, n, n];
      const result: MatchEvent = { is: "result", match: TWO_AND_ONE };
      const none = { holes: BLANK.card, result: null, A: NONE, B: NONE };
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
});
