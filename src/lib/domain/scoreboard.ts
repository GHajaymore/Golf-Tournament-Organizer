/**
 * THE HAND-HUNG SCOREBOARD — how the player's Today screen reads, chosen by
 * the club on 2026-09-19 ("go with the scorecard look", design D).
 *
 * A scoreboard beside the 18th green hangs a surname, a position, holes
 * played and a total on tiles. This module turns the board's own rows into
 * those tiles. It decides only how to SAY a row — every number comes from
 * `standingRows` and `rankedScore`, the same as the Board tab, so the two
 * screens cannot disagree about who leads.
 */

import { holdsPosition, placeText, sharedRanks } from "./shared-position";

export interface BoardRow {
  id: string;
  name: string;
  rank: number;
  ranked: boolean;
  /**
   * Whether this row has a RESULT in this round yet — a match player who has
   * not teed off is `ranked` but not `started`, and holds no position. Same
   * fact `standingRows` computes for the player's own screen; see
   * `holdsPosition`.
   */
  started: boolean;
  thru: number;
  holesOwed: number;
  absent?: boolean;
}

/**
 * Surnames, upper-cased, the way they are painted on a board — and told apart
 * where two players share one: "S. KIM" and "J. KIM". A player with one name
 * keeps it.
 */
export function boardNames(names: readonly string[]): string[] {
  const parts = names.map((n) => n.trim().split(/\s+/).filter(Boolean));
  const surname = (p: string[]) => (p.length ? p[p.length - 1] : "").toUpperCase();
  const count = new Map<string, number>();
  for (const p of parts) count.set(surname(p), (count.get(surname(p)) ?? 0) + 1);
  return parts.map((p) => {
    const s = surname(p);
    if ((count.get(s) ?? 0) > 1 && p.length > 1) return `${p[0][0].toUpperCase()}. ${s}`;
    return s || "—";
  });
}

/**
 * WHAT THE BIG NUMBER ON TODAY IS — the card, or the whole tournament.
 *
 * The figure is the player's standing, which is right: it is the number they
 * are ranked on. But the panel said "YOUR CARD" over it whatever it covered,
 * beside this round's hole-by-hole tiles — so on the seeded league's week 4 it
 * read "YOUR CARD · FINAL · 132" when the week-4 card scored 36 and 132 was the
 * season, and on the 36-hole championship "YOUR CARD · +27" over a round-2
 * card. Walked as a member, 2026-09-26.
 *
 * So when the standing covers more holes than this round has, it is named for
 * what it is: "YOUR TOTAL · 72 HOLES". One round, it stays YOUR CARD.
 *
 * AND A TOTAL IS NOT FINAL WHILE THE TOURNAMENT IS STILL BEING PLAYED. The
 * standing's label says "Final" when this player has returned every hole they
 * owe SO FAR — true of a card, and what "YOUR CARD · FINAL" always meant. Put
 * the same word after "YOUR TOTAL" and it becomes a claim about the season:
 * the seeded league read "YOUR TOTAL · 72 HOLES · FINAL · 132" four weeks into
 * seven, with the next round on Tuesday and "these standings will change"
 * printed beneath it. Walked 2026-09-26, the day this headline was written.
 * So a complete total in a tournament not yet completed says "SO FAR"; once
 * the organizer completes it, "FINAL" is true and is what it says.
 */
export function heroHeadline(input: {
  scoreLabel?: string | null;
  filled?: number;
  holesOwed: number;
  /** Holes returned against `holesOwed` — decides "complete so far" from data, not the label's words. */
  thru?: number;
  roundHoles: number;
  /** The organizer has marked the tournament completed. */
  tournamentOver?: boolean;
}): string {
  const label = input.scoreLabel ?? (input.filled !== undefined ? `${input.filled} in` : "Not started");
  const total = input.roundHoles > 0 && input.holesOwed > input.roundHoles;
  if (!total) return `YOUR CARD · ${label.toUpperCase()}`;
  const complete = (input.thru ?? 0) >= input.holesOwed;
  // Only the first part is the "how far" word; anything after it ("· gross")
  // says what the number is, and stays.
  const [, ...rest] = label.split(" · ");
  const said = complete && !input.tournamentOver ? ["So far", ...rest].join(" · ") : label;
  return `YOUR TOTAL · ${input.holesOwed} HOLES · ${said.toUpperCase()}`;
}

/**
 * "1", "T3" — a shared position carries the T a scoreboard paints. Counted
 * over the whole field, not the rows shown, so a tie with somebody below the
 * fold is still a tie. An unranked row has no position.
 */
