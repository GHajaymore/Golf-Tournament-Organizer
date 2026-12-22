"use server";
import { fieldRefusal } from "@/lib/services/field-change";
import { revalidatePath } from "next/cache";
import { boardChanged } from "@/lib/services/board-refresh";
import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { getSession } from "@/lib/auth";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import { syncPlayerAccount } from "@/lib/services/player-access";
import { upsertMember, entryContactNeeds } from "@/lib/services/roster";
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
import { parseCsv, hasNameColumn, nameFrom, cell, splitCsvLine, splitCsvRecords, csvSizeRefusal } from "@/lib/csv";
import { parseHandicapInput, saidHandicapType, contactGap } from "@/lib/domain/registration-intake";
import { fieldLimitFor } from "@/lib/services/waitlist";
import { organizationsForOrganizer } from "@/lib/services/organization";
import { EMAIL_RE } from "@/lib/domain/typed-limits";
import { GUEST } from "@/lib/domain/entry-standing";
import { hasIndex, indexLabel } from "@/lib/domain/handicap-label";
import { importNotes, type ImportNote, type ImportNoteWhy } from "@/lib/domain/import-notes";
import {
  idKey,
  idsOnManyNames,
  movedFar,
  nameKey,
  numberKey,
  numberToKeep,
  readsAsRenumbered,
  whoIsWho,
  type FileLine,
  type HeldPerson,
  type Who,
} from "@/lib/domain/who-is-who";
import {
  ANSWERS_REFUSED,
  MOST_IMPORT_BYTES,
  MOST_IMPORT_ROWS,
  TOO_LARGE_WITH_ANSWERS,
  TOO_MANY_ROWS,
  DIGEST_HEX,
  DIGEST_VERSION,
  answersFitFile,
  readAnswers,
  settleName,
  type ImportAnswers,
  type ImportQuestion,
  type Settled,
} from "@/lib/domain/import-answers";
import { withClubRosterLock } from "@/lib/services/club-roster-lock";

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
  /** Who is worth a look, and why: one entry for each reason, with the names. */
  notes?: ImportNote[];
  /** Every row it could not place, asked. Nothing about those people was changed; she answers by sending the file again. */
  questions?: ImportQuestion[];
  /** The file looks like a club that gave out new numbers. Sent back with her answers: it can only make the import ask more. */
  renumbered?: boolean;
  // There was a `missingMobile` count here, said at the import because Par
  // made every entrant give a mobile. Since 2026-10-21 (decisions review A7)
  // no plan does: a tournament asks only when its organizer turns it on, and a
  // club roster has no tournament behind it, so there is nothing to warn of.
  error?: string;
}

/** Said when a member was changed at another desk between the read and the write of this save. */
const CHANGED_WHILE_SAVING = "Somebody changed the members list while this was saving, so nothing was saved. Press Import again.";

/** The save is undone whole: a member no longer reads as he was read. */
class ReadChanged extends Error {}

/** How much her answers weigh, as they were sent. */
function sizeOf(sent: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(sent) ?? "", "utf8");
  } catch {
    return Number.POSITIVE_INFINITY;
  }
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
 *
 * WHO EACH ROW IS is `whoIsWho`'s answer (`domain/who-is-who.ts`), worked out for
 * the whole file before anything is written: a member, somebody new, or a
 * question. Here its answer is only carried out, in one save under the club's
 * lock. A row it cannot place is ASKED (the design of 20 Dec 2026): nothing about
 * that person changes, and the question comes back with the answer to this press.
 *
 * HER ANSWERS come back as `sent`, with the file. Nothing was kept, so everything
 * is worked out again inside the lock, and a name is saved only if its question
 * is exactly as it was (`askedOf`), every open row of it is answered, and each
 * choice is one just worked out (`settleName`). Only the names she answered are
 * written; the rest of the file was saved by the first press. This is a public
 * endpoint: rights first, then the size, then the shape of her answers, whole,
 * then the file. No name, address or answer is logged.
 */
