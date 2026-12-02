import "server-only";
import { prisma } from "../db";
import {
  limitCheck,
  planFor,
  effectiveLimit,
  enforcementEnabled,
  DEFAULT_PLAN,
  type LimitKey,
  type LimitResult,
  planFullWords,
} from "../plans";
import type { Prisma } from "@prisma/client";
import { storedLimitOverrides, readLimitOverrides } from "./platform-limits";
import type { IntakeTx } from "./intake-lock";
import { fieldLimitOf } from "../domain/field-limit";

/**
 * Plan limits, enforced.
 *
 * Two things had to be settled before this could be wired up, and both are
 * decisions rather than code:
 *
 * **What counts as a staff seat.** Organization membership alone would have
 * made the limit meaningless: per-event Accounts also carry organizer and
 * assistant roles, so anyone could add unlimited staff by granting them on
 * each event instead. A seat is therefore any *person* holding organizer or
 * assistant rights anywhere in the organization, deduplicated by email.
 * Players are never counted — that constraint is the whole point of the
 * pricing, and counting them here would quietly undo it.
 *
 * **When limits bite.** Only when the OWNER switches enforcement on from the
 * console (`enforce`, default off), or a per-org payment provider is attached.
 * A limit without somewhere to upgrade to isn't a business model, it's an
 * outage: it would lock existing organizations out of tournaments they already
 * run, to sell them something that cannot yet be bought. So it stays off until
 * the owner turns it on. `limitStatus` always reports where an organization
 * stands so the UI can say so honestly, enforced or not; the numbers and the
 * switch are both owner-configurable (see plans.ts `effectiveLimit`).
 */

export interface OrgLimits {
  plan: string;
  /** True when refusals are live — the owner switched enforcement on, or a
   *  payment provider is connected for this org. */
  enforced: boolean;
  activeEvents: LimitResult;
  staffSeats: LimitResult;
}

/**
 * A LAPSED CLUB'S ARCHIVE IS NOT COUNTED (decided 2026-10-21, A4). Its
 * tournaments are read-only and paused: nothing in them can run, so they are
 * not "at a time". Counting them would have left a club that lapsed with an
 * unfinished league unable to make even the one Par tournament Par gives
 * everybody — Par's own allowance refused by the paid plan it no longer has.
 * Nor are the staff named on them a seat: a seat is somebody who can run
 * something, and nobody can run an archived tournament. Resubscribing lifts
 * the archive, and then they count again, as the paid plan allows.
 */
const NOT_ARCHIVED = { archivedAt: null };

/**
 * Tournaments not yet finished. A completed event costs nothing to keep.
 *
 * CASUAL ROUNDS ARE NOT TOURNAMENTS AND ARE NOT COUNTED. A quick round is the
 * free thing anybody can do — two to eight people, one round, no field, no
 * flights, no club — and it is stored as an `Event` because that is what the
 * app has to hang a card off, not because it is one of the things this
 * allowance is about.
 *
 * Counting them had two consequences, both wrong in the same direction. A
 * Sunday fourball ate a tournament slot the club was paying for; and a club
 * sitting AT its cap could not set up a Sunday fourball at all — the app
 * refusing a free feature on the grounds that a paid one was full.
 *
 * `shape` is the right question here in a way it is not for the expiry sweep,
 * and the difference is worth stating because the two rules look alike. This
 * asks "is this a tournament?", which is precisely what shape records. The
 * sweep asks "may this row be destroyed?", which shape does not record — and
 * being wrong here undercounts an allowance by one, while being wrong there
 * deletes somebody's tournament.
 */
export async function activeEventCount(organizationId: string): Promise<number> {
  return prisma.event.count({
    where: { organizationId, NOT: { status: "completed" }, shape: { not: "match" }, ...NOT_ARCHIVED },
  });
}

/**
 * People with organizer or assistant rights anywhere in this organization.
 *
 * Deduplicated by lowercased email, because the same person routinely appears
 * both as club staff and as an organizer named on one event, and charging for
 * them twice would be wrong in the direction that loses trust.
 */
