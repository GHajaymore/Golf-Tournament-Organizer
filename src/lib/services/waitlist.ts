import "server-only";
import { prisma } from "../db";
import { notifyFieldChange } from "./field-notify";
import { logAudit } from "./action-shared";
import { fieldCapFor } from "./limits";
import { capacityUnderCap } from "../plans";
import { reportFault } from "../error-report";

/**
 * Keeping the field and the waitlist in step.
 *
 * Two faults from the 2026-09-02 audit turned out to be the same missing thing:
 * nowhere in the app asked "the field has room and people are queuing — should
 * anybody move?"
 *
 * G1. RAISING THE CAPACITY DRAINED NOTHING. An organizer with eight confirmed
 * and four waiting who opened the field to sixteen left all four on the
 * waitlist — while the public registration page immediately advertised the new
 * places. So the next strangers to open the link were confirmed ahead of the
 * people who had queued first, which is the one thing a waitlist exists to
 * prevent.
 *
 * G2. A WITHDRAWAL PROMOTED WITHOUT LOOKING AT THE LIMIT. `removeSignup`
 * promoted the earliest waitlisted entry whenever a confirmed player left, with
 * no check that there was room — so a field an organizer had just SHRUNK was
 * pushed straight back over its limit, and the promoted player was emailed
 * "you're in, your place is held". Once per withdrawal.
 *
 * One function answers both, which is why they are fixed together: the check
 * that stops G2 is the same arithmetic that performs G1.
 */

/** What the event's own settings say the field holds. Null means open. */
export function fieldLimitOf(event: {
  playerCountMode: string;
  manualPlayerCount: number;
  capacity: number;
}): number | null {
  /**
   * Manual mode wins, because it is the number the organizer typed.
   *
   * `applyManualCount` writes `playerCountMode: "manual"` alongside the count,
   * and from then on `capacity` is a stale registration-era figure that nothing
   * should be measured against.
   */
  const limit = event.playerCountMode === "manual" ? event.manualPlayerCount : event.capacity;
  // Zero or less is "Open" — an unlimited field, where nobody ever waits.
  return limit > 0 ? limit : null;
}

type FieldLimitColumns = Parameters<typeof fieldLimitOf>[0];

/**
 * THE NUMBER EVERY WAY INTO THE FIELD COUNTS AGAINST. Zero is an open field.
 *
 * The list above has read the mode flag since it was written; the doors had
 * not. Hand-adding a player, approving an entry, adding the club from the
 * roster, importing a file, the public form, a member's own Enter button and
 * the three screens that say whether there is room all measured `capacity`,
 * which in manual mode is "a stale registration-era figure that nothing
 * should be measured against". So with capacity 32 and a target of 16, the
 * field was trimmed to sixteen, the rest were told they were waiting, and the
 * next person in by any door was confirmed as number seventeen — ahead of
 * everybody queuing (sweep 1, b9, 2026-10-10).
 *
 * One function, so the door and the list cannot disagree again: the list's
 * own limit, under the plan's field cap.
 */
export function fieldLimitUnder(event: FieldLimitColumns, tierCap: number | null): number {
  return capacityUnderCap(fieldLimitOf(event) ?? 0, tierCap);
}

/** `fieldLimitUnder`, with the club's cap looked up. */
export async function fieldLimitFor(event: FieldLimitColumns & { organizationId: string }): Promise<number> {
  return fieldLimitUnder(event, await fieldCapFor(event.organizationId));
}

/**
 * Promote whoever is owed a place, in the order they queued.
 *
 * Safe to call whenever the field MIGHT have room: it promotes nobody when
 * there is none, so callers do not have to work out whether anything changed.
 *
 * Never demotes. A capacity cut is a decision an organizer makes with the field
 * in front of them, and quietly moving confirmed players to the waitlist
 * because a number went down would be a far worse surprise than an over-full
 * field they can see. `applyManualCount` already handles the trimming case
 * deliberately, with a confirmation.
 *
 * Returns how many were promoted, so a caller can say so.
 */
export async function drainWaitlist(eventId: string): Promise<number> {
  return (await promoteFromWaitlist(eventId)).length;
}

/**
 * A CLUB'S PLAN HOLDS MORE THAN IT DID, so players put on a waiting list only
 * because the old plan's field was full are owed those places now, in the order
 * they queued. Asked by BOTH ways a plan goes up: the owner's form
 * (`setClubPlan`) and a payment (`applySubscriptionWrite`), which did not until
 * H17 F6.
 *
 * Each field is still held to the organizer's own number and the new plan's
 * cap, so a smaller plan, or a field kept small on purpose, promotes nobody.
 * Never in a completed tournament or an archived one, which nothing changes.
 *
 * Run AFTER the plan is stored. One tournament's failure is reported and does
 * not keep the others waiting, nor fail a payment that has already been
 * recorded: a retry would find the plan unchanged and ask nobody.
 */
