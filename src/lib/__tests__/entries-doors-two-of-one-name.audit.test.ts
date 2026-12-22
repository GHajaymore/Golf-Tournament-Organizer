import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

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
}));
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { addSignup, updateSignup, importCsvSignups } from "@/app/actions/tournament";
import { registerForEvent } from "@/app/actions/register";
import {
  MARK,
  at,
  TOM,
  PAT,
  JOSE_ACCENTED,
  JOSE_PLAIN,
  ORDERS,
  cleanup,
  secretary,
  club,
  asTheSecretary,
  provedAs,
  hold,
  member,
  membersNamed,
  entriesOf,
  twoToms,
  filedUnder,
  csv,
} from "./entries-doors-fixtures";

/**
 * TWO PEOPLE OF ONE NAME, AT THE ENTRIES DOORS (22 Dec 2026), ON REAL ROWS. Written before the cure: every row here is
 * expected RED on main, each printing the fault in its own words. What the doors already get right is held in
 * `entries-doors-two-of-one-name-controls.audit.test.ts`.
 *
 * Every door that puts somebody in a tournament also finds them on the club's members list. Today that finding is its own:
 * by email without looking at the name, or by the name alone, taking whichever member of the name the database gives first.
 * So a club that holds a father and a son of one name has one of them written over by an entry that was the other's, an entry
 * list drops the second person of a name as a "duplicate", and somebody on a shared family address is filed on the other
 * person's record. The members import already answers "who is this?" by one rule; these doors are to ask the same rule.
 *
 * What the club must get, from the rule this app keeps for who is who (the name first, then the handicap ID, then the email,
 * then the member number; a name alone tells two members of that name apart from nothing):
 *   - a line that fits one member better than the other is that member, and nobody else is written;
 *   - a line nothing tells apart writes no member at all, and the entry still stands;
 *   - an email never makes two first names one person.
 *
 * Where the database's choice of "first" decides the outcome today, the row is played twice, with the two members made in
 * each order, so it cannot pass by luck.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/entries-doors-two-of-one-name.audit.test.ts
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

/* ------------------------------------------------------------------ Add player, by the secretary */

