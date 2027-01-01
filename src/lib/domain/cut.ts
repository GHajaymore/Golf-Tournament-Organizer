/**
 * Who survives a cut.
 *
 * The cut line and the qualification screen were two mechanisms for one
 * question, each with half an answer. The cut line could say "top 16" or "top
 * 50%" but only ever across the whole field; qualification could say "per
 * flight" or "overall" but lived at tournament level and had no percentage.
 * An organizer could set both, to different things, and nothing reconciled
 * them.
 *
 * This is the union: how many, and out of what.
 */

import { formGroups } from "./grouping";
import { cutRuleOf, cutTieRuleOf, cutDecidedBy, type CutTieRule } from "./cut-ready";
import { scoreOnBasis, type BasisScore, type RankingBasis } from "./stroke-countback";
import type { Player } from "./types";

export type CutScope = "overall" | "perFlight";
export type CutMode = "count" | "percent";

/**
 * Long-form explanations for the two cut settings, shown behind the info
 * control beside each field.
 *
 * They live here, next to the logic, because the difference between them is
 * subtle enough to have already caused a real bug: the dashboard highlighted
 * players using the qualification number when the tournament was actually
 * being decided by each round's own cut. An explanation kept in a component
 * can drift from the behaviour it describes; one kept here cannot go stale
 * without someone editing this file.
 */
export const CUT_SCOPE_HELP =
  "Overall takes the top players from the whole field, so one strong flight can fill most of the places. Per flight takes the same number out of each flight, so every flight sends somebody through regardless of how the others scored.";

export const ROUND_CUT_HELP =
  "This trims the field on the way out of this round: whoever survives plays the next one. It is set on each round, so a league can cut differently week to week. In stroke play the cut is made when you mark this round finished — the leaders get a card for the next round, a tie for the last place is settled the way you chose (everyone tied goes through, a play-off, or a countback), and nobody else does. After a round robin it is made when you draw the next round, and a tie for the last place is settled the same way, on points and the table's tie-breaks.";

export const QUALIFICATION_CUT_HELP =
  "This decides who reaches the knockout bracket, and it is a property of the tournament rather than of one round. A tournament that runs straight through from round to round does not need it — use the cut line on each round instead.";

export interface CutRule {
  scope: CutScope;
  mode: CutMode;
  /** Used when mode is "count" — per flight when the scope is per flight. */
  count: number;
  /** Used when mode is "percent". */
  percent: number;
}

export interface CutCandidate {
  id: string;
  /** Which flight they played in; null groups everyone together. */
  groupId?: string | null;
}

export function isCutScope(v: string): v is CutScope {
  return v === "overall" || v === "perFlight";
}

/**
 * HOW MANY PLACES A CUT LINE HOLDS (FV5, the Golf Pro's ruling of 8 Dec 2026).
 *
 * A percentage cut is taken of the players who STARTED, not of the cards that
 * came back and not of the entry: "the leading 50% of the field" means the
 * field that teed off. A no-return is a starter who did not finish — they were
 * in the field, and if they shrank it one player walking in after nine holes
 * would cost another a place. And the number is knowable once the field has
 * teed off, rather than moving with every card that does not come in. So:
 *
 *   places = ceil(started × percent / 100), capped at the RANKED cards
 *
 * because a no-return, a withdrawal or a disqualification is never through. 20
 * started, 4 no-returns, top 50%: 10 places out of 16 ranked cards — this read
 * 8 (ceil(16 × 0.5)) until FV5. A count cut ("top 16") is not sized on anything
 * and is only capped. Never fewer than one where anybody is ranked.
 *
 * `started` below `rankedCards` is read as `rankedCards`: a ranked card is a
 * player who started, whatever a caller's list of starters forgot.
 */
export function cutPlaces(rule: CutRule, started: number, rankedCards: number): number {
  if (rankedCards <= 0) return 0;
  const base = Math.max(started, rankedCards);
  const n = rule.mode === "percent" ? Math.ceil((base * rule.percent) / 100) : rule.count;
  return Math.max(1, Math.min(n, rankedCards));
}

/**
 * HOW MANY OF THOSE ENTERED A CUT LETS THROUGH, as it is said BEFORE the round is played ("4 of the 8 entered"): the figure the
 * cut's own control has always shown, moved here unchanged so the new Rounds card asks the same rule and never counts again
 * (UI/UX Lead, 28 Dec 2026). `each` is how many go through in one flight (the whole field where the cut is not per flight). Per
 * flight the cut is applied inside each flight, so "top 4" across eight flights advances thirty-two players, not four. With nobody
 * entered it is still the rule's own number, never a count of nothing: say it as a rule (`entered === 0`).
 */
export function cutEnteredSurvivors(
  cut: { mode: string; count: number; percent: number; perFlight: boolean },
  entered: number,
  flightCount: number,
): { flights: number; fieldPerBucket: number; each: number; survivors: number } {
  const flights = Math.max(1, flightCount);
  const fieldPerBucket = cut.perFlight ? Math.ceil(entered / flights) : entered;
  const each = cut.mode === "percent" ? Math.max(1, Math.ceil((fieldPerBucket * cut.percent) / 100)) : Math.max(1, Math.min(cut.count, fieldPerBucket || cut.count));
  const survivors = cut.perFlight ? Math.min(entered || each * flights, each * flights) : each;
  return { flights, fieldPerBucket, each, survivors };
}

/**
 * How many survive out of a field of this size, never fewer than one — a field
 * where everybody who started is ranked (`cutPlaces` with the two equal).
 */
export function survivorCount(rule: CutRule, fieldSize: number): number {
  return cutPlaces(rule, fieldSize, fieldSize);
}

