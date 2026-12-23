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

import { isRatedSet, MAX_SLOPE, MIN_SLOPE, teeIsForWomen } from "./handicap";
import { teeParToStore } from "./tee-par";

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
 * IS "WHERE WAS THIS PLAYED?" ASKED IN PLACE OF THE CARD? Only of a match nobody has scored: its strokes cannot be placed until
 * somebody says. One with a result drew the question too, and the result was off the screen of whoever had come to check it
 * (19 Dec 2026). That one keeps its card, and the question sits beneath it. A concession and a typed margin are results.
 */
export function asksWhereBeforeScoring(m: {
  venueNeeded?: boolean;
  holes: readonly unknown[];
  aStrokes?: readonly unknown[];
  bStrokes?: readonly unknown[];
  resultOnly?: unknown;
  forfeitedBy?: string;
}): boolean {
  const any = (xs?: readonly unknown[]) => (xs ?? []).some((x) => x !== null && x !== undefined);
  return m.venueNeeded === true && !any(m.holes) && !any(m.aStrokes) && !any(m.bStrokes) && !m.resultOnly && !m.forfeitedBy;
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
  const rated = mine.filter(isRatedSet);
  const usable = rated.length ? rated : mine;
  /**
   * AND NOT A WOMEN'S SET WHILE THE COURSE HAS ANOTHER (H13-13, the Golf Product Lead, 22 Dec 2026). A directory card
   * often lists the women's sets first, and the first by position then priced every man, and everybody with no gender
   * recorded, off a women's rating: 12.4 off Red 75.6 / 134 is 19 where the men's White 70.1 / 125 gives 13. Nobody
   * chose it, so the default is the committee's standard set; the ladies' set follows a recorded "F" (`ladiesTeeOn`).
   * A course with women's sets only still prices off one of them, never off the bare index.
   */
  const open = usable.filter((t) => !teeIsForWomen(t.gender));
  const pool = open.length ? open : usable;
  return [...pool].sort(
    (a, b) => a.position - b.position || a.name.localeCompare(b.name),
  )[0];
}

/**
 * WHICH COURSE A LIST OF TEES IS AT, where nobody named a course (19 Dec 2026): the course of the first chosen set still in the list,
 * else the only course they are all at, else null. Null is an answer: several courses and nothing chosen, so none of these sets is
 * the round's. Asked for a card typed onto the tournament, and for a round whose course is not chosen yet.
 */
export function courseOfSets(sets: readonly { id: string; courseId: string }[], chosen: readonly (string | null | undefined)[]): string | null {
  for (const id of chosen) {
    const set = id ? sets.find((t) => t.id === id) : undefined;
    if (set) return set.courseId;
  }
  return new Set(sets.map((t) => t.courseId)).size === 1 ? sets[0].courseId : null;
}

/**
 * THE TOURNAMENT'S TEES, ONLY WHERE SOMEBODY CHOSE THEM (19 Dec 2026): for publishing's question, and the screens that show a
 * choice. A set the app kept when a second course was added (`keepTheSetInUse`) is played off and is nobody's choice. Never for
 * strokes: those are worked from `defaultTeeId` as it stands.
 */
