"use server";
import { fieldRefusal } from "@/lib/services/field-change";
import { revalidatePath } from "next/cache";
import { boardChanged } from "@/lib/services/board-refresh";
import type { Event, Member, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import { syncPlayerAccountOn } from "@/lib/services/player-access";
import { upsertMember, entryContactNeeds, wholeRosterOn } from "@/lib/services/roster";
import { withEventIntakeLock } from "@/lib/services/intake-lock";
import { enteredIn, planWholeRoster, wholeRosterChanged, WHOLE_ROSTER_AFTER_PUBLISH, WHOLE_ROSTER_CASUAL, type LeftOut } from "@/lib/domain/roster-entry";
import { isLaunched } from "@/lib/domain/lifecycle-state";
import { isMatch } from "@/lib/tournament-shape";
import { logAudit } from "@/lib/services/action-shared";
import { codesOnForAnEntryWithoutEmail } from "@/lib/services/round-codes";
import { MEMBER, isGuest } from "@/lib/domain/entry-standing";
import { unlinkedPlayers } from "@/lib/domain/roster-link";
import { memberHandicapRecord, type MemberRecord } from "@/lib/services/handicap-record";
import { handicapPolicyOf, refuseHandByHand } from "@/lib/domain/handicap-policy";
import { clubHandicapBody, homeBodyId } from "@/lib/domain/handicap-body";
import { indexRefusal } from "@/lib/domain/handicap-label";
import { askedInEighteens, eighteenHoleFigure, heldIndex, kindOfFigure, saidKind, storedIndex, type StoredIndex } from "@/lib/domain/stored-index";
import { championFor } from "@/lib/services/honours";
import { CHAMPION_REFUSAL, NAMED_BY_THE_COMMITTEE, SHARED_TITLE } from "@/lib/domain/honours";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "@/lib/services/round-cards";
import { namesOf } from "@/lib/domain/first-place";
import { organizationAllows } from "@/lib/services/entitlements";
import { HONOURS_LOCKED } from "@/lib/plans";
import { parseCsv, hasNameColumn, nameFrom, cell, splitCsvLine, splitCsvRecords } from "@/lib/csv";
import { parseHandicapInput, saidHandicapType, contactGap } from "@/lib/domain/registration-intake";
import { fieldLimitFor } from "@/lib/services/waitlist";
import { organizationsForOrganizer } from "@/lib/services/organization";
import { EMAIL_RE } from "@/lib/domain/typed-limits";

/**
 * Club roster management.
 *
 * The roster belongs to the organization, not to any one tournament — but it's
 * reached through whichever event is currently open, so authorization follows
 * the same rule as registration: organizers and assistants of an event may
 * manage the roster of the club that owns it.
 */

export interface RosterResult {
  ok: boolean;
  error?: string;
}

/** The club whose roster the current tournament draws from, for staff only, and whether it is an organizer or an assistant who asks. */
async function requireRosterOrg(): Promise<{ organizationId: string; eventId: string; role: "admin" | "assistant" }> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  /**
   * A CLUB WITH NO TOURNAMENT YET — the one every new club is in.
   *
   * The session's role is derived from event access, so a secretary who has
   * just created a society and no tournament reads as a "player", and this
   * threw "Organizer access required" at the first member they added. The
   * checklist on /choose will not open the tournament step until members
   * exist, so a new society could never start (walked 2026-09-28).
   *
   * The same rule `requireOrgScreen` applies to reach this screen: with no
   * tournament, the permission comes from the club — `organizationsForOrganizer`
   * returns only clubs this person owns or administers, a narrower test than
   * the role check, never a looser one. With a tournament open, nothing changes.
   */
  if (!session.eventId) {
    const owned = await organizationsForOrganizer(session.email);
    if (owned[0]) return { organizationId: owned[0].id, eventId: "", role: "admin" };
    throw new Error("Organizer access required");
  }
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Organizer access required");
  }
  const event = await prisma.event.findUnique({
    where: { id: session.eventId },
    select: { organizationId: true },
  });
  if (!event) throw new Error("No organization found");
  return { organizationId: event.organizationId, eventId: session.eventId, role: session.role };
}

/**
 * Everything on this screen changed — and so did the public board.
 *
 * `revalidatePath` clears the router cache; it does NOT touch the per-event
 * board entry, which is an `unstable_cache` keyed and tagged separately.
 * Without this, a change here waits out the board's sixty-second backstop
 * before a spectator sees it.
 *
 * The event comes from the SESSION, because every action in this file
 * already operates on the caller's own tournament.
 */
async function refresh() {
  revalidatePath("/", "layout");
  const session = await getSession();
  if (session?.eventId) boardChanged(session.eventId);
}

export interface MemberInput {
  name: string;
  email?: string;
  phone?: string;
  ghin?: string;
  /** The body `ghin` is a number with — "" for the club's own (a visitor's is their country's). */
  handicapBodyId?: string;
  homeClub?: string;
  gender?: string;
  preferredTee?: string;
  memberNumber?: string;
  handicap?: number;
  handicapType?: string;
  handicapSource?: string;
  notes?: string;
}

/** A handicap somebody actually typed: a finite number, not an empty box. */
function typedIndex(input: MemberInput): boolean {
  return typeof input.handicap === "number" && Number.isFinite(input.handicap);
}

/** Where the caller SAYS the figure came from, when it says. */
function statedSource(input: MemberInput): string | null {
  return ["ghin", "manual", "none"].includes(input.handicapSource ?? "") ? input.handicapSource! : null;
}

/** Shared field cleaning, so add and edit can't drift apart. The index is not here: it is stored whole, with its kind (`storedIndex`). */
function cleanMemberData(input: MemberInput) {
  return {
    name: input.name.trim(),
    email: (input.email ?? "").trim().toLowerCase(),
    phone: (input.phone ?? "").trim(),
    ghin: (input.ghin ?? "").trim(),
    handicapBodyId: homeBodyId(input.handicapBodyId),
    homeClub: (input.homeClub ?? "").trim(),
    gender: (input.gender ?? "").trim(),
    preferredTee: (input.preferredTee ?? "").trim(),
    memberNumber: (input.memberNumber ?? "").trim(),
    notes: (input.notes ?? "").trim(),
  };
}

