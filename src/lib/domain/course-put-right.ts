/**
 * THE COURSE OF A ROUND ALREADY SCORED WITHOUT ONE, in words (the Golf Product Lead's ruling, 19 Dec 2026).
 *
 * Its handicap strokes were each player's bare index, so choosing the course works them again, and everything that stands on
 * them. Whoever chooses it is told all of that first, and the figures on the question are the figures that are then written
 * (`services/round-course-put-right.ts` makes one plan for both).
 *
 * The two lines on the record are WRITTEN and READ BACK here, so a change to their words cannot part the writer from the player's
 * card, which says his line from them.
 */
import { matchIsOver, resolveMatch } from "./match";
import type { HoleResult } from "./types";

/** The audit actions: the round's line (its `matchId` is the round), and one for each match whose result moved. */
export const ROUND_COURSE_CHOSEN = "round.course-chosen";
/** A round scored with no course, when the tournament's courses changed under it (`courseStanding` reads both; `matchId` is the round). */
export const ROUND_SCORED_WITHOUT = "round.scored-with-no-course";
export const MATCH_WORKED_AGAIN = "match.course-chosen";

/** Where a round is put right, on Rounds & formats: the sentences on Home and on Score entry lead straight to it. */
export const playedCourseAnchor = (stageId: string) => `played-course-${stageId}`;
export const putRightHref = (stageId: string) => `/stages#${playedCourseAnchor(stageId)}`;

/** What takes a prize back ("Was Ann until Round 2's course was chosen. Confirm the winner again."). */
export const courseChosenCause = (round: string) => `${round}'s course was chosen`;

/** "zz Ardmore, White tees". A set already called "Ladies tees" is not given the word twice. */
export function playedAtWords(course: string, tees: string | null): string {
  const set = (tees ?? "").trim();
  if (!set) return course;
  return `${course}, ${/\btees?$/i.test(set) ? set : `${set} tees`}`;
}

/** How a match stands: who is ahead, and by what, in the words a scorecard uses. */
export interface Standing {
  ahead: "A" | "B" | null;
  /** "1 up", "3&2", "2 up after 12"; level is "all square", and no hole decided is "no result yet". */
  text: string;
}

export function standingOf(holes: readonly HoleResult[], startHole: number): Standing {
  const r = resolveMatch([...holes], startHole);
  if (r.played === 0) return { ahead: null, text: "no result yet" };
  const after = r.complete ? "" : ` after ${r.played}`;
  if (r.lead === 0) return { ahead: null, text: `all square${after}` };
  const by = r.complete && r.resultText.includes("&") ? r.resultText : `${Math.abs(r.lead)} up${after}`;
  return { ahead: r.lead > 0 ? "A" : "B", text: by };
}

/** "Ann 1 up", or "all square". */
export const standingWords = (s: Standing, a: string, b: string): string => (s.ahead === null ? s.text : `${s.ahead === "A" ? a : b} ${s.text}`);

/**
 * WHAT IS LEFT TO DO ON A MATCH WHOSE RESULT MOVED, so nobody is told to approve what cannot be approved: a result to approve, a
 * result still in dispute, one conceded (its holes moved, the concession did not), one whose dispute went with its result, or a match
 * to play on.
 */
export type MatchLeft = "approve" | "dispute" | "conceded" | "undisputed" | "playOn";

/** Whether working a match again ended its dispute: there is no result left to settle (`asStored` decides it, on every door). */
export const disputeEnded = (was: string, now: string | undefined): boolean => was === "disputed" && now !== undefined && now !== "disputed";
/** On the record, after what was done to the match: nobody ruled on what its players disagreed about, so it is said. */
export const NO_LONGER_IN_DISPUTE = "No longer won, so it is under way and no longer in dispute.";

/** Off the match as it is stored, or as it is about to be: the question and the player's card both ask here. */
export function matchLeft(m: { holes: readonly HoleResult[]; scoreStatus: string; forfeitedBy: string }, startHole: number, ended: boolean): MatchLeft {
  if (m.scoreStatus === "disputed") return "dispute";
  if (matchIsOver([...m.holes], startHole)) return "approve";
  if (m.forfeitedBy) return "conceded";
  return ended ? "undisputed" : "playOn";
}

