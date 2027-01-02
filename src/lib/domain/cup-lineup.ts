import { lookupFormat, sharesOneCard } from "../formats";

/**
 * TWO RULES OF A TEAM CUP THAT THE SCORE PATHS HAVE TO SHARE (Ajay,
 * 2026-10-06). Pure, and named, so every write that can reach a cup match asks
 * the same question in the same words rather than each spelling it out.
 *
 * Literal rather than imported: `TEAM_SESSION` lives in a service that reads
 * the database, and this has to be importable from anywhere.
 */
const CUP_SESSION = "Team Session";

/**
 * A session whose lineup the organizer has not announced. The captains'
 * pairings are a draft until then — nobody but staff sees them, and nobody
 * but staff can score them. Per session, because a captain picks the
 * afternoon's pairs knowing the morning's score.
 */
export function lineupHidden(stage: { type: string; lineupPublished?: boolean | null }): boolean {
  return stage.type === CUP_SESSION && !stage.lineupPublished;
}

/** A round played as a cup session, between the cup's two teams. */
export function isCupSession(stage: { type: string }): boolean {
  return stage.type === CUP_SESSION;
}

/** What a player is told when they try to score one. */
export const LINEUP_HIDDEN = "This session's lineup hasn't been announced yet — your match appears once the organizer publishes it.";

/**
 * Whether a score saved into this match keeps a concession already on it.
 *
 * Everywhere else, a real result supersedes a forfeit: an organizer who
 * recorded one against the wrong name and then entered the true card should
 * see the card. In a cup, the concession is the ORGANIZER's call (Ajay,
 * 2026-10-06: "let organizer control the score entry") while the players go on
 * saving their cards — so a player's save must not quietly undo it. The
 * organizer undoes a concession on the Team cup screen.
 */
export function keepsConcession(stageType: string): boolean {
  return stageType === CUP_SESSION;
}

/* THE LINEUP HAS ONE DOOR (H10, 14 Dec 2026). What each press is told, and the small rules behind it, so the server and the
   screen say one sentence. The questions are asked in `services/cup-lineup.ts`. */

/** Over a cup session's pairs on Teams, where they are read only, and what each of its five presses is answered. */
export const CUP_PAIRS_DOOR = "These pairs are the cup lineup. Change them on Team cup.";

/** Remove, on a match with one hole, one stroke or a concession in it. */
export const CUP_MATCH_HAS_SCORES = "That match has scores in it, so it stays. Clear its scores first.";

/** Take the announcement back, once anybody in the session has begun. */
export const CUP_SESSION_UNDER_WAY = "That session is under way, so its lineup stays announced.";

/** New holes, or a new format, once anything is recorded in one of the matches: a hole, one stroke, a pick-up or a result. */
export const ROUND_MATCH_HAS_SCORES = "One of its matches has scores in it. Clear that match on Score entry first.";

/** A change of format to another number a side, with the lineup out. */
export const CUP_LINEUP_ANNOUNCED = "The lineup is announced. Take it back on Team cup first.";

/** A press that makes the flights again, and so may put a player of the lineup on the other team. `then` is what it was for. */
export function cupLineupHoldsTheTeams(then: string): string {
  return `This cup's lineup is picked from these teams. Remove its matches on Team cup first, then ${then}.`;
}

/** Players a side in a session of this format: one for singles, two for a pair format. */
export function cupSideSize(format: string): number {
  return Math.max(1, lookupFormat(format.trim())?.sideSize ?? 1);
}

/** A side that plays one ball between its players (foursomes, greensomes, a scramble), or a single: short of a player it cannot go out. */
export function needsItsWholeSide(format: string): boolean {
  return cupSideSize(format) === 1 || sharesOneCard(format);
}

