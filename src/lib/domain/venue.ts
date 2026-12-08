/**
 * Tournaments with no fixed course.
 *
 * A club medal is played at the club. A society outing, an inter-club league
 * or a member-guest series is not: opponents arrange their own venue, week by
 * week, and the tournament has no course until somebody says where they
 * played. Until now setup insisted on a course up front, so those tournaments
 * were either set to a venue nobody used or left blank and unable to score.
 *
 * The rule this module exists to enforce: a card is never invented. Par and
 * stroke index decide net scores and shot allocation, so a guessed card is
 * not a smaller version of the right answer — it is a wrong result that looks
 * completely normal. Everything here either finds a real card or asks for one.
 */
import { MAX_SLOPE, MIN_SLOPE, parOfRatingsHoles } from "./handicap";
import { scoredCardPar, teeCard } from "./tee-par";

/** How a tournament decides where it is played. */
export type CourseMode = "fixed" | "open";

export const COURSE_MODES: Array<{ key: CourseMode; label: string; blurb: string }> = [
  {
    key: "fixed",
    label: "One course",
    blurb: "Every round is played at the same venue. Set it once and nobody is asked again.",
  },
  {
    key: "open",
    label: "No fixed course — players choose",
    blurb:
      "A league or {golfGroup} where each pairing arranges its own venue. Whoever enters the card names the course, and it is saved to the club's list for next time.",
  },
];

export function courseModeOf(value: string | null | undefined): CourseMode {
  return value === "open" ? "open" : "fixed";
}

/**
 * Does this match still need somebody to say where it was played?
 *
 * Only asked of an open-course tournament, and only when nothing in the
 * match → round → event chain has answered already. A fixed-course tournament
 * never asks, because it was answered at setup.
 */
export function needsVenue(
  mode: CourseMode,
  chain: {
    matchCourseId?: string | null;
    roundCourseId?: string | null;
    eventCourse?: string | null;
    /** The event carries a usable card of its own, whatever it is called.
     *  Checked as well as the name because an event can hold a saved custom
     *  card with the name left blank — asking "where did you play?" when the
     *  app already has a card is a question with no useful answer. */
    eventHasCard?: boolean;
  },
): boolean {
  if (mode !== "open") return false;
  if (chain.matchCourseId || chain.roundCourseId) return false;
  if (chain.eventHasCard) return false;
  return !(chain.eventCourse ?? "").trim();
}

/**
 * DOES SCORE ENTRY ASK WHERE A ROUND OR MATCH WAS PLAYED? (R12; phase 1 §3: "Played at" is a fact learnt on the day, not a
 * set-up question.) On the redesigned screen (`onlyForOpenCourse`) only for an open-course event, where each pairing arranges
 * its own venue and whoever enters the card names it; a fixed course was answered once at set-up and its tees have one home.
 * The old screen asks as it always did. One question for the match's picker and the round's, so they cannot differ; the
 * round's "no course set" block is NOT this: a round with nowhere to score against must still be told (`RoundVenue`).
 */
export function scoreEntryAsksWhere(p: { onlyForOpenCourse: boolean; openCourse: boolean }): boolean {
  return !p.onlyForOpenCourse || p.openCourse;
}

/**
 * Which nine, when only nine are played.
 *
 * Front and back are different golf: different pars, different stroke index,
 * and on most courses a different total. Nine holes scored against the wrong
 * half allocates shots on holes nobody played, so this is asked rather than
 * assumed — but only when there is something to ask about.
 */
export function needsNine(holes: number, nine: string | null | undefined): boolean {
  return holes === 9 && nine !== "front" && nine !== "back";
}

/* ── Matching a typed name to the club's list ─────────────────────────────
 *
 * The duplicate problem is the whole difficulty here. "Maketewah",
 * "Maketewah CC" and "maketewah country club" are one course, and left alone
 * they become three rows with three cards, of which two will be blank. So a
 * typed name is normalised hard and matched against what the club already
 * has before anything new is created.
 */