export interface StrokesMoved {
  name: string;
  was: number;
  now: number;
}
export interface MatchMoved {
  a: string;
  b: string;
  was: Standing;
  now: Standing;
  left: MatchLeft;
}

/** Everything the question says. Built from the plan, so it cannot say one thing and the press do another. */
export interface CourseQuestionFacts {
  round: string;
  course: string;
  tees: string | null;
  /** A gross round: its own results stay as they are, and its players' strokes are still what a side game played net reads. */
  gross: boolean;
  strokes: readonly StrokesMoved[];
  /** Players whose index on the day was never written down. */
  noIndex: readonly string[];
  /** Players whose flight TODAY gives them their tees, because the flight they played in was never written down. */
  flightTees: readonly { name: string; tees: string }[];
  matches: readonly MatchMoved[];
  /** A tie of a knockout after this round has a result. `matches`: the round is one of matches, which then keep theirs. */
  knockout: "matches" | "cards" | null;
  /** The rounds the press changes that have a side game, where somebody has paid something in this tournament. */
  money: readonly string[];
  /** Other rounds scored with no course, which will now be read at this one. */
  others: readonly { round: string; gross: boolean }[];
}

export interface CourseQuestion {
  title: string;
  /** Said in order, each on its own line. */
  lines: string[];
  /** The line whose list opens, and the list. Null where nobody's strokes change. */
  strokes: { title: string; list: string[] } | null;
  yes: string;
}

const listed = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

const movedWords = (s: StrokesMoved): string => `${s.name} ${s.was}, now ${s.now}`;

/** "White for Cal, Yellow for Eve and Ann": the tees today's flights give, each set once, and how to leave the round alone. */
function flightTeesLine(round: string, players: CourseQuestionFacts["flightTees"]): string {
  const sets = [...new Set(players.map((p) => p.tees))];
  const each = sets.map((tees) => `${tees} for ${listed(players.filter((p) => p.tees === tees).map((p) => p.name))}`).join(", ");
  const who = players.length === 1 ? players[0].name : "they";
  return `The flights for ${round} were not kept, so today's flights decide the tees: ${each}. If that is not where ${who} played from, choose Not now.`;
}

/** How a line of matches opens, for one and for more, and what it says once they are listed. */
const MATCHES_LEFT: Record<MatchLeft, { one: string; more: string; then: string; thenMore?: string }> = {
  approve: { one: "match result changes and needs approving again", more: "match results change and need approving again", then: "" },
  dispute: { one: "match result changes and is still in dispute", more: "match results change and are still in dispute", then: " To be settled on Score entry." },
  conceded: { one: "conceded match changes, and the concession stands", more: "conceded matches change, and the concessions stand", then: "" },
  undisputed: {
    one: "match in dispute is no longer won", more: "matches in dispute are no longer won",
    then: " It is under way and no longer in dispute. The players play on, or one side concedes.",
    thenMore: " They are under way and no longer in dispute. The players play on, or one side concedes.",
  },
  playOn: { one: "match changes and is not over", more: "matches change and are not over", then: " The players play on, or one side concedes." },
};

/** A line for each thing left to do, in that order, and none where there is nothing of its kind. */
function matchesLines(matches: readonly MatchMoved[]): string[] {
  return (Object.keys(MATCHES_LEFT) as MatchLeft[]).flatMap((left) => {
    const these = matches.filter((m) => m.left === left);
    if (these.length === 0) return [];
    const { one, more, then, thenMore } = MATCHES_LEFT[left];
    const each = these.map((m) => `${m.a} v ${m.b} was ${standingWords(m.was, m.a, m.b)}, now ${standingWords(m.now, m.a, m.b)}`);
    return [`${these.length} ${these.length === 1 ? one : more}: ${each.join("; ")}.${these.length === 1 ? then : (thenMore ?? then)}`];
  });
}

