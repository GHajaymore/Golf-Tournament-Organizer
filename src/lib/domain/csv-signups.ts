import { cell, emailCell, handicapCell, handicapIdCell, commaInHandicap, idLostToComma, lineAsWritten, lineIs, memberNumberCell, saidCell, standingCell, type CommaHandicap, type CsvTable, type LineNo } from "../csv";
import { EMAIL_RE } from "./typed-limits";
import { looksLikePhone, parseHandicapInput, saidHandicapType } from "./registration-intake";
import {
  addressKey,
  alreadyIn,
  filedUnderAnother,
  idKey,
  lineIndex,
  nearestFirst,
  numberKey,
  pairOnSharedNumber,
  personKey,
  ROWS_OF_ONE_NAME_MAX,
  sameLineOfTheList,
  sameOrAnother,
  type Entered,
  type HeIs,
  type OnMembers,
  type OnShared,
  type Proof,
  type SharedLine,
} from "./entry-member";
import { entryIndex } from "./lower-index";
import {
  commaLine,
  emailsNotAdded,
  leftOutSay,
  lineSaid,
  linesSaid,
  noMobileLines,
  oneNumberSay,
  sameNumberLines,
  type BesideOne,
  type EmailsNotAdded,
  type LinesSaid,
  type NoMobileLines,
  type SameNumberLines,
  type Told,
} from "./left-out-words";
import {
  defaultStanding,
  handicapIdKey,
  readStanding,
  GUEST,
  MEMBER,
  type EntryStanding,
  type StandingCheck,
} from "./entry-standing";

/**
 * ONE READING OF AN ENTRY LIST, FOR THE PREVIEW AND THE IMPORT (no-email player
 * identity, PR 1).
 *
 * `previewCsvSignups` shows what a file will do and `importCsvSignups` does
 * it; both read every row through this, so the preview cannot promise a row
 * the import then skips, or call a row a member that the import stores as a
 * guest. The import never trusts the preview: it re-reads the file and applies
 * the organizer's switches (`choices`) through `readChoices` here.
 *
 * Pure, so the whole table of Ajay's default is unit-tested without a database.
 */

export interface SignupRowPlan {
  /** The row's position in the file's data rows (0-based), which is what a switch names. */
  row: number;
  /** The text line it starts on, which is what a sentence names. */
  line: LineNo;
  name: string;
  /** As the file had it, lower-cased. "" where the cell says there is none ("N/A": `emailCell`). */
  email: string;
  /** The handicap ID cell, as typed. "" where it says there is none. */
  handicapId: string;
  /** The member number cell, the same (Golf, 22 Dec, Q4: the entry list reads it, by the members import's rule). */
  memberNumber: string;
  standing: EntryStanding;
  /** Why the default is worth a look; null when the organizer chose or the file said. */
  check: StandingCheck | null;
  /** The roster member a "roster-name" check matched, as the roster spells them. */
  rosterName: string;
  /**
   * "same-name": nothing tells it apart from an earlier row of that name, and it is not that row written twice (Golf, 24 Dec, 4c).
   * "email-taken": a player of another name has its email, in the field or on an earlier row. It is somebody else, and never counted
   * as a duplicate: a father and son on one address, and the son was dropped as "already in the field".
   * "too-many-values": the line has more values than the file has headings (`tooManyValues`: a handicap written 12,4 in a comma
   * file, not quoted). Nothing of it is read, so it is judged before anything else, and it is named (Golf, 27 Dec 2026, no. 8).
   * "in-field": somebody of that name has an entry with an email, withdrawn or not, and the line gives nothing to say it is somebody else: no email,
   * no handicap ID, no member number (28 Dec 2026). It was entered beside him, and he was in the field twice. It is named, with its line.
   * "email-not-added": the line has an email, and the same handicap ID or member number as somebody of that name entered with none: one
   * person (Golf, 28 Dec 2026). It is named with what agreed (`agrees`), because the email it gives is not put on the entry.
   * "total": the line adds the others up and is nobody (`lineIs`). It is named too, and so is an "invalid" one with no name.
   * "left-out": it may be somebody else, and is left out and named, with a way in (`told`). Never among the duplicates.
   */
  skip: "invalid" | "duplicate" | "same-name" | "email-taken" | "in-field" | "email-not-added" | "too-many-values" | "total" | "left-out" | null;
  /**
   * What `skip` alone does not say, for the row on Check the list.
   * "no-mobile": an "invalid" member with none, where the club asks for one.
   * "listed-twice": a "duplicate" of another line of the file. Nobody of it is in the field, so she is never told he is.
   * "number-on-list", "number-entered": a "duplicate" for his handicap ID or member number alone (`provedOn`), which another line of
   * his name has, or an entry. Named, because a family can share a number.
   * "members": a "duplicate" for what Members holds of the player already in. "withdrawn", "disqualified": of one who has left the field.
   * And why a line is "left-out": it is not what Members holds of him, nothing tells the two apart, one email has two handicap IDs, or
   * Members has no more people of that name and number.
   */
  because?: "no-mobile" | "listed-twice" | "number-on-list" | "number-entered" | "members" | "withdrawn" | "disqualified" | "not-members" | "nothing-tells" | "same-email" | "past";
  provedOn?: Proof;
  /** What the lines he is one with lack: with no email on one of them, an email on this line would not let it in. */
  noEmail?: boolean;
  /** What is said of him by name, beyond the lists of their own (`leftOutSay`). */
  told?: Told[];
  /** Entered, and so is another line of the same name on the same member number, which Members gives to `held` people: she is told. */
  onOneNumber?: { lines: number; held: number };
  /** Where that line's handicap may be written with a comma, which may be where the mobile went. */
  comma?: CommaHandicap;
  /** What an "email-not-added" line and the entry agree on, and what may be said of the entry. */
  agrees?: { on: Proof; inField: boolean; emailBox: boolean; maybe?: true };
  /**
   * Entered, beside somebody of that name who may be the same person: both stand, and she is told before she saves and after it (Golf,
   * 28 Dec 2026). Absent where they are two. `inField`: the one already entered has a place. `about`: why they may be one.
   */
  besideOne?: Pick<BesideOne, "inField" | "about">;
  /** What goes on the entry: "" for a guest, whose email is never put where a sign-in reads it. */
  entryEmail: string;
  /** A guest row that carried an email: imported without it. */
  emailDropped: boolean;
  /** A "duplicate" that is somebody in the field whose entry is on no tees of its own. Absent for every other row. */
  onNoTees?: true;
}

