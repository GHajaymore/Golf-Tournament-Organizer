import type { BoardRules } from "./board-rules";
import { keepsASeason } from "./league-of";

/**
 * IS THIS ROUND A COMPETITION IN ITS OWN RIGHT, OR A LEG OF A TOTAL? (FC1, the Golf Pro's ruling of 8 Dec 2026.)
 *
 * The one question that decides how a round's winner line breaks a tie:
 *
 *  - A competition in its own right has a result of its own: a one-round event, a league or series week, a
 *    stroke round on a day whose rounds are not added together. Its tie is decided by the Terms of the
 *    Competition (Committee Procedures 5A(6)), which here is the board's countback, so the line names the
 *    players the board places 1st and no one else (Ruling 1).
 *  - A LEG is a round whose score the board adds to another round's to make one total (a 36-hole medal). The
 *    Rules give a leg no winner (Rule 3.3a: the winner completes ALL rounds in the fewest strokes), so there is
 *    nothing to break: a level pair is shared, the countback unasked (Ruling 2).
 *
 * Read from FACTS, never the kind word (`playKind` is copy only):
 *  - `summedIds`: the rounds the board adds together (`EventState.strokeRounds`). A round outside them, or the
 *    only one in them, is added to nothing.
 *  - a SEASON: the Committee said each round stands alone (`Event.standingsOver` is "season"), or the event keeps a
 *    league table or a weekly sign-up (`keepsASeason`, which may never be "one competition"). A league week is
 *    its own competition however the season table adds the weeks up, as the week sheet already counts it back.
 *
 * "" (never asked) with several rounds added together is a medal of legs: what the board has always done.
 */
export function roundStandsAlone(
  roundId: string,
  summedIds: readonly string[],
  event: { standingsOver: string; leaguePoints: string; attendanceMode: string },
): boolean {
  if (event.standingsOver === "season" || keepsASeason(event)) return true;
  if (!summedIds.includes(roundId)) return true;
  return summedIds.length < 2;
}

/**
 * THE ROUNDS OF THE COMPETITION: the rounds a board sums, less any that were never played (ruling 5, 12 Dec 2026).
 *
 * A round rained off is cancelled by the Committee and is not a round of the competition, so the last round a tie is
 * counted back on is the last one that COUNTED, and 36 holes cut to 18 by the weather are a one-round competition, its
 * one round decided as any one round is. Read as the plain last round, a tie after a washed-out Sunday was left shared
 * with nobody's card to read, under cards from Saturday that decide it.
 *
 *   `over` ....... the Committee closed the round, or completed the event: no card is coming.
 *   `played` ..... somebody has a hole on a card for it.
 *
 * Only a round that is over AND has no card is left out. One still to play is a round of the competition: a tie beside
 * it stays level until it is played, or until the event is completed without it. The last of the list is the round the
 * countback reads. Never empty while there are rounds: with nothing played at all there is nothing to leave out.
 *
 * An event completed before the line counted every round (`BoardRules`).
 */
export function roundsOfTheCompetition<T extends { over: boolean; played: boolean }>(
  rounds: readonly T[],
  rules: BoardRules,
): T[] {
  const counted = rules === "corrected" ? rounds.filter((r) => r.played || !r.over) : [];
  return counted.length > 0 ? counted : [...rounds];
}

/**
 * WHO THE COUNTBACK PLACES FIRST among cards level on the round's score: every card that no other card beats on
 * the board's own countback (`countbackCompare`, passed in, never copied). Negative `countback(a, b)` means `a`
 * ranks ahead, as the board reads it.
 *
 * Asked as "unbeaten" rather than "first after a sort", so the answer cannot depend on the order the cards were
 * listed in (Ruling 3: a tie the countback cannot break is shared, never settled by name, entry or list order).
 * Where the countback is a total order, which it is between finished cards, this is exactly the board's 1st.
 */
