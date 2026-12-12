/**
 * The Single Match Stage — one match, paired by a rule rather than by hand.
 *
 * The stage type has been in the picker since the beginning and has never
 * done anything: `generatesPairings: false`, and no code path creates its
 * match. An organizer could add it, save it, and find an empty round.
 *
 * It needs no new scoring engine. A single match IS a round robin of one —
 * the entry modes, the approval flow, forfeits, the Nassau and the standings
 * all work on a `Match` row and do not care how the pairing was arrived at.
 * What was missing is the pairing.
 *
 * So the stage stores HOW to pick the two players, not WHICH two:
 *
 *   - `seeds` — the 1st and 2nd of the standings so far. A play-off for the
 *     title, or a play-in for the last bracket place.
 *   - `stage-winners` — the winner of round X against the winner of round Y.
 *     A cross-flight final, which is the shape a club actually runs.
 *   - `named` — two players an organizer picked. An exhibition, or a decider
 *     between two people the standings cannot separate.
 *
 * **Resolved late, never stored early.** The pairing is worked out when the
 * round is opened, from the standings as they are then. A pair written down
 * when the stage was created goes stale the moment a score upstream is
 * corrected — which is exactly the published-tee-sheet drift of D12 wearing a
 * different hat, and would put two players in a final that the results no
 * longer support.
 */

import { ordinal } from "./figure-working";
import { cutBlockers, hasAnyStroke, playersWithNoCard } from "./cut-ready";
import { storedMatchIsOver } from "./match";
import { heldFromBoard, onBoard } from "./board-hold";
import { matchStrokeCards, withoutSupersededStrokeCards, type MatchCardRow, type MatchForCards } from "./match-cards";

export type SingleMatchRule =
  | { kind: "seeds"; a: number; b: number }
  | { kind: "stage-winners"; a: string; b: string }
  | { kind: "named"; a: string; b: string };

export const SINGLE_MATCH_KINDS: SingleMatchRule["kind"][] = ["seeds", "stage-winners", "named"];

/** The default a new Single Match Stage gets: first against second. */
export const DEFAULT_SINGLE_MATCH_RULE: SingleMatchRule = { kind: "seeds", a: 1, b: 2 };

/**
 * Read a stored rule.
 *
 * Anything unreadable resolves to null rather than to a default, and the
 * caller reports it. Falling back to "1 v 2" for a rule somebody wrote as
 * "winners of rounds 2 and 3" would quietly run a different match from the
 * one the committee announced.
 */