/** An entry as it stands: what is on it, its handicap, and the member it is filed under as Members has him now. */
interface EntryHeld extends Entered {
  name: string;
  /** The organizer has put it on no tees of its own. */
  onNoTees: boolean;
  /** Its row on Entries has an Email box: a member's, confirmed or on the waiting list (`RegistrationClient`). */
  emailBox: boolean;
}

export interface SignupFacts {
  /** Every entry already in this tournament, whatever its state. */
  existing: EntryHeld[];
  /** The names on the club's roster, for the "same name as a member" check. */
  rosterNames: string[];
  /** Whether this tournament collects a mobile from every member (`phoneRequiredFor`). Never a guest. */
  needsPhone: boolean;
  /** What the club's list holds of each name (`onMembers`), from BEFORE the file: the import adds to Members as it goes. */
  members: OnMembers;
}

/**
 * The organizer's switches, read at the boundary: a row index the file has,
 * and a standing this app has. Anything else is dropped, never trusted.
 */
export function readChoices(raw: unknown, rowCount: number): Record<number, EntryStanding> {
  const out: Record<number, EntryStanding> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const row = Number(key);
    const standing = readStanding(value);
    if (!Number.isInteger(row) || row < 0 || row >= rowCount || !standing) continue;
    out[row] = standing;
  }
  return out;
}

/** A line of the file with everything it says, as keys. */
interface Line extends SharedLine {
  is: ReturnType<typeof lineIs>["is"];
  /** The plan it starts from, before anything is decided of it. */
  plan: SignupRowPlan;
  /** Word for word a line above it. */
  twiceWritten: boolean;
  /** Its handicap ID was lost to a comma (`idLostToComma`). */
  idLost: boolean;
  /** Nothing on it but the name: no email, no handicap ID, no member number. */
  onlyAName: boolean;
  comma: CommaHandicap | null;
}
type Decided = Partial<SignupRowPlan>;

/** An entry's email, ID and number as keys, and its member's. */
const asKeys = (e: EntryHeld): EntryHeld => ({
  ...e,
  email: addressKey(e.email),
  ghin: idKey(e.ghin),
  member: e.member && { ghin: idKey(e.member.ghin), memberNumber: numberKey(e.member.memberNumber), email: addressKey(e.member.email) },
});

