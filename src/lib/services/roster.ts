import "server-only";
import type { Event, Prisma } from "@prisma/client";
import { prisma } from "../db";
import { handicapPolicyOf, refuseHandByHand } from "../domain/handicap-policy";
import { clubHandicapBody, homeBodyId } from "../domain/handicap-body";
import { contactGap, type ContactNeeds } from "../domain/registration-intake";
import { enteredIn, planWholeRoster, type LeftOutWhy } from "../domain/roster-entry";
import { askedInEighteens, eighteenHoleFigure, indexKind, kindOfFigure, saidKind, storedIndex, type StoredIndex } from "../domain/stored-index";
import { idKey, numberKey, whoIsEntering } from "../domain/entry-member";
import { membersAlreadyIn } from "../domain/roster-link";
import { phoneRequiredFor } from "../plans";
import { textChoiceAfter } from "../domain/sms";

/**
 * Which contact details THIS tournament requires of every member it enters.
 *
 * A mobile where the organizer has asked for one, on any plan
 * (`phoneRequiredFor`). No email (Ajay, 2026-11-07): a member without one is
 * entered, and an email-only tournament turns Round Codes on for them
 * (`codesOnForAnEntryWithoutEmail`). The one place both the add action and the
 * roster picker ask, so they cannot answer differently — see `contactGap`.
 */
export async function entryContactNeeds(event: Event): Promise<ContactNeeds> {
  return { phone: phoneRequiredFor(event.requirePhone) };
}

/**
 * The club roster — the primary record of who plays here.
 *
 * Tournaments draw from this list rather than each event holding its own
 * island of names, which is what makes "add the Tuesday league" one click and
 * lets a member's history span seasons.
 */

export interface RosterMember {
  id: string;
  name: string;
  email: string;
  phone: string;
  ghin: string;
  homeClub: string;
  gender: string;
  preferredTee: string;
  memberNumber: string;
  handicap: number;
  handicapType: string;
  handicapSource: string;
  status: string;
  notes: string;
  /** How many tournaments this member has entered. */
  entryCount: number;
  /** A casual round holds them too, which is not counted above and still keeps them from being removed (`deleteMember`). */
  inCasual: boolean;
  /** Most recent event they entered, for the "last played" column. */
  lastEvent: string;
}

/** The organization whose roster an event draws from. */
export async function organizationIdForEvent(eventId: string): Promise<string | null> {
  if (!eventId) return null;
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { organizationId: true } });
  return event?.organizationId ?? null;
}

/** The members of the club who already have an entry in this event (`membersAlreadyIn`): `upsertMember`'s `taken`. An edit leaves its own entry out. */
export async function membersInTheEvent(organizationId: string, eventId: string, exceptPlayerId = ""): Promise<Set<string>> {
  const [players, members] = await Promise.all([
    prisma.player.findMany({ where: { eventId }, select: { id: true, name: true, memberId: true, email: true } }),
    prisma.member.findMany({ where: { organizationId }, select: { id: true, name: true, email: true } }),
  ]);
  return membersAlreadyIn(players.filter((p) => p.id !== exceptPlayerId), members);
}

/**
 * Every member of a club, active first.
 *
 * Inactive members are included rather than filtered here: they still need to
 * be visible on the roster screen (that's where you'd reactivate one), and the
 * places that must exclude them — "add to tournament" — filter explicitly.
 */
