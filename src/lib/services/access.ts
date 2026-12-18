import "server-only";
import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import type { Role } from "../roles";
import { byAddress } from "../domain/my-entry";
import type { SeatsHeld } from "../domain/staff-leaving";
import { isMatch } from "../tournament-shape";

/**
 * Two-level access resolution.
 *
 * A person's role in a tournament comes from either:
 *   - an explicit per-event Account ("Sam is an assistant on the club champs"), or
 *   - their organization membership ("Sam is a club admin, so runs every club event")
 *
 * Both are legitimate, and someone can have both at once. When they do, the
 * **higher** privilege wins: a club owner who also entered as a player must not
 * lose the ability to manage their own club's tournament. (Organizers who want
 * to see the player view have the "Viewing as" switch for that.)
 */

const RANK: Record<Role, number> = { player: 0, assistant: 1, admin: 2 };

/**
 * Who belongs to the ORGANIZATION without belonging to the CLUB.
 *
 * `OrganizationMember.role` defaults to "member" and has meant owner, admin or
 * member until now. A charity day needs a fourth kind of person: somebody
 * entered in one event who is not a member of anything — a sponsor, a
 * non-golfing guest, a table at the quiz night. They get a row so the club can
 * find them, and they must not thereby see the men's league.
 *
 * Listed rather than inferred, so the question is asked of a NAME rather than
 * of a rank. A role nobody has thought about — a typo, a value a later feature
 * adds — reads as a member and sees the club, which is the failure that shows
 * up immediately rather than the one that quietly leaks a calendar.
 */
export const ORG_GUEST_ROLES = ["guest"] as const;

export type RoleSource = "event" | "organization";

export interface EffectiveAccess {
  role: Role;
  /** Where the role came from — shown in the access UI so it's clear why
   *  someone has permissions they were never explicitly granted here. */
  source: RoleSource;
  /** The per-event Account id, when one exists. Empty for org-derived access. */
  accountId: string;
  /** Display name, from the Account when present, else the user record. */
  name: string;
}

function normalize(role: string): Role {
  return role === "admin" ? "admin" : role === "assistant" ? "assistant" : "player";
}

/** Organization roles that confer organizer rights on that org's events. */
function orgRoleGrantsAdmin(role: string): boolean {
  return role === "owner" || role === "admin";
}

/** The person at this address, read once for a draw of a screen: the two below and `organizationIdsFor` all start from it. */
export const userByEmail = cache(async (email: string) => prisma.user.findUnique({ where: { email }, select: { id: true, name: true } }));

/**
 * THE CLUBS WHOSE ROSTER THIS ADDRESS IS ON, as an active member (14 Dec 2026).
 *
 * The one place a roster row turns into belonging. `accessibleEvents` (what is
 * listed), `effectiveAccess` (what opens) and `hasAccess` (who may claim a
 * seat) all ask this, because they did not: the list read the roster and the
 * other two did not, so a rostered member saw their club's tournaments, pressed
 * one and was refused, and was told at the claim step there was nothing to claim.
 *
 * An inactive row (a lapsed member) counts for nothing, and an empty address is
 * nobody: the column defaults to "", so matching it would be every member a
 * club keeps without an email. `the-roster-is-asked-one-way.test.ts` refuses a
 * second copy.
 */
export async function clubsOnRosterOf(email: string): Promise<string[]> {
  const rows = await prisma.member.findMany({
    where: { ...byAddress(email), status: "active" },
    select: { organizationId: true },
  });
  return [...new Set(rows.map((m) => m.organizationId))];
}

/**
 * The name a club already has for this address: the seat's, else the active
 * roster row's, else "". For the first sign-in of somebody who was never asked
 * for a name (`proveAddress`), and only once the address is proved.
 */
export async function nameOnFileFor(email: string): Promise<string> {
  const [seat, member] = await Promise.all([
    prisma.account.findFirst({ where: { ...byAddress(email), name: { not: "" } }, orderBy: { id: "asc" }, select: { name: true } }),
    prisma.member.findFirst({ where: { ...byAddress(email), status: "active", name: { not: "" } }, orderBy: { id: "asc" }, select: { name: true } }),
  ]);
  return seat?.name ?? member?.name ?? "";
}