/**
 * The index a form sent, with its kind: the one said, else the one `held` where the figure is unchanged, else an
 * eighteen's (`kindOfFigure`).
 *
 * A BLANK HANDICAP IS NOT SCRATCH. With no figure typed and no source stated this said "manual", which claims 0 as
 * the member's index: a member added with the box left empty played off scratch. "none" is how every reader says
 * "nobody has given a figure" (`hasIndex`).
 */
function cleanIndex(input: MemberInput, held: { handicap: number; handicapType: string } | null): StoredIndex {
  const figure = typedIndex(input) ? (input.handicap as number) : null;
  const said = saidKind(input.handicapType);
  return storedIndex(figure, figure === null ? (said ?? "18") : kindOfFigure(figure, said, held), statedSource(input) ?? "manual");
}

export async function addMember(input: MemberInput): Promise<RosterResult> {
  const { organizationId } = await requireRosterOrg();
  /**
   * A club that plays off GHIN does not type indexes.
   *
   * Enforced here rather than by disabling the input: the action is a public
   * HTTP endpoint and a greyed-out box stops nobody. Changing the GHIN NUMBER
   * stays allowed under this policy — that is how a member gets connected.
   */
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { handicapPolicy: true, handicapAuthorityId: true, country: true },
  });
  // NaN as the current figure, because a member being created has none: under
  // a GHIN policy any typed index at all is refused, rather than only one that
  // differs from something already on file.
  const refusal = refuseHandByHand(
    handicapPolicyOf(org?.handicapPolicy),
    input,
    { handicap: Number.NaN },
    clubHandicapBody(org ?? {}),
  );
  if (refusal) return { ok: false, error: refusal };

  const data = cleanMemberData(input);
  if (!data.name) return { ok: false, error: "Enter a name." };
  if (data.email && !EMAIL_RE.test(data.email)) return { ok: false, error: "Enter a valid email address." };
  // The range, on the server as in the form: this is a public endpoint.
  if (typedIndex(input)) {
    const refused = indexRefusal(input.handicap);
    if (refused) return { ok: false, error: refused };
  }

  if (data.email) {
    const clash = await prisma.member.findFirst({ where: { organizationId, email: data.email } });
    if (clash) return { ok: false, error: `${clash.name} is already on the roster with that email.` };
  }

  await prisma.member.create({ data: { ...data, ...cleanIndex(input, null), organizationId } });
  await refresh();
  return { ok: true };
}

export interface MemberImportResult {
  imported: number;
  updated: number;
  skippedDuplicates: number;
  skippedInvalid: number;
  /** Header cells we didn't recognise, so the organizer can see what was ignored. */
  unknownColumns: string[];
  /** Members who had a nine-hole index and now have an 18-hole one only because the file does not say 9 or 18. */
  nineReplaced: number;
  // There was a `missingMobile` count here, said at the import because Par
  // made every entrant give a mobile. Since 2026-10-21 (decisions review A7)
  // no plan does: a tournament asks only when its organizer turns it on, and a
  // club roster has no tournament behind it, so there is nothing to warn of.
  error?: string;
}

/**
 * Build the roster from a club's own export.
 *
 * More forgiving than the tournament entry import, because the two answer
 * different questions. A roster is the club's record of its members, and
 * plenty of them have no email on file; refusing those rows would mean the
 * roster could never match the membership list it was copied from.
 *
 * THE GAP BETWEEN THE TWO HAS NARROWED, and this comment used to describe it
 * as absolute: "an entry list needs an email — that is how the player signs
 * in." True of a tournament signing players in by email, and false of one
 * using Round Codes — which is what made this importer's tolerance useless in
 * practice, since a club could load two hundred address-less members here and
 * then enter none of them. See `entryNeedsEmail`.
 *
 * Rows already on the roster are updated rather than skipped, so re-uploading
 * a corrected export is the natural way to bulk-edit handicaps — which is how
 * a club actually keeps this current, once a month when the new indexes land.
 * A row is "already on the roster" by email when it has one, and by name when
 * it doesn't; matching a nameless row on nothing would create a duplicate on
 * every upload.
 */
