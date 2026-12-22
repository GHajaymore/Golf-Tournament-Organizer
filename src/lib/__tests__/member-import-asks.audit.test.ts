import "dotenv/config";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE MEMBER IMPORT ASKS, AND HER ANSWERS ARE SAVED ONLY IF NOTHING CHANGED (22 Dec 2026).
 *
 * Written before the build, by somebody who is not building it, from the design (pieces 2 and 4) and the rulings on it;
 * not from the code. On the import of #1867 a row it cannot place is listed with advice, and nothing more: there is no
 * question and no way to answer one. The design:
 *   - the first press saves the sure rows and gives back a question for each row it cannot place, changing nothing for
 *     those people;
 *   - the browser keeps the file and sends it again with her answers, each carrying the short digest the server made of
 *     the WHOLE question;
 *   - the server works everything out again inside the club's lock, and saves a name only if its question's digest is
 *     unchanged, only if every open row of that name is answered, and only with a choice it has just worked out itself.
 *     It believes nothing else it was sent;
 *   - a payload of the wrong shape is refused whole, in words, and nothing is saved.
 *
 * The shape of the answer is the builder's. A question is found wherever the answer holds an object with a whole-number
 * `row` and a string `asked` (the digest), its choices under `couldBe`; `renumbered` wherever it is. The words the
 * secretary reads are the screens' own `ImportSummary`. Each row of the table is its own throwaway club (`zz-import-asks-`),
 * gone in a `finally`. Everybody is invented.
 *
 *   npx vitest run --config vitest.audit.config.ts member-import-asks
 */

const prisma = new PrismaClient();

const auth = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", () => ({ getSession: async () => auth.session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const roster = await import("@/app/actions/roster");
const { ImportSummary } = await import("@/components/RosterClient");
type Result = Awaited<ReturnType<typeof roster.importCsvMembers>>;
/** The design's `importCsvMembers(csv, answers?)`: the second argument is what the browser sends back. */
const importWith = roster.importCsvMembers as unknown as (csv: string, answers?: unknown) => Promise<Result>;

const MARK = "zz-import-asks-";