/** His handicap on the list and on the entry, where the list gives one and it is another (Golf, h no. 12, B). */
function handicapDiffers(line: Line, entry: EntryHeld): Told[] {
  const [here, there] = [lineIndex(line, entry), entryIndex(entry)];
  return here === null || here === there ? [] : [{ say: "handicap", here, there }];
}

/** The line is somebody who withdrew or was disqualified: named with that, and never with his handicap or an email. */
const hasGone = (entry: EntryHeld, how: NonNullable<Entered["left"]>, others: readonly EntryHeld[], maybe: boolean): Decided => ({
  skip: "duplicate",
  because: how,
  told: [{ say: "gone", how, putBack: how === "withdrawn" && !others.some((e) => e !== entry && !e.left), maybe }],
});

/** THE LINE IS THIS ENTRY: why it is left out, and what is said of it. `others`: every entry of the name. */
function isHim(line: Line, { entry, by, on }: HeIs<EntryHeld>, others: readonly EntryHeld[]): Decided {
  const forCertain = by === "own" || by === "linked" || by === "email";
  if (entry.left) return hasGone(entry, entry.left, others, !forCertain);
  const { inField, emailBox } = entry;
  const tees = entry.onNoTees ? { onNoTees: true as const } : {};
  const figures = handicapDiffers(line, entry);
  if (by === "email") {
    // One email on two handicap IDs, said only of a line that gives one.
    const ids = [entry.ghin, entry.member?.ghin ?? ""].filter(Boolean);
    if (line.ghin && ids.length > 0 && !ids.includes(line.ghin)) return { skip: "left-out", because: "same-email", told: [{ say: "same-email", as: inField ? "field" : "entry" }] };
    return { ...tees, skip: "duplicate", told: figures };
  }
  if (by === "not Members'" && on !== "email") return { skip: "left-out", because: "not-members", told: [{ say: "not-members", on, inField }, ...figures] };
  const members: Told = { say: "members", on, inField, emailBox };
  const number = entry.member?.memberNumber ?? "";
  // His own ID, and a number or an email that is not his: neither is changed, and she is told.
  const changed: Told[] = [
    ...(by === "own" && line.memberNumber && number && line.memberNumber !== number ? [{ say: "other-number" as const, inField }] : []),
    ...(forCertain && line.email && entry.email ? [{ say: "other-email" as const, inField, emailBox }] : []),
  ];
  if (line.email && !entry.email) {
    if (on === "email") return { ...tees, skip: "email-not-added", told: [members, ...figures] };
    return { ...tees, skip: "email-not-added", agrees: { on, inField, emailBox, ...(forCertain ? {} : { maybe: true as const }) }, told: [...changed, ...figures] };
  }
  if (changed.length > 0) return { ...tees, skip: "duplicate", because: "number-entered", told: [...changed, ...figures] };
  // An email of his own on the line would make him another only of an entry that has one, and never where it is the ID they share.
  if (entry.email && !line.email && (by === "own" || (on === "member number" && by !== "paired"))) return { ...tees, skip: "duplicate", because: "number-entered", provedOn: on, told: figures };
  if (by === "own") return { ...tees, skip: "duplicate", told: figures };
  return { ...tees, skip: "duplicate", because: "members", told: [members, ...figures] };
}

/** An entry this line may be, and why. */
type MayBeHim = { entry: EntryHeld } & Extract<ReturnType<typeof sameOrAnother>, { is: "may be" }>;

/** NOTHING BUT THE NAME, and one of the two gives no more than that: left out. Null where he goes in. */
function onlyTheName(line: Line, mayBe: readonly MayBeHim[], others: readonly EntryHeld[]): Decided | null {
  const named = mayBe.filter((m) => m.why === "name").map((m) => m.entry);
  const withNone = line.email ? [] : named.filter((e) => !e.email);
  const him = withNone[0] ?? (line.onlyAName ? named.find((e) => e.email) : undefined);
  if (!him) return null;
  if (him.left) return hasGone(him, him.left, others, true);
  const figures = handicapDiffers(line, him);
  if (him.email) return { skip: "in-field", told: figures };
  if (!line.ghin && !line.memberNumber) return { ...(withNone.every((e) => e.onNoTees) ? { onNoTees: true as const } : {}), skip: "duplicate", told: figures };
  const bare = !him.ghin && !(him.member?.ghin || him.member?.memberNumber || him.member?.email);
  return { skip: "left-out", because: "nothing-tells", told: [{ say: "nothing-tells", inField: him.inField, bare }, ...figures] };
}

