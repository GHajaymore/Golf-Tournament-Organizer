import "server-only";
import { prisma } from "@/lib/db";
import { roundsMovedNotice, noticesOffWords } from "@/lib/domain/round-moved";
import { isLaunched } from "@/lib/domain/lifecycle-state";
import { roundLabel } from "@/lib/domain/round-label";
import { whoKeysForEntry } from "@/lib/domain/messaging";
import { formattingForEvent, golfTermsForEvent } from "@/lib/services/organization";
import { noticesOffAmong, sendPushTo } from "@/lib/services/push";

/**
 * TELLING THE FIELD A ROUND HAS MOVED (J39/J40 PR 2; design §4.3, proposal P2).
 *
 * Whether it is news is `roundsMovedNotice`, pure and tested: a first dating,
 * the same day again, and anything before the event was launched to players
 * tell nobody. This is the plumbing: every confirmed entry, by who-key (a
 * guest's link included), ONE notice per press however many rounds it moved,
 * one tag per round (the event's own when several moved together) so a quick
 * correction replaces the first notice, a tap opens Today. It runs after the day is saved and NEVER
 * THROWS: the move is already true, and a push that fails must not turn it into
 * an error the organizer sees (the `tee-time-notify` contract).
 *
 * Returns the organizer's line for the confirmation — how many entries a push
 * cannot reach — or "" when nothing was sent. No automatic announcement: the
 * app does not write words in the organizer's name.
 */
export async function notifyRoundsMoved(eventId: string, moves: ReadonlyArray<{ stageId: string; before: string; after: string }>): Promise<string> {
  try {
    const [event, stages] = await Promise.all([
      prisma.event.findUnique({ where: { id: eventId }, select: { name: true, status: true } }),
      prisma.stage.findMany({ where: { eventId }, select: { id: true, type: true }, orderBy: { position: "asc" } }),
    ]);
    if (!event) return "";
    const [fmt, terms] = await Promise.all([formattingForEvent(eventId), golfTermsForEvent(eventId)]);
    const words = roundsMovedNotice({
      moves: moves.map((m) => ({ before: m.before, after: m.after, roundLabel: stages.length > 1 ? roundLabel(stages, m.stageId) : "" })),
      told: isLaunched(event.status),
      eventName: event.name,
      locale: fmt.locale,
      organizer: terms.organizer,
    });
    if (!words) return "";
    const field = await prisma.player.findMany({
      where: { eventId, status: "confirmed" },
      select: { id: true, email: true, standing: true },
    });
    await sendPushTo(
      field.flatMap((p) => whoKeysForEntry(p)),
      { title: words.title, body: words.body, url: "/me", tag: `moved-${moves.length === 1 ? moves[0].stageId : eventId}` },
      { eventId },
    );
    return noticesOffWords(await noticesOffAmong(eventId, field.map((p) => p.id)));
  } catch (e) {
    console.error(`[round-moved] Could not tell the field: ${e instanceof Error ? e.message : "unknown"}`);
    return "";
  }
}