export function courseQuestion(f: CourseQuestionFacts): CourseQuestion {
  const held = f.knockout === "matches";
  const lines: string[] = [];
  if (f.gross) {
    const netGames = "This round is scored gross, so no result of it moves. Handicap strokes are worked out again for that course, for any side game played net. ";
    lines.push(`${f.strokes.length > 0 ? netGames : ""}The scores entered stay as they are.`);
  }
  else if (held) lines.push(`${f.round}'s matches keep their results and their strokes, because the knockout has already started.`);
  else lines.push("Handicap strokes are worked out again for that course, and net scores, points and places with them. The scores entered stay as they are.");
  if (f.flightTees.length > 0) lines.push(flightTeesLine(f.round, f.flightTees));
  if (f.noIndex.length > 0) lines.push(`No index was kept for ${listed(f.noIndex)}, so today's index is used.`);
  lines.push(...matchesLines(f.matches));
  if (f.knockout === "cards" && !f.gross) lines.push("The knockout draw stays as it is, because a tie has already been played.");
  if (f.money.length > 0) lines.push(`Side games already settled in ${listed(f.money)} are worked out again too, so what is left to pay can change.`);
  for (const other of f.others) lines.push(`${other.round} was scored with no course too. Until you choose the course it was played on, it uses ${f.course}'s card${other.gross ? "" : " and its strokes stay as they are"}.`);
  lines.push(`Check the course: to change it later you would have to clear ${f.round}'s scores.`);
  const n = f.strokes.length;
  return {
    title: `Was ${f.round} played at ${playedAtWords(f.course, f.tees)}?`,
    lines,
    strokes: n === 0 ? null : { title: `${n} ${n === 1 ? "player's" : "players'"} strokes change: ${movedWords(f.strokes[0])}.`, list: f.strokes.map(movedWords) },
    yes: `Yes, use ${f.course}`,
  };
}

/** Said once it is done. */
export function courseChosenWords(round: string, course: string, tees: string | null, moved: number): string {
  const strokes = moved === 0 ? "No player's strokes changed." : `${moved} ${moved === 1 ? "player's" : "players'"} strokes changed.`;
  return `${round} is now scored at ${playedAtWords(course, tees)}. ${strokes}`;
}

/* The refusals. Each says what is in the way and what to press first; nothing has been written. */
export const closedRefusal = (round: string): string =>
  `${round} is closed, so its results stand. Untick “This round is finished” on ${round} first, then choose its course.`;
/** The tournament's first course is read by every round that names none, so a closed one scored with none would change with it. */
export const otherRoundClosedRefusal = (other: string, round: string): string =>
  `${other} is closed and was scored with no course too, so choosing ${round}'s course would change its results. Untick “This round is finished” on ${other} first.`;
/**
 * A closed round whose results stand whatever the card (gross match play), but whose side games are worked off it: the money is what
 * would change, so the money is what is said, and the games are named as the money screens name them.
 */
export const otherRoundsSideGamesRefusal = (other: string, round: string, games: readonly string[]): string =>
  `${other} is closed. Choosing ${round}'s course would change ${other}'s side-game money: ${listed(games)}. Untick “This round is finished” on ${other} first.`;
/** The same for a match of that closed round itself: its own course is what is to be chosen once the round is open. */
export const matchOfItsRoundSideGamesRefusal = (round: string, games: readonly string[]): string =>
  `${round} is closed. Choosing this match's course would change ${round}'s side-game money: ${listed(games)}. Untick “This round is finished” on ${round} first, then choose this match's course.`;
/** And for a player naming his own match's course, who cannot open a round. */
export const playersMatchSideGamesRefusal = (other: string, games: readonly string[]): string =>
  `${other} is closed. Choosing this match's course would change ${other}'s side-game money: ${listed(games)}. Ask an Organizer to untick “This round is finished” on ${other}, then choose the course again.`;
/** And for a card typed at Score entry. */
export const typedCardSideGamesRefusal = (other: string, games: readonly string[]): string =>
  `${other} is closed. This card would change ${other}'s side-game money: ${listed(games)}. The card was not saved. Untick “This round is finished” on ${other} first, then save the card again.`;
/**
 * And for a course leaving the club's list. A completed tournament is reopened on the dashboard, and no round of it is named. An archived
 * one, completed or not, can be neither reopened nor its rounds opened: the course is renamed instead.
 */