/** "a", "a and b", "a, b and c". */
function listed(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** A move refused because he is in a lineup: the way out is to take the match out first. `kinds` are his sessions' ("Singles"). */
export function inLineupWords(name: string, kinds: readonly string[], matches: number): string {
  const which = listed([...new Set(kinds)].map((k) => k.toLowerCase()));
  const one = matches === 1;
  return `${name} is in the ${which} ${new Set(kinds).size > 1 ? "lineups" : "lineup"}. Remove ${one ? "that match" : "those matches"} on Team cup first, then move them.`;
}

/** A move refused because he has begun: what he won or lost was for that team. */
export function playedForWords(name: string, team: string): string {
  return `${name} has played for ${team} in this cup, so can't change teams.`;
}

/**
 * WHY THE BOARD CANNOT PLACE A MATCH, or null when it can. Each side is the flight its player, or its pair, is in now
 * (null for a side that is not there any more). A match like this is counted for nobody, so staff are shown it, with the
 * way out: Remove, or, once `begun`, its scores cleared first, because a match with a score in it may not be removed.
 */
export function misplacedWords(
  sides: readonly [{ flight: string; names: readonly string[] } | null, { flight: string; names: readonly string[] } | null],
  teams: readonly [string, string],
  sideSize: number,
  begun: boolean,
): string | null {
  const [a, b] = sides;
  const out = begun ? "Clear its scores on Score entry, then remove it here." : "Remove this match.";
  if (!a || !b) return `One side of this match is gone. ${out}`;
  const off = [a, b].find((s) => !teams.includes(s.flight));
  if (off) return `${listed(off.names)} ${off.names.length === 1 ? "is" : "are"} on neither team. ${out}`;
  if (a.flight === b.flight) return `Both ${sideSize > 1 ? "pairs" : "players"} are on one team. ${out}`;
  return null;
}

/** The same match once it has begun, with both its sides still there: the way out is to put him back. */
export function misplacedAndBegunWords(name: string, team: string): string {
  return `${name} played this match for ${team}. Put them back on ${team} and it counts again.`;
}

/** Announce refused: a player of a singles, or of a side with one ball, has gone. */
export function outOfLineupWords(names: readonly string[], matches: number): string {
  const one = names.length === 1;
  return (
    `${listed(names)} ${one ? "is" : "are"} out of the event and ${one ? "is" : "are"} in this lineup. ` +
    `Remove ${matches === 1 ? "that match" : "those matches"} and pick ${one ? "another player" : "other players"}, then announce it.`
  );
}

/** A four-ball side may go out with one partner. */
export function mayPlayAloneWords(name: string): string {
  return `${name} may play alone (Rule 23.4).`;
}

/** On a match in the lineup: who in it has left the event, and whether his partner may go out without him. */
export function outOfEventWords(names: readonly string[], alone: string | null): string {
  return `${listed(names)} ${names.length === 1 ? "is" : "are"} out of the event.${alone ? ` ${mayPlayAloneWords(alone)}` : ""}`;
}

export interface MatchLeftBehind {
  /** "Singles", "Four-Ball". */
  kind: string;
  /** "A1 v B1". */
  match: string;
  /** Something is recorded in it, so nobody else may be put in his place. */
  begun: boolean;
  /** The partner left, in a format he may play alone. */
  alone: string | null;
}

/**
 * Said after a withdrawal or a disqualification: the matches he leaves behind, and what the Committee may do. The app
 * concedes nothing by itself. Empty where he leaves none.
 */
export function leftInLineupWords(name: string, left: readonly MatchLeftBehind[]): string[] {
  // A four-ball that has begun goes on with his partner, so nobody is told to concede it (the golf lead, 2 Jan 2027): a desk that
  // did as it was told gave the point to the side that had lost on the cards.
  const on = left
    .filter((m) => m.begun && m.alone)
    .map((m) => `${name} is in the ${m.kind.toLowerCase()}: ${m.match}. ${m.alone} may play on alone (Rule 23.4). Concede it on Team cup only if ${m.alone} stops too.`);
  const rest = left.filter((m) => !(m.begun && m.alone));
  if (rest.length === 0) return on;
  const it = rest.length === 1 ? "it" : "them";
  const where = listed(rest.map((m) => `the ${m.kind.toLowerCase()}: ${m.match}`));
  const act = rest.every((m) => m.begun) ? `Concede ${it} on Team cup.` : `Replace them or concede ${it} on Team cup.`;
  const alone = [...new Set(rest.flatMap((m) => (m.alone ? [m.alone] : [])))];
  return [`${name} is in ${where}. ${act}`, ...alone.map(mayPlayAloneWords), ...on];
}

export interface CupFormatAsk {
  headline: string;
  says: string;
  confirmLabel: string;
  /** The format that stays if the press is taken back; the question's other button says "Keep" and this. */
  keepLabel: string;
}

/** Changing a session to a format with another number a side: its matches cannot be played in it, so the press asks. */
export function cupFormatAsk(from: string, toKind: string, matches: number): CupFormatAsk {
  const size = cupSideSize(from);
  const whom = size === 1 ? "single players" : size === 2 ? "pairs" : `teams of ${size}`;
  const one = matches === 1;
  return {
    headline: `This makes the session ${toKind.toLowerCase()}.`,
    says: `Its ${matches} ${one ? "match is" : "matches are"} for ${whom}, so ${one ? "it is" : "they are"} taken out and you pick again.`,
    confirmLabel: "Change and clear the lineup",
    keepLabel: from,
  };
}
