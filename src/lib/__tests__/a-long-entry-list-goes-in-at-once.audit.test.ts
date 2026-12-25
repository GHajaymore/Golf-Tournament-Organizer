import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/** How often the app read the members list, and how many writes put entries in a field, since `counting` was last emptied. */
const counting = vi.hoisted(() => ({ memberLists: 0, entryWrites: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  return {
    prisma: new Client().$extends({
      query: {
        member: {
          async findMany({ args, query }) {
            counting.memberLists += 1;
            return query(args);
          },
        },
        player: {
          async create({ args, query }) {
            counting.entryWrites += 1;
            return query(args);
          },
          async createMany({ args, query }) {
            counting.entryWrites += 1;
            return query(args);
          },
          async createManyAndReturn({ args, query }) {
            counting.entryWrites += 1;
            return query(args);
          },
        },
      },
    }),
  };
});

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { importCsvSignups } from "@/app/actions/tournament";
import { addFieldToRoster } from "@/app/actions/roster";
import { MAX_CSV_ROWS } from "@/lib/csv";
import { MARK, asTheSecretary, cleanup, club, csv, hold, member, secretary } from "./entries-doors-fixtures";

/**
 * A LONG ENTRY LIST GOES IN AT ONCE (24 Dec 2026), ON REAL ROWS.
 *
 * The entry list counts the field and enters its people under the tournament's entry lock, and a transaction is given five
 * seconds. Written a row at a time inside it, a list past a few hundred names ran out of them, entered nobody, and did the same
 * on every press. So the entries are ONE write however many there are. And the members list is read once for the whole file, not
 * once for every line of it: 300 lines at a club of 2,000 were 600,000 rows read before anybody was entered.
 *
 * The time itself is not asserted: a quick database would hide the fault, and a busy one would invent it. The writes and the
 * reads are counted.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-long-entry-list-goes-in-at-once.audit.test.ts
 */
const prisma = new PrismaClient();
let organizerId = "";
beforeAll(async () => {
  await cleanup(prisma);
  organizerId = await secretary(prisma);
});
afterAll(async () => {
  try {
    await cleanup(prisma);
  } finally {
    await prisma.$disconnect();
  }
});

/** A name of its own for each place in a list, in letters. */
const golfer = (i: number) => `${MARK} Golfer ${[676, 26, 1].map((p) => String.fromCharCode(97 + (Math.floor(i / p) % 26))).join("")}`;
const names = (n: number) => Array.from({ length: n }, (_, i) => golfer(i));

/** A list of members: a guest is matched onto nobody, so a list of guests would never look at the members list. */
async function imported(label: string, n: number, standing: "member" | "guest" = "member") {
  const c = await club(prisma, organizerId, label, 0);
  await asTheSecretary(jar, organizerId, c.eventId);
  counting.memberLists = 0;
  counting.entryWrites = 0;
  const res = await importCsvSignups(csv("name,handicap,member or guest", ...names(n).map((who, i) => `${who},${i % 30},${standing}`)));
  const seen = { ...counting };
  expect(res.error, `the list of ${n} was refused`).toBeUndefined();
  return { c, res, seen };
}

describe("the entry list, however long it is", () => {
  it("1,200 names: all entered, in the file's order, each filed under a member of their own", async () => {
    const { c, res, seen } = await imported("long list", 1200);
    expect(res.imported).toBe(1200);
    const field = await prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { name: true, seed: true, handicap: true, memberId: true } });
    expect(field.map((p) => p.name)).toEqual(names(1200));
    expect(field.map((p) => p.seed)).toEqual(Array.from({ length: 1200 }, (_, i) => i + 1));
    expect(field.map((p) => p.handicap)).toEqual(Array.from({ length: 1200 }, (_, i) => i % 30));
    expect(new Set(field.map((p) => p.memberId)).size, "two entries were filed under one member").toBe(1200);
    expect(seen.entryWrites, "the entries were written a row at a time inside the entry lock, which is held for five seconds at most").toBe(1);
  }, 300_000);

  /*
   * THE LONGEST LIST THE APP TAKES (24 Dec 2026, A4). 5,000 rows of some fourteen columns are more values than PostgreSQL takes in one
   * statement, so this one press rests on the one write being cut up on its way to the database, and on all of it fitting inside the
   * lock's five seconds: neither can be seen at 1,200. Guests, because what is asked is the write and not who each line is.
   */
  it("as many rows as a file may hold: all entered, in the file's order, in the one write", async () => {
    const { c, res, seen } = await imported("longest list", MAX_CSV_ROWS, "guest");
    expect(res.imported).toBe(MAX_CSV_ROWS);
    const field = await prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { name: true, seed: true } });
    expect(field.length).toBe(MAX_CSV_ROWS);
    // One comparison and not five thousand: the first that is out of its place is what is printed.
    const out = field.findIndex((p, i) => p.name !== golfer(i) || p.seed !== i + 1);
    expect(out < 0 ? "all in their places" : `${field[out].name} is number ${field[out].seed}, row ${out + 1} of the file`).toBe("all in their places");
    expect(seen.entryWrites, "the entries were written a row at a time inside the entry lock").toBe(1);
  }, 600_000);

  it("the members list is read as often for 40 lines as for one", async () => {
    const one = await imported("one line", 1);
    const forty = await imported("forty lines", 40);
    expect(forty.res.imported).toBe(40);
    // The control: the reads are seen at all.
    expect(one.seen.memberLists).toBeGreaterThan(0);
    expect(forty.seen.memberLists, "the members list is read again for each line of the file").toBe(one.seen.memberLists);
  });

  /*
   * The list is read once, so what an earlier line put on it has to be there for the next one, as it was when every line read the
   * club again. The first row is a name the club has just been given; the second a handicap ID it has just been given.
   */
  it("a line with the name of a member an earlier line has just made is not made a second one: it is entered, and named", async () => {
    const c = await club(prisma, organizerId, "made by an earlier line", 0);
    await asTheSecretary(jar, organizerId, c.eventId);
    const who = `${MARK} Wren Alder`;
    const res = await importCsvSignups(csv("name,handicap,handicap id", `${who},10,7001`, `${who},20,7002`));
    expect(res.error).toBeUndefined();
    expect(res).toMatchObject({ imported: 2, notLinked: [{ name: who, lines: 1 }] });
    const members = await prisma.member.findMany({ where: { organizationId: c.orgId }, select: { id: true, ghin: true, handicap: true } });
    expect(members.map(({ ghin, handicap }) => ({ ghin, handicap }))).toEqual([{ ghin: "7001", handicap: 10 }]);
    const field = await prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { memberId: true } });
    expect(field.map((p) => p.memberId)).toEqual([members[0].id, null]);
  });

  it("a handicap ID an earlier line has just put on one member is not put on another", async () => {
    const c = await club(prisma, organizerId, "filled by an earlier line", 0);
    const ash = await hold(prisma, c, { name: `${MARK} Ash Reed`, handicap: 10 });
    const bea = await hold(prisma, c, { name: `${MARK} Bea Reed`, handicap: 10 });
    await asTheSecretary(jar, organizerId, c.eventId);
    const res = await importCsvSignups(csv("name,handicap,handicap id", `${MARK} Ash Reed,10,7001`, `${MARK} Bea Reed,10,7001`));
    expect(res.error).toBeUndefined();
    expect(res.imported).toBe(2);
    expect((await member(prisma, ash)).ghin).toBe("7001");
    expect((await member(prisma, bea)).ghin, "one handicap ID on two members").toBe("");
  });
});

describe("the field added to Members", () => {
  const added = async (label: string, n: number) => {
    const c = await club(prisma, organizerId, label, 0);
    await prisma.player.createMany({ data: names(n).map((name, i) => ({ eventId: c.eventId, name, email: "", standing: "member", handicap: i % 30, seed: i + 1, status: "confirmed" })) });
    await asTheSecretary(jar, organizerId, c.eventId);
    counting.memberLists = 0;
    const res = await addFieldToRoster();
    const reads = counting.memberLists;
    expect(res).toMatchObject({ ok: true, added: n, linked: n, notAdded: [] });
    return reads;
  };

  it("the members list is read as often for 40 players as for one, and each one added is counted", async () => {
    const one = await added("field of one", 1);
    expect(one).toBeGreaterThan(0);
    expect(await added("field of forty", 40), "the members list is read again for each player of the field").toBe(one);
  });
});
