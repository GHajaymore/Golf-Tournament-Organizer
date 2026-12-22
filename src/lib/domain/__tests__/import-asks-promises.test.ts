import { describe, expect, it } from "vitest";
import {
  afterSave,
  asFirstOfEach,
  brokenPromises,
  firstOfEach,
  fromCode,
  permutations,
  seeded,
  whoIs,
  TOM,
  type Answer,
  type Line,
  type Person,
} from "./import-asks";

/**
 * PARTS B, C AND E OF THE MEMBER IMPORT THAT ASKS: EVERY COMBINATION, AND WHOLE CLUBS (22 Dec 2026).
 *
 * No table here. Each combination is held to the design's seven promises, counted straight from the data:
 *   1. every row has one answer, and no two rows get one member;
 *   2. rows in any order, members in any order: the same answers (only which row is "later" may differ);
 *   3. the same file after the save: the same questions, and nothing written;
 *   4. nobody's figure, number, ID or email changes from a row that fits another member as well or better;
 *   5. nobody gets a handicap ID a namesake holds;
 *   6. nobody is added while a question on that name is open;
 *   7. whatever is written and is not plain is said;
 * and "renumbered" can only make the app ask more: nothing is written with it that is not written without it.
 *
 * Swapping the two addresses, the two numbers or the two IDs changes nothing (design 2), so one of each is enough: a
 * combination is kept only where each column's first value is the first of its two. And as every order of the rows is
 * tried (promise 2), two rows are kept in one order only.
 *
 * Part b (every pull request): 0 to 2 members, 1 or 2 rows, near and far handicaps, a member active or inactive (QA's
 * condition 4), renumbered or not. Never sampled: if it is too slow, it is split across jobs.
 * Part c: 0 to 3 members, 1 to 3 rows, near handicaps only. A fixed-seed sample of 100,000 on every pull request (the
 * prototype's sample of 40,000 found the row order wrong 61 times); IMPORT_ASKS_C=all runs 1,000,000 (nightly).
 * Part e: whole clubs of 200.
 *
 * Each part is one `it` that prints the first ten failures and how long it took.
 */

const HELD_FIGURES = [12.4, 14.0, 15.2];
const NEAR = 12.6;
const FAR = 21.4;

function heldOf(codes: readonly number[], inactive: number): Person[] {
  return codes.map((c, k): Person => ({
    id: `m${k + 1}`,
    name: TOM,
    ...fromCode(c),
    active: k !== inactive,
    guestOnly: false,
    handicap: HELD_FIGURES[k],
    handicapType: "18",
  }));
}

function linesOf(codes: readonly number[], figures: readonly number[]): Line[] {
  return codes.map((c, k): Line => {
    const s = fromCode(c);
    return {
      row: k + 2,
      name: TOM,
      ...s,
      figure: figures[k],
      kind: "18",
      asWritten: JSON.stringify([TOM, s.email, s.memberNumber, s.ghin, figures[k]]),
      refused: false,
    };
  });
}

/** The first ten broken promises in words, and how many in all: a million strings would not help anybody read a red. */
class Failures {
  first: string[] = [];
  count = 0;
  add(what: () => string) {
    this.count += 1;
    if (this.first.length < 10) this.first.push(what());
  }
}

