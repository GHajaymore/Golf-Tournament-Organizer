/**
 * What a club-library course stores for its card, from the boxes somebody filled in.
 *
 * AN EMPTY BOX IS NOT A PAR (Golf Pro ruling, 5 Dec 2026). `saveClubCourse` used to fill a blank par
 * with 4, a blank yardage with 400 and a blank index with 1..18, and then judge that invention with
 * `cardRefusal`, which passed it: a course saved by its name alone was stored as a real par-72 card
 * and every round on it was scored against pars nobody played.
 *
 * The rule, in this one place:
 *  - no par and no stroke index in any box: the course is saved with NO card (`""`, the empty-card
 *    convention the directory import already uses), so launch says "missing";
 *  - any box of the card's holes left blank once one is filled: refused, naming the hole;
 *  - yardage is optional and is never invented: blank boxes store 0, none at all stores `[]`.
 */

export type ClubCardToStore =
  | { ok: true; pars: string; yards: string; strokeIndex: string; hasCard: boolean; hasIndex: boolean }
  | { ok: false; error: string };

const filled = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/**
 * A stored column as the boxes of a card editor: a figure somebody entered, or an EMPTY box. The other half of
 * the rule above, for every screen that opens a stored card: a missing stroke index arrives as `[]` or as the
 * directory's eighteen zeros, and either is eighteen empty boxes, never 1 to 18 (S2b). Column by column, so a
 * course whose index alone is missing keeps its pars in view. `holes` is the card's own length: a nine-hole course
 * opens with nine boxes a row and saves as nine.
 */
export function cardBoxes(values: readonly number[], holes: number): string[] {
  return Array.from({ length: holes }, (_, i) => (filled(values[i]) ? String(values[i]) : ""));
}

const anyFilled = (values: number[], holes: number): boolean => {
  for (let i = 0; i < holes; i++) if (filled(values[i])) return true;
  return false;
};

/** The first hole (1-based) whose box is blank, or null when every box of the card is filled. */
function firstBlank(values: number[], holes: number): number | null {
  for (let i = 0; i < holes; i++) if (!filled(values[i])) return i + 1;
  return null;
}

export function clubCardToStore(
  card: { pars: number[]; yards: number[]; strokeIndex: number[] },
  holes: number,
): ClubCardToStore {
  const anyPar = anyFilled(card.pars, holes);
  const anyIndex = anyFilled(card.strokeIndex, holes);
  const yardsOnly = anyFilled(card.yards, holes);
  const yards = yardsOnly
    ? JSON.stringify(Array.from({ length: holes }, (_, i) => (filled(card.yards[i]) ? Math.round(card.yards[i]) : 0)))
    : "[]";

  if (!anyPar && !anyIndex) return { ok: true, pars: "", yards, strokeIndex: "", hasCard: false, hasIndex: false };

  const blankPar = firstBlank(card.pars, holes);
  if (blankPar !== null) return { ok: false, error: `Par is needed for hole ${blankPar}.` };
  const round = (values: number[]) => JSON.stringify(Array.from({ length: holes }, (_, i) => Math.round(values[i])));
  // Every par filled and EVERY index box blank: "par known, index missing" (stored, but read as no card until the index is added).
  if (!anyIndex) return { ok: true, pars: round(card.pars), yards, strokeIndex: "", hasCard: true, hasIndex: false };
  const blankIndex = firstBlank(card.strokeIndex, holes);
  if (blankIndex !== null) return { ok: false, error: `Stroke index is needed for hole ${blankIndex}.` };

  return { ok: true, pars: round(card.pars), yards, strokeIndex: round(card.strokeIndex), hasCard: true, hasIndex: true };
}
