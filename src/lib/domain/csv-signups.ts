import { emailCell, handicapIdCell, lineAsWritten, lineIs, memberNumberCell, saidCell, standingCell, type CsvTable, type LineNo } from "../csv";
import { EMAIL_RE } from "./typed-limits";
import { looksLikePhone } from "./registration-intake";
import { addressKey, personKey, ROWS_OF_ONE_NAME_MAX, provedBy, sameEntrant, type EntrantKeys, type Proof } from "./entry-member";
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
   */
  skip: "invalid" | "duplicate" | "same-name" | "email-taken" | "in-field" | "email-not-added" | "too-many-values" | "total" | null;
  /** What an "email-not-added" line and the entry agree on, and what may be said of the entry. */
  agrees?: { on: Proof; inField: boolean; emailBox: boolean };
  /**
   * Entered, with an email, beside somebody of that name entered with none: nothing says they are one person or two, so both stand, and
   * she is told before she saves (Golf, 28 Dec 2026). Absent where a handicap ID or a member number differs: they are two.
   * `inField`: the one already entered has a place.
   */
  besideOne?: { inField: boolean };
  /** What goes on the entry: "" for a guest, whose email is never put where a sign-in reads it. */
  entryEmail: string;
  /** A guest row that carried an email: imported without it. */
  emailDropped: boolean;
  /** A "duplicate" that is somebody in the field whose entry is on no tees of its own. Absent for every other row. */
  onNoTees?: true;
}

interface EntryHeld {
  email: string;
  name: string;
  ghin?: string;
  memberNumber?: string;
  onNoTees?: boolean;
  /** Withdrawn or disqualified: his name is taken, and he is not playing. */
  left?: boolean;
  /** He has a place: not waiting for one, nor for an approval, and not `left`. */
  inField?: boolean;
  /** Its row on Entries has an Email box: a member's, confirmed or on the waiting list (`RegistrationClient`). */
  emailBox?: boolean;
}