/**
 * The players who go through, from standings already in finishing order.
 *
 * Order matters and is the caller's responsibility — this takes the front of
 * the list, it does not rank. Passing unsorted standings would silently cut
 * the wrong people, which is why the parameter is named for what it must be.
 *
 * A per-flight cut applies the rule *within each flight*, so "top 2" means two
 * from every flight rather than two from the tournament. That is what a club
 * means by it, and it is the difference between a bracket of eight and a
 * bracket of two.
 */
export function survivors(rankedInOrder: CutCandidate[], rule: CutRule): Set<string> {
  if (rule.scope === "overall") {
    const n = survivorCount(rule, rankedInOrder.length);
    return new Set(rankedInOrder.slice(0, n).map((p) => p.id));
  }

  // Group while preserving the ranking order inside each flight.
  const byFlight = new Map<string, CutCandidate[]>();
  for (const p of rankedInOrder) {
    const key = p.groupId ?? "";
    const list = byFlight.get(key);
    if (list) list.push(p);
    else byFlight.set(key, [p]);
  }

  const out = new Set<string>();
  for (const list of byFlight.values()) {
    // Sized against that flight, not the whole field: "top 50%" of a flight of
    // eight is four, whatever the other flights look like.
    const n = survivorCount(rule, list.length);
    for (const p of list.slice(0, n)) out.add(p.id);
  }
  return out;
}

/**
 * HOW A TIE FOR THE LAST PLACE AT A STROKE CUT IS SETTLED — chosen per cut by
 * the organizer (Ajay, 2026-10-23, "as recommended").
 *
 *   ties       everybody level on the SCORE of the last place goes through —
 *              "top 16 and ties". A cut to 16 can send 17 or 18 on.
 *   playoff    the players level on the score play off for the places left;
 *              the committee records who won (`CutTieDecision`).
 *   countback  the better last round where the cut is on several, then its
 *              last 9, last 6, last 3, last hole, on the basis the round is
 *              ranked by — the board's own countback, so the cut and the board
 *              cannot rank one card two ways — and where that still cannot
 *              separate them, a draw by lot the committee records.
 *
 * THE DEFAULT IS "ties", and on purpose. A committee must state its method in
 * the Terms of the Competition (Committee Procedures 5A(6), "How Ties Will Be Decided"), and
 * for a cut between two stroke rounds the method championships and clubs print
 * is "the leading N and ties": the next round is stroke play, so its field may
 * be any size, nobody is left waiting on a play-off in the dark, and no player
 * level with the last one through is sent home on the closing holes of a round
 * nobody told them was a tiebreak. It is also what this app already did by
 * default (Ajay's call of 2026-09-26) — a club that never opens the setting
 * plays the cut it always played. A play-off or a countback is what a field of
 * FIXED size needs, which is why a club with a reason chooses one.
 *
 * WHAT "TIES" MEANT BEFORE THIS (worth knowing): "level" was the board's RANK,
 * which the countback had already split. So "top 2 and ties" over 70, 72, 72
 * sent the 72 with the better last nine through and the other home — a
 * countback nobody had chosen, under words ("and ties") that promised both of
 * them a place. Level now means level on the score.
 */
// The type and its reader live beside `cutRuleOf`, which reads the rest of a
// cut off its Stage row; re-exported here, where the rule is applied.
export { cutTieRuleOf, CUT_TIE_RULES, DEFAULT_CUT_TIE_RULE, type CutTieRule } from "./cut-ready";

/**
 * WHAT A CUT LINE IS DRAWN THROUGH (J31, 2026-11-06) — the one thing about a
 * tie at the line that differs between a stroke cut and a round robin's.
 *
 *   card    a stroke round's board: level means level on the score, and the
 *           countback is the last round's card's (its score over several
 *           rounds, then its last 9, 6, 3, the last hole).
 *   table   a round robin's table of match points: level means level on
 *           points, and the countback is the table's own tie-breaks — the
 *           order the committee set for the round (head-to-head, holes won,
 *           …), which is what the table ranks on. A handicap and an entry
 *           order are not results and decide nothing (`rankPlayers`).
 *
 * The RULE is the same one (`cutLineOutcome`); only its words change. A
 * knockout's qualifying line (J30, after launch) is either kind, by what it
 * qualifies on.
 */
export type CutLineKind = "card" | "table";

/**
 * The rule as a committee prints it, for the setup screen and the rules sheet.
 * `on` is REQUIRED: a round robin's "countback" is not the last nine holes, and
 * a sheet saying so would publish a tie-break the table does not use.
 */
export function cutTieRuleWords(rule: CutTieRule, on: CutLineKind): string {
  if (rule === "playoff") return "A tie for the last place is decided by a play-off";
  if (rule === "countback") {
    return on === "table"
      ? "A tie for the last place is decided by the table's tie-breaks, in the order set for the round, then by lot"
      : "A tie for the last place is decided by countback (the better last round if there are several, then its last 9, 6, 3 and last hole), then by lot";
  }
  return on === "table"
    ? "Everybody level on points for the last place goes through"
    : "Everybody tied for the last place goes through";
}

/**
 * The committee's decision of one tie: who was level, and who went through.
 * Keyed by WHO was tied, so a corrected card that changes the tie leaves it
 * unsettled rather than applying a play-off to a different set of players. A
 * player who was tied and has since left is not a change of it: whoever beat
 * him beat the others too (`settlesTie`).
 */
export interface CutTieDecision {
  tied: string[];
  through: string[];
}

