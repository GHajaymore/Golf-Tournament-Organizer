/**
 * A COURSE CHANGED, REPLACED OR TAKEN AWAY ONCE THERE ARE SCORES, in words (the three golf rulings of 20 Dec 2026).
 *
 * Every door that can change the card under a score says these: the card typed at Score entry, a round's own course, the course and the
 * ticked courses on Event details, a match's own course, a flight's tees, and a course or a set of tees removed from the club's list.
 * What each door refuses is worked out in `services/course-after-scores.ts`; only the sentences are here.
 *
 * ONE SHAPE FOR EVERY REFUSAL: what stood in the way, that nothing was saved, and the one way out that fits. The opening and the way
 * out never name different rounds, and a committee correction is asked for only where the tournament is published.
 */

import { otherRoundsSideGamesRefusal } from "./course-put-right";

const PUBLISHED = "because the tournament is published.";
const UNTICK = "untick “This round is finished” on";
/** Said last, where the same press held something besides the course: one refusal saves neither. */
const PUT_IT_BACK = " Put the course back as it was to save your other changes.";

/** The card typed for a tournament, where whoever typed it gave it no name. */
export const A_CARD_TYPED_BY_HAND = "a card typed by hand";

/** The round a refusal names, and what its way out depends on. */
export interface RoundInTheWay {
  /** As its tournament names it: "Round 2", "Week 3". */
  round: string;
  knockout: boolean;
  /** Any of the rounds in the way is marked finished. */
  closed: boolean;
  /** How many rounds are in the way. The way out is then for all of them. */
  count: number;
  /** It was scored with no course, and is still asked for the one it was played on. */
  stillAsked: boolean;
  casual: boolean;
  published: boolean;
}

/** The same way out, said on Score entry and on Event details. */
interface Place {
  choose: string;
  /** Which rounds "every round" is. */
  every: string;
  /** What the knockout's one committee correction is for: its results are cleared without one. */
  choosing: string;
}
const ON_SCORE_ENTRY: Place = { choose: "choose the right course in Event details", every: "every round played on it", choosing: "Event details" };
const ON_EVENT_DETAILS: Place = { choose: "choose the right course here", every: "every round scored on that card", choosing: "Choosing it" };

/** What an Organizer does about scores that are on the wrong card, for the state the round is in. */
function theWayOut(at: RoundInTheWay, place: Place): string {
  if (at.stillAsked) return `choose the course ${at.round} was played on, on Rounds & formats.`;
  if (at.casual) return "start a new round with the right course.";
  const correction = (needs: string) => (at.published ? ` ${needs} a committee correction, ${PUBLISHED}` : "");
  if (at.count > 1) {
    return at.closed
      ? `${UNTICK} ${place.every} first. Then clear their scores and ${place.choose}.${correction("Clearing and choosing each need")}`
      : `clear the scores of ${place.every} first, then ${place.choose}.${correction("Each needs")}`;
  }
  if (at.knockout) {
    const needs = correction(`${place.choosing} needs`);
    return at.closed
      ? `${UNTICK} ${at.round} first. Then clear ${at.round}'s results on the Bracket and ${place.choose}.${needs}`
      : `clear ${at.round}'s results on the Bracket first, then ${place.choose}.${needs}`;
  }
  return at.closed
    ? `${UNTICK} ${at.round} first. Then clear ${at.round}'s scores on Score entry and ${place.choose}.${correction("Clearing and choosing each need")}`
    : `clear ${at.round}'s scores on Score entry first, then ${place.choose}.${correction("Each needs")}`;
}

/** How a refusal of the course names the match being pressed, beside the rounds it names. */
export const THIS_MATCH = "this match";

const TELL_AN_ORGANIZER = "tell an Organizer before more scores go in.";

// ---- The card typed at Score entry (`saveCustomCourse`).

/** Event details saved (`saveEvent`), where the tournament was completed while somebody was pressing. */
export const DETAILS_COMPLETED =
  "The tournament is completed, so nothing was saved and its results stay as they are. An Organizer can reopen it on the dashboard first.";

export const TYPED_CARD_COMPLETED =
  "The tournament is completed, so your card was not saved and its results stay as they are. An Organizer can reopen it on the dashboard first.";

export const typedCardClosedRound = (round: string): string =>
  `${round} is closed and was scored with no course card, so this card would change its results. It was not saved. Untick “This round is finished” on ${round} first.`;

/** Who is pressing, for a course whose own card is to be corrected. */
export type CardCorrector = "may-edit" | "assistant" | "outside-the-club";