/**
 * The effective role for a person in one tournament, or null if they have no
 * access at all.
 */
export async function effectiveAccess(email: string, eventId: string): Promise<EffectiveAccess | null> {
  const [account, event, user] = await Promise.all([
    prisma.account.findUnique({ where: { eventId_email: { eventId, email } } }),
    prisma.event.findUnique({ where: { id: eventId }, select: { organizationId: true, shape: true } }),
    userByEmail(email),
  ]);

  const fromEvent: EffectiveAccess | null = account
    ? { role: normalize(account.role), source: "event", accountId: account.id, name: account.name }
    : null;

  let fromOrg: EffectiveAccess | null = null;
  if (user && event) {
    const membership = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: event.organizationId, userId: user.id } },
    });
    if (membership && orgRoleGrantsAdmin(membership.role)) {
      fromOrg = { role: "admin", source: "organization", accountId: "", name: user.name || email };
    } else if (membership && !(ORG_GUEST_ROLES as readonly string[]).includes(membership.role)) {
      /**
       * A PLAIN MEMBER, AND THIS MUST AGREE WITH `accessibleEvents`.
       *
       * These are two functions answering one question — "may this person open
       * this tournament" — from opposite ends: one lists, one checks. When
       * club-wide visibility was added to the list alone, the club's events
       * appeared on a member's screen and then refused to open, because
       * `enterTournament` asks THIS one and it returned null. A list of doors
       * that are all locked is worse than no list.
       *
       * So the same rule, spelled the same way: membership grants `player`,
       * guests are excluded, and an explicit Account still wins on rank below.
       * If one of these two ever changes, the other has to change with it —
       * `a-member-can-watch-not-play.audit.test.ts` drives both.
       */
      fromOrg = { role: "player", source: "organization", accountId: "", name: user.name || email };
    }
  }

  /**
   * AND THE CLUB'S ROSTER, WHICH MUST AGREE WITH `accessibleEvents` AS WELL.
   *
   * The same fault as the one above, made again: the roster was added to the
   * list (10 Oct 2026) and not here, so a member the organizer imported saw the
   * club's tournaments and was refused by every one. `player`, only where
   * nothing else answered, and never a casual round: that is a few friends'
   * game, and being on a list kept by the person who set it up is no way in.
   */
  if (!fromEvent && !fromOrg && event && !isMatch(event.shape)) {
    if ((await clubsOnRosterOf(email)).includes(event.organizationId)) {
      return { role: "player", source: "organization", accountId: "", name: user?.name || email };
    }
  }

  if (fromEvent && fromOrg) return RANK[fromOrg.role] > RANK[fromEvent.role] ? fromOrg : fromEvent;
  return fromEvent ?? fromOrg;
}

/** The roles of an event that are a seat on its staff: they run it, where a player opens it. */
const EVENT_STAFF = ["admin", "assistant"];

/** Every staff seat this person holds on the club's events, and which of those events nobody else organizes. */
async function staffSeatsOf(tx: Prisma.TransactionClient, organizationId: string, email: string) {
  const seats = await tx.account.findMany({
    where: { event: { organizationId }, role: { in: EVENT_STAFF }, ...byAddress(email) },
    select: { id: true, eventId: true, name: true, role: true, event: { select: { name: true } } },
    orderBy: [{ event: { createdAt: "asc" } }, { id: "asc" }],
  });
  const others = seats.length
    ? await tx.account.findMany({
        where: { eventId: { in: seats.map((s) => s.eventId) }, role: "admin", id: { notIn: seats.map((s) => s.id) } },
        select: { eventId: true },
      })
    : [];
  const organized = new Set(others.map((o) => o.eventId));
  return { seats, alone: seats.filter((s) => s.role === "admin" && !organized.has(s.eventId)) };
}