export async function staffSeatCount(organizationId: string): Promise<number> {
  const [members, accounts] = await Promise.all([
    prisma.organizationMember.findMany({
      where: { organizationId, role: { in: ["owner", "admin"] } },
      include: { user: { select: { email: true } } },
    }),
    prisma.account.findMany({
      where: { event: { organizationId, ...NOT_ARCHIVED }, role: { in: ["admin", "assistant"] } },
      select: { email: true },
    }),
  ]);

  const seats = new Set<string>();
  for (const m of members) seats.add(m.user.email.trim().toLowerCase());
  for (const a of accounts) {
    const e = a.email.trim().toLowerCase();
    if (e) seats.add(e);
  }
  return seats.size;
}

/**
 * Whether refusals are live for this organization.
 *
 * Two ways to switch on, and either suffices. The OWNER's master switch
 * (`enforce`, set from the console, default off) turns refusals on across every
 * organization at once — the lever to pull the day there is somewhere to
 * upgrade to. Independently, a per-org payment provider turns them on for that
 * org, which is the future billing path. Off on both means nothing is ever
 * refused, which is the state every organization that predates billing sits in.
 */
async function enforcementActive(organizationId: string): Promise<boolean> {
  return enforcementActiveOn(organizationId, prisma);
}

/** The same question on a given client, never the shared one: `db` is the only client named below (B178-b, F6). */
async function enforcementActiveOn(organizationId: string, db: Prisma.TransactionClient): Promise<boolean> {
  /**
   * NEVER FOR THE DEMO CLUB (2026-10-24). It is not a customer: it is on no
   * plan, pays nothing and is refused nothing, whatever the master switch says
   * (docs/claude/demo-club.md). Asked first, so no limit below can reach it.
   */
  const org = await db.organization.findUnique({ where: { id: organizationId }, select: { isDemo: true } });
  if (org?.isDemo) return false;
  if (enforcementEnabled(await readLimitOverrides(db))) return true;
  const sub = await db.subscription.findUnique({ where: { organizationId } });
  if (!sub) return false;
  /**
   * AND A CLUB CREATED ON THE PUBLISHED TERMS (Ajay, 2026-09-29): Free is 10
   * players, one tournament at a time, one organizer, from its first day.
   * Clubs that predate the terms keep `planTermsApply` false and are refused
   * nothing, which is what "new clubs only" means.
   */
  return sub.planTermsApply || sub.provider.trim() !== "";
}

/**
 * The field size this club's plan allows, or null for no cap (uncapped tier,
 * or limits not enforced for it).
 */
export async function fieldCapFor(organizationId: string): Promise<number | null> {
  return fieldCapForOn(organizationId, prisma);
}

async function fieldCapForOn(organizationId: string, db: Prisma.TransactionClient): Promise<number | null> {
  if (!(await enforcementActiveOn(organizationId, db))) return null;
  // One statement at a time on a transaction client: it is one connection.
  const sub = await db.subscription.findUnique({ where: { organizationId } });
  const overrides = await readLimitOverrides(db);
  const limit = effectiveLimit(planFor(sub?.plan ?? DEFAULT_PLAN), "playersPerEvent", overrides);
  return limit;
}

/**
 * THE ONE QUESTION ABOUT THE PLAN'S FIELD CAP, asked at every door that puts
 * somebody into a tournament's field (B178, Ajay 2 Dec 2026).
 *
 * "May this event's field hold `wouldHold` players?" Null to allow, or the
 * sentence to show. A club on Par (ten players) could ADD an eleventh by hand,
 * by file or from the roster and be told nothing: the row was written, then
 * waitlisted by the cap, so the person was on the Entries list and on no card,
 * no tee sheet and no scoreboard. Every door that adds somebody asks this,
 * BEFORE it writes, so over the cap the press says why and nothing is written.
 *
 * `wouldHold` is what there SHOULD be after the press (the entrants in the
 * field plus the ones being added), never the rows that happen to exist.
 * Uncapped tiers, grandfathered clubs and the demo club have no cap
 * (`fieldCapFor` is null), so this allows them everything, as before.
 */