/** Read the stored decisions, refusing anything that is not one. */
export function cutTieDecisionsOf(json: string | null | undefined): CutTieDecision[] {
  try {
    const v = JSON.parse(json || "[]") as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter(
      (d): d is CutTieDecision =>
        !!d &&
        Array.isArray((d as CutTieDecision).tied) &&
        Array.isArray((d as CutTieDecision).through) &&
        (d as CutTieDecision).tied.every((x) => typeof x === "string") &&
        (d as CutTieDecision).through.every((x) => typeof x === "string"),
    );
  } catch {
    return [];
  }
}

/**
 * One row of the field a cut is taken out of, in finishing order.
 *
 * THE ROWS ARE EVERYBODY WHO STARTED (FV5): the ranked cards in the board's
 * order, then a row at rank 0 for each starter with no place (a no-return, or
 * a player who withdrew or was disqualified after teeing off). A rank-0 row is
 * never through and never level with anybody; it is counted in the field a
 * percentage is taken of (`cutPlaces`). A player who never teed off has no row.
 */
export interface CutLineRow extends CutCandidate {
  /** The board's place, after countback; 0 for a player with no position. */
  rank: number;
  /**
   * The score the round is decided on, as the board compares it
   * (`scoreOnBasis`) — equal for two players exactly when they are level.
   */
  score: number;
}

/** A tie at the line the rule could not settle by itself. */
export interface CutTie {
  /** The flight it is in under a per-flight cut; null for an overall one. */
  groupId: string | null;
  /** Everybody level on the last place, in finishing order. */
  playerIds: string[];
  /** How many of them go through. */
  places: number;
  /** What the committee owes: a play-off, or a draw by lot after countback. */
  by: "playoff" | "draw";
}

export interface CutOutcome {
  /** Who goes through — certain, or by a recorded decision. */
  through: Set<string>;
  /**
   * Ties still waiting on the committee. While any is here the cut CANNOT be
   * made (`strokeCutJudged`), and nobody in one may be told they are out —
   * they are neither in `through` nor out of it.
   */
  undecided: CutTie[];
  /** Ties the committee has settled, with who went through. */
  decided: (CutTie & { through: string[] })[];
}

/**
 * The board's stroke standings as the rows a cut reads: the ranked players in
 * the board's order, each with the score it is decided on, then every other
 * player who STARTED at rank 0. The basis is REQUIRED — "level" is a question
 * about one number, and a net cut asked on gross is a different cut.
 *
 * `started` is REQUIRED too (FV5, 8 Dec 2026): the players who teed off in the
 * first round of the cut's phase (round 1, or the round the last made cut
 * fed), each with their flight — `EventState.cutStarters`,
 * which counts a withdrawal or a disqualification after starting and leaves out
 * a player who never teed off. Without it a percentage cut was taken of the
 * returned cards: 20 started, 4 no-returns, top 50% sent 8 rather than 10.
 */
export function cutLineRows(
  standings: ReadonlyArray<BasisScore & { player: { id: string; groupId?: string | null }; rank: number; ranked: boolean }>,
  basis: RankingBasis,
  started: ReadonlyArray<CutCandidate>,
): CutLineRow[] {
  const ranked: CutLineRow[] = standings
    .filter((s) => s.ranked)
    .map((s) => ({ id: s.player.id, groupId: s.player.groupId ?? null, rank: s.rank, score: scoreOnBasis(s, basis) }));
  const seen = new Set(ranked.map((r) => r.id));
  const unplaced: CutLineRow[] = [];
  for (const p of started) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    // No score: a row with no place is never compared with anybody.
    unplaced.push({ id: p.id, groupId: p.groupId ?? null, rank: 0, score: Number.NaN });
  }
  return [...ranked, ...unplaced];
}

/**
 * A round robin's table as the rows a cut reads (J31, 2026-11-06): the table's
 * order, its shared places, and the match points it is decided on.
 *
 * `rank` is the table's own place, which two players SHARE when nothing they
 * did separates them on the tie-breaks the committee set (`rankPlayers`) — so a
 * "countback" at a round robin's line is those tie-breaks, and a draw by lot is
 * owed only where they run out. `score` is the points: "level" for a play-off,
 * or for "and ties", is level on points, whatever the tie-breaks then say.
 *
 * Every row of the table is a player who started (FV5): a round robin's table
 * holds the players who contested it, each with a place, and has no
 * "no-return" — so the field a percentage is taken of is the table itself.
 */
export function tableCutLineRows(
  table: ReadonlyArray<{ player: { id: string; groupId?: string | null }; stats: { totalPoints: number }; rank: number }>,
): CutLineRow[] {
  return table.map((rp) => ({ id: rp.player.id, groupId: rp.player.groupId ?? null, rank: rp.rank, score: rp.stats.totalPoints }));
}

/** A cut's settings as they sit on the Stage it feeds — the rule, the tie rule and the decisions. */
export interface CutStageFields {
  cutScope: string;
  cutMode: string;
  cutCount: number;
  cutPercent: number;
  cutTies: string;
  cutTieDecisions: string;
}

/**
 * WHO GOES THROUGH A ROUND ROBIN'S CUT (J31, 2026-11-06) — the same rule as a
 * stroke cut, asked of the table. `generateCutRound` makes the cut with it, the
 * board lights who is through with it, and `settleCutTie` records the
 * committee's decision against the ties it returns: one answer, so the board
 * cannot light a player the draw then leaves out.
 *
 * Until this, the cut took the front of the table's list — which, where the
 * tie-breaks ran out, was entry order: a tie at the line decided by who had
 * entered first, with nothing on any screen saying so.
 */
export function roundRobinCutOutcome(
  table: Parameters<typeof tableCutLineRows>[0],
  next: CutStageFields,
): CutOutcome {
  return cutLineOutcome(
    tableCutLineRows(table),
    cutRuleOf(next),
    cutTieRuleOf(next.cutTies),
    cutTieDecisionsOf(next.cutTieDecisions),
  );
}