/** What ends if this person stops being club staff, for the question a screen asks first (`domain/staff-leaving.ts`). */
export async function seatsHeldAt(organizationId: string, email: string, tx: Prisma.TransactionClient = prisma): Promise<SeatsHeld> {
  const { seats, alone } = await staffSeatsOf(tx, organizationId, email);
  return { running: new Set(seats.map((s) => s.eventId)).size, alone: alone.map((s) => s.event.name) };
}

/**
 * LEAVING A CLUB'S STAFF ENDS EVERY EVENT SEAT (Golf Product Lead, 14 Dec 2026). A person's role comes from two places
 * (`effectiveAccess`), and both end together: this is called in the SAME transaction as the club seat, by every door that
 * takes one away: removed, made a Member or a Guest, or leaving.
 *
 *   their seats   every organizer and assistant role on this club's events ends. Where they are entered to play, the account
 *                 stays as a player's (`syncPlayerAccount` made it one); their entries and results are never touched.
 *   `heir`        an event left with no organizer is given one in the same breath, so none is ever without. The caller names
 *                 them: the person pressing, or whoever a leaver chose.
 *
 * Every event says it in its own log. Answers the names of the events handed over, for the screen to say.
 */
export async function endStaffAccess(
  tx: Prisma.TransactionClient,
  organizationId: string,
  email: string,
  by: {
    /** Who takes an event left with no organizer. Null where the caller has already refused that case. */
    heir: { email: string; name: string } | null;
    /** Who pressed. */
    actor: string;
    /** "was removed from the club", "was made a Member of the club", "left the club". */
    because: string;
  },
): Promise<{ handedOver: string[] }> {
  const { seats, alone } = await staffSeatsOf(tx, organizationId, email);
  if (seats.length === 0) return { handedOver: [] };
  // A caller that forgot the heir is refused here rather than leaving an event with nobody.
  if (alone.length > 0 && !by.heir) throw new Error("endStaffAccess: an event would be left with no organizer, and nobody was named to take it");

  const entered = new Set(
    (
      await tx.player.findMany({
        where: { eventId: { in: seats.map((s) => s.eventId) }, ...byAddress(email), status: { not: "withdrawn" } },
        select: { eventId: true },
      })
    ).map((p) => p.eventId),
  );
  await tx.account.updateMany({ where: { id: { in: seats.filter((s) => entered.has(s.eventId)).map((s) => s.id) } }, data: { role: "player" } });
  await tx.account.deleteMany({ where: { id: { in: seats.filter((s) => !entered.has(s.eventId)).map((s) => s.id) } } });

  const heir = by.heir;
  const takes = new Set(alone.map((s) => s.eventId));
  if (heir && takes.size > 0) {
    const held = await tx.account.findMany({ where: { eventId: { in: [...takes] }, ...byAddress(heir.email) }, select: { id: true, eventId: true } });
    await tx.account.updateMany({ where: { id: { in: held.map((h) => h.id) } }, data: { role: "admin" } });
    const has = new Set(held.map((h) => h.eventId));
    await tx.account.createMany({
      data: [...takes]
        .filter((eventId) => !has.has(eventId))
        .map((eventId) => ({ eventId, email: heir.email.trim().toLowerCase(), name: heir.name || heir.email, role: "admin" })),
    });
  }

  await tx.auditLog.createMany({
    data: seats.map((s) => ({
      eventId: s.eventId,
      actor: by.actor,
      action: "staff.ended",
      detail: `${s.name || email} ${by.because} and no longer helps run this event.${takes.has(s.eventId) && heir ? ` ${heir.name || heir.email} organizes it now.` : ""}`,
    })),
  });
  return { handedOver: [...new Map(alone.map((s) => [s.eventId, s.event.name])).values()] };
}

export interface AccessReportEvent {
  id: string;
  name: string;
  dates: string;
}