export function courseHasItsCard(course: string, who: CardCorrector): string {
  const way: Record<CardCorrector, string> = {
    "may-edit": "correct it in Event details → Courses.",
    assistant: "ask an Organizer to correct it in Event details → Courses.",
    "outside-the-club": "ask the club's Commissioner or an Admin to correct it.",
  };
  return `This tournament is played at ${course}, which has its own card, so the card you typed was not saved. Nothing has changed. If ${course}'s card is wrong, ${way[who]}`;
}

export const TOURNAMENT_HAS_ITS_COURSES =
  "This tournament already has its courses, so the card you typed was not saved. Nothing has changed. Choose each round's course on Rounds & formats.";

/** Scores are on the card already, so another one is not saved over it. An assistant clears no scores, but may choose a round's course. */
export function typedCardScored(at: RoundInTheWay, assistant: boolean): string {
  const way = assistant && !at.stillAsked ? TELL_AN_ORGANIZER : theWayOut(at, ON_SCORE_ENTRY);
  return `Somebody has already entered scores in ${at.round}, so your card was not saved. Those scores and their card have not changed. If that card is wrong, ${way}`;
}

// ---- A round's own course (`setStageCourse`), for what another desk did during the press.

/** The course stayed as it was and only this was changed: the refusal is about it, and not about a course nobody touched. */
export type OnlyChanged = "tees" | "nine" | null;

const ITS_TEES_OR_NINE = {
  tees: { stays: "its tees were not changed. If those tees are wrong", again: "choose them again", back: " Put the tees back as they were to save your other changes." },
  nine: { stays: "its nine was not changed. If that nine is wrong", again: "choose it again", back: " Put the nine back as it was to save your other changes." },
} as const;

export function justScored(
  at: { round: string; course: string | null; knockout: boolean; published: boolean },
  assistant: boolean,
  otherChanges: boolean,
  only: OnlyChanged = null,
): string {
  const opening = `Somebody has just entered scores in ${at.round}, so`;
  if (only === null && at.course === null) {
    return otherChanges
      ? `${opening} nothing was saved. Choose the course it was played on, at the top of Rounds & formats, then make your other changes again.`
      : `${opening} its course was not saved. Choose the course it was played on, at the top of Rounds & formats.`;
  }
  const said =
    only !== null
      ? ITS_TEES_OR_NINE[only]
      : at.course === A_CARD_TYPED_BY_HAND
        ? { stays: `it stays on ${at.course}. If that card is wrong`, again: "choose its course again", back: PUT_IT_BACK }
        : { stays: `it stays at ${at.course}. If that course is wrong`, again: "choose its course again", back: PUT_IT_BACK };
  const clearing = at.published ? ` Clearing them needs a committee correction, ${PUBLISHED}` : "";
  const way = assistant
    ? TELL_AN_ORGANIZER
    : at.knockout
      ? `clear ${at.round}'s results on the Bracket first, then ${said.again}.`
      : `clear ${at.round}'s scores on Score entry first, then ${said.again}.${clearing}`;
  return `${opening} ${said.stays}, ${way}${otherChanges ? said.back : ""}`;
}

/** Another round is closed and was scored with no course, and this round's course would be read by it too. */
export const roundsCourseClosedRound = (round: string, closed: string): string =>
  `${closed} is closed and was scored with no course card, so choosing ${round}'s course would change ${closed}'s results. Nothing was saved. Untick “This round is finished” on ${closed} first.`;

/** For a match the rest of the press may be stored already (the scores typed beside it), so it never says that nothing was saved. */
export const courseJustRemovedFor = (forWhat: string, course: string): string =>
  `Somebody has just removed ${course}, so ${forWhat} stays where it was. ${forWhat === THIS_MATCH ? "" : "Nothing was saved. "}Choose another course for it.`;

/** The line on the record when a published round's course really changed. `from` is null where it had none. */
export const roundMovedLine = (round: string, from: string | null, to: string): string =>
  from === null ? `${round} is now at ${to}.` : `${round} moved from ${from} to ${to}.`;

// ---- A match's own course (`setMatchCourse`, `nameMatchVenue`).

/** `roundsCourseClosedRound` for a player, who cannot open a round: the way out is somebody who can. */
export const playersMatchClosedRound = (closed: string): string =>
  `${closed} is closed and was scored with no course card, so choosing this match's course would change ${closed}'s results. Nothing was saved. Ask an Organizer to untick “This round is finished” on ${closed}, then choose the course again.`;

/** The tournament was completed, or the round closed on a player, between the course being allowed and the match being worked again there. */
export const MATCH_KEPT_COMPLETED = "The tournament was completed while you were saving, so this match's course and result did not change. An Organizer can reopen the tournament on the dashboard first, then choose the course again.";
export const matchKeptClosed = (round: string): string =>
  `${round} was closed while you were saving, so this match's course and result did not change. Ask an Organizer to untick “This round is finished” on ${round}, then choose the course again.`;