export async function importCsvMembers(csv: string): Promise<MemberImportResult> {
  const { organizationId } = await requireRosterOrg();
  const empty = { imported: 0, updated: 0, skippedDuplicates: 0, skippedInvalid: 0, unknownColumns: [], nineReplaced: 0 };

  const table = parseCsv(csv);
  if (!table) return { ...empty, error: "The file is empty." };
  if (!hasNameColumn(table)) {
    return {
      ...empty,
      error:
        'Couldn\'t find a name column in the header row. Expected a header like: name, email, handicap, phone — or first name and last name in separate columns.',
    };
  }

  // Through the same record splitter as parseCsv, or a quoted newline in the
  // HEADER would make this read a different first row than the table did.
  const unknownColumns = splitCsvLine(splitCsvRecords(csv).filter((l) => l.trim() !== "")[0])
    .filter((_, i) => table.columns[i] === null)
    .map((h) => h.replace(/^﻿/, "").trim())
    .filter(Boolean);

  const existing = await prisma.member.findMany({
    where: { organizationId },
    select: { id: true, name: true, email: true, handicap: true, handicapType: true, handicapSource: true },
  });
  const heldById = new Map(existing.map((m) => [m.id, heldIndex(m)]));
  const byEmail = new Map(existing.filter((m) => m.email).map((m) => [m.email.toLowerCase(), m.id]));
  const byName = new Map(existing.map((m) => [m.name.trim().toLowerCase(), m.id]));

  let imported = 0;
  let updated = 0;
  let skippedDuplicates = 0;
  let skippedInvalid = 0;
  let nineReplaced = 0;

  for (const row of table.rows) {
    const name = nameFrom(table, row);
    if (!name) {
      skippedInvalid += 1;
      continue;
    }
    const email = cell(table, row, "email").toLowerCase();
    if (email && !EMAIL_RE.test(email)) {
      skippedInvalid += 1;
      continue;
    }

    // Not parseFloat: it reads "+2.4" as 2.4, and a plus handicap is 2.4
    // BETTER than scratch. Every scratch-and-better member imported with the
    // wrong sign and was then given the strokes they should have been giving.
    // A row whose handicap is unreadable keeps the member and drops the
    // number — a roster import is a list of people, and refusing the whole row
    // over one bad cell loses the person.
    const hcp = parseHandicapInput(cell(table, row, "handicap"));
    const figure = hcp.ok && hcp.source === "manual" ? hcp.value : null;
    // "9" or a column that literally says 9 holes is a nine-hole index; a cell that says anything else is an
    // eighteen's; a blank one, or no column, says nothing (`kindOfFigure` below).
    const said = saidHandicapType(cell(table, row, "handicapType"));
    const data = cleanMemberData({
      name,
      email,
      phone: cell(table, row, "phone"),
      ghin: cell(table, row, "ghin"),
      homeClub: cell(table, row, "homeClub"),
      gender: cell(table, row, "gender"),
      preferredTee: cell(table, row, "preferredTee"),
      memberNumber: cell(table, row, "memberNumber"),
      notes: cell(table, row, "notes"),
    });

    const existingId = email ? byEmail.get(email) : byName.get(name.trim().toLowerCase());

    if (existingId) {
      // Don't overwrite a stored value with a blank cell — a narrower export
      // would otherwise wipe phone numbers and GHIN numbers off the roster.
      const held = heldById.get(existingId) ?? null;
      const patch = {
        ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== "")),
        // Only when the cell actually held a readable handicap: a blank one
        // must not write a 0 over a stored index, and neither must "n/a".
        // And the figure never without its kind: 14.2 imported over a nine-hole
        // 6.8 kept the "9" and played off 28.4 (H13 6). A 9/18 cell beside no
        // figure says nothing about the index on file, and changes nothing.
        ...(figure === null
          ? {}
          : storedIndex(figure, kindOfFigure(figure, said, held), held?.handicapSource === "ghin" ? "ghin" : "manual")),
      };
      if (Object.keys(patch).length === 0) {
        skippedDuplicates += 1;
        continue;
      }
      const now = await prisma.member.update({ where: { id: existingId }, data: patch });
      // Assumed, not said: the one change of kind a file makes silently, so it is counted and told.
      if (said === null && held?.handicapSource !== "none" && held?.handicapType === "9" && now.handicapType !== "9") nineReplaced += 1;
      heldById.set(existingId, heldIndex(now));
      updated += 1;
      continue;
    }

    // "none" where the cell was blank or unreadable, so the roster shows an
    // unknown index as unknown rather than as a scratch golfer.
    const created = await prisma.member.create({
      data: { ...data, ...storedIndex(figure, said ?? "18", "manual"), organizationId },
    });
    heldById.set(created.id, heldIndex(created));
    // Keep the in-memory index current so two rows for the same person in one
    // file update each other rather than creating a duplicate.
    if (data.email) byEmail.set(data.email, created.id);
    byName.set(data.name.trim().toLowerCase(), created.id);
    imported += 1;
  }

  await refresh();
  return {
    imported,
    updated,
    skippedDuplicates,
    skippedInvalid,
    unknownColumns,
    nineReplaced,
  };
}

export async function updateMember(memberId: string, input: MemberInput): Promise<RosterResult> {
  const { organizationId } = await requireRosterOrg();
  const member = await prisma.member.findFirst({ where: { id: memberId, organizationId } });
  if (!member) return { ok: false, error: "Member not found." };

  // The same refusal an add gets. Editing never asked the club's policy, so a
  // club that plays off GHIN could have any member's index retyped by hand.
  // A member with no index has no current figure to compare against — NaN,
  // exactly as on add — so typing 0 for them is a change, and a claim.
  const hadIndex = member.handicapSource !== "none";
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { handicapPolicy: true, handicapAuthorityId: true, country: true },
  });
  const policy = handicapPolicyOf(org?.handicapPolicy);
  // Both as eighteen-hole figures: 18 switched to 9 beside the same 6.8 doubles the index, and was let through as
  // "the figure did not change" at a club whose members' indexes are not typed (H13).
  const refusal = refuseHandByHand(
    policy,
    { ...input, handicap: askedInEighteens(input, member) },
    { handicap: hadIndex ? eighteenHoleFigure(member) : Number.NaN, ghin: member.ghin, handicapBodyId: member.handicapBodyId },
    clubHandicapBody(org ?? {}),
  );
  if (refusal) return { ok: false, error: refusal };

  const data: Partial<ReturnType<typeof cleanMemberData> & StoredIndex> = cleanMemberData(input);
  if (!data.name) return { ok: false, error: "Enter a name." };
  if (data.email && !EMAIL_RE.test(data.email)) return { ok: false, error: "Enter a valid email address." };
  // The range, on the server as in the form: this is a public endpoint.
  if (typedIndex(input)) {
    const refused = indexRefusal(input.handicap);
    if (refused) return { ok: false, error: refused };
  }

  /**
   * WHAT THE FORM DOES NOT SEND, THE EDIT DOES NOT TOUCH.
   *
   * The roster's form has no gender and no preferred tee, and never says where
   * a handicap came from. `cleanMemberData` turned those three absences into
   * "", "" and "manual" and this wrote the whole object: correcting a phone
   * number erased the tee a member plays from and made a member with no index
   * a scratch golfer.
   */
  if (input.gender === undefined) delete data.gender;
  if (input.preferredTee === undefined) delete data.preferredTee;
  // The index moves whole or not at all: figure, kind and source.
  // Not sent at all, or an empty box at a club whose indexes are fetched (where
  // clearing by hand would only throw away what GHIN gave), leaves all three.
  const leaveIndex =
    !statedSource(input) &&
    !typedIndex(input) &&
    (input.handicap === undefined || (policy !== "club" && member.handicapSource === "ghin"));
  if (!leaveIndex) {
    // The figure already on file keeps whoever it came from; a new one is
    // the person's who typed it. An emptied box is no index (`cleanIndex`).
    const unchanged = hadIndex && input.handicap === member.handicap;
    Object.assign(data, cleanIndex(unchanged && !statedSource(input) ? { ...input, handicapSource: member.handicapSource } : input, member));
  }

  if (data.email && data.email !== member.email) {
    const clash = await prisma.member.findFirst({
      where: { organizationId, email: data.email, id: { not: memberId } },
    });
    if (clash) return { ok: false, error: `${clash.name} is already on the roster with that email.` };
  }

  await prisma.member.update({ where: { id: memberId }, data });
  await refresh();
  return { ok: true };
}

