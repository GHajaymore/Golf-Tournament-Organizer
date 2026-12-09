import "server-only";
import { prisma } from "../db";
import { loadEventState, playingStages, roundRobinStages, settingsOf } from "./tournament";
import { allowsAutoConfirm } from "../tournament-settings";
import { matchIsOver, resolveMatch } from "../domain/match";
import { heldFromBoard, onBoard } from "../domain/board-hold";
import { cutHasBeenMade } from "../domain/cut-ready";
import { roundLabel } from "../domain/round-label";
import {
  parseSingleMatchRule,
  resolveSingleMatch,
  standingHeldBy,
  type FeedingRound,
  describeSingleMatchRule,
  type SingleMatchResolution,
  type SingleMatchRule,
} from "../domain/single-match";

/**
 * A Single Match Stage, resolved against the tournament as it stands.
 *
 * The pairing is worked out here rather than stored, so a corrected score
 * upstream changes who plays. See the domain module for why.
 */
export interface SingleMatchView {
  stageId: string;
  rule: SingleMatchRule | null;
  /** The rule in words, for the round header. */
  ruleLabel: string;
  resolution: SingleMatchResolution;
  /** Names for the resolved pair, when there is one. */
  aName: string;
  bName: string;
  /** The match row, once created. */
  matchId: string | null;
  /** True when the pairing is known and no match exists for it yet. */
  canCreate: boolean;
  /** True when a match exists but the rule now resolves to different players. */
  stale: boolean;
  /**
   * The other rounds and the field, for the picker's dropdowns.
   *
   * Carried here rather than threaded through the round-card component tree:
   * the view already had to load both to resolve the rule, and a second query
   * two components away is how the picker would come to offer a round that no
   * longer exists.
   */
  rounds: Array<{ id: string; label: string }>;
  players: Array<{ id: string; name: string }>;
}

/**
 * The winner of an earlier round.
 *
 * A Single Match Stage or a bracket has one obvious winner. A Round Robin
 * round does not — "the winner of round 2" there means whoever came top of
 * that round's own matches, which is what a committee means when they say it.
 * Read from the matches of that stage alone, never from the tournament total.
 */
function winnerOfStageFrom(
  matches: Array<{ stageId: string; playerAId: string; playerBId: string; holes: string; forfeitedBy?: string | null }>,
): (stageId: string) => string | null {
  return (stageId: string) => {
    const own = matches.filter((m) => m.stageId === stageId);
    if (own.length === 0) return null;

    const wins = new Map<string, number>();
    for (const m of own) {
      // A forfeit decides the match, the same as it does everywhere else.
      if (m.forfeitedBy) {
        const winner = m.forfeitedBy === m.playerAId ? m.playerBId : m.playerAId;
        if (winner) wins.set(winner, (wins.get(winner) ?? 0) + 1);
        continue;
      }
      let holes: (string | null)[] = [];
      try {
        holes = JSON.parse(m.holes) as (string | null)[];
      } catch {
        return null;
      }
      // A round with an unfinished match has no winner yet — saying otherwise
      // would put somebody in a final on the strength of a half-played round.
      // `matchIsOver`, not `resolveMatch(...).complete`: an empty card (the
      // column's default, and a result held in dispute) is complete and halved
      // to `resolveMatch`, and was skipped as a halve instead of holding the
      // round open.
      if (!matchIsOver(holes as never)) return null;
      const r = resolveMatch(holes as never);
      if (r.winner === "H") continue;
      const winner = r.winner === "A" ? m.playerAId : m.playerBId;
      if (winner) wins.set(winner, (wins.get(winner) ?? 0) + 1);
    }

    const ranked = [...wins.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (ranked.length === 0) return null;
    // A shared lead is not a winner. Two players level at the top of a round
    // is exactly the case a committee has to settle themselves.
    if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) return null;
    return ranked[0][0];
  };
}

