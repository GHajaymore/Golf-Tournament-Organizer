import "dotenv/config";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { GUEST } from "@/lib/domain/entry-standing";

/**
 * THE CLUB'S MEMBER FILE, AND TWO PEOPLE OF ONE NAME (20 Dec 2026).
 *
 * Written before the fix, by somebody who is not building it. On main a row with no email is matched by its name
 * alone, so a father and son of one name become one member, the second line's handicap replaces the first, and the
 * secretary reads only "1 updated". Somebody is lost, and somebody plays off the wrong handicap.
 *
 * What every row holds the import to, as a club secretary means it:
 *   1. nobody in the file is lost, and nobody already held is written over by somebody else's line;
 *   2. a file brought in again doubles nobody, and a corrected handicap lands on its owner;
 *   3. where the file cannot say who is who, nothing is guessed and the people are NAMED in the answer.
 *
 * "Named" is read where she reads it: the answer is drawn by the screens' own `ImportSummary`, and the name must be in
 * it. So the shape of the answer is the builder's, and the words are not pinned beyond the name.
 *
 * Each file also carries an ordinary member, the CONTROL: alone of that name, stored once, with their own index. A row
 * red on its control says the import itself is broken, not the rule under test. "chosen" in a title marks an answer that
 * was a product choice, confirmed by QA on 20 Dec 2026. QA's test for each: no person lost, nobody's handicap put on
 * another person, and an ordinary yearly file updates everybody without pages of notices.
 *
 *   npx vitest run --config vitest.audit.config.ts two-people-of-one-name
 */

const prisma = new PrismaClient();

const auth = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", () => ({ getSession: async () => auth.session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { importCsvMembers, updateMember } = await import("@/app/actions/roster");
const { ImportSummary } = await import("@/components/RosterClient");
const { ImportQuestions } = await import("@/components/ImportQuestions");
type Answer = Awaited<ReturnType<typeof importCsvMembers>>;
type Question = NonNullable<Answer["questions"]>[number];
type Choice = Question["couldBe"][number];
/** Her answer naming the one member the question offers. */
const theMember = (q: Question): Choice => q.couldBe.find((c) => typeof c === "object" && "member" in c) ?? "new";

/** On every club this file makes. One mark for every run, so a run that dies is cleared up by the next one. */
const MARK = "zz-import-names-";

