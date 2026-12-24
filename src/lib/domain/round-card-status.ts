import { needsCourseData, type ScoringShape } from "../courses";
import { givesStrokes } from "./week-basis";

/**
 * WHETHER A ROUND HAS THE COURSE CARD ITS FORMAT SCORES WITH (Ajay, 2026-09-28:
 * "we need to warn or stop if golf course score card is incomplete").
 *
 * Score entry already refused a round with no card, which meant a club found
 * out on the first tee. This answers the same question at SETUP, so launch can
 * stop and Rounds & formats can say so while the committee is building.
 *
 * It blocks on exactly what the format scores with — par and stroke index —
 * and nothing else. CLAUDE.md is blunt about why: "a guard that refuses a real
 * golf course is worse than no guard". So:
 *
 *   not-needed  gross match play needs no card (`needsCourseData`)
 *   ready       the round resolves a card with par and stroke index
 *   unchecked   it does, but the card was imported and nobody at the club has
 *               confirmed it — a WARNING, never a stop: real clubs play off
 *               imported cards every week
 *   missing     it needs a card and has none — the only status that stops launch
 *
 * Distances and tee ratings never decide this: nothing scores off distance, and
 * an unrated tee plays off the Handicap Index (`unratedWarning` says so).
 */
export type RoundCardStatus = "not-needed" | "ready" | "unchecked" | "missing";

/** A round without its card, as the sentences below are told of it. */
export interface RoundWithoutCard {
  label: string;
  course: string;
  /** The tournament has more than one course and no course of its own, and this round names none: what it needs is a choice, not a card. */
  unchosen?: boolean;
  /** Said of the round's MATCHES and not of the round: these stand at courses of their own that have no card (L1, 24 Dec 2026). */
  matches?: readonly MatchesAtNoCard[];
}

/** The matches of one round that stand at one course they cannot be scored at, as the sentences below are told of them. */
export interface MatchesAtNoCard {
  course: string;
  count: number;
  /** "zz-Pat v zz-Quin" where one match stands there and both its sides are known. "" otherwise. */
  named: string;
}

/**
 * What the matches of these rounds owe, in the few words a set-up step has: read after "has" or "have", and after "so" (the Golf Product
 * Lead, 24 Dec 2026, ninth sheet, 3). "No card to score against", for a net match is held too where the course has pars and no stroke index.
 */
export function matchesOwe(rounds: readonly RoundWithoutCard[]): { what: string; so: string } {
  const count = rounds.flatMap((r) => r.matches ?? []).reduce((sum, at) => sum + at.count, 0);
  return count === 1
    ? { what: "a match at a course with no card to score against", so: "that match cannot be scored" }
    : { what: "matches at a course with no card to score against", so: "those matches cannot be scored" };
}

/** A course row, reduced to what this question reads. */
export interface CardSource {
  name: string;
  /** Par and stroke index both parse. */
  hasCard: boolean;
  /**
   * The stroke index is real: not the all-zero placeholder an import stores when the source had pars and no index
   * (`needsStrokeIndex`). A card with pars and no index scores GROSS only (Rules of Handicapping 6.2).
   */
  hasIndex: boolean;
  /** Imported and never confirmed by anyone at the club. */
  unchecked: boolean;
}

/** Can this round be scored off this card? A round that gives no strokes needs par only; every other needs the stroke index (`givesStrokes`). */
export const usableFor = (round: ScoringShape) => (c: CardSource | null): boolean => !!c?.hasCard && (!givesStrokes(round.scoringBasis, round.format) || c.hasIndex);

/**
 * DOES THE ANSWER LIE WITH THE ROUND'S OWN MATCHES, each naming its course? Only where the round needs a card, names no venue of its
 * own, the tournament has no card it can use, and players do not choose as they score. `roundCardLines` reads the matches for these
 * rounds and no other, so a round with its course costs no read of them.
 */
export function asksItsMatches({ round, roundVenue, eventCard, openCourse }: { round: ScoringShape; roundVenue: CardSource | null; eventCard: CardSource | null; openCourse: boolean }): boolean {
  return needsCourseData([round]) && !openCourse && roundVenue === null && !usableFor(round)(eventCard);
}

