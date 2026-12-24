import { addressKey, idKey, movesTooFar, numberKey, personKey, ROWS_OF_ONE_NAME_MAX, signsBetween, whoIsEntering, type MemberHeld } from "./entry-member";
import { tallyNames, type NameLines } from "./left-out-words";
import { samePhone } from "./sms";
import { eighteenHoleFigure, type IndexKind } from "./stored-index";

/**
 * WHO EACH LINE OF A CLUB'S FILE IS, BEFORE ANYTHING IS WRITTEN (Golf Product Lead, 24 Dec 2026, section 4a).
 *
 * The import matched a line by its email alone, or by its name alone with the last line winning. So a father was given his son's
 * handicap, and somebody typed on a family's address renamed the member who held it. For the first clubs it guesses nothing and asks
 * nothing: a line it is not sure of is LEFT OUT, and named, and nothing is changed for that name.
 *
 * Who a line is, is `whoIsEntering`'s answer (`entry-member.ts`), the one the Entries doors ask. An import leaves out more than a door
 * does, because an entry stands whoever it is and an import WRITES on the member: rules 3 to 6 are here.
 *
 * Every line is judged against the members held BEFORE the import, never against somebody the same file has just added, and one name
 * is judged whole, so the order of the lines never changes who is saved. Pure: no database, no clock. The caller reads the members
 * once and this asks nothing more, however long the file is.
 */

/** A line of the file, as read. */
export interface FileLine {
  name: string;
  email: string;
  ghin: string;
  memberNumber: string;
  /** The index the line gives, or null where the cell is blank or cannot be read. */
  figure: number | null;
  /** Which index the file says it is, or null where it does not. */
  said: IndexKind | null;
  /** The line as it is written (`lineAsWritten`): two the same are one line. */
  written: string;
  /** Not saved for a reason of its own (an email that is no address), and counted as that. It is still a line of its name. */
  refused: boolean;
}

/** A member of the club, with the index as it is stored. */
export interface MemberOnFile extends MemberHeld {
  handicap: number;
  handicapType: string;
  handicapSource: string;
  status: string;
}

export type LineIs =
  /**
   * This member. `email` is the address to write: "" unless ours is blank and nobody else has it. `check` where only the name says so,
   * and he has an email the line does not give: what the line fills in on him is named, for her to check it is the right person.
   */
  | { is: "member"; id: string; email: string; check?: true }
  /** Somebody new, on `email` ("" where another member has it). */
  | { is: "new"; email: string }
  /** Not sure: nothing is changed or added. */
  | { is: "left-out" }
  /** The same line, word for word, as an earlier one. */
  | { is: "same-line" }
  /** `refused`, above. */
  | { is: "refused" };

export interface FileJudged {
  /** One for each line, in the file's order. */
  lines: LineIs[];
  /** The names left out, in the file's order, each with how many of its lines were. */
  leftOut: NameLines[];
  /** A name left out is on two lines, or on two members: a handicap ID on each of them would settle it. */
  sameNameTwice: boolean;
  /** Who was saved without the email on their line, because another member has it. */
  emailNotSaved: NameLines[];
}

/** The members by a key, for a file of any length to be read against them once. */
function membersBy(held: readonly MemberOnFile[], key: (m: MemberOnFile) => string): Map<string, MemberOnFile[]> {
  const out = new Map<string, MemberOnFile[]>();
  for (const m of held) {
    const k = key(m);
    const list = out.get(k);
    if (list) list.push(m);
    else if (k) out.set(k, [m]);
  }
  return out;
}

/**
 * What a line puts on a member, in words: a first member number or handicap ID, a first phone, or another phone and the one it
 * replaced, which is written nowhere else. Empty where nothing.
 */
export function filledIn(
  line: { memberNumber: string; ghin: string; phone: string },
  ours: { memberNumber: string; ghin: string; phone: string },
): string[] {
  const added: string[] = [];
  if (numberKey(line.memberNumber) && !numberKey(ours.memberNumber)) added.push(`member number ${line.memberNumber}`);
  if (idKey(line.ghin) && !idKey(ours.ghin)) added.push(`handicap ID ${line.ghin}`);
  const phone = line.phone !== "" && line.phone !== ours.phone && !samePhone(line.phone, ours.phone);
  if (phone && !ours.phone) added.push("phone");
  const last = added.pop();
  const said = last === undefined ? [] : [`${added.length ? `${added.join(", ")} and ${last}` : last} added`];
  return phone && ours.phone ? [...said, `phone changed, was ${ours.phone}`] : said;
}