afterAll(async () => {
  await prisma.event.deleteMany({ where: { organization: { name: { startsWith: MARK } } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.$disconnect();
});

const TOM = "zz-Tom Hale";
const MARY = "zz-Mary Hale";
const ANN = "zz-Ann Doyle";
const CY = "zz-Cy Poole";
const ROB = "zz-Rob Hale";
const BEN = "zz-Ben Cole";
const at = (who: string) => `zz-${who}@example.invalid`;
const CONTROL = { name: "zz-Con Trol", email: at("control"), handicap: "17.3" };

/** The columns of a file, by the heading a club's own export gives them. */
const HEADINGS = {
  name: "Name",
  email: "Email",
  handicap: "Handicap",
  holes: "9/18",
  number: "Member number",
  ghin: "Handicap ID",
} as const;
type Column = keyof typeof HEADINGS;
type Line = Partial<Record<Column, string>> & { name: string };

/** A file with these columns and these lines, the control last. */
function file(columns: readonly Column[], lines: Line[]): string {
  const all: Line[] = [...lines, CONTROL];
  const rows = [columns.map((c): string => HEADINGS[c]), ...all.map((l) => columns.map((c) => l[c] ?? ""))];
  return `${rows.map((r) => r.join(",")).join("\n")}\n`;
}

interface Held {
  name: string;
  email?: string;
  handicap: number;
  status?: "active" | "inactive";
  memberNumber?: string;
  ghin?: string;
}

class Club {
  constructor(
    readonly id: string,
    readonly eventId: string,
  ) {}

  hold(m: Held) {
    return prisma.member.create({ data: { organizationId: this.id, handicapSource: "manual", ...m } });
  }

  private signIn() {
    auth.session = { eventId: this.eventId, role: "admin", viewRole: "admin", email: at("secretary"), name: "zz-Secretary" };
  }

  /** One press of Import, by this club's secretary. */
  bringIn(csv: string): Promise<Answer> {
    this.signIn();
    return importCsvMembers(csv);
  }

  /** Her answers to the questions a press asked, sent with the same file, as the screens send them (design of 22 Dec). */
  answer(csv: string, r: Answer, pick: (q: Question) => Choice): Promise<Answer> {
    this.signIn();
    const rows = (r.questions ?? []).map((q) => ({ row: q.row, asked: q.asked, choice: pick(q) }));
    return importCsvMembers(csv, { renumbered: r.renumbered ?? false, rows });
  }

  /** She opens one member in Members, puts an email or a member number on them, and saves. */
  async putOn(m: { id: string; name: string; handicap: number }, what: { email?: string; memberNumber?: string }) {
    this.signIn();
    const saved = await updateMember(m.id, { name: m.name, handicap: m.handicap, handicapType: "18", ...what });
    expect(saved, "CONTROL: the member's own form did not save").toEqual({ ok: true });
  }

  /** Everybody on the roster but the control, one line each, in an order that does not depend on the database's. */
  async people(...also: ("name" | "email" | "memberNumber" | "ghin" | "status")[]): Promise<string[]> {
    const rows = await prisma.member.findMany({ where: { organizationId: this.id, name: { not: CONTROL.name } } });
    const index = (m: (typeof rows)[number]) =>
      m.handicapSource === "none" ? "no index" : `${m.handicap}${m.handicapType === "9" ? " over nine" : ""}`;
    return rows.map((m) => [index(m), ...also.map((f) => m[f] || `no ${f}`)].join(", ")).sort();
  }

  async controlIsWhole() {
    const rows = await prisma.member.findMany({
      where: { organizationId: this.id, name: CONTROL.name },
      select: { handicap: true, status: true },
    });
    expect
      .soft(rows, "CONTROL: the ordinary member in the same file is not stored once with their own index")
      .toEqual([{ handicap: 17.3, status: "active" }]);
  }
}

/** A throwaway club with one tournament, gone again whatever the body does. */
async function withClub(body: (club: Club) => Promise<void>): Promise<void> {
  const mark = `${MARK}${randomUUID().slice(0, 8)}`;
  const org = await prisma.organization.create({
    data: { name: `${mark} club`, kind: "club", subscription: { create: { plan: "free", planTermsApply: true } } },
  });
  try {
    const event = await prisma.event.create({
      data: {
        organizationId: org.id,
        name: `${mark} medal`,
        dates: "", course: "", city: "", address: "", regDeadline: "",
        shareToken: `${mark}-share`,
      },
    });
    await body(new Club(org.id, event.id));
  } finally {
    auth.session = null;
    await prisma.event.deleteMany({ where: { organizationId: org.id } });
    await prisma.organization.deleteMany({ where: { id: org.id } });
  }
}

const fold = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** What the secretary reads after the press, before pressing anything else: a closed list is its heading only. */
// Since the import asks (design of 22 Dec), a row it cannot place is a QUESTION drawn inside the answer, as the three
// screens draw it (`MemberImportAnswer`): that is where she reads the name now, so it is read there too.
const read = (r: Answer) =>
  renderToStaticMarkup(
    createElement(
      ImportSummary,
      { result: r, onDismiss: () => {}, onLeave: () => {} },
      r.questions?.length ? createElement(ImportQuestions, { questions: r.questions, pending: false, onAnswer: () => {} }) : null,
    ),
  )
    .replace(/<details\b(?![^>]*\sopen\b)[^>]*>([\s\S]*?)<\/details>/g, (_, inner: string) => inner.match(/<summary\b[\s\S]*?<\/summary>/)?.[0] ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const says = (r: Answer, name: string) => fold(read(r)).includes(fold(name));

function stored(got: string[], want: string[], why: string) {
  expect.soft(got, `STORED: ${why}`).toEqual([...want].sort());
}

function named(r: Answer, ...names: string[]) {
  for (const n of names) expect.soft(says(r, n), `SAID: the answer does not name ${n}. It says: "${read(r)}"`).toBe(true);
}

/** An ordinary line: her eye is not sent to anybody. */
function notNamed(r: Answer, ...names: string[]) {
  const seen = names.filter((n) => says(r, n));
  expect.soft(seen.slice(0, 5), `SAID: ${seen.length} named with nothing to look at. It says: "${read(r).slice(0, 400)}"`).toEqual([]);
}

/**
 * SINCE THE IMPORT ASKS (design of 22 Dec 2026, and QA's and the product's rulings on it): a row it cannot place comes
 * back as a QUESTION, by its spreadsheet row (the heading is row 1), and nothing about that name is changed until she
 * answers. Rows here that once saved a guess, or saved and named, are asked first and then answered the way the row
 * used to end, so the end is still held to.
 */
function asked(r: Answer, rows: number[], why: string) {
  const got = (r.questions ?? []).map((q) => q.row).sort((a, b) => a - b);
  expect.soft(got, `ASKED: ${why}`).toEqual([...rows].sort((a, b) => a - b));
}

/** A long list compared by its size and the first few that differ, so a red row can be read. */
function storedAll(got: string[], want: string[], why: string) {
  const [held, due] = [new Set(got), new Set(want)];
  expect
    .soft(
      { members: got.length, missing: want.filter((w) => !held.has(w)).slice(0, 5), notDue: got.filter((g) => !due.has(g)).slice(0, 5) },
      `STORED: ${why}`,
    )
    .toEqual({ members: want.length, missing: [], notDue: [] });
}

const ONE_FILE = "two people in one file are not two members, each with their own index";

describe("1. two people of one name in ONE file, nobody held yet", () => {
  it("[S01] no email on either: two members, and the name is said", () =>
    withClub(async (club) => {
      const r = await club.bringIn(file(["name", "email", "handicap"], [{ name: TOM, handicap: "8.2" }, { name: TOM, handicap: "21.4" }]));
      stored(await club.people(), ["8.2", "21.4"], ONE_FILE);
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[S02] an email on the first only: the second line does not land on the first", () =>
    withClub(async (club) => {
      const r = await club.bringIn(
        file(["name", "email", "handicap"], [{ name: TOM, email: at("tom"), handicap: "8.2" }, { name: TOM, handicap: "21.4" }]),
      );
      stored(await club.people("email"), [`8.2, ${at("tom")}`, "21.4, no email"], ONE_FILE);
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[S03] an email on the second only: the same two members, and the name is said", () =>
    withClub(async (club) => {
      const r = await club.bringIn(
        file(["name", "email", "handicap"], [{ name: TOM, handicap: "21.4" }, { name: TOM, email: at("tom"), handicap: "8.2" }]),
      );
      stored(await club.people("email"), [`8.2, ${at("tom")}`, "21.4, no email"], ONE_FILE);
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[S04] an email each, and different: two members", () =>
    withClub(async (club) => {
      await club.bringIn(
        file(["name", "email", "handicap"], [
          { name: TOM, email: at("tom"), handicap: "8.2" },
          { name: TOM, email: at("tom-junior"), handicap: "21.4" },
        ]),
      );
      stored(await club.people("email"), [`8.2, ${at("tom")}`, `21.4, ${at("tom-junior")}`], ONE_FILE);
      await club.controlIsWhole();
    }));

  it("[S05 chosen] one name and one email on both lines: one member, the later line is kept, and the name is said", () =>
    withClub(async (club) => {
      const csv = file(["name", "email", "handicap"], [
        { name: TOM, email: at("tom"), handicap: "8.2" },
        { name: TOM, email: at("tom"), handicap: "21.4" },
      ]);
      // QA's S05 (22 Dec): one email on two lines more than 5.0 apart may be a son over his father, so both rows are asked
      // and nobody is added until she answers. "The same person as row 3" ends it as it always did.
      const first = await club.bringIn(csv);
      stored(await club.people("email"), [], "before her answer, one of two far-apart lines on one email was saved");
      asked(first, [2, 3], "one email on two lines 13.2 apart is not asked");
      named(first, TOM);
      // The figure she keeps is shown in the question, before she chooses it ("Row 3 is used: handicap 21.4").
      expect
        .soft((first.questions ?? []).find((q) => q.row === 3)?.says.handicap, "ASKED: the question does not carry row 3's figure")
        .toBe("21.4");
      await club.answer(csv, first, (q) => (q.row === 2 ? { sameAsRow: 3 } : "new"));
      stored(await club.people("email"), [`21.4, ${at("tom")}`], "one name on one email is not one member with the later line's index");
      await club.controlIsWhole();
    }));

  it("[S06 chosen] one name and one email, but a member number each: two members, the second without the email", () =>
    withClub(async (club) => {
      const r = await club.bringIn(
        file(["name", "email", "number", "handicap"], [
          { name: TOM, email: at("family"), number: "101", handicap: "8.2" },
          { name: TOM, email: at("family"), number: "102", handicap: "21.4" },
        ]),
      );
      stored(await club.people("email", "memberNumber"), [`8.2, ${at("family")}, 101`, "21.4, no email, 102"], ONE_FILE);
      named(r, TOM);
      await club.controlIsWhole();
    }));

  for (const [id, what, first, second] of [
    ["S07", "capitals", TOM, "ZZ-TOM HALE"],
    ["S08", "a double space", TOM, "zz-Tom  Hale"],
    ["S09", "accents", "zz-José Núñez", "zz-Jose Nunez"],
  ] as const) {
    it(`[${id}] names that differ only in ${what}: two members, and the name is said`, () =>
      withClub(async (club) => {
        const r = await club.bringIn(file(["name", "handicap"], [{ name: first, handicap: "8.2" }, { name: second, handicap: "21.4" }]));
        stored(await club.people(), ["8.2", "21.4"], ONE_FILE);
        named(r, first);
        await club.controlIsWhole();
      }));
  }

  it("[S10] a member number each: two members, each with their own number", () =>
    withClub(async (club) => {
      await club.bringIn(
        file(["name", "number", "handicap"], [{ name: TOM, number: "101", handicap: "8.2" }, { name: TOM, number: "102", handicap: "21.4" }]),
      );
      stored(await club.people("memberNumber"), ["8.2, 101", "21.4, 102"], ONE_FILE);
      await club.controlIsWhole();
    }));

  it("[S11] a member number on one only: two members, and the name is said", () =>
    withClub(async (club) => {
      const r = await club.bringIn(
        file(["name", "number", "handicap"], [{ name: TOM, number: "101", handicap: "8.2" }, { name: TOM, handicap: "21.4" }]),
      );
      stored(await club.people("memberNumber"), ["8.2, 101", "21.4, no memberNumber"], ONE_FILE);
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[S12] a handicap ID each: two members, each with their own", () =>
    withClub(async (club) => {
      await club.bringIn(
        file(["name", "ghin", "handicap"], [{ name: TOM, ghin: "zz-id-1", handicap: "8.2" }, { name: TOM, ghin: "zz-id-2", handicap: "21.4" }]),
      );
      stored(await club.people("ghin"), ["8.2, zz-id-1", "21.4, zz-id-2"], ONE_FILE);
      await club.controlIsWhole();
    }));

  it("[S13 chosen] one family member number on both: two members, and the name is said", () =>
    withClub(async (club) => {
      const r = await club.bringIn(
        file(["name", "number", "handicap"], [{ name: TOM, number: "101", handicap: "8.2" }, { name: TOM, number: "101", handicap: "21.4" }]),
      );
      stored(await club.people("memberNumber"), ["8.2, 101", "21.4, 101"], ONE_FILE);
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[S14] the second has no handicap: two members, one of them with no index", () =>
    withClub(async (club) => {
      const r = await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "8.2" }, { name: TOM }]));
      stored(await club.people(), ["8.2", "no index"], ONE_FILE);
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[S15] a nine-hole index and an eighteen-hole one: two members, each index of its own kind", () =>
    withClub(async (club) => {
      const r = await club.bringIn(
        file(["name", "handicap", "holes"], [{ name: TOM, handicap: "6.8", holes: "9" }, { name: TOM, handicap: "14.2", holes: "18" }]),
      );
      stored(await club.people(), ["6.8 over nine", "14.2"], ONE_FILE);
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[S16 chosen] the same line twice, nothing different: one member, and the name is said", () =>
    withClub(async (club) => {
      const r = await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "8.2" }, { name: TOM, handicap: "8.2" }]));
      stored(await club.people(), ["8.2"], "a line repeated word for word is not one member");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[S17] three of one name: three members", () =>
    withClub(async (club) => {
      const r = await club.bringIn(
        file(["name", "email", "handicap"], [
          { name: TOM, handicap: "8.2" },
          { name: TOM, email: at("tom"), handicap: "12.6" },
          { name: TOM, handicap: "21.4" },
        ]),
      );
      stored(await club.people("email"), ["8.2, no email", `12.6, ${at("tom")}`, "21.4, no email"], ONE_FILE);
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[S18 chosen] two names on one family email: two members, the first keeps the email, the second is said", () =>
    withClub(async (club) => {
      const r = await club.bringIn(
        file(["name", "email", "handicap"], [
          { name: TOM, email: at("family"), handicap: "8.2" },
          { name: MARY, email: at("family"), handicap: "30.1" },
        ]),
      );
      stored(
        await club.people("name", "email"),
        [`8.2, ${TOM}, ${at("family")}`, `30.1, ${MARY}, no email`],
        "a shared family email lost somebody, or renamed them",
      );
      named(r, MARY);
      await club.controlIsWhole();
    }));

  it("[S19] an ordinary file names nobody: a name in the answer means a name to look at", () =>
    withClub(async (club) => {
      const r = await club.bringIn(file(["name", "email", "handicap"], [{ name: TOM, handicap: "8.2" }, { name: MARY, handicap: "30.1" }]));
      stored(await club.people("name"), [`8.2, ${TOM}`, `30.1, ${MARY}`], "two names are not two members");
      for (const n of [TOM, MARY, CONTROL.name]) {
        expect.soft(says(r, n), `SAID: an ordinary import names ${n}: "${read(r)}"`).toBe(false);
      }
      await club.controlIsWhole();
    }));
});

describe("2. the file is brought in AGAIN", () => {
  it("[A01] the answer was lost and the same file is pressed again: two members still, and nothing is called added or updated", () =>
    withClub(async (club) => {
      const csv = file(["name", "email", "handicap"], [{ name: TOM, handicap: "8.2" }, { name: TOM, handicap: "21.4" }]);
      await club.bringIn(csv);
      const again = await club.bringIn(csv);
      stored(await club.people(), ["8.2", "21.4"], "the same file twice is not the same two members");
      expect
        .soft({ imported: again.imported, updated: again.updated }, "SAID: the second press changed nothing and says it did")
        .toEqual({ imported: 0, updated: 0 });
      await club.controlIsWhole();
    }));

  it("[A02 chosen] corrected handicaps, two held, nothing to tell them apart: neither is changed, and the name is said", () =>
    withClub(async (club) => {
      // 12.0 went to 14.0 and 14.0 went to 15.1. Pairing the two 14.0s, which looks safe, gives both men the wrong figure.
      await club.hold({ name: TOM, handicap: 12 });
      await club.hold({ name: TOM, handicap: 14 });
      const r = await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "14.0" }, { name: TOM, handicap: "15.1" }]));
      stored(await club.people(), ["12", "14"], "somebody was given an index by guesswork");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  const told: [string, string, "memberNumber" | "ghin", (v: string) => Partial<Held>, Column, (v: string) => Partial<Line>][] = [
    ["A03", "member number", "memberNumber", (v) => ({ memberNumber: v }), "number", (v) => ({ number: v })],
    ["A04", "handicap ID", "ghin", (v) => ({ ghin: v }), "ghin", (v) => ({ ghin: v })],
  ];
  for (const [id, what, field, held, column, line] of told) {
    it(`[${id}] corrected handicaps with a ${what} each, in another order: each lands on its owner`, () =>
      withClub(async (club) => {
        await club.hold({ name: TOM, handicap: 8.2, ...held("zz-1") });
        await club.hold({ name: TOM, handicap: 21.4, ...held("zz-2") });
        const r = await club.bringIn(
          file(["name", column, "handicap"], [
            { ...line("zz-2"), name: TOM, handicap: "20.9" },
            { ...line("zz-1"), name: TOM, handicap: "8.0" },
          ]),
        );
        stored(await club.people(field), ["8, zz-1", "20.9, zz-2"], `a corrected index did not land on the member with that ${what}`);
        expect
          .soft({ imported: r.imported, updated: r.updated }, "SAID: one was added (the control) and two were updated")
          .toEqual({ imported: 1, updated: 2 });
        await club.controlIsWhole();
      }));
  }

  it("[A05] corrected handicaps, one of the two with an email: each lands on its owner, whichever was stored first", () =>
    withClub(async (club) => {
      // Both orders, because the database promises none: on main the line with no email lands on whichever is read last.
      await club.hold({ name: TOM, email: at("tom"), handicap: 8.2 });
      await club.hold({ name: TOM, handicap: 21.4 });
      await club.hold({ name: ROB, handicap: 25.4 });
      await club.hold({ name: ROB, email: at("rob"), handicap: 5.2 });
      const csv = file(["name", "email", "handicap"], [
        { name: TOM, email: at("tom"), handicap: "8.0" },
        { name: TOM, handicap: "20.9" },
        { name: ROB, email: at("rob"), handicap: "5.0" },
        { name: ROB, handicap: "24.9" },
      ]);
      // Since the import asks (22 Dec): a line with nothing but the name fits both of its name as well, so it is asked and
      // its name's other line waits (promise 4: nobody changes from a row that fits another member as well). The product
      // ruling's 4d says "the one member left" here: the clash is QA's to settle. Her answer ends it as it always did.
      const first = await club.bringIn(csv);
      stored(
        await club.people("name", "email"),
        [`8.2, ${TOM}, ${at("tom")}`, `21.4, ${TOM}, no email`, `5.2, ${ROB}, ${at("rob")}`, `25.4, ${ROB}, no email`],
        "before her answer, a name with a question open was changed",
      );
      asked(first, [3, 5], "a line with only the name, beside a namesake's own line, is not asked");
      await club.answer(csv, first, theMember);
      stored(
        await club.people("name", "email"),
        [`8, ${TOM}, ${at("tom")}`, `20.9, ${TOM}, no email`, `5, ${ROB}, ${at("rob")}`, `24.9, ${ROB}, no email`],
        "a corrected index did not land on its owner",
      );
      await club.controlIsWhole();
    }));

  it("[A06] an ordinary file again with nothing changed says it changed nothing", () =>
    withClub(async (club) => {
      const csv = file(["name", "email", "handicap"], [{ name: TOM, email: at("tom"), handicap: "8.2" }, { name: MARY, handicap: "30.1" }]);
      await club.bringIn(csv);
      const again = await club.bringIn(csv);
      stored(await club.people("name"), [`8.2, ${TOM}`, `30.1, ${MARY}`], "the same file twice doubled somebody");
      expect
        .soft({ imported: again.imported, updated: again.updated, same: again.skippedDuplicates }, "SAID: nothing changed, and the answer says it did")
        .toEqual({ imported: 0, updated: 0, same: 3 });
      await club.controlIsWhole();
    }));

  for (const [id, what, spelled] of [
    ["A07", "without the accents", "zz-Jose Nunez"],
    ["A08", "with each accent as a separate character, which looks the same", "zz-José Núñez".normalize("NFD")],
    ["A09", "with a double space", "zz-José  Núñez"],
    ["A10", "in capitals", "ZZ-JOSÉ NÚÑEZ"],
  ] as const) {
    it(`[${id}] one member, spelled ${what} this month: their index is corrected and nobody is doubled`, () =>
      withClub(async (club) => {
        await club.hold({ name: "zz-José Núñez".normalize("NFC"), handicap: 12 });
        await club.bringIn(file(["name", "handicap"], [{ name: spelled, handicap: "11.0" }]));
        stored(await club.people(), ["11"], "one member became two, or kept last month's index");
        await club.controlIsWhole();
      }));
  }

  it("[A11] the shared family email again: named the first time, then nothing extra, and each gets their corrected index", () =>
    withClub(async (club) => {
      const month = (tom: string, mary: string) =>
        file(["name", "email", "handicap"], [
          { name: TOM, email: at("family"), handicap: tom },
          { name: MARY, email: at("family"), handicap: mary },
        ]);
      named(await club.bringIn(month("8.2", "30.1")), MARY);
      const same = await club.bringIn(month("8.2", "30.1"));
      notNamed(same, TOM, MARY);
      expect
        .soft({ imported: same.imported, updated: same.updated }, "SAID: the same file again changed nothing and says it did")
        .toEqual({ imported: 0, updated: 0 });
      notNamed(await club.bringIn(month("8.0", "29.7")), TOM, MARY);
      stored(
        await club.people("name", "email"),
        [`8, ${TOM}, ${at("family")}`, `29.7, ${MARY}, no email`],
        "a shared family email lost, doubled or renamed somebody",
      );
      await club.controlIsWhole();
    }));

  it("[A12] two people share a name, an email and a number, or a name and a number: next year's file changes neither, and they are named", () =>
    withClub(async (club) => {
      // The club keeps one holder of an email, so the second Tom is held without it (S06, S18).
      await club.hold({ name: TOM, email: at("family"), memberNumber: "101", handicap: 8.2 });
      await club.hold({ name: TOM, memberNumber: "101", handicap: 21.4 });
      await club.hold({ name: ROB, memberNumber: "102", handicap: 5.2 });
      await club.hold({ name: ROB, memberNumber: "102", handicap: 25.4 });
      const r = await club.bringIn(
        file(["name", "email", "number", "handicap"], [
          { name: TOM, email: at("family"), number: "101", handicap: "8.0" },
          { name: TOM, email: at("family"), number: "101", handicap: "20.9" },
          { name: ROB, number: "102", handicap: "5.0" },
          { name: ROB, number: "102", handicap: "24.9" },
        ]),
      );
      stored(
        await club.people("name", "email"),
        [`8.2, ${TOM}, ${at("family")}`, `21.4, ${TOM}, no email`, `5.2, ${ROB}, no email`, `25.4, ${ROB}, no email`],
        "a number two people share was taken to say which of them a line is",
      );
      named(r, TOM, ROB);
      await club.controlIsWhole();
    }));

  it("[A13] an apostrophe typed straight in one place and curly in the other: one person, either way round", () =>
    withClub(async (club) => {
      const [straight, curly] = ["'", "\u2019"];
      await club.hold({ name: `zz-Pat O${straight}Brien`, handicap: 12 });
      await club.hold({ name: `zz-Kit O${curly}Dowd`, handicap: 15 });
      await club.bringIn(
        file(["name", "handicap"], [
          { name: `zz-Pat O${curly}Brien`, handicap: "11.0" },
          { name: `zz-Kit O${straight}Dowd`, handicap: "14.5" },
        ]),
      );
      stored(await club.people(), ["11", "14.5"], "one member became two over an apostrophe, or kept last month's index");
      await club.controlIsWhole();
    }));
});

describe("3. the club already holds the name", () => {
  it("[H01] once, with no email: this month's handicap is theirs", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2 });
      await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "8.0" }]));
      stored(await club.people(), ["8"], "the monthly file did not update the one member of that name");
      await club.controlIsWhole();
    }));

  it("[H02] once, and the file has that line and another of the name: the held one is as it was, the other is added", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2 });
      const r = await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "8.2" }, { name: TOM, handicap: "21.4" }]));
      stored(await club.people(), ["8.2", "21.4"], "the second person of the name was written over the first");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[H03 chosen] once, and the file has two new figures: nothing is guessed, the held one is as it was, and the name is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2 });
      const r = await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "8.0" }, { name: TOM, handicap: "21.4" }]));
      stored(await club.people(), ["8.2"], "one of two lines was taken to be the held member by guesswork");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  const twice: [string, string, Partial<Held>, Column[]][] = [
    ["H04", "twice, with no email", {}, ["name", "email", "handicap"]],
    ["H05", "twice, one with an email, and the file has no email column", { email: at("tom") }, ["name", "handicap"]],
  ];
  for (const [id, what, first, columns] of twice) {
    it(`[${id} chosen] ${what}: one line changes neither, and the name is said`, () =>
      withClub(async (club) => {
        await club.hold({ name: TOM, handicap: 8.2, ...first });
        await club.hold({ name: TOM, handicap: 21.4 });
        const r = await club.bringIn(file(columns, [{ name: TOM, handicap: "12.0" }]));
        stored(await club.people(), ["8.2", "21.4"], "one line was given to one of two members by guesswork");
        named(r, TOM);
        await club.controlIsWhole();
      }));
  }

  it("[H06] twice, one of them inactive: one line is the active member's, the inactive one is left alone, and nothing extra is said", () =>
    withClub(async (club) => {
      // Both orders of storing, because the database promises none: on main the line lands on whichever is read last.
      await club.hold({ name: TOM, handicap: 8.2, status: "inactive" });
      await club.hold({ name: TOM, handicap: 12.6 });
      await club.hold({ name: ROB, handicap: 18.3 });
      await club.hold({ name: ROB, handicap: 9.1, status: "inactive" });
      const r = await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "12.0" }, { name: ROB, handicap: "18.0" }]));
      stored(
        await club.people("name", "status"),
        [`12, ${TOM}, active`, `8.2, ${TOM}, inactive`, `18, ${ROB}, active`, `9.1, ${ROB}, inactive`],
        "a lapsed member of the name stopped the active one being updated, or was written over",
      );
      notNamed(r, TOM, ROB);
      await club.controlIsWhole();
    }));

  it("[H06 limit] one active, one inactive, and TWO lines of the name: the inactive one counts, nothing is changed, and the name is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2, status: "inactive" });
      await club.hold({ name: TOM, handicap: 21.4 });
      const r = await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "12.0" }, { name: TOM, handicap: "20.9" }]));
      stored(await club.people("status"), ["8.2, inactive", "21.4, active"], "one of two lines was given to a member by guesswork");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[H07] once with an email, and the file has no email column: the monthly handicap sheet still updates them", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("tom"), handicap: 8.2 });
      await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "8.0" }]));
      stored(await club.people("email"), [`8, ${at("tom")}`], "the handicap sheet did not update the one member of that name, or lost their email");
      await club.controlIsWhole();
    }));

  it("[H08] once with an email, and the file's email cell is blank: updated, the email is kept, and nothing extra is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("tom"), handicap: 8.2 });
      const r = await club.bringIn(file(["name", "email", "handicap"], [{ name: TOM, handicap: "8.0" }]));
      stored(await club.people("email"), [`8, ${at("tom")}`], "a blank email cell stopped a member being updated, or took their email away");
      notNamed(r, TOM);
      await club.controlIsWhole();
    }));

  it("[H08 limit, number] a blank email cell, but another member number: the held one is as it was, and the other is added", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("tom"), memberNumber: "101", handicap: 8.2 });
      const csv = file(["name", "email", "number", "handicap"], [{ name: TOM, number: "205", handicap: "21.4" }]);
      // QA's changed rows (22 Dec): asked by itself, nothing changed or added first; "somebody new" ends it as it did.
      const first = await club.bringIn(csv);
      stored(await club.people("email", "memberNumber"), [`8.2, ${at("tom")}, 101`], "before her answer, the held one was changed or another added");
      asked(first, [2], "another member number and a far move is not asked");
      await club.answer(csv, first, () => "new");
      stored(
        await club.people("email", "memberNumber"),
        [`8.2, ${at("tom")}, 101`, "21.4, no email, 205"],
        "a member was written over by the line of another member number",
      );
      await club.controlIsWhole();
    }));

  it("[H08 limit, his own line] his line with his email is in the file too: he takes that one, the blank one is a new person, and the name is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("tom"), handicap: 8.2 });
      const r = await club.bringIn(
        file(["name", "email", "handicap"], [{ name: TOM, handicap: "21.4" }, { name: TOM, email: at("tom"), handicap: "8.0" }]),
      );
      stored(await club.people("email"), [`8, ${at("tom")}`, "21.4, no email"], "the line with no email took the member whose own line is in the file");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[H09] once with no email, and the file's line has one: the same person, updated, the email filled in, and the count is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2 });
      const r = await club.bringIn(file(["name", "email", "handicap"], [{ name: TOM, email: at("tom"), handicap: "8.0" }]));
      stored(await club.people("email"), [`8, ${at("tom")}`], "the first file with emails doubled a member, or did not fill the email in");
      expect.soft(read(r), "SAID: the answer does not say an email was added").toMatch(/email added to (1|one) member\b/i);
      expect.soft(fold(JSON.stringify(r)), "SAID: the answer does not carry who was given an email, so no press can show it").toContain(fold(TOM));
      await club.controlIsWhole();
    }));

  it("[H09 limit] a line with an email, but another member number: the held one is as it was, and the other is added", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, memberNumber: "101", handicap: 21.4 });
      const csv = file(["name", "email", "number", "handicap"], [{ name: TOM, email: at("tom"), number: "205", handicap: "8.2" }]);
      // QA's changed rows (22 Dec): asked by itself, nothing changed or added first; "somebody new" ends it as it did.
      const first = await club.bringIn(csv);
      stored(await club.people("email", "memberNumber"), ["21.4, no email, 101"], "before her answer, the held one was changed or another added");
      asked(first, [2], "another member number and a far move is not asked");
      await club.answer(csv, first, () => "new");
      stored(
        await club.people("email", "memberNumber"),
        ["21.4, no email, 101", `8.2, ${at("tom")}, 205`],
        "a member was given the email and the index of another member number",
      );
      await club.controlIsWhole();
    }));

  it("[H10 chosen] inactive, with no email: not changed, not added, and the name is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2, status: "inactive" });
      const r = await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "21.4" }]));
      stored(await club.people("status"), ["8.2, inactive"], "an inactive member was written over by somebody on this year's list");
      named(r, TOM);
      expect.soft(read(r), "SAID: the answer does not say he is inactive, so she cannot know the way out").toMatch(/\binactive\b/i);
      await club.controlIsWhole();
    }));

  it("[H11 chosen] inactive, on the same email: their index is corrected, they stay inactive, and the name is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("tom"), handicap: 8.2, status: "inactive" });
      const r = await club.bringIn(file(["name", "email", "handicap"], [{ name: TOM, email: at("tom"), handicap: "8.0" }]));
      stored(await club.people("status"), ["8, inactive"], "a file made somebody active, or did not correct their index");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[H12] a guest's record: the member gets a row of their own once, the guest's is as it was, and the name is said", () =>
    withClub(async (club) => {
      const guest = await club.hold({ name: TOM, handicap: 30.1 });
      await prisma.player.create({ data: { eventId: club.eventId, memberId: guest.id, name: TOM, handicap: 30.1, seed: 1, standing: GUEST } });
      const csv = file(["name", "handicap"], [{ name: TOM, handicap: "8.2" }]);
      const r = await club.bringIn(csv);
      const after = await prisma.member.findUnique({ where: { id: guest.id }, select: { handicap: true } });
      expect.soft(after?.handicap, "STORED: a guest's own record took a member's index").toBe(30.1);
      stored(await club.people(), ["8.2", "30.1"], "a guest and a member of one name are not two records");
      named(r, TOM);
      await club.bringIn(csv);
      stored(await club.people(), ["8.2", "30.1"], "the same file again doubled the member beside the guest");
      await club.controlIsWhole();
    }));

  it("[H13] under another member number: the held one is as it was, and the other is added", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2, memberNumber: "101" });
      const csv = file(["name", "number", "handicap"], [{ name: TOM, number: "205", handicap: "21.4" }]);
      // QA's changed rows (22 Dec): asked by itself, nothing changed or added first; "somebody new" ends it as it did.
      const first = await club.bringIn(csv);
      stored(await club.people("memberNumber"), ["8.2, 101"], "before her answer, the held one was changed or another added");
      asked(first, [2], "another member number and a far move is not asked");
      await club.answer(csv, first, () => "new");
      stored(await club.people("memberNumber"), ["8.2, 101", "21.4, 205"], "a member was written over by the line of another member number");
      await club.controlIsWhole();
    }));

  it("[H14] a family member number, another name: two members, so a number is never enough alone", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2, memberNumber: "101" });
      await club.bringIn(file(["name", "number", "handicap"], [{ name: MARY, number: "101", handicap: "30.1" }]));
      stored(await club.people("name", "memberNumber"), [`8.2, ${TOM}, 101`, `30.1, ${MARY}, 101`], "a shared member number lost somebody, or renamed them");
      await club.controlIsWhole();
    }));

  it("[H15 chosen] a family email, another first name: both are kept, the held one has the email, and both are said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("family"), handicap: 8.2 });
      const r = await club.bringIn(file(["name", "email", "handicap"], [{ name: MARY, email: at("family"), handicap: "30.1" }]));
      stored(
        await club.people("name", "email"),
        [`8.2, ${TOM}, ${at("family")}`, `30.1, ${MARY}, no email`],
        "a shared family email lost somebody, or renamed them",
      );
      named(r, MARY, TOM);
      await club.controlIsWhole();
    }));

  it("[H16 chosen] one email and first name, a new surname: the same member, renamed, and both names are said", () =>
    withClub(async (club) => {
      await club.hold({ name: ANN, email: at("ann"), handicap: 12.4 });
      const r = await club.bringIn(file(["name", "email", "handicap"], [{ name: "zz-Ann Fitzgerald", email: at("ann"), handicap: "12.1" }]));
      stored(await club.people("name", "email"), [`12.1, zz-Ann Fitzgerald, ${at("ann")}`], "somebody who changed their surname is not one member under the new one");
      named(r, ANN, "zz-Ann Fitzgerald");
      await club.controlIsWhole();
    }));

  it("[H17] once, with a DIFFERENT email: both are kept, each with their own, and the name is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("tom"), handicap: 8.2 });
      const csv = file(["name", "email", "handicap"], [{ name: TOM, email: at("tom-junior"), handicap: "21.4" }]);
      // QA's changed rows (22 Dec): a different email on a name held once is asked, him among the choices; "somebody new"
      // ends it as it did, each with their own email.
      const first = await club.bringIn(csv);
      stored(await club.people("email"), [`8.2, ${at("tom")}`], "before her answer, the held one was changed or another added");
      asked(first, [2], "a different email on a name held once is not asked");
      named(first, TOM);
      const r = await club.answer(csv, first, () => "new");
      stored(await club.people("email"), [`8.2, ${at("tom")}`, `21.4, ${at("tom-junior")}`], "a member's email was replaced on the strength of a name alone");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[H18] the same name and the same member number, with a new email: one person, the new email is stored, and it is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("tom"), memberNumber: "101", handicap: 8.2 });
      const csv = file(["name", "email", "number", "handicap"], [{ name: TOM, email: at("tom-new"), number: "101", handicap: "8.0" }]);
      // The product table's row 20 (22 Dec): the same number with another email and no ID is asked. "The same person"
      // stores the new email, as the row always ended.
      const first = await club.bringIn(csv);
      stored(await club.people("email", "memberNumber"), [`8.2, ${at("tom")}, 101`], "before her answer, the email was replaced");
      asked(first, [2], "the same number with another email is not asked");
      named(first, TOM);
      const r = await club.answer(csv, first, theMember);
      stored(await club.people("email", "memberNumber"), [`8, ${at("tom-new")}, 101`], "a member with a new email was doubled, or kept the old one");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[H19] the file has member numbers for the first time: each is updated and the number is filled in", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2 });
      await club.hold({ name: MARY, email: at("mary"), handicap: 30.1 });
      const r = await club.bringIn(
        file(["name", "number", "handicap"], [{ name: TOM, number: "101", handicap: "8.0" }, { name: MARY, number: "102", handicap: "29.7" }]),
      );
      stored(
        await club.people("name", "email", "memberNumber"),
        [`8, ${TOM}, no email, 101`, `29.7, ${MARY}, ${at("mary")}, 102`],
        "a member was doubled the year the file gained numbers, or the number was not filled in",
      );
      expect
        .soft({ imported: r.imported, updated: r.updated }, "SAID: one was added (the control) and two were updated")
        .toEqual({ imported: 1, updated: 2 });
      await club.controlIsWhole();
    }));

  it("[H20] a family email and one first name: the member whose full name matches takes it, nobody held in the file is renamed, and the other is said", () =>
    withClub(async (club) => {
      const [SUE, SUE_TOO, ANN_TOO] = ["zz-Sue Reid", "zz-Sue Blake", "zz-Ann Fitzgerald"];
      await club.hold({ name: ANN, email: at("ann"), handicap: 12.4 });
      await club.hold({ name: SUE, email: at("sue"), handicap: 15 });
      const r = await club.bringIn(
        file(["name", "email", "handicap"], [
          // The other one's line first, so reading down the file renames the member before her own line is reached.
          { name: ANN_TOO, email: at("ann"), handicap: "20.1" },
          { name: ANN, email: at("ann"), handicap: "12.1" },
          // And the held name is in the file without the email.
          { name: SUE_TOO, email: at("sue"), handicap: "28.0" },
          { name: SUE, handicap: "14.6" },
        ]),
      );
      stored(
        await club.people("name", "email"),
        [`12.1, ${ANN}, ${at("ann")}`, `20.1, ${ANN_TOO}, no email`, `14.6, ${SUE}, ${at("sue")}`, `28, ${SUE_TOO}, no email`],
        "a member whose own name is in the file was renamed, or lost their email, to somebody else on it",
      );
      named(r, ANN_TOO, SUE_TOO);
      await club.controlIsWhole();
    }));

  it("[W1] the way out of H03 and H04 works: she puts the email or the number on the member and in the file, as the answer says", () =>
    withClub(async (club) => {
      const tom = await club.hold({ name: TOM, handicap: 8.2 });
      const rob = await club.hold({ name: ROB, handicap: 5.2 });
      const robJunior = await club.hold({ name: ROB, handicap: 25.4 });
      const first = await club.bringIn(
        file(["name", "email", "handicap"], [{ name: TOM, handicap: "8.0" }, { name: TOM, handicap: "21.4" }, { name: ROB, handicap: "5.0" }]),
      );
      stored(await club.people("name"), [`8.2, ${TOM}`, `5.2, ${ROB}`, `25.4, ${ROB}`], "somebody was given an index by guesswork");
      named(first, TOM, ROB);
      // Since the import asks (22 Dec), the rows are questions, and until the one-row question (piece 6) the way out is the
      // design's words 11: in Members, then the same file again.
      asked(first, [2, 3, 4], "two lines of a name held once, or one line of a name held twice, are not asked");
      expect
        .soft(read(first), "SAID: the answer does not give the way out that works: in Members, then the same file again")
        .toMatch(/\bChange the number, handicap ID or email in Members, or add the new person there\. Then import the same file again\./);

      await club.putOn(tom, { email: at("tom") });
      await club.putOn(rob, { memberNumber: "101" });
      await club.putOn(robJunior, { memberNumber: "102" });
      await club.bringIn(
        file(["name", "email", "number", "handicap"], [
          { name: TOM, email: at("tom"), handicap: "8.0" },
          { name: TOM, handicap: "21.4" },
          { name: ROB, number: "102", handicap: "24.9" },
          { name: ROB, number: "101", handicap: "5.0" },
        ]),
      );
      stored(
        await club.people("name", "email", "memberNumber"),
        [
          `8, ${TOM}, ${at("tom")}, no memberNumber`,
          `21.4, ${TOM}, no email, no memberNumber`,
          `5, ${ROB}, no email, 101`,
          `24.9, ${ROB}, no email, 102`,
        ],
        "she did what the answer told her, and the file still does not land on its owners",
      );
      await club.controlIsWhole();
    }));

  it("[W1 limit] an email added only to the file does not settle H03 or H04: nothing is changed or added, and the names are said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2 });
      await club.hold({ name: ROB, handicap: 5.2 });
      await club.hold({ name: ROB, handicap: 25.4 });
      const r = await club.bringIn(
        file(["name", "email", "handicap"], [
          { name: TOM, email: at("tom"), handicap: "8.0" },
          { name: TOM, handicap: "21.4" },
          { name: ROB, email: at("rob"), handicap: "5.0" },
        ]),
      );
      stored(
        await club.people("name", "email"),
        [`8.2, ${TOM}, no email`, `5.2, ${ROB}, no email`, `25.4, ${ROB}, no email`],
        "an email nobody at the club holds was taken to say which of them a line is",
      );
      named(r, TOM, ROB);
      await club.controlIsWhole();
    }));
});

