import { joinedNames } from "./side-name";

/**
 * WHAT THE COURSES SCREEN SAYS WHEN A CARD SOMETHING WAS SCORED ON IS CORRECTED, before the press and after it, for both ways to change
 * a card: the editor's Save and the directory's card. One place for each sentence, so the two doors cannot come to say different things.
 */

/** A completed or archived tournament scored on the course. The server says which ones, and what Re-score moves in it. */
export interface TournamentLeft {
  name: string;
  why: "completed" | "archived";
  /** False where Re-score changes nothing in it. Otherwise why its card cannot be kept, so all but its match results are worked out again. */
  moves: false | "away" | "no-card" | "no-index";
}

/** What a corrected card left, named: work still to finish, and the tournaments that are over or in a lapsed club's archive. */
export interface CardCorrected {
  /** "zz cup, Round 2: A v B", or a round whose prizes and draw were not settled. */
  notFinished?: string[];
  leftAsTheyWere?: TournamentLeft[];
  /** This press kept a tournament's scored rounds on the old card. Never said of a press that wrote nothing, or found none to keep. */
  kept?: boolean;
  /** The results were kept, and a round still to play is on the corrected card. */
  stillToPlay?: boolean;
  /** One sentence a tournament whose settled side games paid differently on the corrected card (`sideGamesMovedWords`). */
  gamesMoved?: string[];
}

/** The tournaments whose old card cannot be kept, by why. */
export interface CannotKeep {
  /** A round or a match was played there away from the tournament's own course, and carries no card of its own. */
  away: string[];
  /** Scored with no course card, so there is no old one. */
  noCard: string[];
  /** A round that gives strokes was scored on a card with no stroke index. Left out where there is none. */
  noIndex?: string[];
  /** Its own results need no index, and net skins on them wait for one. Left out where there is none. */
  netSkins?: string[];
}

/**
 * A tournament's settled side games came out differently on the corrected card: how many, and where to look (golf ruling, 18 Dec
 * 2026). Never the game, its group or a player: a group's game is its own, and Winners & money shows each person theirs.
 */
export function sideGamesMovedWords(tournament: string, count: number): string {
  return `${count} side ${count === 1 ? "game" : "games"} in ${tournament} came out differently. Open its Winners & money to see what is left to pay.`;
}

/** The same, on the tournament's own record. */
export function sideGamesMovedOnRecord(count: number): string {
  return `The course card was corrected; ${count} side ${count === 1 ? "game was" : "games were"} worked out again and came out differently`;
}

/** The card is saved and some of the work is not done: which, and that the same press finishes it. Empty when all is done. */
export function notFinishedWords({ notFinished = [] }: CardCorrected, press: string): string {
  if (notFinished.length === 0) return "";
  return `The card is saved, but this could not be worked again just now: ${notFinished.join("; ")}. Press ${press} again to finish it.`;
}

/**
 * After Keep: what is on which card now. That every scored round keeps its card is said ONLY where this press kept one (golf ruling, 24
 * Dec 2026, batch b, row 1): another desk may just have re-scored them. Empty where there is nothing to say.
 */
export function afterKeepWords({ kept, stillToPlay }: CardCorrected): string {
  return [kept ? "Every round with a score in it keeps the card it was scored on." : "", stillToPlay ? "Rounds still to play use the corrected card." : ""]
    .filter(Boolean)
    .join(" ");
}