export interface SignupFacts {
  /**
   * Every entry already in this tournament, with what tells it apart from a namesake: its handicap ID and member number. And, for
   * Check the list, whether the organizer has put it on no tees of its own.
   */
  existing: EntryHeld[];
  /** The names on the club's roster, for the "same name as a member" check. */
  rosterNames: string[];
  /** Whether this tournament collects a mobile from every member (`phoneRequiredFor`). Never a guest. */
  needsPhone: boolean;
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

export function planCsvSignups(
  table: CsvTable,
  facts: SignupFacts,
  choices: Record<number, EntryStanding>,
): SignupRowPlan[] {
  const seenEmails = new Set(facts.existing.map((p) => p.email.trim().toLowerCase()).filter(Boolean));
  const seenNames = new Set(
    facts.existing.filter((p) => !p.email.trim()).map((p) => personKey(p.name)).filter(Boolean),
  );
  /** The names each of those emails is on. The same name on one is that player again; another name is another player. */
  const namesOnEmail = new Map<string, string[]>();
  for (const p of facts.existing) if (addressKey(p.email)) under(namesOnEmail, addressKey(p.email), personKey(p.name));
  /** The names in the field with an email: a line that is only a name (`onlyAName`) is not somebody else of one of them. */
  const withAnEmail = new Map<string, Array<EntrantKeys & { onNoTees: boolean }>>();
  for (const p of facts.existing) {
    if (addressKey(p.email)) under(withAnEmail, personKey(p.name), { name: p.name, ghin: p.ghin ?? "", memberNumber: p.memberNumber ?? "", onNoTees: p.onNoTees === true });
  }
  const roster = new Map(facts.rosterNames.map((n) => [personKey(n), n.trim()] as const));
  /**
   * TWO PEOPLE OF ONE NAME (Golf, 22 Dec 2026, Q3 and Q4). The name key above finds who MIGHT be the same person; it is
   * the same person only when nothing tells the two apart (`sameEntrant`): a handicap ID or member number that differs is
   * another person, who enters. And where the club holds two members of the name, two lines of it with nothing to tell
   * them apart are both let in (no member is written for either: `whoIsEntering`), unless they are one line written twice.
   */
  const enteredByName = new Map<string, Array<EntrantKeys & { onNoTees: boolean; left: boolean; inField: boolean; emailBox: boolean }>>();
  /** The entries with an address that are on no tees, by the address and the name. */
  const onNoTeesAt = new Set<string>();
  for (const p of facts.existing) {
    if (!p.email.trim()) {
      under(enteredByName, personKey(p.name), { name: p.name, ghin: p.ghin ?? "", memberNumber: p.memberNumber ?? "", onNoTees: p.onNoTees === true, left: p.left === true, inField: p.inField === true, emailBox: p.emailBox === true });
    } else if (p.onNoTees) onNoTeesAt.add(`${addressKey(p.email)} ${personKey(p.name)}`);
  }
  const held = new Map<string, number>();
  for (const n of facts.rosterNames) held.set(personKey(n), (held.get(personKey(n)) ?? 0) + 1);
  /** The lines let in so far, by name: a line is compared with those of its own name and no other. */
  const earlierLines = new Map<string, Array<{ keys: EntrantKeys; written: string }>>();
  const writtenBefore = new Set<string>();

  const read = table.rows.map((cols, row) => {
    const { is, name } = lineIs(table, cols);
    const line = { cols, row, is, name, who: personKey(name), email: emailCell(table, cols), handicapId: handicapIdCell(table, cols), memberNumber: memberNumberCell(table, cols) };
    const written = lineAsWritten(cols);
    const twiceWritten = writtenBefore.has(written);
    writtenBefore.add(written);
    const keys: EntrantKeys = { name, ghin: line.handicapId, memberNumber: line.memberNumber };
    return { ...line, keys, written, twiceWritten, onlyAName: is === "person" && !line.email && !line.handicapId && !line.memberNumber };
  });
  /**
   * A LINE THAT IS ONLY A NAME IS JUDGED AFTER THE LINES OF THAT NAME WITH AN EMAIL, so a file gives one answer whichever way up it is:
   * the one with the email enters, and the other is left out and named. Every other line is judged in the file's order.
   *
   * AND SO IS A LINE WITH NO EMAIL WHOSE HANDICAP ID OR MEMBER NUMBER IS THE OTHER'S (`provedBy`): the same name and the same number are
   * the same player, in the field or on another line, and he was entered a second time. It is a "duplicate", also where the club holds
   * two members of the name: the number is what tells those two apart.
   */
  const emailInFile = new Map<string, EntrantKeys[]>();
  for (const l of read) if (l.is === "person" && l.email) under(emailInFile, l.who, l.keys);
  const twoAreHeld = (who: string) => (held.get(who) ?? 0) > 1;
  const provedAmong = <T extends EntrantKeys>(l: (typeof read)[number], others: Map<string, T[]>): T[] =>
    l.email ? [] : (others.get(l.who) ?? []).filter((o) => provedBy(l.keys, o));
  const waits = (l: (typeof read)[number]) => l.is === "person" && ((l.onlyAName && emailInFile.has(l.who)) || provedAmong(l, emailInFile).length > 0);
  /** What the earlier lines with an email went in under, by name. */
  const wentInWithEmail = new Map<string, EntrantKeys[]>();

  const judged = [...read.filter((l) => !waits(l)), ...read.filter(waits)].map((line): SignupRowPlan => {
    const { cols, row, is, name, who, email, handicapId, memberNumber, keys, written, twiceWritten, onlyAName } = line;
    const rosterName = roster.get(who) ?? "";
    const chosen = choices[row] ?? null;
    const fallback = defaultStanding({
      written: standingCell(table, cols),
      email,
      handicapId,
      rosterMatch: !!rosterName,
    });
    const standing = chosen ?? fallback.standing;
    const check = chosen ? null : (fallback.check ?? null);
    const entryEmail = standing === GUEST ? "" : email;
    const plan: SignupRowPlan = {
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
    };
    // Before anything of it is read: its cells are not under their own headings, and it takes no place among the lines of its name.
    if (is === "too-many-values" || is === "total") return { ...plan, skip: is };
    if (is === "no-name") return { ...plan, skip: "invalid" };
    /**
     * A MALFORMED address is a refusal for a member — "j.smith@" is somebody's
     * mistake, and importing it makes a sign-in that can never work. A blank
     * one no longer is (Ajay, 2026-11-07: a member may enter without one).
     */
    if (entryEmail && !EMAIL_RE.test(entryEmail)) return { ...plan, skip: "invalid" };
    // De-duplicated on email where the entry has one and on name where it has not.
    const keyHit = entryEmail ? seenEmails.has(entryEmail) : seenNames.has(who);
    const ofTheName = earlierLines.get(who) ?? [];
    if (keyHit && entryEmail && !namesOnEmail.get(entryEmail)?.includes(who)) return { ...plan, skip: "email-taken" };
    if (keyHit) {
      // On the name, only somebody nothing tells apart: in the field, or an earlier line (two of the name held: word for word).
      const twoHeld = twoAreHeld(who);
      const themselves = entryEmail ? [] : (enteredByName.get(who) ?? []).filter((e) => sameEntrant(keys, e));
      const inField = !!entryEmail || themselves.length > 0;
      const onNoTees = entryEmail ? onNoTeesAt.has(`${entryEmail} ${who}`) : themselves.length > 0 && themselves.every((e) => e.onNoTees);
      const sameAsOne =
        inField ||
        ofTheName.some((l) => sameEntrant(keys, l.keys) && (!twoHeld || l.written === written));
      // A father and son with nothing to tell them apart is not a row written twice: it is named, with what to do.
      if (sameAsOne) return { ...plan, ...(onNoTees ? { onNoTees: true as const } : {}), skip: inField || twiceWritten ? "duplicate" : "same-name" };
    }
    if (onlyAName && withAnEmail.has(who)) return { ...plan, skip: "in-field" };
    // Two members of the name held: two lines of it are both let in, as above.
    if (onlyAName && wentInWithEmail.has(who) && !twoAreHeld(who)) return { ...plan, skip: "same-name" };
    // The same handicap ID or member number as somebody of that name with an email, entered or on another line: that player again.
    const entered = provedAmong(line, withAnEmail);
    if (entered.length > 0) return { ...plan, ...(entered.every((e) => e.onNoTees) ? { onNoTees: true as const } : {}), skip: "duplicate" };
    if (provedAmong(line, wentInWithEmail).length > 0) return { ...plan, skip: "duplicate" };
    // The other way round: the line has the email, and the entry of that name has none. Agreed on a number, one person; on the name
    // alone, nobody can say, so both stand.
    const withNone = entryEmail ? (enteredByName.get(who) ?? []) : [];
    const proved = withNone.filter((e) => provedBy(keys, e));
    const him = proved.find((e) => e.inField) ?? proved.find((e) => !e.left) ?? proved[0];
    if (him) {
      return { ...plan, ...(him.onNoTees ? { onNoTees: true as const } : {}), skip: "email-not-added", agrees: { on: provedBy(keys, him) as Proof, inField: him.inField, emailBox: him.emailBox } };
    }
    const beside = withNone.filter((e) => !e.left && sameEntrant(keys, e));
    // A mobile is asked of members where the organizer asks for one. Never of a guest (ruled).
    if (standing === MEMBER && facts.needsPhone && !looksLikePhone(saidCell(table, cols, "phone"))) {
      return { ...plan, skip: "invalid" };
    }
    if (email) under(wentInWithEmail, who, keys);
    // Both keys updated as we go, or a file that repeats a row imports it twice.
    if (entryEmail) {
      seenEmails.add(entryEmail);
      under(namesOnEmail, entryEmail, who);
    } else seenNames.add(who);
    // One past the limit is enough to know it is past: the file is refused then (`tooManyOfOneName`).
    if (!entryEmail && ofTheName.length <= ROWS_OF_ONE_NAME_MAX) under(earlierLines, who, { keys, written });
    return beside.length > 0 ? { ...plan, besideOne: { inField: beside.every((e) => e.inField) } } : plan;
  });
  return judged.sort((a, b) => a.row - b.row);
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
