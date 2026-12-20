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
 * was a product choice; the choice is always the one that loses and overwrites nobody, and says so.
 *
 *   npx vitest run --config vitest.audit.config.ts two-people-of-one-name
 */

const prisma = new PrismaClient();

const auth = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", () => ({ getSession: async () => auth.session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { importCsvMembers } = await import("@/app/actions/roster");
const { ImportSummary } = await import("@/components/RosterClient");
type Answer = Awaited<ReturnType<typeof importCsvMembers>>;

afterAll(async () => {
  await prisma.$disconnect();
});

const TOM = "zz-Tom Hale";
const MARY = "zz-Mary Hale";
const ANN = "zz-Ann Doyle";
const CY = "zz-Cy Poole";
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

  /** One press of Import, by this club's secretary. */
  bringIn(csv: string): Promise<Answer> {
    auth.session = { eventId: this.eventId, role: "admin", viewRole: "admin", email: at("secretary"), name: "zz-Secretary" };
    return importCsvMembers(csv);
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
  const mark = `zz-import-names-${randomUUID().slice(0, 8)}`;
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

/** What the secretary reads after the press. */
const read = (r: Answer) =>
  renderToStaticMarkup(createElement(ImportSummary, { result: r, onDismiss: () => {} }))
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
      const ROB = "zz-Rob Hale";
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

  it("[A11 chosen] the file with the shared family email, again: two members still, each with their corrected index", () =>
    withClub(async (club) => {
      const month = (tom: string, mary: string) =>
        file(["name", "email", "handicap"], [
          { name: TOM, email: at("family"), handicap: tom },
          { name: MARY, email: at("family"), handicap: mary },
        ]);
      await club.bringIn(month("8.2", "30.1"));
      await club.bringIn(month("8.0", "29.7"));
      stored(
        await club.people("name", "email"),
        [`8, ${TOM}, ${at("family")}`, `29.7, ${MARY}, no email`],
        "a shared family email lost, doubled or renamed somebody",
      );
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
    ["H06", "twice, one of them inactive", { status: "inactive" }, ["name", "handicap"]],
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

  it("[H07] once with an email, and the file has no email column: the monthly handicap sheet still updates them", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("tom"), handicap: 8.2 });
      await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "8.0" }]));
      stored(await club.people("email"), [`8, ${at("tom")}`], "the handicap sheet did not update the one member of that name, or lost their email");
      await club.controlIsWhole();
    }));

  it("[H08 chosen] once with an email, and the file's own email is blank: not changed, not added, and the name is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, email: at("tom"), handicap: 8.2 });
      const r = await club.bringIn(file(["name", "email", "handicap"], [{ name: TOM, handicap: "21.4" }]));
      stored(await club.people("email"), [`8.2, ${at("tom")}`], "a line with no email was written over a member who has one");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[H09 chosen] once with no email, and the file's line has one: both are kept, and the name is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 21.4 });
      const r = await club.bringIn(file(["name", "email", "handicap"], [{ name: TOM, email: at("tom"), handicap: "8.2" }]));
      stored(await club.people("email"), [`8.2, ${at("tom")}`, "21.4, no email"], "a member with no email was written over");
      named(r, TOM);
      await club.controlIsWhole();
    }));

  it("[H10 chosen] inactive, with no email: not changed, not added, and the name is said", () =>
    withClub(async (club) => {
      await club.hold({ name: TOM, handicap: 8.2, status: "inactive" });
      const r = await club.bringIn(file(["name", "handicap"], [{ name: TOM, handicap: "21.4" }]));
      stored(await club.people("status"), ["8.2, inactive"], "an inactive member was written over by somebody on this year's list");
      named(r, TOM);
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