export function firstOnCountback<T>(level: readonly T[], countback: (a: T, b: T) => number): T[] {
  return level.filter((x) => !level.some((y) => y !== x && countback(y, x) < 0));
}

/** A row, the place it holds, and the row above it to explain a tie against (null where nobody above has its figure). */
export interface CountbackPlace<T> {
  row: T;
  place: number;
  above: T | null;
}

/**
 * THE PLACES OF A BOARD WHOSE TIES GO TO THE COUNTBACK: the ONE numbering, for the leaderboard, a league night, the
 * team board, the pairs' total and the Modified Stableford table.
 *
 * `rows` come in the order of the figure the board ranks on. Each run of rows on the same figure is split by asking
 * `firstOnCountback` again and again: everyone nobody beats shares the first place, then everyone nobody LEFT beats,
 * and so on; the next place is numbered past all of them (T1, T1, then 3rd).
 *
 * WHY NOT SORT ON THE COUNTBACK AND COMPARE NEIGHBOURS, which every one of those boards did: a card the countback
 * cannot read (a player still out, a Modified Stableford pick-up) is level with EVERYBODY, so "level" does not carry
 * from one row to the next. Three players on one figure, Ann ahead of Bea on the last nine and Cal still out: entered
 * Ann, Cal, Bea the board printed all three 1st; entered Cal, Ann, Bea it printed T1, T1, 3rd. The order they signed
 * up in decided who led. And the round's winner line, which asks `firstOnCountback`, named Ann and Cal whichever.
 *
 * `rules` is REQUIRED (ruling 1): an event completed before the line keeps the places that sort gave it
 * (`placesAsPublished`, the only copy of the old numbering).
 */
export function placesOnCountback<T>(
  rows: readonly T[],
  sameFigure: (a: T, b: T) => boolean,
  countback: (a: T, b: T) => number,
  rules: BoardRules,
): CountbackPlace<T>[] {
  if (rules === "as-published") return placesAsPublished(rows, sameFigure, countback);
  const out: CountbackPlace<T>[] = [];
  for (let i = 0; i < rows.length; ) {
    let end = i + 1;
    while (end < rows.length && sameFigure(rows[i], rows[end])) end += 1;
    let left = rows.slice(i, end);
    let before: T[] = [];
    while (left.length > 0) {
      const found = firstOnCountback(left, countback);
      // Never empty between cards (a countback cannot go round in a circle); all of them, rather than a loop, if it were.
      const tier = found.length > 0 ? found : left;
      const place = out.length + 1;
      tier.forEach((row, k) => {
        const above = k > 0 ? tier[k - 1] : ([...before].reverse().find((x) => countback(x, row) < 0) ?? null);
        out.push({ row, place, above });
      });
      before = tier;
      left = left.filter((x) => !tier.includes(x));
    }
    i = end;
  }
  return out;
}

/**
 * THE PLACES AS THEY WERE NUMBERED UNTIL 12 DEC 2026, for an event completed before the line (`boardRulesFor`) and
 * nothing else: each run sorted on the countback, then every row compared with the one above it. Its fault is the one
 * `placesOnCountback` describes, and it is kept because those are the places the prizes were given on.
 */
function placesAsPublished<T>(
  rows: readonly T[],
  sameFigure: (a: T, b: T) => boolean,
  countback: (a: T, b: T) => number,
): CountbackPlace<T>[] {
  const out: CountbackPlace<T>[] = [];
  for (let i = 0; i < rows.length; ) {
    let end = i + 1;
    while (end < rows.length && sameFigure(rows[i], rows[end])) end += 1;
    [...rows.slice(i, end)].sort(countback).forEach((row, k, run) => {
      const above = k > 0 ? run[k - 1] : null;
      const shares = above !== null && countback(above, row) === 0;
      out.push({ row, place: shares ? out[out.length - 1].place : out.length + 1, above });
    });
    i = end;
  }
  return out;
}