/** He goes in, beside an entry he may be. */
function besideHim(line: Line, { entry, why, on }: MayBeHim, members: OnMembers): SignupRowPlan["besideOne"] {
  const { inField } = entry;
  if (why === "name" && line.email) return { inField };
  const sameNumber = line.memberNumber !== "" && line.memberNumber === entry.member?.memberNumber;
  const held = members.get(line.who)?.numbers.get(line.memberNumber) ?? 0;
  return {
    inField,
    about: {
      why,
      ...(on ? { on } : {}),
      here: lineIndex(line, entry),
      there: entryIndex(entry),
      ...(why === "name" && line.plan.emailDropped ? { emailDropped: true as const } : {}),
      ...(why === "emails" && sameNumber ? { sameNumber } : {}),
      ...(why === "shared" ? { shared: { number: line.plan.memberNumber, held, onHim: sameNumber } } : {}),
    },
  };
}

/**
 * WHAT EACH LINE OF THE FILE DOES. For a line that is a person, in this order (the design of 28 Dec 2026, section 3): its email, on an
 * entry; the entry it is, one still in before one who left; the pairing on a shared member number; nothing but the name; then it goes
 * in, beside anybody it may be. Only a line that would go in is held against the lines let in before it, and last asked for its mobile.
 */
export function planCsvSignups(
  table: CsvTable,
  facts: SignupFacts,
  choices: Record<number, EntryStanding>,
): SignupRowPlan[] {
  const entriesOf = new Map<string, EntryHeld[]>();
  /** The names each email is on, in the field. The same name on one is that player again; another name is another player. */
  const namesOnEmail = new Map<string, string[]>();
  for (const e of facts.existing.map(asKeys)) {
    under(entriesOf, personKey(e.name), e);
    if (e.email) under(namesOnEmail, e.email, personKey(e.name));
  }
  const roster = new Map(facts.rosterNames.map((n) => [personKey(n), n.trim()] as const));
  const held = new Map<string, number>();
  for (const n of facts.rosterNames) held.set(personKey(n), (held.get(personKey(n)) ?? 0) + 1);
  /** The club holds two members of the name: two lines of it with nothing to tell them apart are both let in, unless they are one line written twice. */
  const twoAreHeld = (who: string) => (held.get(who) ?? 0) > 1;

  const writtenBefore = new Set<string>();
  const read = table.rows.map((cols, row): Line => {
    const { is, name } = lineIs(table, cols);
    const [email, handicapId, memberNumber] = [emailCell(table, cols), handicapIdCell(table, cols), memberNumberCell(table, cols)];
    const rosterName = roster.get(personKey(name)) ?? "";
    const chosen = choices[row] ?? null;
    const fallback = defaultStanding({ written: standingCell(table, cols), email, handicapId, rosterMatch: !!rosterName });
    const standing = chosen ?? fallback.standing;
    const check = chosen ? null : (fallback.check ?? null);
    const entryEmail = standing === GUEST ? "" : email;
    const hcp = parseHandicapInput(handicapCell(table, cols));
    const written = lineAsWritten(cols);
    const twiceWritten = writtenBefore.has(written);
    writtenBefore.add(written);
    return {
      is,
      who: personKey(name),
      ghin: idKey(handicapId),
      memberNumber: numberKey(memberNumber),
      email: addressKey(entryEmail),
      handicap: hcp.ok && hcp.source !== "none" ? hcp.value : null,
      handicapType: saidHandicapType(cell(table, cols, "handicapType")),
      written,
      twiceWritten,
      idLost: idLostToComma(table, cols),
      onlyAName: is === "person" && !email && !handicapId && !memberNumber,
      // A mobile is asked of members where the organizer asks for one. Never of a guest (ruled).
      noMobile: standing === MEMBER && facts.needsPhone && !looksLikePhone(saidCell(table, cols, "phone")),
      comma: commaInHandicap(table, cols),
      plan: {
        row,
        line: table.lines[row],
        name,
        email,
        handicapId,
        memberNumber,
        standing,
        check,
        rosterName: check === "roster-name" ? rosterName : "",
        skip: null,
        entryEmail,
        emailDropped: standing === GUEST && !!email,
      },
    };
  });
  /**
   * A MALFORMED address is a refusal for a member — "j.smith@" is somebody's
   * mistake, and importing it makes a sign-in that can never work. A blank
   * one no longer is (Ajay, 2026-11-07: a member may enter without one).
   */
  const broken = (l: Line) => !!l.plan.entryEmail && !EMAIL_RE.test(l.plan.entryEmail);
  const onAnotherName = (l: Line) => !!l.email && namesOnEmail.has(l.email) && !namesOnEmail.get(l.email)?.includes(l.who);
  const people = read.filter((l) => l.is === "person" && !broken(l) && !onAnotherName(l));
  const isIn = new Map(people.map((l) => [l, alreadyIn(l, entriesOf.get(l.who) ?? [], facts.members)] as const));

  // The pairing on a number two of a name share, with the whole file in hand. Not a line whose email is on another name's line above it.
  const firstOn = new Map<string, string>();
  const byName = new Map<string, Line[]>();
  for (const l of people) {
    if (l.email && !isIn.get(l)) {
      if ((firstOn.get(l.email) ?? l.who) !== l.who) continue;
      firstOn.set(l.email, l.who);
    }
    under(byName, l.who, l);
  }
  const filed = new Map([...byName].flatMap(([who, lines]) => [...filedUnderAnother(lines, entriesOf.get(who) ?? [], facts.members)]));
  for (const [l, entry] of filed) isIn.set(l, { entry, by: "not Members'", on: "handicap ID" });
  const onShared = new Map<Line, OnShared<EntryHeld>>();
  for (const [who, lines] of byName) for (const [l, answer] of pairOnSharedNumber(lines, entriesOf.get(who) ?? [], facts.members, filed)) onShared.set(l, answer);

  /**
   * A LINE THAT IS ONLY A NAME IS JUDGED AFTER THE LINES OF THAT NAME WITH AN EMAIL, so a file gives one answer whichever way up it is:
   * the one with the email enters, and the other is left out and named. So is a line with no email whose handicap ID or member number is
   * the other's, and a copy of a line the pairing lets in. Every other line is judged in the file's order.
   */
  const emailed = new Map<string, Line[]>();
  const pairedIn = new Map<string, Line[]>();
  for (const l of read) {
    if (l.is === "person" && l.plan.email) under(emailed, l.who, l);
    if (onShared.get(l)?.is === "goes in") under(pairedIn, l.who, l);
  }
  const isCopy = (a: Line, b: Line) => a.written === b.written || (!!a.ghin && a.ghin === b.ghin) || (!!a.email && a.email === b.email);
  const waits = (l: Line) =>
    l.is === "person" &&
    ((!l.plan.email && (emailed.get(l.who) ?? []).some((o) => l.onlyAName || ![null, "name"].includes(sameLineOfTheList(l, o, facts.members)))) ||
      (!onShared.has(l) && (pairedIn.get(l.who) ?? []).some((o) => isCopy(l, o))));

  /** The lines let in so far, by name and by email. */
  const letIn = new Map<string, Line[]>();
  const letInOn = new Map<string, Line>();
  /** A LINE LET IN BEFORE IT IS THE SAME PERSON, or has his email. Null: nobody on the list is. */
  const again = (l: Line): Decided | null => {
    const sameEmail = l.email ? letInOn.get(l.email) : undefined;
    if (sameEmail && sameEmail.who !== l.who) return { skip: "email-taken" };
    if (sameEmail) return l.ghin && sameEmail.ghin && l.ghin !== sameEmail.ghin ? { skip: "left-out", because: "same-email", told: [{ say: "same-email", as: "line" }] } : { skip: "duplicate", because: "listed-twice" };
    const before = letIn.get(l.who) ?? [];
    for (const on of ["handicap ID", "member number"] as const) {
      const him = before.find((o) => sameLineOfTheList(l, o, facts.members) === on);
      if (him) return l.twiceWritten ? { skip: "duplicate", because: "listed-twice" } : { skip: "duplicate", because: "number-on-list", provedOn: on, noEmail: !him.email };
    }
    const namesakes = before.filter((o) => sameLineOfTheList(l, o, facts.members) === "name");
    // On the name alone, where nothing they gave says they are one: not with two of the name on Members, nor where both lost an ID to a comma.
    const one =
      namesakes.some((o) => !l.email && !o.email && (l.written === o.written || !(twoAreHeld(l.who) || (l.idLost && o.idLost)))) ||
      (l.onlyAName && !twoAreHeld(l.who) && namesakes.some((o) => o.plan.email));
    if (!one) return null;
    // A father and son with nothing to tell them apart is not a row written twice: it is named, with what to do.
    return l.twiceWritten ? { skip: "duplicate", because: "listed-twice" } : { skip: "same-name" };
  };

  const decide = (l: Line): Decided => {
    // Before anything of it is read: its cells are not under their own headings, and it takes no place among the lines of its name.
    if (l.is === "too-many-values" || l.is === "total") return { skip: l.is };
    if (l.is === "no-name" || broken(l)) return { skip: "invalid" };
    if (onAnotherName(l)) return { skip: "email-taken" };
    const entries = entriesOf.get(l.who) ?? [];
    const shared = onShared.get(l);
    const him = isIn.get(l) ?? (shared?.is === "him" ? { entry: shared.entry, by: "paired" as const, on: "member number" as const } : null);
    if (him) return isHim(l, him, entries);
    if (shared?.is === "past") return { skip: "left-out", because: "past", told: [{ say: "past", held: shared.held }] };
    const mayBe = (gone: boolean) =>
      nearestFirst(l, entries.filter((e) => !!e.left === gone)).flatMap((entry): MayBeHim[] => {
        const answer = sameOrAnother(l, entry, facts.members);
        return answer.is === "may be" ? [{ entry, ...answer }] : [];
      });
    // Who left is asked only where nobody still in may be he.
    const inIt = mayBe(false);
    const beside = inIt.length > 0 ? inIt : mayBe(true);
    const out = (shared ? null : onlyTheName(l, beside, entries)) ?? again(l);
    if (out) return out;
    // Asked last: a man already in is never told to add his mobile.
    if (l.noMobile) return { skip: "invalid", because: "no-mobile", ...(l.comma ? { comma: l.comma } : {}) };
    if (l.email) letInOn.set(l.email, l);
    // One past the limit is enough to know it is past: the file is refused then (`tooManyOfOneName`).
    if (l.email || (letIn.get(l.who) ?? []).length <= ROWS_OF_ONE_NAME_MAX) under(letIn, l.who, l);
    return beside.length > 0 ? { besideOne: besideHim(l, beside[0], facts.members) } : {};
  };
  const judged = [...read.filter((l) => !waits(l)), ...read.filter(waits)].map((l): SignupRowPlan => ({ ...l.plan, ...decide(l) }));
  return onOneNumber(judged.sort((a, b) => a.row - b.row), facts.members);
}