describe("4. two presses, a bad line, the plan, and another club", () => {
  const dozen = (email: boolean): Line[] =>
    Array.from({ length: 12 }, (_, i) => ({
      name: `zz-Member ${"ABCDEFGHIJKL"[i]}`,
      email: email ? at(`member-${i}`) : "",
      handicap: `${i + 1}.5`,
    }));
  const dozenStored = dozen(false).map((l) => `${l.handicap}, ${l.name}`);

  for (const [id, what, email] of [
    ["T01", "with no emails", false],
    ["T02", "with emails", true],
  ] as const) {
    it(`[${id}] two imports pressed at once, ${what}: everybody once, and both presses are answered`, () =>
      withClub(async (club) => {
        const csv = file(["name", "email", "handicap"], dozen(email));
        const both = await Promise.allSettled([club.bringIn(csv), club.bringIn(csv)]);
        stored(await club.people("name"), dozenStored, "two presses at once doubled the roster, or lost somebody");
        expect.soft(both.map((b) => b.status), "SAID: a press was answered with a raw failure").toEqual(["fulfilled", "fulfilled"]);
        const added = both.reduce((n, b) => n + (b.status === "fulfilled" ? b.value.imported : 0), 0);
        expect.soft(added, "SAID: the two answers together do not add up to the people added (twelve and the control)").toBe(13);
        await club.controlIsWhole();
      }));
  }

  it("[T03] the line refused for its email still counts as one of the name: the next line is not written over the held member", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2 });
      const r = await club.bringIn(
        file(["name", "email", "handicap"], [
          { name: ANN, handicap: "12.4" },
          { name: TOM, email: "zz-tom(at)example", handicap: "8.2" },
          { name: TOM, handicap: "21.4" },
        ]),
      );
      const people = await club.people("name");
      expect.soft(people, "STORED: the held member was written over by the other line of the name").toContain(`8.2, ${TOM}`);
      expect.soft(people, "CONTROL: the line before the refused one is not stored").toContain(`12.4, ${ANN}`);
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[T04] a line refused in the middle: the others are in, and the one left out is said by name", () =>
    withClub(async (club) => {
      const r = await club.bringIn(
        file(["name", "email", "handicap"], [
          { name: ANN, handicap: "12.4" },
          { name: TOM, email: "zz-tom(at)example", handicap: "8.2" },
          { name: CY, handicap: "19.9" },
        ]),
      );
      stored(await club.people("name"), [`12.4, ${ANN}`, `19.9, ${CY}`], "one refused line changed who else came in");
      expect.soft(r.skippedInvalid, "SAID: one line was refused").toBe(1);
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[T05] a line the database cannot hold, in the middle: nobody is in, or everybody else is and the line is said", () =>
    withClub(async (club) => {
      // PostgreSQL refuses a zero character in any text, so the save of the second line fails after the first.
      const csv = file(["name", "handicap"], [
        { name: ANN, handicap: "12.4" },
        { name: `zz-Nul${String.fromCharCode(0)} Point`, handicap: "8.2" },
        { name: CY, handicap: "19.9" },
      ]);
      const [press] = await Promise.allSettled([club.bringIn(csv)]);
      const people = await club.people("name");
      if (press.status === "rejected") {
        stored(people, [], 'the press failed, the screen says "nothing was added", and somebody was');
        // The control of this path: the same club takes the same file without that line.
        await club.bringIn(file(["name", "handicap"], [{ name: ANN, handicap: "12.4" }]));
      } else {
        expect.soft(people, "STORED: the line before is not in").toContain(`12.4, ${ANN}`);
        expect.soft(people, "STORED: the line after is not in").toContain(`19.9, ${CY}`);
        if (people.length < 3) named(press.value, "zz-Nul");
      }
      await club.controlIsWhole();
    }));

  it("[T06] the free plan: more members than its field limit all come in, because the plan limits a field and not a list", () =>
    withClub(async (club) => {
      const r = await club.bringIn(file(["name", "email", "handicap"], dozen(false)));
      stored(await club.people("name"), dozenStored, "a plan's field limit cut the members list");
      expect.soft(r.imported, "SAID: thirteen were added").toBe(13);
      await club.controlIsWhole();
    }));

  it("[T07] another club holds the same name and the same email: it is not read and not changed", () =>
    withClub(async (other) => {
      const tom = await other.hold({ name: TOM, handicap: 5.5 });
      const ann = await other.hold({ name: ANN, email: at("ann"), handicap: 6.5 });
      await withClub(async (club) => {
        await club.bringIn(file(["name", "email", "handicap"], [{ name: TOM, handicap: "8.2" }, { name: ANN, email: at("ann"), handicap: "12.4" }]));
        stored(await club.people("name", "email"), [`8.2, ${TOM}, no email`, `12.4, ${ANN}, ${at("ann")}`], "this club's members are not its own rows");
        await club.controlIsWhole();
      });
      const after = await prisma.member.findMany({
        where: { organizationId: other.id },
        select: { id: true, handicap: true },
        orderBy: { handicap: "asc" },
      });
      expect.soft(after, "STORED: another club's members were changed").toEqual([
        { id: tom.id, handicap: 5.5 },
        { id: ann.id, handicap: 6.5 },
      ]);
    }));
});