export async function loadRoster(organizationId: string): Promise<RosterMember[]> {
  const members = await prisma.member.findMany({
    where: { organizationId },
    include: {
      _count: { select: { entries: true } },
      entries: {
        /**
         * TOURNAMENT entries only.
         *
         * This feeds `entryCount` and `lastEvent` on the roster — "how many
         * of the club's events has this member played, and which was the last
         * one". A casual round is not one of the club's events: it has no
         * field, no flights and no committee, and it deletes itself in a day.
         *
         * Both columns read wrong without this. A member's history was
         * inflated by every Sunday fourball they had been picked into, and
         * "last event" showed a game that would not exist tomorrow — under an
         * auto-generated title like "Ada & Bo v Cal & Dee".
         */
        where: { event: { shape: { not: "match" } } },
        select: { event: { select: { name: true, createdAt: true } } },
        orderBy: { event: { createdAt: "desc" } },
      },
    },
    orderBy: { name: "asc" },
  });

  return members.map((m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    phone: m.phone,
    ghin: m.ghin,
    homeClub: m.homeClub,
    gender: m.gender,
    preferredTee: m.preferredTee,
    memberNumber: m.memberNumber,
    handicap: m.handicap,
    handicapType: m.handicapType,
    handicapSource: m.handicapSource,
    status: m.status,
    notes: m.notes,
    entryCount: m.entries.length,
    inCasual: m._count.entries > m.entries.length,
    lastEvent: m.entries[0]?.event.name ?? "",
  }));
}

export interface RosterCandidate {
  id: string;
  name: string;
  email: string;
  handicap: number;
  handicapType: string;
  memberNumber: string;
  /** True when this member is already entered in the event being filled. */
  entered: boolean;
  /**
   * What this member lacks to be entered in THIS tournament, or null — the
   * same answer `addMembersToEvent` refuses them for (`contactGap`), shown
   * before the tick rather than after the click.
   */
  missing: "mobile" | null;
  /** Why the one press ("Add all …") would leave them out, or null where it would put them in, or they are in (`planWholeRoster`). */
  leftOut: LeftOutWhy | null;
}

/**
 * THE CLUB'S ACTIVE ROSTER AND THIS EVENT'S ENTRIES, READ ON ONE CLIENT, for `planWholeRoster`: the screen reads it to count
 * before the press, and `addWholeRosterToEvent` reads it again under the entry lock before it writes. By name and then by id: of two
 * records of one name only one goes in, and left to the database's own order the screen and the press could each choose another.
 */
