import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { clubWallClock } from "../domain/club-clock";
import { cleanIsoDate } from "../domain/round-dates";
import { slotLocks, type SlotLocks } from "../domain/tee-sheet-moves";
import { zoneOfEventOn } from "./club-clock";
import type { TeeSheet } from "../domain/tee-sheet";
import { isPlayingRound } from "../stage-types";

/**
 * WHICH SLOTS OF A SAVED SHEET HAVE BEGUN, asked of the CLUB'S clock.
 *
 * The one reader of the facts `slotLocks` is told, for the screen (which draws
 * the reasons) and for `moveInTeeSheet` (which refuses on them), so the two
 * cannot read the day differently. The round's day is its own `playedOn`, or
 * the tournament's first day for the first round (as `lastTeeFor` reads it);
 * "now" is the instant read in the club's zone (`clubWallClock`), never the
 * server's own day. A card is in when the player holds a Scorecard row for the
 * round with a stroke on it — a row with none is not a card anybody returned.
 * Whether players have been shown the sheet is the round's own flag, as stored.
 *
 * A MATCH AND A SIDE ARE KEPT ELSEWHERE, AND COUNT THE SAME (12 Dec 2026): holes tapped on the match, strokes on its
 * `MatchScorecard`s, a side's `TeamScorecard`. A finished match is read from the hole its group went off, off THIS sheet
 * (`matchStartsIn`), so in a round with no day, or one played before its time, a re-draw moved a match that was over.
 */
/** Whether anything is written on a stored card: a stroke, who won a hole, or a ball picked up. */
function anyHole(json: string): boolean {
  try {
    const holes: unknown = JSON.parse(json);
    return Array.isArray(holes) && holes.some((h) => (typeof h === "number" ? h >= 1 : h === true || h === "A" || h === "B" || h === "H"));
  } catch {
    return false;
  }
}

export async function slotLocksFor(eventId: string, stageId: string, sheet: TeeSheet, db: Prisma.TransactionClient = prisma): Promise<SlotLocks> {
  // The club's zone is `zoneOfEventOn`'s answer (`zoneOfEvent`'s one reader), on the same client as the rest.
  const [zone, event, stage, firstRound, cards, matches, sideCards] = await Promise.all([
    zoneOfEventOn(db, eventId),
    db.event.findUnique({ where: { id: eventId }, select: { startOn: true } }),
    db.stage.findFirst({ where: { id: stageId, eventId }, select: { playedOn: true, teeSheetPublished: true } }),
    db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true } }),
    db.scorecard.findMany({ where: { eventId, stageId }, select: { playerId: true, strokes: true } }),
    db.match.findMany({
      where: { eventId, stageId },
      select: { holes: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, matchScorecards: { select: { strokes: true } } },
    }),
    db.teamScorecard.findMany({ where: { eventId, stageId }, select: { teamId: true, strokes: true, pickedUp: true } }),
  ]);
  const roundDay = cleanIsoDate(stage?.playedOn) || (firstRound.find((s) => isPlayingRound(s.type))?.id === stageId ? cleanIsoDate(event?.startOn) : "");
  const begun = matches.filter((m) => anyHole(m.holes) || m.matchScorecards.some((c) => anyHole(c.strokes)));
  const sides = [...begun.flatMap((m) => [m.teamAId, m.teamBId]), ...sideCards.filter((c) => anyHole(c.strokes) || anyHole(c.pickedUp)).map((c) => c.teamId)].filter(Boolean);
  const onSides = sides.length ? await db.teamMember.findMany({ where: { teamId: { in: [...new Set(sides)] }, team: { eventId } }, select: { playerId: true } }) : [];
  const cardsIn = new Set([
    ...cards.filter((c) => anyHole(c.strokes)).map((c) => c.playerId),
    ...begun.flatMap((m) => [m.playerAId, m.playerBId]).filter(Boolean),
    ...onSides.map((m) => m.playerId),
  ]);
  const locks = slotLocks(sheet, { roundDay, now: clubWallClock(zone), cardsIn, shown: stage?.teeSheetPublished ?? false });
  return locks;
}
