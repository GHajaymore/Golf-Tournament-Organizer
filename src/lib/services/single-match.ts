import "server-only";
import { prisma } from "../db";
import { loadEventState, playingStages, roundRobinStages, settingsOf, standingAfterRound } from "./tournament";
import { allowsAutoConfirm } from "../tournament-settings";
import { matchIsOver, resolveMatch } from "../domain/match";
import { withMatchStarts } from "./match-start";
import { onBoard } from "../domain/board-hold";
import { isFinished } from "@/lib/domain/lifecycle-state";
import { qualifyingRoundOf } from "../domain/qualifying-round";
import { roundLabel } from "../domain/round-label";
import { decideWhichWords } from "../domain/card-write";
import { matchWordOf } from "../domain/title-match";
import { OLD_PAIR_READ, OLD_PAIR_SENT } from "./drawn-again";
import {
  cardRoundFeeding,
  drawnMatch,
  matchHasBegun,
  parseSingleMatchRule,
  resolveSingleMatch,
  standingHeldBy,
  storedResult,
  type DrawnMatch,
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
  /**
   * What to say of the match already made, when it is no longer the one the
   * rule gives (`drawnMatch`). Null when it is, and when none is made.
   */
  drawn: DrawnMatch | null;
  /**
   * What phones sent for a pair this match no longer has (`drawn-again.ts`), oldest first, since somebody at the club last
   * said Got it (`dismissOldPairNotice`); and, said once under the last line, that the club decides which match counts.
   */
  sentForAnOldPair: { lines: string[]; tail: string | null };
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
  matches: Array<{ stageId: string; playerAId: string; playerBId: string; holes: string; forfeitedBy?: string | null; startHole: number }>,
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
      if (!matchIsOver(holes as never, m.startHole)) return null;
      const r = resolveMatch(holes as never, m.startHole);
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
  const [state, stage, rows] = await Promise.all([
    loadEventState(eventId),
    prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { id: true, type: true, singleMatchRule: true } }),
    prisma.match.findMany({
      where: { eventId },
      select: { id: true, stageId: true, round: true, drawnFrom: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, holes: true, forfeitedBy: true, scoreStatus: true },
    }),
  ]);
  if (!state || !stage) return null;
  // Each with the hole it is read from, so a match off the 10th is over here when it is over on the board.
  const matches = await withMatchStarts(eventId, state.event, state.stages, rows);

  const rule = parseSingleMatchRule(stage.singleMatchRule);

  /**
   * WHICH STANDING A SEED RULE READS: the one after the last round the field
   * played before this one, in that round's own unit (`qualifyingRoundOf`, the
   * knockout's rule too): its cards, as they stood after it
   * (`standingAfterRound`), or its match table. It was the tournament's format
   * and whatever round the board had moved to, and the board moves to the final
   * itself on the day of the final.
   */
  const at = state.stages.find((s) => s.id === stageId)?.position ?? Number.POSITIVE_INFINITY;
  const played = [...playingStages(state.stages)].sort((a, b) => a.position - b.position);
  const qualifier = rule?.kind === "seeds" ? qualifyingRoundOf(played.filter((s) => s.position < at)) : null;
  const onCards = qualifier?.onCards ?? state.isStroke;
  const standing = (qualifier && onCards ? await standingAfterRound(eventId, qualifier.round.id) : null) ?? state;

  /**
   * WHETHER THE STANDING IS FINAL (Golf Pro ruling 1, 8 Dec 2026) — asked of
   * the rounds before this one whose results the standing reads: its card
   * rounds (`strokeRounds`) for a stroke standing, the round robins for a
   * match-points one. Only a seed rule reads it, so nothing is loaded for the
   * others. A card round is read as the standing reads it, cards kept on a
   * match included (`cardRoundFeeding`), and the field's only.
   */
  let standingHeld = "";
  if (rule?.kind === "seeds") {
    const feeding = (onCards ? standing.strokeRounds : roundRobinStages(state.stages)).filter((s) => s.position < at);
    const field = new Set(state.confirmed.map((p) => p.id));
    const ids = feeding.map((s) => s.id);
    const [cards, matchCards] = onCards
      ? await Promise.all([
          prisma.scorecard.findMany({
            where: { eventId, stageId: { in: ids } },
            select: { stageId: true, playerId: true, status: true, strokes: true },
          }),
          prisma.matchScorecard.findMany({
            where: { eventId, match: { stageId: { in: ids } } },
            select: { matchId: true, slot: true, strokes: true },
          }),
        ])
      : [[], []];
    /**
     * EACH ROUND'S OWN FIELD, for who is unaccounted for in it (Golf Pro
     * follow-up "no card row", 8 Dec 2026): the confirmed field — or, once
     * the cut into the round has been made (`cutFieldOf`, the one answer),
     * those who made it, who are the ones holding a card for it — less anybody
     * out on that week. A player who missed the cut never holds the final.
     */
    const fieldOf = (s: (typeof feeding)[number]): string[] => {
      const cut = state.cutField(s.id, "made");
      const out = state.outOn(s.id);
      return [...field].filter((id) => (!cut || cut.has(id)) && !out.has(id));
    };
    const rounds: FeedingRound[] = feeding.map((s) => {
      const label = roundLabel(state.stages, s.id) || "the round before";
      const closed = !!s.closedAt;
      return onCards
        ? cardRoundFeeding({ stageId: s.id, label, closed, fieldIds: fieldOf(s), field, cards, matchCards, matches })
        : { label, closed, kind: "matches", matches: matches.filter((m) => m.stageId === s.id).map(storedResult) };
    });
    standingHeld = standingHeldBy(rounds, !allowsAutoConfirm(settingsOf(state.event)));
  }
  // Everybody who has been in it: a match already made can hold a player who has since withdrawn.
  const nameOf = (id: string) => state.players.find((p) => p.id === id)?.name ?? "Unknown";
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
    standing: onCards
      ? standing.strokeStandings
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
  const onIt = existing ? await prisma.matchScorecard.findMany({ where: { eventId, matchId: existing.id }, select: { strokes: true } }) : [];
  const drawn = drawnMatch(
    existing ? { playerAId: existing.playerAId, playerBId: existing.playerBId, begun: matchHasBegun(existing, onIt), completed: isFinished(state.event.status) } : null,
    rule,
    resolution,
    nameOf,
    state.confirmed.map((p) => p.id),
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
    drawn,
    sentForAnOldPair: existing ? await sentForAnOldPairOf(eventId, existing, stage) : { lines: [], tail: null },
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

/** The notice of `SingleMatchView.sentForAnOldPair`. A match never drawn again has none, and nothing is read for it. */
async function sentForAnOldPairOf(
  eventId: string,
  match: { id: string; round: number; drawnFrom: string },
  stage: { type: string; singleMatchRule: string },
): Promise<SingleMatchView["sentForAnOldPair"]> {
  if (!match.drawnFrom) return { lines: [], tail: null };
  const told = await prisma.auditLog.findMany({
    where: { eventId, matchId: match.id, action: { in: [OLD_PAIR_SENT, OLD_PAIR_READ] } },
    orderBy: { createdAt: "desc" },
    select: { action: true, detail: true },
  });
  const read = told.findIndex((l) => l.action === OLD_PAIR_READ);
  const newestFirst = (read < 0 ? told : told.slice(0, read)).map((l) => l.detail);
  return { lines: [...newestFirst].reverse(), tail: decideWhichWords(newestFirst, matchWordOf(match, stage)) };
}