describe("Add player: two members of one name", () => {
  it("a name alone, with a father and a son of that name held, writes on neither, adds no third, and the entry stands", async () => {
    const wrong: string[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "add name alone");
      await asTheSecretary(jar, organizerId, t.eventId);
      const r = await addSignup({ name: TOM, handicap: 16.0 });
      expect(r.ok, `${order}: ${r.error}`).toBe(true);
      const [father, son, entries, toms] = await Promise.all([member(prisma, t.father), member(prisma, t.son), entriesOf(prisma, t), membersNamed(prisma, t, TOM)]);
      if (father.handicap !== 12.4) wrong.push(`${order}: the father's handicap became ${father.handicap} from an entry that named only "Tom Hale"`);
      if (son.handicap !== 20.1) wrong.push(`${order}: the son's handicap became ${son.handicap} from an entry that named only "Tom Hale"`);
      if (entries.length !== 1) wrong.push(`${order}: ${entries.length} entries, not 1`);
      const under = filedUnder(t, entries[0]?.memberId);
      if (under === "the father" || under === "the son") wrong.push(`${order}: the entry was filed under ${under} on the name alone`);
      if (toms !== 2) wrong.push(`${order}: ${toms} members called Tom Hale, not 2 (nothing tells this entry apart, so no member is written)`);
    }
    expect(wrong, "a name alone chose one of two members of that name").toEqual([]);
  });

  it("the son's handicap ID, as held and with the zeros a spreadsheet adds, is the son: the father is not written", async () => {
    const wrong: string[] = [];
    for (const typed of ["7002", "007002"]) {
      for (const order of ORDERS) {
        const t = await twoToms(prisma, organizerId, order, `add id ${typed}`);
        await asTheSecretary(jar, organizerId, t.eventId);
        const r = await addSignup({ name: TOM, ghin: typed, handicap: 19.0 });
        expect(r.ok, `${order}, ID ${typed}: ${r.error}`).toBe(true);
        const [father, son, entries] = await Promise.all([member(prisma, t.father), member(prisma, t.son), entriesOf(prisma, t)]);
        if (father.handicap !== 12.4) wrong.push(`${order}, ID ${typed}: the father (ID 7001) was given the son's 19.0`);
        if (son.handicap !== 19.0) wrong.push(`${order}, ID ${typed}: the son (ID 7002) kept ${son.handicap}, not the 19.0 entered for him`);
        if (father.ghin !== "7001") wrong.push(`${order}, ID ${typed}: the father's handicap ID became ${father.ghin}`);
        const under = filedUnder(t, entries[0]?.memberId);
        if (under !== "the son") wrong.push(`${order}, ID ${typed}: the entry was filed under ${under}, not the son`);
      }
    }
    expect(wrong, "the handicap ID told the two apart and was not asked").toEqual([]);
  });

  it("an email another first name holds (a family address) does not make Tom into Pat: Pat is not written", async () => {
    const c = await club(prisma, organizerId, "add family email");
    const pat = await hold(prisma, c, { name: PAT, email: at("hales"), handicap: 30.0 });
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await addSignup({ name: TOM, email: at("hales"), handicap: 12.0 });
    expect(r.ok, r.error).toBe(true);
    const [held, entries] = await Promise.all([member(prisma, pat), entriesOf(prisma, c)]);
    const wrong: string[] = [];
    if (held.handicap !== 30.0) wrong.push(`Pat Hale's handicap became ${held.handicap}, from Tom Hale's entry on the family address`);
    if (held.name !== PAT) wrong.push(`Pat Hale's record was renamed "${held.name}"`);
    if (entries[0]?.memberId === pat) wrong.push("Tom Hale's entry was filed under Pat Hale's record because they share an address");
    expect(wrong, "an email matched without the name").toEqual([]);
  });

  it("one member written with accents is the same person typed without them: no second record", async () => {
    const c = await club(prisma, organizerId, "add accents");
    const jose = await hold(prisma, c, { name: JOSE_ACCENTED, handicap: 10.0 });
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await addSignup({ name: JOSE_PLAIN, handicap: 11.0 });
    expect(r.ok, r.error).toBe(true);
    const [held, entries, named] = await Promise.all([
      member(prisma, jose),
      entriesOf(prisma, c),
      prisma.member.count({ where: { organizationId: c.orgId, name: { in: [JOSE_ACCENTED, JOSE_PLAIN] } } }),
    ]);
    const wrong: string[] = [];
    if (named !== 1) wrong.push(`${named} members for one José Núñez: the name typed without its accents made a second record`);
    if (held.handicap !== 11.0) wrong.push(`José Núñez kept ${held.handicap}, not the 11.0 entered for him`);
    if (entries[0]?.memberId !== jose) wrong.push("the entry was not filed under José Núñez");
    expect(wrong, "accents decided who the person is").toEqual([]);
  });

  it("two members whose names differ only by accents, an entry in small letters without them: neither is written", async () => {
    const c = await club(prisma, organizerId, "add accents two");
    const accented = await hold(prisma, c, { name: JOSE_ACCENTED, handicap: 10.0 });
    const plain = await hold(prisma, c, { name: JOSE_PLAIN, handicap: 25.0 });
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await addSignup({ name: JOSE_PLAIN.toLowerCase(), handicap: 14.0 });
    expect(r.ok, r.error).toBe(true);
    const [a, p, entries, named] = await Promise.all([
      member(prisma, accented),
      member(prisma, plain),
      entriesOf(prisma, c),
      prisma.member.count({ where: { organizationId: c.orgId, name: { startsWith: `${MARK} Jos` } } }),
    ]);
    const wrong: string[] = [];
    if (a.handicap !== 10.0) wrong.push(`"José Núñez" was given ${a.handicap}`);
    if (p.handicap !== 25.0) wrong.push(`"Jose Nunez" was given ${p.handicap} from an entry that only matched him by capitals`);
    if (entries[0]?.memberId === accented || entries[0]?.memberId === plain) wrong.push("the entry was filed under one of the two on the name alone");
    if (named !== 2) wrong.push(`${named} members of the name, not 2`);
    expect(wrong, "capitals and accents chose one of two").toEqual([]);
  });
});