function report(part: string, failures: Failures, cases: number, started: number) {
  // Printed on every run, so the time is measured on GitHub where it counts (QA's condition 4).
  console.info(`[import asks, ${part}] ${cases} combinations, ${failures.count} broken, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  expect(failures.first, `${part}: ${failures.count} broken promises in ${cases} combinations`).toEqual([]);
}

describe("part b: up to two members and two rows, every combination", () => {
  it("keeps every promise", { timeout: 1_200_000 }, () => {
    const started = Date.now();
    const failures = new Failures();
    let cases = 0;
    for (let members = 0; members <= 2; members += 1) {
      // Who is inactive: nobody, or any one of them.
      const inactiveOptions = [-1, ...Array.from({ length: members }, (_, k) => k)];
      for (let rowCount = 1; rowCount <= 2; rowCount += 1) {
        const slots = members + rowCount;
        for (let code = 0; code < 27 ** slots; code += 1) {
          const codes: number[] = [];
          for (let k = 0, rest = code; k < slots; k += 1, rest = Math.floor(rest / 27)) codes.push(rest % 27);
          if (!firstOfEach(codes)) continue;
          const heldCodes = codes.slice(0, members);
          const rowCodes = codes.slice(members);
          for (let figureCode = 0; figureCode < 2 ** rowCount; figureCode += 1) {
            const figures = rowCodes.map((_, k) => ((figureCode >> k) & 1 ? FAR : NEAR));
            if (rowCount === 2) {
              // The two rows the other way round, put in the same form: kept once.
              const swapped = asFirstOfEach([...heldCodes, rowCodes[1], rowCodes[0]]);
              const mine = [...codes, ...figures].join();
              const theirs = [...swapped, figures[1], figures[0]].join();
              if (theirs < mine) continue;
            }
            for (const inactive of inactiveOptions) {
              cases += 1;
              const c = { held: heldOf(heldCodes, inactive), lines: linesOf(rowCodes, figures), renumbered: false };
              for (const b of brokenPromises(c, { orders: "all", again: true, renumberedToo: true })) {
                failures.add(() => `held ${JSON.stringify(c.held.map((h) => [h.email, h.memberNumber, h.ghin, h.handicap, h.active]))}; rows ${JSON.stringify(c.lines.map((l) => [l.email, l.memberNumber, l.ghin, l.figure]))}: ${b}`);
              }
            }
          }
        }
      }
    }
    expect(cases, "CONTROL: the combinations were not made").toBeGreaterThan(100_000);
    report("part b", failures, cases, started);
  });
});

describe("part c: up to three members and three rows, near handicaps only, a fixed-seed sample", () => {
  it("keeps every promise", { timeout: 1_200_000 }, () => {
    const started = Date.now();
    const all = process.env.IMPORT_ASKS_C === "all";
    const total = all ? 1_000_000 : 100_000;
    const random = seeded(20261222);
    const pick = (n: number) => Math.floor(random() * n);
    const failures = new Failures();
    for (let k = 0; k < total; k += 1) {
      const members = pick(4);
      const rowCount = 1 + pick(3);
      const heldCodes = Array.from({ length: members }, () => pick(27));
      const rowCodes = Array.from({ length: rowCount }, () => pick(27));
      const figures = rowCodes.map(() => [NEAR, 14.1, 15.0][pick(3)]);
      const inactive = members && pick(4) === 0 ? pick(members) : -1;
      const c = { held: heldOf(heldCodes, inactive), lines: linesOf(rowCodes, figures), renumbered: pick(2) === 1 };
      // One other order of the rows and one of the members, drawn from the same seed; every order is part b's.
      const rowOrders = permutations(rowCount);
      const memberOrders = permutations(members);
      const orders = { rows: [rowOrders[0], rowOrders[pick(rowOrders.length)]], members: [memberOrders[0], memberOrders[pick(memberOrders.length)]] };
      for (const b of brokenPromises(c, { orders, again: true, renumberedToo: false })) {
        failures.add(() => `#${k} held ${JSON.stringify(c.held.map((h) => [h.email, h.memberNumber, h.ghin, h.handicap, h.active]))}; rows ${JSON.stringify(c.lines.map((l) => [l.email, l.memberNumber, l.ghin, l.figure]))}${c.renumbered ? ", renumbered" : ""}: ${b}`);
      }
    }
    report(all ? "part c, all" : "part c, one in ten", failures, total, started);
  });
});

// ─── Part e: whole clubs ─────────────────────────────────────────────────────────────────────────────────────────────

/** 200 invented members, one name each, a number each and no email. */
function club200(): Person[] {
  return Array.from({ length: 200 }, (_, k) => ({
    id: `p${k}`,
    name: `zz-Imp${k} Quillon`,
    email: "",
    memberNumber: String(1000 + k),
    ghin: "",
    active: true,
    guestOnly: false,
    handicap: 8 + (k % 25),
    handicapType: "18" as const,
  }));
}

function rowFor(p: Person, row: number, over: Partial<Line> = {}): Line {
  const l = { row, name: p.name, email: "", memberNumber: p.memberNumber, ghin: "", figure: p.handicap, kind: "18" as const, refused: false, ...over };
  return { ...l, asWritten: JSON.stringify([l.name, l.memberNumber, l.figure]) };
}

const isAsk = (w: Answer): w is Extract<Answer, { is: "ask" }> => w.is === "ask";