function addItsCard(who: CardCorrector): string {
  const way: Record<CardCorrector, string> = {
    "may-edit": "Add its card in Event details → Courses instead.",
    assistant: "Ask an Organizer to add its card in Event details → Courses.",
    "outside-the-club": "Ask the club's Commissioner or an Admin to add its card.",
  };
  return `so the card you typed was not saved. Nothing has changed. ${way[who]}`;
}

/** A card typed at Score entry for a course of the club's that has none, where scores there are read off another card. */
export const typedCardOnAnother = (round: string, course: string, who: CardCorrector): string =>
  `${round} was scored on another card at ${course}, ${addItsCard(who)}`;

/** The same, where a finished round of another tournament was scored there with no card at all and would be given this one. */
export const typedCardOnFinished = (round: string, course: string, who: CardCorrector | boolean): string =>
  `${round} is finished and was scored at ${course} with no card, ${addItsCard(typeof who === "string" ? who : who ? "may-edit" : "assistant")}`;

// ---- A course removed from the club's list (`deleteClubCourse`).

const NOTHING_REMOVED = "Nothing was removed.";
const WORKED_OUT = `worked out from this card. ${NOTHING_REMOVED} You can rename the course instead.`;

/** Rounds played at a course. A casual round is a member's own, so it is counted and never named: `named` is then null. */
export const roundsPlayedHere = (count: number, named: { round: string; tournament: string } | null): string =>
  count > 1
    ? `${count} rounds were played here, and their scores are ${WORKED_OUT}`
    : `${named ? `${named.round} of ${named.tournament}` : "A casual round"} was played here, and its scores are ${WORKED_OUT}`;

export const matchesPlayedHere = (count: number, tournament: string): string =>
  count > 1
    ? `${count} matches were played here, and their results are ${WORKED_OUT}`
    : `A match in ${tournament} was played here, and its result is ${WORKED_OUT}`;

export const removingClosedRound = (round: string, tournament: string): string =>
  `${round} of ${tournament} is closed and was scored with no course card, so removing this course would change its results. ${NOTHING_REMOVED} Untick “This round is finished” on ${round} first.`;

export const removingCompleted = (tournament: string): string =>
  `${tournament} is completed and was scored with no course card, so removing this course would change its results. ${NOTHING_REMOVED} An Organizer can reopen it on the dashboard first.`;

// ---- A set of tees removed from a course of the club's (`deleteTee`).

const ROUNDS_OFF_THE_SET = `worked out from this set. ${NOTHING_REMOVED} You can rename the tees instead.`;

/** Rounds in which anybody's scores are worked out from the set. As above, a casual round is counted and never named. */
export const roundsPlayedOff = (count: number, named: { round: string; tournament: string } | null, set: string): string =>
  count > 1
    ? `${count} rounds were played off ${set}, and their scores are ${ROUNDS_OFF_THE_SET}`
    : `${named ? `${named.round} of ${named.tournament}` : "A casual round"} was played off ${set}, and its scores are ${ROUNDS_OFF_THE_SET}`;

export const matchesPlayedOff = (count: number, tournament: string, set: string): string =>
  count > 1
    ? `${count} matches were played off ${set}, and their results are ${ROUNDS_OFF_THE_SET}`
    : `A match in ${tournament} was played off ${set}, and its result is ${ROUNDS_OFF_THE_SET}`;

// ---- One set of tees for a flight (`setFlightTee`).

/** A flight's set at a second course would be read instead of the first, whose rounds would lose theirs. `there` are the rounds at the second. */
export function flightHasOneSet(flight: string, has: { set: string; course: string }, asked: { set: string; course: string }, there: readonly string[]): string {
  const opening = `${flight} plays off ${has.set} at ${has.course}, and a flight can have one set of tees. ${asked.set} at ${asked.course} was not saved, and nothing has changed.`;
  return there.length === 0
    ? `${opening} Once a round is at ${asked.course}, choose its tees for the whole round, on Score entry.`
    : `${opening} At ${asked.course} choose the tees for the whole round, on Score entry.`;
}

/** Rounds still to play at a course. With no other course on the tournament, Rounds & formats draws no course to choose. */
export function roundsToPlayHere(count: number, first: { round: string; tournament: string; onlyCourse: boolean }): string {
  const named = `${first.round} of ${first.tournament}`;
  const opening = count > 1 ? `${count} rounds are to be played here, starting with ${named}.` : `${named} is to be played here.`;
  const way = first.onlyCourse
    ? "Choose another course in that tournament's Event details first, which needs a committee correction."
    : `Choose another course for ${count > 1 ? "each of them" : "that round"} on Rounds & formats first.`;
  return `${opening} ${NOTHING_REMOVED} ${way}`;
}