/** A name on a member number, as one key. */
const nameOnNumber = (p: Pick<SignupRowPlan, "name" | "memberNumber">): string => `${numberKey(p.memberNumber)} ${personKey(p.name)}`;
/** A father and a son on one member number: each line of them that goes in is marked, where there are two. */
function onOneNumber(plan: readonly SignupRowPlan[], members: OnMembers): SignupRowPlan[] {
  const goingOn = new Map<string, number>();
  for (const p of plan) if (!p.skip) goingOn.set(nameOnNumber(p), (goingOn.get(nameOnNumber(p)) ?? 0) + 1);
  return plan.map((p) => {
    const { onOneNumber: _before, ...rest } = p;
    const lines = goingOn.get(nameOnNumber(p)) ?? 0;
    const held = members.get(personKey(p.name))?.numbers.get(numberKey(p.memberNumber)) ?? 0;
    return !p.skip && lines > 1 && held > 1 ? { ...rest, onOneNumber: { lines, held } } : rest;
  });
}

/**
 * WHAT THE IMPORT DID, from the plan it began with and the one made under the entry lock, on the field as it was then. The lock's answer
 * is the one said. But a line left out at the start stays out, though it might go in now: its member was never settled.
 */
export function settledPlan(before: readonly SignupRowPlan[], underLock: readonly SignupRowPlan[], members: OnMembers): SignupRowPlan[] {
  return onOneNumber(underLock.map((p, i) => (!p.skip && before[i].skip ? before[i] : p)), members);
}

