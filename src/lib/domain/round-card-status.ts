import { needsCourseData, type ScoringShape } from "../courses";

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

/** Can this round be scored off this card? A gross round needs par only; every other basis allocates strokes by stroke index. */
const usableFor = (round: ScoringShape) => (c: CardSource | null): boolean => !!c?.hasCard && (round.scoringBasis === "gross" || c.hasIndex);

/**
 * DOES THE ANSWER LIE WITH THE ROUND'S OWN MATCHES, each naming its course? Only where the round needs a card, names no venue of its
 * own, the tournament has no card it can use, and players do not choose as they score. `roundCardLines` reads the matches for these
 * rounds and no other, so a round with its course costs no read of them.
 */
export function asksItsMatches({ round, roundVenue, eventCard, openCourse }: { round: ScoringShape; roundVenue: CardSource | null; eventCard: CardSource | null; openCourse: boolean }): boolean {
  return needsCourseData([round]) && !openCourse && roundVenue === null && !usableFor(round)(eventCard);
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

/** The sentence launch refuses with, naming every round that stops it. */
export function missingCardsRefusal(all: readonly RoundWithoutCard[]): string | null {
  const unchosen = all.filter((r) => r.unchosen);
  const rounds = all.filter((r) => !r.unchosen);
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
  const words = missingCardsRefusal(all);
  if (words === null) return null;
  const unchosen = all.some((r) => r.unchosen);
  const library = all.some((r) => !r.unchosen);
  if (!unchosen) return { title: "A course card is missing", words, library };
  return { title: library ? "A course card is missing, and a round has no course chosen" : "A round has no course chosen", words, library };
}