/**
 * THE YEARLY FILE. What the club brings in every year must update everybody and say so in one line, or she stops reading
 * the notices that matter. Held before the press, with the control held too, so "added" means somebody was doubled.
 */
describe("5. the yearly file, its size, and an index that moves a long way", () => {
  /** `n` ordinary members, no two alike. Indexes in tenths, so no figure is a rounding of another. */
  const year = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const mark = String(i).padStart(4, "0");
      const tenths = 50 + ((i * 7) % 250);
      return { name: `zz-N${mark} Frost`, email: at(`frost-${mark}`), was: tenths / 10, now: (tenths - 3) / 10 };
    });

  const ways: [string, readonly Column[], (i: number) => boolean, boolean][] = [
    ["the file has no email column", ["name", "handicap"], (i) => i % 2 === 0, false],
    ["the file's email cells are blank", ["name", "email", "handicap"], (i) => i % 2 === 0, false],
    ["the file has emails for the first time", ["name", "email", "handicap"], () => false, true],
  ];
  for (const [what, columns, holdsEmail, fileHasEmail] of ways) {
    it(`[R1] 200 members again, ${what}: 200 updated, nobody added, no name listed`, () =>
      withClub(async (club) => {
        const members = year(200);
        await prisma.member.createMany({
          data: members.map((m, i) => ({ organizationId: club.id, name: m.name, email: holdsEmail(i) ? m.email : "", handicap: m.was })),
        });
        await club.hold({ name: CONTROL.name, email: CONTROL.email, handicap: 17.3 });
        const r = await club.bringIn(
          file(columns, members.map((m) => ({ name: m.name, email: fileHasEmail ? m.email : "", handicap: `${m.now}` }))),
        );
        storedAll(
          await club.people("name", "email"),
          members.map((m, i) => `${m.now}, ${m.name}, ${fileHasEmail || holdsEmail(i) ? m.email : "no email"}`),
          "the yearly file did not land once on each member",
        );
        expect
          .soft({ imported: r.imported, updated: r.updated, same: r.skippedDuplicates }, "SAID: 200 were updated, nobody was added, and the control was already up to date")
          .toEqual({ imported: 0, updated: 200, same: 1 });
        notNamed(r, ...members.map((m) => m.name));
        if (fileHasEmail) {
          expect.soft(read(r), "SAID: the answer does not say the emails were added").toMatch(/email added to 200 members\b/i);
          const carried = fold(JSON.stringify(r));
          const lost = members.filter((m) => !carried.includes(fold(m.name)));
          expect.soft(lost.length, "SAID: people given an email that the answer does not carry, so no press can show them").toBe(0);
        }
        await club.controlIsWhole();
      }));
  }

  it(
    "[R2] 2,000 lines, then the same file again: everybody once, the second changes nothing, and each press is inside the time limit",
    () =>
      withClub(async (club) => {
        // The longest save the app allows itself anywhere today (purge.ts). The import's own limit, once it states one, is
        // held by the first check: a press that runs past it is refused, and is not "fulfilled".
        const LIMIT_SECONDS = 60;
        const members = year(2000);
        const csv = file(["name", "email", "handicap"], members.map((m, i) => ({ name: m.name, email: i % 2 ? m.email : "", handicap: `${m.now}` })));
        for (const [press, want] of [
          ["first", { imported: 2001, updated: 0, same: 0 }],
          ["second", { imported: 0, updated: 0, same: 2001 }],
        ] as const) {
          const from = performance.now();
          const [done] = await Promise.allSettled([club.bringIn(csv)]);
          const seconds = (performance.now() - from) / 1000;
          console.log(`[R2] the ${press} press of 2,001 lines took ${seconds.toFixed(1)} s`);
          expect.soft(done.status, `SAID: the ${press} press was not answered: ${done.status === "rejected" ? String(done.reason).slice(0, 300) : ""}`).toBe("fulfilled");
          expect.soft(seconds, `SAID: the ${press} press is past the time limit`).toBeLessThan(LIMIT_SECONDS);
          if (done.status !== "fulfilled") continue;
          const { imported, updated, skippedDuplicates: same } = done.value;
          expect.soft({ imported, updated, same }, `SAID: the ${press} press does not count its 2,001 lines truly`).toEqual(want);
        }
        storedAll(
          await club.people("name", "email"),
          members.map((m, i) => `${m.now}, ${m.name}, ${i % 2 ? m.email : "no email"}`),
          "2,000 members brought in twice are not 2,000 members",
        );
        await club.controlIsWhole();
      }),
    240_000,
  );

  it("[N2] 200 members with emails, every number moved to a neighbour's: 200 updated, nobody added, one sentence, ten names in sight", () =>
    withClub(async (club) => {
      const members = year(200);
      const number = (i: number) => `${1000 + (i % members.length)}`;
      await prisma.member.createMany({
        data: members.map((m, i) => ({ organizationId: club.id, name: m.name, email: m.email, memberNumber: number(i), handicap: m.was })),
      });
      const r = await club.bringIn(
        file(["name", "email", "number", "handicap"], members.map((m, i) => ({ name: m.name, email: m.email, number: number(i + 1), handicap: `${m.now}` }))),
      );
      storedAll(
        await club.people("name", "email", "memberNumber"),
        members.map((m, i) => `${m.now}, ${m.name}, ${m.email}, ${number(i + 1)}`),
        "the year the club renumbered its members doubled somebody, or kept an old number",
      );
      expect
        .soft({ imported: r.imported, updated: r.updated }, "SAID: one was added (the control) and 200 were updated")
        .toEqual({ imported: 1, updated: 200 });
      expect.soft(read(r), "SAID: the answer does not count the numbers that changed").toContain("Member number changed for 200 members:");
      named(r, ...members.slice(0, 10).map((m) => m.name));
      notNamed(r, ...members.slice(10).map((m) => m.name));
      expect.soft(read(r), "SAID: the other names are not one press away").toContain("Show all 200 names");
      const carried = fold(JSON.stringify(r));
      expect.soft(members.filter((m) => !carried.includes(fold(m.name))).length, "SAID: people renumbered that the answer does not carry").toBe(0);
      await club.controlIsWhole();
    }));

  it(
    "[R3] 2,000 members held and every line changed: all updated, nobody added, inside the time limit",
    () =>
      withClub(async (club) => {
        const LIMIT_SECONDS = 60;
        const members = year(2000);
        await prisma.member.createMany({
          data: members.map((m) => ({ organizationId: club.id, name: m.name, email: m.email, handicap: m.was })),
        });
        const csv = file(["name", "email", "handicap"], members.map((m) => ({ name: m.name, email: m.email, handicap: `${m.now}` })));
        const from = performance.now();
        const [done] = await Promise.allSettled([club.bringIn(csv)]);
        const seconds = (performance.now() - from) / 1000;
        console.log(`[R3] 2,000 changed lines took ${seconds.toFixed(1)} s`);
        expect.soft(done.status, `SAID: the press was not answered: ${done.status === "rejected" ? String(done.reason).slice(0, 300) : ""}`).toBe("fulfilled");
        expect.soft(seconds, "SAID: the press is past the time limit").toBeLessThan(LIMIT_SECONDS);
        if (done.status === "fulfilled") {
          const { imported, updated } = done.value;
          expect.soft({ imported, updated }, "SAID: one was added (the control) and 2,000 were updated").toEqual({ imported: 1, updated: 2000 });
        }
        storedAll(
          await club.people("name", "email"),
          members.map((m) => `${m.now}, ${m.name}, ${m.email}`),
          "2,000 changed lines did not land once on each member",
        );
        await club.controlIsWhole();
      }),
    240_000,
  );

  it("[G1] known by name alone and the index moves by more than 5.0: saved, and named with both figures; 5.0 or less says nothing", () =>
    withClub(async (club) => {
      // QA's figure, 20 Dec 2026: "more than 5.0". When the app has one named constant for it, this row takes it from there.
      const LARGE_MOVE = 5.0;
      const MOSS = "zz-Moss Vane";
      const people: { name: string; was: number; now: string; by: number; held?: string; line?: string; look: boolean }[] = [
        { name: TOM, was: 21.4, now: "16.5", by: 4.9, look: false },
        // Exactly 5.0, where the machine's own subtraction gives 5.000000000000002.
        { name: CY, was: 17.1, now: "12.1", by: 5.0, look: false },
        // Father out, son in, the year the file gains emails (H09).
        { name: MARY, was: 30.2, now: "25.1", by: 5.1, line: at("mary"), look: true },
        { name: ANN, was: 6.2, now: "11.3", by: 5.1, look: true },
        // A plus handicap: two better than scratch, to 3.1.
        { name: MOSS, was: -2, now: "3.1", by: 5.1, look: true },
        // Known by his email, not by name alone: named too since QA's S3 (22 Dec), every saved move of more than 5.0 is.
        // (18.1, not 18.0: the app writes an index as `indexLabel` does, and 18.0 is "18".)
        { name: ROB, was: 12.4, now: "18.1", by: 5.7, held: at("rob"), line: at("rob"), look: true },
      ];
      for (const p of people) {
        expect(p.look, `CONTROL: the row's own figures for ${p.name}`).toBe(p.by > LARGE_MOVE);
        await club.hold({ name: p.name, handicap: p.was, email: p.held ?? "" });
      }
      const r = await club.bringIn(file(["name", "email", "handicap"], people.map((p) => ({ name: p.name, email: p.line, handicap: p.now }))));
      stored(
        await club.people("name", "email"),
        people.map((p) => `${Number(p.now)}, ${p.name}, ${p.line ?? "no email"}`),
        "an index that moved a long way was not saved on the one member of that name",
      );
      const text = fold(read(r));
      for (const p of people.filter((q) => q.look)) {
        named(r, p.name);
        const before = p.was < 0 ? `+${-p.was}` : `${p.was}`;
        const literal = (t: string) => t.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
        expect
          .soft(text, `SAID: ${p.name} is not shown going from ${before} to ${p.now}`)
          .toMatch(new RegExp(`${fold(p.name)}\\D{0,20}${literal(before)}.{0,20}${literal(p.now)}`));
      }
      notNamed(r, ...people.filter((p) => !p.look).map((p) => p.name));
      await club.controlIsWhole();
    }));
});