/**
 * Set a member active or inactive.
 *
 * Deliberately not a delete: a member who leaves the club still played the
 * events they played, and those results have to keep their name. Inactive
 * members drop out of "add to tournament" but stay in history.
 */
export async function setMemberStatus(memberId: string, status: string): Promise<RosterResult> {
  const { organizationId } = await requireRosterOrg();
  const member = await prisma.member.findFirst({ where: { id: memberId, organizationId } });
  if (!member) return { ok: false, error: "Member not found." };

  await prisma.member.update({
    where: { id: memberId },
    data: { status: status === "inactive" ? "inactive" : "active" },
  });
  await refresh();
  return { ok: true };
}

/**
 * Permanently remove someone from the roster.
 *
 * Only offered for members who have never entered a tournament — a mistyped
 * duplicate, say. Once there's history, archiving is the only option, because
 * deleting would leave finished events with unattributable results.
 */
export async function deleteMember(memberId: string): Promise<RosterResult> {
  const { organizationId } = await requireRosterOrg();
  const member = await prisma.member.findFirst({
    where: { id: memberId, organizationId },
    include: { _count: { select: { entries: true } } },
  });
  if (!member) return { ok: false, error: "Member not found." };
  if (member._count.entries > 0) {
    return {
      ok: false,
      error: "This member has tournament history. Set them inactive instead so past results stay intact.",
    };
  }

  await prisma.member.delete({ where: { id: memberId } });
  await refresh();
  return { ok: true };
}

/**
 * Put the current field on the club roster.
 *
 * The remedy for a Members screen reporting "none of the 32 in the field are
 * on the roster yet" — a club whose field predates its roster, which is every
 * club that imported entries before it thought about a member list.
 *
 * Every other path into the roster already goes through upsertMember, and so
 * does this: a player whose address already matches a member links to that
 * member rather than creating a second copy of them, which is the whole reason
 * not to write Member rows directly here.
 *
 * The player is then pointed at the member. Without that the link would rest
 * on the email alone, and a player with no address — placeholders from a field
 * resize, entries typed before the roster existed — would still read as
 * unlinked the moment after being added.
 */
export async function addFieldToRoster(): Promise<{
  ok: boolean;
  added: number;
  linked: number;
  error?: string;
}> {
  const { organizationId, eventId } = await requireRosterOrg();

  const [players, members] = await Promise.all([
    prisma.player.findMany({
      where: { eventId },
      select: {
        id: true, name: true, email: true, phone: true, memberId: true,
        ghin: true, homeClub: true, gender: true, preferredTee: true,
        handicap: true, handicapType: true, handicapSource: true, standing: true,
      },
    }),
    prisma.member.findMany({ where: { organizationId }, select: { id: true, email: true } }),
  ]);

  const todo = unlinkedPlayers(players, members);
  let added = 0;
  let linked = 0;

  for (const p of todo) {
    // A guest in the field gets a row of their own, never a namesake member's.
    const memberId = await upsertMember(organizationId, { ...p, guest: isGuest(p) }, "staff");
    // A player with no name has nothing to become a member of; upsertMember
    // says so by returning null rather than creating an anonymous row.
    if (!memberId) continue;
    if (!members.some((m) => m.id === memberId)) added += 1;
    // Scoped to the event: a player id from this query cannot belong to
    // another tournament, and the where clause says so anyway.
    await prisma.player.updateMany({ where: { id: p.id, eventId }, data: { memberId } });
    linked += 1;
  }

  // AWAITED: left floating, the board's revalidateTag ran after the action had answered, inside
  // the re-render of /roster, and Next refused it as an unhandled rejection (2026-10-21).
  if (linked > 0) await refresh();
  return { ok: true, added, linked };
}

export interface AddToEventResult extends RosterResult {
  added: number;
  waitlisted: number;
  /** Already in the field — skipped rather than duplicated. */
  skipped: number;
  /**
   * Members left out for a missing contact detail, by name.
   *
   * Names rather than a count, because the organizer's next action is to go and
   * fill that detail in and a number tells them nothing about whom. Since
   * 2026-11-07 the only such detail is a mobile, where the tournament asks.
   */
  needContact: string[];
  needPhone: string[];
  /**
   * Members ENTERED without an email (Ajay, 2026-11-07: a member may enter
   * without one), by name — "{names} have no email yet. They're entered and
   * score from the cart QR."
   */
  noEmailYet: string[];
  /** True when one of them turned this tournament's Round Codes on (`codesOnForAnEntryWithoutEmail`). */
  codesTurnedOn?: boolean;
}

/** A whole roster is many rows, not one entry: it may take this long, and it is all written or none of it is. */
const ROSTER_ENTRY_LIMITS = { maxWait: 10_000, timeout: 30_000 } as const;

/**
 * Enter roster members in the current tournament.
 *
 * This is the payoff of having a roster: filling a field is picking names off
 * the club list rather than retyping contact details for the fourth time this
 * season. Each entry snapshots the member's handicap as it stands today.
 */