/** A line that goes in beside somebody he may be, to name; `allHaveAPlace`: everybody the list enters gets one. */
export const besideOnPlan = (p: SignupRowPlan, allHaveAPlace: boolean): BesideOne | null =>
  p.besideOne ? { ...lineSaid(p.line, p.name), ...p.besideOne, inField: p.besideOne.inField && allHaveAPlace } : null;

/** What Check the list and the import's answer say by name of a plan's lines. Each is absent where there is none. */
export interface NamedLines {
  /** Lines left out because somebody of that name has an entry with an email, and the line gives only a name. */
  inField?: LinesSaid;
  /** Lines that are somebody entered with no email, by handicap ID or member number: left out, and the email not added. */
  emailNotAdded?: EmailsNotAdded;
  /** Lines left out for a handicap ID or member number that another line or an entry of their name has. */
  sameNumber?: SameNumberLines;
  /** Members' lines left out because the club asks for a mobile and they give none. */
  noMobile?: NoMobileLines;
  /** Everything else said of a line left out (`leftOutSay`), in sentences. */
  leftOutSaid?: string[];
  /** Two lines of one name on one member number, both in (`oneNumberSay`), in sentences. */
  oneNumber?: string[];
}
/** THE ONE PLACE A PLAN BECOMES THE NAMES SAID OF IT, for Check the list ("check") and for the import's answer. In the file's order. */
export function namedLines(plan: readonly SignupRowPlan[], at: "check" | "import", allHaveAPlace: boolean, published: boolean): NamedLines {
  const named = plan.map((p) => ({ p, line: lineSaid(p.line, p.name) }));
  const leftOutSaid = leftOutSay(named.flatMap(({ p, line }) => (p.told ?? []).map((told) => ({ line, told }))), at);
  // Each name on such a number once, by its first line.
  const firstOf = new Map(plan.filter((p) => p.onOneNumber).map((p) => [nameOnNumber(p), p] as const).reverse());
  const oneNumber = plan.flatMap((p) => (p.onOneNumber && firstOf.get(nameOnNumber(p)) === p ? [oneNumberSay({ name: p.name, memberNumber: p.memberNumber, ...p.onOneNumber }, allHaveAPlace, at, published)] : []));
  return {
    inField: linesSaid(named.filter(({ p }) => p.skip === "in-field").map(({ line }) => line)),
    emailNotAdded: emailsNotAdded(named.flatMap(({ p, line }) => (p.agrees ? [{ line, ...p.agrees }] : []))),
    sameNumber: sameNumberLines(named.flatMap(({ p, line }) => (p.provedOn ? [{ line, on: p.provedOn, noEmail: p.noEmail }] : []))),
    noMobile: noMobileLines(named.flatMap(({ p, line }) => (p.because === "no-mobile" ? [{ line, comma: p.comma ? commaLine(p.line, p.name, p.comma) : null }] : []))),
    ...(leftOutSaid.length ? { leftOutSaid } : {}),
    ...(oneNumber.length ? { oneNumber } : {}),
  };
}

