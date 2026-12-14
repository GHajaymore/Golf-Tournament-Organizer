import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import {
  limitCheck,
  planFor,
  effectiveLimit,
  enforcementEnabled,
  DEFAULT_PLAN,
  type LimitKey,
  type LimitOverrides,
  type LimitResult,
} from "../plans";
import { isLaunched } from "../domain/lifecycle-state";
import { runsOverWeeks } from "../domain/runs-over-weeks";
import { storedLimitOverrides } from "./platform-limits";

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
  return (await activeEvents(organizationId)).length;
}

/**
 * The tournaments that count, oldest first: the same rows `activeEventCount` counts, so the screen that names the one in the way
 * and the gate that refuses cannot disagree about which it is. `db`: the transaction that holds the club's turn
 * (`services/event-limit.ts`), so the count sees what the press before it wrote.
 */
export async function activeEvents(
  organizationId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<Array<{ id: string; name: string; status: string }>> {
  const open = await db.event.findMany({
    where: { organizationId, NOT: { status: "completed" }, shape: { not: "match" }, ...NOT_ARCHIVED },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      status: true,
      shape: true,
      leaguePoints: true,
      attendanceMode: true,
      stages: { select: { type: true, playedOn: true } },
    },
  });
  // A knockout or a league that runs over weeks is not "at a time" (Ajay, 2026-12-06): see `runsOverWeeks`.
  return open
    .filter((e) => !runsOverWeeks({ ...e, published: isLaunched(e.status), rounds: e.stages }))
    .map((e) => ({ id: e.id, name: e.name, status: e.status }));
}

/** What a club's plan allows at once, read once before the press takes its turn. */
export interface EventAllowance {
  organizationId: string;
  plan: string;
  overrides: LimitOverrides;
}

/** The club's event allowance, or null where no limit is asked: not enforced for this club, or a plan with no limit. */
export async function eventAllowanceFor(organizationId: string): Promise<EventAllowance | null> {
  if (!(await enforcementActive(organizationId))) return null;
  const [sub, overrides] = await Promise.all([
    prisma.subscription.findUnique({ where: { organizationId } }),
    storedLimitOverrides(),
  ]);
  const plan = sub?.plan ?? DEFAULT_PLAN;
  return effectiveLimit(planFor(plan), "activeEvents", overrides) === null ? null : { organizationId, plan, overrides };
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
  /**
   * NEVER FOR THE DEMO CLUB (2026-10-24). It is not a customer: it is on no
   * plan, pays nothing and is refused nothing, whatever the master switch says
   * (docs/claude/demo-club.md). Asked first, so no limit below can reach it.
   */
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { isDemo: true } });
  if (org?.isDemo) return false;
  if (enforcementEnabled(await storedLimitOverrides())) return true;
  const sub = await prisma.subscription.findUnique({ where: { organizationId } });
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
  if (!(await enforcementActive(organizationId))) return null;
  const [sub, overrides] = await Promise.all([
    prisma.subscription.findUnique({ where: { organizationId } }),
    storedLimitOverrides(),
  ]);
  return effectiveLimit(planFor(sub?.plan ?? DEFAULT_PLAN), "playersPerEvent", overrides);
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
