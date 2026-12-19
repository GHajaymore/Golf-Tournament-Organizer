/**
 * Who won a tournament, and why the app will not decide it alone.
 *
 * The club's permanent record — the board in the hall with names going back
 * decades — is the one thing in this app that must never change by itself. Two
 * separate reasons, and either alone would settle it.
 *
 * **A derived board rewrites history.** Standings are computed from the cards
 * every time they are drawn. Fix a scoring defect and every past tournament is
 * silently re-decided: team matches started pricing off Course Handicaps rather
 * than the roster index on 2026-08-22, which is exactly the kind of correction
 * a club wants going forward and never wants applied to the name already
 * engraved on a trophy. This is the same problem the per-round handicap freeze
 * solved, one level up.
 *
 * **And the winner is the committee's to declare.** Under the Rules the
 * Committee decides the result: a countback, a disqualification under Rule 1.2,
 * a tie settled by a play-off nobody entered into the app. A table cannot know
 * any of that. An honours board asserting the top row won is asserting
 * something nobody decided.
 *
 * So this SUGGESTS from the standings and refuses where it cannot see clearly.
 * A committee confirms, and the confirmed entry is the record.
 */

import type { CupResult } from "./cup";
import { sideTitles } from "./side-name";

/** A finishing position, from whichever board the tournament was scored on. */
export interface FinishingPosition {
  playerId: string;
  name: string;
  /** 1-based. Players who cannot be ranked are left out entirely. */
  rank: number;
}

/** Why the app will not name a winner on its own. */
export type NoChampionReason =
  | "not-completed"
  | "no-results"
  | "tied"
  /** Level on a board whose first place is settled on Results (`asResultsSay`), or two sides level on every step. */
  | "shared"
  | "unconfirmed"
  /** Its winner holds no place in the results any more. `choices` are whom the committee may name. */
  | "vacant"
  /** Its final has no result, or could not be read as one, so nobody is first. `choices`, as above. */
  | "unsettled"
  | "cup-halved"
  | "cup-not-played"
  | "cup-open";

export type ChampionSuggestion =
  | {
      ok: true;
      /**
       * The champion PLAYER's id, and only ever a player's. "" when the
       * champion is a team (`team` is set): a team is not a player, and an id
       * in this field is read as one — it is what `HonoursEntry.playerId` is
       * written from, the column kept "for linking to a member's history".
       */
      playerId: string;
      name: string;
      runnersUp: FinishingPosition[];
      /** Set when the champion is a team: the result as written, "Oakmere 6½–3½". */
      team?: { score: string };
      /** Set when the champions are a side of a four-ball, foursomes or scramble (`name` is both of them): "70 gross". */
      side?: { figure: string };
      /** Set when a play-off decided it, with the note the board's line carries: "Won the play-off at the 2nd extra hole". */
      playoff?: { note: string };
    }
  | {
      ok: false;
      reason: NoChampionReason;
      tied: FinishingPosition[];
      /** Reason "shared", where the ones who share it are sides: the one line the board keeps for them, and on what. */
      sides?: { name: string; figure: string };
      /** Reasons "vacant" and "unsettled": everybody the committee may give the title to (`forTheCommittee`). */
      choices?: FinishingPosition[];
    };

/** What each refusal means, in the words a committee needs. */
export const CHAMPION_REFUSAL: Record<NoChampionReason, string> = {
  "not-completed":
    "This tournament hasn't finished. A winner goes on the board when the club says the tournament is over.",
  "no-results": "Nobody has a place on Results, so nobody can be named.",
  tied: "Two or more players finished level. The committee decides this one — a countback, a play-off, or a shared title.",
  shared: "They share first place. A play-off is recorded on Results.",
  unconfirmed: "Nobody has confirmed this result yet.",
  vacant: "Nobody who won it holds a place in the results. The committee decides who has the title.",
  unsettled: "Nobody is first on Results. The committee decides who has the title.",
  "cup-halved": "The cup was halved — neither team reached the points to win, so nobody is named on the board.",
  "cup-not-played": "No match was played, so the cup has no result and nobody is named on the board.",
  "cup-open": "The cup still has points to be decided. A team goes on the board once one of them has won it.",
};

