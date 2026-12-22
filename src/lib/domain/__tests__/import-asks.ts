import * as W from "../who-is-who";

/**
 * THE MEMBER IMPORT ASKS: WHAT THE HARD CASES HOLD `whoIsWho` TO (22 Dec 2026).
 *
 * Written before the build, by somebody who is not building it, from the design of the import that asks and from QA's
 * and the product rulings, never from the code. Everybody here is invented.
 *
 * THIS FILE IS THE ONE SEAM between the cases and the function. The design gives the new answer (one of: this member,
 * somebody new, the same as another row, unchanged, waits, ask) and the new fields of a line and of a member (the
 * spreadsheet row, the figure and its kind; the member's handicap and kind). The builder writes those types as the first
 * commit; where a name here differs from the one chosen, it is changed HERE, once, and no expectation moves.
 *
 * `whoIs` reads the answer loosely, so the cases also run against the code before the build, where the third argument is
 * still `asHeld(line, member)`: one value is given that serves both, so a red row there is red for its own reason (the
 * wrong answer), not for a crash. An answer of a kind the design does not have reads as `other`.
 *
 * What a save would WRITE is worked here from the product ruling's table 4c, not from the code: the import's own writes
 * are proved on real rows (`member-import-asks.audit.test.ts`). It is used to send the same file again (promise 3) and
 * to know which rows change somebody (promises 4 and 7).
 */

export type Choice = { member: string } | { sameAsRow: number } | "new" | "two-people";

/** A member the club holds. */
export interface Person {
  id: string;
  name: string;
  email: string;
  memberNumber: string;
  ghin: string;
  active: boolean;
  guestOnly: boolean;
  /** The handicap held; `null`: none. */
  handicap: number | null;
  handicapType: "9" | "18";
}

/** One row of the file. `row` is the row her spreadsheet shows, the heading being row 1. */
export interface Line {
  row: number;
  name: string;
  email: string;
  memberNumber: string;
  ghin: string;
  figure: number | null;
  kind: "9" | "18";
  asWritten: string;
  refused: boolean;
}

/** Each answer, read the same way whatever the build calls its fields. `said`: how many things it says. */
export type Answer =
  | { is: "member"; id: string; by: string; said: number }
  | { is: "new"; beside: string[]; said: number }
  | { is: "again"; row: number }
  | { is: "unchanged"; id: string; why: string }
  | { is: "waits"; why: string }
  | { is: "ask"; why: string; inList: boolean; couldBe: Choice[] }
  | { is: "other"; was: string };

type Raw = Record<string, unknown>;
type Loose = (lines: readonly Line[], held: readonly Person[], more: unknown) => readonly unknown[];

export const TOM = "zz-Tom Hale";
export const at = (who: string) => `zz-${who}@example.invalid`;

const BLANK_WORDS = new Set(["n/a", "na", "-", "none", ""]);

/** "N/A", "-", "none", all zeros and a number a spreadsheet wrote as 1.23E+11 are blank (ruling 4c, QA S5). */
export function blankOr(value: string): string {
  const v = value.trim();
  if (BLANK_WORDS.has(v.toLowerCase())) return "";
  if (/^0+$/.test(v)) return "";
  if (/^\d+(\.\d+)?e\+\d+$/i.test(v)) return "";
  return v;
}

/** An ID as compared: no spaces, dots or hyphens, no zeros in front (ruling 4c). */
export function idKey(value: string): string {
  const v = blankOr(value).replace(/[\s.-]/g, "").toLowerCase();
  return /^\d+$/.test(v) ? v.replace(/^0+(?=\d)/, "") : v;
}

/** A member number as compared: as written, so 101-1 and 1011 are two (ruling 4c), no zeros in front. */
export function numberKeyOf(value: string): string {
  const v = blankOr(value).toLowerCase();
  return /^\d+$/.test(v) ? v.replace(/^0+(?=\d)/, "") : v;
}

const emailKey = (e: string) => e.trim().toLowerCase();