export async function addMembersToEvent(memberIds: string[]): Promise<AddToEventResult> {
  const { organizationId, eventId } = await requireRosterOrg();
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) return { ok: false, error: "Event not found.", added: 0, waitlisted: 0, skipped: 0, needContact: [], needPhone: [], noEmailYet: [] };
  const archived = await archiveRefusalFor(eventId);
  if (archived) return { ok: false, error: archived, added: 0, waitlisted: 0, skipped: 0, needContact: [], needPhone: [], noEmailYet: [] };
  // The one field rule (domain/field-change.ts): a late entry from the roster
  // is the same act as typing one in, and opens and shuts with it.
  const refused = await fieldRefusal(eventId, "add");
  if (refused || !Array.isArray(memberIds)) {
    return {
      ok: false,
      error: refused ?? "Choose the members to enter.",
      added: 0,
      waitlisted: 0,
      skipped: 0,
      needContact: [],
      needPhone: [],
      noEmailYet: [],
    };
  }

  const members = await prisma.member.findMany({
    where: { id: { in: memberIds }, organizationId },
    orderBy: { name: "asc" },
  });
  const terms = await entryTermsOf(event);
  const placed = await refusedIfBusy(
    () => withEventIntakeLock(eventId, (tx) => enterMembers(tx, eventId, members, terms), ROSTER_ENTRY_LIMITS),
    EVENT_BUSY_REFUSAL,
  );
  if (!("added" in placed)) return { ok: false, error: placed.error, added: 0, waitlisted: 0, skipped: 0, needContact: [], needPhone: [], noEmailYet: [] };
  return afterEntry(eventId, placed);
}

/** What the entry is decided by, read before the lock so the lock is held only for the writing. */
async function entryTermsOf(event: Event) {
  return {
    // The organizer's capacity, tightened to the tier's field cap when the owner
    // has enforcement on (a no-op otherwise). Members over the cap waitlist by the
    // same rule as any full field, so adding the whole club never silently
    // exceeds the tier — it queues the overflow instead.
    capacity: await fieldLimitFor(event),
    // The same answer the roster picker shows beside each member before the tick
    // — see `entryContactNeeds` and `contactGap`.
    needs: await entryContactNeeds(event),
  };
}

type EnteredMembers = Pick<AddToEventResult, "added" | "waitlisted" | "skipped" | "needContact" | "needPhone" | "noEmailYet">;

/**
 * THE ONE WAY A ROSTER MEMBER BECOMES AN ENTRY, for the ticks and for the whole roster in one press. On the transaction
 * it is handed, under the event's entry lock, so two presses at once cannot enter anybody twice or go over the field, and
 * a press that fails part way leaves nobody half entered.
 */
async function enterMembers(
  tx: Prisma.TransactionClient,
  eventId: string,
  members: readonly Member[],
  { capacity, needs }: Awaited<ReturnType<typeof entryTermsOf>>,
): Promise<EnteredMembers> {
  const existing = await tx.player.findMany({
    where: { eventId },
    select: { memberId: true, email: true },
  });
  const isIn = enteredIn(existing);

  let confirmedCount = await tx.player.count({ where: { eventId, status: "confirmed" } });
  const agg = await tx.player.aggregate({ where: { eventId }, _max: { seed: true } });
  let seed = (agg._max.seed ?? 0) + 1;
  const unlimited = capacity <= 0;

  let added = 0;
  let waitlisted = 0;
  let skipped = 0;
  const needContact: string[] = [];
  const needPhone: string[] = [];
  const noEmailYet: string[] = [];

  for (const m of members) {
    if (isIn(m)) {
      skipped += 1;
      continue;
    }
    /**
     * An entry needs an email, and this was the one way in that did not ask.
     *
     * The roster deliberately keeps members with no address — plenty of clubs
     * have them, and refusing those rows would stop the roster ever matching
     * the membership list it was copied from. Entering a tournament is a
     * different question, and every other route already enforces it: open
     * registration, addSignup, and the entry CSV import all reject a missing
     * address. This one carried the blank straight through, and the player it
     * created never even got a sign-in account (syncPlayerAccountOn below is
     * guarded on the same field). They could not sign in, could not be
     * messaged, could not be sent a thing — a second-class entrant nobody had
     * decided to create.
     *
     * The phone half follows the tournament, not this screen: a mobile is
     * needed only where its organizer has asked for one, on any plan. See
     * phoneRequiredFor.
     *
     * Skipped and named rather than failing the batch: an organizer picking
     * forty members off the club list should not have the whole action refused
     * because two of them have no address on file.
     */
    /**
     * ASKED OF THE TOURNAMENT NOW — see `entryNeedsEmail`.
     *
     * The paragraph above is still right about what a blank address costs
     * under EMAIL sign-in: no account, no message, "a second-class entrant
     * nobody had decided to create". It was wrong only in assuming every
     * tournament signs players in that way. Under Round Codes there is no
     * second class — `createPlaySession` identifies a player by `Player.id`
     * and never reads an address — and the roster this screen picks from is
     * deliberately allowed to hold members without one, which is what made
     * "add from the club roster" refuse the very members it was listing.
     */
    /**
     * AND NOT REFUSED ON AN EMAIL-ONLY TOURNAMENT EITHER (Ajay, 2026-11-07: a
     * member may enter without one). They are entered, named back to the
     * organizer ("no email yet"), and Round Codes come on below so they score
     * from the cart QR. A mobile is still asked where the organizer asks.
     */
    if (contactGap(m, needs) === "mobile") {
      needContact.push(m.name);
      needPhone.push(m.name);
      continue;
    }
    const status = unlimited || confirmedCount < capacity ? "confirmed" : "waitlisted";
    if (status === "confirmed") confirmedCount += 1;
    else waitlisted += 1;

    await tx.player.create({
      data: {
        eventId,
        memberId: m.id,
        name: m.name,
        // No `teeId`: the set on the member's record is what they USUALLY play,
        // and it used to be written here as their own, where it beat their
        // flight's. The organizer decides the tees (`TEE_POLICY`); a member
        // starts on their flight's or the tournament's, and a woman on the
        // course's ladies' set, which is what `gender` below is carried for.
        // Snapshot, not a reference: correcting this member's index next month
        // must not change the result of the tournament they're entering now.
        ...heldIndex(m),
        seed: seed++,
        status,
        // The club's roster is its members (`entryStanding`).
        standing: MEMBER,
        email: m.email,
        phone: m.phone,
        ghin: m.ghin,
        homeClub: m.homeClub,
        gender: m.gender,
        preferredTee: m.preferredTee,
      },
    });
    // A no-op for a blank address: that member scores with the round code.
    await syncPlayerAccountOn(tx, eventId, m.name, m.email);
    if (!m.email.trim()) noEmailYet.push(m.name);
    added += 1;
  }
  return { added, waitlisted, skipped, needContact, needPhone, noEmailYet };
}

