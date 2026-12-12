import { writeWhatChanged, type CardCell, type HoleConflict } from "./card-write";

/**
 * WAS THIS HOLE PICKED UP: the one answer (A063, 11 Dec 2026).
 *
 * A Stableford pick-up is recorded as a number, net double bogey off the strokes the competition gives
 * (`stablefordPickUp`), so that the card is complete and the hole is worth no points. The number alone cannot
 * say which of two things happened: a player who HOLED OUT in exactly that figure has a score, and a player who
 * picked up has none (Rules 3.3b, 21.1b; a skin goes to the low score among the players who hole out; for
 * handicap a hole not holed out counts net double bogey off the COURSE handicap, Rules of Handicapping 3.1b and
 * 3.3). Every reader used to guess from the figure. `Scorecard.pickUpMarks` now holds what the scorer SAID, and
 * the figure is read only where nothing was said, and only by skins and the club handicap record: what a card publishes
 * (its gross total above all) takes a hole for a pick-up only where somebody said so (`saidPickedUp`, `card-points.ts`).
 *
 * Per hole: `true` picked up, `false` holed out, `null` not said (a row from before the mark, or a client that
 * sends none). Nothing is ever filled in by guessing: an old card reads exactly as it did.
 *
 * A card screen holds each hole's figure and its mark as one value (`KeptHole`, `phone-card.ts`).
 *
 * Not `TeamScorecard.pickedUp`, a partner's ball on a side's card, which has no figure beside it at all.
 * `a-pick-up-is-read-from-its-mark.test.ts` keeps this file the only one that decides.
 */
export type PickUpMark = boolean | null;

type Strokes = readonly (number | null)[];
type Marks = readonly PickUpMark[];

/** What a caller says about the holes it sends. `holed`: a number this door sends is a score somebody holed. */
export type Said = { kind: "marks"; marks: Marks } | { kind: "holed" } | { kind: "not-said" };

/**
 * The marks a payload carries, fitted to the round, or null when it is not a list of `true`, `false` and `null` no
 * longer than the round: refused, never repaired (the type on a server action is erased at runtime).
 */
export function cleanPickUpMarks(raw: unknown, holes: number): PickUpMark[] | null {
  if (!Array.isArray(raw) || raw.length > holes) return null;
  const out: PickUpMark[] = [];
  for (let i = 0; i < holes; i += 1) {
    const v: unknown = raw[i];
    if (v === null || v === undefined) out.push(null);
    else if (typeof v === "boolean") out.push(v);
    else return null;
  }
  return out;
}

/** The marks a row holds. Never throws: NULL, corrupt JSON or anything that is not a mark is "not said". */
export function storedPickUpMarks(json: string | null | undefined, holes: number): PickUpMark[] {
  let list: unknown[] = [];
  try {
    const parsed: unknown = json ? JSON.parse(json) : [];
    if (Array.isArray(parsed)) list = parsed;
  } catch {
    list = [];
  }
  return Array.from({ length: holes }, (_, i) => (typeof list[i] === "boolean" ? (list[i] as boolean) : null));
}

/** What the column stores: NULL while nothing has been said of any hole, so an unmarked card stays an unmarked card. */
export function pickUpMarksColumn(marks: Marks): string | null {
  return marks.some((m) => m !== null) ? JSON.stringify(marks) : null;
}

/**
 * The marks of a match's or a side's card, worked from its stored strokes (12 Dec 2026). Those cards keep no mark because
 * they need none: a ball picked up there has NO figure (`TeamScorecard.pickedUp`), so every number on one was put in as
 * a score, whatever it is. Null is "read it from the figure", which took a four-ball partner's holed 6 for a pick-up.
 */
export function everyFigureHoled(strokesJson: string): string | null {
  let list: unknown;
  try {
    list = JSON.parse(strokesJson);
  } catch {
    list = [];
  }
  return pickUpMarksColumn(Array.isArray(list) ? list.map((v) => (typeof v === "number" ? false : null)) : []);
}

/** The first hole (0-based) said to be picked up that has no figure recorded for it, or null. */
export function pickUpWithoutAFigure(strokes: Strokes, marks: Marks): number | null {
  const i = marks.findIndex((m, h) => m === true && (strokes[h] ?? null) === null);
  return i < 0 ? null : i;
}

/**
 * THE RULE. A mark is the authority whatever the figure, so a handicap corrected after play cannot un-pick a hole
 * and a holed score at the pick-up figure stays a score. The figure is read only where nothing was said. A blank
 * is never a RECORDED pick-up; what a blank counts as is each reader's own rule.
 */
export function holePickedUp(hole: { figure: number | null; mark: PickUpMark; pickUpFigure: number | null }): boolean {
  if (hole.figure === null) return false;
  if (hole.mark !== null) return hole.mark;
  return hole.pickUpFigure !== null && hole.figure === hole.pickUpFigure;
}

/**
 * The rule over a card. `offered` is `offersPickUp` for the round: where no pick-up is offered nothing was picked
 * up. `fromFigure` says which answers were read off the figure because nothing was said.
 */