export async function fieldCapRefusal(organizationId: string, wouldHold: number, inField: number): Promise<string | null> {
  return fieldCapRefusalOn(organizationId, wouldHold, inField, prisma);
}

/** The same rule under the event's intake lock, every read on its transaction (B178-b, F6). */
export async function fieldCapRefusalUnderLock(organizationId: string, wouldHold: number, inField: number, tx: IntakeTx): Promise<string | null> {
  return fieldCapRefusalOn(organizationId, wouldHold, inField, tx);
}

async function fieldCapRefusalOn(organizationId: string, wouldHold: number, inField: number, db: Prisma.TransactionClient): Promise<string | null> {
  const cap = await fieldCapForOn(organizationId, db);
  if (cap === null || wouldHold <= cap) return null;
  const sub = await db.subscription.findUnique({ where: { organizationId }, select: { plan: true } });
  const plan = planFor(sub?.plan ?? DEFAULT_PLAN).name;
  const room = Math.max(0, cap - inField);
  const players = (n: number) => `${n} ${n === 1 ? "player" : "players"}`;
  return `The ${plan} plan holds up to ${players(cap)} in a tournament, and this one has ${inField}. ${
    room === 0 ? "No more can be added" : `Only ${room} more can be added`
  } on this plan. A higher plan lifts the limit.`;
}

/**
 * MAY THIS EVENT TAKE `adding` MORE PLAYERS INTO ITS FIELD? The door's form of
 * `fieldCapRefusal`: it counts who is in the field now (the confirmed), and
 * leaves the question alone where the ORGANIZER'S own limit is tighter than
 * the plan's (a field set to eight on a ten-player plan waits its ninth by
 * the waiting list's rule, which is the organizer's choice and not the plan's).
 */
export async function fieldAddRefusal(
  event: { id: string; organizationId: string; playerCountMode: string; manualPlayerCount: number; capacity: number },
  adding: number,
): Promise<string | null> {
  return fieldAddRefusalOn(event, adding, prisma);
}

/**
 * THE SAME QUESTION UNDER THE EVENT'S INTAKE LOCK (B178-b, F6). Every read it makes (the club's plan, the owner's
 * overrides, the count) goes through the lock's own transaction `tx`; `IntakeTx` is a type only
 * `withEventIntakeLock` hands out, so the shared client cannot be passed. The shared client inside the lock waited
 * on a pool connection its own transaction held, and timed out (P2028/P2024) under load.
 */
export async function fieldAddRefusalUnderLock(
  event: { id: string; organizationId: string; playerCountMode: string; manualPlayerCount: number; capacity: number },
  adding: number,
  tx: IntakeTx,
): Promise<string | null> {
  return fieldAddRefusalOn(event, adding, tx);
}

async function fieldAddRefusalOn(
  event: { id: string; organizationId: string; playerCountMode: string; manualPlayerCount: number; capacity: number },
  adding: number,
  db: Prisma.TransactionClient,
): Promise<string | null> {
  if (adding <= 0) return null;
  const cap = await fieldCapForOn(event.organizationId, db);
  if (cap === null) return null;
  const own = fieldLimitOf(event);
  if (own !== null && own < cap) return null;
  const inField = await db.player.count({ where: { eventId: event.id, status: "confirmed" } });
  return fieldCapRefusalOn(event.organizationId, inField + adding, inField, db);
}

/**
 * WHY PEOPLE ARE WAITING, when the PLAN is what holds the field (B178 R2): the sentence Entries shows beside the
 * waiting list. Null unless a cap applies, the organizer's own limit is not the tighter one, the field is full and
 * somebody waits. The words are `planFullWords` (plans.ts); this only decides whether they apply.
 */
export async function fieldFullNote(
  event: { id: string; organizationId: string; playerCountMode: string; manualPlayerCount: number; capacity: number },
): Promise<string | null> {
  const cap = await fieldCapFor(event.organizationId);
  if (cap === null) return null;
  const own = fieldLimitOf(event);
  if (own !== null && own < cap) return null;
  const [inField, waiting, sub] = await Promise.all([
    prisma.player.count({ where: { eventId: event.id, status: "confirmed" } }),
    prisma.player.count({ where: { eventId: event.id, status: "waitlisted" } }),
    prisma.subscription.findUnique({ where: { organizationId: event.organizationId }, select: { plan: true } }),
  ]);
  if (waiting === 0 || inField < cap) return null;
  return planFullWords(planFor(sub?.plan ?? DEFAULT_PLAN).name, cap, waiting);
}