/** A name as compared here: capitals and spaces aside. The cases use plain names, so no more is needed. */
export function nameOf(name: string): string {
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** In tenths, as an index is written. */
export function movedFar(from: number | null, to: number | null): boolean {
  if (from === null || to === null) return false;
  return Math.abs(Math.round(from * 10) - Math.round(to * 10)) > 50;
}

/** Today's `asHeld`: the line says only what the club holds of the member, name and email aside. */
function saysOnlyWhatIsHeld(l: Line | undefined, h: Person | undefined): boolean {
  if (!l || !h) return false;
  const number = !numberKeyOf(l.memberNumber) || numberKeyOf(l.memberNumber) === numberKeyOf(h.memberNumber);
  const id = !idKey(l.ghin) || idKey(l.ghin) === idKey(h.ghin);
  const figure = l.figure === null || (h.handicap !== null && Math.round(l.figure * 10) === Math.round(h.handicap * 10));
  return number && id && figure;
}

const loose = (W as unknown as { whoIsWho: Loose }).whoIsWho;

/** `whoIsWho`, asked as the design asks it, and its answer read loosely. */
export function whoIs(lines: readonly Line[], held: readonly Person[], more: { renumbered?: boolean } = {}): Answer[] {
  const both = Object.assign((i: number, id: string) => saysOnlyWhatIsHeld(lines[i], held.find((h) => h.id === id)), {
    renumbered: more.renumbered ?? false,
  });
  const out = loose(lines, held, both);
  return lines.map((_, i) => readAnswer(out[i], lines));
}

function readAnswer(w: unknown, lines: readonly Line[]): Answer {
  const r = (w ?? {}) as Raw;
  const said = Array.isArray(r.said) ? r.said.length : 0;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  switch (r.is) {
    case "member":
      return { is: "member", id: text(r.id), by: text(r.by), said };
    case "new":
      return { is: "new", beside: Array.isArray(r.beside) ? r.beside.filter((b): b is string => typeof b === "string") : [], said };
    case "again": {
      // The design names the other ROW; today's code names the other line by its place in the file.
      const row = typeof r.row === "number" ? r.row : typeof r.line === "number" ? (lines[r.line]?.row ?? -1) : -1;
      return { is: "again", row };
    }
    case "unchanged":
      return { is: "unchanged", id: text(r.id), why: text(r.why) };
    case "waits":
      return { is: "waits", why: text(r.why) };
    case "ask":
      return {
        is: "ask",
        why: text(r.why),
        inList: r.inList === true,
        couldBe: Array.isArray(r.couldBe) ? (r.couldBe as Choice[]) : [],
      };
    default:
      return { is: "other", was: text(r.is) || JSON.stringify(w) };
  }
}

/** Reads the cases' short form "email,number,id": "-" is blank, a letter is an invented address, the rest as written. */
export function signs(short: string): { email: string; memberNumber: string; ghin: string } {
  const [e = "-", n = "-", i = "-"] = short.split(",").map((s) => s.trim());
  const email = e === "-" ? "" : /^[a-z]$/.test(e) ? at(e) : e;
  return { email, memberNumber: n === "-" ? "" : n, ghin: i === "-" ? "" : i };
}

export function person(id: string, short: string, handicap: number | null, over: Partial<Person> = {}): Person {
  return { id, name: TOM, ...signs(short), active: true, guestOnly: false, handicap, handicapType: "18", ...over };
}

/** A row; `row` is filled in by `rows` from its place, unless given. */
export function line(short: string, figure: number | null, over: Partial<Line> = {}): Line {
  const s = signs(short);
  const name = over.name ?? TOM;
  return { row: 0, name, ...s, figure, kind: "18", asWritten: JSON.stringify([name, s.email, s.memberNumber, s.ghin, figure]), refused: false, ...over };
}

/** Rows numbered as her spreadsheet numbers them: the heading is row 1. */
export function rows(...all: Line[]): Line[] {
  return all.map((l, i) => ({ ...l, row: l.row || i + 2 }));
}

// ─── What a save writes (product ruling 4c) ─────────────────────────────────────────────────────────────────────────

/** What a sure answer would change on its member. */
export interface Patch {
  email?: "filled" | "replaced";
  memberNumber?: "filled" | "replaced";
  ghin?: "filled" | "replaced";
  /** The move, in tenths. */
  handicap?: number;
}

function emailHolder(held: readonly Person[], email: string): Person | undefined {
  const k = emailKey(email);
  return k ? held.find((h) => emailKey(h.email) === k) : undefined;
}

export function patchOf(l: Line, m: Person, held: readonly Person[]): Patch {
  const p: Patch = {};
  const e = emailKey(l.email);
  if (e && !l.refused && e !== emailKey(m.email)) {
    const other = emailHolder(held, e);
    if (!other || other.id === m.id) p.email = m.email.trim() ? "replaced" : "filled";
  }
  const n = numberKeyOf(l.memberNumber);
  if (n && n !== numberKeyOf(m.memberNumber)) p.memberNumber = numberKeyOf(m.memberNumber) ? "replaced" : "filled";
  const i = idKey(l.ghin);
  if (i && i !== idKey(m.ghin)) {
    const namesake = held.some((h) => h.id !== m.id && nameOf(h.name) === nameOf(m.name) && idKey(h.ghin) === i);
    if (!namesake) p.ghin = idKey(m.ghin) ? "replaced" : "filled";
  }
  if (l.figure !== null && (m.handicap === null || Math.round(l.figure * 10) !== Math.round(m.handicap * 10))) {
    p.handicap = Math.abs(Math.round(l.figure * 10) - Math.round((m.handicap ?? l.figure) * 10));
  }
  return p;
}

export const writesSomething = (p: Patch) => Object.keys(p).length > 0;

/** The club after the sure answers are saved: members corrected, the new ones added. */
export function afterSave(lines: readonly Line[], held: readonly Person[], answers: readonly Answer[]): Person[] {
  const out = held.map((h) => ({ ...h }));
  answers.forEach((w, i) => {
    const l = lines[i];
    if (w.is === "member") {
      const m = out.find((h) => h.id === w.id);
      if (!m) return;
      const p = patchOf(l, m, out);
      if (p.email) m.email = l.email;
      if (p.memberNumber) m.memberNumber = blankOr(l.memberNumber);
      if (p.ghin) m.ghin = blankOr(l.ghin);
      if (p.handicap !== undefined) m.handicap = l.figure;
    } else if (w.is === "new") {
      const free = !l.refused && !emailHolder(out, l.email);
      out.push({
        id: `new-row-${l.row}`,
        name: l.name,
        email: free ? l.email : "",
        memberNumber: blankOr(l.memberNumber),
        ghin: blankOr(l.ghin),
        active: true,
        guestOnly: false,
        handicap: l.figure,
        handicapType: l.kind,
      });
    }
  });
  return out;
}

// ─── The seven promises (design section 2), counted from the data and not from a table ─────────────────────────────

type Sign = "same" | "different" | "silent";
interface Fit {
  same: number;
  against: number;
}

/** How well a row fits a member, sign by sign. An ID another member of the name holds counts as different (QA S2). */
export function fitOf(l: Line, m: Person, held: readonly Person[]): Fit {
  const one = (a: string, b: string): Sign => (!a || !b ? "silent" : a === b ? "same" : "different");
  const lineId = idKey(l.ghin);
  let id = one(lineId, idKey(m.ghin));
  if (id === "silent" && lineId && held.some((h) => h.id !== m.id && nameOf(h.name) === nameOf(m.name) && idKey(h.ghin) === lineId)) {
    id = "different";
  }
  const all = [one(l.refused ? "" : emailKey(l.email), emailKey(m.email)), one(numberKeyOf(l.memberNumber), numberKeyOf(m.memberNumber)), id];
  return { same: all.filter((s) => s === "same").length, against: all.filter((s) => s === "different").length };
}

/** One word per answer, with other rows named by who they are, so two orders of one file can be compared. */
function keyOf(answers: readonly Answer[], lines: readonly Line[], whoOf: (row: number) => string): string[] {
  const used = new Map<number, string>();
  const atRow = new Map(lines.map((l, i) => [l.row, i]));
  const plain = (w: Answer): string => {
    if (w.is === "member") return `member ${w.id}`;
    if (w.is === "new") return "new";
    return w.is;
  };
  // A row and the rows "again" of it are one group: which of them is used may follow the order, the group may not.
  answers.forEach((w, i) => {
    if (w.is !== "again") return;
    let target = atRow.get(w.row);
    for (let hops = 0; target !== undefined && answers[target].is === "again" && hops < lines.length; hops += 1) {
      target = atRow.get((answers[target] as { row: number }).row);
    }
    const group = target === undefined ? "nobody" : plain(answers[target]);
    used.set(i, group);
    if (target !== undefined) used.set(target, group);
  });
  return answers.map((w, i) => {
    if (used.has(i)) return `one person: ${used.get(i)}`;
    if (w.is === "ask") {
      const choices = w.couldBe
        .map((c) => (typeof c === "string" ? c : "member" in c ? `member ${c.member}` : `as ${whoOf(c.sameAsRow)}`))
        .sort()
        .join("|");
      return `ask ${w.why} ${w.inList ? "in the list" : "by itself"} [${choices}]`;
    }
    if (w.is === "waits") return `waits ${w.why}`;
    if (w.is === "unchanged") return `unchanged ${w.id}`;
    if (w.is === "other") return `other ${w.was}`;
    return plain(w);
  });
}

/** The same rows in another order, numbered again from 2 as a spreadsheet would number them. */
function reordered(lines: readonly Line[], order: readonly number[]): Line[] {
  return order.map((i, at) => ({ ...lines[i], row: at + 2 }));
}

export function permutations(n: number): number[][] {
  if (n <= 1) return [[...Array(n).keys()]];
  const out: number[][] = [];
  for (const rest of permutations(n - 1)) {
    for (let at = 0; at <= rest.length; at += 1) out.push([...rest.slice(0, at), n - 1, ...rest.slice(at)]);
  }
  return out;
}

export interface Case {
  held: Person[];
  lines: Line[];
  renumbered?: boolean;
}

export interface Check {
  /** Every order of the rows and of the members (true), or these orders only. */
  orders: "all" | { rows: number[][]; members: number[][] };
  /** Promise 3 and the renumbered rule: off where a part is timed and checks them elsewhere. */
  again?: boolean;
  renumberedToo?: boolean;
}

/** Every promise that `c` breaks, in words. Empty: all seven kept. */
export function brokenPromises(c: Case, check: Check): string[] {
  const out: string[] = [];
  const first = whoIs(c.lines, c.held, { renumbered: c.renumbered });
  const say = (what: string) => out.push(what);

  // 1. every row has one answer, and no two rows get one member.
  const members = first.flatMap((w) => (w.is === "member" ? [w.id] : []));
  if (new Set(members).size !== members.length) say(`1: two rows were given one member (${members.join(", ")})`);
  first.forEach((w, i) => {
    if (w.is === "other") say(`1: row ${c.lines[i].row} has no answer of the design's kinds (${w.was})`);
  });

  const byName = new Map<string, number[]>();
  c.lines.forEach((l, i) => byName.set(nameOf(l.name), [...(byName.get(nameOf(l.name)) ?? []), i]));

  first.forEach((w, i) => {
    const l = c.lines[i];
    const namesakes = c.held.filter((h) => !h.guestOnly && nameOf(h.name) === nameOf(l.name));
    const lineId = idKey(l.ghin);
    // 5. nobody gets an ID a namesake holds.
    if (lineId && w.is === "member" && namesakes.some((h) => h.id !== w.id && idKey(h.ghin) === lineId)) {
      say(`5: row ${l.row} is saved on ${w.id} with the handicap ID another of the name holds`);
    }
    if (lineId && w.is === "new" && namesakes.some((h) => idKey(h.ghin) === lineId)) {
      say(`5: row ${l.row} adds somebody new with the handicap ID a member of the name holds`);
    }
    if (w.is !== "member") return;
    const m = c.held.find((h) => h.id === w.id);
    if (!m) {
      say(`1: row ${l.row} names a member the club does not hold (${w.id})`);
      return;
    }
    const p = patchOf(l, m, c.held);
    if (!writesSomething(p)) return;
    // 4. nobody changes from a row that fits another member of the name as well or better.
    const mine = fitOf(l, m, c.held);
    const oneRow = (byName.get(nameOf(l.name)) ?? []).length === 1;
    for (const o of namesakes) {
      if (o.id === m.id) continue;
      const theirs = fitOf(l, o, c.held);
      // With one row of the name, an inactive member known only by his name is not one it could be (QA, H06).
      if (oneRow && !o.active && theirs.same === 0) continue;
      if (theirs.same >= mine.same && theirs.against <= mine.against) {
        say(`4: row ${l.row} changes ${m.id}, and fits ${o.id} as well or better (${JSON.stringify(mine)} against ${JSON.stringify(theirs)})`);
      }
    }
    // 7. whatever is written and is not plain is said: anything but a move of 5.0 or less.
    const plain = Object.keys(p).length === 1 && p.handicap !== undefined && p.handicap <= 50;
    if (!plain && w.said === 0) say(`7: row ${l.row} writes ${JSON.stringify(p)} on ${m.id} and says nothing`);
  });

  // 6. nobody is added while a question on that name is open.
  for (const [name, at] of byName) {
    const open = at.some((i) => first[i].is === "ask" || first[i].is === "waits");
    const added = at.filter((i) => first[i].is === "new");
    if (open && added.length) say(`6: ${name}: row ${c.lines[added[0]].row} is added while a question on the name is open`);
  }

  // 2. rows in any order, members in any order: the same answers.
  const whoOfRow = (lines: readonly Line[]) => (row: number) => {
    const l = lines.find((x) => x.row === row);
    return l ? l.asWritten : `row ${row}`;
  };
  const want = keyOf(first, c.lines, whoOfRow(c.lines));
  const rowOrders = check.orders === "all" ? permutations(c.lines.length) : check.orders.rows;
  const memberOrders = check.orders === "all" ? permutations(c.held.length) : check.orders.members;
  const firstOrderThatDiffers = (): string | null => {
    for (const ro of rowOrders) {
      for (const mo of memberOrders) {
        if (ro.every((v, k) => v === k) && mo.every((v, k) => v === k)) continue;
        const lines = reordered(c.lines, ro);
        const got = keyOf(whoIs(lines, mo.map((k) => c.held[k]), { renumbered: c.renumbered }), lines, whoOfRow(lines));
        // Back to the first order, row by row.
        const back = c.lines.map((_, i) => got[ro.indexOf(i)]);
        const differs = back.findIndex((g, i) => g !== want[i]);
        if (differs >= 0) {
          return `2: rows in the order ${ro.join("")}, members ${mo.join("")}: row ${c.lines[differs].row} is "${back[differs]}", not "${want[differs]}"`;
        }
      }
    }
    return null;
  };
  const order = firstOrderThatDiffers();
  if (order) say(order);

  if (check.again !== false) {
    // 3. the same file after the save: the same questions, and nothing written.
    const saved = afterSave(c.lines, c.held, first);
    const next = whoIs(c.lines, saved, { renumbered: c.renumbered });
    const before = keyOf(first, c.lines, whoOfRow(c.lines));
    const after = keyOf(next, c.lines, whoOfRow(c.lines));
    next.forEach((w, i) => {
      const l = c.lines[i];
      const wasAsked = first[i].is === "ask" || first[i].is === "waits";
      if (wasAsked && after[i] !== before[i]) say(`3: sent again, row ${l.row} is "${after[i]}", not the same question "${before[i]}"`);
      if (!wasAsked && (w.is === "ask" || w.is === "waits")) say(`3: sent again, row ${l.row} asks (${after[i]}) where it was sure`);
      if (w.is === "new") say(`3: sent again, row ${l.row} adds somebody again`);
      if (w.is === "member") {
        const m = saved.find((h) => h.id === w.id);
        if (m && writesSomething(patchOf(l, m, saved))) say(`3: sent again, row ${l.row} writes on ${w.id} again`);
      }
    });
  }

  if (check.renumberedToo) {
    // "Renumbered" can only make the app ask more: what is written with it is written without it.
    const other = whoIs(c.lines, c.held, { renumbered: !c.renumbered });
    const [withIt, without] = c.renumbered ? [first, other] : [other, first];
    const a = keyOf(withIt, c.lines, whoOfRow(c.lines));
    const b = keyOf(without, c.lines, whoOfRow(c.lines));
    withIt.forEach((w, i) => {
      let writes = w.is === "new";
      if (w.is === "member") {
        const m = c.held.find((h) => h.id === w.id);
        writes = !m || writesSomething(patchOf(c.lines[i], m, c.held));
      }
      if (writes && a[i] !== b[i]) say(`renumbered: row ${c.lines[i].row} writes "${a[i]}" only when the club is said to be renumbered`);
    });
  }
  return out;
}

// ─── A fixed-seed stream, so a sample is the same sample on every run ───────────────────────────────────────────────

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The values a sign takes in the combinations: blank, or one of two. Swapping the two changes nothing (design 2). */
export const EMAILS = ["", at("x"), at("y")];
export const NUMBERS = ["", "101", "205"];
export const IDS = ["", "7001", "7002"];

/** Sign tuple 0..26 as (email, number, ID). */
export function fromCode(code: number): { email: string; memberNumber: string; ghin: string } {
  return { email: EMAILS[code % 3], memberNumber: NUMBERS[Math.floor(code / 3) % 3], ghin: IDS[Math.floor(code / 9)] };
}

/** Each of the three columns: the first non-blank value, members first then rows, is always the first of its two. */
export function firstOfEach(codes: readonly number[]): boolean {
  for (const place of [1, 3, 9]) {
    for (const c of codes) {
      const v = Math.floor(c / place) % 3;
      if (v === 2) return false;
      if (v === 1) break;
    }
  }
  return true;
}

/** The same codes with the two values of each column swapped where the first non-blank one is the second. */
export function asFirstOfEach(codes: readonly number[]): number[] {
  let out = [...codes];
  for (const place of [1, 3, 9]) {
    const first = out.map((c) => Math.floor(c / place) % 3).find((v) => v !== 0);
    if (first === 2) {
      out = out.map((c) => {
        const v = Math.floor(c / place) % 3;
        return v === 0 ? c : c + (v === 1 ? place : -place);
      });
    }
  }
  return out;
}