/**
 * WHICH OF A ROUND'S MATCHES STAND AT A COURSE THAT CANNOT SCORE THEM (L1 and L2, 24 Dec 2026), whatever card the tournament has. A
 * net match's strokes fall by the stroke index of the course it is PLAYED at (Rules of Handicapping, 6.2 and Appendix E); left at one
 * with none it was scored on the tournament's card, a course nobody in it played. A match that names no course has the round's answer
 * and is not asked here, and one with a result needs no card: its result stands.
 */
export function matchesWithNoCard<M extends { venue: CardSource | null; hasResult: boolean }>(round: ScoringShape, matches: readonly M[]): M[] {
  if (!needsCourseData([round])) return [];
  return matches.filter((m) => m.venue !== null && !m.hasResult && !usableFor(round)(m.venue));
}

export function roundCardStatus(input: {
  round: ScoringShape;
  /**
   * The venue this ROUND names, when it names one. Its own card is the answer:
   * falling back to the tournament's would score a round played at Ardmore
   * against the home course's pars — the silent wrong-course case.
   */
  roundVenue: CardSource | null;
  /** What the tournament resolves to when the round names no venue. */
  eventCard: CardSource | null;
  /**
   * The course each match drawn in this round names for itself, null where a match names none. NULL for a round returned on cards
   * (`filedOnMatches`): it has no match to name a course for it. Looked into only where `asksItsMatches` says so.
   *
   * EVERY match has to name one (19 Dec 2026). That the tournament HAS courses with a card was enough, so a round of matches was
   * published with nobody saying which of two it was at, and each match was then scored off the first set of tees in the list.
   */
  matchVenues: readonly (CardSource | null)[] | null;
  /** Several courses on the tournament, none of them its own, and this round names none (`courseAnswer`). */
  unchosen: boolean;
  /** "Players choose" — the venue is named per match at scoring time. */
  openCourse: boolean;
}): RoundCardStatus {
  if (!needsCourseData([input.round])) return "not-needed";
  // Where players choose, each match names its course as it is scored. A round of cards has no match to ask, so once the tournament
  // has several courses somebody has to say which: it was called ready, and its first card was taken with no course at all.
  if (input.openCourse) return input.matchVenues === null && input.unchosen ? "missing" : "ready";

  const usable = usableFor(input.round);
  if (asksItsMatches(input)) {
    const matches = input.matchVenues ?? [];
    return matches.length > 0 && matches.every(usable) ? "ready" : "missing";
  }
  if (input.roundVenue && !usable(input.roundVenue)) return "missing";
  return (input.roundVenue ?? input.eventCard)?.unchecked ? "unchecked" : "ready";
}

/**
 * The sentence a move refuses with, once the tournament is published: launch's question (`roundCardStatus`) asked again,
 * because a round moved to a course with no card is scored on the tournament's own card, which nobody played.
 *
 * `asksAnOrganizer`: a player or an assistant is moving his match on Score entry, and neither has the course library.
 */
export function movedCardRefusal({ label, course, unchosen }: RoundWithoutCard, asksAnOrganizer = false): string {
  if (asksAnOrganizer) {
    return `${label} stays where it is: ${course} has no pars and stroke index yet. Ask an Organizer to add its card in Event details → Courses, then choose the course again.`;
  }
  if (unchosen) return `${label} stays where it is: the tournament has more than one course, so choose this round's by name.`;
  return `${label} stays where it is: ${course || "the tournament's own course"} has no course card its format can score against — par and stroke index. Add the card in the course library on Event details, then choose the course again.`;
}

/** The way out for a match at a course with no card: its card, or another course for the match. Said once, whatever stands before it. */
const CARD_OR_ANOTHER_COURSE = "Add the card in the course library on Event details, or press Change for this match on Score entry and choose another course, then";
export const HAS_NO_CARD = "has no course card with par and stroke index";
const standAt = (at: MatchesAtNoCard, inRound = ""): string =>
  at.count === 1 ? `${at.named || "A match"}${inRound} is at ${at.course}` : `${at.count} matches${inRound} are at ${at.course}`;