describe("part e: whole clubs", () => {
  it("a club of 200 renumbered: nothing changes, and all 200 are in the one list question", () => {
    const held = club200();
    const lines = held.map((p, k) => rowFor(p, k + 2, { memberNumber: String(5000 + k), figure: (p.handicap ?? 0) + 0.1 }));
    const got = whoIs(lines, held);
    const wrong = got.flatMap((w, k) => (isAsk(w) && w.inList ? [] : [`${lines[k].name}: ${w.is}${isAsk(w) ? " by itself" : ""}`]));
    expect(wrong.slice(0, 10), `${wrong.length} of 200 are not in the list question`).toEqual([]);
  });

  it("the same with three of them moved by 5.1: those three are asked by themselves, the rest in the list", () => {
    const held = club200();
    const moved = new Set([7, 70, 170]);
    const lines = held.map((p, k) => rowFor(p, k + 2, { memberNumber: String(5000 + k), figure: (p.handicap ?? 0) + (moved.has(k) ? 5.1 : 0.1) }));
    const got = whoIs(lines, held);
    const wrong = got.flatMap((w, k) => {
      if (!isAsk(w)) return [`${lines[k].name}: ${w.is}, not asked`];
      if (w.inList === moved.has(k)) return [`${lines[k].name}: ${w.inList ? "in the list question" : "asked by itself"}`];
      return [];
    });
    expect(wrong.slice(0, 10), `${wrong.length} of 200 are not as ruled`).toEqual([]);
  });

  it("an ID that 40 people share is no ID: two rows of Tom with it are not one person, and the 40 are added", () => {
    const tom: Person = { id: "tom", name: TOM, email: "", memberNumber: "", ghin: "4444", active: true, guestOnly: false, handicap: 12.4, handicapType: "18" };
    const forty = Array.from({ length: 40 }, (_, k) => rowFor({ ...tom, id: `n${k}`, name: `zz-Imp${k} Quillon`, handicap: 10 + k / 10 }, k + 2, { ghin: "4444" }));
    const toms = [rowFor(tom, 42, { ghin: "4444", figure: 8.2 }), rowFor(tom, 43, { ghin: "4444", figure: 21.4 })];
    const got = whoIs([...forty, ...toms], [tom]);
    const wrong = [
      ...got.slice(0, 40).flatMap((w, k) => (w.is === "new" ? [] : [`${forty[k].name}: ${w.is}`])),
      ...got.slice(40).flatMap((w, k) => (w.is === "ask" || w.is === "waits" ? [] : [`Tom on row ${42 + k}: ${w.is}${w.is === "member" ? " (one person, by the shared ID)" : ""}`])),
    ];
    expect(wrong.slice(0, 10)).toEqual([]);
  });

  it("two Toms in a renumbered club, sent twice: asked by themselves the first time, and still asked the second", () => {
    const others = club200().slice(0, 198);
    const a: Person = { ...others[0], id: "A", name: TOM, memberNumber: "101", handicap: 12.4 };
    const b: Person = { ...others[0], id: "B", name: TOM, memberNumber: "102", handicap: 14.0 };
    const held = [...others, a, b];
    const lines = [
      ...others.map((p, k) => rowFor(p, k + 2, { memberNumber: String(5000 + k), figure: (p.handicap ?? 0) + 0.1 })),
      // A's new number is B's old one; B's is new to the club (QA S1).
      rowFor(a, 200, { memberNumber: "102", figure: 12.0 }),
      rowFor(b, 201, { memberNumber: "103", figure: 14.1 }),
    ];
    const first = whoIs(lines, held);
    const tomsFirst = first.slice(198);
    expect(tomsFirst.map((w) => (isAsk(w) ? (w.inList ? "in the list" : "by itself") : w.is)), "first send: the Toms").toEqual(["by itself", "by itself"]);
    expect(first.slice(0, 198).filter((w) => !(isAsk(w) && w.inList)).length, "first send: the 198 others in the list question").toBe(0);

    // She answers Yes for the list and leaves the Toms. In memory: the 198 take their new numbers and handicaps.
    const yes: Answer[] = first.map((w, k): Answer => (k < 198 ? { is: "member", id: others[k].id, by: "number", said: 1 } : w));
    const saved = afterSave(lines, held, yes);
    for (const renumbered of [true, false]) {
      const second = whoIs(lines, saved, { renumbered });
      const toms = second.slice(198).map((w) => w.is);
      expect(toms, `second send${renumbered ? ", said to be renumbered" : ""}: the Toms are still asked, never settled by a number alone`).toEqual(["ask", "ask"]);
      expect(second.slice(0, 198).filter((w) => w.is !== "member").length, "second send: the 198 are up to date").toBe(0);
    }
  });
});