export async function wholeRosterOn(db: Prisma.TransactionClient, organizationId: string, eventId: string) {
  const members = await db.member.findMany({
    where: { organizationId, status: "active" },
    include: { entries: { select: { standing: true } } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  const entries = await db.player.findMany({
    where: { eventId },
    select: { memberId: true, name: true, email: true, status: true, ghin: true, member: { select: { ghin: true, memberNumber: true } } },
  });
  // What tells an entry apart from a namesake, as Add player and the entry list read it (`enteredKeys`): its own handicap ID, else its member's.
  const field = entries.map(({ member, ...p }) => ({ ...p, ownGhin: p.ghin, ghin: p.ghin || member?.ghin || "", memberNumber: member?.memberNumber ?? "" }));
  return { members, field };
}

/**
 * The roster as a picker for one event: active members, flagged with whether
 * they're already in the field so the UI can disable rather than hide them
 * (hiding makes an organizer think the member is missing from the club).
 */
export async function rosterForEvent(eventId: string): Promise<RosterCandidate[]> {
  const organizationId = await organizationIdForEvent(eventId);
  if (!organizationId) return [];

  const [{ members, field }, event] = await Promise.all([
    wholeRosterOn(prisma, organizationId, eventId),
    prisma.event.findUnique({ where: { id: eventId } }),
  ]);
  const needs: ContactNeeds = event ? await entryContactNeeds(event) : { phone: false };

  // As the add itself asks (`enteredIn`).
  const isIn = enteredIn(field);
  const leftOut = new Map(planWholeRoster(members, field, needs).leftOut.map((l) => [l.id, l.why]));

  return members.map((m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    handicap: m.handicap,
    handicapType: m.handicapType,
    memberNumber: m.memberNumber,
    entered: isIn(m),
    missing: contactGap(m, needs),
    leftOut: leftOut.get(m.id) ?? null,
  }));
}

export interface MemberIdentity {
  name: string;
  email?: string;
  phone?: string;
  ghin?: string;
  /** The club's membership number, where the door was given one (the entry list's "member number" column). */
  memberNumber?: string;
  /** The body `ghin` is with — "" for the club's own; a visitor's is their country's. Staff only. */
  handicapBodyId?: string;
  homeClub?: string;
  gender?: string;
  preferredTee?: string;
  handicap?: number;
  /** "9" | "18", or "" for a caller that was not told. Required: a figure without its kind was doubled (H13, `storedIndex`). */
  handicapType: string;
  handicapSource?: string;
  /**
   * The entry is a GUEST (not a club member). Required, so the compiler lists every
   * door that writes a roster row the day this question is asked of it.
   *
   * A guest is never matched onto a roster row automatically (the no-email identity
   * design, §4.3 point 2). A guest has no email, so the lookup fell to the name, and
   * a guest called "Rob Hale" became the member Rob Hale: the entry was linked to his
   * row and, from a staff door, the guest's typed index was written over his. A guest
   * always gets a row of their own (§4.3 step 3); joining it to a member is a press
   * somebody makes, later.
   */
  guest: boolean;
}

/**
 * Who is writing this roster row, and therefore whose word the index is.
 *
 * Required rather than defaulted, on purpose. A default would be the wrong
 * answer for whichever kind of caller forgot to pass it, and the caller that
 * forgets is exactly the one that matters — see the note on `upsertMember`.
 */
export type MemberWriter =
  /** An organizer, acting inside the club with a session. Their typed index is
   *  the club's answer, subject to the club's handicap policy. */
  | "staff"
  /** Public self-registration. No session, no identity beyond a form: an
   *  entrant may complete their own roster row but never restate somebody
   *  else's index. */
  | "public"
  /** An organizer correcting an entry's details. Fills the roster's gaps and
   *  never restates an existing member's index: that is `setPlayerIndex`, which
   *  asks first and leaves a line in the history (2026-10-16 — this path used
   *  to push every handicap edit on Registration through to Members silently). */
  | "staff-details";

/** What `upsertMember` reads of every member of a club to find who somebody is, and what a list of them (`pinned.held`) holds. */
export const MEMBER_HELD = { id: true, name: true, email: true, ghin: true, memberNumber: true, handicap: true, handicapSource: true } as const;
export type HeldMember = { id: string; name: string; email: string; ghin: string; memberNumber: string; handicap: number; handicapSource: string };

/**
 * Find this person on the club roster, or add them.
 *
 * Every path that puts someone in a tournament goes through here, so entering
 * a player is also how they join the roster — an organizer never has to
 * maintain the club list as a separate chore.
 *
 * WHO THEY ARE is `whoIsEntering` (`domain/entry-member.ts`, 22 Dec 2026), the
 * one answer every Entries door asks: the name first (capitals and accents
 * aside), then the handicap ID, the email and the member number. It used to be
 * the email without the name, or the name alone with whichever member of it the
 * database gave first, so a father and a son of one name were written over each
 * other and a family address filed one person on another's record. Where
 * nothing settles who it is, NOTHING is written and null is returned: the entry
 * stands, filed under nobody. A PUBLIC door links only the member holding the
 * address it proved. A GUEST is matched onto nobody and always gets a row of
 * their own (`MemberIdentity.guest`). An entry already filed under a member
 * keeps them (`pinned.known`: Edit, Golf 22 Dec Q2), and nobody is found again.
 * Details on an existing member are filled in but not overwritten: a blank
 * phone in a CSV should not wipe the number the club already had.
 *
 * THE HANDICAP IS THE EXCEPTION, and it was the wrong kind of exception.
 *
 * It was overwritten on every upsert, reasoned as "the one field the latest
 * entry is authoritative for — it's what the organizer just typed". True of an
 * organizer; six callers reach this and one of them is PUBLIC SELF-
 * REGISTRATION, which has no session at all. Anyone who knew a member's email
 * address could enter a tournament as them and restate their Handicap Index,
 * and `Member.handicap` is what every future event snapshots.
 *
 * It also walked straight past the club's handicap policy. `refuseHandByHand`
 * exists for that and its own docstring says why — "the action behind it is a
 * public HTTP endpoint and will be called with whatever the caller likes" —
 * but it was called from exactly ONE of the seven places that can set an
 * index. So under `handicapPolicy: "ghin"` an unauthenticated stranger could
 * do what the club's own organizer is refused.
 *
 * Both checks now live here, where every path has to pass through them,
 * rather than in a guard six callers must remember. That is CLAUDE.md's rule
 * about guards, and this is the case it was written about.
 */
export async function upsertMember(
  organizationId: string,
  input: MemberIdentity,
  writer: MemberWriter,
  /** The client to write on: the shared one, or a transaction's, so a press that may be refused leaves nothing behind. */
  db: Prisma.TransactionClient = prisma,
  /**
   * `known`: the member the entry is already filed under, which an edit keeps. `taken`: members who already have an
   * entry in the event, or were given one earlier in this press, never chosen twice. Add player, Edit, the entry list and
   * "Add to the roster" pass it. A guest is matched onto nobody, so his doors need none; and the entry link finds a member
   * only by the address the entrant has proved, and writes no index on him.
   *
   * `held`: every member of the club (`MEMBER_HELD`), read ONCE by a caller that puts in a whole list, and kept as the club has
   * them by each call: who it adds and what it fills in is there for the next line. Without it they are read here, which is right
   * for one person: a list of 300 at a club of 2,000 read 2,000 rows 300 times over.
   *
   * `made`: told of every row this call CREATED, and of no other: a member found, or made by somebody else at the same moment, is
   * not in it. For a press that may yet find its line was not needed, and must take back its own row and nobody else's.
   */
  pinned: { known?: string | null; taken?: ReadonlySet<string>; held?: HeldMember[]; made?: Set<string> } = {},
): Promise<string | null> {
  const name = input.name.trim();
  if (!organizationId || !name) return null;
  // A guest's row holds no email, as a guest's entry holds none.
  const email = input.guest ? "" : (input.email ?? "").trim().toLowerCase();

  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { handicapPolicy: true, handicapAuthorityId: true, country: true },
  });
  // A guest is matched onto nobody: always a row of their own (`guest` above).
  let existing = input.guest || !pinned.known ? null : await db.member.findFirst({ where: { id: pinned.known, organizationId } });
  // The address a NEW member may carry: none where another member of the club holds it (`whoIsEntering`).
  let newEmail = email;
  if (!input.guest && !existing) {
    const held: readonly HeldMember[] = pinned.held ?? (await db.member.findMany({ where: { organizationId }, select: MEMBER_HELD }));
    const who = whoIsEntering(
      {
        name,
        email,
        ghin: input.ghin ?? "",
        memberNumber: input.memberNumber ?? "",
        handicap: (input.handicapSource ?? "manual") !== "none" && Number.isFinite(input.handicap) ? (input.handicap as number) : null,
      },
      held.map((m) => ({ ...m, handicap: m.handicapSource === "none" ? null : m.handicap })),
      writer === "public" ? "public" : "staff",
      pinned.taken,
    );
    // Nothing settles who it is: nobody is written, linked or made (design 6.2).
    if (who.is === "unsure") return null;
    if (who.is === "member") existing = await db.member.findFirst({ where: { id: who.id, organizationId } });
    else newEmail = who.email;
  }
  const policy = handicapPolicyOf(org?.handicapPolicy);
  const body = clubHandicapBody(org ?? {});
  // A visitor's own body is the club's word, never a public form's: saying
  // "I'm with Golf Canada" would otherwise walk any stranger past the club's
  // rule about typed indexes.
  const theirBody = writer === "staff" ? homeBodyId(input.handicapBodyId) : "";
  // WHICH INDEX THE FIGURE IS, settled once; and the club's rule is asked about the index as an eighteen-hole
  // figure, so 6.8 switched from eighteen holes to nine is the change it is (H13).
  const said = saidKind(input.handicapType);
  const kind = kindOfFigure(input.handicap as number, said, existing);
  const asked = { ...input, handicap: askedInEighteens(input, existing), handicapBodyId: theirBody };

  if (existing) {
    const fill: Record<string, string | number> & Partial<StoredIndex> = {};
    // Only fill gaps — except the handicap, which is the one field the latest
    // entry is authoritative for (it's what the organizer just typed).
    // Never an address or a handicap ID another member of the club holds (4c): ours stays blank.
    if (!existing.email && email && !(await db.member.findFirst({ where: { organizationId, email, id: { not: existing.id } }, select: { id: true } }))) {
      fill.email = email;
    }
    if (!existing.phone && input.phone?.trim()) fill.phone = input.phone.trim();
    if (!existing.ghin && idKey(input.ghin ?? "")) {
      const ours = existing.id;
      const others = pinned.held?.filter((o) => o.id !== ours) ?? (await db.member.findMany({ where: { organizationId, id: { not: ours }, ghin: { not: "" } }, select: { ghin: true } }));
      if (!others.some((o) => idKey(o.ghin) === idKey(input.ghin ?? ""))) fill.ghin = (input.ghin ?? "").trim();
    }
    if (!existing.memberNumber && numberKey(input.memberNumber ?? "")) fill.memberNumber = (input.memberNumber ?? "").trim();
    if (!existing.handicapBodyId && theirBody) fill.handicapBodyId = theirBody;
    if (!existing.homeClub && input.homeClub?.trim()) fill.homeClub = input.homeClub.trim();
    if (!existing.gender && input.gender?.trim()) fill.gender = input.gender.trim();
    if (!existing.preferredTee && input.preferredTee?.trim()) fill.preferredTee = input.preferredTee.trim();
    // A blank handicap box arrives here as 0 with source "none" — the absence
    // of a claim, not a scratch handicap. Writing it would overwrite a member
    // stored at 12.4 with 0 every time they register for something without
    // retyping their index. Only a handicap somebody actually entered is
    // authoritative; anything else leaves the roster's value alone.
    const claimed = (input.handicapSource ?? "manual") !== "none";
    /**
     * Two more things have to be true before that index is written.
     *
     * A PUBLIC entrant is not authoritative for a roster row that already
     * exists. They may complete their own — the gap-filling above still runs —
     * but restating the club's stored index for somebody is a thing only the
     * club does. Knowing an email address is not knowing a handicap.
     *
     * And the club's policy decides whether a typed figure is allowed at all,
     * for this member. Under `ghin` it never is; under `hybrid` it is not for
     * anybody who has an association number.
     */
    // Not a number for a member with no index, as `updateMember` asks: there is no figure to have kept.
    const current = existing.handicapSource === "none" ? Number.NaN : eighteenHoleFigure(existing);
    const mayWriteIndex =
      writer === "staff" &&
      refuseHandByHand(policy, asked, { handicap: current, ghin: existing.ghin, handicapBodyId: existing.handicapBodyId }, body) === null;
    // The same figure said to be the OTHER kind is a change too: an entry list saying "6.8, 18 holes" for a member on
    // a nine-hole 6.8 stored the entry right and left Members worth 13.6, which the next event took (H13 6).
    const changed = input.handicap !== existing.handicap || kind !== indexKind(existing.handicapType);
    if (mayWriteIndex && claimed && Number.isFinite(input.handicap) && changed) {
      // The type it was typed in. Where the caller was not told, a NEW figure is an
      // eighteen's, as the Rules issue them: keeping the kind already held doubled
      // 14.2 beside a nine-hole 6.8 (H13 6).
      // And a figure somebody typed is a claim: a member on "none" given 14.2 went
      // on reading "no index" everywhere that asks the source.
      Object.assign(fill, storedIndex(input.handicap as number, kind, "manual"));
    }
    if (Object.keys(fill).length > 0) {
      // A number filled in asks "Also text me" again, in the same write, unless it is the member's own first
      // number at their own door: the public entry, which is reached only at the address it matched by.
      const byThePerson = writer === "public" && !!email && (existing.email || "").trim().toLowerCase() === email;
      const contactAfter = {
        phone: typeof fill.phone === "string" ? fill.phone : existing.phone,
        email: typeof fill.email === "string" ? fill.email : existing.email,
      };
      const now = await db.member.update({
        where: { id: existing.id },
        data: { ...fill, smsOptIn: textChoiceAfter(existing, contactAfter, byThePerson ? "the person" : "staff") },
        select: MEMBER_HELD,
      });
      const listed = pinned.held?.find((m) => m.id === now.id);
      if (listed) Object.assign(listed, now);
    }
    return existing.id;
  }

  /**
   * A NEW member under a policy that forbids typed indexes.
   *
   * "A member without a GHIN number is an unfinished roster row rather than a
   * player at zero" — the policy's own words. So the row is created and the
   * typed figure is not kept: recording it would put a hand-typed index beside
   * association ones looking equally official, which is the outcome the policy
   * exists to prevent. `handicapSource: "none"` is how the rest of the app
   * already says "nobody has claimed a figure for this person".
   *
   * A brand-new member has no association number of their own to consult yet,
   * so the question is asked with the one they supplied.
   */
  const newGhin = (input.ghin ?? "").trim();
  const mayRecordIndex =
    refuseHandByHand(policy, asked, { handicap: 0, ghin: newGhin }, body) === null;
  /**
   * TWO PRESSES AT ONCE (J46). Both found no roster row and both came here; the
   * club's unique address index let the first create stand and refused the
   * second, which surfaced as a server error to someone who only double tapped.
   * The loser takes the row the winner made, which is what it would have found
   * had it arrived a moment later. Only an address can collide (the index is on
   * it), so only an address is looked up.
   */
  const createdRow = await db.member
    .create({
    data: {
      organizationId,
      name,
      email: newEmail,
      phone: (input.phone ?? "").trim(),
      ghin: newGhin,
      memberNumber: numberKey(input.memberNumber ?? "") ? (input.memberNumber ?? "").trim() : "",
      handicapBodyId: theirBody,
      homeClub: (input.homeClub ?? "").trim(),
      gender: (input.gender ?? "").trim(),
      preferredTee: (input.preferredTee ?? "").trim(),
      // No figure is no claim, whatever source came with it: a blank entered
      // on Registration arrived here as "manual" and made the new member a
      // scratch golfer by hand (2026-10-10).
      ...storedIndex(mayRecordIndex ? (input.handicap ?? null) : null, said ?? "18", input.handicapSource ?? "manual"),
    },
    select: MEMBER_HELD,
    })
    .then((row) => {
      pinned.made?.add(row.id);
      return row;
    })
    .catch(async (err: unknown) => {
      const duplicateAddress =
        !!newEmail && typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002";
      if (!duplicateAddress) throw err;
      const winner = await db.member.findFirst({ where: { organizationId, email: newEmail }, select: MEMBER_HELD });
      if (!winner) throw err;
      return winner;
    });
  if (pinned.held && !pinned.held.some((m) => m.id === createdRow.id)) pinned.held.push(createdRow);
  return createdRow.id;
}

