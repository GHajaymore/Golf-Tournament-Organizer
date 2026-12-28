import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { matchCardSender, sendAsMade } from "@/lib/domain/match-card-base";
import { openPage, PAST_A_COPY, pressesOnACard } from "@/lib/domain/page-presses";
import { cleanSaveFrom, judgeSave, readSends, sendsAfter, type Page, type SaveFrom } from "@/lib/domain/save-order";
import { readSource } from "./source";

/**
 * THE ORDER A PAGE SAYS ITS PRESSES IN (24 Dec 2026, `domain/page-presses.ts`), and the one place it goes in a save. The rows at the
 * screens are in `every-press-is-judged-in-its-order.test.tsx`; what the club makes of it, in `save-order.test.ts`.
 */
const HOLES = 3;
const same = (a: unknown, b: unknown) => a === b;
const card = (page = openPage()) => pressesOnACard<number>({ holes: HOLES, writeNo: 5, same, page });
const numbers = (order: SaveFrom | undefined) => order?.n;
/** What a refusal is told of each hole: does the club still hold there what this save had read? */
const readStill = (): boolean => true;
type Answer = Parameters<ReturnType<typeof card>["answered"]>[1];

describe("the page's own count", () => {
  it("gives a name the club can read, and another page another one", () => {
    const [one, two] = [card(), card()].map((c) => (c.pressed(0, 4), c.orderOf([4, null, null])));
    expect([one, two].map((order) => typeof cleanSaveFrom(order, HOLES))).toEqual(["object", "object"]);
    expect(one?.p).not.toBe(two?.p);
  });

  it("is one count across a match and its cards, and a card opened later goes on from it", () => {
    const page = openPage();
    const [match, ball] = [card(page), card(page)];
    match.pressed(0, 4);
    ball.pressed(0, 4);
    expect(numbers(match.whole())).toEqual([3]);
    const later = card(page);
    later.pressed(2, 6);
    expect(numbers(later.orderOf([null, null, 6]))).toEqual([null, null, 4]);
    expect(later.orderOf([null, null, 6])?.p).toBe(match.whole()?.p);
  });

  it("gives a hole nobody pressed none, and one that now holds another score than was pressed none", () => {
    const c = card();
    c.pressed(0, 4);
    c.pressed(1, 5);
    expect(numbers(c.orderOf([4, 6, null]))).toEqual([1, null, null]);
  });

  it("asked of cells older than the last press, says none for that hole and keeps the press; the club's score drawn over it lets it go", () => {
    const c = card();
    c.pressed(0, 4);
    c.pressed(1, 5);
    expect(numbers(c.orderAsOf([null, 5, null]))).toEqual([null, 2, null]);
    expect(numbers(c.orderAsOf([4, 5, null]))).toEqual([1, 2, null]);
    c.drawnOver([4, 5, null], [7, 5, null], []);
    expect(numbers(c.orderAsOf([4, 5, null])), "a 4 there again is nobody's press here").toEqual([null, 2, null]);
  });

  it("says no order where the club never gave its number", () => {
    const c = pressesOnACard<number>({ holes: HOLES, writeNo: undefined, same, page: openPage() });
    c.pressed(0, 4);
    expect([c.orderOf([4, null, null]), c.whole()]).toEqual([undefined, undefined]);
  });
});

describe("what the page had seen when a press was made", () => {
  it("stays what it was while the press is not answered for, whatever else is answered", () => {
    const c = card();
    c.pressed(0, 4);
    const first = c.orderOf([4, null, null]);
    c.pressed(1, 5);
    c.answered(first, { taken: true, writeNo: 9 });
    expect(c.orderOf([4, 5, null])).toMatchObject({ seen: 5, n: [1, 2, null] });
    c.answered(c.orderOf([4, 5, null]), { taken: true, writeNo: 10 });
    c.pressed(2, 6);
    expect(c.orderOf([4, 5, 6])).toMatchObject({ seen: 10, n: [1, 2, 3] });
  });

  it("moves on at a refusal for the holes that are in no dispute, and for one in dispute only when it is said again", () => {
    const c = card();
    c.pressed(0, 4);
    c.pressed(1, 5);
    c.answered(c.orderOf([4, 5, null]), { taken: false, writeNo: 9, disputed: [1], readStill });
    expect(c.orderOf([4, 5, null])).toMatchObject({ seen: 5, n: [1, 2, null] });
    c.again([4, 5, null], [1]);
    expect(c.orderOf([4, 5, null])).toMatchObject({ seen: 9, n: [1, 3, null] });
  });

  it("is the match's number for one press on the whole of it", () => {
    const c = card();
    c.answered(undefined, { taken: false, writeNo: 12, readStill });
    expect(c.whole()).toMatchObject({ seen: 12, n: [1] });
  });
});

describe("a copy found on the phone", () => {
  const made: SaveFrom = { p: "zzannspage1", seen: 3, n: [2, null, null] };

  it("goes again exactly as it was made, and the next press is later than any that page can have made", () => {
    const c = card();
    c.takeUp(made, [4, null, null]);
    expect(c.orderOf([4, null, null])).toEqual(made);
    c.pressed(1, 5);
    expect(c.orderOf([4, 5, null])).toEqual({ ...made, n: [2, 2 + PAST_A_COPY + 1, null] });
  });

  it("that says no order, or one nobody can read, goes with none until it is answered for", () => {
    for (const from of [undefined, { ...made, p: "ZZ Ann" }]) {
      const c = card();
      c.takeUp(from, [4, null, null]);
      c.pressed(1, 5);
      expect(c.orderOf([4, 5, null])).toBeUndefined();
      c.answered(undefined, { taken: true, writeNo: 6 });
      expect(numbers(c.orderOf([4, 5, null]))).toEqual([null, 1, null]);
    }
  });
});

