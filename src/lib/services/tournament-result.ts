import { hasLeftTheField } from "../domain/left-the-field";
import "server-only";
import { playedOnBy } from "./courses";
import { prisma } from "../db";
import { sideNamesOf } from "./side-names";
import type { EventState } from "./tournament";
import { parseStrokeCards, playingStages, roundWaitsFor } from "./tournament";
import { tournamentResult, CONCEDED, type OutingLine, type RoundOutcome } from "../domain/tournament-result";
import { roundLabel } from "../domain/round-label";
import { isManualFormat, needsTeams, boardKind, stablefordTableFor } from "../formats";
import { pointsTableOf } from "../domain/points-table";
import { skinsRoundClosed } from "../domain/skins";
import { skinsBoard, nassauBoard } from "./points-standings";
import { roundUnit, holesToWinRound } from "../domain/round-unit";
import { compareTeamRows, weekBasis } from "../domain/week-basis";
import { isHeadToHead } from "../stage-types";
import { resolveMatch, sideThatConceded, storedMatchIsOver } from "../domain/match";
import { aggregateStroke } from "../domain/stroke-agg";
import { holeStrokesReceived, stablefordPointsForHole, modifiedStablefordForHole, allocationHoles } from "../domain";
import { holesPlayed } from "../domain/handicap";
import { roundCard } from "./course-resolution";
import { teamStandings } from "./teams";
import { cardsOnBoard, onBoard } from "../domain/board-hold";
import { countbackCardOn, countbackCompare, countbackOnBoard, netCountbackMethodFor, type RankingBasis } from "../domain/stroke-countback";
import { standingsUnit } from "../format-chain";
import { roundStandsAlone, firstOnCountback, placesOnCountback } from "../domain/round-competition";
import { boardRulesFor } from "../domain/board-rules";

/**
 * WHAT HAPPENED, ROUND BY ROUND — the day's result for any kind of play.
 *
 * The domain half (`domain/tournament-result.ts`) knows how to word a result;
 * this is the half that finds one. Every round is asked in ITS OWN terms: a
 * medal by its cards, a match by its holes, a round scored by hand by what the
 * committee posted. Nothing here adds them together — see the note on
 * `tournamentResult` for why a combined ranking would be an invented result.
 *
 * ROUND BY ROUND RATHER THAN EVENT-WIDE, which is the whole difficulty. The
 * event's `strokeStandings` sums every stroke round together, so on a day with
 * two of them it cannot say who won either. This aggregates each round's own
 * cards against that round's own course card and hole count.
 */

export async function resultLinesFor(state: EventState): Promise<OutingLine[]> {
  return tournamentResult((await roundOutcomesFor(state)).map((r) => r.outcome));
}

/**
 * THE SAME ROUNDS, BEFORE THEY ARE WORDED — each playing round's outcome with
 * its winners and their score, beside the round it belongs to. For a reader
 * that needs the figure itself rather than the sentence: the final report's
 * "each round" table and its best round (2026-10-21), which must name the
 * round winner the board names, from this one reader.
 */