/** Where an organization stands, whether or not limits are being enforced. */
export async function limitStatus(organizationId: string): Promise<OrgLimits> {
  const [sub, events, seats, enforced, overrides] = await Promise.all([
    prisma.subscription.findUnique({ where: { organizationId } }),
    activeEventCount(organizationId),
    staffSeatCount(organizationId),
    enforcementActive(organizationId),
    storedLimitOverrides(),
  ]);
  const plan = sub?.plan ?? DEFAULT_PLAN;
  return {
    plan: planFor(plan).key,
    enforced,
    activeEvents: limitCheck(plan, "activeEvents", events, overrides),
    staffSeats: limitCheck(plan, "staffSeats", seats, overrides),
  };
}

/**
 * May this organization add one more of something?
 *
 * Returns null to allow, or a message to show. Allows unconditionally while
 * enforcement is off — see `enforcementActive` above. The configured limit is
 * read through `limitCheck`, so an owner override moves the gate with it.
 */
export async function refusalFor(organizationId: string, limit: LimitKey): Promise<string | null> {
  if (!(await enforcementActive(organizationId))) return null;

  const [sub, overrides] = await Promise.all([
    prisma.subscription.findUnique({ where: { organizationId } }),
    storedLimitOverrides(),
  ]);
  const current =
    limit === "staffSeats" ? await staffSeatCount(organizationId) : await activeEventCount(organizationId);
  const result = limitCheck(sub?.plan ?? DEFAULT_PLAN, limit, current, overrides);
  return result.allowed ? null : (result.reason ?? "That would exceed your plan.");
}

/** Whether this person already holds a staff seat here, by the count's own rule. */
async function holdsSeat(organizationId: string, email: string): Promise<boolean> {
  const e = email.trim().toLowerCase();
  if (!e) return false;
  const [member, account] = await Promise.all([
    prisma.organizationMember.findFirst({
      where: { organizationId, role: { in: ["owner", "admin"] }, user: { email: { equals: e, mode: "insensitive" } } },
      select: { id: true },
    }),
    prisma.account.findFirst({
      where: { event: { organizationId, ...NOT_ARCHIVED }, role: { in: ["admin", "assistant"] }, email: { equals: e, mode: "insensitive" } },
      select: { id: true },
    }),
  ]);
  return !!member || !!account;
}

/**
 * MAY THIS PERSON BE GIVEN STAFF RIGHTS? The one seat question, asked of every
 * path that grants them — adding and PROMOTING, at the club and on an event.
 *
 * It was asked only when somebody was ADDED as staff (2026-09-30). Adding them
 * as a player and then promoting them on Staff & helpers, or promoting a club
 * Member to admin, took a seat with no check at all — a Par club's one
 * organizer seat held as many as anybody cared to promote.
 *
 * And somebody who ALREADY holds a seat takes no new one — the count is
 * deduplicated by email — so they are never refused: the club secretary made
 * organizer of a second tournament was refused at the cap before this.
 */
export async function seatRefusalFor(organizationId: string, email: string): Promise<string | null> {
  if (await holdsSeat(organizationId, email)) return null;
  return refusalFor(organizationId, "staffSeats");
}

/**
 * THE CAPACITY AN INTAKE COUNTS AGAINST lives in `waitlist.ts` now, as
 * `fieldLimitFor`: the field's own limit, tightened to the tier's field cap.
 *
 * It was `effectiveCapacity(organizationId, capacity)` here, and taking a bare
 * number is what let nine callers hand it the wrong one — the `capacity`
 * column, which stops being the limit the moment an organizer types a manual
 * target (2026-10-10). The replacement takes the tournament and decides which
 * column is the limit itself, so there is nothing for a caller to get wrong.
 * Deleted rather than kept beside it: a second door is how the first mistake
 * comes back.
 */