export function parseSingleMatchRule(json: string): SingleMatchRule | null {
  if (!json?.trim()) return null;
  try {
    const raw = JSON.parse(json) as Partial<SingleMatchRule> & { kind?: string };
    if (raw.kind === "seeds") {
      const a = Number((raw as { a?: unknown }).a);
      const b = Number((raw as { b?: unknown }).b);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1 || a === b) return null;
      return { kind: "seeds", a, b };
    }
    if (raw.kind === "stage-winners" || raw.kind === "named") {
      const a = String((raw as { a?: unknown }).a ?? "").trim();
      const b = String((raw as { b?: unknown }).b ?? "").trim();
      if (!a || !b || a === b) return null;
      return { kind: raw.kind, a, b };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The rule as it should be stored on a COPY of the tournament.
 *
 * Two of the three kinds are made of ids belonging to the tournament they were
 * written in, and `cloneEvent` copied the JSON verbatim — so a club running
 * last year's championship again got a final that pointed into last year's
 * tournament:
 *
 *   - `stage-winners` named two Stage ids that do not exist in the copy, so
 *     `winnerOfStage` returned null for both and the round read "Waiting on the
 *     earlier rounds — one hasn't finished" from the day it was created to the
 *     day of the final. Both of those rounds could be played out and it never
 *     changed, because it was not waiting on them.
 *   - `named` named two Player ids from a field that was not copied — players
 *     never are — so it read "One of the players chosen for this round is no
 *     longer in the field", blaming a withdrawal that never happened and
 *     sending an organizer to look for it.
 *
 * Neither is an error the copy can recover from by itself, and both LOOK like
 * an ordinary not-ready state, which is what made them survive: the message a
 * final shows for most of a tournament is "not ready yet".
 *
 * So: seeds carry (they are positions in a standing, and a copy has standings
 * of its own); stage-winners are REMAPPED onto the copy's own rounds; named is
 * dropped, because there is nothing in the copy to remap a player id to. An
 * empty rule is the honest state and says "This round has no pairing rule set
 * — choose who plays it", which is a sentence an organizer can act on.
 *
 * Never falls back to the default. `parseSingleMatchRule` refuses to do that
 * for a rule it cannot read, on the grounds that quietly running first against
 * second when the committee announced something else is worse than running
 * nothing, and this is the same rule at the same stakes.
 */
export function cloneSingleMatchRule(
  json: string,
  newStageIdOf: (oldStageId: string) => string | null,
): string {
  const rule = parseSingleMatchRule(json);
  if (!rule) return "";
  if (rule.kind === "seeds") return JSON.stringify(rule);
  if (rule.kind === "stage-winners") {
    const a = newStageIdOf(rule.a);
    const b = newStageIdOf(rule.b);
    // A round that was not copied cannot be waited on. Better to have the copy
    // ask than to point it at a round in another tournament.
    if (!a || !b || a === b) return "";
    return JSON.stringify({ kind: "stage-winners", a, b } satisfies SingleMatchRule);
  }
  return "";
}

/** One player in the standings a seed rule reads, with the place the board prints. */
export interface SeededPlayer {
  id: string;
  /** For the sentence that names players level on a place. */
  name: string;
  /**
   * The PLACE the board prints for this player — 1, 2, 2, 4: players nothing
   * separated (the event's tie rule, countback included, could not) share it.
   * Never a list position: see `seatHolders`.
   */
  place: number;
}

export interface SingleMatchContext {
  /**
   * The standings — only players who have actually posted something — each
   * with the place the board prints. A seed rule reads PLACES off this, never
   * the order of the list.
   */
  standing: readonly SeededPlayer[];
  /**
   * Why that standing is NOT FINAL yet, or "" when it is — `standingHeldBy`
   * over the rounds that feed it. Required, so no caller can seed a final off
   * a standing without having asked whether the cards are in.
   */
  standingHeld: string;
  /** The winner of a given stage, or null when it has not produced one. */
  winnerOfStage: (stageId: string) => string | null;
  /** Everyone eligible to be in the match. */
  fieldIds: string[];
}

export interface SingleMatchPairing {
  playerAId: string;
  playerBId: string;
}

export interface SingleMatchResolution {
  pairing: SingleMatchPairing | null;
  /**
   * Why there is no pairing yet, in words an organizer can act on. Empty when
   * there is one.
   *
   * "Not ready" is the ordinary state for most of a tournament — the final
   * cannot know its players until the rounds before it are done — so this is
   * an explanation rather than an error.
   */
  problem: string;
  /**
   * The pairing the standings give AS THEY STAND while the cards feeding them
   * are still out — provisional, never a match. Null otherwise.
   */
  provisional?: SingleMatchPairing | null;
}

/** A round whose result the seeded final's standing reads. */
export type FeedingRound =
  | {
      label: string;
      /** The committee has marked the round finished. */
      closed: boolean;
      kind: "cards";
      /**
       * The round's FIELD: the confirmed field, or those who made the cut into
       * it, less anybody out on the week. Withdrawn and disqualified players
       * are not in it, card or none.
       */
      fieldIds: readonly string[];
      /** The field's cards in it that the standing ranks (`cardRoundFeeding`). */
      cards: ReadonlyArray<{ playerId: string; status: string; strokes: string }>;
      /**
       * The players whose card for this round is kept on their MATCH, and every match of theirs in it. The standing
       * ranks those cards and not the ones typed beside them, so they are what it waits on. Empty for an ordinary medal.
       */
      onMatches: { playerIds: readonly string[]; matches: ReadonlyArray<StoredResult> };
    }
  | {
      label: string;
      closed: boolean;
      kind: "matches";
      /** Its matches as stored; a result in dispute already held off (`onBoard`). */
      matches: ReadonlyArray<StoredResult>;
    };

/** A match as the standing may read it: one in dispute has no result yet (`onBoard`). */
export interface StoredResult {
  holes: string;
  forfeitedBy?: string | null;
  /** The hole it is read from (`MatchStart.startHole`); the 1st when absent. */
  startHole?: number;
  disputed: boolean;
}

/** A match row as `FeedingRound` takes it. */
export function storedResult(m: { holes: string; forfeitedBy?: string; scoreStatus: string; startHole?: number }): StoredResult {
  const { holes, forfeitedBy } = onBoard(m);
  return { holes, forfeitedBy, startHole: m.startHole, disputed: heldFromBoard(m.scoreStatus) };
}

/**
 * A CARD ROUND AS THE STANDING READS IT: the same cards, joined by the same two functions.
 *
 * A round of matches can keep each player's strokes on the match (`MatchScorecard`), and where a player has one of
 * those the standing ranks it and drops the card typed at Score entry (`withoutSupersededStrokeCards`). The hold
 * looked at the typed cards alone: four of them approved let a final go while the standing behind it still ranked two
 * players on matches nine holes old, and it seated the wrong one (N-SEEDREL). So what the standing ranks is what it
 * waits for: a player kept on a match is final when every match of theirs in the round is over, whatever has been
 * typed beside it. Every match, not every match with a card: a round robin owes each player all of them.
 */
export function cardRoundFeeding(round: {
  stageId: string;
  label: string;
  closed: boolean;
  fieldIds: readonly string[];
  /** The confirmed field: a withdrawn player's card is on the record and nobody's result. */
  field: ReadonlySet<string>;
  cards: ReadonlyArray<{ stageId: string; playerId: string; status: string; strokes: string }>;
  matchCards: MatchCardRow[];
  matches: ReadonlyArray<MatchForCards & { forfeitedBy?: string; scoreStatus: string; startHole?: number }>;
}): FeedingRound {
  const drawn = round.matches.filter((m) => m.stageId === round.stageId);
  const onMatch = matchStrokeCards(round.matchCards, drawn).filter((c) => round.field.has(c.playerId));
  const typed = round.cards.filter((c) => c.stageId === round.stageId && round.field.has(c.playerId));
  const kept = new Set(onMatch.map((c) => c.playerId));
  return {
    label: round.label,
    closed: round.closed,
    kind: "cards",
    fieldIds: round.fieldIds,
    cards: withoutSupersededStrokeCards(typed, onMatch),
    onMatches: {
      playerIds: [...kept],
      // A bye is nobody's match to finish.
      matches: drawn.filter((m) => m.playerAId && m.playerBId && (kept.has(m.playerAId) || kept.has(m.playerBId))).map(storedResult),
    },
  };
}

/**
 * WHY A STANDING IS NOT YET ONE A FINAL MAY BE DRAWN FROM — or "" when it is.
 *
 * Golf Pro ruling 1 (8 Dec 2026): a score does not exist for the competition
 * until the card is returned (Rule 3.3b), and once the final's first hole is
 * played the qualifying is closed (Rule 20.2e(2)) — so a final drawn off a
 * player "thru 3" is the one mistake the committee cannot take back. The
 * standing is final when, in every round that feeds it, the committee has
 * closed the round, or:
 *
 *   - a CARD round has no card that is not yet a result. That is the cut's
 *     question, asked through the cut's own answer (`cutBlockers`), never a
 *     second copy: a card with holes on it waits on approval, a signature or
 *     a ruling.
 *   - and nobody in its field is UNACCOUNTED FOR (`playersWithNoCard`, the
 *     cut prompt's `noCard`): at 8 a.m. "no card" means "not out yet", and
 *     only the committee closing the round turns it into "did not start"
 *     (Golf Pro follow-up "no card row", 8 Dec 2026, amending case 5). Read
 *     BESIDE `cutBlockers`, never inside it: a no-show never refuses the cut.
 *   - a MATCH round has every match over (`storedMatchIsOver`), a result in
 *     dispute holding it open. So has a card round, for the players whose card
 *     is kept on their match (`cardRoundFeeding`).
 *
 * And a round with no result in it at all is not finished either: count what
 * there should be, not the rows that exist.
 */
export function standingHeldBy(rounds: readonly FeedingRound[], staffApproves: boolean): string {
  for (const round of rounds) {
    if (round.closed) continue;
    const matches = round.kind === "cards" ? round.onMatches.matches : round.matches;
    const open = matches.filter((m) => !storedMatchIsOver(m, m.startHole));
    const every = round.kind === "matches" ? "match" : matches.length > 0 ? "card and match" : "card";
    const finish = `The final is drawn from the standings once every ${every} in ${round.label} is final, or ${round.label} is marked finished.`;
    const disputed = open.filter((m) => m.disputed).length;
    const notOver = `${open.length} ${open.length === 1 ? "match isn't" : "matches aren't"} over yet in ${round.label}${disputed ? ` (${disputed} ${disputed === 1 ? "is" : "are"} disputed)` : ""}.`;
    if (round.kind === "cards") {
      const out = cutBlockers(round.cards, staffApproves);
      // A player kept on a match is accounted for by it: their match is asked, not their card.
      const onMatch = new Set(round.onMatches.playerIds);
      const missing = playersWithNoCard(round.fieldIds, round.cards).filter((id) => !onMatch.has(id)).length;
      if (out.total === 0 && missing === 0 && open.length === 0) {
        if (matches.length > 0 || round.cards.some((c) => hasAnyStroke(c.strokes))) continue;
        return `No cards are in yet for ${round.label}. ${finish}`;
      }
      // Cards still out first, then who has no card: the order the ruling sets.
      const said: string[] = [];
      if (out.total > 0) {
        const why = [
          out.awaitingApproval ? `${out.awaitingApproval} ${out.awaitingApproval === 1 ? "needs" : "need"} your approval` : "",
          out.notReturned ? `${out.notReturned} ${out.notReturned === 1 ? "hasn't" : "haven't"} been signed by the player` : "",
          out.disputed ? `${out.disputed} ${out.disputed === 1 ? "is" : "are"} disputed` : "",
        ].filter(Boolean);
        said.push(`${out.total} ${out.total === 1 ? "card is" : "cards are"} still out in ${round.label} (${why.join(", ")}).`);
      }
      if (open.length > 0) said.push(notOver);
      if (missing > 0) {
        said.push(`${missing} ${missing === 1 ? "player has" : "players have"} no card yet in ${round.label}.`);
        said.push(`Mark ${round.label} finished when everyone is in.`);
      } else {
        said.push(finish);
      }
      return said.join(" ");
    }
    if (round.matches.length === 0) return `No matches are drawn yet in ${round.label}. ${finish}`;
    if (open.length === 0) continue;
    return `${notOver} ${finish}`;
  }
  return "";
}

/**
 * Work out who plays, from the rule and the tournament as it stands.
 *
 * Never guesses. A rule that cannot be satisfied yet produces no pairing and
 * says why, because a match invented from an incomplete standing is worse
 * than an empty round: the empty round is obviously not ready, and the
 * invented one looks finished.
 */
export function resolveSingleMatch(
  rule: SingleMatchRule | null,
  ctx: SingleMatchContext,
): SingleMatchResolution {
  const none = (problem: string): SingleMatchResolution => ({ pairing: null, problem });
  if (!rule) return none("This round has no pairing rule set — choose who plays it.");

  const inField = new Set(ctx.fieldIds);

  if (rule.kind === "seeds") {
    const asItStands = fromTheStandings(rule, ctx.standing);
    if (!ctx.standingHeld) return asItStands;
    /**
     * CARDS STILL OUT: NO MATCH (Golf Pro ruling 1, 8 Dec 2026). The pairing
     * the standings give now is shown, as provisional, so the secretary sees
     * the app working — and the cards-out reason comes FIRST, before any tie
     * at the line, because the last cards in may dissolve the tie.
     */
    const names = new Map(ctx.standing.map((s) => [s.id, s.name]));
    const pair = asItStands.pairing;
    const meanwhile = pair
      ? ` As it stands, provisionally: ${names.get(pair.playerAId) ?? ""} v ${names.get(pair.playerBId) ?? ""}.`
      : asItStands.problem
        ? ` As it stands: ${asItStands.problem}`
        : "";
    return { pairing: null, problem: `${ctx.standingHeld}${meanwhile}`, provisional: pair };
  }

  if (rule.kind === "stage-winners") {
    const a = ctx.winnerOfStage(rule.a);
    const b = ctx.winnerOfStage(rule.b);
    if (!a || !b) {
      return none("Waiting on the earlier rounds — this round is played by their winners, and one hasn't finished.");
    }
    if (a === b) {
      // The same player won both. Real, and not something to paper over.
      return none("The same player won both of those rounds, so there is nobody for them to play.");
    }
    return { pairing: { playerAId: a, playerBId: b }, problem: "" };
  }

  // named
  if (!inField.has(rule.a) || !inField.has(rule.b)) {
    return none("One of the players chosen for this round is no longer in the field.");
  }
  return { pairing: { playerAId: rule.a, playerBId: rule.b }, problem: "" };
}

/** Who a seed rule gives off the standing as it is — final or not; the caller asks which. */
function fromTheStandings(
  rule: { kind: "seeds"; a: number; b: number },
  standing: readonly SeededPlayer[],
): SingleMatchResolution {
  const none = (problem: string): SingleMatchResolution => ({ pairing: null, problem });
  const needed = Math.max(rule.a, rule.b);
  const placed = standing.filter((s) => Number.isInteger(s.place) && s.place >= 1);
  if (placed.length < needed) {
    return none(
      `Waiting on the standings — this round is ${rule.a === 1 && rule.b === 2 ? "first against second" : `seed ${rule.a} against seed ${rule.b}`}, and only ${placed.length} ${placed.length === 1 ? "player has" : "players have"} a score so far.`,
    );
  }
  const seats = [rule.a, rule.b];
  const holdersA = seatHolders(placed, rule.a);
  const holdersB = seatHolders(placed, rule.b);
  // Nobody on a seat, or places that are not the board's 1, 2, 2, 4 (two
  // places claiming one seat): not a standing a final can be drawn from.
  const onePlace = (group: readonly SeededPlayer[]) => group.length > 0 && group.every((s) => s.place === group[0].place);
  if (!onePlace(holdersA) || !onePlace(holdersB)) return none("The standings can't fill both places yet.");

  /**
   * A TIE AT THE LINE IS THE COMMITTEE'S, NEVER THE LIST'S.
   *
   * This read `standingIds[rule.a - 1]` — a list POSITION. With Bea and Cat
   * level on 2nd and nothing separating them, whichever the list happened to
   * hold second (entry order, a handicap, a name) played the final, and the
   * round looked properly drawn. A shared place is settled by the
   * Committee's published tie rule — which is already in the place the board
   * prints, so a countback that split them gives 2 and 3 here — or by a
   * play-off, or by the committee naming the two (Committee Procedures 5A).
   *
   * A seat is filled only when everyone sharing its place sits inside the
   * two seats. That is either one player alone on the place, or two players
   * sharing a place that spans exactly the two seats (1st shared by two,
   * first against second): who is A and who is B changes nothing.
   */
  const insideTheSeats = (group: readonly SeededPlayer[]) =>
    seatsOf(placed, group[0].place).every((k) => seats.includes(k));
  const undecided = [holdersA, holdersB].filter((group) => !insideTheSeats(group));
  if (undecided.length > 0) {
    // One sentence per shared place; both seats inside one shared place is one place.
    const places = undecided.filter((g, i) => i === 0 || g[0].place !== undecided[0][0].place);
    return none(tieAtTheLine(places));
  }
  // Every holder is alone on a place, or the two share the one place both seats are.
  const [a, b] = holdersA.length === 2 ? [holdersA[0].id, holdersA[1].id] : [holdersA[0].id, holdersB[0].id];
  if (!a || !b || a === b) return none("The standings can't fill both places yet.");
  return { pairing: { playerAId: a, playerBId: b }, problem: "" };
}

/**
 * The seats a place covers: a place shared by three from 2nd covers seats 2, 3
 * and 4, because the next player is 5th. Counted from the places, so the order
 * the list holds level players in decides nothing.
 */
function seatsOf(standing: readonly SeededPlayer[], place: number): number[] {
  const sharing = standing.filter((s) => s.place === place).length;
  return Array.from({ length: sharing }, (_, i) => place + i);
}

/** Everyone whose place covers seat `seat` — one player, or everyone sharing it. */
function seatHolders(standing: readonly SeededPlayer[], seat: number): SeededPlayer[] {
  return standing.filter((s) => seatsOf(standing, s.place).includes(seat));
}

/** "Bea and Cat", "Ann, Bea and Cat" — in name order, so no entry order shows through. */
function namesOf(group: readonly SeededPlayer[]): string {
  const names = group.map((s) => s.name).sort((x, y) => x.localeCompare(y));
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Why a seeded round waits: who is level, on which place, and whose decision it is. */
function tieAtTheLine(places: readonly (readonly SeededPlayer[])[]): string {
  const level = places.map((g) => `${namesOf(g)} share ${ordinal(g[0].place)} place`).join(", and ");
  return `${level}, and nothing on the board separates them. Who plays is the committee's to settle — by a tie rule, a play-off, or by picking the two under “Two players I pick”.`;
}

/** The match already made for the round, for `drawnMatch`. */
export interface MadeMatch {
  playerAId: string;
  playerBId: string;
  /** A hole, a card, a concession or a walkover is recorded on it. */
  begun: boolean;
}

/**
 * - `redraw`: the rule now gives two other players and nothing has been played: the committee may draw it again.
 * - `unsettled`: the rule gives nobody just now (the round before was reopened, or a tie needs settling).
 * - `begun`: the rule gives two other players, and the match has begun: it stands.
 */
export type DrawnMatchState = "redraw" | "unsettled" | "begun";

export interface DrawnMatch {
  state: DrawnMatchState;
  /** What the round says about it. */
  notice: string;
  /** "Ann v Bea", as it was made. */
  made: string;
}

/** Whether anything has been recorded on a match, so it may no longer be given other players. */
export function matchHasBegun(m: { holes: string; forfeitedBy?: string | null; scoreStatus: string }, cards: ReadonlyArray<{ strokes: string }>): boolean {
  if (m.forfeitedBy || m.scoreStatus !== "pending") return true;
  if (cards.some((c) => hasAnyStroke(c.strokes))) return true;
  try {
    return (JSON.parse(m.holes) as unknown[]).some((h) => h !== null && h !== "");
  } catch {
    // Something is written there. Not a match to give away.
    return true;
  }
}

/**
 * THE MATCH ALREADY MADE, WHEN THE STANDINGS MOVE UNDER IT, or null when it is the one the rule gives.
 *
 * The committee reopens the qualifying round to correct a card, or one of the two withdraws, after the final was
 * drawn. Until 12 Dec 2026 the round said "clear the match and create it again", and no press did that: clearing keeps
 * the match, and creating refused because it was there. And while the round was open again nothing was said at all.
 *
 * Nothing is ever changed by itself: who plays is the committee's, at their press. And once the match has begun it
 * stands: stroke-play qualifying is closed to a player who has teed off in their first match (Rule 20.2e(2)).
 *
 * In a COMPLETED tournament whose final has been played nothing is said at all: the result is final, and a rule corrected
 * since it was published (`board-rules.ts`) does not make the app question it.
 */
export function drawnMatch(
  made: (MadeMatch & { completed?: boolean }) | null,
  rule: SingleMatchRule | null,
  now: SingleMatchResolution,
  nameOf: (id: string) => string,
  fieldIds: readonly string[],
): DrawnMatch | null {
  if (!made || !rule || (made.begun && made.completed)) return null;
  const pair = now.pairing;
  const same = !!pair && [pair.playerAId, pair.playerBId].every((id) => id === made.playerAId || id === made.playerBId);
  if (same) return null;
  const asMade = `${nameOf(made.playerAId)} v ${nameOf(made.playerBId)}`;
  if (made.begun) {
    return pair ? { state: "begun", made: asMade, notice: `The rule now gives ${nameOf(pair.playerAId)} v ${nameOf(pair.playerBId)}, but this match has begun, so it stands: ${asMade}.` } : null;
  }
  const gone = [made.playerAId, made.playerBId].filter((id) => !fieldIds.includes(id)).map(nameOf);
  const why = gone.length > 0 ? ` ${gone.join(" and ")} ${gone.length === 1 ? "is" : "are"} no longer in the field.` : "";
  if (!pair) {
    return { state: "unsettled", made: asMade, notice: `This match was made as ${asMade}.${why} Who plays it is not settled now, so hold it until it is.` };
  }
  const walkover = gone.length === 1 ? " Or leave it as it is and record the walkover on Score entry." : "";
  return {
    state: "redraw",
    made: asMade,
    notice: `This match was made as ${asMade}.${why} The rule now gives ${nameOf(pair.playerAId)} v ${nameOf(pair.playerBId)}. Draw it again before it is played.${walkover}`,
  };
}

/** How the rule reads on screen, for the round header and the rules sheet. */
export function describeSingleMatchRule(
  rule: SingleMatchRule | null,
  nameOf: (id: string) => string,
  roundLabelOf: (stageId: string) => string,
): string {
  if (!rule) return "No pairing set";
  if (rule.kind === "seeds") {
    return rule.a === 1 && rule.b === 2
      ? "First against second in the standings"
      : `Seed ${rule.a} against seed ${rule.b}`;
  }
  if (rule.kind === "stage-winners") {
    return `Winner of ${roundLabelOf(rule.a)} against winner of ${roundLabelOf(rule.b)}`;
  }
  return `${nameOf(rule.a)} against ${nameOf(rule.b)}`;
}

/**
 * The two ids a kind of rule starts from in the picker: the stored rule's own
 * when it is of that kind, and none otherwise.
 *
 * The picker kept "the current rule's ids" in one pair whatever the kind, so
 * choosing "Winners of two rounds" while the stored rule named two players
 * saved those PLAYERS as rounds. A player id is not a round id, and no amount
 * of results will ever make "the winner of" one resolve.
 */
export function idsForKind(rule: SingleMatchRule | null, kind: "stage-winners" | "named"): [string, string] {
  return rule && rule.kind === kind ? [String(rule.a), String(rule.b)] : ["", ""];
}

/**
 * Why a rule cannot be stored on this round, or null when it can.
 *
 * `parseSingleMatchRule` says a rule is well-formed. This says its ids are
 * ids OF the right things, in this tournament: the action is a public
 * endpoint, and a pairing that names a round from another tournament, a
 * player as a round, or the round itself waits for ever on something that
 * will never happen — and shows "Waiting on the earlier rounds", which reads
 * like an ordinary day.
 */
export function singleMatchRuleRefusal(
  rule: SingleMatchRule,
  here: { stageId: string; otherStageIds: readonly string[]; playerIds: readonly string[] },
): string | null {
  if (rule.kind === "seeds") return null;
  if (rule.kind === "stage-winners") {
    if (rule.a === here.stageId || rule.b === here.stageId) {
      return "A round can't wait on its own winner — pick two other rounds.";
    }
    return here.otherStageIds.includes(rule.a) && here.otherStageIds.includes(rule.b)
      ? null
      : "Pick two rounds of this tournament to take the winners from.";
  }
  return here.playerIds.includes(rule.a) && here.playerIds.includes(rule.b)
    ? null
    : "Pick two players who are in this tournament's field.";
}
