/**
 * WHOSE STROKE INDEX DEALS A PLAYER'S STROKES (row 9a; the Golf Pro's ruling of 9 Dec 2026, binding).
 *
 * A set of tees may carry its own stroke index (a club with a men's and a women's card prints two). The ruling:
 *
 *   1. Own ball (stroke play by hole, Stableford, maximum score, a net skin, singles, four-ball): each player takes
 *      strokes on THEIR OWN set's index (Committee Procedures 5J(4); the USGA's guidance for mixed competitions).
 *   2. One ball a side (foursomes, greensomes, Chapman, scramble): ONE table. The table every player shares,
 *      else the course's. A committee may name another in its terms; that rung is not built (the union in the
 *      design leaves room for it).
 *   3. The cap for handicap purposes takes the Course Handicap; a maximum and a skin the playing handicap. Both on
 *      the player's own table. That is the caller's handicap, not this file's.
 *   4. Draws, flights and seeds read no index at all. Nothing here is asked by them.
 *   5. A set with no index of its own (empty or all blank) takes the course's. Its own PARS do not change that.
 *   6. A malformed index (not 1 to N each once) is NEVER dealt from: the course's is dealt and the refusal is
 *      returned so the committee can be told which set and why. It is never repaired and no figure is guessed.
 *
 * And across all six: a round already frozen keeps the strokes it was played off (`frozen`, below).
 *
 * PURE. Asked for the handicap cap (ruling 3) by `handicapCardFor` (services/handicap-card.ts, 11 Dec 2026). What a
 * COMPETITION gives does not ask it yet: row 9b wires it into `roundCard` and `matchPlayCard` (course-resolution.ts),
 * which are then its only other callers. The course's own index is NOT judged here: today a stored course index that is not a
 * permutation is dealt from, and refusing it would stop rounds in play (design section 5, a finding to place).
 *
 * Tests: `domain/__tests__/tee-index.test.ts` (the module) and `__tests__/matrix-tee-index.test.ts` (the ruling's
 * 63 cells, worked from the Rules by a route this file does not take).
 */

import { needsStrokeIndex, parseIndex } from "./no-stroke-index";

/** A set of tees as stored: `strokeIndex` is the Tee row's JSON column ("" when the set has none of its own). */
export interface PlayedTee {
  id: string;
  name: string;
  courseId: string;
  strokeIndex: string;
}

/** Why a set's own table was not dealt from. */
export type IndexRefusal = "not-once-each" | "wrong-length" | "another-course";

/** Which table a player (or a side) was dealt on, and why. */
export interface IndexUsed {
  source: "tee" | "course" | "frozen";
  /** The set asked for, also when its table was refused; null when the player is on no set. */
  tee: { id: string; name: string } | null;
  /** Non-null when a stored table was refused and the course's dealt instead. */
  refused: IndexRefusal | null;
}

export interface DealtIndex {
  strokeIndex: number[];
  used: IndexUsed;
}

/**
 * Every figure a whole number from 1 to 18, none twice (on eighteen figures: each of 1 to 18 exactly once).
 * THE ONE TEST of whether a list orders its holes: also asked of the holes a match was played over before its
 * toughest are named (`toughestHoles`, match-tiebreak.ts) and of a stored nine before it is ranked (hole-number.ts).
 */
export function onceEach(values: readonly number[]): boolean {
  const seen = new Set<number>();
  for (const v of values) {
    if (!Number.isInteger(v) || v < 1 || v > 18 || seen.has(v)) return false;
    seen.add(v);
  }
  return true;
}

/**
 * IS THIS A PUBLISHED ORDER OF HOLES (ruling 6)?
 *
 * `cardHoles` is the STORED card's holes (the length of its pars), never the round's: a nine played twice is still a
 * nine-hole card.
 * - An EIGHTEEN-hole card: eighteen figures, each of 1 to 18 exactly once. A nine is `wrong-length`.
 * - A NINE-hole card: either nine different whole figures from 1 to 18 (a nine's card may print odd or even
 *   figures; `rankNine` ranks them 1 to 9), or the club's own printed index for its two loops, eighteen long, each
 *   of 1 to 18 exactly once (`nineTwiceStrokeIndex` in `hole-number.ts`: "It wins").
 * Any other length, and any card that is neither nine nor eighteen, is `wrong-length`.
 */
export function strokeIndexRefusal(values: readonly number[], cardHoles: number): "not-once-each" | "wrong-length" | null {
  const lengthFits = cardHoles === 18 ? values.length === 18 : cardHoles === 9 && (values.length === 9 || values.length === 18);
  if (!lengthFits) return "wrong-length";
  return onceEach(values) ? null : "not-once-each";
}