/* ------------------------------------------------------------------ Edit, by the secretary */

describe("Edit an entry: two members of one name", () => {
  it("the son's entry, given a mobile, stays the son's: the father is not written and the entry does not move to him", async () => {
    const wrong: string[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "edit");
      const entry = await prisma.player.create({
        data: { eventId: t.eventId, memberId: t.son, name: TOM, ghin: "7002", handicap: 20.1, seed: 1, status: "confirmed" },
        select: { id: true },
      });
      await asTheSecretary(jar, organizerId, t.eventId);
      const r = await updateSignup(entry.id, { phone: "+1 555 0102" });
      expect(r.ok, `${order}: ${r.error}`).toBe(true);
      const [father, after] = await Promise.all([
        member(prisma, t.father),
        prisma.player.findUniqueOrThrow({ where: { id: entry.id }, select: { memberId: true } }),
      ]);
      if (father.phone !== "") wrong.push(`${order}: the son's mobile was written on the father's record`);
      if (father.ghin !== "7001") wrong.push(`${order}: the father's handicap ID became ${father.ghin}`);
      const under = filedUnder(t, after.memberId);
      if (under !== "the son") wrong.push(`${order}: the son's entry moved to ${under} after an edit of its mobile`);
    }
    expect(wrong, "an edit found the member again by the name alone").toEqual([]);
  });
});

/* ------------------------------------------------------------------ The entry list (a file) */