export function pickUpsOf(
  strokes: Strokes,
  marks: Marks,
  pickUpFigureAt: (hole: number) => number | null,
  offered: boolean,
): { pickedUp: boolean[]; fromFigure: boolean[] } {
  const pickedUp = strokes.map(
    (v, i) => offered && holePickedUp({ figure: v ?? null, mark: marks[i] ?? null, pickUpFigure: pickUpFigureAt(i) }),
  );
  const fromFigure = strokes.map((v, i) => offered && (v ?? null) !== null && (marks[i] ?? null) === null);
  return { pickedUp, fromFigure };
}

/**
 * The card as two keepers compare it: "P" where a pick-up was said, else the figure. A holed 7 and a pick-up
 * recorded as 7 are different answers for one hole. A card with no pick-up said is its own strokes, unchanged, so
 * its revision is the one a phone from before the mark works out.
 */
export function cardCells(strokes: Strokes, marks: Marks): CardCell[] {
  return strokes.map((v, i) => (v == null ? null : marks[i] === true ? "P" : v));
}

/**
 * The marks after a write: what was said of a hole, or, where nothing was said, what the hole held while its
 * figure stands and nothing once the figure has moved (a mark is about the figure it was given with). `holed`
 * speaks only of the holes whose figure it changed. A blank hole carries no mark.
 */
export function marksAfterWrite(input: { storedStrokes: Strokes; storedMarks: Marks; written: Strokes; said: Said }): PickUpMark[] {
  const { storedStrokes, storedMarks, written, said } = input;
  return written.map((figure, i) => {
    if (figure == null) return null;
    const moved = figure !== (storedStrokes[i] ?? null);
    const mark = said.kind === "marks" ? (said.marks[i] ?? null) : said.kind === "holed" && moved ? false : null;
    if (mark !== null) return mark;
    return moved ? null : (storedMarks[i] ?? null);
  });
}

export type MarkedWrite =
  | { ok: true; card: (number | null)[]; marks: PickUpMark[] }
  | { ok: false; conflicts: HoleConflict[] };

/**
 * ONLY WHAT THIS CALLER CHANGED, ONLY IF STILL AS IT READ IT (`writeWhatChanged`), with the marks in the
 * comparison: a pick-up that landed since the caller read a blank is a conflict with the 7 it now sends, though
 * both are stored as a 7.
 *
 *   - A caller that says nothing of pick-ups is compared on figures alone, as it always was.
 *   - `readMarks` null is "this caller was never told the marks" (the console): the figure it read stands for the
 *     hole it read, so correcting a pick-up it saw as a 7 is not a conflict with itself.
 *   - A hole sent with no mark and the figure it was read with is not a change to that hole.
 *   - Where the figure sent is the one stored and nobody had said, a `false` sent with it is recorded.
 *   - A pick-up pressed again at a new figure is a change, though both are "P": the card's total moves.
 */
export function writeMarkedCard(input: {
  read: Strokes;
  readMarks: Marks | null;
  sent: Strokes;
  said: Said;
  stored: Strokes;
  storedMarks: Marks;
}): MarkedWrite {
  const { read, readMarks, sent, said, stored, storedMarks } = input;
  const after = (written: (number | null)[], words: Said): MarkedWrite => ({
    ok: true,
    card: written,
    marks: marksAfterWrite({ storedStrokes: stored, storedMarks, written, said: words }),
  });
  if (said.kind === "not-said") {
    const verdict = writeWhatChanged<number | null>({ read, sent, stored });
    return verdict.ok ? after(verdict.card, said) : verdict;
  }

  const size = Math.max(read.length, sent.length, stored.length);
  const holes = Array.from({ length: size }, (_, i) => i);
  const figure = (card: Strokes, i: number): number | null => card[i] ?? null;
  const sameAsRead = (i: number) => figure(sent, i) === figure(read, i);
  const sentMark = (i: number): PickUpMark => (said.kind === "marks" ? (said.marks[i] ?? null) : sameAsRead(i) ? null : false);

  const storedCells = cardCells(holes.map((i) => figure(stored, i)), storedMarks);
  const readCells = readMarks
    ? cardCells(holes.map((i) => figure(read, i)), readMarks)
    : holes.map((i) => (figure(read, i) === figure(stored, i) ? storedCells[i] : figure(read, i)));
  const sentCells = holes.map((i) =>
    sentMark(i) === null && sameAsRead(i) ? readCells[i] : figure(sent, i) !== null && sentMark(i) === true ? "P" : figure(sent, i),
  );

  const verdict = writeWhatChanged<CardCell>({ read: readCells, sent: sentCells, stored: storedCells });
  if (!verdict.ok) return verdict;
  // A pick-up pressed again at a new figure (the handicap was corrected since): "P" on both sides, so the comparison
  // above sees no change. Written only while the row still holds the figure this caller read.
  const pressedAgain = holes.filter(
    (i) => sentMark(i) === true && storedCells[i] === "P" && !sameAsRead(i) && figure(read, i) === figure(stored, i),
  );
  const wrote = new Set([...verdict.wrote, ...pressedAgain]);
  return after(
    holes.map((i) => figure(wrote.has(i) ? sent : stored, i)),
    {
      kind: "marks",
      marks: holes.map((i) => {
        if (wrote.has(i)) return sentMark(i);
        const sayHoled = said.kind === "marks" && sentMark(i) === false && (storedMarks[i] ?? null) === null && figure(sent, i) === figure(stored, i);
        return sayHoled ? false : null;
      }),
    },
  );
}