export async function importCsvMembers(csv: string, sent?: unknown): Promise<MemberImportResult> {
  const { organizationId } = await requireRosterOrg();
  const empty = { imported: 0, updated: 0, skippedDuplicates: 0, skippedInvalid: 0, unknownColumns: [], nineReplaced: 0 };
  if (typeof csv !== "string") return { ...empty, error: "The file is empty." };

  // The size before any of it is read: the file, and the file with her answers (a body past 1 MB never arrives whole).
  const tooBig = csvSizeRefusal(Buffer.byteLength(csv, "utf8"));
  if (tooBig) return { ...empty, error: tooBig };
  const answering = sent !== undefined && sent !== null;
  if (answering && Buffer.byteLength(csv, "utf8") + sizeOf(sent) > MOST_IMPORT_BYTES) return { ...empty, error: TOO_LARGE_WITH_ANSWERS };
  const answers = answering ? readAnswers(sent) : null;
  if (answering && !answers) return { ...empty, error: ANSWERS_REFUSED };

  // PostgreSQL holds no zero character in any text, so one in a file refused the whole list.
  csv = csv.replaceAll("\u0000", "");
  const table = parseCsv(csv);
  if (!table) return { ...empty, error: "The file is empty." };
  if (!hasNameColumn(table)) {
    return {
      ...empty,
      error:
        'Couldn\'t find a name column in the header row. Expected a header like: name, email, handicap, phone — or first name and last name in separate columns.',
    };
  }
  if (table.rows.length > MOST_IMPORT_ROWS) return { ...empty, error: TOO_MANY_ROWS };
  if (answers && !answersFitFile(answers, table.rowNumbers)) return { ...empty, error: ANSWERS_REFUSED };

  // Through the same record splitter as parseCsv, or a quoted newline in the
  // HEADER would make this read a different first row than the table did.
  const unknownColumns = splitCsvLine(splitCsvRecords(csv).filter((l) => l.trim() !== "")[0])
    .filter((_, i) => table.columns[i] === null)
    .map((h) => h.replace(/^﻿/, "").trim())
    .filter(Boolean);

  let skippedInvalid = 0;
  const lines: ImportLine[] = [];
  table.rows.forEach((row, at) => {
    const name = nameFrom(table, row);
    if (!name) {
      skippedInvalid += 1;
      return;
    }
    const email = cell(table, row, "email").toLowerCase();
    let refused = false;
    if (email && !EMAIL_RE.test(email)) {
      // Not stored, and still one of the name when it is decided who the other lines are.
      refused = true;
      skippedInvalid += 1;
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
    const written = row.map((c) => c.trim());
    while (written.length && written[written.length - 1] === "") written.pop();
    lines.push({
      row: table.rowNumbers[at],
      data,
      // A blank cell says nothing: a narrower export would otherwise wipe phone numbers and GHIN numbers off the roster.
      filled: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== "")),
      figure,
      said,
      refused,
      asWritten: JSON.stringify(written),
    });
  });

  let saved: Omit<MemberImportResult, "skippedInvalid" | "unknownColumns">;
  try {
    saved = await withClubRosterLock(organizationId, async (tx) => {
      // Read after the lock: a second press waits here, then finds everybody the first one stored.
      const club = await rosterAsItStands(tx, organizationId);
      const { added, changed, setAside, renumbered, answeredRows, ...told } = whatToSave(lines, club, answers);
      if (added.length) {
        await tx.member.createMany({ data: added.map((p) => ({ ...p.cells, ...heldIndex(p.index), organizationId })) });
      }
      // Only if he still reads as he was read: Edit and Add take no lock yet, and may have landed in between.
      for (const { id, readAt, patch } of changed) {
        const { count } = await tx.member.updateMany({ where: { id, organizationId, updatedAt: readAt }, data: patch });
        if (count !== 1) throw new ReadChanged();
      }
      // The questions as they stand after this save, so each digest is the one the next press works out.
      const now = added.length || changed.length ? await rosterAsItStands(tx, organizationId) : club;
      const asked = questionsOf(lines, now, renumbered, setAside);
      // The remaining questions (design 3.3 step 8): a name her answers just settled is not asked back in the same breath.
      // Nothing remembers her answer, so the same file pressed again may ask it again (the Test Engineer's s15).
      const answered = new Set(answeredRows);
      const questions = asked.questions.filter((q) => !answered.has(q.row));
      return { ...told, imported: added.length, updated: changed.length, questions, renumbered: asked.renumbered };
    });
  } catch (e) {
    if (e instanceof ReadChanged) return { ...empty, skippedInvalid, unknownColumns, error: CHANGED_WHILE_SAVING };
    throw e;
  }

  await refresh();
  return { ...saved, skippedInvalid, unknownColumns };
}

