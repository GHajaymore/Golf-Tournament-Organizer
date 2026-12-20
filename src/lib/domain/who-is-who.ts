import { firstName } from "@/lib/format";
import { norm } from "./name-norm";

/**
 * WHO IS WHO, FOR A LIST OF PEOPLE FROM OUTSIDE (QA's ruling, 20 Dec 2026).
 *
 * A father and son of one name were one member: a line with no email was matched by its name alone, so the second line's
 * handicap replaced the first, and the answer was "1 updated". This is the ONE place that says, for every line of a file,
 * who it is. It is pure, is told everything it uses, and stores nothing; the import only carries out its answer. It is
 * written for the other doors a name comes through too (`upsertMember`, the entry list), which still match their own way.
 *
 * THE RULE, in the order it is applied. Names are compared as Find a player compares them (no capitals, accents or extra
 * spaces), with a curly apostrophe as a straight one and "Doyle, Ann" as "Ann Doyle".
 *   1. A line repeated word for word is one line.
 *   2. The same name and the same email twice is one person, and the later line is kept. A line with no number beside two
 *      different numbers could be either, so it is neither's.
 *   3. The email of a member of that name is that member. One email and one first name with a new surname is that member
 *      renamed, unless the name the club holds is in the file too.
 *   4. The member number or handicap ID of a member of that name is that member, where only one of them has it.
 *   5. One name and one email with another number, OR another ID, is that member renumbered, and the import names them.
 *      With both changed, with two such lines, or where the line could be somebody else of the name, nobody can tell.
 *   6. What is left is matched by name, and only where one line and one ACTIVE member of the name are left.
 *      Otherwise nothing is guessed: the line is a new person where the others are accounted for, or it is nobody we can tell.
 * Without the email, two different numbers or two different IDs are two people. Leading zeros are not a difference: a
 * spreadsheet drops them. An email, a number or an ID never overrules a different first name: families share all three.
 * A name alone never replaces an email. A guest's record is not a member.
 */

/** More than this, known by name alone, is named to the secretary: a father may have left and his son joined. In strokes. */
export const LARGE_MOVE = 5.0;

/** Compared in tenths, as an index is written: 17.1 less 12.1 is 5.000000000000002 to the machine. */
export function movedFar(from: number, to: number): boolean {
  return Math.abs(Math.round(from * 10) - Math.round(to * 10)) > Math.round(LARGE_MOVE * 10);
}

/** Somebody the club holds. */
export interface HeldPerson {
  id: string;
  name: string;
  email: string;
  memberNumber: string;
  /** Their handicap ID, whoever issued it. */
  ghin: string;
  active: boolean;
  /** On the books only as a guest: every entry they have is a guest's. */
  guestOnly: boolean;
}

/** One line of the file. */
export interface FileLine {
  name: string;
  email: string;
  memberNumber: string;
  ghin: string;
  /** The whole line as it was written, to know a line repeated word for word. */
  asWritten: string;
  /** It will not be stored, whatever is decided, because its email cannot be read. It still counts as one of the name. */
  refused: boolean;
}

export type Who =
  | {
      is: "new";
      /** Somebody else has this name, and nothing in the file says which is which. `null`: nothing to look at. */
      beside: "guest" | "somebody" | null;
      /** Who has the email on this line, so it is not stored here. `null`: it is theirs. */
      emailHeldBy: string | null;
      /** Members of this name whom no line was found for, told apart from this one only by a number or an ID. */
      otherNumber: string[];
    }
  | { is: "member"; id: string; by: "email" | "number" | "name"; renamed: boolean; emailHeldBy: string | null }
  /**
   * `inactive`: the only member of the name is inactive, and a name alone never changes them.
   * `number-and-id`: the email is a member's of that name, and both the number and the ID are others.
   */
  | { is: "cannot-tell"; why: "not-told-apart" | "inactive" | "number-and-id" }
  /** The same person as the earlier line `line`, or that very line again. */
  | { is: "again"; line: number; wordForWord: boolean };

const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/;