/** Adds to a list kept by name. */
function under<T>(lists: Map<string, T[]>, key: string, value: T): void {
  const list = lists.get(key);
  if (list) list.push(value);
  else lists.set(key, [value]);
}

/**
 * Why this list is not imported: more than twenty rows of one name would go in with no email to know them by. Only those are counted,
 * never a row that is left out or already in the field, so a placeholder typed thirty times is what it always was. Null to go on.
 */
export function tooManyOfOneName(plan: readonly SignupRowPlan[]): string | null {
  const rows = new Map<string, number>();
  for (const p of plan) {
    if (p.skip || p.entryEmail) continue;
    const n = (rows.get(personKey(p.name)) ?? 0) + 1;
    rows.set(personKey(p.name), n);
    if (n > ROWS_OF_ONE_NAME_MAX) {
      return `The file has more than ${ROWS_OF_ONE_NAME_MAX} rows named ${p.name} with no email, so nothing was imported. Check that the name column holds the players' names. If they are different people, put an email on each of them, or add them by hand.`;
    }
  }
  return null;
}

/** "d…@example.invalid": enough to recognise, not enough to copy. */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at < 1) return email ? "…" : "";
  return `${email[0]}…${email.slice(at)}`;
}

/** "•••4567": the last four of a handicap ID. */
export function maskHandicapId(id: string): string {
  const key = handicapIdKey(id);
  if (!key) return "";
  return key.length <= 4 ? key : `•••${key.slice(-4)}`;
}