describe("the entry list: two people of one name", () => {
  it("a father and a son on two lines, with their numbers and IDs (as held, and with zeros in front): both enter, each on his own record", async () => {
    const wrong: string[] = [];
    for (const zeros of ["", "00"]) {
      for (const order of ORDERS) {
        const t = await twoToms(prisma, organizerId, order, `list both${zeros ? " zeros" : ""}`);
        await asTheSecretary(jar, organizerId, t.eventId);
        const res = await importCsvSignups(
          csv("name,member number,handicap id,handicap", `${TOM},101,${zeros}7001,12.0`, `${TOM},102,${zeros}7002,20.5`),
        );
        const tag = `${order}${zeros ? ", IDs written with zeros in front" : ""}`;
        expect(res.error, tag).toBeUndefined();
        const [father, son, entries] = await Promise.all([member(prisma, t.father), member(prisma, t.son), entriesOf(prisma, t)]);
        if (res.imported !== 2 || res.skippedDuplicates !== 0) {
          wrong.push(`${tag}: imported ${res.imported}, skipped ${res.skippedDuplicates} as duplicates: the son was dropped as a duplicate of his father`);
        }
        if (entries.length !== 2) wrong.push(`${tag}: ${entries.length} entries, not 2`);
        if (father.handicap !== 12.0) wrong.push(`${tag}: the father has ${father.handicap}, not his line's 12.0`);
        if (son.handicap !== 20.5) wrong.push(`${tag}: the son has ${son.handicap}, not his line's 20.5`);
        const unders = entries.map((e) => filedUnder(t, e.memberId)).sort();
        if (unders.join(",") !== "the father,the son") wrong.push(`${tag}: the entries are filed under ${unders.join(" and ")}`);
      }
    }
    expect(wrong, "the entry list kept one person of a name").toEqual([]);
  });

  it('the father already entered, a file with the son: the son enters (today: "Imported 0, skipped 1 duplicate")', async () => {
    const wrong: string[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "list son after father");
      await prisma.player.create({
        data: { eventId: t.eventId, memberId: t.father, name: TOM, ghin: "7001", handicap: 12.4, seed: 1, status: "confirmed" },
      });
      await asTheSecretary(jar, organizerId, t.eventId);
      const res = await importCsvSignups(csv("name,handicap id,handicap", `${TOM},7002,20.5`));
      expect(res.error, order).toBeUndefined();
      const [father, son, entries] = await Promise.all([member(prisma, t.father), member(prisma, t.son), entriesOf(prisma, t)]);
      if (res.imported !== 1) {
        wrong.push(`${order}: imported ${res.imported}, skipped ${res.skippedDuplicates} as a duplicate: the son, with his own handicap ID, was turned away as his father`);
      }
      if (entries.length !== 2) wrong.push(`${order}: ${entries.length} entries, not 2`);
      if (father.handicap !== 12.4) wrong.push(`${order}: the father was given ${father.handicap}`);
      if (son.handicap !== 20.5) wrong.push(`${order}: the son has ${son.handicap}, not his line's 20.5`);
    }
    expect(wrong, "a second person of one name was not let in").toEqual([]);
  });

  it("two lines of the name with nothing to tell them apart, two members of it held: both enter, and neither member is written", async () => {
    const wrong: string[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "list two lines no signs");
      await asTheSecretary(jar, organizerId, t.eventId);
      const res = await importCsvSignups(csv("name,handicap", `${TOM},15.0`, `${TOM},22.0`));
      expect(res.error, order).toBeUndefined();
      const [father, son, entries] = await Promise.all([member(prisma, t.father), member(prisma, t.son), entriesOf(prisma, t)]);
      if (res.imported !== 2) wrong.push(`${order}: imported ${res.imported}, skipped ${res.skippedDuplicates} as duplicates`);
      if (father.handicap !== 12.4) wrong.push(`${order}: the father was given ${father.handicap} from a line that named only "Tom Hale"`);
      if (son.handicap !== 20.1) wrong.push(`${order}: the son was given ${son.handicap} from a line that named only "Tom Hale"`);
      const filed = entries.map((e) => filedUnder(t, e.memberId)).filter((u) => u === "the father" || u === "the son");
      if (filed.length > 0) wrong.push(`${order}: an entry was filed under ${filed.join(" and ")} on the name alone`);
    }
    expect(wrong, "the list chose, by name alone, which of two members a line was").toEqual([]);
  });

  it("a line on a family address another first name holds, the address in capitals: Pat is not written and Tom is not filed as Pat", async () => {
    const c = await club(prisma, organizerId, "list family email");
    const pat = await hold(prisma, c, { name: PAT, email: at("hales"), handicap: 30.0 });
    await asTheSecretary(jar, organizerId, c.eventId);
    const res = await importCsvSignups(csv("name,email,handicap", `${TOM},${at("hales").toUpperCase()},12.0`));
    expect(res.error).toBeUndefined();
    const [held, entries] = await Promise.all([member(prisma, pat), entriesOf(prisma, c)]);
    const wrong: string[] = [];
    if (held.handicap !== 30.0) wrong.push(`Pat Hale's handicap became ${held.handicap}, from Tom Hale's line on the family address`);
    const toms = entries.filter((e) => e.name === TOM);
    if (toms.length !== 1) wrong.push(`${toms.length} entries for Tom Hale, not 1`);
    if (toms.some((e) => e.memberId === pat)) wrong.push("Tom Hale's entry was filed under Pat Hale's record");
    expect(wrong, "an email matched without the name").toEqual([]);
  });
});

/* ------------------------------------------------------------------ The entry link (the public) */

describe("the entry link: one family address, two people", () => {
  it("Tom's entry on the address Pat holds writes nothing on Pat's record and is not filed under it", async () => {
    const c = await club(prisma, organizerId, "link family email");
    const pat = await hold(prisma, c, { name: PAT, email: at("family"), handicap: 30.0 });
    await provedAs(prisma, jar, at("family"), TOM);
    const r = await registerForEvent(c.token, {
      name: TOM,
      email: at("family"),
      handicap: "12",
      handicapType: "18",
      phone: "+1 555 0103",
      preferredTee: "Red",
    });
    expect(r.ok, r.error).toBe(true);
    const [held, entries] = await Promise.all([member(prisma, pat), entriesOf(prisma, c)]);
    const wrong: string[] = [];
    if (held.phone !== "") wrong.push("Tom Hale's mobile was written on Pat Hale's record");
    if (held.preferredTee !== "") wrong.push("Tom Hale's tee was written on Pat Hale's record");
    if (held.name !== PAT) wrong.push(`Pat Hale's record was renamed "${held.name}"`);
    if (entries[0]?.memberId === pat) wrong.push("Tom Hale's entry was filed under Pat Hale's record because they share an address");
    expect(wrong, "the entry link matched an email without the name").toEqual([]);
  });
});