/** A name as it is compared. */
function nameKey(name: string): string {
  const folded = norm(name.replace(/[\u2018\u2019\u02BC\u0060\u00B4]/g, "'"));
  const parts = folded.split(",").map((p) => p.trim());
  return parts.length === 2 && parts[0] && parts[1] && !SUFFIX.test(parts[1]) ? `${parts[1]} ${parts[0]}` : folded;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const differ = (a: string, b: string) => a.trim() !== "" && b.trim() !== "" && !same(a, b);

/** A member number or a handicap ID as it is compared. All digits: without the zeros in front, which a spreadsheet drops. */
export function numberKey(value: string): string {
  const key = value.trim().toLowerCase();
  return /^\d+$/.test(key) ? key.replace(/^0+(?=\d)/, "") : key;
}

/** What is stored of a number or an ID when a file says `said`: the one held, unless the file's is another or is longer. */
export function numberToKeep(held: string, said: string): string {
  return numberKey(held) === numberKey(said) && said.length <= held.length ? held : said;
}

const otherThan = (a: string, b: string) => a.trim() !== "" && b.trim() !== "" && numberKey(a) !== numberKey(b);
const sharedNumber = (a: string, b: string) => a.trim() !== "" && numberKey(a) === numberKey(b);

type Told = { email: string; memberNumber: string; ghin: string };
/** A different number or a different ID: two people, unless one name and one email say otherwise (step 5). */
const twoPeople = (a: Told, b: Told) => otherThan(a.memberNumber, b.memberNumber) || otherThan(a.ghin, b.ghin);
/** Both are different, so even one email does not say who it is. */
const bothChanged = (a: Told, b: Told) => otherThan(a.memberNumber, b.memberNumber) && otherThan(a.ghin, b.ghin);
/** One of the two is the same. */
const oneShared = (a: Told, b: Told) => sharedNumber(a.memberNumber, b.memberNumber) || sharedNumber(a.ghin, b.ghin);

/**
 * Who every line is, in the file's order.
 *
 * `asHeld(line, id)` answers whether the line says only what the club already holds of that member, name and email aside:
 * it is how a file sent twice is known for the same file.
 */
export function whoIsWho(lines: readonly FileLine[], held: readonly HeldPerson[], asHeld: (line: number, id: string) => boolean): Who[] {
  const who: (Who | undefined)[] = lines.map(() => undefined);
  const key = lines.map((l) => nameKey(l.name));
  /** A refused line's email cannot be read, so it says nothing. */
  const email = lines.map((l) => (l.refused ? "" : l.email.trim().toLowerCase()));
  const line = lines.map((l, i) => ({ email: email[i], memberNumber: l.memberNumber, ghin: l.ghin }));
  const heldKey = new Map(held.map((h) => [h.id, nameKey(h.name)]));
  const ofName = groupBy(held, (h) => heldKey.get(h.id)!);
  const holder = new Map(held.filter((h) => h.email.trim()).map((h) => [h.email.trim().toLowerCase(), h]));

  // 1. The same line again.
  const written = new Map<string, number>();
  lines.forEach((l, i) => {
    const first = written.get(l.asWritten);
    if (first === undefined) written.set(l.asWritten, i);
    else who[i] = { is: "again", line: first, wordForWord: true };
  });

  // 2. One name on one email is one person, unless the club holds two it could be: then which of them it is comes first.
  const oneEmail = groupBy(
    lines.map((_, i) => i).filter((i) => {
      if (who[i] || !email[i]) return false;
      return (ofName.get(key[i]) ?? []).filter((h) => !h.guestOnly && !twoPeople(line[i], h) && !differ(email[i], h.email)).length <= 1;
    }),
    (i) => `${key[i]}\n${email[i]}`,
  );
  for (const on of oneEmail.values()) {
    // Lines are one person where each could be every line the others could be, whatever order they come in.
    const couldBe = groupBy(on, (i) => on.filter((j) => !twoPeople(line[i], line[j])).join());
    for (const [first, ...later] of couldBe.values()) {
      for (const j of later) {
        who[j] = { is: "again", line: first, wordForWord: false };
        line[first] = { ...line[first], memberNumber: line[first].memberNumber || line[j].memberNumber, ghin: line[first].ghin || line[j].ghin };
      }
    }
  }

  const claimed = new Set<string>();
  const open = (i: number) => who[i] === undefined;
  const claim = (i: number, h: HeldPerson, by: "email" | "number" | "name", renamed = false) => {
    who[i] = { is: "member", id: h.id, by, renamed, emailHeldBy: null };
    claimed.add(h.id);
  };

  /** Others of the line's name whose number or ID it has, where it has none of `h`'s. */
  const numberOfAnother = (i: number, h: HeldPerson) =>
    oneShared(line[i], h) ? [] : (ofName.get(key[i]) ?? []).filter((o) => o.id !== h.id && oneShared(line[i], o) && !twoPeople(line[i], o));

  // 3. The email of a member of that name. Every full name goes before any new surname.
  const onEmail = groupBy(
    lines.map((_, i) => i).filter((i) => open(i) && email[i] && holder.has(email[i])),
    (i) => email[i],
  );
  for (const [address, on] of onEmail) {
    const h = holder.get(address)!;
    const theirs = on.filter((i) => key[i] === heldKey.get(h.id) && numberOfAnother(i, h).length === 0);
    const known = theirs.filter((i) => oneShared(line[i], h));
    if (known.length === 1) claim(known[0], h, "email");
    else if (theirs.length === 1 && !twoPeople(line[theirs[0]], h)) claim(theirs[0], h, "email");
  }
  const inTheFile = new Set(key);
  for (const [address, on] of onEmail) {
    const h = holder.get(address)!;
    const theirKey = heldKey.get(h.id)!;
    if (claimed.has(h.id) || h.guestOnly || inTheFile.has(theirKey)) continue;
    const newSurname = on.filter(
      (i) => open(i) && firstName(key[i]) === firstName(theirKey) && !twoPeople(line[i], h) && !(ofName.get(key[i]) ?? []).some((o) => !o.guestOnly),
    );
    if (newSurname.length === 1) claim(newSurname[0], h, "email", true);
  }

  // 4. The number or the ID of a member of that name, where it is one line's and one member's.
  /** The line has the email of another of the name who is not found yet: the email says one and the number the other. */
  const emailSaysAnother = (i: number, h: HeldPerson) => {
    const other = holder.get(email[i]);
    if (!other || other.id === h.id || claimed.has(other.id) || heldKey.get(other.id) !== key[i]) return false;
    return h.email.trim() !== "" || !twoPeople(line[i], other);
  };
  const byNumber = (i: number) =>
    (ofName.get(key[i]) ?? []).filter((h) => !claimed.has(h.id) && !twoPeople(line[i], h) && oneShared(line[i], h) && !emailSaysAnother(i, h));
  // Again after each one found, because the email's own member may be found by a line further down.
  for (let before = -1; before !== claimed.size; ) {
    before = claimed.size;
    const numbered = lines.map((_, i) => (open(i) ? byNumber(i) : []));
    const askedFor = new Map<string, number>();
    for (const on of numbered) for (const h of on) askedFor.set(h.id, (askedFor.get(h.id) ?? 0) + 1);
    numbered.forEach((on, i) => {
      if (on.length === 1 && askedFor.get(on[0].id) === 1) claim(i, on[0], "number");
    });
  }

  // 5. One name and one email, and a number or an ID that is not the one held: renumbered, or nobody we can tell.
  const inDoubt = new Set<string>();
  const found = new Set(claimed);
  for (const [address, on] of onEmail) {
    const h = holder.get(address)!;
    const theirs = on.filter((i) => open(i) && key[i] === heldKey.get(h.id));
    if (found.has(h.id) || theirs.length === 0) continue;
    const [i] = theirs;
    const saysAnother = theirs.some((j) => numberOfAnother(j, h).some((o) => !found.has(o.id)));
    // Two lines, and nothing against either: the name's own step below, as for two lines with no email.
    if (theirs.length > 1 && !saysAnother && !theirs.some((j) => twoPeople(line[j], h))) continue;
    const ofTheName = (o: HeldPerson) => o.id !== h.id && !o.guestOnly && !found.has(o.id) && (o.active || !h.active);
    const couldBeAnother =
      twoPeople(line[i], h) &&
      ((ofName.get(key[i]) ?? []).some((o) => ofTheName(o) && !o.email.trim()) ||
        lines.some((_, j) => open(j) && key[j] === key[i] && !email[j] && !twoPeople(line[j], h)));
    if (theirs.length === 1 && !saysAnother && !couldBeAnother && !bothChanged(line[i], h)) {
      claim(i, h, "email");
      continue;
    }
    inDoubt.add(h.id);
    const why = theirs.length === 1 && !saysAnother && bothChanged(line[i], h) ? "number-and-id" : "not-told-apart";
    for (const j of theirs) who[j] = { is: "cannot-tell", why };
  }

  // 6. The name.
  const anew = (i: number) => {
    who[i] = { is: "new", beside: null, emailHeldBy: null, otherNumber: [] };
  };
  for (const [name, all] of groupBy(lines.map((_, i) => i).filter(open), (i) => key[i])) {
    const left = (ofName.get(name) ?? []).filter((h) => !h.guestOnly && !claimed.has(h.id));
    const could = (i: number) => left.filter((h) => !twoPeople(line[i], h));
    const asked = all.filter((i) => could(i).length > 0);
    for (const i of all) if (!asked.includes(i)) anew(i);
    if (asked.length === 0) continue;

    // One of them could be a member step 5 could not place, so none of them is placed by the name alone.
    if (asked.some((i) => could(i).some((h) => inDoubt.has(h.id)))) {
      for (const i of asked) who[i] = { is: "cannot-tell", why: "not-told-apart" };
      continue;
    }

    if (asked.length === 1) {
      const [i] = asked;
      const active = could(i).filter((h) => h.active);
      if (active.length > 1) who[i] = { is: "cannot-tell", why: "not-told-apart" };
      else if (active.length === 1) {
        if (differ(email[i], active[0].email)) anew(i);
        else claim(i, active[0], "name");
      } else if (could(i).some((h) => !differ(email[i], h.email))) who[i] = { is: "cannot-tell", why: "inactive" };
      else anew(i);
      continue;
    }

    // Two or more lines, so an inactive member counts as one of the name, and only the very same line is a match.
    if (asked.every((i) => could(i).every((h) => differ(email[i], h.email)))) {
      asked.forEach(anew);
      continue;
    }
    const pair = new Map<number, HeldPerson>();
    const paired = new Set<string>();
    for (const i of asked) {
      const h = could(i).find((o) => !paired.has(o.id) && emailAsHeld(email[i], o, holder) && asHeld(i, o.id));
      if (!h) continue;
      pair.set(i, h);
      paired.add(h.id);
    }
    const everyLine = asked.every((i) => pair.has(i));
    const everyMember = left.every((h) => paired.has(h.id) || asked.every((i) => twoPeople(line[i], h)));
    for (const i of asked) {
      const h = pair.get(i);
      if (!everyLine && !everyMember) who[i] = { is: "cannot-tell", why: "not-told-apart" };
      else if (h) claim(i, h, "name");
      else anew(i);
    }
  }

  // Whom a new person stands beside: another line of the name, or a member no line was found for.
  const linesOfName = groupBy(
    lines.map((_, i) => i).filter((i) => who[i]!.is !== "again"),
    (i) => key[i],
  );
  lines.forEach((_, i) => {
    const w = who[i]!;
    if (w.is !== "new") return;
    const others = linesOfName.get(key[i])!.filter((j) => j !== i);
    const notFound = (ofName.get(key[i]) ?? []).filter((h) => !claimed.has(h.id));
    const unfound = notFound.filter((h) => !twoPeople(line[i], h));
    w.otherNumber = notFound.filter((h) => !h.guestOnly && twoPeople(line[i], h)).map((h) => h.id);
    const toldApart = others.every((j) => twoPeople(line[i], line[j]) || differ(email[i], email[j]));
    if (!toldApart || unfound.some((h) => !h.guestOnly)) w.beside = "somebody";
    else if (unfound.length) w.beside = "guest";
  });

  // The email: one person in a club has it. Whoever holds it keeps it, then the first line of the file that asks.
  const has = new Map<string, { person: string; name: string }>();
  for (const h of held) if (h.email.trim()) has.set(h.email.trim().toLowerCase(), { person: h.id, name: h.name });
  lines.forEach((l, i) => {
    const w = who[i]!;
    if (l.refused || !email[i] || (w.is !== "new" && w.is !== "member")) return;
    const person = w.is === "member" ? w.id : `line ${i}`;
    const other = has.get(email[i]);
    if (other && other.person !== person) w.emailHeldBy = other.name;
    else has.set(email[i], { person, name: l.name });
  });
  return who as Who[];
}

/** The line's email adds nothing to this member: blank, theirs already, or one they cannot have because somebody has it. */
function emailAsHeld(email: string, h: HeldPerson, holder: ReadonlyMap<string, HeldPerson>): boolean {
  return !email || same(email, h.email) || (!h.email.trim() && holder.has(email));
}

function groupBy<T>(all: readonly T[], of: (one: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const one of all) {
    const list = out.get(of(one));
    if (list) list.push(one);
    else out.set(of(one), [one]);
  }
  return out;
}