/** Once the entries are stored: round codes on where somebody has no email, and the screens redrawn. */
async function afterEntry(eventId: string, placed: EnteredMembers): Promise<AddToEventResult> {
  const codesTurnedOn =
    placed.noEmailYet.length > 0 &&
    (await codesOnForAnEntryWithoutEmail(eventId, "members were entered from the roster without an email"));
  await refresh();
  return { ok: true, ...placed, ...(codesTurnedOn ? { codesTurnedOn } : {}) };
}

export interface WholeRosterResult extends AddToEventResult {
  /** In the field, or on its waiting list, before this press. */
  alreadyIn: number;
  /** Everybody the press left out, by name, with the reason. */
  leftOut: LeftOut[];
}

/**
 * ENTER EVERYBODY ON THE ROSTER WHO CAN GO IN, IN ONE PRESS (20 Dec 2026, journey decision row 5).
 *
 * `said` is the number the button showed. The server works out who goes in again, under the entry lock
 * (`planWholeRoster`, the answer the screen counted from), and where the number is another one now it enters nobody and
 * says so: one press never does more than it said. Everybody goes in or nobody does, through `enterMembers`, the same way
 * a ticked member goes in. Nobody is sent a message and no money is written.
 *
 * Before publish only ("bulk"): a whole roster entered by mistake is taken out again in one press on this screen, and after
 * publish it could not be. Asked again under the lock, since the press may have waited there while somebody published it.
 * A second press, or the same press again after a lost answer, finds nobody left and says so.
 */
export async function addWholeRosterToEvent(said: number): Promise<WholeRosterResult> {
  const { organizationId, eventId } = await requireRosterOrg();
  const nobody = (error: string): WholeRosterResult => ({
    ok: false, error, added: 0, waitlisted: 0, skipped: 0, needContact: [], needPhone: [], noEmailYet: [], alreadyIn: 0, leftOut: [],
  });
  if (!Number.isInteger(said) || said < 0) return nobody("Nobody was added. Reload this screen, then press again.");
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) return nobody("Event not found.");
  const archived = await archiveRefusalFor(eventId);
  if (archived) return nobody(archived);
  if (isMatch(event.shape)) return nobody(WHOLE_ROSTER_CASUAL);
  const refused = await fieldRefusal(eventId, "add");
  if (refused) return nobody(refused);
  if (await fieldRefusal(eventId, "bulk")) return nobody(WHOLE_ROSTER_AFTER_PUBLISH);

  const terms = await entryTermsOf(event);
  const placed = await refusedIfBusy(
    () =>
      withEventIntakeLock(
        eventId,
        async (tx): Promise<{ changedTo: number } | { refused: string } | (EnteredMembers & Pick<WholeRosterResult, "alreadyIn" | "leftOut">)> => {
          // On the lock's own connection, and only where it changed: a committee correction on a published one was answered above.
          const now = await tx.event.findUnique({ where: { id: eventId }, select: { status: true } });
          if (!now) return { refused: "Event not found." };
          if (now.status !== event.status && isLaunched(now.status)) return { refused: WHOLE_ROSTER_AFTER_PUBLISH };
          const { members, field } = await wholeRosterOn(tx, organizationId, eventId);
          const { take, alreadyIn, leftOut } = planWholeRoster(members, field, terms.needs);
          const told = { alreadyIn, leftOut: leftOut.map(({ name, why }) => ({ name, why })) };
          if (take.length > 0 && take.length !== said) return { changedTo: take.length };
          return { ...(await enterMembers(tx, eventId, take, terms)), ...told };
        },
        ROSTER_ENTRY_LIMITS,
      ),
    EVENT_BUSY_REFUSAL,
  );
  if ("changedTo" in placed) {
    // Redrawn, so the button says the number as it is now.
    await refresh();
    return nobody(wholeRosterChanged(placed.changedTo));
  }
  if ("refused" in placed) return nobody(placed.refused);
  if (!("added" in placed)) return nobody(placed.error);
  const { alreadyIn, leftOut, ...entered } = placed;
  if (entered.added > 0) {
    const waiting = entered.waitlisted > 0 ? `, ${entered.waitlisted} of them to the waiting list` : "";
    await logAudit(eventId, "roster-entered", `Added ${entered.added} from the club roster in one press${waiting}. Left out: ${leftOut.length}.`);
  }
  return { ...(await afterEntry(eventId, entered)), alreadyIn, leftOut };
}

/* ── The club handicap a member's own cards support ───────────────────────── */

/**
 * A member's handicap record, for the panel on the roster.
 *
 * Read-only, and computed on demand for ONE member rather than for the whole
 * roster. `memberHandicapRecord` runs several queries per member; doing it for
 * a club of two hundred on every page load would be six hundred queries to
 * render a list nobody has asked a question about yet. A committee reviews one
 * member at a time, which is the shape this matches.
 */
