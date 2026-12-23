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

import { addSignup, importCsvSignups } from "@/app/actions/tournament";
import { registerForEvent } from "@/app/actions/register";
import {
  MARK,
  at,
  TOM,
  FATHER,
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
  bothOrdersReached,
  csv,
  type Toms,
} from "./entries-doors-fixtures";

/**
 * TWO PEOPLE OF ONE NAME, AT THE ENTRIES DOORS: WHAT THEY ALREADY GET RIGHT (22 Dec 2026), ON REAL ROWS.
 *
 * The cases beside `entries-doors-two-of-one-name.audit.test.ts`, which are red until the cure. These are green on main and
 * must stay green through it: a cure that stops matching by the name alone must still know the one member of a name, a
 * names-only file sent twice must still enter nobody twice, and the entry link must never begin to file a stranger who types a
 * member's name under that member. In a file of their own so that they can be proved, by a planted fault, before the cure.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/entries-doors-two-of-one-name-controls.audit.test.ts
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

describe("Add player: what stays", () => {
  it("the father's email, typed in capitals, is the father; the son is not written", async () => {
    const wrong: string[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "add email caps", { ...FATHER, email: at("dad") });
      await asTheSecretary(jar, organizerId, t.eventId);
      const r = await addSignup({ name: TOM, email: at("dad").toUpperCase(), handicap: 13.0 });
      expect(r.ok, `${order}: ${r.error}`).toBe(true);
      const [father, son, entries] = await Promise.all([member(prisma, t.father), member(prisma, t.son), entriesOf(prisma, t)]);
      if (father.handicap !== 13.0) wrong.push(`${order}: the father kept ${father.handicap}, not 13.0`);
      if (son.handicap !== 20.1) wrong.push(`${order}: the son was given ${son.handicap}`);
      if (filedUnder(t, entries[0]?.memberId) !== "the father") wrong.push(`${order}: the entry was filed under ${filedUnder(t, entries[0]?.memberId)}`);
    }
    expect(wrong, "the address no longer found its member").toEqual([]);
  });

  it("one member of the name, typed in small letters, is that member: written, filed, no second record", async () => {
    const c = await club(prisma, organizerId, "add one tom");
    const tom = await hold(prisma, c, { name: TOM, handicap: 12.4 });
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await addSignup({ name: TOM.toLowerCase(), handicap: 13.0 });
    expect(r.ok, r.error).toBe(true);
    const [held, entries, toms] = await Promise.all([member(prisma, tom), entriesOf(prisma, c), membersNamed(prisma, c, TOM)]);
    expect(toms, "one Tom Hale held, and the entry made a second").toBe(1);
    expect(entries[0]?.memberId, "the entry was not filed under the one Tom Hale").toBe(tom);
    expect(held.handicap, "the one Tom Hale was not given the index entered for him").toBe(13.0);
  });

  it("the father entered, and an Add of his own ID written with zeros in front (007001): refused as already in the field", async () => {
    const wrong: string[] = [];
    const played: Toms[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "add father again zeros");
      played.push(t);
      await prisma.player.create({
        data: { eventId: t.eventId, memberId: t.father, name: TOM, ghin: "7001", handicap: 12.4, seed: 1, status: "confirmed" },
      });
      await asTheSecretary(jar, organizerId, t.eventId);
      const r = await addSignup({ name: TOM, ghin: "007001", handicap: 13.0 });
      if (r.ok) wrong.push(`${order}: the father was entered a second time because his ID was written with zeros in front`);
      else if (!(r.error ?? "").includes("is already in the field")) wrong.push(`${order}: refused as "${r.error}", not as already in the field`);
      const [father, entries] = await Promise.all([member(prisma, t.father), entriesOf(prisma, t)]);
      if (entries.length !== 1) wrong.push(`${order}: ${entries.length} entries`);
      if (father.handicap !== 12.4) wrong.push(`${order}: a refused Add wrote ${father.handicap} on the father`);
    }
    wrong.push(...bothOrdersReached(played));
    expect(wrong, "zeros in front made the same man another").toEqual([]);
  });

  it("a guest of the name is filed under neither member and writes on neither", async () => {
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "add guest");
      await asTheSecretary(jar, organizerId, t.eventId);
      const r = await addSignup({ name: TOM, handicap: 16.0, standing: "guest" });
      expect(r.ok, `${order}: ${r.error}`).toBe(true);
      const [father, son, entries] = await Promise.all([member(prisma, t.father), member(prisma, t.son), entriesOf(prisma, t)]);
      expect(father.handicap, `${order}: a guest's index was written on the father`).toBe(12.4);
      expect(son.handicap, `${order}: a guest's index was written on the son`).toBe(20.1);
      expect(filedUnder(t, entries[0]?.memberId), `${order}: a guest was filed under a member`).not.toMatch(/^the (father|son)$/);
    }
  });
});

describe("the entry list: what stays", () => {
  it("a names-only file sent twice enters nobody the second time", async () => {
    const c = await club(prisma, organizerId, "list twice");
    const ann = await hold(prisma, c, { name: `${MARK} Ann Lowe`, handicap: 10.0 });
    const bea = await hold(prisma, c, { name: `${MARK} Bea Marsh`, handicap: 14.0 });
    await asTheSecretary(jar, organizerId, c.eventId);
    const file = csv("name,handicap", `${MARK} Ann Lowe,10.5`, `${MARK} Bea Marsh,14.5`);
    const first = await importCsvSignups(file);
    expect(first.error).toBeUndefined();
    expect(first.imported).toBe(2);
    const second = await importCsvSignups(file);
    expect(second.error).toBeUndefined();
    expect(second.imported, "the same file, sent again, entered people a second time").toBe(0);
    expect(await prisma.player.count({ where: { eventId: c.eventId } })).toBe(2);
    expect((await member(prisma, ann)).handicap, "the one Ann Lowe was not given her line's index").toBe(10.5);
    expect((await member(prisma, bea)).handicap, "the one Bea Marsh was not given her line's index").toBe(14.5);
  });

  it("one line written twice, word for word, is one person", async () => {
    const c = await club(prisma, organizerId, "list word for word");
    const tom = await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    await asTheSecretary(jar, organizerId, c.eventId);
    const res = await importCsvSignups(csv("name,handicap id,handicap", `${TOM},7001,12.0`, `${TOM},7001,12.0`));
    expect(res.error).toBeUndefined();
    const entries = await entriesOf(prisma, c);
    expect(entries, "one line written twice entered two people").toHaveLength(1);
    expect(entries[0].memberId).toBe(tom);
    expect((await member(prisma, tom)).handicap).toBe(12.0);
    expect(await membersNamed(prisma, c, TOM)).toBe(1);
  });
});

describe("the entry link: what stays", () => {
  it("an entrant with an address of their own, typing a member's name, writes nothing on that member and is not filed under them", async () => {
    const c = await club(prisma, organizerId, "link stranger");
    const tom = await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    await provedAs(prisma, jar, at("stranger"), TOM);
    const r = await registerForEvent(c.token, {
      name: TOM,
      email: at("stranger"),
      handicap: "30",
      handicapType: "18",
      phone: "+1 555 0101",
      preferredTee: "White",
    });
    expect(r.ok, r.error).toBe(true);
    const [held, entries] = await Promise.all([member(prisma, tom), entriesOf(prisma, c)]);
    expect(held.email, "the member's record was given the entrant's address").toBe("");
    expect(held.phone, "the member's record was given the entrant's mobile").toBe("");
    expect(held.handicap).toBe(12.4);
    expect(held.preferredTee).toBe("");
    expect(entries[0]?.memberId, "the entrant was filed under the member who has that name").not.toBe(tom);
  });
});
