import "server-only";
import { prisma } from "../db";
import { needsTeams } from "../formats";
import { oneCardPerSide } from "../domain/team-entry";
import { sidesOfRound } from "../round-allowance";
import { matchIsOver } from "../domain/match";
import { resolveAttendance, tracksPerRound, type AttendanceMode } from "../domain/attendance";
import { settingsOf, type EventState, type HoleResultArr } from "./tournament";

/**
 * WHO A ROUND IS STILL WAITING ON (11 Dec 2026, train 39's T3).
 *
 * One answer, asked by every pot the cards settle: the derived pots and the
 * round's own card (`services/expenses.ts`) and the skins pot
 * (`services/skins-pot.ts`), which kept a second, coarser rule of its own: it
 * waited for a player marked out that week, for one a cut had left behind and
 * for a conceded match, until somebody closed the round.
 */

/**
 * THE PLAYERS A DRAWN ROUND OWES A CARD FROM, where each of them keeps a card
 * of their own, or null where that is not how it is scored. Drawn means played
 * by sides (four-ball, best ball, shamble) or as matches between two players.
 *
 * QS4b, 11 Dec 2026: `roundFieldSize` is null for EVERY format with sides,
 * because the board counts those rounds in sides. Read as "nobody to wait for",
 * it let a two-wave four-ball pay its birdie pot with the afternoon still in
 * the clubhouse. Who keeps a card is `oneCardPerSide`'s question, and who is on
 * the sides is `sidesOfRound`'s.
 *
 * Null, so nobody is waited for by name:
 *   - one card for the side (a shared ball, or the committee's choice on a
 *     gross two-ball round): the partners never hold a card;
 *   - no sides drawn yet;
 *   - a round with FIXTURES, every one of them over and none kept on cards.
 *
 * On a round with fixtures, the players of a match STILL TO FINISH, and of one
 * SOMEBODY HAS A CARD IN. A four-ball match is over as soon as one ball from
 * each side is in, so "every match is over" does not say the partners have
 * returned theirs, and a partner's card still changes a birdie or low-net pot.
 * A match tapped hole by hole to its end, or typed in as a result, has no cards
 * and owes none; nor does a conceded one, whose players may never return one
 * even if one of them had started.
 */
async function playersOwingCardsInTheDraw(
  state: Pick<EventState, "stages" | "matches">,
  eventId: string,
  stageId: string,
  cards: ReadonlyArray<{ stageId: string; playerId: string; strokes: string }>,
): Promise<Set<string> | null> {
  const stage = state.stages.find((s) => s.id === stageId);
  if (!stage) return null;
  if (oneCardPerSide(stage.format, stage.scoreInput, stage.scoringBasis)) return null;
  const teams = needsTeams(stage.format)
    ? await prisma.team.findMany({
        where: { eventId, OR: [{ stageId }, { stageId: null }] },
        select: { id: true, stageId: true, members: { select: { playerId: true } } },
      })
    : [];
  const fixtures = state.matches.filter((m) => m.stageId === stageId);
  const struck = playedOn(stageId, cards);
  // A fixture names its two sides, so they are looked up by id; a round with no
  // fixtures is played by every side in it.
  const membersOf = new Map(teams.map((t) => [t.id, t.members.map((m) => m.playerId)]));
  const side = (playerId: string, teamId: string) => (playerId ? [playerId] : membersOf.get(teamId) ?? []);
  const over = (holes: string, startHole: number) => {
    try {
      return matchIsOver(JSON.parse(holes) as HoleResultArr, startHole);
    } catch {
      return false;
    }
  };
  const owed =
    fixtures.length === 0
      ? sidesOfRound(teams, stageId).flatMap((t) => t.members.map((m) => m.playerId))
      : fixtures
          .filter((m) => !m.forfeitedBy)
          .map((m) => ({ over: over(m.holes, m.startHole), players: [...side(m.playerAId, m.teamAId), ...side(m.playerBId, m.teamBId)] }))
          .filter((m) => !m.over || m.players.some((id) => struck.has(id)))
          .flatMap((m) => m.players);
  return owed.length > 0 ? new Set(owed) : null;
}