/**
 * A SET'S OWN TABLE, as stored. Whether there is one is asked of the ONE parse and the ONE test the app has
 * (`parseIndex` and `needsStrokeIndex` in `card-trust.ts`), so this reader can never disagree with a card, a
 * board or the Courses screen about it: `""`, `[]`, all zeros or all blank, numerals stored as text, and stored
 * text that is not a list at all are NO index of its own (ruling 5): `null`, and the course's is dealt with no
 * refusal. Any other list is returned as `parseIndex` reads it for `strokeIndexRefusal` to judge: a blank place
 * among typed ones reads 0 (the "missing" marker) and is refused as not once each. Nothing is filled in.
 */
export function ownIndex(stored: string | null | undefined): number[] | null {
  const values = parseIndex(stored);
  return needsStrokeIndex(values) ? null : values;
}

function onCourse(courseIndex: readonly number[], tee: IndexUsed["tee"], refused: IndexRefusal | null): DealtIndex {
  return { strokeIndex: [...courseIndex], used: { source: "course", tee, refused } };
}

/**
 * THE TABLE ONE PLAYER IS DEALT ON (rulings 1, 3, 5, 6 and the freeze).
 *
 * - `frozen` is the round's record of the table the player was dealt on, when the round is frozen:
 *   `undefined` = not frozen (read the set as it is now); `null` = frozen before the record was kept, which every
 *   such round was dealt on the COURSE's; `""` = frozen on the course's; a JSON list = that table, whatever the set
 *   says now. A frozen table is judged like any other and never dealt from if malformed.
 * - Not frozen: the set's own table when it is a published order, else the course's. A set with no table of its
 *   own is the course's with NO refusal; a set from another course than the card's is refused (`another-course`).
 * - `courseIndex` is the card's, at full length, BEFORE any nine is narrowed and re-ranked (the caller narrows the
 *   table this returns, so Red's eighteen on a back nine is ranked as Red's).
 * - `cardHoles` is the STORED card's holes, never the round's (`strokeIndexRefusal`).
 */
export function dealtIndex(
  courseIndex: readonly number[],
  tee: PlayedTee | null,
  frozen: string | null | undefined,
  cardHoles: number,
  cardCourseId: string | undefined,
): DealtIndex {
  const asked = tee ? { id: tee.id, name: tee.name } : null;

  if (frozen !== undefined) {
    const table = ownIndex(frozen);
    if (table === null) return onCourse(courseIndex, asked, null);
    const refusal = strokeIndexRefusal(table, cardHoles);
    if (refusal) return onCourse(courseIndex, asked, refusal);
    return { strokeIndex: table, used: { source: "frozen", tee: asked, refused: null } };
  }

  if (!tee) return onCourse(courseIndex, null, null);
  const own = ownIndex(tee.strokeIndex);
  if (own === null) return onCourse(courseIndex, asked, null);
  if (cardCourseId !== undefined && tee.courseId !== cardCourseId) return onCourse(courseIndex, asked, "another-course");
  const refusal = strokeIndexRefusal(own, cardHoles);
  if (refusal) return onCourse(courseIndex, asked, refusal);
  return { strokeIndex: own, used: { source: "tee", tee: asked, refused: null } };
}

function sameTable(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function sameUse(a: IndexUsed, b: IndexUsed): boolean {
  return a.source === b.source && a.refused === b.refused && (a.tee?.id ?? null) === (b.tee?.id ?? null);
}

/**
 * ONE BALL A SIDE (ruling 2): the table every player shares, else the course's.
 *
 * `each` is every player's own `dealtIndex`, so the tables are compared AFTER fallback, never as tee ids: White
 * and Yellow (Yellow has none) share the course's; four on Red share Red's; Red and White do not, so the course's;
 * a refused Red counts as the course's. In match play `each` is every player in the MATCH (the ruling's words).
 */
export function oneBallIndex(courseIndex: readonly number[], each: readonly DealtIndex[]): DealtIndex {
  if (each.length === 0) return onCourse(courseIndex, null, null);
  const first = each[0];
  if (!each.every((d) => sameTable(d.strokeIndex, first.strokeIndex))) return onCourse(courseIndex, null, null);
  const used: IndexUsed = each.every((d) => sameUse(d.used, first.used))
    ? { ...first.used, tee: first.used.tee ? { ...first.used.tee } : null }
    : { source: first.used.source, tee: null, refused: null };
  return { strokeIndex: [...first.strokeIndex], used };
}