/**
 * A TEAM CUP'S CHAMPION IS A TEAM (2026-10-30). The cup's own result —
 * `cupResult`, the one reader — names it with its score; a halved cup names
 * nobody, whoever holds the trophy; an open one names nobody yet.
 *
 * NO PLAYER ID (2026-11-02). The team's flight id used to ride in `playerId`
 * and so in `HonoursEntry.playerId`, where nothing joined it to anybody yet —
 * but the column says it holds a player, and the first reader to link a board
 * line to a member's history would have taken a flight for a person. A team
 * line is keyed by its tournament alone (one champion per cup) and carries its
 * words in `championName`, which is all a board line ever shows.
 */
export function suggestCupChampion(
  completed: boolean,
  cup: Pick<CupResult, "outcome" | "champion" | "teams" | "scoreLine">,
): ChampionSuggestion {
  if (!completed) return { ok: false, reason: "not-completed", tied: [] };
  if (cup.outcome === "halved") return { ok: false, reason: "cup-halved", tied: [] };
  if (cup.outcome === "not-played") return { ok: false, reason: "cup-not-played", tied: [] };
  if (cup.outcome !== "won" || !cup.champion) return { ok: false, reason: "cup-open", tied: [] };
  const team = cup.champion === "A" ? cup.teams[0] : cup.teams[1];
  return { ok: true, playerId: "", name: team.name, runnersUp: [], team: { score: cup.scoreLine } };
}

/**
 * The player the standings point at, or the reason they do not point cleanly.
 *
 * A tie at the top is REFUSED rather than broken. The tiebreakers this app
 * applies are the ones a committee configured for scoring; the ones that decide
 * a championship — a play-off, a countback the committee chose on the day, a
 * shared title — are not in the data. Picking the first of two players sorted
 * equal would be the app inventing a champion, and on a board that lasts
 * decades that is the worst possible place to guess.
 */
export function suggestChampion(input: {
  completed: boolean;
  positions: readonly FinishingPosition[];
  /** The knockout's winner has been disqualified (`vacateTitle`): whoever is placed next is not the champion. */
  vacant: boolean;
}): ChampionSuggestion {
  if (!input.completed) return { ok: false, reason: "not-completed", tied: [] };
  if (input.vacant) return { ok: false, reason: "vacant", tied: [] };

  const ranked = input.positions.filter((p) => Number.isFinite(p.rank) && p.rank > 0);
  if (ranked.length === 0) return { ok: false, reason: "no-results", tied: [] };

  const top = Math.min(...ranked.map((p) => p.rank));
  const leaders = ranked.filter((p) => p.rank === top);

  if (leaders.length > 1) {
    return { ok: false, reason: "tied", tied: leaders };
  }

  // The next two places, for the board's "and then" line. Sorted by rank and
  // then by name so a shared second is stable rather than however the query
  // happened to return them.
  const runnersUp = ranked
    .filter((p) => p.rank > top)
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
    .slice(0, 2);

  return { ok: true, playerId: leaders[0].playerId, name: leaders[0].name, runnersUp };
}

/**
 * THE HONOURS BOARD ONLY WRITES WHAT RESULTS SAYS (ruling 1, 14 Dec 2026), for a tournament decided on strokes or points.
 *
 * It used to offer "Ann won" and "Bea won" under a tie: a second door to who won, which no other screen heard of. The
 * play-off is said where the results are made final now, and the places already hold it. So a player who won one is named
 * with it, and two who are still level share the title, both of them on the board. A table of matches has no such place
 * to say it yet and keeps its choice.
 */
export function asResultsSay(suggestion: ChampionSuggestion, playoff: { note: string } | null): ChampionSuggestion {
  if (suggestion.ok) return playoff ? { ...suggestion, playoff } : suggestion;
  return suggestion.reason === "tied" ? { ...suggestion, reason: "shared" } : suggestion;
}

/**
 * NOBODY IS FIRST ON RESULTS, AND THE TITLE IS THE COMMITTEE'S TO GIVE (14 Dec 2026): the winner of the final or of the
 * knockout was disqualified, or the final has no result. The board said so and had no press for it. `choices` are the players
 * who hold a place, in order, and the committee names one of them. It stays a name on the board: Results still place nobody
 * first, so the season and the prizes are not moved by it.
 */
export function forTheCommittee(suggestion: ChampionSuggestion, choices: readonly FinishingPosition[]): ChampionSuggestion {
  if (suggestion.ok || suggestion.reason === "not-completed" || choices.length === 0) return suggestion;
  return { ok: false, reason: suggestion.reason === "vacant" ? "vacant" : "unsettled", tied: [], choices: [...choices] };
}

/** The note of a champion the committee named where Results name nobody, unless it wrote its own. */
export const NAMED_BY_THE_COMMITTEE = "Named by the committee";