/**
 * WHAT A NEW ENTRY CARRIES IN FROM THE MEMBER'S ROSTER ROW: whether she is a
 * woman, which is what puts her on the course's ladies' set (`ladiesTeeFor`)
 * when the organizer has set nothing else.
 *
 * Found 2026-10-23 entering a club knockout of 129 from the club's spreadsheet:
 * the file had a Gender column, the roster import kept it (24 women), and the
 * ENTRY import matched every row to its member and dropped it — all 129 entries
 * blank, every lady on the men's tees and their rating. Adding the same members
 * from the roster carried it; the entry import, adding one by hand, the public
 * entry form and a casual round did not. So every door that creates a Player
 * for a member asks here, once the member row has been found or made, rather
 * than each remembering a column (`a-member-entered-keeps-her-gender.test.ts`).
 *
 * The roster's word, not the caller's: `upsertMember` has already filled a
 * blank gender from what this entry said, and never overwrites a stored one.
 */
export async function memberGender(memberId: string | null | undefined, db: Prisma.TransactionClient = prisma): Promise<string> {
  if (!memberId) return "";
  const m = await db.member.findUnique({ where: { id: memberId }, select: { gender: true } });
  return m?.gender ?? "";
}

export interface MemberHistoryEntry {
  eventName: string;
  eventDates: string;
  status: string;
  /** Handicap as it stood for that tournament, not the member's current index. */
  handicap: number;
  handicapType: string;
  /**
   * WHETHER ANYBODY HAD CLAIMED THAT FIGURE, which the number alone cannot say.
   *
   * `handicapSource: "none"` means no index was ever claimed, and the stored
   * handicap is then 0 by default — indistinguishable from a genuine scratch
   * golfer to any reader that sees only the number. #441-#443 swept fourteen
   * screens for exactly that and put every one behind `indexLabel`.
   *
   * This shape was missed by that sweep because it has no screen yet: it is on
   * the unreached-service register waiting for a decision about whether to
   * build one. Carried now, so the screen that is eventually written has the
   * answer to hand — widening the service was the awkward part four times over
   * in #443, and it is free here.
   */
  handicapSource: string;
}