/** The matches that stop a launch, each course in a sentence of its own. Never "Round 1 at that course": the round is not there. */
function matchCoursesRefusal(all: readonly RoundWithoutCard[]): string | null {
  const each = all.flatMap((r) => (r.matches ?? []).map((at) => `${standAt(at, ` in ${r.label}`)}, which ${HAS_NO_CARD}, and this round is scored with them.`));
  return each.length === 0 ? null : `${each.join(" ")} ${CARD_OR_ANOTHER_COURSE} publish.`;
}

/** Everything about course cards that stops a launch, in one answer: the rounds' own first, then their matches'. */
export function launchCardsRefusal(all: readonly RoundWithoutCard[]): string | null {
  return [missingCardsRefusal(all), matchCoursesRefusal(all)].filter(Boolean).join(" ") || null;
}

/** What a published round was being made, as its refusal says it. */
export interface RoundStays {
  /** What it stays: "gross", or its format as the screen writes it ("Stroke Play"). */
  as: string;
  /** The control to press again once the card is there. */
  again: "scoring" | "format";
  /** An assistant has no course library, so he is told who has. */
  asksAnOrganizer: boolean;
}

/**
 * A PUBLISHED ROUND IS NOT MADE ONE ITS COURSE CARD CANNOT SCORE: gross to net (L2), or a format that needs more of the card (golf
 * ruling, 24 Dec 2026, thirteenth sheet, 1). The one sentence for both. `itself`: the round's own course is what has no card, and that
 * is said first, because no match of it can be put right before. Otherwise its matches are at courses of their own.
 */
export function staysAsItIsRefusal({ label, course, unchosen, matches = [] }: RoundWithoutCard, itself: boolean, { as, again, asksAnOrganizer }: RoundStays): string {
  const stays = `${label} stays ${as}:`;
  const then = `then change the ${again} again.`;
  if (itself && unchosen) return `${stays} the tournament has more than one course, so choose this round's by name, ${then}`;
  const library = asksAnOrganizer ? "Ask an Organizer to add its card in Event details → Courses," : "Add the card in the course library on Event details,";
  if (itself) return `${stays} ${course || "the tournament's own course"} ${HAS_NO_CARD}. ${library} ${then}`;
  const card = asksAnOrganizer ? "Ask an Organizer to add the card in Event details → Courses, or press Change for this match on Score entry and choose another course, then" : CARD_OR_ANOTHER_COURSE;
  return `${stays} ${matches.map((at) => `${standAt(at)}, which ${HAS_NO_CARD}.`).join(" ")} ${card} change the ${again} again.`;
}

/** The sentence launch refuses with, naming every round that stops it. Its matches' own courses are `launchCardsRefusal`'s to add. */
export function missingCardsRefusal(all: readonly RoundWithoutCard[]): string | null {
  const unchosen = all.filter((r) => r.unchosen);
  const rounds = all.filter((r) => !r.unchosen && !r.matches);
  const listed = (names: string[]) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
  const choose =
    unchosen.length === 0
      ? null
      : `${listed(unchosen.map((r) => r.label))} ${unchosen.length === 1 ? "has" : "have"} no course, and the tournament has more than one. Choose ${unchosen.length === 1 ? "its" : "each one's"} course on Rounds & formats before publishing.`;
  if (rounds.length === 0) return choose;
  const list = listed(rounds.map((r) => (r.course ? `${r.label} at ${r.course}` : r.label)));
  const they = rounds.length === 1 ? "its" : "their";
  const cards = `${list} ${rounds.length === 1 ? "needs" : "need"} ${they} course card — par and stroke index — before publishing, because the format scores against them. Add the card in the course library on Event details, then publish.`;
  return choose === null ? cards : `${cards} ${choose}`;
}

/**
 * The same refusal as a notice on Rounds & formats: its title, and whether the course library is where it is put right. A round
 * with no course CHOSEN is put right on the screen the notice is on, and nothing is missing from the library.
 */
export function missingCardsNotice(all: readonly RoundWithoutCard[]): { title: string; words: string; library: boolean } | null {
  const words = launchCardsRefusal(all);
  if (words === null) return null;
  const unchosen = all.some((r) => r.unchosen);
  const library = all.some((r) => !r.unchosen);
  if (!unchosen) return { title: "A course card is missing", words, library };
  return { title: library ? "A course card is missing, and a round has no course chosen" : "A round has no course chosen", words, library };
}
