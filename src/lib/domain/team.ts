// Team scoring: turning several players' cards into one side's score.
//
// Two shapes, and the difference is physical rather than arithmetic:
//
//   Aggregate (four-ball, best ball, shamble) — everyone plays their own ball,
//   so there are N cards and the side's score on a hole is the best of them.
//   A hole where only some partners hold out still has a team score.
//
//   Single ball (foursomes, alternate shot, scramble, Chapman) — the side plays
//   one ball, so there is one card and nothing to combine. What remains is the
//   handicap, which is computed from the whole side.

import { holeStrokesReceived, stablefordPointsForHole , allocationHoles } from "./stroke";
import { roundPlayingHandicap, wholeStrokes } from "./handicap";
import { holeOnCard, strokesOnCardHole } from "./hole-on-card";

export interface TeamMemberCard {
  playerId: string;
  /** Per-hole gross strokes; null for a hole with no score (not entered yet, or picked up: `pickedUp` says which). */
  strokes: (number | null)[];
  /**
   * This player's course handicap, before any format allowance — and before
   * rounding, where there is an unrounded figure to give (`handicapExact` off
   * `teamsForStage`). The allowance is taken of it and rounded once (Rule 6.2a).
   */
  courseHandicap: number;
  /**
   * The strokes this player is given for playing tees of a higher par than the
   * lowest in the field (Rule 6.2b), added after the allowance. `parStrokes`
   * off `teamsForStage`, which is nought where the format does not give them.
   * Left out, it is nought — a card built with no field in hand has no tees to
   * compare.
   */
  parStrokes?: number;
  /**
   * Per hole: this ball PICKED UP (`TeamScorecard.pickedUp`). Out of the hole,
   * unlike a blank, which is a score not entered yet. Read only where the side
   * counts two or more scores (`TeamStrokeTerms`): there a pick-up is charged
   * the maximum. Absent on every card that never recorded one.
   */
  pickedUp?: boolean[];
  /**
   * The committee has said this player is NOT PLAYING the round: withdrawn or
   * disqualified (`hasLeftTheField`). A hole they returned before leaving
   * stands; on every other hole they are not a ball, and where that leaves the
   * side fewer players than the scores it counts, each missing score is charged
   * the maximum (FA2 addendum). Absent: still playing.
   */
  notPlaying?: boolean;
}

/**
 * HOW A SIDE COUNTING TWO OR MORE SCORES ON A HOLE IS SCORED IN STROKE PLAY
 * (FA2, 2026-12-08; the Golf Product Lead's ruling, confirmed by the Golf Pro).
 *
 * "Best two of four" is not a form the Rules define: it is the Committee's
 * term (Committee Procedures 9D, and the Section 9 introduction). Played to
 * the Rules' default every counting ball must hole out (3.3c, the 23.2a
 * pattern) and a side short of one is out of the round, which is not how a
 * club day is run. So the standard set-up plays it as MAXIMUM SCORE (Rule
 * 21.2), the maximum set in the Terms (5A(4)c) at NET DOUBLE BOGEY:
 *
 *   - a ball that picks up is charged the maximum (21.2b);
 *   - a ball that holes out in more is charged the maximum too (21.2b), so
 *     holing out is never worse for the side than picking up;
 *   - a BLANK is a score not entered yet, never a pick-up: the hole is scored
 *     for the side only once it has its count of resolved balls, and until then
 *     it adds nothing to the total, the to-par or the holes played. Only the
 *     round CLOSING turns a blank into the maximum (21.2b: no score on the card);
 *   - a side with fewer players in the round than the scores it counts (the
 *     others marked not playing, or the round closed with nothing from them) is
 *     charged the maximum for each missing score, on every hole;
 *   - net double bogey is par + 2 + the strokes the player RECEIVES on the hole
 *     from the round's playing handicap (allowance first, rounded once), never
 *     the full course handicap; on a gross round it is par + 2. A missing score
 *     has no player and so no strokes: par + 2 either way.
 *
 * Stableford needs no change: a pick-up, a capped score and a charged blank all
 * score 0 points (21.1b), so the points are what they always were.
 *
 * `as-returned`: the scores that are in, summed, as before the ruling. Only two
 * rounds are scored so: one CLOSED before the ruling shipped, which keeps the
 * result it was closed on (5A(7): it is never recomputed), and a round played
 * as MATCHES, whose holes are decided by `matchHolesOffTheLow` and where Rule
 * 21.2 has no place (a short side has no score for the hole there, FA1d): a
 * match card stops when the match does, and its untouched holes are not blanks
 * to charge. Count 1 (Four-Ball, best ball) stays under Rule 23 whatever the
 * terms: a side with no ball in has no score for the hole, and nothing is charged.
 */
export type TeamStrokeTerms =
  | {
      form: "maximum-score";
      /** The maximum, in strokes over par on the round's basis: 2 is net double bogey. A club's own maximum is a later setting. */
      overPar: number;
      /** The committee has closed the round: every blank still short of the count is charged. */
      roundClosed: boolean;
    }
  | { form: "as-returned" };

/** The standard maximum (5A(4)c): net double bogey, two over par after the player's strokes. */
export const NET_DOUBLE_BOGEY = 2;

/**
 * THE RULING DAY, FIXED: 2026-12-09 00:00 UTC (the Golf Product Lead, 8 Dec
 * 2026). It is never moved to a merge or deploy day.
 *
 * A round CLOSED before this moment keeps the result it was closed on (5A(7)).
 * A team board is worked out when it is read, not stored, so scoring every
 * round the new way would silently re-order a closed round whose prizes were
 * given on the old figures. A round still OPEN takes the rule (5A(8): its
 * arithmetic was not a Rules form at all), and so does a round re-opened and
 * closed again, which is the committee's own act. Same shape as
 * `NET_COUNTBACK_FRACTIONS_FROM`.
 *
 * Accepted gap: a best-two-or-more stroke round closed between this moment and
 * the deploy is re-scored at the deploy. Match rounds are untouched
 * (`teamStrokeTerms` scores them as returned). If this is not live by
 * 2026-12-16 00:00 UTC, the constant is replaced by a stamp written at the
 * close, with a migration that backfills it.
 */