export const removingSideGamesRefusal = (round: string, t: { name: string; completed: boolean; archived: boolean }, games: readonly string[]): string => {
  const changes = `Removing this course would change its side-game money: ${listed(games)}. Nothing was removed.`;
  if (t.archived) return `${t.name} is archived. ${changes} You can rename the course instead.`;
  if (t.completed) return `${t.name} is completed. ${changes} An Organizer can reopen it on the dashboard first.`;
  return `${round} of ${t.name} is closed. ${changes} Untick “This round is finished” on ${round} first, then remove the course.`;
};
export const completedRefusal = (round: string): string =>
  `The tournament is completed, so its results, prizes, side games and season points stay as they are. An Organizer can reopen it on the dashboard, then choose ${round}'s course.`;
export const archivedRefusal = (round: string): string =>
  `This tournament is archived. ${round}'s course can be chosen once the club has renewed.`;
export const courseNotReadyRefusal = (course: string, round: string, gross: boolean): string =>
  gross
    ? `${course} needs its par and stroke index before ${round} can be scored there. Add them on its course card first.`
    : `${course} needs its par, stroke index and tee ratings before ${round} can be scored there. Add them on its course card first.`;
export const TEES_NOT_CHOSEN = "Choose the tees it was played from too. They decide the handicap strokes.";
/** Where a course's card is changed: the editor's Save, whose boxes she typed in, or Take the directory's card, which has none. */
export type CardDoor = "editor" | "directory";
/** What a save takes from a course's card. `par`: the pars of a card with no stroke index to lose. */
export type TakenFromCard = "index" | "both" | "par";
const TAKEN: Record<TakenFromCard, { needs: string; returnIt: string }> = {
  index: { needs: "its stroke index", returnIt: "Put the stroke index back" },
  both: { needs: "its par and stroke index", returnIt: "Put them back" },
  par: { needs: "its par", returnIt: "Put the par back" },
};
/**
 * A course's card saved without its stroke index, its pars or both, while published rounds are still to be played on it (golf rulings,
 * 24 Dec 2026, batch b, 1, and sheet t, 2b). `round` and `tournament` are the first of them, and `count` is all of them. "Not saved." is
 * of the whole press: a new name or a yardage in it is not saved either. At the directory's door she took nothing out, so she is not
 * told to put it back.
 */
export function cardStillNeededRefusal(f: { door: CardDoor; taken: TakenFromCard; count: number; round: string; tournament: string; course: string }): string {
  const one = f.count === 1;
  const where = one
    ? `${f.round} of ${f.tournament} is still to be played at ${f.course} and needs`
    : `${f.count} rounds are still to be played at ${f.course}, starting with ${f.round} of ${f.tournament}, and need`;
  const { needs, returnIt } = TAKEN[f.taken];
  const orMove = `or choose another course for ${one ? f.round : "each of them"} on Rounds & formats first.`;
  return f.door === "directory"
    ? `Not taken. ${where} ${needs}, which the directory's card does not have. Leave the card as it is, ${orMove}`
    : `Not saved. ${where} ${needs}. ${returnIt} for every hole, ${orMove}`;
}
export const alreadyChosenRefusal = (round: string): string => `${round} already has its course. To change it, clear ${round}'s scores first.`;
export const ownCardRefusal = (round: string): string => `${round} is scored on the tournament's own scorecard, so there is no course to choose for it.`;
export const nothingToPutRightRefusal = (round: string): string => `${round} has no scores waiting for a course. Choose its course on Rounds & formats as usual.`;

/* THE RECORD. A player is his id, as on every line of the log: `recentChanges` gives the name when it is read. */
const SCORED = " was scored with no course";
const STROKES = " Strokes: ";
const VERSUS = " v ";
const WAS = " was ";
const NOW = ", now ";
const AT = ". Worked again at ";

