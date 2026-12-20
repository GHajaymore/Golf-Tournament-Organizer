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
type Answer = Awaited<ReturnType<typeof importCsvMembers>>;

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

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** What the secretary reads after the press, before pressing anything else: a closed list is its heading only. */
const read = (r: Answer) =>
  renderToStaticMarkup(createElement(ImportSummary, { result: r, onDismiss: () => {} }))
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
      const r = await club.bringIn(
        file(["name", "email", "handicap"], [
          { name: TOM, email: at("tom"), handicap: "8.2" },
          { name: TOM, email: at("tom"), handicap: "21.4" },
        ]),
      );
      stored(await club.people("email"), [`21.4, ${at("tom")}`], "one name on one email is not one member with the later line's index");
      named(r, TOM);
      expect.soft(read(r), "SAID: the answer does not give the later line's figure, the one that was kept").toContain("21.4");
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
      await club.bringIn(
        file(["name", "email", "handicap"], [
          { name: TOM, email: at("tom"), handicap: "8.0" },
          { name: TOM, handicap: "20.9" },
          { name: ROB, email: at("rob"), handicap: "5.0" },
          { name: ROB, handicap: "24.9" },
        ]),
      );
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
      await club.bringIn(file(["name", "email", "number", "handicap"], [{ name: TOM, number: "205", handicap: "21.4" }]));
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
      await club.bringIn(file(["name", "email", "number", "handicap"], [{ name: TOM, email: at("tom"), number: "205", handicap: "8.2" }]));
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
      await club.bringIn(file(["name", "number", "handicap"], [{ name: TOM, number: "205", handicap: "21.4" }]));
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
      const r = await club.bringIn(file(["name", "email", "handicap"], [{ name: TOM, email: at("tom-junior"), handicap: "21.4" }]));
      stored(await club.people("email"), [`8.2, ${at("tom")}`, `21.4, ${at("tom-junior")}`], "a member's email was replaced on the strength of a name alone");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[H18] the same name and the same member number, with a new email: one person, the new email is stored, and it is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("tom"), memberNumber: "101", handicap: 8.2 });
      const r = await club.bringIn(
        file(["name", "email", "number", "handicap"], [{ name: TOM, email: at("tom-new"), number: "101", handicap: "8.0" }]),
      );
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
      expect
        .soft(read(first), "SAID: the answer does not give the way out that works: on the member in Members, and in the file")
        .toMatch(/email or member number on [^.]*\bin Members\b[^.]*\byour file\b/i);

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
        // Known by his email, not by name alone.
        { name: ROB, was: 12.4, now: "18.0", by: 5.6, held: at("rob"), line: at("rob"), look: false },
      ];
      for (const p of people) {
        expect(p.look, `CONTROL: the row's own figures for ${p.name}`).toBe(p.by > LARGE_MOVE && !p.held);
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
        const literal = (t: string) => t.replace(/[.+]/g, "\\$&");
        expect
          .soft(text, `SAID: ${p.name} is not shown going from ${before} to ${p.now}`)
          .toMatch(new RegExp(`${fold(p.name)}\\D{0,20}${literal(before)}.{0,20}${literal(p.now)}`));
      }
      notNamed(r, ...people.filter((p) => !p.look).map((p) => p.name));
      await club.controlIsWhole();
    }));
});