/**
 * THE WINNERS OF A PAIRS EVENT (ruling on F5, 14 Dec 2026): the side, by its players' names, with what it won on. No player
 * id, as for a team cup: the line is the pair's. Two sides level on every step of the countback share one line, because
 * the board keeps one line without a player for each tournament.
 */
export function suggestSideChampions(
  completed: boolean,
  sides: ReadonlyArray<{ name: string; members: string[]; place: number; figure: string }>,
): ChampionSuggestion {
  if (!completed) return { ok: false, reason: "not-completed", tied: [] };
  if (sides.length === 0) return { ok: false, reason: "no-results", tied: [] };
  const top = Math.min(...sides.map((s) => s.place));
  const first = sides.filter((s) => s.place === top);
  const name = sideTitles(first);
  const { figure } = first[0];
  return first.length > 1 ? { ok: false, reason: "shared", tied: [], sides: { name, figure } } : { ok: true, playerId: "", name, runnersUp: [], side: { figure } };
}

/** The note of sides that share a title. A report that says "Joint winners" beside it has said so already, and leaves it out. */
export const SHARED_TITLE = "Shared title";

/** One line on the board: a tournament, a year, and whose name is on it. */
export interface HonoursEntry {
  eventId: string;
  eventName: string;
  /** As the club wrote it — free text, because "May 14–16, 2026" is a date
   *  range and "Winter 2025/26" is a season. */
  dates: string;
  /** The year the board sorts and groups by. 0 when the dates say nothing. */
  year: number;
  championName: string;
  /** Who confirmed it, so "says who?" has an answer years later. */
  confirmedBy: string;
}

/**
 * The year a tournament belongs to on the board.
 *
 * Read out of the free-text dates rather than from `completedAt`: a club
 * finishing its 2025 winter league in January 2026 has run a 2025 competition,
 * and the board it hangs in the hall says 2025. Falls back to the completion
 * year, and then to nothing at all rather than to a guess.
 */
export function honoursYear(dates: string, completedAt?: Date | null): number {
  const found = dates.match(/\b(19|20)\d{2}\b/g);
  if (found && found.length > 0) {
    // The LAST year mentioned: "Winter 2025/26" is decided in 2026, and a
    // range like "Dec 2025 – Jan 2026" ends in the year it was won.
    return Number(found[found.length - 1]);
  }
  if (completedAt) return completedAt.getFullYear();
  return 0;
}

/**
 * The board, newest first, grouped by year.
 *
 * Entries with no year sit together at the end under their own heading rather
 * than being dropped or filed under a year nobody chose.
 */
export function honoursByYear(entries: readonly HonoursEntry[]): Array<{ year: number; entries: HonoursEntry[] }> {
  const byYear = new Map<number, HonoursEntry[]>();
  for (const entry of entries) {
    const list = byYear.get(entry.year) ?? [];
    list.push(entry);
    byYear.set(entry.year, list);
  }
  return [...byYear.entries()]
    // Newest first, and the undated group (0) always last however it sorts.
    .sort((a, b) => (a[0] === 0 ? 1 : b[0] === 0 ? -1 : b[0] - a[0]))
    .map(([year, list]) => ({
      year,
      entries: list.sort((x, y) => x.eventName.localeCompare(y.eventName)),
    }));
}

/**
 * WHO A BOARD LINE'S `playerId` POINTS AT: a player, a team, or nobody (J18).
 *
 * `HonoursEntry.playerId` is a PLAYER's id or "". Rows confirmed between #978
 * and 2026-11-02 may hold a team's Group id instead, and a column that can hold
 * either is a trap for the first reader that joins it to a person. This is the
 * one reader: every caller that wants to link a line to somebody asks it, and
 * none compares the string itself.
 *
 * - `player`: the id is a Player that exists (`knownPlayerIds` says so).
 * - `none`:   "" - a team cup's champion (its words are in `championName`) or
 *             an unlinked line. Nothing to link, nothing to look up.
 * - `team`:   an id that names no Player: a legacy Group id, or a player since
 *             deleted. Treated alike - never joined, the stored name is shown.
 *
 * The name on the board is `championName` in all three; it is never a lookup.
 */
export type HonoursHolder = { kind: "player"; playerId: string } | { kind: "team" } | { kind: "none" };

export function honoursHolder(playerId: string, knownPlayerIds: ReadonlySet<string>): HonoursHolder {
  if (!playerId) return { kind: "none" };
  return knownPlayerIds.has(playerId) ? { kind: "player", playerId } : { kind: "team" };
}