export function chosenEventTee(event: { defaultTeeId: string | null; defaultTeeKept: boolean }): string | null {
  return event.defaultTeeKept ? null : event.defaultTeeId;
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

/**
 * THE MATCHES THAT MOVE WITH THEIR ROUND, when the round is put on another course or another nine (13 Dec 2026).
 *
 * A match with no course of its own follows its round and needs nothing written. "Play a match" used to write the round's
 * course on the match as well, so a round moved afterwards left its match at the old club: priced off the old tees, and
 * its strokes on the old card's holes, with no screen to put it right.
 *
 * HOW A FOLLOWER IS TOLD FROM A CHOICE, off the rows. In a casual round no screen asks where the match was played, so a
 * course on its match was copied there and follows; a set of tees is only ever named by a person (`nameMatchVenue`), so a
 * match with one keeps its venue. In every other tournament a match's course is written by the presses that name it, and by
 * the app on a match already played where players choose (`Match.courseKept`). Either way it is where that match was played,
 * so it is always kept, the round's own course included.
 *
 * The nine is the same question: a casual match still on the nine the round was on goes to the round's new one, and a
 * match somebody put on the other nine stays there. Written out rather than left to inherit, because Score entry asks
 * which nine of a match that names none.
 *
 * Returns what to write, for the matches that move and no others.
 */
export function matchesFollowingTheRound(
  casual: boolean,
  round: { courseId: string | null; nine: string },
  next: { courseId: string | null; nine: string },
  matches: ReadonlyArray<{ id: string; courseId: string | null; teeId: string | null; nine: string }>,
): Array<{ id: string; data: { courseId?: null; nine?: string } }> {
  if (!casual) return [];
  const courseMoves = (round.courseId ?? null) !== (next.courseId ?? null);
  const nineMoves = round.nine !== next.nine;
  return matches.flatMap((m) => {
    if (m.teeId) return [];
    const data = {
      ...(courseMoves && m.courseId ? { courseId: null } : {}),
      ...(nineMoves && m.nine === round.nine ? { nine: next.nine } : {}),
    };
    return Object.keys(data).length > 0 ? [{ id: m.id, data }] : [];
  });
}

/**
 * A CASUAL ROUND'S HOME MOVES WITH IT (13 Dec 2026): the courses the event is played on, after its one round is put on another.
 *
 * A casual round is one round at one course, and "Play a match" writes that course three times: on the event, on the event's
 * list of venues and on the round. Moving only the round left the old course on the other two, and where the NEW course has no
 * tees on file `teeForPlay` ends at "the first set there is": the old course's. So a match moved from rated whites to a card
 * with no tees kept six strokes where the same match set up there gives four. Moved whole, it is the round it would have been.
 *
 * Null when there is nothing to move: a tournament (its home is its own answer, and its other rounds read it), an event of
 * several rounds, a round sent back to "the event's course", or a round already at home. `keep` is every course still played
 * on, so a match that keeps a venue somebody named with its tees keeps that course's card and ratings too.
 */
export function casualHomeAfter(
  casual: boolean,
  rounds: number,
  home: string | null,
  next: string | null,
  matchCourses: ReadonlyArray<string | null>,
): { courseId: string; keep: string[] } | null {
  if (!casual || rounds !== 1 || !next || next === home) return null;
  return { courseId: next, keep: [...new Set([next, ...matchCourses.flatMap((c) => c ?? [])])] };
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
  | "rating-impossible";

/** What a tee's figures are worth: what cannot be saved, and what is saved with a warning. */
export interface TeeCheck {
  /** Cannot be saved as typed. */
  refusals: string[];
  /** A WARNING: said beside the figures, and never stops a save. */
  questions: string[];
  /** One per refusal or question, in the same order (refusals first). */
  reasons: TeeReason[];
}

/** Ratings at or above this are refused at any par: no tee is rated 90 (the Golf Pro's S5 ruling 2). */
export const MAX_COURSE_RATING = 90;
/** Questioned when the rating is more than par / 9 OVER par: 8.0 at par 72, 6.0 at 54. */
export const QUESTION_PAR_DIVISOR = 9;
/**
 * Questioned when the rating is more than par / 7.2 UNDER par: 10.0 at par 72, 7.5 at 54. Wider than the over
 * side by the Golf Pro's count review (8 Dec): forward and family tees at 62 to 64 on a par 72 are real, and a
 * question that fires on real tees teaches people to press past it. By side, not by gender.
 */
export const UNDER_PAR_QUESTION_DIVISOR = 7.2;
/** Refused when the rating is further than par / 4.5 from par: 16.0 at par 72. */
export const REFUSE_PAR_DIVISOR = 4.5;

/** A figure to one decimal, as a scorecard prints a rating: 81.4, 9.4. */
export const ratingFigure = (n: number) => (Math.round(Math.abs(n) * 10) / 10).toFixed(1);

/**
 * THE ONE RULE FOR A SET OF TEES' FIGURES (S5, the Golf Pro's ruling, 8 Dec 2026).
 *
 * Rule 6.1a adds Course Rating - Par to every player's strokes one for one, so a rating typed ten
 * strokes wrong gives the whole field ten wrong strokes. The Rules print no range for a Course
 * Rating, so it is judged against the par of the same tees, scaled by that par:
 *
 * - d = Course Rating - Par, at full precision (never rounded first);
 * - QUESTIONED, a warning, when d > par / 9 or d < -par / 7.2: real but rare, and it catches the slipped
 *   tens digit (71.3 typed 81.3, or 61.3). Over 7,491 rated sets in the directory's cards, 1.4%;
 * - REFUSED when |d| > par / 4.5, or the rating is 90 or more: no real tee is there, and what lands there
 *   is a nine-hole rating against an eighteen-hole par or a figure typed into the wrong box (0.3%).
 *   Exactly on a line is the milder answer.
 *
 * `par` is the par the round is PRICED from (`teeParToStore`: the card's, for eighteen holes), which is
 * why a nine's own rating is refused: the app holds eighteen-hole ratings and halves them for a nine, so
 * 35.8 beside a nine counted twice would take 36 strokes from everybody.
 *
 * Slope runs 55 to 155 (Rules of Handicapping, Definitions). 0 and 0 together mean "not rated yet":
 * the conversion reads it as play off the index. One of the pair without the other is refused.
 *
 * Every door that writes a tee asks it: `saveTee`, `nameMatchVenue` and the directory import
 * (`importedTee`). There were two validators here that disagreed, and the import had none.
 */
export function teeCheck(tee: TeeFigures): TeeCheck {
  const refused: { reason: TeeReason; words: string }[] = [];
  const questioned: { reason: TeeReason; words: string }[] = [];

  if (!tee.name.trim()) refused.push({ reason: "name", words: "Give the tees the name printed on the card — Blue, White, Red." });
  const parOk = Number.isFinite(tee.par) && tee.par >= 27 && tee.par <= 80;
  if (!parOk) refused.push({ reason: "par", words: "Par for these tees looks wrong." });

  const { courseRating: rating, slopeRating: slope } = tee;
  if (rating !== 0 || slope !== 0) {
    if (slope !== 0 && !(slope >= MIN_SLOPE && slope <= MAX_SLOPE)) {
      refused.push({
        reason: "slope-range",
        words: `Slope Rating is between ${MIN_SLOPE} and ${MAX_SLOPE} (113 is standard). Leave it at 0 if you don't have it yet.`,
      });
    }
    if (slope === 0) {
      refused.push({ reason: "rating-without-slope", words: "A Course Rating without a Slope Rating can't be used. Enter both, or neither." });
    } else if (rating === 0) {
      refused.push({ reason: "slope-without-rating", words: "A Slope Rating without a Course Rating can't be used. Enter both, or neither." });
    } else if (parOk) {
      const said = ratingAgainstPar(rating, tee.par);
      if (said) (said.reason === "rating-unusual" ? questioned : refused).push(said);
    }
  }
  return {
    refusals: refused.map((r) => r.words),
    questions: questioned.map((q) => q.words),
    reasons: [...refused, ...questioned].map((r) => r.reason),
  };
}

/** A rating against the par of the same tees: nothing to say, a question, or a refusal (see `teeCheck`). */
function ratingAgainstPar(rating: number, par: number): { reason: TeeReason; words: string } | null {
  if (!Number.isFinite(rating)) {
    return { reason: "rating-impossible", words: "Course Rating: type the figure from the scorecard for these tees, like 71.3." };
  }
  const cr = ratingFigure(rating);
  const d = rating - par;
  if (Math.abs(d) > par / REFUSE_PAR_DIVISOR || rating >= MAX_COURSE_RATING || rating < 0) {
    // Words by WHICH mistake it looks like: a nine's rating, or neither.
    return Math.abs(rating - par / 2) <= par / QUESTION_PAR_DIVISOR
      ? {
          reason: "nine-against-eighteen",
          words: `A Course Rating of ${cr} looks like a nine-hole rating, and par ${par} is for eighteen holes. Type the rating for eighteen: on a nine-hole course that is twice the nine's, with the same slope.`,
        }
      : {
          reason: "rating-impossible",
          words: `A Course Rating of ${cr} and par ${par} can't both be right for one set of tees. Check both on the scorecard.`,
        };
  }
  const over = d > par / QUESTION_PAR_DIVISOR;
  if (!over && !(d < -par / UNDER_PAR_QUESTION_DIVISOR)) return null;
  // "Most tees are within N": the line on the side that fired, to a whole stroke (8 over, 10 under at par 72).
  const within = Math.round(par / (over ? QUESTION_PAR_DIVISOR : UNDER_PAR_QUESTION_DIVISOR));
  return {
    reason: "rating-unusual",
    words: `Check these two figures. A Course Rating of ${cr} is ${ratingFigure(d)} strokes ${over ? "over" : "under"} par ${par}. Most tees are within ${within}. Look at the scorecard for these tees.`,
  };
}

/** What stops a tee being saved, in the words the person entering it needs. A question is not here: it saves. */
export function teeProblems(tee: TeeFigures): string[] {
  return teeCheck(tee).refusals;
}

/** A tee's card, as `teeCard` answers it: REQUIRED and null where there is none, so no caller judges a typed par unawares. */
type TeeCardPars = { pars: readonly number[] } | null;

/**
 * WHAT A SCREEN SAYS OF A SET'S RATING, stored or being typed: the question, or the refusal a set saved before
 * this rule would meet today. Null where it fits or is not rated. Nothing is changed by it: a stored rating has
 * priced rounds, and only somebody holding the scorecard may correct it.
 */
export function teeNote(tee: TeeFigures, card: TeeCardPars): { kind: "questioned" | "refused"; words: string } | null {
  if (tee.courseRating === 0) return null;
  const par = teeParToStore(card, tee.par);
  const said = teeCheck({ ...tee, name: "-", par });
  if (said.reasons.includes("par")) return null;
  if (said.refusals.length) return { kind: "refused", words: said.refusals[0] };
  return said.questions.length ? { kind: "questioned", words: said.questions[0] } : null;
}

/** What the directory import does with one tee: what it saves, and the flag the screen shows. */
export interface ImportedTee {
  kind: "fits" | "questioned" | "refused" | "not-judged";
  /** The figures to store: as published, except a REFUSED tee's rating and slope, which are 0/0 (not rated). */
  save: { courseRating: number; slopeRating: number; par: number };
  /** The par it was judged against (`teeParToStore`). */
  judgedPar: number;
  /** The words for the screen, or null when there is nothing to say. */
  flag: string | null;
  /** `teeCheck`'s reasons, for a caller that counts. Empty when not judged or it fits. */
  reasons: TeeReason[];
}

/**
 * WHAT THE DIRECTORY IMPORT DOES WITH ONE TEE (the Golf Pro's S5 ruling 2 and count review, 8 Dec 2026).
 * A TEE IS NEVER DROPPED FOR AN ODD FIGURE. Judged by `teeCheck` against the par the round is priced from:
 * - questioned: saved as published, flagged;
 * - refused: name, gender and par kept, rating and slope saved 0/0, so the round falls back to the raw index
 *   rather than pricing every player off an impossible figure; the refused figures are in the flag, and a
 *   corrected one is never invented;
 * - NO usable par: not judged and never refused. The figures are not wrong, they cannot be checked.
 * The par is stored as published (the Golf Pro, 9 Dec 2026). Yardage is never read: it is never a reason to
 * discard a card or a tee (`docs/claude/course-cards.md`).
 */
export function importedTee(tee: TeeFigures, card: TeeCardPars): ImportedTee {
  const published = { courseRating: tee.courseRating, slopeRating: tee.slopeRating, par: tee.par };
  const judgedPar = teeParToStore(card, tee.par);
  const check = teeCheck({ ...tee, name: "-", par: judgedPar });
  const refusals = check.reasons.slice(0, check.refusals.length);
  const parKnown = !refusals.includes("par");
  const reasons = refusals.filter((r) => r !== "par");
  const cr = ratingFigure(tee.courseRating);
  if (reasons.length) {
    return {
      kind: "refused",
      save: { ...published, courseRating: 0, slopeRating: 0 },
      judgedPar,
      flag: parKnown
        ? `Rating not used: ${cr} and slope ${tee.slopeRating} don't fit par ${judgedPar}. Type them from the scorecard.`
        : `Rating not used: ${cr} and slope ${tee.slopeRating} can't be used together. Type them from the scorecard.`,
      reasons,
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
    return { kind: "questioned", save: published, judgedPar, flag: `Check the rating: ${cr} against par ${judgedPar} is unusual.`, reasons: check.reasons };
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