export function positionLabel(
  row: Pick<BoardRow, "rank" | "ranked" | "started">,
  all: readonly Pick<BoardRow, "rank" | "ranked" | "started">[],
): string {
  if (!holdsPosition(row) || row.rank <= 0) return "–";
  return placeText(row, sharedRanks(all));
}

/**
 * The THRU tile: holes played, "F" when the card is in, "–" before a shot.
 * The same thresholds as the Board tab's "thru 14" / "F".
 */
export function thruTile(
  row: Pick<BoardRow, "thru" | "holesOwed" | "absent"> & TodayFields,
  holes: number,
): string {
  if (row.absent || row.thru <= 0) return "–";
  const today = todaysThru(row, holes);
  if (today.thru <= 0) return "–";
  return today.thru >= today.owed ? "F" : String(today.thru);
}

/** The fields `todaysThru` reads — all optional, so a one-round row needs none. */
export interface TodayFields {
  roundThru?: number;
  roundHoles?: number;
  missedCut?: string;
  missedRound?: string;
  withdrew?: boolean;
  disqualified?: boolean;
}

/**
 * HOW FAR THROUGH TODAY'S ROUND (2026-10-09, grid cell T67).
 *
 * A golf board's "thru" is the round being played, not the tournament: with
 * Round 2 under way the board read "F" against a player who had not started
 * it (their only card, Round 1, was complete) and "thru 27" against one nine
 * holes in. Where the row carries `roundThru` (more than one round) and the
 * player is IN this round, that is the count; a player the cut, a withdrawal,
 * a DQ or a missed closed round took out of it keeps the tournament count, so
 * their reason still reads against a finished card.
 */
export function todaysThru(
  row: Pick<BoardRow, "thru" | "holesOwed"> & TodayFields,
  holes: number,
): { thru: number; owed: number } {
  /**
   * A MISSED ROUND IS NOT TODAY'S ROUND (2026-10-10). `missedRound` names any
   * closed round the player has no card for, and was read as "not in today's
   * round" — so a league member who missed week 2 and played week 3 read
   * "thru 18" on a nine-hole league: the tournament count, against everybody
   * else's 9. Out of today's round only when today's card is empty too.
   */
  const missedToday = !!row.missedRound && !row.roundThru;
  const inRound =
    row.roundThru !== undefined && !row.missedCut && !missedToday && !row.withdrew && !row.disqualified;
  return inRound
    ? { thru: row.roundThru!, owed: row.roundHoles && row.roundHoles > 0 ? row.roundHoles : holes }
    : { thru: row.thru, owed: row.holesOwed > 0 ? row.holesOwed : holes };
}

/**
 * Which rows hang on the small board: the leaders, and the player themself.
 *
 * The top `limit` in board order. If the player is further down, their row is
 * added at the end with `gap` set, so the screen can draw the break a real
 * board shows between the leaders and the rest — a player always finds
 * themself on it.
 *
 * NOTHING before anybody has a place (2026-10-10): a waitlisted society member
 * opened Today the day before the round and read LEADERS over five names,
 * alphabetical, every one "Not ranked, not started" — a leaderboard of nobody,
 * in the place the leaders go. Rows that do not say whether they are ranked
 * are taken as they come.
 */
export function leadersWithYou<T extends { id: string; ranked?: boolean; rank?: number; started?: boolean }>(
  rows: readonly T[],
  youId: string,
  limit: number,
): { row: T; gap: boolean }[] {
  if (rows.length > 0 && rows.every((r) => r.ranked === false)) return [];
  const top = rows.slice(0, limit).map((row) => ({ row, gap: false }));
  if (!youId || top.some((t) => t.row.id === youId)) return top;
  const you = rows.find((r) => r.id === youId);
  if (!you) return top;
  // A BOARD NEVER SPLITS A TIE: a player level on the place of the last row
  // shown (T5 and listed sixth) follows it with no break. The break is only
  // drawn between different places. Rows without a rank, unranked or not yet
  // started hold no place and are never joined to one.
  const last = top[top.length - 1]?.row;
  const holds = (r: T) =>
    r.rank !== undefined && r.rank > 0 && holdsPosition({ ranked: r.ranked ?? true, started: r.started ?? true });
  const level = !!last && holds(you) && holds(last) && you.rank === last.rank;
  return [...top, { row: you, gap: !level }];
}

export type TileMark = "under" | "over" | "par" | "blank";

/**
 * How a hole's tile is marked on the card board: red and ringed under par,
 * boxed over par — the marking a printed card uses. No par, no mark: a score
 * is never called a birdie against a par the round does not have.
 */
export function tileMark(stroke: number | null | undefined, par: number | undefined): TileMark {
  if (stroke === null || stroke === undefined) return "blank";
  if (!par) return "par";
  if (stroke < par) return "under";
  if (stroke > par) return "over";
  return "par";
}
