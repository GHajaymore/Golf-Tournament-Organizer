import "server-only";
import { prisma } from "../db";
import { roundRobinSchedule } from "../domain";
import { cutLineOutcome, cutTieDecisionsOf, cutTieRuleOf, type CutOutcome, type CutStageFields } from "../domain/cut";
import { cutRuleOf } from "../domain/cut-ready";
import { holesPlayed } from "../domain/handicap";
import { hasLeftTheField } from "../domain/left-the-field";
import { isFinished } from "../domain/lifecycle-state";
import { sideCutRows, sidesInNextRound, type CutSide } from "../domain/side-cut";
import { sidesOfRound } from "../round-allowance";
import { carrierNamesFor } from "./match-carrier";
import { redrawRefusalUnderLock } from "./round-cards";
import { teamMatchBoard } from "./teams";

/**
 * THE MATCHES OF A ROUND OF SIDES, WRITTEN ONE WAY (H7 F1, 13 Dec 2026): every side given against every other. Out of
 * `generateTeamMatches` so that "Generate matches" and "Draw Round 2's matches" write the same rows. The second drew the
 * players of a round of pairs as singles, partners against each other, over the pairs' own matches.
 *
 * ALL OR NOTHING: removing the old matches, finding or making the carrier and writing the schedule are ONE transaction, so
 * a failure part-way leaves the round as it was, never a part-drawn round robin.
 */
export async function drawSideMatches(
  eventId: string,
  stage: { id: string; type: string; format: string; description: string; holes: number; position: number },
  sideIds: readonly string[],
  replace: boolean,
): Promise<{ played: string } | { existing: number } | null> {
  const stageId = stage.id;
  return prisma.$transaction(async (tx) => {
    // THE SAME RULE AGAIN ON THE TRANSACTION, UNDER LOCK (B115b, B134): the round's rows are locked first, so a tap in
    // flight is seen and a later one waits. The matches are then READ AGAIN under the lock (two first presses together each
    // saw none above and each wrote a round robin) and deleted by the ROUND, never by the ids read before the lock.
    const scoredNow = await redrawRefusalUnderLock(tx, eventId, stageId);
    const drawnNow = await tx.match.count({ where: { eventId, stageId } });
    // Only a round ALREADY drawn is a redraw; a first draw is not refused by cards that cannot belong to matches.
    if (scoredNow && drawnNow > 0) return { played: scoredNow };
    if (drawnNow > 0 && !replace) return { existing: drawnNow };
    if (drawnNow > 0) await tx.match.deleteMany({ where: { eventId, stageId } });

    /**
     * THE CARRIER for this round's team matches, found by the ROUND.
     *
     * This was a find-or-create BY NAME, and the comment here said at length
     * that the string was really an identifier and that renaming it would "fail
     * to match the flight already there, create a second one beside it, and
     * split a club's matches across the two". All true — and the thing doing
     * the renaming was never the renumbering it guarded against. It was
     * `regenerateGroupsAndSchedule`, reusing rows by position and renaming them
     * in place. See `Group.stageId` and `matchCarrierGroup`.
     *
     * The name is now a label. The fallback below is the migration: a carrier
     * created before the column exists has no round, so it is found the old way
     * once and adopted. Scoped to `stageId: null` so it can never take a carrier
     * that already belongs to a different round.
     */
    const carrierName = await carrierNamesFor(tx, eventId, stage);
    const groupName = carrierName.name;
    let group = await tx.group.findFirst({ where: { eventId, stageId, isCarrier: true } });
    if (!group) {
      // Pre-column carrier — claims neither axis, so the name is the only
      // evidence it is one. Adopted onto both. See `matchCarrierGroup`.
      const byName = await tx.group.findFirst({
        where: { eventId, name: carrierName.legacy, stageId: null, isCarrier: false },
      });
      if (byName) {
        group = await tx.group.update({
          where: { id: byName.id },
          data: { stageId, isCarrier: true },
        });
      }
    }
    if (!group) {
      const maxPos = await tx.group.aggregate({ where: { eventId }, _max: { position: true } });
      group = await tx.group.create({
        data: {
          eventId,
          stageId,
          isCarrier: true,
          name: groupName,
          position: (maxPos._max.position ?? -1) + 1,
        },
      });
    }

    // The round's length as it is NOW: its holes may have been changed while this waited (`changeRoundHoles`).
    const now = await tx.stage.findFirst({ where: { id: stageId, eventId }, select: { holes: true } });
    const emptyHoles = JSON.stringify(new Array(holesPlayed(now?.holes ?? stage.holes)).fill(null));
    const schedule = roundRobinSchedule([...sideIds]);
    // ONE statement: a pairing that cannot be written takes the whole schedule with it.
    await tx.match.createMany({
      data: schedule.map((pairing) => ({
        eventId,
        stageId,
        groupId: group!.id,
        round: pairing.round,
        // The sides are teams, so the player columns stay empty rather than
        // being repurposed — a column whose meaning depends on the format is
        // exactly what silently mis-joins later.
        playerAId: "",
        playerBId: "",
        teamAId: pairing.aId,
        teamBId: pairing.bId,
        holes: emptyHoles,
      })),
    });
    return null;
  });
}

