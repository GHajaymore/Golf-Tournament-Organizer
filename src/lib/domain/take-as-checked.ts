import { needsStrokeIndex } from "./card-trust";
import { cardDifferences, type CardDifference } from "./course-directory";

/**
 * TAKING THE DIRECTORY'S CARD TAKES WHAT WAS CHECKED (D22-TAKE-AS-CHECKED, the Golf Product Lead's ruling of 22 Dec 2026, section
 * 3). The one rule, asked by `applySourceCard`; the Courses screen builds what it sends with `judgedOfCheck`.
 *
 * "Take the directory's card" may change exactly what the check showed, on that one course, and nothing else. It is allowed only
 * while BOTH sides are still what was compared:
 *   - the club's scoring card (pars and stroke index) is the one the check read, compared FIRST, before the directory is asked;
 *   - the directory's scoring card is the one the check showed: the same differences from the club's card, hole by hole.
 * Yardage alone moving does not refuse: nothing scores off it (`course-cards.md`). A refusal writes nothing at all.
 *
 * A TAKE PRESSED AGAIN IS THE SAME TAKE (23 Dec 2026). One that could not finish (H13-2: a match, a prize) says to press Take again,
 * and by then the club's card IS the one taken. Refused as "changed after you checked it", what it still owed was never finished.
 */

/** A scoring card: pars and stroke index, hole by hole. */
export interface ScoringCard {
  pars: number[];
  strokeIndex: number[];
}

/** What the secretary had in front of them when they pressed Take: the club's card and the directory's, as the check compared them. */
export interface Judged {
  club: ScoringCard;
  source: ScoringCard;
}

/** The ruling's words, shown where Take was pressed. */
export const TAKE_WORDS = {
  clubCardChanged:
    "This course's card was changed after you checked it, so nothing was taken. Check against the directory again to see the differences now.",
  directoryCardChanged: "The directory's card has changed since you checked it, so nothing was taken. Check again to see the new differences.",
  /** A take that names no comparison (a screen opened before this rule, or a hand-made request): nothing to take it against. */
  checkFirst: "Check against the directory first, so you can see what taking its card changes. Nothing was taken.",
} as const;

const holes = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length <= 18 && v.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 18);

/**
 * The payload as it arrived, or null when it is not a judged card. TypeScript types are erased at runtime: `applySourceCard` is a
 * public endpoint, so the shape is checked where it comes in, and a take that names no comparison is not a take of what was checked.
 */
export function judgedFrom(raw: unknown): Judged | null {
  if (!raw || typeof raw !== "object") return null;
  const { club, source } = raw as { club?: unknown; source?: unknown };
  const card = (c: unknown): ScoringCard | null => {
    if (!c || typeof c !== "object") return null;
    const { pars, strokeIndex } = c as { pars?: unknown; strokeIndex?: unknown };
    return holes(pars) && holes(strokeIndex) ? { pars: [...pars], strokeIndex: [...strokeIndex] } : null;
  };
  const a = card(club);
  const b = card(source);
  return a && b ? { club: a, source: b } : null;
}

const sameHoles = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((n, i) => n === b[i]);

/**
 * Whether two readings are the same scoring card. A stroke index that is missing is missing however it was handed over (the
 * stored eighteen zeros, or the screen's empty list: `needsStrokeIndex`), so a card with none is never read as moved for that.
 */
export function sameScoringCard(a: ScoringCard, b: ScoringCard): boolean {
  if (!sameHoles(a.pars, b.pars)) return false;
  if (needsStrokeIndex(a.strokeIndex) && needsStrokeIndex(b.strokeIndex)) return true;
  return sameHoles(a.strokeIndex, b.strokeIndex);
}

/** The club's card once this take is made: the directory's, with the club's own index where the directory has none (S2b). */
const onceTaken = ({ club, source }: Judged): ScoringCard => ({
  pars: source.pars,
  strokeIndex: needsStrokeIndex(source.strokeIndex) ? club.strokeIndex : source.strokeIndex,
});

const key = (d: CardDifference) => `${d.hole} ${d.field} ${d.ours} ${d.theirs}`;

/**
 * REQUIRED all three: what was judged, the club's card as the take reads it, and the directory's as it answers the take. The
 * refusal in the ruling's words, or null when both sides are still what was compared (or this very take is already on the
 * club's card, and is pressed again to finish). The club's card is asked first; the
 * directory's is judged by what the check SHOWED, its differences from the club's card, because that is what the secretary saw.
 */
export function takeRefusal(judged: Judged, clubNow: ScoringCard, directoryNow: ScoringCard | null): string | null {
  const asJudged = sameScoringCard(judged.club, clubNow);
  if (!asJudged && !sameScoringCard(onceTaken(judged), clubNow)) return TAKE_WORDS.clubCardChanged;
  if (directoryNow === null) return null;
  // Both against the club card as it is now, just found to be the one judged; or, once taken, against the one that was. An index it did
  // not have is the zeros of `judgedOfCheck`, so a directory index that moved since is still seen.
  const { pars, strokeIndex } = judged.club;
  const from = asJudged ? clubNow : { pars, strokeIndex: needsStrokeIndex(strokeIndex) ? pars.map(() => 0) : strokeIndex };
  const shown = cardDifferences(from, judged.source).map(key);
  const now = cardDifferences(from, directoryNow).map(key);
  return shown.length === now.length && shown.every((k, i) => k === now[i]) ? null : TAKE_WORDS.directoryCardChanged;
}

/**
 * What the Courses screen sends with Take: the club's card it held when Check was pressed, and the directory's card as the check
 * showed it, which is the club's card with each difference the check listed put in. REQUIRED both.
 */
export function judgedOfCheck(club: ScoringCard, differences: readonly CardDifference[]): Judged {
  const pars = [...club.pars];
  // A club card with no index is handed over as none at all: the directory card shown is then the zeros it was compared with.
  const strokeIndex = needsStrokeIndex(club.strokeIndex) ? club.pars.map(() => 0) : [...club.strokeIndex];
  for (const d of differences) {
    if (d.field === "par") pars[d.hole - 1] = d.theirs;
    else strokeIndex[d.hole - 1] = d.theirs;
  }
  return { club: { pars: [...club.pars], strokeIndex: [...club.strokeIndex] }, source: { pars, strokeIndex } };
}