afterAll(async () => {
  await prisma.event.deleteMany({ where: { organization: { name: { startsWith: MARK } } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.$disconnect();
});

const TOM = "zz-Tom Hale";
const ANN = "zz-Ann Doyle";
const at = (who: string) => `zz-${who}@example.invalid`;

type Choice = { member: string } | { sameAsRow: number } | "new" | "two-people" | "leave";
interface Question {
  row: number;
  asked: string;
  couldBe: unknown[];
  inList?: boolean;
}
interface Reply {
  row: number;
  asked: string;
  choice: Choice;
}

/** Every question in the answer, wherever the build puts them. */
function questionsIn(r: unknown, out: Question[] = []): Question[] {
  if (Array.isArray(r)) {
    for (const x of r) questionsIn(x, out);
  } else if (r && typeof r === "object") {
    const o = r as Record<string, unknown>;
    if (Number.isInteger(o.row) && typeof o.asked === "string") {
      const choices = Array.isArray(o.couldBe) ? o.couldBe : Array.isArray(o.choices) ? o.choices : [];
      out.push({ row: o.row as number, asked: o.asked, couldBe: choices, inList: typeof o.inList === "boolean" ? o.inList : undefined });
    }
    for (const v of Object.values(o)) if (v && typeof v === "object") questionsIn(v, out);
  }
  return out;
}

function renumberedIn(r: unknown): boolean {
  if (!r || typeof r !== "object") return false;
  const o = r as Record<string, unknown>;
  if (typeof o.renumbered === "boolean") return o.renumbered;
  return Object.values(o).some((v) => renumberedIn(v));
}

const offers = (q: Question | undefined, id: string) => !!q?.couldBe.some((c) => !!c && typeof c === "object" && (c as { member?: unknown }).member === id);
const offersWord = (q: Question | undefined, word: string) => !!q?.couldBe.includes(word);

/** What she reads, before pressing anything else. */
const read = (r: Result) =>
  renderToStaticMarkup(createElement(ImportSummary, { result: r, onDismiss: () => {} }))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** A file with a heading row (row 1), so the first person is on row 2. */
function file(lines: { name: string; email?: string; number?: string; ghin?: string; handicap?: string; phone?: string }[]): string {
  const head = "Name,Email,Member number,Handicap ID,Handicap,Phone";
  return `${[head, ...lines.map((l) => [l.name, l.email ?? "", l.number ?? "", l.ghin ?? "", l.handicap ?? "", l.phone ?? ""].join(","))].join("\n")}\n`;
}

interface Held {
  name: string;
  email?: string;
  memberNumber?: string;
  ghin?: string;
  handicap: number;
  phone?: string;
  smsOptIn?: boolean;
}

class Club {
  constructor(
    readonly id: string,
    readonly eventId: string,
  ) {}

  hold(m: Held) {
    return prisma.member.create({ data: { organizationId: this.id, handicapSource: "manual", ...m } });
  }

  signIn() {
    auth.session = { eventId: this.eventId, role: "admin", viewRole: "admin", email: at("secretary"), name: "zz-Secretary" };
  }

  press(csv: string, answers?: unknown): Promise<Result> {
    this.signIn();
    return importWith(csv, answers);
  }

  /** Her answers, sent back with the file as the first press gave the questions. */
  answer(csv: string, first: Result, replies: Reply[]): Promise<Result> {
    return this.press(csv, { renumbered: renumberedIn(first), rows: replies });
  }

  /** Everybody, one line each, in an order the database does not choose. */
  async people(): Promise<string[]> {
    const rows = await prisma.member.findMany({ where: { organizationId: this.id } });
    return rows.map((m) => [m.name, m.email || "-", m.memberNumber || "-", m.ghin || "-", m.handicap].join(", ")).sort();
  }
}

async function withClub(body: (club: Club) => Promise<void>): Promise<void> {
  const mark = `${MARK}${randomUUID().slice(0, 8)}`;
  const org = await prisma.organization.create({
    data: { name: `${mark} club`, kind: "club", subscription: { create: { plan: "free", planTermsApply: true } } },
  });
  try {
    const event = await prisma.event.create({
      data: { organizationId: org.id, name: `${mark} medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${mark}-share` },
    });
    await body(new Club(org.id, event.id));
  } finally {
    auth.session = null;
    await prisma.event.deleteMany({ where: { organizationId: org.id } });
    await prisma.organization.deleteMany({ where: { id: org.id } });
  }
}

function asked(r: Result, row: number, why: string): Question {
  const q = questionsIn(r).find((x) => x.row === row);
  expect(q, `ASKED: ${why}: no question for row ${row} came back. It says: "${read(r).slice(0, 300)}"`).toBeDefined();
  return q as Question;
}

function stored(got: string[], want: string[], why: string) {
  expect.soft(got, `STORED: ${why}`).toEqual([...want].sort());
}

// H13 of the ruling: one Tom held, a new number and a near handicap in the file, so it is the list question.
const TOM_HELD: Held = { name: TOM, memberNumber: "101", handicap: 8.2 };
const TOM_RENUMBERED = file([{ name: TOM, number: "205", handicap: "8.5" }]);
const TOM_AS_HELD = `${TOM}, -, 101, -, 8.2`;

describe("1. a question changes nothing, and her answer is saved", () => {
  it("[s01] the first press changes nobody it asks about, and gives back a question with him among the choices", () =>
    withClub(async (club) => {
      const tom = await club.hold(TOM_HELD);
      const r = await club.press(TOM_RENUMBERED);
      stored(await club.people(), [TOM_AS_HELD], "nothing is changed or added for a row that is asked");
      expect(offers(asked(r, 2, "a new number"), tom.id), "ASKED: the member is not among the choices").toBe(true);
    }));

  it("[s02] 'the same person' saves the new number; the same file again adds, updates and asks nothing", () =>
    withClub(async (club) => {
      const tom = await club.hold(TOM_HELD);
      const first = await club.press(TOM_RENUMBERED);
      const q = asked(first, 2, "a new number");
      await club.answer(TOM_RENUMBERED, first, [{ row: 2, asked: q.asked, choice: { member: tom.id } }]);
      stored(await club.people(), [`${TOM}, -, 205, -, 8.5`], "her answer is saved on him");
      const again = await club.press(TOM_RENUMBERED);
      expect.soft({ added: again.imported, updated: again.updated, questions: questionsIn(again).length }, "SAID: the same file again").toEqual({
        added: 0,
        updated: 0,
        questions: 0,
      });
    }));

  it("[s03] 'somebody new' adds one; the same answer sent again adds nobody (it is idempotent)", () =>
    withClub(async (club) => {
      await club.hold(TOM_HELD);
      const first = await club.press(TOM_RENUMBERED);
      const q = asked(first, 2, "a new number");
      const reply: Reply[] = [{ row: 2, asked: q.asked, choice: "new" }];
      await club.answer(TOM_RENUMBERED, first, reply);
      const want = [TOM_AS_HELD, `${TOM}, -, 205, -, 8.5`];
      stored(await club.people(), want, "her answer adds the new Tom beside the one held");
      await club.answer(TOM_RENUMBERED, first, reply);
      stored(await club.people(), want, "the same answer replayed adds nobody the second time");
      expect(questionsIn(await club.press(TOM_RENUMBERED)), "ASKED: the same file after 'somebody new'").toEqual([]);
    }));

  it("[s04] 'leave this row out' changes nothing, and the same file asks the same question again, with the same digest", () =>
    withClub(async (club) => {
      await club.hold(TOM_HELD);
      const first = await club.press(TOM_RENUMBERED);
      const q = asked(first, 2, "a new number");
      await club.answer(TOM_RENUMBERED, first, [{ row: 2, asked: q.asked, choice: "leave" }]);
      stored(await club.people(), [TOM_AS_HELD], "left out is not saved");
      expect(asked(await club.press(TOM_RENUMBERED), 2, "the same file again").asked, "ASKED: the same question has another digest").toBe(q.asked);
    }));

  it("[s05] the same file asks again after its sure rows were saved (QA 4.4)", () =>
    withClub(async (club) => {
      await club.hold(TOM_HELD);
      await club.hold({ name: ANN, email: at("ann"), handicap: 10.0 });
      const csv = file([
        { name: TOM, number: "205", handicap: "8.5" },
        { name: ANN, email: at("ann"), handicap: "10.4" },
      ]);
      const first = await club.press(csv);
      const q = asked(first, 2, "a new number");
      stored(await club.people(), [TOM_AS_HELD, `${ANN}, ${at("ann")}, -, -, 10.4`], "the sure row is saved at once, the asked one not");
      const second = await club.press(csv);
      expect(asked(second, 2, "the same file again").asked, "ASKED: the question changed when only the sure rows were saved").toBe(q.asked);
      expect.soft(second.updated, "SAID: the sure row is up to date the second time").toBe(0);
    }));
});

describe("2. an answer is believed only if nothing changed (worked again inside the lock)", () => {
  it("[s06] the member edited between the question and her answer: nothing saved for him, and the question again", () =>
    withClub(async (club) => {
      const tom = await club.hold(TOM_HELD);
      const first = await club.press(TOM_RENUMBERED);
      const q = asked(first, 2, "a new number");
      club.signIn();
      // Another desk corrects his handicap in Members.
      expect(await roster.updateMember(tom.id, { name: TOM, handicap: 9.0, handicapType: "18", memberNumber: "101" })).toEqual({ ok: true });
      const r = await club.answer(TOM_RENUMBERED, first, [{ row: 2, asked: q.asked, choice: { member: tom.id } }]);
      stored(await club.people(), [`${TOM}, -, 101, -, 9`], "an answer to a question that has changed is not saved");
      const again = asked(r, 2, "his question, as it now stands");
      expect.soft(again.asked, "ASKED: the question came back with the old digest").not.toBe(q.asked);
      expect.soft(read(r), "SAID: she is not told he changed while she was answering").toMatch(/changed while you were answering/i);
    }));

  it("[s07] a namesake added between the question and her answer: nothing saved for the name", () =>
    withClub(async (club) => {
      const tom = await club.hold(TOM_HELD);
      const first = await club.press(TOM_RENUMBERED);
      const q = asked(first, 2, "a new number");
      // Another door (an entry, a second desk) adds a Tom of its own.
      await club.hold({ name: TOM, memberNumber: "300", handicap: 20.0 });
      await club.answer(TOM_RENUMBERED, first, [{ row: 2, asked: q.asked, choice: { member: tom.id } }]);
      stored(await club.people(), [TOM_AS_HELD, `${TOM}, -, 300, -, 20`], "the digest covers every member of the name, not only the one she chose");
    }));

  for (const order of ["'somebody new' first", "'the same person' first", "both at once"] as const) {
    it(`[s08] two desks answer the one question two ways, ${order}: exactly one answer is saved, and never both`, () =>
      withClub(async (club) => {
        const tom = await club.hold(TOM_HELD);
        const first = await club.press(TOM_RENUMBERED);
        const q = asked(first, 2, "a new number");
        const asNew: Reply[] = [{ row: 2, asked: q.asked, choice: "new" }];
        const asHim: Reply[] = [{ row: 2, asked: q.asked, choice: { member: tom.id } }];
        if (order === "both at once") {
          await Promise.allSettled([club.answer(TOM_RENUMBERED, first, asNew), club.answer(TOM_RENUMBERED, first, asHim)]);
        } else {
          const [a, b] = order === "'somebody new' first" ? [asNew, asHim] : [asHim, asNew];
          await club.answer(TOM_RENUMBERED, first, a);
          await club.answer(TOM_RENUMBERED, first, b);
        }
        const got = await club.people();
        const newSaved = [TOM_AS_HELD, `${TOM}, -, 205, -, 8.5`].sort();
        const himSaved = [`${TOM}, -, 205, -, 8.5`];
        const one = JSON.stringify(got) === JSON.stringify(newSaved) || JSON.stringify(got) === JSON.stringify(himSaved);
        expect(one, `STORED: ${JSON.stringify(got)} is neither answer alone (the first Tom must never take the new man's figures)`).toBe(true);
        if (order === "'somebody new' first") stored(got, newSaved, "the first answer stands");
        if (order === "'the same person' first") stored(got, himSaved, "the first answer stands");
      }));
  }

  it("[s09] a choice the server did not work out is refused as changed: another club's member, a member of another name, a row not offered", () =>
    withClub(async (club) => {
      await club.hold(TOM_HELD);
      const ann = await club.hold({ name: ANN, email: at("ann"), handicap: 10.0 });
      const elsewhere = await prisma.organization.create({ data: { name: `${MARK}${randomUUID().slice(0, 8)} other`, kind: "club" } });
      try {
        const theirs = await prisma.member.create({ data: { organizationId: elsewhere.id, name: TOM, memberNumber: "777", handicap: 30.0 } });
        const first = await club.press(TOM_RENUMBERED);
        const q = asked(first, 2, "a new number");
        for (const choice of [{ member: theirs.id }, { member: ann.id }, { sameAsRow: 9 }] as Choice[]) {
          await club.answer(TOM_RENUMBERED, first, [{ row: 2, asked: q.asked, choice }]);
        }
        stored(await club.people(), [TOM_AS_HELD, `${ANN}, ${at("ann")}, -, -, 10`], "a choice not offered changes nobody");
        const other = await prisma.member.findMany({ where: { organizationId: elsewhere.id }, select: { memberNumber: true, handicap: true } });
        expect(other, "STORED: another club's member was written").toEqual([{ memberNumber: "777", handicap: 30 }]);
      } finally {
        await prisma.organization.deleteMany({ where: { id: elsewhere.id } });
      }
    }));

  it("[s10] a digest of the right shape that is not the question's: nothing saved for the name, and the question again", () =>
    withClub(async (club) => {
      const tom = await club.hold(TOM_HELD);
      const first = await club.press(TOM_RENUMBERED);
      const q = asked(first, 2, "a new number");
      const last = q.asked.slice(-1);
      const forged = `${q.asked.slice(0, -1)}${last === "a" ? "b" : "a"}`;
      const r = await club.answer(TOM_RENUMBERED, first, [{ row: 2, asked: forged, choice: { member: tom.id } }]);
      stored(await club.people(), [TOM_AS_HELD], "a digest is a check for change: a wrong one saves nothing");
      asked(r, 2, "the question as it stands");
    }));
});

describe("3. what she sent back is checked whole before anything is saved", () => {
  // Each with a sure row too (Ann's handicap): a refused answer saves NOTHING, not even that.
  const CSV = file([
    { name: TOM, number: "205", handicap: "8.5" },
    { name: ANN, email: at("ann"), handicap: "10.4" },
  ]);
  const shapes: [string, (q: Question, tomId: string) => unknown][] = [
    ["renumbered is not a true or false", (q, id) => ({ renumbered: "yes", rows: [{ row: 2, asked: q.asked, choice: { member: id } }] })],
    ["rows is not a list", (q) => ({ renumbered: false, rows: { row: 2, asked: q.asked, choice: "new" } })],
    ["a row that is not a whole number", (q) => ({ renumbered: false, rows: [{ row: 2.5, asked: q.asked, choice: "new" }] })],
    ["one row answered twice", (q, id) => ({ renumbered: false, rows: [{ row: 2, asked: q.asked, choice: "new" }, { row: 2, asked: q.asked, choice: { member: id } }] })],
    ["a row the file does not have", (q) => ({ renumbered: false, rows: [{ row: 99, asked: q.asked, choice: "new" }] })],
    ["more answers than the file has rows", (q) => ({ renumbered: false, rows: [2, 3, 4].map((row) => ({ row, asked: q.asked, choice: "leave" })) })],
    ["a digest of another length", () => ({ renumbered: false, rows: [{ row: 2, asked: "abc", choice: "new" }] })],
    ["a choice that is not one of the kinds", (q) => ({ renumbered: false, rows: [{ row: 2, asked: q.asked, choice: "maybe" }] })],
    ["a choice with a key it should not have", (q, id) => ({ renumbered: false, rows: [{ row: 2, asked: q.asked, choice: { member: id, handicap: 1 } }] })],
    ["a member id far too long", (q, id) => ({ renumbered: false, rows: [{ row: 2, asked: q.asked, choice: { member: id.repeat(40) } }] })],
  ];
  for (const [what, make] of shapes) {
    it(`[s11] refused whole, in words, and nothing saved: ${what}`, () =>
      withClub(async (club) => {
        const tom = await club.hold(TOM_HELD);
        await club.hold({ name: ANN, email: at("ann"), handicap: 10.0 });
        // The question is made in a club of its own, so this club has seen no press before the bad answer.
        const found: Question[] = [];
        await withClub(async (twin) => {
          await twin.hold(TOM_HELD);
          found.push(...questionsIn(await twin.press(TOM_RENUMBERED)).filter((x) => x.row === 2));
        });
        const [q] = found;
        expect(q, "CONTROL: no question to copy the shape of").toBeDefined();
        const before = await club.people();
        const r = await club.press(CSV, make(q, tom.id));
        stored(await club.people(), before, `a payload with ${what} saves nothing, the sure row included`);
        expect.soft(r.error ?? "", "SAID: the refusal is not said in words").not.toBe("");
      }));
  }

  it("[s12] all open rows of one name are answered together, or nothing is saved for it (D)", () =>
    withClub(async (club) => {
      const t1 = await club.hold({ name: TOM, email: at("tom"), memberNumber: "101", handicap: 12.4 });
      await club.hold({ name: TOM, handicap: 14.0 });
      const csv = file([
        { name: TOM, number: "101", handicap: "12.6" },
        { name: TOM, email: at("tom"), handicap: "12.8" },
      ]);
      const first = await club.press(csv);
      const [q2, q3] = [asked(first, 2, "D, by his number"), asked(first, 3, "D, by his email")];
      const before = await club.people();
      const half = await club.answer(csv, first, [{ row: 2, asked: q2.asked, choice: { member: t1.id } }]);
      stored(await club.people(), before, "one row of the name answered saves nothing for the name");
      expect(questionsIn(half).map((q) => q.row).sort(), "ASKED: both rows are asked again").toEqual([2, 3]);
      await club.answer(csv, first, [
        { row: 2, asked: q2.asked, choice: { member: t1.id } },
        { row: 3, asked: q3.asked, choice: "leave" },
      ]);
      stored(await club.people(), [`${TOM}, ${at("tom")}, 101, -, 12.6`, `${TOM}, -, -, -, 14`], "both answered: saved together");
    }));

  it("[s13] two rows given to one member are refused, and nothing is saved for the name", () =>
    withClub(async (club) => {
      const t1 = await club.hold({ name: TOM, email: at("tom"), memberNumber: "101", handicap: 12.4 });
      await club.hold({ name: TOM, handicap: 14.0 });
      const csv = file([
        { name: TOM, number: "101", handicap: "12.6" },
        { name: TOM, email: at("tom"), handicap: "12.8" },
      ]);
      const first = await club.press(csv);
      const [q2, q3] = [asked(first, 2, "D"), asked(first, 3, "D")];
      const before = await club.people();
      await club.answer(csv, first, [
        { row: 2, asked: q2.asked, choice: { member: t1.id } },
        { row: 3, asked: q3.asked, choice: { member: t1.id } },
      ]);
      stored(await club.people(), before, "two rows on one member");
    }));

  it("[s14] 'they are two people' saves nothing, and each row is asked again by itself (QA 3.4)", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("tom"), memberNumber: "101", ghin: "7001", handicap: 12.4 });
      await club.hold({ name: TOM, memberNumber: "102", handicap: 14.0 });
      const csv = file([
        { name: TOM, email: at("tom"), number: "101", ghin: "7001", handicap: "12.4" },
        { name: TOM, number: "102", ghin: "7001", handicap: "14.1" },
      ]);
      const first = await club.press(csv);
      const [q2, q3] = [asked(first, 2, "F, one ID on two rows"), asked(first, 3, "F, one ID on two rows")];
      expect.soft(offersWord(q2, "two-people") && offersWord(q3, "two-people"), "ASKED: 'they are two people' is not offered").toBe(true);
      const before = await club.people();
      const r = await club.answer(csv, first, [
        { row: 2, asked: q2.asked, choice: "two-people" },
        { row: 3, asked: q3.asked, choice: "two-people" },
      ]);
      stored(await club.people(), before, "an answer that leads to a question saves nothing");
      const after = questionsIn(r);
      expect(after.map((q) => q.row).sort(), "ASKED: each row again").toEqual([2, 3]);
      expect.soft(after.some((q) => offersWord(q, "two-people")), "ASKED: the rows are asked by themselves, the shared ID set aside").toBe(false);
    }));

  it("[s15] 'the same person as row 3' keeps one person; nothing remembers it, so the same file asks again", () =>
    withClub(async (club) => {
      const csv = file([
        { name: TOM, email: at("tom"), handicap: "8.2" },
        { name: TOM, email: at("tom"), handicap: "21.4" },
      ]);
      const first = await club.press(csv);
      const [q2, q3] = [asked(first, 2, "S05, one email far apart"), asked(first, 3, "S05, one email far apart")];
      stored(await club.people(), [], "nobody is added while the name is asked");
      await club.answer(csv, first, [
        { row: 2, asked: q2.asked, choice: { sameAsRow: 3 } },
        { row: 3, asked: q3.asked, choice: "new" },
      ]);
      stored(await club.people(), [`${TOM}, ${at("tom")}, -, -, 21.4`], "one person, with row 3's figures");
      asked(await club.press(csv), 2, "the same file again: one email, 8.2 against 21.4 held");
    }));
});