export async function memberHandicapSuggestion(
  memberId: string,
): Promise<{ ok: boolean; error?: string; record?: MemberRecord }> {
  const { organizationId } = await requireRosterOrg();
  // Narrowed here, where the id arrives, and not only inside the service. The
  // service scopes too, but an action that reads as if it trusts a caller's
  // row id is one somebody will later copy — which is what audit-idor.test.ts
  // is checking for, and it was right to stop this.
  const member = await prisma.member.findFirst({
    where: { id: memberId, organizationId },
    select: { id: true },
  });
  if (!member) return { ok: false, error: "Member not found." };

  const record = await memberHandicapRecord(organizationId, memberId);
  if (!record) return { ok: false, error: "Member not found." };
  return { ok: true, record };
}

/**
 * Take the handicap this member's cards support.
 *
 * **Takes no handicap value.** The number is recomputed here and applied from
 * this side, so a caller cannot post whatever figure they like — a `"use
 * server"` export is a public HTTP endpoint and a handicap posted off the wire
 * would be a free hand into every net score the club plays.
 *
 * Refuses where an association holds the member's handicap. GHIN is the
 * authority and this is the fallback, per
 * `docs/requirement-per-round-handicap.md`; replacing a licensed figure with
 * one worked out from a club's own cards is the single thing this feature must
 * never do, and the screen hiding the button is not enough on its own.
 *
 * Existing rounds are untouched. `Player.handicap` is each event's own snapshot
 * and a played round keeps what it was played off — the freeze already
 * guarantees that, and it is why this can move the roster figure safely.
 */
export async function acceptClubHandicap(
  memberId: string,
): Promise<{ ok: boolean; error?: string; handicap?: number }> {
  const { organizationId } = await requireRosterOrg();
  // The same narrowing as above, and it matters more here: this one writes.
  const member = await prisma.member.findFirst({
    where: { id: memberId, organizationId },
    select: { id: true },
  });
  if (!member) return { ok: false, error: "Member not found." };

  const record = await memberHandicapRecord(organizationId, memberId);
  if (!record) return { ok: false, error: "Member not found." };
  if (!record.maySuggest) {
    return {
      ok: false,
      error: "This member's handicap comes from their association. TourneyHQ won't overwrite it.",
    };
  }
  if (!record.suggestion) {
    return { ok: false, error: "Not enough approved cards yet — three rounds are the minimum." };
  }

  await prisma.member.update({
    where: { id: memberId },
    // `manual` rather than a new source: a committee accepting a suggestion is
    // the club setting the handicap, which is exactly what manual means. A
    // third value would need every reader of handicapSource to learn it.
    //
    // And an eighteen-hole index, always: the record is worked from eighteen-hole
    // Score Differentials (Rule 5.2a). A member marked nine-hole kept that mark,
    // and the next event doubled the figure: 15.2 accepted, 30.4 played (H17 F5).
    data: storedIndex(record.suggestion.handicap, "18", "manual"),
  });
  revalidatePath("/", "layout");
  return { ok: true, handicap: record.suggestion.handicap };
}

/* ── The club's board ─────────────────────────────────────────────────────── */

/** Who has the title is an organizer's to say, as the screen has it (`series/page.tsx`): an assistant reads the board. */
const ORGANIZER_NAMES_THE_CHAMPION = "Only an organizer can change who is on the board.";

/**
 * Put a name on the board.
 *
 * **Takes no champion.** The name is recomputed here from the tournament's own
 * standings, so a caller cannot post whoever they like onto a permanent record
 * — a `"use server"` export is a public HTTP endpoint. `playerName` is accepted
 * ONLY to break a tie the app refuses to break itself, and even then it must be
 * one of the tied players.
 *
 * Everything is written denormalised. Once confirmed, this entry never changes
 * again: not when a member leaves the roster, not when the tournament is
 * renamed, and not when a scoring correction would otherwise re-decide it.
 */
export async function confirmChampion(
  eventId: string,
  /** For a tie, one of the players who finished level; where nobody is first, one of those who hold a place. */
  playerId?: string,
  note = "",
): Promise<RosterResult & { championName?: string }> {
  const { organizationId, role } = await requireRosterOrg();
  if (role !== "admin") return { ok: false, error: ORGANIZER_NAMES_THE_CHAMPION };
  // Types are erased at run time and this is a public endpoint.
  if (typeof eventId !== "string" || (playerId !== undefined && typeof playerId !== "string") || typeof note !== "string") {
    return { ok: false, error: "Tournament not found." };
  }

  // The board is gated where it is read, so a row written here on a plan
  // without it would be kept and never shown — refused instead, with the same
  // words the screen uses.
  if (!(await organizationAllows(organizationId, "honours"))) return { ok: false, error: HONOURS_LOCKED };

  const found = await championFor(organizationId, eventId);
  if (!found) return { ok: false, error: "Tournament not found." };

  const { suggestion } = found;

  const write = (lines: HonoursLine[]) => writeHonours({ organizationId, eventId, event: found.event, lines });

  // A clean winner: the app's own answer, never the caller's.
  if (suggestion.ok) {
    return write([{
      // A team cup's champion is a TEAM, named with its score — "Oakmere
      // 6½–3½". `playerId` holds a PLAYER or nothing: a team's line carries
      // no id (one champion per cup, so (eventId, "") is its one line), and
      // the column is never given a flight to be mistaken for a person. A pair
      // that won a four-ball or a foursomes is the same: both names, no id.
      playerId: suggestion.team || suggestion.side ? "" : suggestion.playerId,
      championName: suggestion.team ? suggestion.team.score : suggestion.name,
      // How the play-off ended, as Results has it, where nobody wrote a note of their own.
      note: note.trim() || (suggestion.playoff?.note ?? ""),
    }]);
  }

  // A SHARED TITLE goes up as Results has it, everybody in it at once (ruling 1, 14 Dec 2026). A press naming ONE of them
  // is from a screen drawn before a play-off was said on Results, and is refused: this is not a second door to who won.
  if (suggestion.reason === "shared") {
    if (playerId) return { ok: false, error: CHAMPION_REFUSAL.shared };
    return write(
      suggestion.sides
        ? [{ playerId: "", championName: suggestion.sides.name, note: note.trim() || SHARED_TITLE }]
        : suggestion.tied.map((p) => ({
            playerId: p.playerId,
            championName: p.name,
            note: note.trim() || `Shared title with ${namesOf(suggestion.tied.filter((o) => o.playerId !== p.playerId))}`,
          })),
    );
  }

  // NOBODY FIRST ON RESULTS, its final without a winner: the committee names one of the players who hold a place.
  if (suggestion.choices) {
    const named = suggestion.choices.find((p) => p.playerId === playerId);
    if (!named) return { ok: false, error: "Choose who has the title." };
    return write([{ playerId: named.playerId, championName: named.name, note: note.trim() || NAMED_BY_THE_COMMITTEE }]);
  }

  // A tie is the other case a committee's choice is needed, and the choice is
  // still constrained to the players who actually finished level. Anything
  // else — an unfinished tournament, an empty board — is refused outright with
  // the reason, rather than accepting a name for a result that does not exist.
  if (suggestion.reason !== "tied") {
    return { ok: false, error: CHAMPION_REFUSAL[suggestion.reason] };
  }
  const chosen = suggestion.tied.find((p) => p.playerId === playerId);
  if (!chosen) {
    return {
      ok: false,
      error: `Pick which of the tied players won: ${suggestion.tied.map((p) => p.name).join(", ")}.`,
    };
  }
  return write([{ playerId: chosen.playerId, championName: chosen.name, note }]);
}