/**
 * What one member has played — the answer the old per-event lists couldn't give.
 *
 * TOURNAMENTS ONLY, which this did not say until it got a screen on
 * 2026-09-20. `loadRoster` directly above counts a member's entries with
 * `shape: { not: "match" }` and says why in its own words: a casual round "has
 * no field, no flights and no committee, and it deletes itself in a day", and
 * counting them "inflated a member's history by every Sunday fourball they had
 * been picked into".
 *
 * This asked for every `Player` row. While nothing rendered it that was
 * invisible; the moment it does, the roster says a member has played three
 * events and their history lists eleven rows — two screens, one question, two
 * answers, and the roster is the one with the reasoning written down.
 *
 * `memberHandicapRecord` draws the same line for a sharper reason, and its
 * comment is the one to read: "a handicap is built from rounds played under
 * the Rules of Golf in a competition the committee ran. That is what a
 * tournament is here and what a quick round explicitly is not."
 *
 * SCOPED TO THE CLUB TOO. A `Member` belongs to one organization, so the join
 * was implicitly narrow — but implicitly is how it stops being true, and
 * `memberHandicapRecord` passes `organizationId` for exactly this reason. The
 * caller has it, so asking for it costs nothing and makes the guarantee
 * explicit rather than inherited from a relationship somewhere else.
 */
export async function memberHistory(
  organizationId: string,
  memberId: string,
): Promise<MemberHistoryEntry[]> {
  const entries = await prisma.player.findMany({
    where: { memberId, event: { organizationId, shape: { not: "match" } } },
    include: { event: { select: { name: true, dates: true, createdAt: true } } },
    orderBy: { event: { createdAt: "desc" } },
  });
  return entries.map((e) => ({
    eventName: e.event.name,
    eventDates: e.event.dates,
    status: e.status,
    handicap: e.handicap,
    handicapType: e.handicapType,
    handicapSource: e.handicapSource,
  }));
}