/**
 * SOMETHING TO CUT ON (J31 review, 2026-11-07): whether the round a round
 * robin's cut is taken out of holds anything ENTERED — a hole of any match
 * (a halve is a result), a concession, or a stroke on any card filed for it.
 * The ONE predicate: the draw (`roundRobinCutFrom`) refuses to cut without
 * it, and the board lights nobody without it, so the board never lights a
 * field the draw would refuse to cut, nor stays dark over one it would cut.
 *
 * It replaced two that disagreed. The board asked the TABLE (`tableHasResults`:
 * a hole won, a match over, or points that differ) and the draw asked the
 * ROUND (`enteredCardCount`): a round drawn but unplayed under carry-forward
 * lit from the carried points while the draw refused "no results", and a
 * match with only halves entered stayed dark while the draw cut on it.
 *
 * Asked of the FEEDER's rows only — carried points are not a result of the
 * round that decides the cut.
 */
export function roundHasSomethingToCutOn(feeder: {
  matches: ReadonlyArray<{ holes: string; forfeitedBy?: string | null }>;
  cards: ReadonlyArray<{ strokes: string }>;
}): boolean {
  const parsed = (json: string): unknown[] => {
    try {
      const v = JSON.parse(json) as unknown;
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  };
  if (feeder.matches.some((m) => !!m.forfeitedBy || parsed(m.holes).some((h) => typeof h === "string" && h.trim() !== ""))) return true;
  return feeder.cards.some((c) => parsed(c.strokes).some((s) => typeof s === "number" && s > 0));
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join("\u0000") === [...b].sort().join("\u0000");

/**
 * WHETHER A RECORDED PLAY-OFF (OR DRAW) SETTLES THIS TIE (H7 F8). Three level for the last place, one wins the play-off and the
 * cut is made; a loser of it is then marked withdrawn, and the two left were "level for the last place" again, with the round
 * held until the play-off was recorded a second time. Who was tied is read less anybody who no longer has a place at all
 * (`placed`: withdrawn, disqualified, no card). A player who still has one, and on another score, has changed the tie. The
 * winner leaving settles nothing: the place is for the others to play off again.
 */
function settlesTie(d: CutTieDecision, tie: CutTie, placed: ReadonlySet<string>): boolean {
  return (
    sameSet(d.tied.filter((id) => placed.has(id)), tie.playerIds) &&
    new Set(d.through).size === tie.places &&
    d.through.every((id) => tie.playerIds.includes(id))
  );
}

/**
 * WHO GOES THROUGH A CUT LINE — THE ONE ANSWER (2026-10-23; every kind of line
 * since J31, 2026-11-06).
 *
 * Every reader asks this: `applyStrokeCut` making the cut, `strokeCutJudged`
 * refusing it while a tie is unsettled, the dashboard's preview, and the board
 * lighting who is through (`advancingIds`, which the player app, the tee sheet
 * and the export read) — and a round robin's cut through `roundRobinCutOutcome`.
 * The tie rule and the decisions are REQUIRED, so a new reader cannot quietly
 * take "top N" and pick somebody out of a tie.
 *
 * `rankedInOrder` is the field in finishing order (the board's own order), as
 * for `survivors`. Only ranked rows (rank > 0) can go through. A per-flight
 * cut applies all of this inside each flight.
 *
 * THE SIZE IS TAKEN OF EVERY ROW, THE PLACES ARE FILLED FROM THE RANKED ONES
 * (FV5, 8 Dec 2026): the rows are everybody who started (`cutLineRows`), so a
 * percentage is of the starters — in a per-flight cut, the flight's starters —
 * and the places are capped at the ranked cards (`cutPlaces`).
 *
 * NOTHING HERE IS ABOUT STROKES. A row is a place, a score and a flight
 * (`CutLineRow`), so a stroke board (`cutLineRows`) and a round robin's table
 * (`tableCutLineRows`) are asked the same question; a knockout's qualifying
 * line (J30, ruled for after launch) is meant to be asked it too — its draw is
 * of a FIXED size (Committee Procedures 5G(1), "The Draw"), so a tie for the
 * last place is decided as the Terms say (Committee Procedures 5A(6) and 5G(1):
 * a play-off or a countback) — never "and ties".
 */
export function cutLineOutcome(
  rankedInOrder: readonly CutLineRow[],
  rule: CutRule,
  tieRule: CutTieRule,
  decisions: readonly CutTieDecision[],
): CutOutcome {
  const out: CutOutcome = { through: new Set(), undecided: [], decided: [] };
  const withAPlace = new Set(rankedInOrder.filter((p) => p.rank > 0).map((p) => p.id));
  const take = (list: readonly CutLineRow[], groupId: string | null) => {
    const placed = list.filter((p) => p.rank > 0);
    if (placed.length === 0) return;
    // Sized on the players who STARTED (every row), filled from the ranked.
    const n = cutPlaces(rule, new Set(list.map((p) => p.id)).size, placed.length);
    const last = placed[n - 1];
    // Level with the last place: on the score for "ties" and a play-off (a
    // play-off is for players level on the score), on the board's place for a
    // countback — which is the score with the countback already applied.
    const level =
      tieRule === "countback" ? (p: CutLineRow) => p.rank === last.rank : (p: CutLineRow) => p.score === last.score;
    if (tieRule === "ties") {
      placed.forEach((p, i) => {
        if (i < n || level(p)) out.through.add(p.id);
      });
      return;
    }
    // The line falls in a gap — the common case — and nobody is owed anything.
    const firstOut = placed[n];
    if (!firstOut || !level(firstOut)) {
      for (const p of placed.slice(0, n)) out.through.add(p.id);
      return;
    }
    const group = placed.filter(level);
    const certain = placed.slice(0, n).filter((p) => !level(p));
    for (const p of certain) out.through.add(p.id);
    const tie: CutTie = {
      groupId,
      playerIds: group.map((p) => p.id),
      places: n - certain.length,
      by: tieRule === "playoff" ? "playoff" : "draw",
    };
    const decision = decisions.find((d) => settlesTie(d, tie, withAPlace));
    if (decision) {
      for (const id of decision.through) out.through.add(id);
      out.decided.push({ ...tie, through: [...decision.through] });
    } else {
      out.undecided.push(tie);
    }
  };
  if (rule.scope === "overall") {
    take(rankedInOrder, null);
    return out;
  }
  const byFlight = new Map<string, CutLineRow[]>();
  for (const p of rankedInOrder) {
    const key = p.groupId ?? "";
    const list = byFlight.get(key);
    if (list) list.push(p);
    else byFlight.set(key, [p]);
  }
  for (const [key, list] of byFlight) take(list, key || null);
  return out;
}

/**
 * The stroke cut's name for `cutLineOutcome` — the SAME function, not a second
 * rule, kept so the stroke cut's readers did not all move in J31.
 */
export const strokeCutOutcome = cutLineOutcome;

/**
 * Would enabling this cut change who plays the next round?
 *
 * A cut set to pass at least as many players as the field it filters is a
 * no-op: "top 16" of a 16-player flight advances all 16, and the round after
 * it plays with exactly the field that would have played anyway. The default
 * cut count is a fixed 16, so turning a cut *on* for a 16-player event quietly
 * advances everyone — the organizer configures a cut line, reads "16 of 16
 * advance", and nothing is actually cut. That is worth a warning wherever the
 * cut is set or its result shown, because the screen otherwise looks like a
 * working cut.
 *
 * Scope decides what "the field" is. An overall cut filters the whole entry,
 * so the relevant size is the field. A per-flight cut filters each flight
 * independently, so the relevant size is the largest flight — clear everyone
 * in the biggest flight and every smaller flight is cleared too. The absolute
 * number is deliberately left alone; this only reports whether it bites.
 */
export function cutAdvancesEveryone(
  rule: CutRule,
  fieldSize: number,
  /** Sizes of the individual flights; only consulted for a per-flight cut. */
  flightSizes?: number[],
): boolean {
  const relevant =
    rule.scope === "perFlight" && flightSizes && flightSizes.length
      ? Math.max(...flightSizes)
      : fieldSize;
  if (relevant <= 0) return false;
  return survivorCount(rule, relevant) >= relevant;
}

/** A round's own cut fields, as stored on the Stage it feeds. */
export interface RoundCutFields {
  cutEnabled: boolean;
  /** "count" | "percent". */
  cutMode: string;
  cutCount: number;
  cutPercent: number;
  /** "overall" | "perFlight". */
  cutScope: string;
}

/**
 * HOW MANY PLAYERS ARE ENTITLED TO PLAY THIS ROUND, after every cut before it.
 *
 * A cut is stored on the round it FEEDS — `rounds[n].cutEnabled` means the
 * field entering round n is the top of round n-1's standings — so the field
 * shrinks as the tournament goes on and the event's entry list stops being the
 * right denominator the moment a club takes one.
 *
 * Read off the seeded club's Club Championship on 2026-09-20, a COMPLETED
 * 36-hole championship cut to 16: twenty-eight entered, sixteen played the
 * second round, sixteen returned a card, and the dashboard said
 *
 *     CARDS IN  16/28  ·  57% submitted
 *
 * over a tournament where every player still in it had handed their card in.
 * Twelve cards were not missing; those twelve had been cut the day before.
 * The same shape as counting a team round's sides in players.
 *
 * FLIGHTS ARE TRACKED WHERE THEY CAN BE, because "top 2 per flight" is a
 * different number from "top 2" and the difference compounds over two cuts.
 * After an OVERALL cut the flight split is no longer derivable FROM SIZES —
 * the survivors can come from anywhere — so a later per-flight cut is sized
 * against the whole remaining field instead.
 *
 * WHICH WAY THAT ERRS IS THE PART TO KNOW: too BIG. A club would see "16 of 24
 * · 67% submitted" over a round where all sixteen are in — cards reading as
 * outstanding that do not exist, which is a smaller instance of the very
 * defect this function was written for. It takes two cuts of different scopes
 * in one tournament to appear at all, and it is still far closer than the
 * entry list, so it is named here rather than hidden.
 *
 * The exact answer is available and costs more than a denominator is worth:
 * flight membership travels with the PLAYERS, so chaining `survivors` round by
 * round would keep it — but that needs the field ranked as of each
 * intermediate round, which means every card up to it. Whoever has that in
 * hand should do it properly; this function errs high until they do.
 */
export function fieldEnteringRound(
  rounds: RoundCutFields[],
  index: number,
  field: { total: number; flights?: number[] },
): number {
  let total = Math.max(0, field.total);
  let flights = (field.flights ?? []).filter((n) => n > 0);

  for (let r = 1; r <= index && r < rounds.length; r += 1) {
    const round = rounds[r];
    if (!round?.cutEnabled) continue;
    const rule: CutRule = cutRuleOf(round);
    if (rule.scope === "perFlight" && flights.length > 0) {
      flights = flights.map((n) => survivorCount(rule, n));
      total = flights.reduce((a, b) => a + b, 0);
    } else if (rule.scope === "perFlight") {
      // A per-flight cut whose flight split an earlier overall cut already
      // erased. Its true size is count × (surviving flights), and neither is
      // known here. `survivorCount(rule, total)` — min(count, total) for a count
      // rule — collapses "top N per flight" to "top N of the field", which errs
      // LOW: two flights of top-2 read as 2, not 4, and the progress bar then
      // shows over 100%. Leaving `total` as the whole remaining field errs HIGH
      // instead — the documented, safe direction (a denominator too big, never
      // too small). flights stays [] — still not derivable.
    } else {
      total = survivorCount(rule, total);
      // An overall cut takes whoever is at the top, so the flight split it
      // leaves behind is not derivable from the sizes.
      flights = [];
    }
  }
  return total;
}

export interface RoundCutLine {
  /** 1-based number of the round whose field is being cut down. */
  fromRound: number;
  /** 1-based number of the round the survivors advance into. */
  toRound: number;
  /** The advance clause alone, e.g. "top 8 advance" or "top 25% per flight advance". */
  advance: string;
  /** The whole line, e.g. "Round 1 → Round 2 · top 8 advance". */
  label: string;
  /**
   * The sentence under it, TENSED against how far the field has actually got.
   *
   * It read "Survivors of Round 1 play Round 2." in every state, which is true
   * and unreadable next to a board showing Round 3: two true sentences on one
   * screen with nothing saying they answer different questions. The cut card
   * describes the CHAIN — which round feeds which — and the board describes
   * what has been RETURNED, and on a league where the field has gone past the
   * chain those are different rounds.
   *
   * Nothing underneath was wrong. `currentRoundCut` and the engine that
   * actually moves people index off the same round deliberately, so changing
   * which round this describes would make the label name a cut nobody is
   * applying. The fix is the sentence.
   */
  note: string;
}

/**
 * The cut rule that decides who advances OUT of the active round, or null.
 *
 * The cut is a property of the round it feeds: Stage N's cutEnabled means the
 * field entering N is the top of N-1's standings (the schema and CutControl
 * both read the *receiving* round's fields). So the cut that thins the active
 * round's field is the next round's, and it exists only when there is a next
 * round and its cut is on.
 *
 * This is the single source of truth for a round-to-round cut: the standings
 * highlight resolves who survives with it (via `survivors`), and the dashboard
 * card labels it (via `currentRoundCut`). A knockout uses event-level
 * qualification instead, which is why the caller only asks here when there is
 * no bracket/qualification stage to advance into.
 *
 * AND IT IS THE CUT THE ACTIVE ROUND DECIDES (2026-11-07, ruled on the J31
 * review): `cutDecidedBy`, the function the rules sheet prints from — not
 * simply the round beside it. For round robin → medal → cut round, while
 * Round 1 is played its table decides the cut into Round 3, and the board and
 * the dashboard say so, as Round 1's sheet does; the medal's scores decide
 * nothing of it. A cut no engine makes (no table, no card before it) is no
 * cut here either.
 */
export function currentRoundCutOf<R extends RoundCutFields & { id: string; type: string; format: string }>(
  rounds: readonly R[],
  activeIndex: number,
): { rule: CutRule; next: R; nextIndex: number; kind: CutLineKind } | null {
  const active = activeIndex >= 0 ? rounds[activeIndex] : undefined;
  if (!active) return null;
  const decided = cutDecidedBy(rounds, active.id);
  if (!decided) return null;
  return { rule: cutRuleOf(decided.next), next: decided.next, nextIndex: rounds.indexOf(decided.next), kind: decided.kind };
}

/** Only the rule of `currentRoundCutOf`. */
export function currentRoundCutRule<R extends RoundCutFields & { id: string; type: string; format: string }>(
  rounds: readonly R[],
  activeIndex: number,
): CutRule | null {
  return currentRoundCutOf(rounds, activeIndex)?.rule ?? null;
}

/** The current round's cut as a one-line dashboard label, or null. */
export function currentRoundCut<R extends RoundCutFields & { id: string; type: string; format: string }>(
  rounds: readonly R[],
  activeIndex: number,
  /**
   * The round the BOARD is showing, 1-based, or 0 when nothing has been
   * returned yet. Optional so a caller that does not know stays correct: it
   * gets the neutral wording rather than a guessed tense.
   */
  playedThrough = 0,
): RoundCutLine | null {
  const cut = currentRoundCutOf(rounds, activeIndex);
  if (!cut) return null;
  const { rule } = cut;

  const perFlight = rule.scope === "perFlight";
  const amount = rule.mode === "percent" ? `${rule.percent}%` : `${rule.count}`;
  const advance = `top ${amount}${perFlight ? " per flight" : ""} advance`;
  const fromRound = activeIndex + 1;
  // The round the cut FEEDS, which past a medal is not the next one.
  const toRound = cut.nextIndex + 1;

  /**
   * THREE STATES, AND THE CARD SHOULD READ DIFFERENTLY IN EACH.
   *
   * Written as the club would say it out loud, and always naming BOTH rounds,
   * because the number beside it is the whole reason somebody looked.
   *
   *   nothing returned yet   the cut is a plan
   *   the cut round is live  it is happening now
   *   the field is past it   it has happened, and the board is elsewhere
   *
   * The last is the case this exists for: on a league standing at Round 3, a
   * card reading "Survivors of Round 1 play Round 2" is a true sentence that
   * reads like a live instruction.
   */
  const note =
    playedThrough > fromRound
      ? `Round ${fromRound} is complete — the ${advance.replace(/ advance$/, "")} went through to Round ${toRound}.`
      : playedThrough === fromRound
        ? `Round ${fromRound} is being played — the ${advance.replace(/ advance$/, "")} go through to Round ${toRound}.`
        : `After Round ${fromRound}, the ${advance.replace(/ advance$/, "")} go through to Round ${toRound}.`;

  return {
    fromRound,
    toRound,
    advance,
    label: `Round ${fromRound} → Round ${toRound} · ${advance}`,
    note,
  };
}

/**
 * One line describing what the rule will do, for the setup screen — before
 * play, so `fieldSize` is the entry. A percentage is of the players who START
 * (FV5), so its number is said as "if all … start", never as a promise.
 */
export function describeCut(rule: CutRule, fieldSize: number, flightCount: number): string {
  const perFlight = rule.scope === "perFlight" && flightCount > 0;

  if (rule.mode === "percent") {
    return perFlight
      ? `Top ${rule.percent}% of each flight advances.`
      : `Top ${rule.percent}% of the players who start advance — ${survivorCount(rule, fieldSize)} if all ${fieldSize} start.`;
  }

  if (perFlight) {
    // Clamped to the field: "top 16 from each of 2 flights" over a 16-player
    // field cannot advance 32. Individual flight sizes are not passed here, so
    // this bounds the total by what exists rather than sizing each flight.
    const total = Math.min(rule.count * flightCount, fieldSize);
    return `Top ${rule.count} from each of the ${flightCount} flights advances — ${total} in total.`;
  }
  return `Top ${survivorCount(rule, fieldSize)} of ${fieldSize} advances.`;
}

/**
 * Reform a cut-down field into fresh, balanced flights.
 *
 * An overall cut takes the best players across every flight, so survivors land
 * unevenly — four out of one flight, one out of the next. Left in their old
 * flights, that lone survivor plays a round robin of one: the scheduler draws
 * no matches for a flight of one, so the player is in the round with nothing to
 * play, and nothing says so. If the cut ignored the flight walls, the next
 * round has to as well.
 *
 * So the surviving field is pooled and reformed from scratch, balanced the same
 * way the tournament was drawn initially, into flights of roughly the original
 * size. The flight count is capped at ⌊n/2⌋ so no flight can come out with a
 * single player — better a slightly larger flight than one nobody can play in.
 * Too few survivors to fill even one pairing yields no flights at all, which
 * the caller reads as "nothing to schedule" rather than emitting an empty one.
 */
export function reflightSurvivors(
  survivors: Player[],
  targetPerFlight: number,
): Array<{ name: string; playerIds: string[] }> {
  const n = survivors.length;
  if (n < 2) return [];
  const per = Math.max(2, Math.round(targetPerFlight) || 2);
  const desired = Math.max(1, Math.round(n / per));
  /**
   * Never more flights than can hold two apiece — the whole point is to stop a
   * flight of one, which is exactly what an over-eager split reintroduces.
   *
   * BELT AND BRACES, and worth saying so. `formGroups` already caps the count
   * itself: asked for five flights out of five players it returns [3, 2], not
   * five singles. Mutation testing confirms it — removing this clamp changes no
   * outcome the sweep can find. It stays because it states the intent HERE,
   * where the reason lives, rather than depending on a guarantee two modules
   * away that nothing obliges `formGroups` to keep.
   */
  const count = Math.min(desired, Math.floor(n / 2));
  return formGroups(survivors, "balanced", { mode: "count", value: count }).map((g) => ({
    name: g.name,
    playerIds: g.playerIds,
  }));
}

export interface NextRoundFlight {
  /** The existing flight these players stay in, or null when the field was
   *  pooled and reformed (an overall cut). */
  keepGroupId: string | null;
  /** Name for a freshly formed flight; empty when an existing flight is kept. */
  name: string;
  playerIds: string[];
}

/**
 * How the survivors of a round are arranged into flights for the next one.
 *
 * A per-flight cut is a separate race inside each flight, so its survivors stay
 * exactly where they were — the flights are untouched. An overall cut ranked
 * everyone against everyone, so it reforms the field (see reflightSurvivors).
 * The caller keeps the existing flight rows for the first case and reassigns
 * players for the second; either way it draws a round robin per returned flight
 * and skips any left with fewer than two players.
 */
export function nextRoundFlights(
  survivors: Player[],
  scope: CutScope,
  targetPerFlight: number,
): NextRoundFlight[] {
  if (scope === "overall") {
    return reflightSurvivors(survivors, targetPerFlight).map((f) => ({
      keepGroupId: null,
      name: f.name,
      playerIds: f.playerIds,
    }));
  }
  // Per flight (and a plain regen with no cut): flights are unchanged. Group by
  // the flight each player already belongs to, preserving the ranking order the
  // survivors arrived in. A player with no flight was never scheduled, and is
  // not scheduled now.
  const byFlight = new Map<string, string[]>();
  for (const p of survivors) {
    if (!p.groupId) continue;
    const list = byFlight.get(p.groupId);
    if (list) list.push(p.id);
    else byFlight.set(p.groupId, [p.id]);
  }

  /**
   * A FLIGHT OF ONE IS NOT A FLIGHT, and keeping it is how a round comes back
   * empty.
   *
   * "1 from each of 3 flights" is a perfectly ordinary cut, and it left three
   * flights holding one player each. A round robin of one draws no pairings,
   * the caller drops any flight under two, and the round it had just wiped was
   * rebuilt with nothing in it — under a screen still saying "3 of 12 advance"
   * and a tag reading "not generated yet", which was there before the click.
   * The partial version was quieter still: one flight reduced to a single
   * survivor while the others drew normally, so that player sat in a round with
   * no opponent and nothing anywhere said so.
   *
   * When it happens, the survivors are pooled and re-flighted together. That is
   * what the cut meant: a per-flight cut down to one is "the flight winners go
   * through", and flight winners play each other. Flights are only preserved
   * while they are still flights — which is every ordinary case, and every case
   * the caller had before this.
   */
  const kept = [...byFlight.entries()].map(([groupId, playerIds]) => ({
    keepGroupId: groupId,
    name: "",
    playerIds,
  }));
  if (kept.some((f) => f.playerIds.length < 2)) {
    return reflightSurvivors(survivors, targetPerFlight).map((f) => ({
      keepGroupId: null,
      name: f.name,
      playerIds: f.playerIds,
    }));
  }
  return kept;
}

/**
 * WHETHER THE QUALIFYING LINE WAS SETTLED ON POINTS OR ON COUNTBACK.
 *
 * The qualification panel prints "Cutoff pts" — the lowest total that got
 * through — and says of the table under it: "Every player is shown, so you
 * can see exactly who missed out and by how much."
 *
 * On Demo Cup, read on 2026-09-11, it printed 10.5. Four players were on
 * exactly 10.5: two advanced and two did not. So the honest answer to "by how
 * much" was "by nothing", and the screen had no way to say it — a member on
 * 10.5 reads a cutoff of 10.5 and concludes they qualified.
 *
 * The app was not WRONG about who goes through. `rankPlayers` separated them
 * on the club's own tiebreak chain — head-to-head, holes-won ratio, fewest
 * holes lost, lower handicap — which is a published countback and a perfectly
 * proper way to decide a cut. What was missing is that it happened at all,
 * on the screen an organizer has to explain the cut from.
 *
 * Deliberately NOT the same thing as `tiedAtCut`. That fires when the chain
 * cannot separate two players at the line and a play-off is owed. This fires
 * when it CAN and did: nobody is owed anything, and the organizer still needs
 * to be able to answer "I had the cutoff score, why am I out?".
 *
 * Points only, and that is the whole of its claim. It says the line did not
 * fall between two different totals; it does not say which tiebreaker settled
 * it, because that is the chain's business and differs per club.
 */
export function cutSettledOnCountback(
  rows: ReadonlyArray<{ points: number; advancing: boolean }>,
): boolean {
  const through = rows.filter((r) => r.advancing);
  const out = rows.filter((r) => !r.advancing);
  // Nobody on one side of the line means there is no line to describe.
  if (through.length === 0 || out.length === 0) return false;

  const lowestThrough = Math.min(...through.map((r) => r.points));
  const highestOut = Math.max(...out.map((r) => r.points));
  return lowestThrough === highestOut;
}

/**
 * WHERE A SINGLE CUT LINE MAY BE DRAWN — AND WHEN IT MAY NOT BE DRAWN AT ALL.
 *
 * One horizontal rule across a board makes a claim about every row at once:
 * everything above it is through, everything below it is out. That claim is
 * only available when the advancing set is a contiguous PREFIX of the rows in
 * the order they are displayed in.
 *
 * It is not always. A bracket takes its field from the ranking that qualified
 * it — the match-points chain of an earlier round — while the board beside it
 * ranks whatever round the field is playing NOW. The two orders have no
 * relation, so the qualifiers land scattered through the list.
 *
 * MEASURED on the seeded Demo Cup, 2026-09-15, off `/me/board` and therefore
 * off the public share link too. Thirty-three rows, ranked on the medal round
 * in progress; FOUR players advancing, at positions 2, 7, 8 and 17. The reader
 * took the LAST of those and drew its line under row 17, so:
 *
 *   - thirteen players were shown above the line who are not through, and
 *   - the leader of the round — top of the board, four shots clear — sat
 *     above the line without being one of the four.
 *
 * Nothing distinguished them, because the line was the only thing on that
 * screen saying anything about qualification at all.
 *
 * This is the same disease `qualificationBubble` already refuses to print a
 * sentence about ("Walkthrough Player is -12 shots outside qualification"), and
 * the cure is the same: say nothing positional when the positions do not carry
 * the meaning. Which round should seed a bracket is a product question and sits
 * in `docs/deferred-register.md`; whether to draw this line is not.
 *
 * Returns the index of the last advancing row when the line is honest, and
 * `null` when it is not — including when everybody advances, where there is no
 * line to draw. A caller with `null` should mark the advancing rows one at a
 * time, as the console's table, the qualification panel and Reports all do.
 */
export function cutLineIndex(rows: ReadonlyArray<{ advancing: boolean }>): number | null {
  let last = -1;
  for (let i = 0; i < rows.length; i += 1) if (rows[i].advancing) last = i;
  // Nobody through, or everybody through: no line separates anything.
  if (last < 0 || last >= rows.length - 1) return null;
  // Every row above it must be through, or the line speaks for rows it cannot
  // speak for. `last` is the final advancing row by construction, so checking
  // the prefix is the whole test.
  for (let i = 0; i < last; i += 1) if (!rows[i].advancing) return null;
  return last;
}

/**
 * THE QUALIFYING LINE AS A PERSON READS IT (2026-10-10) — "+16" off a medal,
 * "31 pts" off a Stableford, "10.5 pts" off match points. One writer for the
 * dashboard note and the bracket's qualification panel, so the two cannot
 * print the same line in different units.
 */
export function qualifyingCutoffText(
  cutoff: { kind: "pts" | "stableford" | "toPar"; value: number } | null,
  formatPts: (n: number) => string,
): string {
  if (!cutoff) return "—";
  if (cutoff.kind === "toPar") return cutoff.value === 0 ? "E" : cutoff.value > 0 ? `+${cutoff.value}` : `${cutoff.value}`;
  return `${formatPts(cutoff.value)} pts`;
}