export const TEAM_MAXIMUM_SCORE_FROM = new Date("2026-12-09T00:00:00Z");

/**
 * THE TERMS A TEAM ROUND'S STROKES ARE SCORED ON — the one answer, both
 * arguments REQUIRED: when (or whether) the committee closed it, and whether it
 * is played as matches (`isHeadToHead` of the round's type).
 */
export function teamStrokeTerms(closedAt: Date | null | undefined, playedAsMatches: boolean): TeamStrokeTerms {
  if (playedAsMatches) return { form: "as-returned" };
  if (closedAt && closedAt.getTime() < TEAM_MAXIMUM_SCORE_FROM.getTime()) return { form: "as-returned" };
  return { form: "maximum-score", overPar: NET_DOUBLE_BOGEY, roundClosed: closedAt != null };
}

/**
 * WHAT A SIDE PLAYING SHORT IS TOLD, under its name on the board (FA2
 * addendum). `short` is `TeamCard.short`. Never shown on a match round, where a
 * short side has no score for a hole rather than a maximum (FA1d).
 */
export function shortSideLine(short: number, gross: boolean): string {
  if (short <= 0) return "";
  return `Playing ${short} short. Each missing score counts as ${gross ? "a double bogey" : "a net double bogey"}.`;
}

export interface TeamHole {
  /** Best net score among partners on this hole, or null if nobody holed out. */
  net: number | null;
  /** The gross that produced it. */
  gross: number | null;
  /** Who contributed the counting score. Empty when the hole is unplayed. */
  playerId: string;
  /** Stableford points for the counting score. */
  points: number;
}

export interface TeamCard {
  holes: TeamHole[];
  grossTotal: number;
  netTotal: number;
  pointsTotal: number;
  played: number;
  /**
   * Gross minus par over the holes played THAT THE CARD HAS A PAR FOR: a hole with no par adds
   * its gross to `grossTotal` and nothing to either side of this subtraction (P44-B1b).
   * Read `parKnown` before showing it as the round's to-par.
   */
  toPar: number;
  /**
   * Every hole the side returned has a par on the card. False: `toPar` covers fewer holes than
   * `played`, and a screen shows "–" for it, as the individual board does on `parKnown`.
   */
  parKnown: boolean;
  /**
   * `netTotal` is the side's net over every hole it returned. False where a returned hole has no
   * stroke index on the card and the side is given strokes: that hole's strokes cannot be placed
   * (Rules of Handicapping 6.2, Appendix E), so `netTotal` leaves it out and a screen shows "–".
   * A single ball that has returned every hole of the round is still known: over a whole round the
   * strokes dealt add up to the playing handicap wherever they fall, so net is gross less it.
   */
  netKnown: boolean;
  /**
   * `pointsTotal` is the side's Stableford points over every hole it returned. False where a returned
   * hole has no par, or no stroke index on a round that gives strokes: that hole scored nothing.
   */
  pointsKnown: boolean;
  /**
   * `grossTotal` covers every returned hole. The gross needs only the scores, so it is false only on a net round where
   * a hole's best ball cannot be chosen (no index) AND the balls made different scores there: which one counted is unknown.
   */
  grossKnown: boolean;
  /**
   * How many of the scores the side counts it has nobody to return, so that
   * each is charged the maximum on every hole (`TeamStrokeTerms`, FA2
   * addendum). 0 on every card that is not short, and always 0 counting one.
   */
  short: number;
}

/**
 * Per-hole handicap strokes for one player, under a format allowance.
 *
 * The allowance is applied to the course handicap *before* the strokes are
 * spread across holes — applying it afterwards would round every hole
 * separately and drift by several strokes over a round.
 *
 * And to the UNROUNDED course handicap, through `playingHandicapFrom`, which is
 * the one place that arithmetic is written. This was a second copy of it.
 */
export function allocatedStrokes(
  courseHandicapExact: number,
  allowancePct: number,
  strokeIndex: number[],
  /** Strokes for tees of a higher par (Rule 6.2b): whole, and added AFTER the allowance. */
  parStrokes = 0,
): number[] {
  const playing = roundPlayingHandicap(courseHandicapExact, allowancePct, parStrokes);
  return strokeIndex.map((si) => holeStrokesReceived(playing, si, allocationHoles(strokeIndex.length)));
}

/**
 * The side's score on every hole, taking the best `countBest` partner scores.
 *
 * `countBest` is 1 for four-ball and ordinary best ball. Some club formats
 * count the best two or three of four, which is the same operation with a
 * different count — hence the parameter rather than a hardcoded "best one".
 *
 * COUNTING TWO OR MORE, THE TERMS ARE REQUIRED (FA2): the maximum a ball is
 * charged and whether the round is closed (`TeamStrokeTerms`), so no caller can
 * score a best-two side on a shorter sum by forgetting them. Counting one, as
 * Four-Ball is played, nothing is charged (Rule 23) and there are no terms to give.
 */