/**
 * WHO A ROUND IS STILL WAITING ON A CARD FROM — its field, as ids — or null for
 * a round not counted in players' cards (one card for the side, matches played
 * out with no card kept).
 *
 * On a drawn round, the confirmed players `playersOwingCardsInTheDraw` names,
 * less anybody MARKED out that week. Marked, not merely silent: in a league
 * whose captains send the pairs, or that players opt in to, silence reads as
 * out, but a name in the draw is a player the club has put in the round. On any
 * other round, one scored by hand included (its players still keep their cards):
 *
 * The confirmed field, less anybody a weekly league has marked out of THIS
 * round; and after a cut, only the survivors — `roundFieldSize` is the board's
 * own "Cards in" denominator and already shrinks for one, and the cut gives
 * every survivor a card row, so a smaller field than the entry list means the
 * round's field is whoever has a row on it.
 *
 * Three readers, each asking it its own question:
 *
 *   the round card   every one of them has returned a complete card — the
 *                    count the board's "Cards in N/M" makes
 *   a derived pot    every one of its MEMBERS among them has teed off; the
 *                    rest of the field cannot change a pot they are not in
 *   a skins pot      the same of its entrants, over the holes it is played on
 */
export async function roundFieldFor(
  state: Pick<EventState, "roundFieldSize" | "cutMade" | "event" | "confirmed" | "stages" | "matches">,
  eventId: string,
  stageId: string,
  cards: ReadonlyArray<{ stageId: string; playerId: string; strokes: string }>,
): Promise<Set<string> | null> {
  const stage = state.stages.find((s) => s.id === stageId);
  if (!stage) return null;
  let ids = state.confirmed.map((p) => p.id);
  const drawn =
    state.roundFieldSize(stageId) == null &&
    (needsTeams(stage.format) || state.matches.some((m) => m.stageId === stageId));
  if (drawn) {
    const owed = await playersOwingCardsInTheDraw(state, eventId, stageId, cards);
    if (!owed) return null;
    ids = ids.filter((id) => owed.has(id));
  }
  const mode = settingsOf(state.event as Parameters<typeof settingsOf>[0]).attendanceMode as AttendanceMode;
  if (tracksPerRound(mode)) {
    const explicit = await prisma.roundAttendance.findMany({ where: { eventId, stageId } });
    const resolved = resolveAttendance(
      mode,
      ids,
      explicit.map((e) => ({ playerId: e.playerId, status: e.status, decidedBy: e.decidedBy })),
    );
    const out = new Set(
      resolved.rows.filter((r) => r.status === "out" && (r.explicit || !drawn)).map((r) => r.playerId),
    );
    ids = ids.filter((id) => !out.has(id));
  }
  // After the cut, the survivors — asked as the board and the player app ask
  // it. This read "the board's field is smaller than the entry list", which a
  // round after a cut ALWAYS is, made or not: one card started in round 2
  // before round 1 closed made that card the whole field, and its pots final
  // once it was finished (`a-cut-is-made-once-for-every-reader.audit.test.ts`).
  if (state.cutMade(stageId)) {
    const onRound = new Set(cards.filter((c) => c.stageId === stageId).map((c) => c.playerId));
    ids = ids.filter((id) => onRound.has(id));
  }
  return new Set(ids);
}

/** Who has a score on their card for this round — struck a ball in it. */
export function playedOn(
  stageId: string,
  cards: ReadonlyArray<{ stageId: string; playerId: string; strokes: string }>,
): Set<string> {
  const ids = new Set<string>();
  for (const c of cards) {
    if (c.stageId !== stageId) continue;
    try {
      if ((JSON.parse(c.strokes) as (number | null)[]).some((s) => s != null)) ids.add(c.playerId);
    } catch {
      // An unreadable card is no evidence of play.
    }
  }
  return ids;
}

/**
 * Whether any of `ids` has yet to put a score on this round's card, over the
 * holes asked about: a back-nine skins pot waits for a player who has handed in
 * nothing past the turn.
 */
export function anyNotStarted(
  ids: Iterable<string>,
  stageId: string,
  cards: ReadonlyArray<{ stageId: string; playerId: string; strokes: string }>,
  holes: { from: number; to: number },
): boolean {
  for (const id of ids) {
    const card = cards.find((c) => c.stageId === stageId && c.playerId === id);
    let started = false;
    try {
      started = !!card && (JSON.parse(card.strokes) as (number | null)[]).slice(holes.from, holes.to).some((s) => s != null);
    } catch {
      started = false;
    }
    if (!started) return true;
  }
  return false;
}