export interface AccessReportPerson {
  email: string;
  name: string;
  /** Organization role, or null for someone who only holds per-event roles. */
  orgRole: string | null;
  /** OrganizationMember id, for the staff controls. Null when not a member. */
  memberId: string | null;
  /** Whether this email has ever signed in (claimed a password). */
  hasLogin: boolean;
  /**
   * Added as staff by somebody else and not back since. While true, `name` is
   * blank and `hasLogin` is false WHATEVER the account holds: the inviter typed
   * an address, and an address must not buy the name of the account behind it
   * or the fact that it exists (2026-10-11).
   */
  invited?: boolean;
  /** Effective role per event, keyed by event id. Absent = no access. */
  access: Record<string, { role: Role; source: RoleSource }>;
  /** What ends if they stop being club staff, for the question asked before the press. Club staff only. */
  seats?: SeatsHeld;
}

export interface AccessReport {
  events: AccessReportEvent[];
  people: AccessReportPerson[];
}

/**
 * Who can reach what, across an entire organization.
 *
 * Answers a question the per-event access screen can't: "what can this person
 * actually see?" — which matters once access can be inherited from a club role
 * rather than granted event by event.
 *
 * Covers organization staff and anyone holding a role on one of its events,
 * including players, so it doubles as the club-wide people list that per-event
 * rosters can't provide.
 */
