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

/** The card the old save invented for a name-only course: 18 x par 4, index 1..18, 18 x 400 yards. */
export function isPlaceholderCard(pars: string, yards: string, strokeIndex: string): boolean {
  const same = (json: string, want: number[]) => {
    try {
      const a = JSON.parse(json);
      return Array.isArray(a) && a.length === want.length && a.every((v, i) => v === want[i]);
    } catch {
      return false;
    }
  };
  return (
    same(pars, new Array(18).fill(4)) &&
    same(yards, new Array(18).fill(400)) &&
    same(strokeIndex, Array.from({ length: 18 }, (_, i) => i + 1))
  );
}

export type ClubCardToStore =
  | { ok: true; pars: string; yards: string; strokeIndex: string; hasCard: boolean; hasIndex: boolean }
  | { ok: false; error: string };

const filled = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** The first hole (1-based) whose box is blank, or null when every box of the card is filled. */
function firstBlank(values: number[], holes: number): number | null {
  for (let i = 0; i < holes; i++) if (!filled(values[i])) return i + 1;
  return null;
}

export function clubCardToStore(
  card: { pars: number[]; yards: number[]; strokeIndex: number[] },
  holes: number,
): ClubCardToStore {
  const anyPar = card.pars.slice(0, holes).some(filled);
  const anyIndex = card.strokeIndex.slice(0, holes).some(filled);
  const yardsOnly = card.yards.slice(0, holes).some(filled);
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