export async function singleMatchFor(eventId: string, stageId: string): Promise<SingleMatchView | null> {
  const [state, stage, matches] = await Promise.all([
    loadEventState(eventId),
    prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { id: true, singleMatchRule: true } }),
    prisma.match.findMany({
      where: { eventId },
      select: { id: true, stageId: true, playerAId: true, playerBId: true, holes: true, forfeitedBy: true, scoreStatus: true },
    }),
  ]);
  if (!state || !stage) return null;

  const rule = parseSingleMatchRule(stage.singleMatchRule);

  /**
   * WHETHER THE STANDING IS FINAL (Golf Pro ruling 1, 8 Dec 2026) — asked of
   * the rounds before this one whose results the standing reads: the board's
   * card rounds (`strokeRounds`) for a stroke standing, the round robins for a
   * match-points one. Only a seed rule reads it, so nothing is loaded for the
   * others. The field's cards only, as the cut counts them: a withdrawn or
   * disqualified player's card is on the record and nobody's result.
   */
  let standingHeld = "";
  if (rule?.kind === "seeds") {
    const at = state.stages.find((s) => s.id === stageId)?.position ?? Number.POSITIVE_INFINITY;
    const feeding = (state.isStroke ? state.strokeRounds : roundRobinStages(state.stages)).filter((s) => s.position < at);
    const field = new Set(state.confirmed.map((p) => p.id));
    const cards = state.isStroke
      ? await prisma.scorecard.findMany({
          where: { eventId, stageId: { in: feeding.map((s) => s.id) } },
          select: { stageId: true, playerId: true, status: true, strokes: true },
        })
      : [];
    /**
     * EACH ROUND'S OWN FIELD, for who is unaccounted for in it (Golf Pro
     * follow-up "no card row", 8 Dec 2026): the confirmed field — or, once
     * the cut into the round has been made (`cutHasBeenMade`, the one answer),
     * those who made it, who are the ones holding a card for it — less anybody
     * out on that week. A player who missed the cut never holds the final.
     */
    const played = [...playingStages(state.stages)].sort((a, b) => a.position - b.position);
    const fieldOf = (s: (typeof feeding)[number], own: ReadonlyArray<{ playerId: string }>): string[] => {
      const i = played.findIndex((r) => r.id === s.id);
      const cutInto = cutHasBeenMade(s, i > 0 ? played[i - 1] : undefined);
      const holders = new Set(own.map((c) => c.playerId));
      const out = state.outOn(s.id);
      return [...field].filter((id) => (!cutInto || holders.has(id)) && !out.has(id));
    };
    const rounds: FeedingRound[] = feeding.map((s) => {
      const label = roundLabel(state.stages, s.id) || "the round before";
      const closed = !!s.closedAt;
      const own = cards.filter((c) => c.stageId === s.id && field.has(c.playerId));
      return state.isStroke
        ? { label, closed, kind: "cards", fieldIds: fieldOf(s, own), cards: own }
        : {
            label,
            closed,
            kind: "matches",
            matches: matches
              .filter((m) => m.stageId === s.id)
              .map((m) => ({ ...onBoard(m), disputed: heldFromBoard(m.scoreStatus) })),
          };
    });
    standingHeld = standingHeldBy(rounds, !allowsAutoConfirm(settingsOf(state.event)));
  }
  const nameOf = (id: string) => state.confirmed.find((p) => p.id === id)?.name ?? "Unknown";
  const roundLabelOf = (id: string) => roundLabel(state.stages, id) || "an earlier round";

  const resolution = resolveSingleMatch(rule, {
    // Only players who hold a POSITION can be seeded — a standing built on
    // nobody having played is not a standing, and neither is one built on a
    // card that stopped short. Seeding a play-off off a rank of 0 would put
    // the unranked at the top of the list.
    //
    // Each with the PLACE the board prints (`rank`: 1, 2, 2, 4), never a
    // position in this list and never a second ranking of our own: two players
    // the event's tie rule left level share a place, and the domain refuses to
    // seat one of them by list order (FC2).
    standing: state.isStroke
      ? state.strokeStandings
          .filter((s) => s.ranked)
          .map((s) => ({ id: s.player.id, name: s.player.name, place: s.rank }))
      : state.overall
          .filter((r) => r.stats.played > 0)
          .map((r) => ({ id: r.player.id, name: r.player.name, place: r.rank })),
    standingHeld,
    // A result held in dispute decides no round (`onBoard`): it holds the
    // round open, as an unfinished match does, until the Committee rules.
    winnerOfStage: winnerOfStageFrom(matches.map(onBoard)),
    fieldIds: state.confirmed.map((p) => p.id),
  });

  const existing = matches.find((m) => m.stageId === stageId) ?? null;
  const pair = resolution.pairing;
  const stale =
    !!existing &&
    !!pair &&
    !(
      (existing.playerAId === pair.playerAId && existing.playerBId === pair.playerBId) ||
      (existing.playerAId === pair.playerBId && existing.playerBId === pair.playerAId)
    );

  return {
    stageId,
    rule,
    ruleLabel: describeSingleMatchRule(rule, nameOf, roundLabelOf),
    resolution,
    aName: pair ? nameOf(pair.playerAId) : "",
    bName: pair ? nameOf(pair.playerBId) : "",
    matchId: existing?.id ?? null,
    canCreate: !!pair && !existing,
    stale,
    /**
     * Only rounds that are PLAYED can be offered here.
     *
     * This listed every stage, so a cut appeared in the "winner of" picker.
     * Nobody wins a cut — it has no matches — so choosing it produced a rule
     * that reported "Waiting on the earlier rounds" for the life of the
     * tournament, which is exactly the failure a copied rule used to cause,
     * reachable here from the dropdown.
     */
    rounds: playingStages(state.stages).map((s) => ({ id: s.id, label: roundLabel(state.stages, s.id) })),
    players: state.confirmed.map((p) => ({ id: p.id, name: p.name })),
  };
}