export async function organizationAccessReport(organizationId: string): Promise<AccessReport> {
  const [events, members, accounts] = await Promise.all([
    prisma.event.findMany({
      // The club's tournaments. This report answers "who can see what across
      // the club", and a casual round is not the club's — it is four people's
      // own game, and listing every Sunday fourball buries the events the
      // report exists for.
      where: { organizationId, shape: { not: "match" } },
      select: { id: true, name: true, dates: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.organizationMember.findMany({
      where: { organizationId },
      select: { id: true, role: true, invitedUnseenAt: true, user: { select: { email: true, name: true, password: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.account.findMany({
      where: { event: { organizationId } },
      select: { eventId: true, email: true, name: true, role: true },
    }),
  ]);

  const eventIds = new Set(events.map((e) => e.id));
  const people = new Map<string, AccessReportPerson>();

  const ensure = (email: string, name: string): AccessReportPerson => {
    const existing = people.get(email);
    if (existing) {
      if (!existing.name && name) existing.name = name;
      return existing;
    }
    const created: AccessReportPerson = {
      email,
      name,
      orgRole: null,
      memberId: null,
      hasLogin: false,
      access: {},
    };
    people.set(email, created);
    return created;
  };

  // Organization staff first — they set the baseline.
  for (const m of members) {
    const unseen = m.invitedUnseenAt !== null;
    const person = ensure(m.user.email, unseen ? "" : m.user.name);
    person.orgRole = m.role;
    person.memberId = m.id;
    person.hasLogin = unseen ? false : !!m.user.password;
    person.invited = unseen;
    person.seats = await seatsHeldAt(organizationId, m.user.email);
    if (orgRoleGrantsAdmin(m.role)) {
      for (const e of events) person.access[e.id] = { role: "admin", source: "organization" };
    }
  }

  // Explicit per-event roles, which win where they grant more.
  for (const a of accounts) {
    if (!eventIds.has(a.eventId)) continue;
    const person = ensure(a.email, a.name);
    const role = normalize(a.role);
    const existing = person.access[a.eventId];
    if (!existing || RANK[role] > RANK[existing.role]) {
      person.access[a.eventId] = { role, source: "event" };
    }
  }

  // Fill in login status for people who aren't organization members.
  const unknown = [...people.values()].filter((p) => p.memberId === null).map((p) => p.email);
  if (unknown.length) {
    const users = await prisma.user.findMany({
      where: { email: { in: unknown } },
      select: { email: true, password: true, name: true },
    });
    for (const u of users) {
      const person = people.get(u.email);
      if (!person) continue;
      person.hasLogin = !!u.password;
      if (!person.name && u.name) person.name = u.name;
    }
  }

  // Staff first, then most access, then alphabetical — the order someone
  // scanning for "who has too much access" would want.
  const ordered = [...people.values()].sort((a, b) => {
    if (!!a.orgRole !== !!b.orgRole) return a.orgRole ? -1 : 1;
    const diff = Object.keys(b.access).length - Object.keys(a.access).length;
    if (diff !== 0) return diff;
    return (a.name || a.email).localeCompare(b.name || b.email);
  });

  return { events, people: ordered };
}

export interface AccessibleEvent {
  eventId: string;
  role: Role;
  source: RoleSource;
}

/**
 * Every tournament this person can open — those they hold an Account on, plus
 * every event belonging to an organization they own or administer.
 *
 * Without the second half, a club admin couldn't even see the events their
 * colleagues created, which defeats the point of a shared tenant.
 */
export async function accessibleEvents(email: string): Promise<AccessibleEvent[]> {
  const user = await userByEmail(email);

  const accounts = await prisma.account.findMany({
    where: { email },
    select: { eventId: true, role: true },
  });

  const byEvent = new Map<string, AccessibleEvent>();
  for (const a of accounts) {
    byEvent.set(a.eventId, { eventId: a.eventId, role: normalize(a.role), source: "event" });
  }

  if (user) {
    const adminOrgs = await prisma.organizationMember.findMany({
      where: { userId: user.id, role: { in: ["owner", "admin"] } },
      select: { organizationId: true },
    });
    if (adminOrgs.length) {
      const orgEvents = await prisma.event.findMany({
        where: { organizationId: { in: adminOrgs.map((m) => m.organizationId) } },
        select: { id: true },
      });
      for (const e of orgEvents) {
        const existing = byEvent.get(e.id);
        // Org-derived admin only upgrades; never demote an explicit event role.
        if (!existing || RANK[existing.role] < RANK.admin) {
          byEvent.set(e.id, { eventId: e.id, role: "admin", source: "organization" });
        }
      }
    }

    /**
     * AND A PLAIN MEMBER REACHES THEIR OWN CLUB'S TOURNAMENTS — BUT A GUEST
     * DOES NOT.
     *
     * The exception is the charity day, and it is a real one. A club running
     * one enters people who are not golfers and not members: sponsors, a
     * quiz-night table, somebody's employer. They belong to that ONE event and
     * the club has every reason not to show them the men's league, the
     * committee's calendar, or the membership of every other tournament it
     * runs.
     *
     * So club-wide visibility follows MEMBERSHIP, not mere presence in the
     * organization. A guest keeps whatever `Account` rows they were given, so
     * they still reach the event they were invited to and nothing else — which
     * is the behaviour everyone had before this block existed.
     *
     * "Upgrade them to a member" is one field: `role` from `guest` to
     * `member`, and the whole club opens. That is the reversible direction,
     * which is the one to build.
     *
     *
     * `OrganizationMember.role` defaults to "member", and the query above asks
     * only for owners and admins — so somebody who belongs to the club could
     * open NOTHING unless an organizer had added them to a specific tournament
     * by hand. A member browsing what their club is running, and entering
     * themselves, was not possible at all.
     *
     * That is the shape every club system has: you sign in, you see your
     * club's events with their status, you put your name down. Golf Genius and
     * ForeTees both work that way, and it is what Ajay asked for on
     * 2026-09-17.
     *
     * THE ROLE IS `player`, AND THAT IS SAFE BECAUSE WRITES ARE GATED ON THE
     * FIELD, NOT ON THE ROLE. `assertOwnCard` resolves `ownPlayerIds(eventId,
     * email)` and refuses anything outside it; a member who is not entered has
     * no `Player` row, so that set is empty and every card write is refused.
     * The same shape guards the rest — `assertEventPlayer` insists the player
     * is in THIS tournament. Being able to watch is not being able to play,
     * and the app already drew that line where it belongs.
     *
     * It never upgrades: `RANK` keeps an explicit Account role, so a member who
     * is also this event's assistant stays an assistant.
     */
    const memberOrgs = await prisma.organizationMember.findMany({
      where: { userId: user.id, role: { notIn: [...ORG_GUEST_ROLES] } },
      select: { organizationId: true },
    });
    if (memberOrgs.length) {
      const clubEvents = await prisma.event.findMany({
        where: { organizationId: { in: memberOrgs.map((m) => m.organizationId) } },
        select: { id: true },
      });
      for (const e of clubEvents) {
        if (!byEvent.has(e.id)) {
          byEvent.set(e.id, { eventId: e.id, role: "player", source: "organization" });
        }
      }
    }
  }

  /**
   * AND A MEMBER ON THE CLUB'S ROSTER IS ONE OF ITS MEMBERS (2026-10-10).
   *
   * A society imported its 110 members — names, emails, handicaps — and every
   * one of them who signed in read "No tournaments yet": the roster is a list
   * the organizer keeps, and only an `OrganizationMember` row (a join request
   * approved) opened the club's calendar. Every club system links the two by
   * email; that IS how "sign in and enter" works for a club's membership.
   *
   * What it grants is what the block above grants a member: the club's
   * tournaments, to watch and to enter themselves — `player`, never staff, and
   * never an upgrade of an explicit role. It is no wider than the public
   * sign-up link, which takes anyone's name and email already; card writes are
   * gated on the player's OWN entry (`assertOwnCard`), not on this. An INACTIVE
   * roster row (a lapsed member) grants nothing.
   *
   * A casual round is left out, here and in `effectiveAccess`, which MUST AGREE.
   */
  const rosteredAt = await clubsOnRosterOf(email);
  if (rosteredAt.length) {
    const clubEvents = await prisma.event.findMany({
      where: { organizationId: { in: rosteredAt }, shape: { not: "match" } },
      select: { id: true },
    });
    for (const e of clubEvents) {
      if (!byEvent.has(e.id)) byEvent.set(e.id, { eventId: e.id, role: "player", source: "organization" });
    }
  }

  return [...byEvent.values()];
}

/**
 * Whether this email already belongs to somebody here.
 *
 * ONE QUESTION, ONE ANSWER. Sign-in, claiming an account and signing up all
 * need to know it, and each worked it out for itself — so they disagreed, and
 * the disagreement had teeth.
 *
 * AND THE CLUB'S ROSTER IS A THIRD WAY (14 Dec 2026): a member the organizer
 * imported has neither of the two rows below, and was told the same lies.
 *
 * There are two ways to belong, exactly as there are two ways to be reachable
 * by email (see `organizationsFor`, and the same fault fixed there). `Account`
 * is access to ONE EVENT — a player or an event admin, keyed by `eventId` and
 * email. `OrganizationMember` is club-level staff, created by
 * `addOrganizationMember`, which writes no `Account` row at all.
 *
 * Both auth paths looked only at `Account`, so an assistant invited to a club
 * but not yet added to a specific event was invisible to every route in:
 *
 *   log in  -> no Account, so no needsClaim; fell through to
 *              "Wrong email or password", which is a lie — the email is right
 *              and there simply is no password yet
 *   claim   -> never routed there, and refused anyway with
 *              "No tournament access found for this email"
 *   forgot  -> requestPasswordReset only sends when a password already exists,
 *              so nothing arrived and it reported success regardless
 *   sign up -> silently upserted a password onto their existing row
 *
 * Which left sign-up as the only working door, entered with no sign that it was
 * attaching to an invitation rather than creating something new.
 *
 * It lives here rather than beside the actions because a `"use server"` file
 * turns every export into a public HTTP endpoint, and this one answers "does
 * this address have an account?" — precisely the question the reset flow goes
 * to such lengths not to answer. As a service export it is reachable by the
 * actions and testable against real rows, without being callable from outside.
 */
export async function hasAccess(email: string): Promise<boolean> {
  const clean = email.trim().toLowerCase();
  if (!clean) return false;
  const [events, orgs, rosters] = await Promise.all([
    prisma.account.count({ where: { email: clean } }),
    prisma.organizationMember.count({ where: { user: { email: clean } } }),
    clubsOnRosterOf(clean),
  ]);
  return events > 0 || orgs > 0 || rosters.length > 0;
}