export function judgeMemberFile(lines: readonly FileLine[], held: readonly MemberOnFile[]): FileJudged {
  const byName = membersBy(held, (m) => personKey(m.name));
  const byEmail = membersBy(held, (m) => addressKey(m.email));
  const byId = membersBy(held, (m) => idKey(m.ghin));
  const byMemberId = new Map(held.map((m) => [m.id, m]));

  // 1. The same line word for word twice is one line.
  const written = new Set<string>();
  const again = lines.map((l) => {
    if (l.refused) return false;
    if (written.has(l.written)) return true;
    written.add(l.written);
    return false;
  });

  /**
   * A member's index and the line's, over eighteen holes: a nine-hole 6.8 is 13.6. The figure he is already on, with no 9 or 18 said,
   * is that same index (`kindOfFigure`), so it has not moved.
   */
  const typed = (l: FileLine): number | null => (l.figure === null ? null : eighteenHoleFigure({ handicap: l.figure, handicapType: l.said ?? "18" }));
  const onRecord = (l: FileLine, m: MemberOnFile): number | null =>
    m.handicapSource === "none" ? null : l.said === null && l.figure === m.handicap ? typed(l) : eighteenHoleFigure(m);

  /** Rules 2, 3 and 4: one line on its own. */
  const alone = (l: FileLine): LineIs => {
    const holds = byEmail.get(addressKey(l.email)) ?? [];
    const namesakes = byName.get(personKey(l.name)) ?? [];
    const near = [...namesakes, ...holds.filter((m) => !namesakes.includes(m))].map((m) => ({ ...m, handicap: onRecord(l, m) }));
    const who = whoIsEntering({ ...l, handicap: typed(l) }, near, "staff");
    if (who.is === "unsure") return { is: "left-out" };
    // A handicap ID is one golfer's: on somebody new, or on a member who has none, it may not be another member's (rule 4).
    const idHeldBy = byId.get(idKey(l.ghin)) ?? [];
    if (who.is === "new") return idHeldBy.length ? { is: "left-out" } : who;

    const m = byMemberId.get(who.id);
    if (!m) return { is: "left-out" };
    const signs = signsBetween(l, m);
    const agreeing = Object.values(signs);
    if (agreeing.includes("different")) return { is: "left-out" };
    if (signs.id === "silent" && idHeldBy.length) return { is: "left-out" };
    const onlyTheName = !agreeing.includes("same");
    if (onlyTheName && movesTooFar(typed(l), onRecord(l, m))) return { is: "left-out" };
    if (onlyTheName && m.status === "inactive") return { is: "left-out" };
    if (onlyTheName && !addressKey(l.email) && addressKey(m.email)) return { is: "member", id: m.id, email: "", check: true };
    return { is: "member", id: m.id, email: "" };
  };
  // A name on more lines than anybody reads against each other: every one of them is left out, and none is matched.
  const linesOf = new Map<string, number>();
  lines.forEach((l, i) => {
    if (!again[i]) linesOf.set(personKey(l.name), (linesOf.get(personKey(l.name)) ?? 0) + 1);
  });
  const tooMany = (l: FileLine) => (linesOf.get(personKey(l.name)) ?? 0) > ROWS_OF_ONE_NAME_MAX;
  const answers = lines.map((l, i): LineIs =>
    l.refused ? { is: "refused" } : again[i] ? { is: "same-line" } : tooMany(l) ? { is: "left-out" } : alone(l),
  );

  // One handicap ID given to two names by the file itself, neither of whom holds it: nothing says whose it is.
  const givenTo = new Map<string, Set<string>>();
  lines.forEach((l, i) => {
    const id = idKey(l.ghin);
    if (!id || byId.has(id) || answers[i].is === "refused" || answers[i].is === "same-line") return;
    givenTo.set(id, (givenTo.get(id) ?? new Set()).add(personKey(l.name)));
  });
  lines.forEach((l, i) => {
    if ((givenTo.get(idKey(l.ghin))?.size ?? 0) > 1 && answers[i].is !== "refused" && answers[i].is !== "same-line") answers[i] = { is: "left-out" };
  });

  // 5. One name is judged whole.
  const ofName = new Map<string, number[]>();
  lines.forEach((l, i) => {
    if (answers[i].is === "same-line") return;
    const at = ofName.get(personKey(l.name));
    if (at) at.push(i);
    else ofName.set(personKey(l.name), [i]);
  });
  let sameNameTwice = false;
  for (const [name, at] of ofName) {
    if (!notAllSure(at, lines, answers)) continue;
    const out = at.filter((i) => answers[i].is !== "refused");
    for (const i of out) answers[i] = { is: "left-out" };
    if (out.length && (at.length > 1 || (byName.get(name)?.length ?? 0) > 1)) sameNameTwice = true;
  }

  // 6. An email another member has is never written: held before, or given to an earlier line of the file.
  const has = new Set(byEmail.keys());
  const without: string[] = [];
  const settled = lines.map((l, i): LineIs => {
    const a = answers[i];
    if (a.is !== "member" && a.is !== "new") return a;
    const email = addressKey(l.email);
    // His own address, back again: nothing to write.
    if (!email || (a.is === "member" && addressKey(byMemberId.get(a.id)?.email ?? "") === email)) return { ...a, email: "" };
    if (has.has(email)) {
      without.push(l.name);
      return { ...a, email: "" };
    }
    has.add(email);
    return { ...a, email };
  });

  return {
    lines: settled,
    leftOut: tallyNames(lines.filter((_, i) => settled[i].is === "left-out").map((l) => l.name)),
    sameNameTwice,
    emailNotSaved: tallyNames(without),
  };
}

/** Rule 5, for the lines of one name: any of them left out or not saved, one member twice, one handicap ID twice, or two new and alike. */
function notAllSure(at: readonly number[], lines: readonly FileLine[], answers: readonly LineIs[]): boolean {
  const members = new Set<string>();
  const ids = new Set<string>();
  const added: FileLine[] = [];
  for (const i of at) {
    const a = answers[i];
    if (a.is === "left-out" || a.is === "refused") return true;
    const id = idKey(lines[i].ghin);
    if (id && ids.has(id)) return true;
    if (id) ids.add(id);
    if (a.is === "member") {
      if (members.has(a.id)) return true;
      members.add(a.id);
    }
    if (a.is === "new") {
      if (added.some((l) => !Object.values(signsBetween(l, lines[i])).includes("different"))) return true;
      added.push(lines[i]);
    }
  }
  return false;
}