export async function drainClubWaitlists(organizationId: string): Promise<void> {
  const open = await prisma.event.findMany({
    where: { organizationId, status: { notIn: ["completed"] }, archivedAt: null },
    select: { id: true },
  });
  for (const e of open) {
    try {
      await drainWaitlist(e.id);
    } catch (err) {
      console.error("[waitlist] a plan change could not open places", e.id, err instanceof Error ? err.message : "unknown");
      await reportFault("A plan change could not open a tournament's waiting list.", {
        tags: { kind: "waitlist-after-plan-change" },
        extra: { event: e.id },
      });
    }
  }
}

/**
 * The same promotion, answering WHO moved in, in queue order — so the organizer
 * who withdrew somebody on the morning is told the reserve has no tee time yet
 * (day-of field changes, PR A). `drainWaitlist` is this, counted: one rule.
 */
export async function promoteFromWaitlist(eventId: string): Promise<string[]> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { capacity: true, playerCountMode: true, manualPlayerCount: true, organizationId: true },
  });
  if (!event) return [];

  /**
   * AND NEVER PAST THE PLAN'S FIELD CAP. This is where waiting players become
   * confirmed, so it is where the cap has to hold: `manualPlayerCount` defaults
   * to 32 and nothing clamps it until somebody presses the manual-count
   * button, so a Par tournament switched to a manual count in its settings
   * would otherwise have promoted thirty-two into a field of ten.
   */
  const counted = await fieldLimitFor(event);
  const limit = counted > 0 ? counted : null;

  const confirmed = await prisma.player.count({ where: { eventId, status: "confirmed" } });
  // An open field takes everyone waiting; a limited one takes what fits.
  const room = limit === null ? Number.MAX_SAFE_INTEGER : limit - confirmed;
  if (room <= 0) return [];

  /**
   * In seed order, which is the order they signed up.
   *
   * The whole promise of a waitlist is that it is a queue. Taking them in any
   * other order — or, as happened when nothing drained it at all, letting new
   * arrivals in ahead of them — is the unfairness the feature exists to avoid.
   */
  const waiting = await prisma.player.findMany({
    where: { eventId, status: "waitlisted" },
    orderBy: { seed: "asc" },
    take: room === Number.MAX_SAFE_INTEGER ? undefined : room,
    select: { id: true, email: true, name: true },
  });
  if (waiting.length === 0) return [];
  /**
   * A PROMOTION IS A LATE ENTRY, and asks the one field rule like any other
   * (J12, state machine PR 7a). The queue never puts a reserve into a knockout
   * whose draw is made (a bracket has no empty place past round one), a round
   * robin's flights without a flight (no matches: a silent DNS), a drawn match
   * or cup, or a stroke field after Round 1 has gone (no score for a round
   * already played). Before launch, and while late entries are open, the queue
   * moves exactly as before. Imported where it is used: the field rule reads
   * the tournament's whole state, which this small module's other callers
   * never need.
   */
  const { fieldRefusal } = await import("./field-change");
  if (await fieldRefusal(eventId, "add")) return [];

  await prisma.player.updateMany({
    where: { id: { in: waiting.map((p) => p.id) } },
    data: { status: "confirmed", promotedAt: new Date() },
  });

  /**
   * ON THE RECORD, one line each (2026-09-28). A place filling was the one
   * field change that wrote nothing, so Recent changes showed "Ann withdrew"
   * and never who took her place. "Automatic" rather than the session's name:
   * this runs inside whoever freed the place — a member withdrawing, an
   * organizer raising the limit — and it is the waiting list's rule that chose,
   * not them.
   */
  for (const p of waiting) {
    await logAudit(eventId, "promoted", `${p.name} came off the waiting list into the field.`, { actor: "Automatic" });
  }

  /**
   * Told, and told after the write.
   *
   * The registration email promises "we'll be in touch if a place opens", and
   * this is the moment it opens. Notifying before the update would announce a
   * change that might then fail; `notifyFieldChange` swallows its own errors,
   * so a bounced message cannot undo a place in the field.
   */
  await notifyFieldChange(
    eventId,
    waiting.map((p) => ({ email: p.email, name: p.name })),
    "promoted",
  );

  return waiting.map((p) => p.name);
}