describe("a hole said again answers whether it goes with an order", () => {
  it("yes, where the page was told the club's number; no, with no number, or no hole", () => {
    const c = card();
    expect(c.again([4, null, null], [0])).toBe(true);
    expect(numbers(c.orderOf([4, null, null])), "CONTROL: it is numbered").toEqual([1, null, null]);
    expect(c.again([4, null, null], [])).toBe(false);
    const before = pressesOnACard<number>({ holes: HOLES, writeNo: undefined, same, page: openPage() });
    expect(before.again([4, null, null], [0])).toBe(false);
  });

  it("no, on a copy that says no order, until it is answered for", () => {
    const c = card();
    c.takeUp(undefined, [6, null, null]);
    expect(c.again([4, null, null], [0])).toBe(false);
    expect(c.orderOf([4, null, null])).toBeUndefined();
    c.answered(undefined, { taken: true, writeNo: 6 });
    expect(c.again([4, null, null], [0])).toBe(true);
  });
});

/**
 * THE ORDER IS THE SIXTH THING A MATCH'S SAVE IS TOLD, AT EVERY DOOR. The player app hands its action to the list of kept cards as it
 * is, and the round code's own door is told whose ball it is as well. Both are read whatever they hold, so a name where the order
 * should be would be an order nobody can read: the save would go in, judged as one from before this, and no type would say so.
 */
describe("the place of the order in a save", () => {
  const told: unknown[][] = [];
  const save = async (...args: unknown[]) => (told.push(args), { ok: true, card: [4, null, null] });

  it("is the sixth, from the card on the screen and from a copy sent as it was made; and one that says none is told no more than before", async () => {
    told.length = 0;
    const sender = matchCardSender<number>([null, null, null], HOLES, { writeNo: 5 });
    sender.pressed(0, 4);
    const copy = sender.copyOf({ strokes: [4, null, null], read: [null, null, null], seen: ["zz-a", "zz-b"], madeIn: "zz-e" });
    expect(copy.from).toBeDefined();
    await sender({ save, matchId: "m", value: copy });
    await sendAsMade<number>({ save, matchId: "m", copy, holes: HOLES });
    expect(told.map((args) => args[5])).toEqual([copy.from, copy.from]);
    await sendAsMade<number>({ save, matchId: "m", copy: { strokes: [4, null, null], read: [null, null, null] }, holes: HOLES });
    expect(told[2]).toHaveLength(3);
  });

  const words = (text: string) => text.replace(/\s+/g, " ");
  it("is the sixth at the player's own two doors, which are handed to the list as they are", () => {
    const actions = readSource("src/app/actions/tournament.ts");
    for (const door of ["keepMyMatchCard", "keepMyMatchHoles"]) {
      const takes = new RegExp(`export async function ${door}\\(([\\s\\S]*?)\\n\\): `).exec(actions)?.[1] ?? "";
      const names = words(takes).split(/, ?/).map((one) => one.trim().replace(/\??:.*$/, "")).filter(Boolean);
      expect([names[4], names[5], names.length], door).toEqual(["madeIn", "from", 6]);
    }
    expect(readSource("src/app/(player)/me/match/page.tsx")).toContain("doors={{ holes: keepMyMatchHoles, scores: keepMyMatchCard }}");
  });

  it("is the sixth at the round code's, with whose ball it is after it", () => {
    const page = words(readSource("src/components/PlayClient.tsx"));
    expect(page).toContain("scores: (matchId, cells, read, seen, madeIn, from, ball) => savePlayMatchCard(matchId, cells, { read, seen, madeIn, from, playerId: ball })");
    expect(words(readSource("src/components/KeptCards.tsx"))).toContain("ball ? doors.scores(matchId, cells, read, seen, madeIn, from, ball)");
    expect(words(readSource("src/components/PlayMatchStep.tsx"))).toContain("return keepMatchCard(matchId, strokes, read, seen, madeIn, from, { playerId: b.id });");
  });
});

