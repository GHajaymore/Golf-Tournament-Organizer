import "server-only";
import { prisma } from "@/lib/db";
import { takenBackFrom, takenBackWords, teeTimeNotices } from "@/lib/domain/tee-time-notice";
import type { TeeSheet } from "@/lib/domain/tee-sheet";
import { sendPushTo } from "@/lib/services/push";
import { toldCutField } from "@/lib/services/stroke-cut";
import { whoKeysForEntry } from "@/lib/domain/messaging";
import { startHoleNumber } from "@/lib/domain/hole-number";

/**
 * Turning a published tee sheet into a push to each affected player.
 *
 * The decision — who, and whether it is news or a change — is `teeTimeNotices`,
 * which is pure and tested. This is the plumbing around it: resolve the players
 * to their emails, phrase the line, and hand each to the push rail. It only
 * ever runs when a sheet is PUBLISHED (the organizer's confirm), never on a
 * draft save.
 *
 * Nobody who missed the cut into the round is told a time in it, whatever the
 * sheet holds (`toldCutField`, H7 F4): asked here, so every door that publishes is
 * covered.
 *
 * Never throws. The sheet is already published in the database by the time this
 * runs; a push that fails must not turn a completed publish into an error the
 * organizer sees. Same contract as `field-notify`.
 */
export async function notifyTeeTimesPublished(opts: {
  eventId: string;
  stageId: string;
  /** The previously stored sheet, for the change diff. Null on a first publish. */
  previous: TeeSheet | null;
  /** The sheet just published. */
  next: TeeSheet;
  /** True when this stage was not published before — everyone drawn is told. */
  firstPublish: boolean;
  /** "Round 3", or "" for a one-round tournament. */
  roundLabel: string;
  eventName: string;
  /** The course's number for the round's first hole — 10 on a back nine (`firstHoleForRound`). */
  firstHole?: number;
}): Promise<void> {
  try {
    const told = await toldCutField(opts.eventId, opts.stageId);
    const notices = teeTimeNotices(opts.previous, opts.next, opts.firstPublish).filter((n) => !told || told.has(n.playerId));
    if (notices.length === 0) return;

    const players = await prisma.player.findMany({
      where: { eventId: opts.eventId, id: { in: notices.map((n) => n.playerId) } },
      select: { id: true, email: true, standing: true },
    });
    // Who-keys (J39/J40 PR 2): an account's email, and a guest's link — guests are told too.
    const keysById = new Map(players.map((p) => [p.id, whoKeysForEntry(p)]));

    const round = opts.roundLabel ? `${opts.roundLabel} · ` : "";
    const event = opts.eventName || "your tournament";

    await Promise.all(
      notices.map((n) => {
        const keys = keysById.get(n.playerId) ?? [];
        if (keys.length === 0) return Promise.resolve();
        const when = n.time || "your tee time";
        // A position on the card, said as the course's hole: "from the 12th"
        // on a back-nine shotgun, not "from the 3rd".
        const hole = n.startHole > 1 ? ` from the ${ordinal(startHoleNumber(n.startHole, opts.firstHole ?? 1))}` : "";
        const title = n.kind === "changed" ? "Your tee time has changed" : "Your tee time is set";
        const body = `${round}${when}${hole} · ${event}`;
        // One tag per stage per player collapses a quick correction into a
        // single, latest notification rather than a stack of them.
        return sendPushTo(keys, { title, body, url: "/me", tag: `tee-${opts.stageId}` }, { eventId: opts.eventId });
      }),
    );
  } catch (e) {
    console.error(`[tee-time-notify] Could not notify tee times: ${e instanceof Error ? e.message : "unknown"}`);
  }
}

/**
 * A PUBLISHED SHEET TAKEN BACK (S4 slice 3): one push to everybody it gave a time, on the same rail and under the SAME tag as the
 * time they were sent, so on a phone it replaces it. Asked only on the edge from shown to hidden (`showSheet` in
 * `actions/tee-sheet.ts`), so it cannot go twice. Never throws, as above.
 */
export async function notifyTeeSheetTakenBack(opts: { eventId: string; stageId: string; sheet: TeeSheet; roundLabel: string; eventName: string }): Promise<void> {
  try {
    const players = await prisma.player.findMany({
      where: { eventId: opts.eventId, id: { in: takenBackFrom(opts.sheet) } },
      select: { id: true, email: true, standing: true },
    });
    const { title, body } = takenBackWords(opts.roundLabel, opts.eventName);
    await Promise.all(
      players.map((p) => {
        const keys = whoKeysForEntry(p);
        if (keys.length === 0) return Promise.resolve();
        return sendPushTo(keys, { title, body, url: "/me", tag: `tee-${opts.stageId}` }, { eventId: opts.eventId });
      }),
    );
  } catch (e) {
    console.error(`[tee-time-notify] Could not say the tee times were taken back: ${e instanceof Error ? e.message : "unknown"}`);
  }
}

/** "1st", "2nd", "10th" — for "from the 10th". */
function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}