/** Why Keep is not offered, and what to press instead. `refused` is the answer to Keep sent anyway. Empty when every card can be kept. */
export function cannotKeepWords({ away, noCard, noIndex = [], netSkins = [] }: CannotKeep, refused = false): string {
  const said: string[] = [];
  // No "add this card as a new course instead": that would leave results worked with no strokes given.
  if (noIndex.length > 0) {
    const one = noIndex.length === 1;
    said.push(
      `${joinedNames(noIndex)} ${one ? "was" : "were"} scored on a card with no stroke index, so ${one ? "it has" : "they have"} no old card to keep.${refused ? " Nothing was saved." : ""} Re-score gives ${one ? "it" : "them"} this card. The scores entered stay as they are.`,
    );
  }
  if (netSkins.length > 0) {
    const one = netSkins.length === 1;
    said.push(
      `Net skins on ${joinedNames(netSkins)} need a stroke index, so ${one ? "it has" : "they have"} no old card to keep.${refused ? " Nothing was saved." : ""} Re-score gives ${one ? "it" : "them"} this card. The scores entered stay as they are.`,
    );
  }
  if (noCard.length > 0) {
    const one = noCard.length === 1;
    said.push(
      `${joinedNames(noCard)} ${one ? "was" : "were"} scored with no course card, so ${one ? "it has" : "they have"} no old card to keep.${refused ? " Nothing was saved." : ""} Re-score gives ${one ? "it" : "them"} this card. To leave every result as it is, add this card as a new course instead.`,
    );
  }
  if (away.length > 0) {
    const one = away.length === 1;
    said.push(
      `${joinedNames(away)} ${one ? "was played on this course away from its own course, so it" : "were played on this course away from their own course, so they"} cannot keep the old card. Re-score ${one ? "it" : "them"}, or add the corrected card as a new course.`,
    );
  }
  return said.join(" ");
}

/** The same sentence said once for every tournament it is true of. */
function oneForAll(left: readonly TournamentLeft[], words: (names: string, one: boolean, t: TournamentLeft) => string, same: (t: TournamentLeft) => string): string[] {
  const groups = new Map<string, TournamentLeft[]>();
  for (const t of left) groups.set(same(t), [...(groups.get(same(t)) ?? []), t]);
  return [...groups.values()].map((g) => words(joinedNames(g.map((t) => t.name)), g.length === 1, g[0]));
}

/** In the question: what Re-score does in each tournament that is over, or archived. One sentence or more for each kind. */
export function staysWords(stays: readonly TournamentLeft[] = []): string[] {
  return oneForAll(
    stays,
    (names, one, { why, moves }) => {
      const [is, its, it] = one ? ["is", "its", "it"] : ["are", "their", "they"];
      if (moves === false) {
        const same = `${names} ${is} ${why}, so ${its} results, prizes, side games and season points stay as they are`;
        return why === "archived"
          ? `${same}.`
          : `${same}, on the card ${it} ${one ? "was" : "were"} played on. If that card was wrong on the day, reopen the tournament first.`;
      }
      const Its = one ? "Its" : "Their";
      const away = moves === "away" ? `, but ${it} ${one ? "was" : "were"} played on this course away from ${its} own course` : "";
      // Nothing in it was worked out on the old card, so there is nothing to work "again" and nothing to be left as it is.
      if (moves === "no-index") return `${names} ${is} ${why}. ${Its} match results stay. ${Its} other results, prizes and side games are worked out on the new card.`;
      return `${names} ${is} ${why}${away}. ${Its} match results stay. ${Its} other results, prizes and side games are worked out again on the new card. To leave them as they are, add this card as a new course instead.`;
    },
    (t) => `${t.why} ${t.moves}`,
  );
}

/** After the press: the tournaments that are over, or archived, and what became of them. Empty when there is none. */
export function leftAsTheyWereWords({ leftAsTheyWere = [] }: CardCorrected): string {
  return oneForAll(
    leftAsTheyWere,
    (names, one, { why, moves }) => {
      if (moves === false) return `Nothing changed in ${names}: ${one ? "it is" : "they are"} ${why}.`;
      const Its = one ? "Its" : "Their";
      return `${names} ${one ? "is" : "are"} ${why}. ${Its} match results stay as they were. ${Its} other results, prizes and side games are now worked out on the new card.`;
    },
    (t) => `${t.why} ${t.moves !== false}`,
  ).join(" ");
}
