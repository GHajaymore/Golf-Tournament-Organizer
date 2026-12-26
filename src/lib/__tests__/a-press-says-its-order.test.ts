import { describe, expect, it } from "vitest";
import { matchCardSender, sendAsMade } from "@/lib/domain/match-card-base";
import { openPage, PAST_A_COPY, pressesOnACard } from "@/lib/domain/page-presses";
import { cleanSaveFrom, type SaveFrom } from "@/lib/domain/save-order";
import { readSource } from "./source";

/**
 * THE ORDER A PAGE SAYS ITS PRESSES IN (24 Dec 2026, `domain/page-presses.ts`), and the one place it goes in a save. The rows at the
 * screens are in `every-press-is-judged-in-its-order.test.tsx`; what the club makes of it, in `save-order.test.ts`.
 */
const HOLES = 3;
const same = (a: unknown, b: unknown) => a === b;
const card = (page = openPage()) => pressesOnACard<number>({ holes: HOLES, writeNo: 5, same, page });
const numbers = (order: SaveFrom | undefined) => order?.n;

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
    c.drawnOver([4, 5, null], [7, 5, null]);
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
    c.answered(c.orderOf([4, 5, null]), { taken: false, writeNo: 9, disputed: [1] });
    expect(c.orderOf([4, 5, null])).toMatchObject({ seen: 5, n: [1, 2, null] });
    c.again([4, 5, null], [1]);
    expect(c.orderOf([4, 5, null])).toMatchObject({ seen: 9, n: [1, 3, null] });
  });

  it("is the match's number for one press on the whole of it", () => {
    const c = card();
    c.answered(undefined, { taken: false, writeNo: 12 });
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