export function roundCourseChosenDetail(round: string, course: string, tees: string | null, strokes: ReadonlyArray<{ playerId: string; was: number; now: number }>): string {
  const list = strokes.map((s) => `${s.playerId} ${s.was} to ${s.now}`).join("; ");
  return `${round}${SCORED}. Its course was chosen: ${playedAtWords(course, tees)}.${list ? `${STROKES}${list}.` : " No player's strokes changed."}`;
}

/** Written when the tournament's courses change and the round was scored with none. */
export const scoredWithoutDetail = (round: string): string => `${round}${SCORED}, and its course was still to be chosen when the tournament's courses changed.`;

/** The round's name off its line. */
export const roundOnRecord = (detail: string): string => detail.split(SCORED)[0];

/** Every player whose strokes moved, off the round's line: what they were, and what they are. */
export function strokesOnRecord(detail: string): Map<string, { was: number; now: number }> {
  const moved = new Map<string, { was: number; now: number }>();
  const at = detail.lastIndexOf(STROKES);
  if (at < 0) return moved;
  for (const entry of detail.slice(at + STROKES.length).replace(/\.$/, "").split("; ")) {
    const [id, was, to, now] = entry.split(" ");
    if (to === "to" && Number.isFinite(Number(was)) && Number.isFinite(Number(now))) moved.set(id, { was: Number(was), now: Number(now) });
  }
  return moved;
}

/** `a` and `b` are the players' ids, a side's joined by " & ". `ended`: its dispute went with its result. */
export function matchWorkedAgainDetail(a: string, b: string, was: Standing, now: Standing, course: string, tees: string | null, ended: boolean): string {
  const line = `${a}${VERSUS}${b}${WAS}${standingWords(was, a, b)}${NOW}${standingWords(now, a, b)}${AT}${playedAtWords(course, tees)}.`;
  return ended ? `${line} ${NO_LONGER_IN_DISPUTE}` : line;
}

/** What a match was and became, off its line, its two sides, and whether its dispute ended there: the same words, ids and all. */
export function matchOnRecord(detail: string): { a: string; b: string; was: string; now: string; ended: boolean } | null {
  const was = detail.indexOf(WAS);
  const now = detail.indexOf(NOW, was);
  const end = detail.indexOf(AT, now);
  const [a, b] = detail.slice(0, Math.max(was, 0)).split(VERSUS);
  if (!a || !b || now < 0 || end < 0) return null;
  return { a, b, was: detail.slice(was + WAS.length, now), now: detail.slice(now + NOW.length, end), ended: detail.endsWith(NO_LONGER_IN_DISPUTE) };
}

/* WHAT A PLAYER IS TOLD, on his card. No message is sent, and where nothing of his moved nothing is said. */
export const yourStrokesWords = (round: string, was: number, now: number, organizer: string): string =>
  `The ${organizer} has now chosen the course for ${round}, so your handicap strokes were worked out again: ${now}, not ${was}. The scores you entered have not changed.`;

const YOUR_MATCH_LEFT: Record<MatchLeft, string> = {
  approve: "Check it and approve it.",
  dispute: "It is in dispute until it is settled.",
  conceded: "The concession stands.",
  undisputed: "It is no longer won, so it is under way and no longer in dispute. Play on, or one side concedes.",
  playOn: "It is not over: play on, or one side concedes.",
};

/** `was` and `now` as the record has them, the two sides as they are named in both, and what is left to do on it. */
export function yourMatchWords(was: string, now: string, sides: readonly [string, string], left: MatchLeft): string {
  const ahead = sides.find((name) => now.startsWith(`${name} `));
  const margin = ahead ? now.slice(ahead.length + 1) : now;
  const stands = !ahead ? `it is ${now}` : margin.includes("&") ? `${ahead} won ${margin}` : `${ahead} ${ahead.includes(" & ") ? "are" : "is"} ${margin}`;
  return `Your match was worked out again with the right strokes. It was ${was}; now ${stands}. ${YOUR_MATCH_LEFT[left]}`;
}

/** Over the side games of a round whose strokes moved: one line for the round, since its games are listed together. `day` is the club's. */
export const sideGamesWorkedAgainWords = (round: string, day: string): string =>
  `${round}'s course was chosen on ${day}, so its side games played net were worked out again. Payments already made still count. What is left to pay is shown here.`;