/** One maker: a page that made an order of its own would begin a count of its own. */
it("nothing but the page's own module makes an order, and every copy is given it by the one maker", () => {
  expect(readSource("src/lib/domain/match-card-base.ts").match(/presses\.orderOf\(/g)).toHaveLength(1);
  for (const file of ["MatchKeeper", "MatchStrokeKeeper"]) {
    const source = readSource(`src/components/${file}.tsx`);
    expect(source.match(/sender\.copyOf[<(]/g), file).toHaveLength(1);
    expect(source, file).toMatch(/sender\.pressed\(/);
  }
  // A stroke card's copy is a list of holes, so its order is kept beside it, in the breath the copy is made in.
  const strokes = readSource("src/components/useClubCard.ts");
  expect(strokes.match(/presses\.orderOf\(/g)).toHaveLength(1);
  expect(strokes.match(/queue\.push\(/g)).toHaveLength(1);
  expect(strokes).toMatch(/presses\.pressed\(hole, card\[hole\] \?\? null\);/);
  // Score entry's cards: one maker for what is sent and what is kept, and every way a score is given is numbered first.
  expect(readSource("src/lib/domain/card-saves.ts").match(/presses\.orderAsOf\(/g)).toHaveLength(1);
  for (const file of ["StrokePlayEntry", "TeamEntryClient"]) {
    const source = readSource(`src/components/${file}.tsx`);
    expect(source, file).not.toMatch(/\.order(Of|AsOf)\(/);
    expect(source.match(/orderOnCard</g), `${file}: as a save goes, and as the copy is kept`).toHaveLength(2);
    expect(source.match(/\)\.pressed\((id|key), |\)\.pressed\(hole, value\)/g), file).toHaveLength(1);
  }
});

/**
 * WHAT THE PERSON HAD SEEN, AND NOT WHAT THE PAGE HELD (26 Dec 2026; written before the cure). "Two people gave one hole different scores
 * and one has not seen the other: ask, and the club's stands until then." THESE ROWS CALL WHAT THE CURE WILL BRING (the third argument of
 * `drawnOver`, `onScreen`, `wholeDrawn`, `seenOn`, `readAsSeen`, `readStill`, and what `pressed` and `answered` answer), so until then
 * this file does not pass the type check; every other new row does. An answer draws somebody else's 6 on hole 2, and for half a
 * second nobody can have read it: a press there says the club's number from before the 6, and that is all the club needs to ask.
 *
 * The page was drawn at 5. Hole 1 is scored here; meanwhile somebody gives hole 2 a 6, and the answer brings it: the club is at 7.
 */
describe("a press on a hole whose new figure nobody can have read yet", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  type Card = (number | null)[];
  const wait = (ms: number) => void vi.advanceTimersByTime(ms);
  const theirsIsDrawn = (chosen: readonly number[] = []) => {
    const c = card();
    c.pressed(0, 4);
    c.answered(c.orderOf([4, null, null]), { taken: true, writeNo: 7 });
    c.drawnOver([4, null, null], [4, 6, null], chosen);
    return c;
  };
  /** The club's number this card's next save would go with. */
  const seen = (c: ReturnType<typeof card>, cells: Card) => c.orderOf(cells)?.seen;

  it.each([
    { at: 0, says: 5 },
    { at: 499, says: 5 },
    { at: 500, says: 7 },
  ])("pressed $at ms after it was drawn: made as of $says", ({ at, says }) => {
    const c = theirsIsDrawn();
    wait(at);
    c.pressed(1, 4);
    expect(seen(c, [4, 4, null])).toBe(says);
  });

  it.each([{ hole: 0, cells: [5, 6, null] }, { hole: 2, cells: [4, 6, 5] }])("CONTROL: index $hole, which did not change, pressed at once: as of the club's number now", ({ hole, cells }) => {
    const c = theirsIsDrawn();
    c.pressed(hole, cells[hole]);
    expect(seen(c, cells)).toBe(7);
  });

  it("a 1 at 100 ms, and the 0 that makes it a 10 at 900, with no answer between: the 1 covered their 6, so as of before it", () => {
    const c = theirsIsDrawn();
    wait(100);
    c.pressed(1, 1);
    wait(800);
    c.pressed(1, 10);
    expect(seen(c, [4, 10, null])).toBe(5);
  });

  const JUDGED: { how: string; answer: Answer; says: number }[] = [
    { how: "taken", answer: { taken: true, writeNo: 8 }, says: 8 },
    { how: "refused, and hole 2 named", answer: { taken: false, writeNo: 9, disputed: [1], readStill }, says: 9 },
    { how: "refused for another hole, so hole 2 was judged", answer: { taken: false, writeNo: 9, disputed: [2], readStill }, says: 9 },
  ];
  it.each(JUDGED)("CONTROL: the 1 was $how, and then the 10: as of the club's number now", ({ answer, says }) => {
    const c = theirsIsDrawn();
    c.pressed(1, 1);
    c.answered(c.orderOf([4, 1, null]), answer);
    wait(900);
    c.pressed(1, 10);
    expect(seen(c, [4, 10, null])).toBe(says);
  });

  /** The question about hole 2 is on the screen `at` ms ago, and hole 2 is pressed again (27 Dec 2026). RED at 0 and 499 when written: 9. */
  it.each([
    { at: 0, says: 5 },
    { at: 499, says: 5 },
    { at: 500, says: 9 },
  ])("the 1 was refused and asked about, and $at ms after the question was drawn comes a 3: as of $says", ({ at, says }) => {
    const c = theirsIsDrawn();
    c.pressed(1, 1);
    c.answered(c.orderOf([4, 1, null]), { taken: false, writeNo: 9, disputed: [1], readStill });
    wait(2_000);
    c.onScreen();
    wait(at);
    expect(c.seenOn(1), "what they see there is their own 1").toEqual(at < 500 ? { value: 1 } : null);
    c.pressed(1, 3);
    expect(seen(c, [4, 3, null])).toBe(says);
  });

  it("CONTROL: the question is drawn, and Keep mine is said at once: as of the club's number now", () => {
    const c = theirsIsDrawn();
    c.pressed(1, 1);
    c.answered(c.orderOf([4, 1, null]), { taken: false, writeNo: 9, disputed: [1], readStill });
    c.onScreen();
    c.again([4, 1, null], [1]);
    expect(seen(c, [4, 1, null])).toBe(9);
  });

  // A phone says nothing of a save that was lost; a card at the desk says that it was not taken, with no number and no hole.
  it.each([{ told: false }, { told: true }])("its answer is lost (said to the card: $told), and it is pressed again two seconds later: as of before theirs", ({ told }) => {
    const c = theirsIsDrawn();
    c.pressed(1, 4);
    const sent = c.orderOf([4, 4, null]);
    if (told) c.answered(sent, { taken: false, readStill });
    wait(2_000);
    c.pressed(1, 3);
    expect(seen(c, [4, 3, null])).toBe(5);
  });

  it("the save that was answered went before the press: it has judged nothing of it", () => {
    const c = theirsIsDrawn();
    c.pressed(2, 5);
    const sent = c.orderOf([4, 6, 5]);
    c.pressed(1, 4);
    c.answered(sent, { taken: true, writeNo: 8 });
    c.drawnOver([4, 4, 5], [4, 4, 5], []);
    wait(700);
    c.pressed(1, 3);
    expect(seen(c, [4, 3, 5])).toBe(5);
  });

  it("CONTROL: Keep mine, said at once: they have both figures in front of them, then and from then on", () => {
    const c = theirsIsDrawn();
    c.again([4, 4, null], [1]);
    expect(seen(c, [4, 4, null])).toBe(7);
    wait(100);
    c.pressed(1, 3);
    expect(seen(c, [4, 3, null])).toBe(7);
  });

  it("CONTROL: Keep mine, after a press nobody has judged", () => {
    const c = theirsIsDrawn();
    c.pressed(1, 4);
    c.again([4, 4, null], [1]);
    expect(seen(c, [4, 4, null])).toBe(7);
  });

  it("CONTROL: Use theirs drew it, so they had read it in the question: pressed at once, as of the club's number now", () => {
    const c = theirsIsDrawn([1]);
    c.pressed(1, 4);
    expect(seen(c, [4, 4, null])).toBe(7);
  });

  it("Use theirs on hole 2, and a figure on hole 3 that was not in the question came with it: only hole 3 is new to them", () => {
    const both = () => {
      const c = card();
      c.pressed(1, 4);
      c.answered(c.orderOf([null, 4, null]), { taken: false, writeNo: 7, disputed: [1], readStill: () => false });
      c.drawnOver([null, 4, null], [null, 6, 5], [1]);
      return c;
    };
    const [second, third] = [both(), both()];
    second.pressed(1, 3);
    third.pressed(2, 3);
    expect([seen(second, [null, 3, 5]), seen(third, [null, 6, 3])]).toEqual([7, 5]);
  });

  it("CONTROL: a press nobody has judged, and then their figure is chosen there: they have read it now", () => {
    const c = theirsIsDrawn();
    c.pressed(1, 4);
    c.drawnOver([4, 4, null], [4, 6, null], [1]);
    c.pressed(1, 3);
    expect(seen(c, [4, 3, null])).toBe(7);
  });

  it("a question draws nothing: what its answer then draws is new from there, and the screen was last in step before the question", () => {
    const c = card();
    c.pressed(0, 4);
    c.answered(c.orderOf([4, null, null]), { taken: false, writeNo: 7, disputed: [0], readStill: () => false });
    wait(5_000);
    c.drawnOver([4, null, null], [3, 6, null], [0]);
    c.pressed(1, 4);
    expect(seen(c, [3, 4, null])).toBe(5);
  });

  /** Hole 1 is changed here and saved, and the answer draws `now`. */
  const drawnAgain = (c: ReturnType<typeof card>, writeNo: number, now: Card) => {
    c.pressed(0, 5);
    c.answered(c.orderOf([5, 6, null]), { taken: true, writeNo });
    c.drawnOver([5, 6, null], now, []);
  };

  it.each([0, 499])("drawn over twice, 200 ms apart, and pressed %i ms after the second: as of before the first", (at) => {
    const c = theirsIsDrawn();
    wait(200);
    drawnAgain(c, 9, [5, 3, null]);
    wait(at);
    c.pressed(1, 4);
    expect(seen(c, [5, 4, null])).toBe(5);
  });

  it("drawn over twice, a second apart: they had read the first, so as of the first", () => {
    const c = theirsIsDrawn();
    wait(1_000);
    drawnAgain(c, 9, [5, 3, null]);
    c.pressed(1, 4);
    expect(seen(c, [5, 4, null])).toBe(7);
  });

  it("hole 3 drawn 200 ms after hole 2: each hole has its own half second", () => {
    const pressedAt550 = (hole: number, cells: Card) => {
      const c = theirsIsDrawn();
      wait(200);
      drawnAgain(c, 9, [5, 6, 5]);
      wait(350);
      c.pressed(hole, cells[hole]);
      return seen(c, cells);
    };
    expect({ hole2: pressedAt550(1, [5, 4, 5]), hole3: pressedAt550(2, [5, 6, 4]) }).toEqual({ hole2: 9, hole3: 7 });
  });

  it("an answer that changes nothing here keeps the screen in step: the next one's figure is as of that answer", () => {
    const c = card();
    c.pressed(0, 4);
    c.answered(c.orderOf([4, null, null]), { taken: true, writeNo: 6 });
    c.drawnOver([4, null, null], [4, null, null], []);
    c.pressed(0, 5);
    c.answered(c.orderOf([5, null, null]), { taken: true, writeNo: 8 });
    c.drawnOver([5, null, null], [5, 6, null], []);
    c.pressed(1, 4);
    expect(seen(c, [5, 4, null])).toBe(6);
  });

  it("CONTROL: the whole match was replaced, or a copy was taken up: nothing drawn before it is asked about", () => {
    const [replaced, copied] = [theirsIsDrawn(), theirsIsDrawn()];
    replaced.replaced();
    replaced.pressed(1, 4);
    const made: SaveFrom = { p: "zzannspage1", seen: 3, n: [2, null, null] };
    copied.takeUp(made, [4, 6, null]);
    copied.answered(made, { taken: true, writeNo: 8 });
    copied.pressed(1, 4);
    expect([seen(replaced, [null, 4, null]), seen(copied, [4, 4, null])]).toEqual([7, 8]);
  });

  it("CONTROL: a page that was never told the club's number still says no order", () => {
    const c = pressesOnACard<number>({ holes: HOLES, writeNo: undefined, same, page: openPage() });
    c.drawnOver([4, null, null], [4, 6, null], []);
    c.pressed(1, 4);
    expect(c.orderOf([4, 4, null])).toBeUndefined();
  });

  describe("on a screen that draws late, or often", () => {
    it.each([
      { at: 0, says: 5 },
      { at: 100, says: 5 },
      { at: 499, says: 5 },
      { at: 500, says: 7 },
    ])("on the screen 800 ms after the answer, and pressed $at ms after that: made as of $says", ({ at, says }) => {
      const c = theirsIsDrawn();
      wait(800);
      c.onScreen();
      wait(at);
      c.pressed(1, 4);
      expect(seen(c, [4, 4, null])).toBe(says);
    });

    it("CONTROL: the screen is drawn again for something else: the half second is not begun again", () => {
      const c = theirsIsDrawn();
      c.onScreen();
      wait(300);
      c.onScreen();
      wait(200);
      c.onScreen();
      c.pressed(1, 4);
      expect(seen(c, [4, 4, null])).toBe(7);
    });

    it("CONTROL: and not by another hole's figure either", () => {
      const c = theirsIsDrawn();
      c.onScreen();
      wait(200);
      drawnAgain(c, 9, [5, 6, 5]);
      c.onScreen();
      wait(300);
      c.pressed(1, 4);
      expect(seen(c, [5, 4, 5])).toBe(9);
    });
  });

  /**
   * THE FIGURE THEY GAVE, GIVEN HERE IN THE SAME MOMENT (27 Dec 2026). The two agree, so there is nothing to judge, and most often no save goes:
   * the card is as the club holds it. The half second runs out for it as for a hole nobody pressed, and the next score there is made over a 6 that was read.
   */
  describe("their own 6, given at once", () => {
    const agreed = () => {
      const c = theirsIsDrawn();
      c.pressed(1, 6);
      return c;
    };

    it("is said as of the card that brought it, and so is hole 3, pressed after it", () => {
      const c = agreed();
      expect(seen(c, [4, 6, null])).toBe(7);
      c.pressed(2, 5);
      expect(seen(c, [4, 6, 5])).toBe(7);
    });

    it.each([500, 60_000])("and a 4 there %i ms later, with no save between: as of the club's number now, and nothing is left to be seen", (ms) => {
      const c = agreed();
      wait(ms);
      expect(c.pressed(1, 4)).toBe(false);
      expect([seen(c, [4, 4, null]), c.readAsSeen([4, 6, null])]).toEqual([7, [4, 6, null]]);
    });

    it("and a 4 there inside the half second: as of before theirs, for nobody has read it yet", () => {
      const c = agreed();
      wait(499);
      c.pressed(1, 4);
      wait(5_000);
      expect([seen(c, [4, 4, null]), c.readAsSeen([4, 6, null])]).toEqual([5, [4, null, null]]);
    });

    it("a 4 at once and then their 6, and a 4 again a minute later: as of the club's number now", () => {
      const c = theirsIsDrawn();
      c.pressed(1, 4);
      wait(2_000);
      c.pressed(1, 6);
      wait(60_000);
      c.pressed(1, 4);
      expect(seen(c, [4, 4, null])).toBe(7);
    });

    it("the club's number has moved since, and its card is not on the screen: the 6 is still said as of the card that brought it", () => {
      const c = theirsIsDrawn();
      c.answered(undefined, { taken: false, writeNo: 9, readStill });
      c.pressed(1, 6);
      expect(seen(c, [4, 6, null])).toBe(7);
    });

    it("another figure is drawn there afterwards, and is pressed over at once: as of before that one", () => {
      const c = agreed();
      wait(60_000);
      drawnAgain(c, 9, [5, 3, null]);
      expect(c.seenOn(1)).toEqual({ value: 6 });
      c.pressed(1, 4);
      expect(seen(c, [5, 4, null])).toBe(7);
    });

    it("CONTROL: a blank over somebody else's Clear agrees with no figure of theirs: as of before it, however long no save goes", () => {
      const c = card();
      c.answered(undefined, { taken: false, writeNo: 7, readStill });
      c.wholeDrawn();
      c.pressed(1, null);
      wait(60_000);
      c.pressed(1, 4);
      expect(seen(c, [null, 4, null])).toBe(5);
    });
  });

  /** A phone sets its own clock right, back as well as on, and a round is played with the page open. The half second is half a second all the same. */
  describe("the phone's clock is put back just after it was drawn", () => {
    it.each([
      { back: "an hour", by: 3_600_000 },
      { back: "five seconds", by: 5_000 },
    ])("$back: a second later what is there has been seen, and a press is as of the club's number now", ({ by }) => {
      const c = theirsIsDrawn();
      c.onScreen();
      vi.setSystemTime(Date.now() - by);
      wait(1_000);
      expect(c.seenOn(1)).toBeNull();
      c.pressed(1, 4);
      expect(seen(c, [4, 4, null])).toBe(7);
    });

    it("CONTROL: pressed at once and then put back: that press covered theirs, and is still as of before it", () => {
      const c = theirsIsDrawn();
      c.pressed(1, 4);
      vi.setSystemTime(Date.now() - 3_600_000);
      wait(1_000);
      c.pressed(1, 3);
      expect(seen(c, [4, 3, null])).toBe(5);
    });
  });

  /** What keeps the line "Hole 2 is now 6." on the page. */
  describe("a press answers whether anything on this card is still not seen", () => {
    it.each([1, 2])("index %i pressed at once: yes", (hole) => {
      expect(theirsIsDrawn().pressed(hole, 4)).toBe(true);
    });

    it.each([1, 2])("CONTROL: index %i pressed half a second later: no", (hole) => {
      const c = theirsIsDrawn();
      wait(500);
      expect(c.pressed(hole, 4)).toBe(false);
    });

    it("hole 2 pressed at once, and hole 3 two seconds later: yes until the club has judged the first, and then no", () => {
      const c = theirsIsDrawn();
      c.pressed(1, 4);
      const sent = c.orderOf([4, 4, null]);
      wait(2_000);
      expect(c.pressed(2, 5)).toBe(true);
      c.answered(sent, { taken: false, writeNo: 7, disputed: [1], readStill });
      expect(c.pressed(2, 4)).toBe(false);
    });

    it("CONTROL: nothing was drawn over, or the page was never told the club's number: no", () => {
      const never = pressesOnACard<number>({ holes: HOLES, writeNo: undefined, same, page: openPage() });
      never.drawnOver([4, null, null], [4, 6, null], []);
      expect([card().pressed(1, 4), never.pressed(1, 4)]).toEqual([false, false]);
    });
  });

  /**
   * WHAT WAS THERE (written 27 Dec 2026). Who won the hole, Picked up and Certify are read against what the person had seen, and the card a
   * save names as read shows it too, on a hole pressed and not yet judged.
   */
  describe("what the person had seen there", () => {
    it.each([
      { at: 0, is: { value: null } },
      { at: 499, is: { value: null } },
      { at: 500, is: null },
    ])("$at ms after their 6 was drawn over a blank: $is", ({ at, is }) => {
      const c = theirsIsDrawn();
      wait(at);
      expect([c.seenOn(1), c.seenOn(0), c.seenOn(2)], "and the holes that did not change are what they show").toEqual([is, null, null]);
    });

    it("is said no more once the hole is pressed: it now shows their own", () => {
      const c = theirsIsDrawn();
      c.pressed(1, 4);
      expect(c.seenOn(1)).toBeNull();
    });

    it("drawn over twice inside the half second: what was there before the first", () => {
      const c = theirsIsDrawn();
      wait(200);
      drawnAgain(c, 9, [5, 3, null]);
      expect(c.seenOn(1)).toEqual({ value: null });
    });

    it.each([
      { how: "chosen in the question", after: () => theirsIsDrawn([1]) },
      { how: "the match was replaced here", after: () => (c => (c.replaced(), c))(theirsIsDrawn()) },
      { how: "a page that was never told the club's number", after: () => (c => (c.drawnOver([4, null, null], [4, 6, null], []), c))(pressesOnACard<number>({ holes: HOLES, writeNo: undefined, same, page: openPage() })) },
    ])("CONTROL: $how: nothing", ({ after }) => {
      expect(after().seenOn(1)).toBeNull();
    });

    it("somebody else's Final result or Clear is drawn: every hole was blank to them, the ones it left as they were too, for half a second", () => {
      const drawn = () => {
        const c = card();
        c.answered(undefined, { taken: false, writeNo: 7, readStill });
        c.wholeDrawn();
        return c;
      };
      const [at, later] = [drawn(), drawn()];
      expect([0, 1, 2].map((hole) => at.seenOn(hole))).toEqual([{ value: null }, { value: null }, { value: null }]);
      at.pressed(2, 5);
      wait(500);
      expect([0, 1, 2].map((hole) => later.seenOn(hole))).toEqual([null, null, null]);
      later.pressed(2, 5);
      expect([seen(at, [null, null, 5]), seen(later, [null, null, 5])]).toEqual([5, 7]);
    });

    const READ: Card = [4, 6, null];
    it("the card a save names as read shows it on the hole pressed at once, and the card this page works with is not touched", () => {
      const c = theirsIsDrawn();
      c.pressed(1, 4);
      const read = [...READ];
      expect(c.readAsSeen(read)).toEqual([4, null, null]);
      expect(read).toEqual(READ);
    });

    it("on that hole only: another drawn with it and not pressed is named as it is", () => {
      const c = card();
      c.pressed(0, 4);
      c.answered(c.orderOf([4, null, null]), { taken: true, writeNo: 7 });
      c.drawnOver([4, null, null], [4, 6, 5], []);
      c.pressed(1, 4);
      expect(c.readAsSeen([4, 6, 5])).toEqual([4, null, 5]);
    });

    it("until the club has judged it; an answer that was lost has judged nothing", () => {
      const c = theirsIsDrawn();
      c.pressed(1, 4);
      const sent = c.orderOf([4, 4, null]);
      wait(2_000);
      c.answered(sent, { taken: false, readStill });
      expect(c.readAsSeen(READ)).toEqual([4, null, null]);
      c.answered(sent, { taken: false, writeNo: 7, disputed: [1], readStill });
      expect(c.readAsSeen(READ)).toEqual(READ);
    });

    it.each([
      { how: "nothing pressed", press: () => undefined },
      { how: "pressed half a second later", press: (c: ReturnType<typeof card>) => (wait(500), c.pressed(1, 4)) },
      { how: "another hole pressed", press: (c: ReturnType<typeof card>) => c.pressed(2, 4) },
      { how: "Keep mine", press: (c: ReturnType<typeof card>) => (c.pressed(1, 4), c.again([4, 4, null], [1])) },
    ])("CONTROL: $how: the true read", ({ press }) => {
      const c = theirsIsDrawn();
      press(c);
      expect(c.readAsSeen(READ)).toEqual(READ);
    });
  });

  /**
   * AN ANSWER TO THE QUESTION IS GIVEN ONCE (27 Dec 2026). Hole 2 was asked about and Keep mine was pressed; that same answer drew their 5 on
   * hole 3, which is pressed at once. The save says the older number for hole 3's sake, so the club names both. Hole 2 has been answered.
   */
  describe("which holes a refusal asks about", () => {
    const kept = () => {
      const c = card();
      c.pressed(1, 4);
      c.answered(c.orderOf([null, 4, null]), { taken: false, writeNo: 7, disputed: [1], readStill: () => false });
      c.again([null, 4, null], [1]);
      c.drawnOver([null, 4, null], [null, 4, 5], [1]);
      return c;
    };
    const both = () => {
      const c = kept();
      c.pressed(2, 3);
      const sent = c.orderOf([null, 4, 3]);
      expect(sent?.seen, "CONTROL: the save says the number from before the 5").toBe(5);
      return { c, sent };
    };

    it("hole 3 alone, and once that is answered the two go in as of the club's number now", () => {
      const { c, sent } = both();
      expect(c.answered(sent, { taken: false, writeNo: 7, disputed: [1, 2], readStill })).toEqual([2]);
      c.again([null, 4, 3], [2]);
      expect(seen(c, [null, 4, 3])).toBe(7);
    });

    it("CONTROL: another write since: both", () => {
      const { c, sent } = both();
      expect(c.answered(sent, { taken: false, writeNo: 8, disputed: [1, 2], readStill })).toEqual([1, 2]);
    });

    it("CONTROL: hole 2 pressed again before the answer: both", () => {
      const { c, sent } = both();
      c.pressed(1, 6);
      expect(c.answered(sent, { taken: false, writeNo: 7, disputed: [1, 2], readStill })).toEqual([1, 2]);
    });

    it("CONTROL: hole 2 sent alone and named again: hole 2", () => {
      const c = kept();
      const sent = c.orderOf([null, 4, 5]);
      expect(sent?.seen).toBe(7);
      expect(c.answered(sent, { taken: false, writeNo: 7, disputed: [1], readStill })).toEqual([1]);
    });

    it("CONTROL: the club no longer holds there what this save had read, or the card is certified: both", () => {
      const { c, sent } = both();
      expect(c.answered(sent, { taken: false, writeNo: 7, disputed: [1, 2], readStill: (hole: number) => hole !== 1 })).toEqual([1, 2]);
    });

    /**
     * THE SAME WHERE HOLE 2 WAS READ AND SCORED IN THE ORDINARY WAY. Their 6 and 5 came with one answer; hole 3 is scored over at once, hole 2 a second
     * later, and one save has both. Somebody has written hole 1 since, so the club's number is not the one either was made over.
     */
    const read = () => {
      const c = card();
      c.answered(undefined, { taken: false, writeNo: 7, readStill });
      c.drawnOver([null, null, null], [null, 6, 5], []);
      c.pressed(2, 3);
      wait(1_200);
      c.pressed(1, 4);
      const sent = c.orderOf([null, 4, 3]);
      expect(sent?.seen, "CONTROL: the save says the number from before the 5").toBe(5);
      return { c, sent };
    };

    it("hole 2 was scored over a figure that had been read, and somebody has written hole 1 since: hole 3 alone, and hole 2 then goes as of the number it was made over", () => {
      const { c, sent } = read();
      expect(c.answered(sent, { taken: false, writeNo: 8, disputed: [1, 2], readStill })).toEqual([2]);
      c.again([null, 4, 3], [2]);
      expect(seen(c, [null, 4, 3])).toBe(7);
    });

    it("CONTROL: that next save is refused for hole 2 as well: somebody has written it since, and it is asked about", () => {
      const { c, sent } = read();
      c.answered(sent, { taken: false, writeNo: 8, disputed: [1, 2], readStill });
      c.again([null, 4, 3], [2]);
      expect(c.answered(c.orderOf([null, 4, 3]), { taken: false, writeNo: 8, disputed: [1], readStill })).toEqual([1]);
    });

    it("CONTROL: the club holds another figure on hole 2 by now: both", () => {
      const { c, sent } = read();
      expect(c.answered(sent, { taken: false, writeNo: 8, disputed: [1, 2], readStill: (hole: number) => hole !== 1 })).toEqual([1, 2]);
    });

    /**
     * TWO ANSWERS, AND BOTH SCORED OVER AT ONCE. Their 6 came first, and is what the club's number counts. The 5 on hole 3 came with the next one, from
     * a file: a figure that says no number of its own. The press on it goes as of the number the club still has. Left out here, nothing later would show it.
     */
    it.each([
      { what: "nobody has written since", now: 7 },
      { what: "somebody has written hole 1 since", now: 8 },
    ])("hole 3 was scored over a file's figure nobody had read, and $what: both", ({ now }) => {
      const c = card();
      c.answered(undefined, { taken: false, writeNo: 7, readStill });
      c.drawnOver([null, null, null], [null, 6, null], []);
      c.pressed(1, 4);
      c.answered(undefined, { taken: false, writeNo: 7, readStill });
      c.drawnOver([null, 4, null], [null, 4, 5], []);
      c.pressed(2, 3);
      const sent = c.orderOf([null, 4, 3]);
      expect([sent?.seen, c.readAsSeen([null, 6, 5])], "CONTROL: it goes as of before the 6, and names both as they were seen").toEqual([5, [null, null, null]]);
      expect(c.answered(sent, { taken: false, writeNo: now, disputed: [1, 2], readStill })).toEqual([1, 2]);
    });

    it("a save that said no order: the holes as the club gave them; and one that was taken, or was lost: none", () => {
      expect(kept().answered(undefined, { taken: false, writeNo: 7, disputed: [1, 2], readStill })).toEqual([1, 2]);
      const [taken, lost] = [both(), both()];
      expect(taken.c.answered(taken.sent, { taken: true, writeNo: 8 })).toEqual([]);
      expect(lost.c.answered(lost.sent, { taken: false, readStill })).toEqual([]);
    });
  });

  /** The same, put to the club's own rule, with the numbers the club writes beside each hole. */
  describe("and what the club makes of it", () => {
    const BLANK: Card = [null, null, null];
    const STANDS: Card = [4, 6, null];
    /** Somebody gives hole 2 a 6 (the club's 6th write), and hole 1 goes in from this page (its 7th). */
    const atTheClub = () => {
      const c = card();
      const pageOf = (order: SaveFrom | undefined): Page => {
        if (order === undefined) throw new Error("CONTROL: this page says its order");
        return { key: `writer.${order.p}`, seen: order.seen, n: order.n };
      };
      c.pressed(0, 4);
      const first = c.orderOf([4, null, null]);
      const theirs = sendsAfter({ sends: readSends("", HOLES), no: 6, before: BLANK, after: [null, 6, null], page: null, took: [], whole: false });
      const judged = judgeSave({ page: pageOf(first), writeNo: 6, sends: theirs, sent: [4, null, null], stored: [null, 6, null], read: BLANK });
      expect(judged, "CONTROL: hole 1 goes in beside their 6").toEqual({ ok: true, write: [0], took: [0], notIn: [] });
      const sends = sendsAfter({ sends: theirs, no: 7, before: [null, 6, null], after: STANDS, page: pageOf(first), took: [0], whole: false });
      c.answered(first, { taken: true, writeNo: 7 });
      c.drawnOver([4, null, null], STANDS, []);
      /** This card as it is on the screen, sent by a page that has read what the club holds. */
      const saves = (cells: Card) => judgeSave({ page: pageOf(c.orderOf(cells)), writeNo: 7, sends, sent: cells, stored: STANDS, read: STANDS });
      return { c, saves };
    };
    const ASKED = { ok: false, disputed: [1] };
    const WRITTEN = { ok: true, write: [1], took: [1], notIn: [] };

    it.each([
      { what: "a 4", v: 4, at: 0, is: ASKED },
      { what: "a 4", v: 4, at: 500, is: WRITTEN },
      { what: "the box emptied", v: null, at: 0, is: ASKED },
      { what: "the box emptied", v: null, at: 500, is: WRITTEN },
      { what: "their own 6", v: 6, at: 0, is: { ok: true, write: [], took: [1], notIn: [] } },
    ])("$what, $at ms after their 6 was drawn: $is", ({ v, at, is }) => {
      const { c, saves } = atTheClub();
      wait(at);
      c.pressed(1, v);
      expect(saves([4, v, null])).toEqual(is);
    });

    it("a 5 at once, and a 4 a second later before anything was sent: their 6 is in dispute", () => {
      const { c, saves } = atTheClub();
      c.pressed(1, 5);
      wait(1_000);
      c.pressed(1, 4);
      expect(saves([4, 4, null])).toEqual(ASKED);
    });

    it("their own 6 at once, no save goes, and a 4 a minute later: it goes in", () => {
      const { c, saves } = atTheClub();
      c.pressed(1, 6);
      wait(60_000);
      c.pressed(1, 4);
      expect(saves([4, 4, null])).toEqual(WRITTEN);
    });

    it("a 4 at once, asked, and Keep mine in the same breath: it goes in, and is not asked twice", () => {
      const { c, saves } = atTheClub();
      c.pressed(1, 4);
      const sent = c.orderOf([4, 4, null]);
      expect(saves([4, 4, null])).toEqual(ASKED);
      expect(c.answered(sent, { taken: false, writeNo: 7, disputed: [1], readStill }), "and the page asks about hole 2").toEqual([1]);
      c.again([4, 4, null], [1]);
      expect(saves([4, 4, null])).toEqual(WRITTEN);
    });

    it("CONTROL: hole 3, which nobody else has scored, at once: it goes in", () => {
      const { c, saves } = atTheClub();
      c.pressed(2, 5);
      expect(saves([4, 6, 5])).toEqual({ ok: true, write: [2], took: [2], notIn: [] });
    });
  });
});