/**
 * The sides a round is played by (its own, else the tournament's: `sidesOfRound`), in draw order, with who is still in the
 * field. `inTheCut`, where a cut is being made again, is everybody it counts: whoever made it and has left since is among them.
 */
async function sidesPlaying(eventId: string, stageId: string, inTheCut: ReadonlySet<string> | null): Promise<CutSide[]> {
  const teams = await prisma.team.findMany({
    where: { eventId, OR: [{ stageId }, { stageId: null }] },
    orderBy: [{ seed: "asc" }, { createdAt: "asc" }],
    select: { id: true, name: true, stageId: true, members: { select: { player: { select: { id: true, status: true, groupId: true } } } } },
  });
  return sidesOfRound(teams, stageId).map((t) => {
    const here = t.members.map((m) => m.player).filter((p) => !hasLeftTheField(p.status) || inTheCut?.has(p.id));
    return { id: t.id, name: t.name, playerIds: here.map((p) => p.id), flights: here.map((p) => p.groupId) };
  });
}

/**
 * WHO GOES THROUGH A CUT OUT OF A ROUND ROBIN OF SIDES: the sides at the top of the pairs' own table (`teamMatchBoard`,
 * the one the board shows), under the same rule, the same tie rule and the same recorded decisions as any other cut
 * (`cutLineOutcome`). `next` is the round the cut feeds.
 *
 * REFUSED WHILE A FINAL RESULT'S NASSAU NINES WAIT (Golf, 26 Dec 2026), as the league's play-offs are not drawn: who goes through can turn
 * on a nine, and one added later would move the table under a cut already made. The table's own `waiting` is the answer
 * (`ninesNotGivenLine`), asked of the sides in the cut. Not once the results are final, when nobody can add one: the status is read only
 * where something waits, because a tournament completed before `MATCH_ENDINGS_FROM` still says "waiting".
 * A pairs' table counts in Nassau only in an interclub league, whose weeks take no cut (`sidesNotDrawnHere` answers that press first, and
 * `setStageCut` sets none), so today only the tie card of a cut set before the league was switched on meets this.
 */
export async function sideCutOutcome(
  eventId: string,
  feeder: { id: string; format: string; holes: number },
  next: CutStageFields,
  inTheCut: ReadonlySet<string>,
): Promise<{ outcome: CutOutcome; names: Map<string, string> } | { refused: string }> {
  const [table, sides] = await Promise.all([teamMatchBoard(eventId, feeder.id, feeder.format, 0, feeder.holes), sidesPlaying(eventId, feeder.id, inTheCut)]);
  const rule = cutRuleOf(next);
  const read = sideCutRows(table, sides, rule.scope);
  if ("refused" in read) return read;
  const waits = table.find((r) => r.waiting.length > 0 && read.rows.some((side) => side.id === r.teamId));
  if (waits && !isFinished((await prisma.event.findUnique({ where: { id: eventId }, select: { status: true } }))?.status ?? "")) {
    return {
      refused: `${waits.name || "A side"} has a match waiting on its Nassau nines. Add them on Score entry, then make the cut. If nobody can say who won a nine, the committee decides it.`,
    };
  }
  return {
    outcome: cutLineOutcome(read.rows, rule, cutTieRuleOf(next.cutTies), cutTieDecisionsOf(next.cutTieDecisions)),
    names: new Map(sides.map((s) => [s.id, s.name || "A side"])),
  };
}

/** The sides a drawn round of sides is drawn among: all of them, or the ones a cut out of `feederId` sends through. */
export async function sidesToDraw(
  eventId: string,
  stageId: string,
  label: string,
  cut: { feederId: string; through: ReadonlySet<string>; inTheCut: ReadonlySet<string> } | null,
): Promise<{ ids: string[] } | { refused: string }> {
  const playing = await sidesPlaying(eventId, stageId, cut?.inTheCut ?? null);
  if (!cut) {
    return playing.length < 2 ? { refused: "Draw at least two sides before generating matches." } : { ids: playing.map((s) => s.id) };
  }
  if (cut.through.size < 2) return { refused: "Only one side goes through this cut, so there is nobody left to play. Widen the cut, or finish the tournament here." };
  const through = (await sidesPlaying(eventId, cut.feederId, cut.inTheCut)).filter((s) => cut.through.has(s.id));
  const found = sidesInNextRound(through, playing);
  if ("missing" in found) {
    return { refused: `${found.missing.name || "A side"} goes through, and ${label} has no side with its players. Add the side to ${label} on Teams & pairs, then draw the round.` };
  }
  return found;
}