/** Matches still to play at a course of their own. Score entry offers a match's course only where players choose. */
export function matchesToPlayHere(count: number, first: { tournament: string; playersChoose: boolean }): string {
  const opening = count > 1 ? `${count} matches are to be played here, starting with one in ${first.tournament}.` : `A match in ${first.tournament} is to be played here.`;
  const way = first.playersChoose ? `Choose another course for ${count > 1 ? "each of them" : "that match"} on Score entry first.` : "You can rename the course instead.";
  return `${opening} ${NOTHING_REMOVED} ${way}`;
}

/** Members' own rounds, set up in the last day. Never named. */
export const casualRoundsToPlayHere = (count: number): string =>
  `${count > 1 ? `${count} casual rounds are` : "A casual round is"} to be played here. ${NOTHING_REMOVED} Try again tomorrow, or rename the course instead.`;

export const alreadyRemoved = (course: string): string => `Somebody else has just removed ${course}. There is nothing more to do.`;

/** The line on the record of each tournament that had the course. */
export const courseRemovedLine = (course: string): string => `${course} was removed from the club's courses, so it is no longer one of this tournament's.`;

// ---- The course on Event details (`saveEvent`).

/** The card a refused round is scored on: a course's own, or the one typed for the tournament, with its name or "". */
export type CardScoredOn = { course: string } | { typedFor: string };

/** What she asked for in place of the course there is, where it is not another course of the club's. */
export type CourseAskedFor = "players-choose" | "cleared" | "a-name-with-a-round-to-play" | null;

export function detailsScored(at: RoundInTheWay, card: CardScoredOn, asked: CourseAskedFor, otherChanges: boolean): string {
  const on = "course" in card ? `${card.course}'s card` : card.typedFor ? `the card typed for ${card.typedFor}` : A_CARD_TYPED_BY_HAND;
  const way =
    asked === "players-choose"
      ? "Letting players choose the course is possible only before there is a score on that card."
      : asked === "cleared"
        ? "A tournament with scores on that card needs its course."
        : asked === "a-name-with-a-round-to-play"
          ? "Choose a course from the club's list, or add it there, so the rounds still to play have a card."
          : `If that is the wrong course, ${theWayOut(at, ON_EVENT_DETAILS)}`;
  return `${at.round} is scored on ${on}, so the tournament's course was not changed. Nothing was saved. ${way}${otherChanges ? PUT_IT_BACK : ""}`;
}

export const detailsClosedRound = (round: string, otherChanges: boolean): string =>
  `${round} is closed and was scored with no course card, so choosing the tournament's course would change its results. Nothing was saved. Untick “This round is finished” on ${round} first.${otherChanges ? PUT_IT_BACK : ""}`;

/** A closed round keeps its results whatever the card, and the money of its side games is worked off it. */
export const detailsSideGames = (round: string, games: readonly string[], otherChanges: boolean): string =>
  `${otherRoundsSideGamesRefusal(round, "the tournament", games)}${otherChanges ? PUT_IT_BACK : ""}`;

/** A round still to play would be left at a course with no card: `refusal` is the sentence moving that round is refused with. */
export const detailsNeedsACard = (refusal: string, otherChanges: boolean): string => `${refusal}${otherChanges ? PUT_IT_BACK : ""}`;

/** What stayed and what moved, in playing order. Said after the save, and kept on the record. */
export function roundsKeptWords(kept: readonly string[], at: string, moved: readonly string[], to: string): string {
  const stays =
    kept.length > 1
      ? `${kept.length} rounds stay at ${at}, because they already have scores, starting with ${kept[0]}.`
      : `${kept[0]} stays at ${at}, because it already has scores.`;
  const now = moved.length > 1 ? `${moved.length} rounds are now at ${to}, starting with ${moved[0]}.` : `${moved[0]} is now at ${to}.`;
  return `${stays} ${now}`;
}

export const TYPED_CARD_KEPT = "The card you typed is kept. If this is a different course, choose it from the club's list instead, or add it there.";

/** A typed course given another name. A card that had no name is given its first. */
export const courseRenamedLine = (from: string, to: string, scored: boolean): string =>
  `${from ? `Course renamed from ${from} to ${to}.` : `The typed course is now called ${to}.`}${scored ? " No score changed." : ""}`;

/** The tournament's course before a save and after it, by name: "" is none. */
export function courseChangedLine(from: string, to: string, playersChoose: boolean): string {
  if (playersChoose) return from ? `Players now choose the course. It was ${from}.` : "Players now choose the course.";
  if (!to) return `The tournament no longer has a course. It was ${from}.`;
  return from ? `The tournament's course changed from ${from} to ${to}.` : `The tournament's course is now ${to}.`;
}