/**
 * ONE NAME AND ONE EMAIL, AND A NUMBER THAT IS NOT THE SAME (QA's second ruling, 20 Dec 2026). A club that renumbers its
 * members was doubled, and a zero lost by a spreadsheet was enough to do it.
 *
 * One of the two signs changed, the member number or the handicap ID: the same person with a correction, saved and NAMED.
 * Both changed: nobody can tell, so nothing is changed or added, and they are named. One file here has every column the
 * import knows somebody by, and each row varies them.
 */
describe("6. one name and one email, and the number or the handicap ID is not the same", () => {
  type Shown = "name" | "email" | "memberNumber" | "ghin" | "status";
  interface Ruled {
    id: string;
    what: string;
    held: Held[];
    lines: Line[];
    /** Everybody stored afterwards, with the index and then `shown`. */
    want: string[];
    shown?: Shown[];
    /** Not counting the control, who is new in every file here. */
    added?: number;
    updated?: number;
    /** Words that must be in sight. */
    says?: (string | RegExp)[];
    /** Nobody is worth a look. Without it, `names` must be in sight. */
    quiet?: true;
    names?: string[];
    /** Since the import asks: these rows are questions, `want` is what is stored before her answer, and `answer` is hers. */
    asks?: number[];
    answer?: (q: Question) => Choice;
    /** After her answer: everybody stored, the counts, and the words in sight. */
    then?: { want: string[]; added?: number; updated?: number; says?: (string | RegExp)[]; quietAgain?: true };
  }
  const COLUMNS = ["name", "email", "number", "ghin", "handicap"] as const;
  const x = at("tom");
  const z = at("tom-too");
  const numberChanged = (names: string) => `Member number changed for 1 member: ${names}. Check it is the same person.`;
  const idChanged = (names: string) => `Handicap ID changed for 1 member: ${names}. Check it is the same person.`;

  const rows: Ruled[] = [
    // Leading zeros.
    {
      id: "Z1", what: "held 0042, the file says 42: the same number, kept as it is held",
      held: [{ name: TOM, email: x, memberNumber: "0042", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "42", handicap: "14.0" }],
      want: [`14, ${x}, 0042`], updated: 1, quiet: true,
    },
    {
      id: "Z1 unchanged", what: "held 0042, the file says 42 and the index is the same: nothing changed",
      held: [{ name: TOM, email: x, memberNumber: "0042", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "42", handicap: "12.4" }],
      want: [`12.4, ${x}, 0042`], updated: 0, quiet: true,
    },
    {
      id: "Z1 by number", what: "two of the name with no email, held with zeros: each is known by the number without them",
      held: [{ name: TOM, memberNumber: "0042", handicap: 12.4 }, { name: TOM, memberNumber: "0043", handicap: 21.4 }],
      lines: [{ name: TOM, number: "43", handicap: "20.9" }, { name: TOM, number: "42", handicap: "12.0" }],
      want: ["12, no email, 0042", "20.9, no email, 0043"], updated: 2, quiet: true,
    },
    {
      id: "Z1 shared", what: "two of the name share a number held with zeros, and the file says it without: the same file again changes nothing",
      held: [{ name: TOM, memberNumber: "0042", handicap: 8.2 }, { name: TOM, memberNumber: "0042", handicap: 21.4 }],
      lines: [{ name: TOM, number: "42", handicap: "8.2" }, { name: TOM, number: "42", handicap: "21.4" }],
      want: ["8.2, no email, 0042", "21.4, no email, 0042"], updated: 0, quiet: true,
    },
    {
      id: "Z2", what: "held 42, the file says 0042: the same number, stored with its zeros",
      held: [{ name: TOM, email: x, memberNumber: "42", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "0042", handicap: "14.0" }],
      want: [`14, ${x}, 0042`], updated: 1, quiet: true,
    },
    {
      id: "Z3 a", what: "a handicap ID held 0042, the file says 42",
      held: [{ name: TOM, email: x, ghin: "0042", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, ghin: "42", handicap: "14.0" }],
      want: [`14, ${x}, 0042`], shown: ["email", "ghin"], updated: 1, quiet: true,
    },
    {
      id: "Z3 b", what: "a handicap ID held 42, the file says 0042",
      held: [{ name: TOM, email: x, ghin: "42", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, ghin: "0042", handicap: "14.0" }],
      want: [`14, ${x}, 0042`], shown: ["email", "ghin"], updated: 1, quiet: true,
    },
    {
      id: "Z3 c", what: "a handicap ID with a letter is compared letter for letter: A0042 is not A42",
      held: [{ name: TOM, ghin: "A0042", handicap: 12.4 }],
      lines: [{ name: TOM, ghin: "A42", handicap: "21.4" }],
      // Another ID and a move of 9.0: asked by itself, as H13's ID form (QA's changed rows, 22 Dec). A0042 is still not A42.
      want: ["12.4, A0042"], shown: ["ghin"], asks: [2], names: [TOM],
      answer: () => "new",
      then: { want: ["12.4, A0042", "21.4, A42"], added: 1 },
    },
    {
      id: "Z3 d", what: "000 is 0",
      held: [{ name: TOM, email: x, ghin: "000", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, ghin: "0", handicap: "14.0" }],
      want: [`14, ${x}, 000`], shown: ["email", "ghin"], updated: 1, quiet: true,
    },
    {
      id: "Z3 e", what: "an ID in small letters is the same ID, and is not a change",
      held: [{ name: TOM, email: x, ghin: "A0042", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, ghin: "a0042", handicap: "12.4" }],
      want: [`12.4, ${x}, A0042`], shown: ["email", "ghin"], updated: 0, quiet: true,
    },
    {
      id: "Z4 no email", what: "nobody held, two lines 0042 and 42: one shared number, so two people, named (S13)",
      held: [],
      lines: [{ name: TOM, number: "0042", handicap: "8.2" }, { name: TOM, number: "42", handicap: "21.4" }],
      want: ["8.2, no email, 0042", "21.4, no email, 42"], added: 2, names: [TOM],
    },
    {
      id: "Z4 one email", what: "nobody held, two lines 0042 and 42 on one email: one person, the later line (S05)",
      held: [],
      lines: [{ name: TOM, email: x, number: "0042", handicap: "8.2" }, { name: TOM, email: x, number: "42", handicap: "21.4" }],
      // QA's S05 (22 Dec): one email on two lines more than 5.0 apart is asked, both rows; "the same person" ends as before.
      want: [], asks: [2, 3], names: [TOM],
      answer: (q) => (q.row === 2 ? { sameAsRow: 3 } : "new"),
      // Her answer says row 3 is used, so its number is as row 3 writes it.
      then: { want: [`21.4, ${x}, 42`], added: 1 },
    },
    // Renumbered, one line and one holder.
    {
      id: "N1", what: "a new member number: the same person, renumbered, and named with both",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "14.0" }],
      want: [`14, ${x}, 205`], updated: 1, says: [numberChanged(`${TOM}, 101 to 205`)],
    },
    {
      id: "N1 alone", what: "a new member number and nothing else: that is a change, and it is said",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "12.4" }],
      want: [`12.4, ${x}, 205`], updated: 1, says: [numberChanged(`${TOM}, 101 to 205`)],
    },
    {
      id: "N1 spelled another way", what: "a new member number, the name in capitals and the email too: the same person",
      held: [{ name: "zz-José Núñez", email: x, memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: "ZZ-JOSE NUNEZ", email: x.toUpperCase(), number: "205", handicap: "14.0" }],
      want: [`14, zz-José Núñez, ${x}, 205`], shown: ["name", "email", "memberNumber"], updated: 1, says: ["101 to 205"], names: ["zz-José Núñez"],
    },
    {
      id: "N3", what: "a new handicap ID, the member number the same",
      held: [{ name: TOM, email: x, memberNumber: "101", ghin: "7001", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "101", ghin: "7002", handicap: "14.0" }],
      want: [`14, ${x}, 101, 7002`], shown: ["email", "memberNumber", "ghin"], updated: 1, says: [idChanged(`${TOM}, 7001 to 7002`)],
    },
    {
      id: "N3 no number", what: "a new handicap ID, and the club keeps no member numbers",
      held: [{ name: TOM, email: x, ghin: "7001", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, ghin: "7002", handicap: "14.0" }],
      want: [`14, ${x}, 7002`], shown: ["email", "ghin"], updated: 1, says: [idChanged(`${TOM}, 7001 to 7002`)],
    },
    {
      id: "N4", what: "the number AND the handicap ID both changed: nobody can tell, so nothing is changed or added",
      held: [{ name: TOM, email: x, memberNumber: "101", ghin: "7001", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "205", ghin: "7002", handicap: "14.0" }],
      // Asked now (22 Dec), and until the one-row question (piece 6) the way out is the design's words 11.
      want: [`12.4, ${x}, 101, 7001`], shown: ["email", "memberNumber", "ghin"], names: [TOM], asks: [2],
      says: [/\bChange the number, handicap ID or email in Members, or add the new person there\. Then import the same file again\./],
    },
    {
      id: "N5, F3", what: "a new number and an index that moved by more than 5.0, so it may be his son: saved, and both are said",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "21.4" }],
      // QA's changed rows (22 Dec): a new number and a move of more than 5.0 is asked by itself; "the same person" ends as before.
      want: [`12.4, ${x}, 101`], asks: [2],
      answer: theMember,
      then: { want: [`21.4, ${x}, 205`], updated: 1, says: [numberChanged(`${TOM}, 101 to 205`), `${TOM}, 12.4 to 21.4`] },
    },
    {
      id: "N6", what: "inactive, with a new number: corrected, still inactive, and both are said",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4, status: "inactive" }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "14.0" }],
      want: [`14, ${x}, 205, inactive`], shown: ["email", "memberNumber", "status"], updated: 1,
      says: [numberChanged(`${TOM}, 101 to 205`), /still inactive: zz-Tom Hale\b/],
    },
    {
      id: "N blank", what: "the file's number is blank: it says nothing, and the number held is kept",
      held: [{ name: TOM, email: x, memberNumber: "101", ghin: "7001", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, handicap: "14.0" }],
      want: [`14, ${x}, 101, 7001`], shown: ["email", "memberNumber", "ghin"], updated: 1, quiet: true,
    },
    {
      id: "N filled", what: "the club held no number: it is filled in, and that is not a change of number",
      held: [{ name: TOM, email: x, handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "101", ghin: "7001", handicap: "14.0" }],
      want: [`14, ${x}, 101, 7001`], shown: ["email", "memberNumber", "ghin"], updated: 1, quiet: true,
    },
    // Two people of one name and one email.
    {
      id: "T1", what: "two held, the line has the first one's email and the second one's number: the second is updated, the first keeps the email",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }, { name: TOM, memberNumber: "102", handicap: 21.4 }],
      lines: [{ name: TOM, email: x, number: "102", handicap: "20.9" }],
      want: [`12.4, ${x}, 101`, "20.9, no email, 102"], updated: 1, quiet: true,
    },
    {
      id: "T2", what: "two held, one line with a number neither has: nobody can tell",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }, { name: TOM, memberNumber: "102", handicap: 21.4 }],
      lines: [{ name: TOM, email: x, number: "300", handicap: "14.0" }],
      // Nobody can tell, so it is asked (22 Dec), and nothing is changed until she answers.
      want: [`12.4, ${x}, 101`, "21.4, no email, 102"], names: [TOM], asks: [2],
    },
    {
      id: "T3", what: "two held, two lines, both with new numbers: nobody can tell",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }, { name: TOM, memberNumber: "102", handicap: 21.4 }],
      lines: [{ name: TOM, email: x, number: "301", handicap: "14.0" }, { name: TOM, email: x, number: "302", handicap: "20.9" }],
      want: [`12.4, ${x}, 101`, "21.4, no email, 102"], names: [TOM], asks: [2, 3],
    },
    {
      id: "T4, F2", what: "father held, and the file has his line and his son's: his is updated, the son is added without the email",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "101", handicap: "12.0" }, { name: TOM, email: x, number: "205", handicap: "21.4" }],
      // The design's Q3 (QA's text wins): the son's row is asked, the father's waits for it; "somebody new" ends as before.
      want: [`12.4, ${x}, 101`], asks: [3], names: [TOM],
      answer: () => "new",
      then: { want: [`12, ${x}, 101`, "21.4, no email, 205"], added: 1, updated: 1 },
    },
    {
      id: "T4 turned round", what: "the same, the son's line first",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "21.4" }, { name: TOM, email: x, number: "101", handicap: "12.0" }],
      want: [`12.4, ${x}, 101`], asks: [2], names: [TOM],
      answer: () => "new",
      then: { want: [`12, ${x}, 101`, "21.4, no email, 205"], added: 1, updated: 1 },
    },
    {
      id: "T5", what: "one held, two lines, both with new numbers: nobody can tell",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "14.0" }, { name: TOM, email: x, number: "206", handicap: "20.9" }],
      // The far row (20.9 against 12.4) is asked; the near one waits for that answer, so nothing is changed first. The
      // product ruling lists T5 as "ask for all of them": the near row waiting rather than asked is QA's to settle.
      want: [`12.4, ${x}, 101`], names: [TOM], asks: [3],
    },
    {
      id: "T6", what: "one held, a line with no number and a line with a new one: one person, renumbered, and named",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, handicap: "13.0" }, { name: TOM, email: x, number: "205", handicap: "14.0" }],
      want: [`14, ${x}, 205`], updated: 1, says: [numberChanged(`${TOM}, 101 to 205`)],
    },
    {
      id: "T6 turned round", what: "the same, the line with the number first",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "13.0" }, { name: TOM, email: x, handicap: "14.0" }],
      want: [`14, ${x}, 205`], updated: 1, says: [numberChanged(`${TOM}, 101 to 205`)],
    },
    // The new number is held by another member already.
    {
      id: "M1", what: "his new number is another member's: never refused, and who else has it is said",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }, { name: BEN, email: at("ben"), memberNumber: "205", handicap: 9.9 }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "14.0" }],
      want: [`14, ${TOM}, ${x}, 205`, `9.9, ${BEN}, ${at("ben")}, 205`], shown: ["name", "email", "memberNumber"], updated: 1,
      says: [numberChanged(`${TOM}, 101 to 205 (${BEN} has 205 too)`)],
    },
    {
      id: "M1 both move", what: "the other member's line, further down, gives him a new number too: nobody has one twice, and nobody is said to",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }, { name: BEN, email: at("ben"), memberNumber: "205", handicap: 9.9 }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "14.0" }, { name: BEN, email: at("ben"), number: "101", handicap: "9.9" }],
      want: [`14, ${TOM}, ${x}, 205`, `9.9, ${BEN}, ${at("ben")}, 101`], shown: ["name", "email", "memberNumber"], updated: 2,
      says: [`Member number changed for 2 members: ${TOM}, 101 to 205; ${BEN}, 205 to 101. Check each is the same person.`],
    },
    {
      id: "M2", what: "two held of the name, the email says one and the number says the other: nobody can tell",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }, { name: TOM, email: z, memberNumber: "205", handicap: 21.4 }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "14.0" }],
      want: [`12.4, ${x}, 101`, `21.4, ${z}, 205`], names: [TOM], asks: [2],
    },
    {
      id: "M2 exchanged", what: "the two of the name have exchanged numbers in the file: nobody can tell either of them",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 12.4 }, { name: TOM, email: z, memberNumber: "205", handicap: 21.4 }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "14.0" }, { name: TOM, email: z, number: "101", handicap: "20.9" }],
      want: [`12.4, ${x}, 101`, `21.4, ${z}, 205`], names: [TOM], asks: [2, 3],
    },
    // A family on one email.
    {
      id: "F1", what: "another first name on a member's email, with a number of his own: two people",
      held: [{ name: ANN, email: at("family"), memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: BEN, email: at("family"), number: "205", handicap: "21.4" }],
      want: [`12.4, ${ANN}, ${at("family")}, 101`, `21.4, ${BEN}, no email, 205`], shown: ["name", "email", "memberNumber"], added: 1, names: [BEN],
    },
    {
      id: "F1 her number", what: "another first name on a member's email AND her number: still two people",
      held: [{ name: ANN, email: at("family"), memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: BEN, email: at("family"), number: "101", handicap: "21.4" }],
      want: [`12.4, ${ANN}, ${at("family")}, 101`, `21.4, ${BEN}, no email, 101`], shown: ["name", "email", "memberNumber"], added: 1, names: [BEN],
    },
    {
      id: "F4", what: "one first name and email, but a new surname AND a new number: a new person without the email",
      held: [{ name: ANN, email: at("ann"), memberNumber: "101", handicap: 12.4 }],
      lines: [{ name: "zz-Ann Fitzgerald", email: at("ann"), number: "205", handicap: "21.4" }],
      want: [`12.4, ${ANN}, ${at("ann")}, 101`, "21.4, zz-Ann Fitzgerald, no email, 205"], shown: ["name", "email", "memberNumber"], added: 1,
      names: ["zz-Ann Fitzgerald"],
    },
    // Two people of one name told apart only by a number, and the one held is not in the file.
    {
      id: "H13 said", what: "held under another number and not in the file: two people, and both numbers are said",
      held: [{ name: TOM, memberNumber: "101", handicap: 8.2 }],
      lines: [{ name: TOM, number: "205", handicap: "21.4" }],
      // QA's changed rows (22 Dec): H13 and its limits are asked by themselves, both numbers in sight; "somebody new" ends as before.
      want: ["8.2, no email, 101"], asks: [2], says: [/zz-Tom Hale\b[^.]*\b205\b[^.]*\b101\b/],
      answer: () => "new",
      then: { want: ["8.2, no email, 101", "21.4, no email, 205"], added: 1, says: [/zz-Tom Hale\b[^.]*\b205\b[^.]*\b101\b/] },
    },
    {
      id: "H13 said, ID", what: "the same with a handicap ID",
      held: [{ name: TOM, ghin: "7001", handicap: 8.2 }],
      lines: [{ name: TOM, ghin: "7002", handicap: "21.4" }],
      want: ["8.2, 7001"], shown: ["ghin"], asks: [2], says: [/zz-Tom Hale\b[^.]*\b7002\b[^.]*\b7001\b/],
      answer: () => "new",
      then: { want: ["8.2, 7001", "21.4, 7002"], added: 1, says: [/zz-Tom Hale\b[^.]*\b7002\b[^.]*\b7001\b/] },
    },
    {
      id: "H08 limit said", what: "the one held has an email, the file's cell is blank",
      held: [{ name: TOM, email: x, memberNumber: "101", handicap: 8.2 }],
      lines: [{ name: TOM, number: "205", handicap: "21.4" }],
      want: [`8.2, ${x}, 101`], asks: [2], says: [/zz-Tom Hale\b[^.]*\b205\b[^.]*\b101\b/],
      answer: () => "new",
      then: { want: [`8.2, ${x}, 101`, "21.4, no email, 205"], added: 1, says: [/zz-Tom Hale\b[^.]*\b205\b[^.]*\b101\b/] },
    },
    {
      id: "H09 limit said", what: "the one held has no email, the file's line has one",
      held: [{ name: TOM, memberNumber: "101", handicap: 21.4 }],
      lines: [{ name: TOM, email: x, number: "205", handicap: "8.2" }],
      want: ["21.4, no email, 101"], asks: [2], says: [/zz-Tom Hale\b[^.]*\b205\b[^.]*\b101\b/],
      answer: () => "new",
      then: { want: ["21.4, no email, 101", `8.2, ${x}, 205`], added: 1, says: [/zz-Tom Hale\b[^.]*\b205\b[^.]*\b101\b/] },
    },
    {
      id: "H13 quiet", what: "both are in the file, each under his own number: asked once, then nothing to look at",
      held: [{ name: TOM, memberNumber: "101", handicap: 8.2 }],
      lines: [{ name: TOM, number: "205", handicap: "21.4" }, { name: TOM, number: "101", handicap: "8.0" }],
      // The design's Q3 (22 Dec): his handicap moved and a namesake joins on a new number, so one question once, and the
      // same file after her answer is quiet. "Somebody new" ends as it did.
      want: ["8.2, no email, 101"], asks: [2],
      answer: () => "new",
      then: { want: ["8, no email, 101", "21.4, no email, 205"], added: 1, updated: 1, quietAgain: true },
    },
    // The marks that make another letter are not accents.
    {
      id: "L1", what: "two Hindi names that differ only in their vowel signs: two people",
      held: [{ name: "zz-राम", handicap: 8.2 }],
      lines: [{ name: "zz-रमा", handicap: "21.4" }],
      want: ["8.2, zz-राम", "21.4, zz-रमा"], shown: ["name"], added: 1, quiet: true, names: ["zz-रमा"],
    },
    {
      id: "L2", what: "two Japanese names that differ only in a voiced mark: two people",
      held: [{ name: "zz-かとう", handicap: 8.2 }],
      lines: [{ name: "zz-がとう", handicap: "21.4" }],
      want: ["8.2, zz-かとう", "21.4, zz-がとう"], shown: ["name"], added: 1, quiet: true, names: ["zz-がとう"],
    },
    {
      id: "L3", what: "one Japanese name, its voiced mark typed as a character of its own: one person",
      held: [{ name: "zz-がとう".normalize("NFC"), handicap: 8.2 }],
      lines: [{ name: "zz-がとう".normalize("NFD"), handicap: "8.0" }],
      want: ["8"], shown: [], updated: 1, quiet: true, names: ["zz-がとう"],
    },
  ];

  const inSight = (r: Answer, words: readonly (string | RegExp)[], when: string) => {
    for (const w of words) {
      if (typeof w === "string") expect.soft(read(r), `SAID: not in the answer${when}`).toContain(w);
      else expect.soft(read(r), `SAID: not in the answer${when}`).toMatch(w);
    }
  };
  for (const { id, what, held, lines, want, shown = ["email", "memberNumber"] as Shown[], added = 0, updated = 0, says: words = [], quiet, names = [TOM], asks = [], answer, then } of rows) {
    it(`[${id}] ${what}`, () =>
      withClub(async (club) => {
        for (const m of held) await club.hold(m);
        const csv = file(COLUMNS, lines);
        const r = await club.bringIn(csv);
        stored(await club.people(...shown), want, asks.length ? `before her answer, ${what}` : what);
        expect
          .soft({ imported: r.imported, updated: r.updated }, "SAID: the answer does not count them truly (the control is one added)")
          .toEqual({ imported: added + 1, updated });
        asked(r, asks, what);
        if (quiet) notNamed(r, ...names);
        else named(r, ...names);
        inSight(r, words, "");
        if (answer && then) {
          const after = await club.answer(csv, r, answer);
          stored(await club.people(...shown), then.want, `after her answer, ${what}`);
          expect
            .soft({ imported: after.imported, updated: after.updated }, "SAID: her answer is not counted truly")
            .toEqual({ imported: then.added ?? 0, updated: then.updated ?? 0 });
          asked(after, [], `answered, and asked again: ${what}`);
          inSight(after, then.says ?? [], " after her answer");
          if (then.quietAgain) {
            const again = await club.bringIn(csv);
            asked(again, [], `the same file after her answer asks again: ${what}`);
            notNamed(again, ...names);
            expect.soft({ imported: again.imported, updated: again.updated }, "SAID: the same file again changed something").toEqual({ imported: 0, updated: 0 });
          }
        }
        await club.controlIsWhole();
      }));
  }

  // Every order of the three lines, because the one that was lost depended on it.
  for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    const three: Line[] = [
      { name: TOM, email: x, handicap: "12.0" },
      { name: TOM, email: x, number: "101", handicap: "8.2" },
      { name: TOM, email: x, number: "102", handicap: "21.4" },
    ];
    it(`[T7] nobody held, one name and one email on three lines (${order.map((i) => three[i].number ?? "no number").join(", ")}): 101 and 102 are both there, and the name is said`, () =>
      withClub(async (club) => {
        const csv = file(COLUMNS, order.map((i) => three[i]));
        // Since the import asks (22 Dec): the line with no number may be either of them, so the name is asked (step 8: while
        // it has a question, nothing of it is saved), and her answer ends it as the row always did.
        const rowOf = (i: number) => 2 + order.indexOf(i);
        const first = await club.bringIn(csv);
        stored(await club.people("memberNumber"), [], "before her answer, a row of a name with a question open was saved");
        asked(first, [2, 3, 4], "one email on three lines, one with no number, is not asked");
        named(first, TOM);
        const r = await club.answer(csv, first, (q) => (q.row === rowOf(0) ? { sameAsRow: rowOf(1) } : "new"));
        const people = await club.people("memberNumber");
        expect.soft(people, "STORED: 101 is lost, or has another's index").toContain("8.2, 101");
        expect.soft(people, "STORED: 102 is lost, or has another's index").toContain("21.4, 102");
        named(r, TOM);
        const again = await club.bringIn(csv);
        stored(await club.people("memberNumber"), people, "the same file again is not the same people");
        expect.soft({ imported: again.imported, updated: again.updated }, "SAID: the second press changed nothing and says it did").toEqual({ imported: 0, updated: 0 });
        await club.controlIsWhole();
      }));
  }

  for (const [id, number] of [["F1 again", "205"], ["F1 again, her number", "101"]] as const) {
    it(`[${id}] a family of two on one email, both in the file: the same file again adds nobody`, () =>
      withClub(async (club) => {
        await club.hold({ name: ANN, email: at("family"), memberNumber: "101", handicap: 12.4 });
        const csv = file(COLUMNS, [
          { name: BEN, email: at("family"), number, handicap: "21.4" },
          { name: ANN, email: at("family"), number: "101", handicap: "12.4" },
        ]);
        named(await club.bringIn(csv), BEN);
        const again = await club.bringIn(csv);
        expect.soft({ imported: again.imported, updated: again.updated }, "SAID: the second press changed nothing and says it did").toEqual({ imported: 0, updated: 0 });
        stored(
          await club.people("name", "email", "memberNumber"),
          [`12.4, ${ANN}, ${at("family")}, 101`, `21.4, ${BEN}, no email, ${number}`],
          "a family on one email was doubled, or lost somebody",
        );
        await club.controlIsWhole();
      }));
  }

  it("[N4 way out] she corrects the number on the member in Members, as the answer says, and imports again: it lands on him", () =>
    withClub(async (club) => {
      const tom = await club.hold({ name: TOM, email: x, memberNumber: "101", ghin: "7001", handicap: 12.4 });
      const csv = file(COLUMNS, [{ name: TOM, email: x, number: "205", ghin: "7002", handicap: "14.0" }]);
      named(await club.bringIn(csv), TOM);
      await club.putOn(tom, { email: x, memberNumber: "205" });
      await club.bringIn(csv);
      stored(await club.people("email", "memberNumber", "ghin"), [`14, ${x}, 205, 7002`], "she did what the answer told her, and it still does not land on him");
      await club.controlIsWhole();
    }));
});