/** The club's whole list, oldest first, and who of it is on the books only as a guest. Read on `tx`, inside the lock. */
async function rosterAsItStands(tx: Prisma.TransactionClient, organizationId: string): Promise<Roster> {
  const held = await tx.member.findMany({ where: { organizationId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const guests = await tx.member.findMany({
    where: { organizationId, entries: { some: {}, none: { standing: { not: GUEST } } } },
    select: { id: true },
  });
  return { held, guestOnly: new Set(guests.map((g) => g.id)) };
}

interface Roster {
  held: readonly (HeldMember & { id: string; status: string; updatedAt: Date })[];
  guestOnly: ReadonlySet<string>;
}

/** The rows of the file as `whoIsWho` reads them. */
const fileLinesOf = (lines: readonly ImportLine[]): FileLine[] =>
  lines.map((l) => ({
    row: l.row,
    name: l.data.name,
    email: l.data.email,
    memberNumber: l.data.memberNumber,
    ghin: l.data.ghin,
    figure: l.figure,
    kind: l.said ?? "18",
    kindSaid: l.said !== null,
    asWritten: l.asWritten,
    refused: l.refused,
  }));

/** The club's list as `whoIsWho` reads it. */
const heldPeopleOf = (club: Roster): HeldPerson[] =>
  club.held.map((m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    memberNumber: m.memberNumber,
    ghin: m.ghin,
    active: m.status === "active",
    guestOnly: club.guestOnly.has(m.id),
    handicap: hasIndex(m) ? m.handicap : null,
    handicapType: m.handicapType,
  }));

/**
 * Everything that makes a row's question the question it is (design 3.2): the rows of the name, every member of the
 * name, whoever holds an email on those rows, how the club reads (renumbered), which rows she said are two people, and
 * the question itself with its choices. Any of it different, and her answer to it is not used.
 */
function digestsOf(lines: readonly ImportLine[], club: Roster, who: readonly Who[], renumbered: boolean, setAside: ReadonlySet<number>): Map<number, string> {
  const rowsOf = new Map<string, number[]>();
  lines.forEach((l, i) => rowsOf.set(nameKey(l.data.name), [...(rowsOf.get(nameKey(l.data.name)) ?? []), i]));
  const membersOf = new Map<string, Roster["held"][number][]>();
  for (const m of club.held) membersOf.set(nameKey(m.name), [...(membersOf.get(nameKey(m.name)) ?? []), m]);
  const holderOfEmail = new Map(club.held.filter((m) => m.email).map((m) => [m.email.trim().toLowerCase(), m]));
  const ofName = new Map<string, unknown>();
  const nameParts = (key: string) => {
    if (!ofName.has(key)) {
      const rows = rowsOf.get(key) ?? [];
      const emails = [...new Set(rows.map((i) => lines[i].data.email).filter(Boolean))].sort();
      ofName.set(key, {
        name: key,
        renumbered,
        rows: rows.map((i) => {
          const l = lines[i];
          return [l.row, l.data.name, l.data.email, l.data.memberNumber, l.data.ghin, l.figure, l.said, l.refused, setAside.has(l.row)];
        }),
        members: (membersOf.get(key) ?? []).map((m) => [m.id, m.name, m.email, m.memberNumber, m.ghin, m.handicap, m.handicapType, m.handicapSource, m.status, club.guestOnly.has(m.id)]),
        holders: emails.map((e) => {
          const m = holderOfEmail.get(e);
          return m ? [e, m.id, m.name] : [e];
        }),
      });
    }
    return ofName.get(key);
  };
  const out = new Map<number, string>();
  who.forEach((w, i) => {
    if (w.is !== "ask") return;
    out.set(lines[i].row, askedOf({ of: nameParts(nameKey(lines[i].data.name)), row: lines[i].row, why: w.why, inList: w.inList, couldBe: w.couldBe }));
  });
  return out;
}

/** The digest of a question: every part that makes it the question it is, versioned. */
function askedOf(parts: unknown): string {
  return DIGEST_VERSION + createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, DIGEST_HEX);
}

/** What the screen is given of each question: the row, the choices, and what she needs to see to answer. */
function questionsOf(lines: readonly ImportLine[], club: Roster, renumbered: boolean, setAside: readonly number[]): { questions: ImportQuestion[]; renumbered: boolean } {
  const who = whoIsWho(fileLinesOf(lines), heldPeopleOf(club), { renumbered, apart: setAside });
  const worked = { who, renumbered: renumbered || readsAsRenumbered(who) };
  const digests = digestsOf(lines, club, worked.who, worked.renumbered, new Set(setAside));
  const byId = new Map(club.held.map((m) => [m.id, m]));
  const shown = (m: { email: string; memberNumber: string; ghin: string }, index: StoredIndex | null) => ({
    memberNumber: m.memberNumber,
    ghin: m.ghin,
    email: m.email,
    handicap: index && hasIndex(index) ? indexLabel(index) : "",
  });
  const questions: ImportQuestion[] = [];
  worked.who.forEach((w, i) => {
    if (w.is !== "ask") return;
    const l = lines[i];
    const members = w.couldBe.flatMap((c) => {
      const m = typeof c === "object" && "member" in c ? byId.get(c.member) : undefined;
      return m ? [{ ...shown(m, heldIndex(m)), id: m.id, name: m.name, active: m.status === "active" }] : [];
    });
    const index = l.figure === null ? null : storedIndex(l.figure, l.said ?? "18", "manual");
    questions.push({ row: l.row, name: l.data.name, asked: digests.get(l.row)!, why: w.why, inList: w.inList, couldBe: w.couldBe, says: shown(l.data, index), members });
  });
  return { questions, renumbered: worked.renumbered };
}

/** The two cells that say who somebody is, and what is said when one changes. */
const NUMBER_CELLS = [["memberNumber", "number-changed"], ["ghin", "id-changed"]] as const;
type NumberCell = (typeof NUMBER_CELLS)[number][0];

/**
 * What the file changes, and what the secretary is told of it.
 *
 * With no answers (the first press): every row `whoIsWho` is sure of, and nothing of a name with a question open. With
 * her answers: only the names she answered, each whole or not at all, and only where its question is as it was.
 */
function whatToSave(lines: readonly ImportLine[], club: Roster, answers: ImportAnswers | null) {
  const { held } = club;
  const heldById = new Map(held.map((m) => [m.id, m]));
  const fileLines = fileLinesOf(lines);
  const people = heldPeopleOf(club);
  const work = (apart: readonly number[], renumbered: boolean) => {
    const who = whoIsWho(fileLines, people, { renumbered, apart });
    return { who, renumbered: renumbered || readsAsRenumbered(who) };
  };
  const base = work([], answers?.renumbered ?? false);
  const renumbered = base.renumbered;
  const key = lines.map((l) => nameKey(l.data.name));
  const rowsOfName = new Map<string, number[]>();
  key.forEach((k, i) => rowsOfName.set(k, [...(rowsOfName.get(k) ?? []), i]));
  const atRow = new Map(lines.map((l, i) => [l.row, i]));

  const found = new Map<ImportNoteWhy, string[]>();
  const say = (why: ImportNoteWhy, name: string) => found.set(why, [...(found.get(why) ?? []), name]);

  /** What each row comes to: what whoIsWho is sure of, or for an answered name, her answers. */
  const decided = new Map<number, Settled>();
  /** Rows she said are two people: each asked again by itself, the shared ID set aside. */
  const setAside: number[] = [];
  let who = base.who;
  const answeredNames = new Set(answers ? answers.rows.map((a) => key[atRow.get(a.row)!]) : []);
  /** Names her answers settled in this press: what she just answered is not handed back to her in its answer. */
  const settledNames = new Set<string>();

  if (!answers) {
    who.forEach((w, i) => {
      if (w.is === "member") decided.set(i, { member: w.id });
      else if (w.is === "new") decided.set(i, "new");
    });
  } else {
    const answerOf = new Map(answers.rows.map((a) => [a.row, a]));
    const baseDigests = digestsOf(lines, club, base.who, renumbered, new Set());
    for (const name of answeredNames) {
      const rows = rowsOfName.get(name)!;
      const fits = (digests: ReadonlyMap<number, string>) =>
        rows.every((i) => {
          const a = answerOf.get(lines[i].row);
          return !a || digests.get(lines[i].row) === a.asked;
        });
      let theirs = base.who;
      if (!fits(baseDigests)) {
        // Answered as she was asked after saying they are two people: the rows of one ID, each by itself.
        const ids = rows.map((i) => idKey(lines[i].data.ghin));
        const shared = rows.filter((_, x) => ids[x] && ids.filter((id) => id === ids[x]).length > 1).map((i) => lines[i].row);
        const apart = shared.length > 1 ? work(shared, renumbered) : null;
        if (!apart || !fits(digestsOf(lines, club, apart.who, renumbered, new Set(shared)))) {
          say("changed-meanwhile", lines[rows[0]].data.name);
          continue;
        }
        theirs = apart.who;
      }
      const mine = new Map(rows.flatMap((i) => (answerOf.has(lines[i].row) ? [[lines[i].row, answerOf.get(lines[i].row)!.choice] as const] : [])));
      const settled = settleName(
        rows.map((at) => ({ at, who: theirs[at] })),
        (at) => lines[at].row,
        mine,
      );
      if (!settled.ok) {
        if (settled.why === "two-people") setAside.push(...rows.filter((i) => mine.get(lines[i].row) === "two-people").map((i) => lines[i].row));
        else say(settled.why === "changed" ? "changed-meanwhile" : settled.why === "unanswered" ? "answer-together" : "two-rows-one-member", lines[rows[0]].data.name);
        continue;
      }
      for (const [at, s] of settled.rows) decided.set(at, s);
      settledNames.add(name);
      if (theirs !== base.who) who = who.map((w, i) => (rows.includes(i) ? theirs[i] : w));
    }
  }

  const added: { cells: MemberCells; index: StoredIndex }[] = [];
  const changed: { id: string; readAt: Date; patch: Partial<MemberCells & StoredIndex> }[] = [];
  let same = 0;
  let nineReplaced = 0;

  // The rows of one person, in the file's order: the later one is used.
  const linesOf = new Map<number, ImportLine[]>(lines.map((l, i) => [i, [l]]));
  who.forEach((w, i) => {
    if (w.is !== "again" || w.wordForWord) return;
    const used = atRow.get(w.row);
    if (used !== undefined && used !== i) linesOf.get(used)!.push(lines[i]);
  });
  for (const rs of linesOf.values()) rs.sort((a, b) => a.row - b.row);

  /** Emails a row of this save has been given, and to whom, so a second row cannot be given one too. */
  const emailsGiven = new Map<string, string>();
  const heldEmail = new Map(held.filter((m) => m.email).map((m) => [m.email.trim().toLowerCase(), m.id]));
  const emailHolder = (email: string, exceptId: string | null) =>
    !!email && (emailsGiven.has(email) || (heldEmail.has(email) && heldEmail.get(email) !== exceptId));
  /** Who has the email a row was not given: "Mary Hale (Tom Hale has it)" (H15), so she can see why. */
  const holderOf = (email: string): string | undefined => emailsGiven.get(email) ?? heldById.get(heldEmail.get(email) ?? "")?.name;

  /** Said once everybody is worked out: who else has the number then is not known before. */
  const renumberedNotes: { why: "number-changed" | "id-changed"; cell: NumberCell; id: string; name: string; from: string; to: string }[] = [];
  const heldOfName = new Map<string, Roster["held"][number][]>();
  for (const m of held) heldOfName.set(nameKey(m.name), [...(heldOfName.get(nameKey(m.name)) ?? []), m]);
  const namesakes = (name: string, exceptId: string | null) => (heldOfName.get(nameKey(name)) ?? []).filter((m) => m.id !== exceptId);
  const asNumbered = (m: { name: string; memberNumber: string; ghin: string }) =>
    m.memberNumber ? `${m.name}, ${m.memberNumber}` : m.ghin ? `${m.name}, ${m.ghin}` : m.name;
  /** How many rows of each name this save adds: two added together of one name are said, as one added beside a held one is (S01). */
  const addedOfName = new Map<string, number>();
  decided.forEach((s, i) => {
    if (s === "new") addedOfName.set(key[i], (addedOfName.get(key[i]) ?? 0) + 1);
  });

  lines.forEach((line, i) => {
    const { name } = line.data;
    const w = who[i];
    // Her answers write and say only what is about the names she answered: the rest of the file was the first press's.
    if (answers && !answeredNames.has(key[i])) return;
    if (line.refused) {
      say("left-out", name);
      return;
    }
    if (w.is === "again") {
      if (w.wordForWord) say("repeated", name);
      return;
    }
    if (w.is === "unchanged" && !answers) say("inactive", name);
    if (w.is === "waits" && !answers) say("waits", name);
    const s = decided.get(i);
    if (!s || s === "leave") return;

    const was = typeof s === "object" ? heldById.get(s.member) : null;
    if (was === undefined) return;
    const theirs = linesOf.get(i)!;
    const own = line.data.email;
    const emailIsSomebodyElses = !!own && own !== was?.email.toLowerCase() && emailHolder(own, was?.id ?? null);
    const now = carriedOut(theirs, was, emailIsSomebodyElses, w.is === "member" && w.said.includes("renamed"));
    if (now.cells.email) emailsGiven.set(now.cells.email.toLowerCase(), name);
    if (theirs.length > 1) say("later-line", hasIndex(now.index) ? `${name} (${indexLabel(now.index)})` : name);
    const knownByNameAlone = w.is === "member" && w.said.includes("one-of-two");

    if (!was) {
      added.push(now);
      const others = namesakes(name, null);
      if (others.length) {
        const list = others.filter((m) => !club.guestOnly.has(m.id));
        if (list.length) say("same-name", `${asNumbered(now.cells)} (you also have ${listed(list.map(asNumbered))})`);
        else say("beside-guest", name);
      } else if ((addedOfName.get(key[i]) ?? 0) > 1) say("same-name", asNumbered(now.cells));
      if (emailIsSomebodyElses) {
        const holder = holderOf(own);
        say("no-email", holder && holder !== name ? `${name} (${holder} has it)` : name);
      }
      return;
    }

    const index = heldIndex(was);
    const patch = {
      ...Object.fromEntries(Object.entries(now.cells).filter(([k, v]) => v !== was[k as keyof MemberCells])),
      ...(sameIndex(now.index, index) ? {} : now.index),
    };
    // His own email and another's in the file. (A blank one is a couple sharing an email: said when he joined, not each month.)
    if (emailIsSomebodyElses && was.email) say("email-not-saved", name);
    if (Object.keys(patch).length === 0) {
      same += 1;
      return;
    }
    changed.push({ id: was.id, readAt: was.updatedAt, patch });
    for (const [cell, why] of NUMBER_CELLS) {
      const [from, to] = [was[cell], now.cells[cell]];
      if (from && numberKey(from) !== numberKey(to)) renumberedNotes.push({ why, cell, id: was.id, name: was.name, from, to });
      // A first number or ID, filled in from a row known by the name alone where the club has more than one of it (S4).
      if (!from && to && knownByNameAlone) {
        const others = namesakes(was.name, was.id);
        const holder = held.find((m) => m.id !== was.id && m[cell] && numberKey(m[cell]) === numberKey(to));
        const why4 = cell === "ghin" ? "id-added" : "number-added";
        say(why4, `${was.name}, ${to} (${holder ? `${holder.name} has ${to} too` : `you have ${others.length + 1} members of that name`})`);
      }
    }
    if (now.cells.name !== was.name) say("renamed", `${was.name} is now ${now.cells.name}`);
    if (now.cells.email !== was.email) say(was.email ? "email-changed" : "email-added", was.name);
    if (was.status !== "active") say("still-inactive", was.name);
    // Assumed, not said: the one change of kind a file makes silently, so it is counted and told.
    if (now.kindAssumed && hasIndex(index) && index.handicapType === "9" && now.index.handicapType !== "9") nineReplaced += 1;
    // Every saved move of more than 5.0 is named, however he was known (S3, G1).
    if (hasIndex(index) && hasIndex(now.index) && movedFar(eighteenHoleFigure(index), eighteenHoleFigure(now.index))) {
      say("big-move", `${was.name}, ${indexLabel(index)} to ${indexLabel(now.index)}`);
    }
  });

  if (renumberedNotes.length) {
    // Everybody as the whole file leaves them: a number passed on further down is nobody's twice.
    const patchOf = new Map(changed.map((c) => [c.id, c.patch]));
    const everybody: { id: string | null; cells: MemberCells }[] = [
      ...held.map((m) => ({ id: m.id, cells: { ...cellsOf(m), ...patchOf.get(m.id) } })),
      ...added.map((p) => ({ id: null, cells: p.cells })),
    ];
    for (const [cell] of NUMBER_CELLS) {
      const having = new Map<string, { id: string | null; name: string }[]>();
      for (const { id, cells } of everybody) {
        if (!cells[cell]) continue;
        const those = having.get(numberKey(cells[cell])) ?? [];
        those.push({ id, name: cells.name });
        having.set(numberKey(cells[cell]), those);
      }
      for (const { why, id, name, from, to } of renumberedNotes.filter((n) => n.cell === cell)) {
        const [other, ...more] = (having.get(numberKey(to)) ?? []).filter((m) => m.id !== id);
        const too = !other ? "" : more.length ? ` (${other.name} and ${more.length} more have ${to} too)` : ` (${other.name} has ${to} too)`;
        say(why, `${name}, ${from} to ${to}${too}`);
      }
    }
  }

  // An ID on three or more people is nobody's (S5): said once, for the first press.
  if (!answers) {
    for (const [id, n] of idsOnManyNames(fileLines, people)) say("shared-id", `The handicap ID ${id} is on ${n} people, so it was not used`);
  }

  const answeredRows = lines.filter((_, i) => settledNames.has(key[i])).map((l) => l.row);
  return { added, changed, setAside, renumbered, answeredRows, skippedDuplicates: same, nineReplaced, notes: importNotes(found) };
}

/** "Tom Hale, 101, and Tom Hale, 102": everybody, the last after "and". */
function listed(all: readonly string[]): string {
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")}, and ${all[all.length - 1]}`;
}

type MemberCells = ReturnType<typeof cleanMemberData>;

/** One line of a member file, read. */
interface ImportLine {
  /** The row her spreadsheet shows, the heading being row 1. */
  row: number;
  data: MemberCells;
  /** The cells that hold something. */
  filled: Partial<MemberCells>;
  /** The handicap, where the cell held one that can be read. */
  figure: number | null;
  /** 9 or 18, where the file says which. */
  said: "9" | "18" | null;
  refused: boolean;
  asWritten: string;
}

type HeldMember = MemberCells & { handicap: number; handicapType: string; handicapSource: string };

function sameIndex(a: StoredIndex, b: StoredIndex): boolean {
  return a.handicap === b.handicap && a.handicapType === b.handicapType && a.handicapSource === b.handicapSource;
}


/** One person as they stand once their lines are carried out, in order, over what the club held of them. */
function carriedOut(
  theirs: readonly ImportLine[],
  was: HeldMember | null,
  emailIsSomebodyElses: boolean,
  renamed: boolean,
): { cells: MemberCells; index: StoredIndex; kindAssumed: boolean } {
  const [first] = theirs;
  let cells = was ? cellsOf(was) : first.data;
  let index = was ? heldIndex(was) : storedIndex(null, first.said ?? "18", "manual");
  let kindAssumed = false;
  for (const { filled, figure, said } of theirs) {
    cells = {
      ...cells,
      ...filled,
      // "42" over a "0042" on file is the same number with its zeros lost, and a blank cell says nothing.
      memberNumber: numberToKeep(cells.memberNumber, filled.memberNumber ?? cells.memberNumber),
      ghin: numberToKeep(cells.ghin, filled.ghin ?? cells.ghin),
    };
    // Only when the cell actually held a readable handicap: a blank one
    // must not write a 0 over a stored index, and neither must "n/a".
    // And the figure never without its kind: 14.2 imported over a nine-hole
    // 6.8 kept the "9" and played off 28.4 (H13 6). A 9/18 cell beside no
    // figure says nothing about the index on file, and changes nothing.
    index = {
      ...index,
      ...(figure === null
        ? {}
        : storedIndex(figure, kindOfFigure(figure, said, index), was?.handicapSource === "ghin" ? "ghin" : "manual")),
    };
    if (figure !== null) kindAssumed = said === null;
  }
  // A member keeps the spelling the club holds: a file in capitals, or without the accents, renames nobody.
  if (was && !renamed) cells = { ...cells, name: was.name };
  // Theirs already, however its capitals are typed, or somebody else's: the email stays as it is.
  if (emailIsSomebodyElses || cells.email === was?.email.toLowerCase()) cells = { ...cells, email: was?.email ?? "" };
  return { cells, index, kindAssumed };
}

/** A member's own cells, without the rest of the row. */
function cellsOf(m: HeldMember): MemberCells {
  const { name, email, phone, ghin, handicapBodyId, homeClub, gender, preferredTee, memberNumber, notes } = m;
  return { name, email, phone, ghin, handicapBodyId, homeClub, gender, preferredTee, memberNumber, notes };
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

  const existing = await prisma.player.findMany({
    where: { eventId },
    select: { memberId: true, email: true },
  });
  const takenIds = new Set(existing.map((p) => p.memberId).filter(Boolean) as string[]);
  const takenEmails = new Set(existing.map((p) => p.email.trim().toLowerCase()).filter(Boolean));

  let confirmedCount = await prisma.player.count({ where: { eventId, status: "confirmed" } });
  const agg = await prisma.player.aggregate({ where: { eventId }, _max: { seed: true } });
  let seed = (agg._max.seed ?? 0) + 1;
  // The organizer's capacity, tightened to the tier's field cap when the owner
  // has enforcement on (a no-op otherwise). Members over the cap waitlist by the
  // same rule as any full field, so adding the whole club never silently
  // exceeds the tier — it queues the overflow instead.
  const capacity = await fieldLimitFor(event);
  const unlimited = capacity <= 0;

  let added = 0;
  let waitlisted = 0;
  let skipped = 0;
  const needContact: string[] = [];
  const needPhone: string[] = [];
  const noEmailYet: string[] = [];
  // The same answer the roster picker shows beside each member before the tick
  // — see `entryContactNeeds` and `contactGap`.
  const needs = await entryContactNeeds(event);


  for (const m of members) {
    if (takenIds.has(m.id) || (m.email && takenEmails.has(m.email))) {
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
     * created never even got a sign-in account (syncPlayerAccount below is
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

    await prisma.player.create({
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
    await syncPlayerAccount(eventId, m.name, m.email);
    takenIds.add(m.id);
    if (m.email.trim()) takenEmails.add(m.email);
    else noEmailYet.push(m.name);
    added += 1;
  }

  const codesTurnedOn =
    noEmailYet.length > 0 &&
    (await codesOnForAnEntryWithoutEmail(eventId, "members were entered from the roster without an email"));
  await refresh();
  return {
    ok: true,
    added,
    waitlisted,
    skipped,
    needContact,
    needPhone,
    noEmailYet,
    ...(codesTurnedOn ? { codesTurnedOn } : {}),
  };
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