export function aggregateTeamCard(
  members: TeamMemberCard[],
  pars: number[],
  strokeIndex: number[],
  allowancePct: number,
  countBest?: 1,
  basis?: "gross" | "net",
): TeamCard;
export function aggregateTeamCard(
  members: TeamMemberCard[],
  pars: number[],
  strokeIndex: number[],
  allowancePct: number,
  countBest: number,
  basis: "gross" | "net",
  terms: TeamStrokeTerms,
): TeamCard;
export function aggregateTeamCard(
  members: TeamMemberCard[],
  pars: number[],
  strokeIndex: number[],
  allowancePct: number,
  countBest = 1,
  /**
   * WHICH BALL COUNTS — the better GROSS ball on a gross round (2026-10-10).
   * Rule-wise a gross four-ball side scores the lower gross of its balls on
   * each hole; this always took the lower NET, so a scratch player's par lost
   * to a 30-handicapper's double bogey on a hole where the high player got two
   * shots. Walked on a club's gross four-ball: a side read 81 gross where its
   * own better balls made 74. Anything but exactly "gross" takes the net branch
   * — every other basis is scored off handicap strokes.
   */
  basis: "gross" | "net" = "net",
  terms?: TeamStrokeTerms,
): TeamCard {
  const holeCount = holesReturnedOver(pars.length, members.map((m) => m.strokes));
  // The ring the strokes are dealt round is the ROUND's, not the index list's: an eighteen-hole
  // round on a nine-entry card deals over eighteen, and the holes the card has no index for are
  // the card's gap (`strokesOnCardHole`), never an easy hole.
  const ring = allocationHoles(Math.max(holeCount, strokeIndex.length));
  const card = { pars, strokeIndex };
  const playingOf = new Map(
    members.map((m) => {
      // The UNROUNDED course handicap (see `TeamMemberCard`): the allowance is taken of it and rounded once.
      const courseHandicapExact = m.courseHandicap;
      return [m.playerId, roundPlayingHandicap(courseHandicapExact, allowancePct, m.parStrokes ?? 0)];
    }),
  );
  const perPlayerStrokes = new Map(
    members.map((m) => {
      const playing = playingOf.get(m.playerId) as number;
      return [
        m.playerId,
        Array.from({ length: holeCount }, (_, h) =>
          holeStrokesReceived(playing, holeOnCard(card, h, ring).strokeIndex ?? 0, ring),
        ),
      ];
    }),
  );

  const counted = Number.isFinite(countBest) ? Math.max(1, Math.round(countBest)) : 1;
  if (counted >= 2 && terms !== undefined && terms.form === "maximum-score") {
    return maximumScoreCard(members, card, ring, holeCount, playingOf, perPlayerStrokes, counted, basis, terms);
  }

  // COUNTING ONE (Rule 23), a round closed before FA2 shipped, or a match round (`as-returned`): the scores that are in, as it always was.
  const holes: TeamHole[] = [];
  let grossTotal = 0;
  let netTotal = 0;
  let pointsTotal = 0;
  let played = 0;
  let parPlayed = 0;
  let grossOnPar = 0;
  let parKnown = true;
  let netKnown = true;
  let pointsKnown = true;
  let grossKnown = true;

  for (let h = 0; h < holeCount; h += 1) {
    const par = holeOnCard(card, h, ring).par;
    const candidates = members
      .map((m) => {
        const gross = m.strokes[h];
        if (gross == null || !Number.isFinite(gross)) return null;
        // null: the hole has no index and this player is given strokes, so they cannot be placed.
        const shots = strokesOnCardHole(card, h, ring, playingOf.get(m.playerId) as number, perPlayerStrokes.get(m.playerId) as number[]);
        return {
          playerId: m.playerId,
          gross,
          net: shots === null ? null : gross - shots,
          points: par === null || shots === null ? 0 : stablefordPointsForHole(gross, par, shots),
        };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null)
      // Lowest net counts. Gross breaks a net tie so the hole credits the
      // better actual score rather than whoever the input order happened to
      // put first — otherwise a team's card would depend on roster order.
      // On a gross round, the other way about: lowest gross, net breaking it.
      // A net nobody can work sorts last as the tie-break, and on a net round
      // the hole is not scored at all (below).
      .sort((a, b) =>
        basis === "gross"
          ? a.gross - b.gross || (a.net ?? Infinity) - (b.net ?? Infinity) || 0
          : (a.net ?? Infinity) - (b.net ?? Infinity) || a.gross - b.gross,
      );

    if (candidates.length === 0) {
      holes.push({ net: null, gross: null, playerId: "", points: 0 });
      continue;
    }
    played += 1;
    if (par === null) {
      parKnown = false;
      pointsKnown = false;
    }
    if (candidates.some((c) => c.net === null)) pointsKnown = false;

    // On a NET round the best ball cannot be chosen when any ball's net cannot be worked: the hole
    // is returned but not scored, and the card says so (`netKnown`). A gross round chooses on gross.
    if (basis !== "gross" && candidates.some((c) => c.net === null)) {
      netKnown = false;
      // Each figure asks only for what it needs: the GROSS needs the scores, and the par needs the par. Who counted
      // is unknown, so the gross is known only where every ball made the same score (any choice sums alike).
      const counted = Math.min(candidates.length, Math.max(1, countBest));
      if (candidates.every((c) => c.gross === candidates[0].gross)) {
        const held = candidates[0].gross * counted;
        holes.push({ net: null, gross: held, playerId: "", points: 0 });
        grossTotal += held;
        if (par !== null) {
          parPlayed += par * counted;
          grossOnPar += held;
        }
      } else {
        grossKnown = false;
        holes.push({ net: null, gross: null, playerId: "", points: 0 });
      }
      continue;
    }

    const counting = candidates.slice(0, Math.max(1, countBest));
    const best = counting[0];
    const countedNet = counting.some((c) => c.net === null) ? null : counting.reduce((sum, c) => sum + (c.net as number), 0);
    if (countedNet === null) netKnown = false;
    const countedGross = counting.reduce((sum, c) => sum + c.gross, 0);
    holes.push({
      net: countedNet,
      gross: countedGross,
      playerId: best.playerId,
      points: counting.reduce((sum, c) => sum + c.points, 0),
    });
    grossTotal += countedGross;
    netTotal += countedNet ?? 0;
    pointsTotal += counting.reduce((sum, c) => sum + c.points, 0);
    /**
     * PAR FOR THE SCORES THAT COUNTED, not for the ones the format wanted.
     *
     * `counting` is `candidates.slice(0, countBest)`, so on a hole where fewer
     * partners have holed out than the format counts it is SHORTER than
     * `countBest` — and `grossTotal` above adds exactly those scores. Charging
     * a full `countBest` pars here made the two disagree: a best-two-of-four
     * side with one partner's par in read four under on that hole, a whole
     * par of credit for a score never returned.
     *
     * Every best-two side is in that state between the first putt on a hole
     * and the last, and a pick-up leaves it there for good. The test above
     * could not see it because all four of its partners hole out, which is the
     * one shape where the two counts agree whatever this line says.
     *
     * A hole with no par on the card adds nothing to either side of the to-par
     * (`grossOnPar`, `parPlayed`), never a par of nought (P44-B1b).
     *
     * SINCE FA2 (2026-12-08) this path scores only a side counting ONE, where
     * `counting` is a single ball whenever the hole is played, and a round
     * closed before the ruling or played as matches (`as-returned`). A best-two side short of a score
     * is no longer credited par for what it returned: `maximumScoreCard` waits
     * for the score, or charges the maximum for it.
     */
    if (par !== null) {
      parPlayed += par * counting.length;
      grossOnPar += countedGross;
    }
  }

  return { holes, grossTotal, netTotal, pointsTotal, played, toPar: grossOnPar - parPlayed, parKnown, netKnown, pointsKnown, grossKnown, short: 0 };
}

/**
 * A SIDE COUNTING `count` (TWO OR MORE) SCORES, PLAYED AS MAXIMUM SCORE —
 * `TeamStrokeTerms` says why; this is the arithmetic.
 *
 * Per hole, each player on the side is one of:
 *   - out of the hole: marked not playing (or, the round closed, never started)
 *     and returned nothing here. Not a ball. Where that leaves fewer balls than
 *     `count`, each missing score is charged par + the maximum (no player, no
 *     strokes);
 *   - holed out: charged the lower of the score and the maximum;
 *   - picked up: charged the maximum;
 *   - blank: charged the maximum once the round is closed; until then it is a
 *     score still to come.
 * The hole is scored once it has `count` charged balls: their best `count`, and
 * par for `count` balls. With fewer it is waiting: nothing added but points.
 */
function maximumScoreCard(
  members: TeamMemberCard[],
  card: { pars: number[]; strokeIndex: number[] },
  ring: number,
  holeCount: number,
  playingOf: Map<string, number>,
  perPlayerStrokes: Map<string, number[]>,
  count: number,
  basis: "gross" | "net",
  terms: { overPar: number; roundClosed: boolean },
): TeamCard {
  const closed = terms.roundClosed;
  const finite = (g: number | null | undefined): g is number => g != null && Number.isFinite(g);
  const picked = (m: TeamMemberCard, h: number): boolean => m.pickedUp?.[h] === true;
  const holed = (m: TeamMemberCard, h: number): boolean => !picked(m, h) && finite(m.strokes[h]);
  const started = (m: TeamMemberCard): boolean => m.strokes.some(finite) || (m.pickedUp ?? []).some((p) => p === true);
  // Out of the round: the committee marked them not playing, or closed the round with nothing from them at all.
  const outOfRound = (m: TeamMemberCard): boolean => m.notPlaying === true || (closed && !started(m));
  // A hole returned before leaving stands (Rule 3.2's "a hole played stands", as FA1d reads it for a match).
  const outOfHole = (m: TeamMemberCard, h: number): boolean => outOfRound(m) && !holed(m, h) && !picked(m, h);
  const inTheRound = members.filter((m) => !outOfRound(m)).length;
  // Nobody left in the round: the side is not playing short, it is not playing. Nothing is charged for it.
  const short = inTheRound === 0 ? 0 : Math.max(0, count - inTheRound);

  type Ball = { playerId: string; gross: number | null; net: number | null; points: number };
  const holes: TeamHole[] = [];
  let grossTotal = 0;
  let netTotal = 0;
  let pointsTotal = 0;
  let played = 0;
  let parPlayed = 0;
  let grossOnPar = 0;
  let parKnown = true;
  let netKnown = true;
  let pointsKnown = true;
  let grossKnown = true;

  for (let h = 0; h < holeCount; h += 1) {
    const par = holeOnCard(card, h, ring).par;
    const balls: Ball[] = [];
    let present = 0;
    for (const m of members) {
      if (outOfHole(m, h)) continue;
      present += 1;
      // null: the hole has no index and this player is given strokes, so they cannot be placed.
      const shots = strokesOnCardHole(card, h, ring, playingOf.get(m.playerId) as number, perPlayerStrokes.get(m.playerId) as number[]);
      if (shots === null) pointsKnown = false;
      // The most this ball can count (21.2a): par + the maximum, + its strokes on a net round. Unknown without a par,
      // or on a net round without the strokes.
      const max = par === null ? null : basis === "gross" ? par + terms.overPar : shots === null ? null : par + terms.overPar + shots;
      if (holed(m, h)) {
        const score = m.strokes[h] as number;
        const gross = max === null ? score : Math.min(score, max);
        balls.push({
          playerId: m.playerId,
          gross,
          net: shots === null ? null : gross - shots,
          // Off the score as holed: a score over the maximum scores 0 points either way (21.1b).
          points: par === null || shots === null ? 0 : stablefordPointsForHole(score, par, shots),
        });
      } else if (picked(m, h) || closed) {
        balls.push({ playerId: m.playerId, gross: max, net: max === null || shots === null ? null : max - shots, points: 0 });
      }
      // else: a blank on an open round, still to come.
    }
    // The counting scores nobody is left to return: no player, so no strokes — par + the maximum on either basis.
    const missing = short === 0 ? 0 : Math.max(0, count - present);
    for (let i = 0; i < missing; i += 1) {
      const max = par === null ? null : par + terms.overPar;
      balls.push({ playerId: "", gross: max, net: max, points: 0 });
    }
    if (par === null) {
      parKnown = false;
      pointsKnown = false;
    }

    // Lowest on the round's basis counts; the other figure breaks a tie so roster order never decides.
    const key = (b: Ball): number | null => (basis === "gross" ? b.gross : b.net);
    const other = (b: Ball): number => (basis === "gross" ? b.net : b.gross) ?? Infinity;
    balls.sort((a, b) => (key(a) ?? Infinity) - (key(b) ?? Infinity) || other(a) - other(b));
    const counting = balls.slice(0, count);
    const holePoints = counting.reduce((sum, b) => sum + b.points, 0);
    // Stableford is unchanged by FA2: a ball in scores its points the moment it is in, and nothing charged scores any.
    pointsTotal += holePoints;

    if (balls.length < count) {
      // WAITING for a score (a blank is never a pick-up): no figure for the side, and not a hole played.
      holes.push({ net: null, gross: null, playerId: "", points: holePoints });
      continue;
    }
    played += 1;
    // The ball that counts cannot be chosen, or a charged figure cannot be worked: the hole is returned, not scored.
    if (balls.some((b) => key(b) === null)) {
      if (basis !== "gross") netKnown = false;
      grossKnown = false;
      holes.push({ net: null, gross: null, playerId: "", points: holePoints });
      continue;
    }
    const countedGross = counting.reduce((sum, b) => sum + (b.gross as number), 0);
    const countedNet = counting.some((b) => b.net === null) ? null : counting.reduce((sum, b) => sum + (b.net as number), 0);
    if (countedNet === null) netKnown = false;
    holes.push({ net: countedNet, gross: countedGross, playerId: counting[0].playerId, points: holePoints });
    grossTotal += countedGross;
    netTotal += countedNet ?? 0;
    // Par for every score that counts: `count` of them, the same scores the gross holds.
    if (par !== null) {
      parPlayed += par * count;
      grossOnPar += countedGross;
    }
  }

  return { holes, grossTotal, netTotal, pointsTotal, played, toPar: grossOnPar - parPlayed, parKnown, netKnown, pointsKnown, grossKnown, short };
}

/**
 * HOW MANY HOLES THE SIDE'S CARD COVERS: the card's own, or further where a score was returned past
 * the end of it. A round of eighteen on a card of nine returned holes ten to eighteen, and those holes
 * are the card's gap to be reported, not holes that never happened (P44-B1b). Holes past the card
 * with nothing returned add nothing, so a padded array of blanks does not lengthen a card.
 */
function holesReturnedOver(cardHoles: number, strokeLists: ReadonlyArray<ReadonlyArray<number | null>>): number {
  let last = -1;
  for (const list of strokeLists) {
    list.forEach((g, i) => {
      if (g != null && Number.isFinite(g) && i > last) last = i;
    });
  }
  return Math.max(cardHoles, last + 1);
}

/**
 * The side's playing handicap where they share one ball.
 *
 * Foursomes take a percentage of the partners' *combined* handicaps — that is
 * why the allowance is 50 rather than 100: half of two handicaps is roughly
 * one player's worth of shots for one ball.
 *
 * A scramble takes a descending share of each player's handicap, best player
 * first, which is the common club convention rather than a published standard.
 * Passing descending weights expresses that; passing none splits evenly.
 *
 * ROUNDED ONCE, AT THE END, off each partner's UNROUNDED course handicap. For a
 * format with one team handicap the allowance is applied to each player's
 * unrounded Course Handicap, the results combined, and the total rounded as the
 * final step (Rules of Handicapping, Rule 6.2a and Appendix C). Partners of 10.6 and 9.6 at 50% play off 10; rounding each first
 * makes it 11.
 */
export function sideHandicap(
  courseHandicaps: number[],
  allowancePct: number,
  weights?: number[],
): number {
  if (courseHandicaps.length === 0) return 0;
  const sorted = [...courseHandicaps].sort((a, b) => a - b); // best player first
  if (!weights || weights.length === 0) {
    const combined = sorted.reduce((sum, h) => sum + h, 0);
    return wholeStrokes((combined * allowancePct) / 100);
  }
  // Weighted: each weight is a percentage applied to one player's handicap,
  // in ability order. Extra players beyond the weight list contribute nothing,
  // which is how a 4-person scramble table (25/20/15/10) is meant to behave.
  const total = sorted.reduce((sum, h, i) => sum + (h * (weights[i] ?? 0)) / 100, 0);
  return wholeStrokes(total);
}

/**
 * A committee's allowance shares, cleaned up, or null if they don't apply.
 *
 * These arrive from a form, so they are checked rather than trusted: a share
 * outside 0–100 is not a preference, and a list that doesn't match the number
 * of players on the side would silently drop somebody's handicap from the
 * calculation — `sideHandicap` gives absent positions a weight of zero. Both
 * fall back to the format's own split instead of scoring the round wrong.
 *
 * Shares are deliberately *not* required to sum to 100. Greensomes' 60/40
 * does, but a scramble's 25/20/15/10 sums to 70, and both are real.
 */
export function committeeWeights(weights: number[] | undefined | null, sideSize: number): number[] | null {
  if (!weights || weights.length === 0) return null;
  if (weights.length !== sideSize) return null;
  if (weights.some((w) => !Number.isFinite(w) || w < 0 || w > 100)) return null;
  // All zeroes would hand the side a scratch handicap by arithmetic rather
  // than by anyone's intent.
  if (weights.every((w) => w === 0)) return null;
  return weights.map((w) => Math.round(w));
}

/**
 * A SCRAMBLE'S SHARES, LOWEST HANDICAP FIRST — Rules of Handicapping, Appendix C.
 *
 *     Scramble (4 players)   25% / 20% / 15% / 10%
 *     Scramble (3 players)   30% / 20% / 10%      (added in the 2024 edition)
 *     Scramble (2 players)   35% / 15%
 *
 * These were described here as "the common" tables and marked as a club
 * convention, which they were before the appendix carried them. And a side of
 * three played off 25/20/15, the four's shares with the last one dropped, which
 * is nobody's table: 2026-10-13, found by reading the appendix line by line.
 */
export const SCRAMBLE_WEIGHTS_4 = [25, 20, 15, 10];
export const SCRAMBLE_WEIGHTS_3 = [30, 20, 10];
export const SCRAMBLE_WEIGHTS_2 = [35, 15];

/**
 * A side's card where they play a single ball.
 *
 * There is nothing to combine, so this is ordinary stroke scoring against a
 * side handicap that was computed from all the partners.
 */
export function singleBallTeamCard(
  strokes: (number | null)[],
  pars: number[],
  sidePlayingHandicap: number,
  strokeIndex: number[],
): TeamCard {
  const holeCount = holesReturnedOver(pars.length, [strokes]);
  const ring = allocationHoles(Math.max(holeCount, strokeIndex.length));
  const card = { pars, strokeIndex };
  const allocated = Array.from({ length: holeCount }, (_, h) =>
    holeStrokesReceived(sidePlayingHandicap, holeOnCard(card, h, ring).strokeIndex ?? 0, ring),
  );
  const holes: TeamHole[] = [];
  let grossTotal = 0;
  let netTotal = 0;
  let pointsTotal = 0;
  let played = 0;
  let parPlayed = 0;
  let grossOnPar = 0;
  let parKnown = true;
  let netKnown = true;
  let pointsKnown = true;

  for (let h = 0; h < holeCount; h += 1) {
    const gross = strokes[h];
    if (gross == null || !Number.isFinite(gross)) {
      holes.push({ net: null, gross: null, playerId: "", points: 0 });
      continue;
    }
    const par = holeOnCard(card, h, ring).par;
    const shots = strokesOnCardHole(card, h, ring, sidePlayingHandicap, allocated);
    const net = shots === null ? null : gross - shots;
    const points = par === null || shots === null ? 0 : stablefordPointsForHole(gross, par, shots);
    holes.push({ net, gross, playerId: "", points });
    grossTotal += gross;
    netTotal += net ?? 0;
    pointsTotal += points;
    played += 1;
    if (net === null) netKnown = false;
    if (par === null || shots === null) pointsKnown = false;
    if (par === null) {
      parKnown = false;
    } else {
      parPlayed += par;
      grossOnPar += gross;
    }
  }
  // A WHOLE ROUND RETURNED IS A NET THAT CAN BE WORKED, index or no index: over every hole the strokes
  // dealt add up to the playing handicap wherever they fall (Rules of Handicapping 6.2, Appendix E), so
  // net is gross less it. Only part-way, with a hole the strokes cannot be placed on, is it unknown.
  if (!netKnown && played >= ring) {
    netTotal = grossTotal - Math.round(sidePlayingHandicap);
    netKnown = true;
  }

  return { holes, grossTotal, netTotal, pointsTotal, played, toPar: grossOnPar - parPlayed, parKnown, netKnown, pointsKnown, grossKnown: true, short: 0 };
}

/**
 * THE SHOTS ONE PLAYER OR SIDE RECEIVES IN A MATCH, and the only definition
 * of it.
 *
 * Three things answer "how many shots does this get here": the engine that
 * decides the holes, the printed scorecard, and the score entry screen. They
 * were written separately and they disagreed — the engine off the low, the
 * other two off the full allowance — and each was found only because Ajay
 * asked the next question, the last being "is this also reflecting in the
 * online score entry?" followed by "both online and paper cards should match
 * and consistent."
 *
 * So there is one implementation and all three call it. `low` is the lowest
 * playing handicap in the match; pass 0 on a medal round and this is the
 * identity — the full allowance, exactly as before.
 *
 * `playingHandicap` and `low` are PLAYING figures, allowance already applied,
 * which is why the allocation runs at 100: applying an allowance twice is the
 * drift `allocatedStrokes` documents.
 */
export function matchStrokesCount(playingHandicap: number, low: number): number {
  return Math.max(0, Math.round(playingHandicap) - Math.round(low));
}

/**
 * THE DIFFERENCE THE STROKES ARE SPREAD FROM — not floored at nought.
 *
 * `matchStrokesCount` is the number a player is told they RECEIVE, and nobody
 * receives fewer than none. But "pass 0 on a medal and this is the identity"
 * was not true of a plus handicap: floored at nought, a +2 in a four-ball medal
 * was drawn no dots on the score-entry screen while the board
 * (`aggregateTeamCard`, through `allocatedStrokes`) took two strokes back off
 * his card — found 2026-10-23 by `print-kit-paper-equals-screen.audit.test.ts`,
 * which holds the printed card to that screen hole by hole. In a match nobody
 * plays off less than the low, so this is never below nought there and nothing
 * a match scores changes.
 */
export function matchStrokesDifference(playingHandicap: number, low: number): number {
  return Math.round(playingHandicap) - Math.round(low);
}

export function matchStrokesPerHole(
  playingHandicap: number,
  low: number,
  strokeIndex: number[],
): number[] {
  return allocatedStrokes(matchStrokesDifference(playingHandicap, low), 100, strokeIndex);
}

/** One ball in a match: what it returned, and what it plays off. */
export interface MatchBall {
  strokes: (number | null)[];
  /** The PLAYING handicap — the round's allowance already applied. A shared
   *  ball passes the side's figure; a four-ball passes one per player. */
  playingHandicap: number;
  /**
   * Per hole: this ball PICKED UP. Out of the hole, unlike a blank, which is
   * a score not entered yet. When every ball on a side has picked up, the side
   * has conceded the hole (Rule 3.2b(1)). Absent on every card that never
   * recorded one.
   */
  pickedUp?: boolean[];
  /**
   * This ball's player has LEFT THE FIELD — withdrawn or disqualified
   * (`hasLeftTheField`) — so a blank on their card is not a score still to come.
   * On a hole where they returned nothing (no score, no pick-up) they are not
   * playing it, and the side is represented by the partners who are (Rule
   * 23.4). A hole they DID return before leaving keeps their score: a hole
   * already played stands (Rule 3.2). For a shared ball or one card for the
   * side, set when every partner has left. Absent on every ball whose player
   * is still in the field. FA1d, 2026-12-08.
   */
  leftTheField?: boolean;
}

/**
 * PER-HOLE WINNERS OF A TEAM MATCH, STROKES TAKEN OFF THE LOWEST HANDICAP IN
 * THE MATCH.
 *
 * This is the four-ball match-play method and it is not what `teamMatchHoles`
 * does. That compares two sides' NET better balls, each player having received
 * their full allowance — which is right for a net better-ball MEDAL and wrong
 * for a MATCH, and both went through it. Ajay, 2026-09-22, describing a
 * twelve-team interclub league: "in team match play, HCs are determined based
 * on the lowest HC player in the foursome ... that is only for that week.
 * every week its decided based on the lowest handicap player."
 *
 * The two differ because allocation is not linear: `alloc(9) − alloc(4)` puts
 * strokes on stroke index 5..9, while `alloc(9 − 4)` puts them on 1..5. So the
 * error is not a constant offset that cancels — it lands on the HARDEST holes,
 * which is where matches are decided. Measured on a four of 4/9/6/14: the two
 * methods disagree on twenty player-holes, and under the old one nobody gains
 * a relative stroke on S.I. 1-4 at all, because the low player receives there
 * too.
 *
 * IT DECIDES HOLES AND NOTHING ELSE, which is the constraint this was asked
 * under: "it is just for the match result/points. should not affect anything
 * else." Net totals, the team board, skins, expenses and the handicap record
 * all keep reading `aggregateTeamCard`, untouched — this function returns hole
 * winners and holds no state.
 *
 * `countBest` is the side's counting scores, exactly as `aggregateTeamCard`
 * means it, so a best-two-of-four league scores its matches the same way it
 * scores its medals.
 */
export function matchHolesOffTheLow(
  sideA: MatchBall[],
  sideB: MatchBall[],
  strokeIndex: number[],
  holeCount: number,
  countBest = 1,
): ("A" | "B" | "H" | null)[] {
  const all = [...sideA, ...sideB];
  if (all.length === 0) return [];
  // Rounded before the minimum is taken: a playing handicap is a whole number
  // of strokes, and comparing unrounded figures could make the low man someone
  // who plays off the same number as another player.
  const playing = all.map((b) => Math.round(b.playingHandicap));
  const low = Math.min(...playing);
  // `- low` is never negative by construction. Allocated at 100% because the
  // allowance is already inside `playingHandicap` — applying it twice is the
  // drift `allocatedStrokes` documents.
  const shots = all.map((_, i) => matchStrokesPerHole(playing[i], low, strokeIndex));
  const shotsOf = new Map(all.map((b, i) => [b, shots[i]]));
  // Off the low there is nothing to place: a ball on the low figure takes none, whatever the card holds.
  const shotOn = (b: MatchBall, h: number): number => (Math.round(b.playingHandicap) === low ? 0 : (shotsOf.get(b) as number[])[h]);

  /**
   * HOW MANY SCORES EACH SIDE MUST RETURN ON A HOLE (FA1, 2026-12-08).
   *
   * The committee's count, but never more than the larger side has balls: a
   * round played to one card a side (a shared ball, or a two-ball side entered
   * as one card) has one ball each whatever count was stored for the format
   * before, and a count nobody in the match can return would halve every hole.
   */
  const counted = Number.isFinite(countBest) ? Math.round(countBest) : 1;
  const required = Math.max(1, Math.min(counted, Math.max(sideA.length, sideB.length)));

  /**
   * WHERE A SIDE STANDS ON A HOLE — Rules of Golf 23 and 3.2, and the
   * committee's term for how many scores a side counts.
   *
   * - `score`: it has returned the scores it must (`required`), so its best
   *   `required` nets are its score. A partner still out on the course does not
   *   hold it up: with one to count, one ball in is a score, as it always was.
   * - `none`: it CANNOT return them, because too many of its balls picked up.
   *   A side short of its counting scores has no score for the hole — never a
   *   shorter sum, which made a net 4 and a pick-up (4) beat a net 4 and a 5 (9).
   *   Every ball picked up is the side conceding the hole (Rule 3.2b(1)).
   * - `pending`: it still could, but a score it needs is BLANK. A blank is a
   *   score not entered yet, not a pick-up (`pickedUp` is kept beside the
   *   strokes for exactly this), so a live board awards nothing on it.
   *
   * WHO IS ON THE SIDE FOR THE HOLE (FA1d, 2026-12-08). A partner who has left
   * the field (`leftTheField`) and returned nothing on the hole is not playing
   * it: the side is represented by the partners who are (Rule 23.4), so their
   * blank is not a score the side waits for — it was, and a side counting two
   * with a partner withdrawn waited on every hole, so the match could never
   * end and its bracket stood still. The count is NOT lowered with them: the
   * partners still playing must return the committee's count between them, or
   * the side has no score for the hole (a lone net 5 against a 4+4 is no
   * comparison, and summing fewer is the FA1 fault). Counting one, as Four-Ball
   * is played, one partner is all a side needs. A side with NOBODY left on the
   * hole has conceded it, as a side whose every ball picked up has (3.2b(1)).
   */
  type SideOnHole = { kind: "score" } | { kind: "none"; conceded: boolean } | { kind: "pending" };
  const holeIn = (b: MatchBall, h: number): boolean => {
    if (b.pickedUp?.[h] === true) return false; // out of the hole, whatever was typed
    const gross = b.strokes[h];
    return gross != null && Number.isFinite(gross);
  };
  // Left the field and returned nothing here: not playing this hole.
  const absent = (b: MatchBall, h: number): boolean =>
    b.leftTheField === true && b.pickedUp?.[h] !== true && !holeIn(b, h);
  const sideOnHole = (drawn: MatchBall[], h: number): SideOnHole => {
    // Nobody drawn on the side: nothing has been played, so nothing is decided.
    if (drawn.length === 0) return { kind: "pending" };
    const side = drawn.filter((b) => !absent(b, h));
    // Everybody drawn has left the field: nobody plays the hole for the side.
    if (side.length === 0) return { kind: "none", conceded: true };
    const out = side.filter((b) => b.pickedUp?.[h] === true).length;
    if (side.length - out < required) return { kind: "none", conceded: out === side.length };
    if (side.filter((b) => holeIn(b, h)).length < required) return { kind: "pending" };
    return { kind: "score" };
  };
  const sideScore = (side: MatchBall[], h: number): number =>
    side
      .filter((b) => holeIn(b, h))
      .map((b) => (b.strokes[h] as number) - shotOn(b, h))
      .sort((x, y) => x - y)
      .slice(0, required)
      .reduce((sum, n) => sum + n, 0);

  const out: ("A" | "B" | "H" | null)[] = [];
  for (let h = 0; h < holeCount; h += 1) {
    const aOn = sideOnHole(sideA, h);
    const bOn = sideOnHole(sideB, h);
    // A side with no score for the hole needs no strokes placed to lose it.
    if (aOn.kind === "none" || bOn.kind === "none") {
      if (aOn.kind === "none" && bOn.kind === "none") {
        out.push("H"); // neither side has a score: halved
      } else if (aOn.kind === "none") {
        // B wins once B has its score — or at once when A conceded the hole by
        // every ball picking up. While B's own scores are blank, B could still
        // end with none, and the hole would be halved: undecided.
        out.push(bOn.kind === "score" || aOn.conceded ? "B" : null);
      } else {
        out.push(aOn.kind === "score" || (bOn.kind === "none" && bOn.conceded) ? "A" : null);
      }
      continue;
    }
    // A hole PAST THE END of the card (a round of ten holes on a card of nine) has no index to place the
    // strokes between balls that play off different figures: it is undecided, never won on strokes taken
    // as nought (P44-B1b). Balls all off the same figure need none, so their hole is still played. A
    // stored 0 inside the card is the "pars only" marker of a gross round, and a net round on it is
    // refused upstream (`roundCardStatus`), so it is left as it was.
    if (h >= strokeIndex.length && playing.some((p) => p !== low)) {
      out.push(null);
      continue;
    }
    if (aOn.kind === "pending" || bOn.kind === "pending") {
      out.push(null);
      continue;
    }
    const a = sideScore(sideA, h);
    const b = sideScore(sideB, h);
    if (a < b) out.push("A");
    else if (b < a) out.push("B");
    else out.push("H");
  }
  return out;
}

/*
 * `teamMatchHoles` stood here: it compared two sides' net better balls, each
 * player having received their full allowance, and it was the only way a team
 * match was decided. That is the net-MEDAL method — right for a better-ball
 * medal, wrong for a match, and both went through it. `matchHolesOffTheLow`
 * above replaced it at both call sites and it was left reachable from nothing,
 * which `domain-is-reachable` correctly refused. The old comparison survives
 * as the control inside `match-off-the-low.test.ts`, written out there so the
 * divergence is demonstrated rather than remembered.
 */

/**
 * A handicap allowance as somebody typed it: a whole percentage, 1 to 100.
 *
 * ZERO IS NOT AN ALLOWANCE HERE. A stored zero means "the committee has said
 * nothing", and the round then plays the format's recommended figure — so a
 * typed 0 saved, closed the panel, and changed nothing. A side playing off
 * scratch is real golf, and it is the round's result calculation that says so
 * (Gross), which is where the refusal sends them.
 *
 * Going back to the recommendation is its own button, and still sends zero.
 */
export function typedAllowance(text: string): { ok: true; percent: number } | { ok: false; error: string } {
  const typed = text.trim();
  const digitsOnly = typed !== "" && [...typed].every((ch) => ch >= "0" && ch <= "9");
  const percent = digitsOnly ? Number(typed) : Number.NaN;
  if (percent === 0) {
    return { ok: false, error: "0% is playing off scratch — set this round's result calculation to Gross for that. An allowance is 1 to 100." };
  }
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
    return { ok: false, error: "Enter the allowance as a whole percentage from 1 to 100." };
  }
  return { ok: true, percent };
}