describe("4. a whole club, and the limits", () => {
  it("[s16] 200 renumbered: nothing changes until 'Yes'; 'Yes' saves each, except one changed meanwhile and the three moved by 5.1", () =>
    withClub(async (club) => {
      const moved = new Set([7, 70, 170]);
      const names = Array.from({ length: 200 }, (_, k) => `zz-Imp${k} Quillon`);
      await prisma.member.createMany({
        data: names.map((name, k) => ({ organizationId: club.id, name, memberNumber: String(1000 + k), handicap: 8 + (k % 25), handicapSource: "manual" })),
      });
      const csv = file(names.map((name, k) => ({ name, number: String(5000 + k), handicap: (8 + (k % 25) + (moved.has(k) ? 5.1 : 0.1)).toFixed(1) })));
      const first = await club.press(csv);
      const qs = questionsIn(first);
      expect.soft(await prisma.member.count({ where: { organizationId: club.id, memberNumber: { startsWith: "5" } } }), "STORED: renumbered before her answer").toBe(0);
      expect(qs.length, "ASKED: one question for each of the 200 rows").toBe(200);
      const list = qs.filter((q) => q.inList === true);
      expect.soft(list.map((q) => q.row - 2).filter((k) => moved.has(k)), "ASKED: a move of 5.1 is in the list question").toEqual([]);
      expect.soft(list.length, "ASKED: the list question holds the 197").toBe(197);

      // One of them is corrected at another desk while she reads.
      const changed = await prisma.member.findFirstOrThrow({ where: { organizationId: club.id, name: names[3] } });
      await prisma.member.update({ where: { id: changed.id }, data: { handicap: 30 } });
      const ids = new Map((await prisma.member.findMany({ where: { organizationId: club.id } })).map((m) => [m.name, m.id]));
      const yes = list.map((q) => ({ row: q.row, asked: q.asked, choice: { member: ids.get(names[q.row - 2]) ?? "" } }));
      const r = await club.answer(csv, first, yes);
      expect.soft(await prisma.member.count({ where: { organizationId: club.id } }), "STORED: nobody is added by 'Yes'").toBe(200);
      expect.soft(await prisma.member.count({ where: { organizationId: club.id, memberNumber: { startsWith: "5" } } }), "STORED: 'Yes' saves the 196 unchanged").toBe(196);
      expect.soft((await prisma.member.findUniqueOrThrow({ where: { id: changed.id } })).memberNumber, "STORED: the one changed meanwhile").toBe("1003");
      expect.soft(questionsIn(r).map((q) => q.row - 2).sort((a, b) => a - b), "ASKED: still open: the changed one and the three moved").toEqual([3, 7, 70, 170]);
    }));

  it("[s17] a file of more than 5,000 rows is refused in words, and nothing is saved", () =>
    withClub(async (club) => {
      const csv = file(Array.from({ length: 5001 }, (_, k) => ({ name: `zz-Imp${k} Quillon`, handicap: "10.0" })));
      const r = await club.press(csv);
      expect.soft(await prisma.member.count({ where: { organizationId: club.id } }), "STORED: a file over the limit").toBe(0);
      expect.soft(r.error ?? "", "SAID: the refusal is not said in words").not.toBe("");
    }));

  it("[s19] a phone replaced by her answer clears the agreement to texts; a phone kept keeps it", () =>
    withClub(async (club) => {
      const tom = await club.hold({ ...TOM_HELD, phone: "5550101", smsOptIn: true });
      await club.hold({ name: ANN, email: at("ann"), handicap: 10.0, phone: "5550102", smsOptIn: true });
      const csv = file([
        { name: TOM, number: "205", handicap: "8.5", phone: "5550199" },
        { name: ANN, email: at("ann"), handicap: "10.4", phone: "5550102" },
      ]);
      const first = await club.press(csv);
      const q = asked(first, 2, "a new number");
      await club.answer(csv, first, [{ row: 2, asked: q.asked, choice: { member: tom.id } }]);
      const rows = await prisma.member.findMany({ where: { organizationId: club.id }, select: { name: true, phone: true, smsOptIn: true }, orderBy: { name: "asc" } });
      expect(rows, "STORED: the agreement belongs to the number it was given for").toEqual([
        { name: ANN, phone: "5550102", smsOptIn: true },
        { name: TOM, phone: "5550199", smsOptIn: false },
      ]);
    }));
});