export async function roundOutcomesFor(state: EventState): Promise<Array<{ stageId: string; outcome: RoundOutcome }>> {
  const stages = playingStages(state.stages);
  if (stages.length === 0) return [];

  const [cardRows, courses, teamNameOf] = await Promise.all([
    prisma.scorecard.findMany({
      where: { eventId: state.event.id },
      select: { playerId: true, stageId: true, strokes: true, pickUpMarks: true, status: true },
    }),
    prisma.course.findMany({
      where: { ...playedOnBy(state.event.id) },
      select: { id: true, name: true, city: true, pars: true, yards: true, strokeIndex: true },
    }),
    sideNamesOf(
      state.event.id,
      state.matches.flatMap((m) => [m.teamAId, m.teamBId]),
    ),
  ]);

  const nameOf = new Map(state.players.map((p) => [p.id, p.name]));
  /**
   * A TEAM MATCH LEAVES ITS PLAYER COLUMNS EMPTY (four-ball, foursomes, a cup's
   * matches), so its sides are named the way the match card names them
   * (`matchCardFor`): by the team's own name, which for a pair is the pair's
   * names ("Third & Fourth").
   */
  const sideOf = (m: { playerAId: string | null; playerBId: string | null; teamAId: string; teamBId: string }, side: "A" | "B") => {
    const playerId = (side === "A" ? m.playerAId : m.playerBId) ?? "";
    const teamId = side === "A" ? m.teamAId : m.teamBId;
    return { id: playerId || teamId, name: nameOf.get(playerId) ?? teamNameOf.get(teamId) };
  };

  /**
   * EACH ROUND'S OWN CARD, KEYED BY ROUND — and read by round id below rather
   * than closed over, which `audit-guards` insists on for every scoring path.
   * The guard is right about the shape even where the call is per stage: a
   * `courseFor` that ignores its argument is the exact form of the bug that
   * scored a two-course tournament's second round against the first round's
   * par and stroke index.
   */
  const cardByStage = new Map(
    stages.map((stage) => {
      const card = roundCard(stage, state.event, courses.find((c) => c.id === (stage.courseId ?? "")) ?? null);
      return [stage.id, { pars: card.pars, holeDifficulty: card.strokeIndex }] as const;
    }),
  );
  const courseFor = (stageId: string) =>
    cardByStage.get(stageId) ?? { pars: [], holeDifficulty: [] };
  /**
   * A TEAM ROUND'S CARDS ARE NOT IN `Scorecard`.
   *
   * A side files `TeamScorecard` — one row per side for a shared ball, one per
   * player for a four-ball — so reading the individual table for a team round
   * finds nothing and reports a finished foursomes as "Not settled yet". Seen
   * on the seeded club's four-ball: two rounds played, both reported as
   * outstanding, which is worse than saying nothing at all.
   *
   * `teamStandings` is the reader the organizer's own team board uses, so the
   * side named here is the side named there.
   */
  const teamRows = new Map<string, Awaited<ReturnType<typeof teamStandings>>>();
  for (const stage of stages.filter((s) => needsTeams(s.format))) {
    const card = cardByStage.get(stage.id) ?? { pars: [], holeDifficulty: [] };
    teamRows.set(
      stage.id,
      await teamStandings(
        state.event.id,
        stage.id,
        stage.format,
        card.pars,
        card.holeDifficulty,
        stage.scoringBasis ?? "net",
        stage.handicapAllowance,
        stage.allowanceWeights,
        stage.countBest,
      ),
    );
  }

  /**
   * THE TWO ROUNDS WHOSE RESULT IS NOT A SCORE.
   *
   * A skins round pays holes and a Nassau is three bets — `positionsExist`
   * says so — and both fell through to the stroke branch below. A skins night
   * was therefore reported as the lowest NET card, naming a player who had won
   * no skins at all, and a Nassau (which files no cards) came out as "Not
   * settled yet" over eight decided matches.
   *
   * Read off the seeded festival on 2026-09-20: round 2 said "Greta · 57 net"
   * while the skins board said Bernadette, six skins.
   *
   * Prefetched here for the same reason the team rows above are: the outcome
   * map is synchronous, and a reader that cannot await cannot ask.
   */
  const skinsByStage = new Map<string, Awaited<ReturnType<typeof skinsBoard>>>();
  const nassauByStage = new Map<string, Awaited<ReturnType<typeof nassauBoard>>>();
  for (const stage of stages) {
    const kind = boardKind(stage.format);
    const card = cardByStage.get(stage.id) ?? { pars: [], holeDifficulty: [] };
    if (kind === "skins") {
      skinsByStage.set(
        stage.id,
        await skinsBoard(
          state.event.id,
          stage.id,
          holesPlayed(stage.holes),
          stage.scoringBasis !== "gross",
          card.holeDifficulty,
        ),
      );
    } else if (kind === "nassau") {
      nassauByStage.set(stage.id, await nassauBoard(state.event.id, stage.id));
    }
  }

  // The rounds the board adds into one total, and how this event counts back a
  // net card: both the board's own answers, read once for every round below.
  // Less any rained off: 36 holes cut to 18 leave one round, which is no leg (`roundsOfTheCompetition`).
  // The OVERALL's rounds, whichever round's table the state was handed in on: one round's line may not depend on the view.
  const overall = state.overallTable();
  const summedIds = (overall?.table ?? state).competitionRounds.map((s) => s.id);
  // Where the total is one round, its play-off is that round's: the line names the winner the board places first.
  const wonPlayoff = summedIds.length === 1 ? overall?.firstPlaces?.find((p) => p.groupId === "")?.playoff?.winner.id : undefined;
  // The line follows the board in every event, old or new, so it reads the rules the board reads (`boardRulesFor`).
  const rules = boardRulesFor(state.event);
  const netCountback = netCountbackMethodFor(state.event.createdAt);

  const outcomes: RoundOutcome[] = stages.map((stage) => {
    const label = roundLabel(state.stages, stage.id) || stage.description || stage.type;
    // A round that is over and that nobody played has no result to wait for: a finished event's rained-off last round read
    // "Not settled yet" on the report that went to the members.
    const over = stage.closedAt != null || state.event.status === "completed";
    const nothing = { kind: "pending" as const, label, ...(over ? { note: "Not played" } : {}) };

    /**
     * A FORMAT THE APP DOES NOT SCORE IS NOT A HOLE IN THE RESULT. The
     * committee decides it, and what they posted is the result — the same rule
     * `standingRows` applies by returning [] rather than guessing. Nothing is
     * stored for that yet, so the line says where the answer lives.
     */
    if (isManualFormat(stage.format)) {
      return { kind: "manual", label, note: "" };
    }

    // Nobody has won a round whose scores cannot be worked out, and its line says why as its board does.
    const waits = roundWaitsFor(state, stage);
    if (waits) return { kind: "pending", label, note: waits };

    if (isHeadToHead(stage.type)) {
      const played = state.matches
        .filter((m) => m.stageId === stage.id)
        // A match result in dispute is held, as it is on the board.
        .map(onBoard)
        .map((m) => {
          let holes: ("A" | "B" | "H" | null)[] = [];
          try {
            holes = JSON.parse(m.holes);
          } catch {
            holes = [];
          }
          // Read from the hole its group went off, as the match table reads it.
          const result = resolveMatch(holes, m.startHole);
          // A CONCESSION IS THE RESULT (Rule 3.2b(1); 12 Dec 2026): the line asked the holes alone, so a match
          // conceded on the 14th was "pending" for ever, and one conceded after the last hole named the player
          // who gave it up, over a table that had given it to the other.
          const conceded = sideThatConceded(m);
          const winner = conceded === "A" ? "B" : conceded === "B" ? "A" : result.winner;
          return { match: m, result, conceded, winner, over: storedMatchIsOver(m, m.startHole) };
        })
        // ARRANGED IS NOT HAPPENED: a match drawn and not begun has no holes and
        // `resolveMatch([]).complete` is true, "halved". `storedMatchIsOver` also
        // asks whether a hole was played, or the match conceded.
        .filter((m) => m.over);
      if (played.length === 0) return { kind: "pending", label };
      /**
       * ONE MATCH IS A MATCH; SEVERAL ARE A ROUND OF THEM. A single match
       * reads as a margin ("3&2"), which is the only way golf states one. A
       * round robin's dozen cannot be one sentence, so it is reported by who
       * won most — and `wins` is the unit, so nobody reads it as a score.
       */
      if (played.length === 1) {
        const { match, result, conceded, winner } = played[0];
        const a = sideOf(match, "A").name ?? "Side A";
        const b = sideOf(match, "B").name ?? "Side B";
        if (winner === "H" || !winner) {
          return { kind: "match", label, winner: a, loser: b, margin: "halved" };
        }
        const margin = conceded ? CONCEDED : marginOf(result.lead, result.remaining);
        return winner === "A"
          ? { kind: "match", label, winner: a, loser: b, margin }
          : { kind: "match", label, winner: b, loser: a, margin };
      }
      const wins = new Map<string, number>();
      const winnerNames = new Map<string, string>();
      for (const { match, winner } of played) {
        const side = winner === "A" ? sideOf(match, "A") : winner === "B" ? sideOf(match, "B") : null;
        if (side?.id) {
          wins.set(side.id, (wins.get(side.id) ?? 0) + 1);
          if (side.name) winnerNames.set(side.id, side.name);
        }
      }
      const most = Math.max(0, ...wins.values());
      if (most === 0) return { kind: "pending", label, note: "Every match halved" };
      const winners = [...wins.entries()]
        .filter(([, n]) => n === most)
        .map(([id]) => ({ name: winnerNames.get(id) ?? "—", score: String(most) }));
      return { kind: "stroke", label, winners, unit: most === 1 ? "win" : "wins" };
    }

    /**
     * A SKINS ROUND IS WON BY WHOEVER TOOK THE MOST HOLES, and a hole must be
     * won outright. Reported in skins, so nobody reads the number as a score.
     */
    const skins = skinsByStage.get(stage.id);
    if (skins) {
      const won = skins.outcome.standings.filter((s) => s.skins > 0);
      if (won.length === 0) {
        return {
          kind: "pending",
          label,
          note: skins.outcome.holes.length > 0 ? "Every hole carried" : "",
        };
      }
      const most = Math.max(...won.map((s) => s.skins));
      return {
        kind: "stroke",
        label,
        winners: won
          .filter((s) => s.skins === most)
          .map((s) => ({ name: skins.nameById[s.playerId] ?? "—", score: String(most) })),
        unit: most === 1 ? "skin" : "skins",
      };
    }

    /**
     * A NASSAU IS THREE BETS PER MATCH, so the round's line is who took the
     * most of them. Counted per decided segment rather than per match: a
     * player who loses the eighteen and wins both nines is up on the day, and
     * saying they lost would be the wrong way round.
     */
    const nassau = nassauByStage.get(stage.id);
    if (nassau) {
      const bets = new Map<string, number>();
      for (const row of nassau) {
        for (const seg of row.outcome.segments) {
          const w = seg.result?.complete ? seg.result.winner : null;
          if (w !== "A" && w !== "B") continue;
          const name = w === "A" ? row.aName : row.bName;
          bets.set(name, (bets.get(name) ?? 0) + 1);
        }
      }
      if (bets.size === 0) {
        // "Side game", never "bet", on every screen (Ajay, 2026-10-21). A
        // Nassau's three are its GAMES: the front nine, the back and the match.
        return { kind: "pending", label, note: nassau.length > 0 ? "Every game halved" : "" };
      }
      const most = Math.max(...bets.values());
      return {
        kind: "stroke",
        label,
        winners: [...bets.entries()]
          .filter(([, n]) => n === most)
          .map(([name]) => ({ name, score: String(most) })),
        unit: most === 1 ? "game" : "games",
      };
    }

    /**
     * A ROUND PLAYED BY SIDES, reported as the side that won it — from the
     * same reader the organizer's team board uses.
     */
    if (needsTeams(stage.format)) {
      const unit = roundUnit(stage);
      const begun = (teamRows.get(stage.id) ?? []).filter((t) => t.played > 0);
      // The stroke path's rule, for sides: a side part-way round can still
      // change the result, so nobody has won it yet (2026-10-08). A best-two
      // side a ball short at the last is part-way too (`cardIn`, 12 Dec 2026):
      // counted on the holes it had begun, it was "in", then dropped below for
      // the hole it was short at, and the line named the side behind it.
      if (begun.length === 0) return nothing;
      const sidesOut = begun.filter((t) => !t.cardIn).length;
      if (sidesOut > 0 && !stage.closedAt && state.event.status !== "completed") {
        return { kind: "pending", label, note: `${sidesOut} ${sidesOut === 1 ? "side" : "sides"} still on the course` };
      }
      /**
       * WHO MAY WIN IS WHO THE BOARD RANKS (12 Dec 2026), never a count of holes made here. On standard Stableford a
       * hole nobody on the side holed out is 0 points and the card stands (Rule 21.1b): this asked every hole of
       * every round, so a side on 38 with a pick-up was left off and the 36 named under a board with the 38 1st. On
       * strokes a side with a hole it has no score on has no score for the round (Rule 3.3c), and is not ranked.
       * Best by the board's own order, so a side that counted fewer balls is read against its own par, not raw.
       */
      const played = begun.filter((t) => t.ranked !== false);
      if (played.length === 0) return { kind: "pending", label };
      const order = weekBasis(stage.scoringBasis, stage.format);
      const value = (t: (typeof played)[number]) =>
        unit.higherWins ? t.points : unit.label === "gross" ? t.gross : t.net;
      const best = played.reduce((a, b) => (compareTeamRows(order, b, a, rules) < 0 ? b : a));
      const levelSides = played.filter((t) => compareTeamRows(order, t, best, rules) === 0);
      // FC1 for sides: a round that is its own competition names the sides the
      // team board places first, read off the board's own place (`teamStandings`
      // counts a side's card back); a leg shares, as an individual one does.
      const sideWinners = roundStandsAlone(stage.id, summedIds, state.event)
        ? firstOnCountback(levelSides, (a, b) => (a.place ?? Infinity) - (b.place ?? Infinity))
        : levelSides;
      return {
        kind: "team",
        label,
        winners: sideWinners.map((t) => ({ name: t.name, score: `${value(t)} ${unit.label}` })),
        unofficial: !stage.closedAt && state.event.status !== "completed",
      };
    }

    /**
     * A ROUND SCORED BY CARDS, aggregated over ITS OWN course and hole count.
     * A two-course day scored round two against round one's par and stroke
     * index for a year — see `courseForRound`, which exists for exactly that.
     */
    const holes = holesPlayed(stage.holes);
    // A card held in dispute is not a result yet — the same rule as the live
    // board (`cardsOnBoard`, domain/board-hold.ts).
    const cards = parseStrokeCards(cardsOnBoard(cardRows.filter((c) => c.stageId === stage.id)));
    if (cards.length === 0) return state.roundsWithResults.has(stage.id) ? { kind: "pending", label } : nothing;

    const agg = aggregateStroke(cards, {
      courseFor,
      handicapFor: (playerId) => state.strokeHandicapFor(playerId, stage.id),
      holeStrokesReceived,
      // The table THIS round is scored on, as the board's: a Modified round named its winner on the standard table here.
      stablefordPointsForHole: stablefordTableFor(() => stage.format, stablefordPointsForHole, modifiedStablefordForHole),
      allocationHoles,
      // A hole picked up scores as one whatever its figure (`pickedUpPoints`), as on the board.
      unholed: () => ({ table: pointsTableOf(stage.scoringBasis, stage.format), closed: skinsRoundClosed(stage, state.event) }),
    });

    /**
     * NOBODY HAS WON A ROUND SOMEBODY IS STILL PLAYING (2026-10-08).
     *
     * The first complete card was named the round's winner and the round
     * counted "settled": a 36-hole medal's player board read "Round 2 · Ann ·
     * 71 net" and "2 rounds · all settled" with Bea nine holes into round 2,
     * free to shoot 65. A card that has begun and not finished means the
     * result can still change, so the round waits — until those cards are in,
     * or the committee closes the round and settles it on what was returned.
     */
    // A withdrawn (or disqualified) player's card is as far as it will get;
    // nobody waits on it.
    const withdrawn = new Set(
      state.players.filter((p) => hasLeftTheField(p.status)).map((p) => p.id),
    );
    const stillOut = [...agg.entries()].filter(
      ([playerId, row]) => row.thru > 0 && row.thru < holes && !withdrawn.has(playerId),
    ).length;
    if (stillOut > 0 && !stage.closedAt) {
      return { kind: "pending", label, note: `${stillOut} still on the course` };
    }

    const unit = roundUnit(stage);
    const basis = (stage.scoringBasis ?? "net").toLowerCase();
    const toWin = holesToWinRound(stage);
    const scored = [...agg.entries()]
      // On strokes (and Modified Stableford) only a complete card can win a
      // round: a fourteen-hole card is not a score beside an eighteen-hole one
      // (Rule 3.3c). On standard Stableford a blank hole scores zero and the
      // card stands (Rule 21.1b), so a short card is ranked on what it holds,
      // as the board ranks it (B65).
      .filter(([, row]) => row.thru >= toWin)
      // A withdrawn or disqualified player is no contender: the board lists
      // them at its foot, unplaced, whatever their card holds (B65, F2).
      .filter(([playerId]) => !withdrawn.has(playerId))
      .map(([playerId, row]) => ({
        playerId,
        value: unit.higherWins
          ? row.points
          : basis === "gross"
            ? row.gross
            : row.gross - handicapOf(state, playerId, stage.id),
      }));
    if (scored.length === 0) return [...agg.values()].some((row) => row.thru > 0) ? { kind: "pending", label } : nothing;

    // Points: most wins. Strokes: fewest. The unit decides, so a Stableford
    // round filed as "net" cannot be won by the lowest score.
    const best = unit.higherWins
      ? Math.max(...scored.map((s) => s.value))
      : Math.min(...scored.map((s) => s.value));
    const level = scored.filter((s) => s.value === best);
    /**
     * THE BOARD'S WINNER, NOT EVERY LEVEL CARD (FC1, the Golf Pro's ruling of
     * 8 Dec 2026). Asked AFTER who may win (above, #1467): among the cards that
     * may, a round that is a competition in its own right is decided by its
     * Terms, the board's countback, so two level cards it separates give ONE
     * winner. It named both, "Tied", under a board that placed one 1st.
     *
     * The countback is the board's own, never a copy: the card built by
     * `countbackCardOn` off this round's holes (net by fractions of the playing
     * handicap the round gave, par strokes and all, in an event made from
     * 2026-11-09), compared by `countbackCompare` over this round's holes. A
     * LEG of a medal is added to another round and awards nothing, so its level
     * cards stay shared and nobody counts them back (`roundStandsAlone`). A tie
     * the countback cannot break is shared too, whatever order the cards are in.
     */
    const rankingBasis: RankingBasis = unit.higherWins ? "stableford" : basis === "gross" ? "gross" : "net";
    const countbackCard = (playerId: string) =>
      countbackCardOn(playerId, agg.get(playerId)?.holesByStage.get(stage.id), rankingBasis, netCountback);
    // And the cards read as the board reads them (`countbackOnBoard`, 9 Dec 2026): a pick-up is 0 points on a
    // standard Stableford round once it is closed or the event completed, so a back-nine pick-up the board
    // counts back is counted back here too, never "Tied" beside one player placed 1st.
    const cbOn = countbackOnBoard({
      basis: rankingBasis,
      modified: standingsUnit(stage.format, stage.scoringBasis ?? "") === "modified Stableford points",
      cardsReturned: stage.closedAt != null || state.event.status === "completed",
      rules,
    });
    const settled = wonPlayoff && stage.id === summedIds[0] ? level.filter((s) => s.playerId === wonPlayoff) : [];
    const decided = settled.length > 0 ? settled : roundStandsAlone(stage.id, summedIds, state.event)
      ? placesOnCountback(
          level,
          () => true,
          (a, b) => countbackCompare(countbackCard(a.playerId), countbackCard(b.playerId), holes, cbOn),
          rules,
        )
          .filter((p) => p.place === 1)
          .map((p) => p.row)
      : level;
    const winners = decided.map((s) => ({ name: nameOf.get(s.playerId) ?? "—", score: String(best) }));

    // A round played by sides is reported as sides won it — the card above is
    // still one player's, so the name is theirs; the kind is what stops a
    // screen ranking a team round as an individual one.
    // All in is not official until the committee closes the round, or
    // completes the tournament (2026-10-08) — see `OutingLine.unofficial`.
    const unofficial = !stage.closedAt && state.event.status !== "completed";
    return needsTeams(stage.format)
      ? { kind: "team", label, winners, unofficial }
      : { kind: "stroke", label, winners, unit: unit.label, unofficial };
  });

  return outcomes.map((outcome, i) => ({ stageId: stages[i].id, outcome }));
}

/** The handicap this player played that round off, as the state resolved it. */
function handicapOf(state: EventState, playerId: string, stageId: string): number {
  return state.strokeHandicapFor(playerId, stageId);
}

/**
 * "3&2", "1 up", "2 holes" — how golf states a margin.
 *
 * A match closed out reads as the lead and the holes that were never played;
 * one that went the distance is stated in holes.
 */
function marginOf(lead: number, remaining: number): string {
  const up = Math.abs(lead);
  if (remaining > 0) return `${up}&${remaining}`;
  return up === 1 ? "1 up" : `${up} up`;
}