interface HonoursLine {
  playerId: string;
  championName: string;
  note: string;
}

const REOPENED_MEANWHILE = "The results were reopened while this was being saved. Reload to see them as they are.";

/**
 * The one place a board entry is written. A shared title is several lines, and they go up together or not at all.
 *
 * UNDER THE EVENT'S LOCK, which Reopen takes too (S9 of the review of #1798): the champion was worked out before this, so
 * a Reopen in between had already looked for a name to take down, found none, and left this one on a reopened tournament.
 * Whether it is still the same completion is asked again here.
 */
async function writeHonours(input: {
  organizationId: string;
  eventId: string;
  event: { name: string; dates: string; year: number; completedAt: Date | null };
  lines: HonoursLine[];
}): Promise<RosterResult & { championName?: string }> {
  const session = await getSession();
  const run = () =>
    prisma.$transaction(
      async (tx): Promise<{ ok: true; names: string[] } | { ok: false; error: string }> => {
        await lockEventFirst(tx, input.eventId);
        const now = await tx.event.findUnique({ where: { id: input.eventId }, select: { status: true, completedAt: true } });
        if (now?.status !== "completed" || now.completedAt?.getTime() !== input.event.completedAt?.getTime()) return { ok: false, error: REOPENED_MEANWHILE };
        // Two people on two screens each named a champion: the second would be a title the two share, which nobody said.
        const up = await tx.honoursEntry.findMany({ where: { organizationId: input.organizationId, eventId: input.eventId }, select: { playerId: true, championName: true } });
        const others = up.filter((e) => !input.lines.some((line) => line.playerId === e.playerId));
        if (others.length > 0) return { ok: false, error: `Already on the board for this tournament: ${namesOf(others.map((e) => ({ name: e.championName })))}. Take that name off first.` };
        const names: string[] = [];
        for (const line of input.lines) {
          const entry = await tx.honoursEntry.upsert({
            where: { eventId_playerId: { eventId: input.eventId, playerId: line.playerId } },
            // Re-confirming the same player is not an error — it re-stamps who said so,
            // which is the field a board is asked about years later.
            update: {
              note: line.note.trim().slice(0, 300),
              confirmedBy: session?.name ?? "",
              confirmedAt: new Date(),
            },
            create: {
              organizationId: input.organizationId,
              eventId: input.eventId,
              eventName: input.event.name,
              dates: input.event.dates,
              year: input.event.year,
              playerId: line.playerId,
              championName: line.championName,
              note: line.note.trim().slice(0, 300),
              confirmedBy: session?.name ?? "",
            },
          });
          names.push(entry.championName);
        }
        await tx.auditLog.create({ data: { eventId: input.eventId, actor: session?.name ?? "", action: "champion.confirmed", detail: `Put on the club's board: ${names.join(", ")}.` } });
        return { ok: true, names };
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  const done = await refusedIfBusy(run, EVENT_BUSY_REFUSAL);
  if (!done.ok) return done;
  return { ok: true, championName: namesOf(done.names.map((name) => ({ name }))) };
}

/**
 * Take a name back off the board.
 *
 * A club that confirmed the wrong player has to be able to fix it, and the
 * alternative — editing the row — would let a name be changed without anyone
 * re-confirming it. Removing and confirming again leaves `confirmedBy` honest.
 */
export async function removeFromHonours(entryId: string): Promise<RosterResult> {
  const { organizationId, role } = await requireRosterOrg();
  if (role !== "admin") return { ok: false, error: ORGANIZER_NAMES_THE_CHAMPION };
  const entry =
    typeof entryId === "string"
      ? await prisma.honoursEntry.findFirst({ where: { id: entryId, organizationId }, select: { eventId: true, championName: true } })
      : null;
  if (!entry) return { ok: false, error: "That board entry isn't this club's." };
  const session = await getSession();
  await prisma.$transaction(async (tx) => {
    await tx.honoursEntry.delete({ where: { id: entryId } });
    // A line on the board outlives its tournament, and the record belongs to the tournament.
    const event = await tx.event.findUnique({ where: { id: entry.eventId }, select: { id: true } });
    if (event) {
      await tx.auditLog.create({ data: { eventId: event.id, actor: session?.name ?? "", action: "champion.removed", detail: `Taken off the club's board: ${entry.championName}.` } });
    }
  });
  revalidatePath("/", "layout");
  return { ok: true };
}