/** Course-name noise: the suffixes every club name carries, and punctuation. */
const SUFFIXES: Array<[RegExp, string]> = [
  [/\bcountry club\b/g, "cc"],
  [/\bgolf (?:and|&) country club\b/g, "cc"],
  [/\bgolf club\b/g, "gc"],
  [/\bgolf course\b/g, "gc"],
  [/\bgolf links\b/g, "gc"],
  [/\bgolf centre\b/g, "gc"],
  [/\bgolf center\b/g, "gc"],
  [/\bg\.?c\.?\b/g, "gc"],
  [/\bc\.?c\.?\b/g, "cc"],
];

/** Words that carry no identity — dropped so "The Links at X" matches "X". */
const STOPWORDS = new Set(["the", "at", "of", "on", "a", "an", "club", "course", "links"]);

export function normalizeCourseName(raw: string): string {
  let s = raw.toLowerCase().trim();
  // Punctuation first, so "St. Andrew's" and "St Andrews" converge.
  s = s.replace(/[.'`’]/g, "").replace(/[^a-z0-9&\s]/g, " ");
  for (const [re, to] of SUFFIXES) s = s.replace(re, to);
  const words = s.split(/\s+/).filter((w) => w && !STOPWORDS.has(w));
  return words.join(" ").trim();
}

/** The identifying part of a name, with the club-type suffix removed too. */
function coreOf(normalized: string): string {
  return normalized.replace(/\b(gc|cc)\b/g, "").replace(/\s+/g, " ").trim();
}

export interface CourseLike {
  id: string;
  name: string;
  city?: string;
  /**
   * Whether the stored row has a card, or is a name nobody has filled in.
   *
   * Carried through the match so a screen can tell the two apart: finding a
   * row is not the same as finding a CARD, and a screen that says "using the
   * club's saved card" for one of these has promised pars and a stroke index
   * that do not exist. Optional — matching does not depend on it, and a
   * caller that does not know says nothing rather than asserting a card.
   */
  hasCard?: boolean;
  /**
   * The sets this course is played from, carried through the match so a screen
   * can offer them.
   *
   * Same reasoning as `hasCard` above: matching does not depend on it, and a
   * caller that does not know says nothing. It is here rather than only on the
   * component's own type because a course reached by TYPING its name arrives
   * through `matchCourse`, and one reached by browsing does not — a screen
   * whose tee picker appeared for one route and not the other would be the
   * same question with two answers.
   */
  tees?: Array<TeeLike & { rated: boolean }>;
}

export type VenueMatch =
  | { kind: "exact"; course: CourseLike }
  | { kind: "suggest"; candidates: CourseLike[] }
  | { kind: "new"; name: string };

/**
 * What the venue screen may CLAIM about a course it has matched.
 *
 * A decision rather than a condition in JSX, and the reason is that it could
 * not otherwise be tested: the branch only renders once something has been
 * typed, and `renderToStaticMarkup` cannot type. Reverting the card check
 * inside the markup left every render test green — so the rule lives here,
 * where a test can ask it directly.
 *
 *   has-card   the club has this course AND a card for it: say so
 *   no-card    the club has the NAME and nothing else. Saying "using the
 *              club's saved card" here promises pars and a stroke index that
 *              do not exist, and the round then scores against nothing
 *   null       nothing matched exactly; the screen is still asking
 *
 * `hasCard` undefined means NOT KNOWN, which is treated as having one — a
 * caller that has not been updated should not put a warning on every course.
 */
export function exactCardClaim(found: VenueMatch | null): "has-card" | "no-card" | null {
  if (found?.kind !== "exact") return null;
  return found.course.hasCard === false ? "no-card" : "has-card";
}

/**
 * Resolve a typed course name against the club's saved courses.
 *
 * Never picks silently when it is unsure: an ambiguous name comes back as
 * suggestions for a human to choose from, because attaching a round to the
 * wrong course scores it against the wrong stroke index.
 */
export function matchCourse(typed: string, library: CourseLike[]): VenueMatch {
  const wanted = normalizeCourseName(typed);
  if (!wanted) return { kind: "new", name: typed.trim() };

  const exact = library.filter((c) => normalizeCourseName(c.name) === wanted);
  if (exact.length === 1) return { kind: "exact", course: exact[0] };
  if (exact.length > 1) return { kind: "suggest", candidates: exact };

  // "Maketewah" typed against a saved "Maketewah Country Club", or the
  // reverse — the same club, one of them abbreviated.
  const core = coreOf(wanted);
  const near = library.filter((c) => {
    const n = normalizeCourseName(c.name);
    const nCore = coreOf(n);
    if (!core || !nCore) return false;
    return nCore === core || n === core || nCore === wanted;
  });
  if (near.length === 1) return { kind: "exact", course: near[0] };
  if (near.length > 1) return { kind: "suggest", candidates: near };

  // Last resort: a shared prefix long enough not to be a coincidence. Only
  // ever a suggestion — "Oak Hill" and "Oak Ridge" must not merge.
  const prefixed = library.filter((c) => {
    const nCore = coreOf(normalizeCourseName(c.name));
    if (core.length < 5 || nCore.length < 5) return false;
    return nCore.startsWith(core) || core.startsWith(nCore);
  });
  if (prefixed.length) return { kind: "suggest", candidates: prefixed };

  return { kind: "new", name: typed.trim() };
}

/* ── Where a card can come from ───────────────────────────────────────────
 *
 * One interface, so the screen does not care which source answered. Today the
 * only source is the club's own library — a card entered once is reused by
 * every later round in the organization, which is what makes a league
 * practical after its first few weeks.
 *
 * A web or club-site lookup would be another implementation of this, and the
 * `confidence`/`sourceUrl` fields exist so it can never quietly become the
 * scoring truth: anything not `confirmed` has to be shown to a human before
 * it counts. That is deliberate. A stroke index scraped from the wrong tee
 * box gives every player the wrong shots on the wrong holes, and nothing
 * downstream would look unusual.
 */

export interface CourseCard {
  name: string;
  city: string;
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  /** confirmed = a human entered or checked it. proposed = needs review. */
  confidence: "confirmed" | "proposed";
  source: string;
  sourceUrl?: string;
}

export interface CourseCardProvider {
  /** Human-readable, shown when a lookup fails so the failure is legible. */
  readonly name: string;
  find(query: { name: string; city?: string }): Promise<CourseCard[]>;
}

/** The club's own saved courses. Always tried first, and always confirmed —
 *  somebody at this club typed or checked every one of these. */
export function libraryProvider(
  library: Array<CourseLike & { pars: number[]; yards: number[]; strokeIndex: number[] }>,
): CourseCardProvider {
  return {
    name: "This club's courses",
    async find({ name }) {
      const m = matchCourse(name, library);
      const hits =
        m.kind === "exact" ? [m.course] : m.kind === "suggest" ? m.candidates : [];
      return hits
        .map((h) => library.find((c) => c.id === h.id))
        .filter((c): c is NonNullable<typeof c> => !!c)
        .map((c) => ({
          name: c.name,
          city: c.city ?? "",
          pars: c.pars,
          yards: c.yards,
          strokeIndex: c.strokeIndex,
          confidence: "confirmed" as const,
          source: "club-library",
        }));
    },
  };
}

/**
 * Ask each provider in turn and stop at the first real answer.
 *
 * Order is the point: the club's own card beats anything found elsewhere,
 * because somebody at the club stood on the tee and checked it.
 */
export async function findCard(
  providers: CourseCardProvider[],
  query: { name: string; city?: string },
): Promise<{ cards: CourseCard[]; from: string } | null> {
  for (const p of providers) {
    try {
      const cards = await p.find(query);
      if (cards.length) return { cards, from: p.name };
    } catch {
      // A provider that is down must not block entering a card by hand.
      continue;
    }
  }
  return null;
}

/* ── Tees ─────────────────────────────────────────────────────────────────
 *
 * A card is not enough on its own. Course Handicap is
 *
 *     Index × (Slope / 113) + (Course Rating − Par)
 *
 * and slope, rating and par are all properties of the *tee*, not the course.
 * Two players off the same index playing the same course from blue and white
 * tees are owed different shots, and in a net match that difference is the
 * result. So a new course is not finished until at least one tee is rated.
 */

export interface TeeLike {
  id: string;
  courseId: string;
  name: string;
  courseRating: number;
  slopeRating: number;
  par: number;
  /**
   * REQUIRED (WA-3). `defaultTeeFor` sorts on it, so a list that dropped it
   * named a different default set (alphabetically first) from the one the
   * board priced (first by position). A projection that leaves it out must not compile.
   */
  position: number;
  /** Whose card the set is rated for. Read by the ladies' default (`ladiesTeeOn`). */
  gender?: string | null;
}

/**
 * The tee to rate a player against when they have not chosen one.
 *
 * Scoped to the course being played and ordered deliberately, because the
 * fallback used to be "whichever tee row came back first" from an unscoped
 * query over every club in the database — so a player with no tee set could
 * be rated off another organization's championship tees, and the shots they
 * gave or received were simply wrong.
 */
export function defaultTeeFor(courseId: string | null, tees: TeeLike[]): TeeLike | null {
  if (!courseId) return null;
  const mine = tees.filter((t) => t.courseId === courseId);
  if (!mine.length) return null;
  // A rated tee beats an unrated one — an unrated tee cannot produce a course
  // handicap at all, so preferring it would silently zero everyone's strokes.
  const rated = mine.filter((t) => t.slopeRating > 0 && t.courseRating > 0);
  const pool = rated.length ? rated : mine;
  return [...pool].sort(
    (a, b) => a.position - b.position || a.name.localeCompare(b.name),
  )[0];
}

/**
 * THE SET A ROUND OR A MATCH IS PLAYED FROM, ONCE ITS VENUE HAS BEEN WRITTEN.
 *
 * A tee belongs to ONE course, so the rule is one sentence: keep the set while
 * the course stays the same, clear it when the course changes — unless the
 * caller names the set itself (a string sets it, `null` clears it; the caller
 * checks a named set is on `next.courseId`).
 *
 * Two writers broke it in opposite directions (QA Director, 14 Nov):
 * `setStageCourse` cleared `Stage.teeId` on EVERY call that did not restate it,
 * so the rounds screen's **Which nine** — course and nine, no tees — threw away
 * the set the organizer chose on Score entry, and the round was priced off the
 * tournament's tees; `setMatchCourse` never touched `Match.teeId`, so a match
 * moved to another course kept a set from the old one. Both now ask this.
 */
export function teeAfterVenue(
  now: { courseId: string | null; teeId: string | null },
  next: { courseId: string | null; teeId?: string | null },
): string | null {
  if (next.teeId !== undefined) return next.courseId && next.teeId ? next.teeId : null;
  const sameCourse = (next.courseId ?? null) === (now.courseId ?? null);
  return sameCourse && next.courseId ? now.teeId ?? null : null;
}

/** The figures of a set of tees, as somebody typed them or a directory sent them. */
export interface TeeFigures {
  name: string;
  courseRating: number;
  slopeRating: number;
  par: number;
}

/** Why a tee was refused or questioned, for a caller that counts or flags rather than shows words. */
export type TeeReason =
  | "name"
  | "par"
  | "slope-range"
  | "rating-without-slope"
  | "slope-without-rating"
  | "rating-unusual"
  | "nine-against-eighteen"
  | "eighteen-against-nine"
  | "rating-impossible";

/** What a tee's figures are worth: what cannot be saved, and what may be saved after a yes. */
export interface TeeCheck {
  /** Cannot be saved as typed. */
  refusals: string[];
  /** May be saved once the person has said the figures are right ("They're right, save"). */
  questions: string[];
  /** One per refusal or question, in the same order (refusals first). */
  reasons: TeeReason[];
}

/** Ratings at or above this are refused at any par: no tee is rated 90 (the Golf Pro's S5 ruling 2). */
export const MAX_COURSE_RATING = 90;
/**
 * Questioned when the rating is more than par / 9 OVER par (8.0 at par 72, 4.0 at 36, 6.0 at 54). Also
 * the half-width of the nine-against-eighteen bands the refusal's words are chosen by.
 */
export const QUESTION_PAR_DIVISOR = 9;
/**
 * Questioned when the rating is more than par / 7.2 UNDER par (10.0 at par 72, 5.0 at 36, 7.5 at 54).
 * Wider than the over side by the Golf Pro's count review (8 Dec): against par / 9, 678 of the
 * catalogue's 906 questions were men's forward and family tees at 62-64 on a par 72 — real tees, and a
 * question that fires on real tees teaches people to press "They're right" without reading it.
 * By side, not by gender: forward tees run under par for men and women alike.
 */
export const UNDER_PAR_QUESTION_DIVISOR = 7.2;
/** Refused when the rating is further than par / 4.5 from par (16.0 at par 72, 8.0 at 36). */
export const REFUSE_PAR_DIVISOR = 4.5;

/** A figure to one decimal, as a scorecard prints a rating: 81.4, 9.4. */
export const ratingFigure = (n: number) => (Math.round(Math.abs(n) * 10) / 10).toFixed(1);

/**
 * THE ONE RULE FOR A SET OF TEES' FIGURES (the Golf Pro's S5 ruling, 8 Dec 2026).
 *
 * Rule 6.1a adds Course Rating - Par to every player's strokes one for one, so a rating typed ten
 * strokes wrong gives the whole field ten wrong strokes. The Rules print no range for a Course
 * Rating; what they fix is that the rating and the par describe the SAME holes. So the rating is
 * judged against the par beside it, scaled by that par, which works for nine, twelve and eighteen
 * holes without guessing which:
 *
 * - d = Course Rating - Par, compared at full precision (never rounded first);
 * - QUESTIONED when d > par / 9 (over par) or d < -par / 7.2 (under par): real but rare (women rated
 *   off the back tees at +9 to +11; men's tees under 4,600 yards), and it catches the slipped tens
 *   digit (71.3 typed 81.3, or 61.3);
 * - REFUSED when |d| > par / 4.5, or the rating is 90 or more: no real tee is there, and what lands
 *   there is a nine-hole rating against an eighteen-hole par (or the reverse), or a figure typed
 *   into the wrong box. Exactly on either line is the milder answer.
 *
 * Slope runs 55 to 155 (Rules of Handicapping, Definitions). 0 and 0 together mean "not rated yet":
 * the conversion reads it as play off the index. One of the pair without the other is refused.
 *
 * There used to be two validators that disagreed (an absolute 25-90 here, an absolute floor of 55
 * in `saveTee`'s `teeProblem`, which refused every nine-hole and par-3 rating). The floors are gone:
 * the difference rule replaces them. Every door that writes a tee asks it (8 Dec 2026): `saveTee`,
 * `nameMatchVenue` and the directory import (`importedTee`), each against `parJudgedFor`. Still owed,
 * in files other work holds: the QUESTION's confirm in TeeEditor, and VenuePrompt's pre-filled 72.
 */
export function teeCheck(tee: TeeFigures): TeeCheck {
  const refusals: string[] = [];
  const questions: string[] = [];
  const refusalReasons: TeeReason[] = [];
  const questionReasons: TeeReason[] = [];
  const refuse = (reason: TeeReason, words: string) => {
    refusalReasons.push(reason);
    refusals.push(words);
  };

  if (!tee.name.trim()) refuse("name", "Give the tees the name printed on the card — Blue, White, Red.");

  const parOk = Number.isFinite(tee.par) && tee.par >= 27 && tee.par <= 80;
  if (!parOk) refuse("par", "Par for these tees looks wrong.");

  const rating = tee.courseRating;
  const slope = tee.slopeRating;
  const notRated = rating === 0 && slope === 0;
  if (!notRated) {
    if (slope !== 0 && !(slope >= MIN_SLOPE && slope <= MAX_SLOPE)) {
      refuse(
        "slope-range",
        `Slope Rating is between ${MIN_SLOPE} and ${MAX_SLOPE} (113 is standard). Leave it at 0 if you don't have it yet.`,
      );
    }
    if (rating !== 0 && slope === 0) {
      refuse("rating-without-slope", "A Course Rating without a Slope Rating can't be used. Enter both, or neither.");
    } else if (rating === 0 && slope !== 0) {
      refuse("slope-without-rating", "A Slope Rating without a Course Rating can't be used. Enter both, or neither.");
    } else if (parOk) {
      const verdict = ratingAgainstPar(rating, tee.par);
      if (verdict) {
        if (verdict.reason === "rating-unusual") {
          questionReasons.push(verdict.reason);
          questions.push(verdict.words);
        } else {
          refuse(verdict.reason, verdict.words);
        }
      }
    }
  }
  return { refusals, questions, reasons: [...refusalReasons, ...questionReasons] };
}

/** A rating against the par of the same tees: nothing to say, a question, or a refusal (see `teeCheck`). */
function ratingAgainstPar(rating: number, par: number): { reason: TeeReason; words: string } | null {
  if (!Number.isFinite(rating)) {
    return { reason: "rating-impossible", words: "Course Rating: type the figure from the scorecard for these tees, like 71.3." };
  }
  const cr = ratingFigure(rating);
  const d = rating - par;
  const refused = Math.abs(d) > par / REFUSE_PAR_DIVISOR || rating >= MAX_COURSE_RATING || rating < 0;
  if (refused) {
    // Words by WHICH mistake it looks like: a nine against an eighteen, the reverse, or neither.
    if (Math.abs(rating - par / 2) <= par / QUESTION_PAR_DIVISOR) {
      return {
        reason: "nine-against-eighteen",
        words: `A Course Rating of ${cr} looks like a nine-hole rating, and par ${par} is for eighteen holes. Type both for the same holes.`,
      };
    }
    if (Math.abs(rating - 2 * par) <= (2 * par) / QUESTION_PAR_DIVISOR) {
      return {
        reason: "eighteen-against-nine",
        words: `A Course Rating of ${cr} looks like an eighteen-hole rating, and par ${par} is for nine holes. Type both for the same holes.`,
      };
    }
    return {
      reason: "rating-impossible",
      words: `A Course Rating of ${cr} and par ${par} can't both be right for one set of tees. Check both on the scorecard.`,
    };
  }
  const over = d > par / QUESTION_PAR_DIVISOR;
  const under = d < -par / UNDER_PAR_QUESTION_DIVISOR;
  if (over || under) {
    // "Most tees are within N": the line on the side that fired, to a whole stroke (8 over, 10 under at par 72).
    const within = Math.round(par / (over ? QUESTION_PAR_DIVISOR : UNDER_PAR_QUESTION_DIVISOR));
    return {
      reason: "rating-unusual",
      words: `Check these two figures. A Course Rating of ${cr} is ${ratingFigure(d)} strokes ${d > 0 ? "over" : "under"} par ${par}. Most tees are within ${within}. Look at the scorecard for these tees.`,
    };
  }
  return null;
}

/**
 * What stops a tee being saved, in the words the person entering it needs: `teeCheck`'s refusals.
 * A QUESTION is not here — it is saved after a yes, and a caller that cannot ask it yet saves it.
 */
export function teeProblems(tee: TeeFigures): string[] {
  return teeCheck(tee).refusals;
}

/**
 * THE PAR A TEE'S RATING IS JUDGED AGAINST: the par the round is SCORED from, because that is the
 * comparator that decides strokes (the Golf Pro's count review, 8 Dec 2026). That is the board's
 * `cardParOf` — `scoredCardPar(teeCard(Tee.pars, course.pars), tee)`, the typed par only where neither
 * card is usable — with one correction: `scoredCardPar` counts a nine-hole card twice (the par of an
 * eighteen), and beside a nine-hole course's own rating (36.3) that doubled 72 would refuse a real
 * figure. So a nine-hole card's rating is judged against the par of the holes it is for
 * (`parOfRatingsHoles`, the one answer `nineHoleTee` prices from): 36 beside 36.3, 72 beside a doubled
 * 72.6. An eighteen-hole card, or none, is judged as it stands, so a nine's rating against an
 * eighteen's par is still refused (S5).
 *
 * `card` is REQUIRED (null where there is none, `teeCard`'s answer): a caller that could leave it out
 * would judge against the typed par, which is the comparator the round does not use.
 */
export function parJudgedFor(courseRating: number, card: { pars: readonly number[] } | null, stored: { par: number }): number {
  const cardPar = scoredCardPar(card, stored);
  const nineHoleCard = teeCard(card?.pars, null)?.pars.length === 9;
  return nineHoleCard ? parOfRatingsHoles(courseRating, cardPar) : cardPar;
}

/** What the directory import does with one tee: what it saves, and the flag the tee list shows. */
export interface ImportedTee {
  kind: "fits" | "questioned" | "refused" | "not-judged";
  /** The figures to store: as published, except a REFUSED tee's rating and slope, which are 0/0 (not rated). */
  save: { courseRating: number; slopeRating: number; par: number };
  /** The par it was judged against (`parJudgedFor`). */
  judgedPar: number;
  /** The words on the tee list, or null when there is nothing to say. */
  flag: string | null;
  /** `teeCheck`'s reasons, for a caller that counts. Empty when not judged or it fits. */
  reasons: TeeReason[];
}

/**
 * WHAT THE DIRECTORY IMPORT DOES WITH ONE TEE (the Golf Pro's S5 ruling 2 and count review, 8 Dec 2026).
 * AN IMPORTED TEE IS NEVER DROPPED FOR AN ODD FIGURE. Judged by `teeCheck` against `parJudgedFor`, then:
 * - questioned: saved as published, flagged;
 * - refused (a rating against par no tee can be, a slope outside 55-155, one of the pair without the
 *   other): name, gender and par kept, rating and slope saved 0/0, so the round falls back to the raw
 *   index rather than pricing every player off an impossible figure; the refused figures are in the
 *   flag. A corrected figure is never invented;
 * - NO usable par: NOT JUDGED, never refused. The figures are not wrong, they cannot be checked; they are
 *   saved as published and flagged. Pricing is unchanged by it (`courseHandicapExact` drops the
 *   Course Rating - Par term when par is 0). A person TYPING a tee is still refused a par outside 27-80
 *   (`teeCheck`); this is the import's answer only.
 *
 * Yardage is never read here: it is never a reason to discard a card or a tee (`docs/claude/course-cards.md`).
 * Called by `importCourseFromDirectory` (src/app/actions/courses.ts); the read-only count
 * (`scripts/count-tee-ratings-against-par.ts`) reaches it through `scripts/imported-tee.ts`.
 */
export function importedTee(tee: TeeFigures, card: { pars: readonly number[] } | null): ImportedTee {
  const published = { courseRating: tee.courseRating, slopeRating: tee.slopeRating, par: tee.par };
  const judgedPar = parJudgedFor(tee.courseRating, card, { par: tee.par });
  const check = teeCheck({ ...tee, name: tee.name || "-", par: judgedPar });
  const refusals = check.reasons.slice(0, check.refusals.length).filter((r) => r !== "name");
  const parKnown = !refusals.includes("par");
  const figureRefusals = refusals.filter((r) => r !== "par");
  const cr = ratingFigure(tee.courseRating);
  if (figureRefusals.length) {
    return {
      kind: "refused",
      save: { ...published, courseRating: 0, slopeRating: 0 },
      judgedPar,
      // The ruling's words where there is a par to name; drafted words for the UX Writer where there is not.
      flag: parKnown
        ? `Rating not used: ${cr} and slope ${tee.slopeRating} don't fit par ${judgedPar}. Type them from the scorecard.`
        : `Rating not used: ${cr} and slope ${tee.slopeRating} can't be used together. Type them from the scorecard.`,
      reasons: figureRefusals,
    };
  }
  if (!parKnown) {
    return {
      kind: "not-judged",
      save: published,
      judgedPar,
      flag: "No par for these tees yet. Add the scorecard and the rating will be checked against it.",
      reasons: [],
    };
  }
  if (check.questions.length) {
    return {
      kind: "questioned",
      save: published,
      judgedPar,
      flag: `Check the rating: ${cr} against par ${judgedPar} is unusual.`,
      reasons: check.reasons.slice(check.refusals.length),
    };
  }
  return { kind: "fits", save: published, judgedPar, flag: null, reasons: [] };
}

/**
 * Is this card usable for scoring?
 *
 * Par and stroke index are the two that matter: par decides Stableford points
 * and every "±" on a leaderboard, stroke index decides which holes a handicap
 * falls on. Yardage is presentation only. A stroke index must be a complete
 * permutation of 1..n — a duplicated or missing number means some hole gets
 * two shots and another none.
 */
export function cardProblems(
  card: { pars: number[]; strokeIndex: number[] },
  holes: 9 | 18,
  /**
   * Whether a card with NO stroke index at all is usable to this caller.
   *
   * False everywhere by default, because the default caller is one that is
   * about to allocate handicap strokes. See the branch that reads it.
   */
  allowMissingIndex = false,
): string[] {
  const problems: string[] = [];
  const pars = card.pars.slice(0, holes);
  const si = card.strokeIndex.slice(0, holes);

  if (pars.length !== holes || pars.some((p) => !Number.isFinite(p) || p < 3 || p > 6)) {
    problems.push(`Par is needed for all ${holes} holes, and each must be between 3 and 6.`);
  }
  if (si.length !== holes) {
    problems.push(`Stroke index is needed for all ${holes} holes.`);
  } else if (si.every((v) => !v) && allowMissingIndex) {
    /**
     * KEPT, NOT THROWN AWAY (2026-09-19).
     *
     * Measured on the catalogue that day: 1,442 of 2,469 courses had been
     * fetched and REFUSED, and "no stroke index at all" was one of the largest
     * reasons. The pars on those cards were fine. Refusing the whole card for
     * a missing index throws away the par of every hole — the thing Stableford
     * and every ± on a leaderboard are computed from — because one other
     * column was empty, which is the shape CLAUDE.md warns about at length: "a
     * guard that refuses a real golf course is worse than no guard".
     *
     * So a caller that can COPE with a missing index (the directory importer,
     * which stores what it got) passes `allowMissingIndex` and gets the card.
     * A caller that cannot — anything about to allocate handicap strokes —
     * does not, and still gets the refusal, because allocating shots off an
     * index that does not exist is the invisible error this file exists to
     * prevent.
     */
  } else if (si.every((v) => !v)) {
    /**
     * ABSENT is not SCRAMBLED, and saying so matters.
     *
     * A source that returns no stroke index at all arrives here as a full-length
     * array of zeroes, which then failed the permutation check and told the club
     * their index "must use each number from 1 to 18 exactly once". That reads as
     * an accusation that the card is jumbled, and sends somebody hunting for a
     * transcription error in a card that never had an index to begin with.
     * Abbey Par 3 is the example: eighteen genuine par-3 holes, every stroke
     * index empty.
     *
     * Still refused either way — handicap shots cannot be allocated without an
     * index — but the refusal now names the actual next move, which is to type
     * the index off the club's own card.
     */
    problems.push(
      `No stroke index was given for any hole, so handicap strokes cannot be allocated.`,
    );
  } else {
    const sorted = [...si].sort((a, b) => a - b);
    const expected = Array.from({ length: holes }, (_, i) => i + 1);
    if (sorted.some((v, i) => v !== expected[i])) {
      problems.push(
        `Stroke index must use each number from 1 to ${holes} exactly once — otherwise handicap strokes land on the wrong holes.`,
      );
    }
  }
  return problems;
}
