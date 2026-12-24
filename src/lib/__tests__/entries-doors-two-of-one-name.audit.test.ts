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

import { addSignup, removeSignup, reinstateWithdrawn, updateSignup, importCsvSignups, type SignupPatch } from "@/app/actions/tournament";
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
  bothOrdersReached,
  csv,
  type Club,
  type Toms,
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
    const played: Toms[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "add name alone");
      played.push(t);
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
    wrong.push(...bothOrdersReached(played));
    expect(wrong, "a name alone chose one of two members of that name").toEqual([]);
  });

  it("the son's handicap ID, as held and with the zeros a spreadsheet adds, is the son: the father is not written", async () => {
    const wrong: string[] = [];
    for (const typed of ["7002", "007002"]) {
      const played: Toms[] = [];
      for (const order of ORDERS) {
        const t = await twoToms(prisma, organizerId, order, `add id ${typed}`);
        played.push(t);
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
      wrong.push(...bothOrdersReached(played).map((w) => `ID ${typed}: ${w}`));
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

/* ------------------------------------------------------------------ Add player, a namesake already in the field */

/** The father, already entered and filed under his own record, as an earlier Add would have left him. */
const enterTheFather = (t: Toms, status = "confirmed", ghin = "7001") =>
  prisma.player.create({
    data: { eventId: t.eventId, memberId: ghin ? t.father : null, name: TOM, ghin, handicap: 12.4, seed: 1, status },
    select: { id: true },
  });

describe("Add player: the father is already in the field", () => {
  it("the son, with his own handicap ID, enters and is filed under the son (today: refused as already in the field)", async () => {
    const wrong: string[] = [];
    const played: Toms[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "add son beside father");
      played.push(t);
      await enterTheFather(t);
      await asTheSecretary(jar, organizerId, t.eventId);
      const r = await addSignup({ name: TOM, ghin: "7002", handicap: 20.5 });
      if (!r.ok) wrong.push(`${order}: the son, with his own handicap ID, was refused: "${r.error}"`);
      const entries = await entriesOf(prisma, t);
      if (entries.length !== 2) wrong.push(`${order}: ${entries.length} Tom Hales in the field, not 2`);
      else if (filedUnder(t, entries[1].memberId) !== "the son") wrong.push(`${order}: the son's entry is filed under ${filedUnder(t, entries[1].memberId)}`);
      if ((await member(prisma, t.father)).handicap !== 12.4) wrong.push(`${order}: the father was given the son's index`);
    }
    wrong.push(...bothOrdersReached(played));
    expect(wrong, "a second person of one name could not be added beside the first").toEqual([]);
  });

  it("a name with nothing else is refused, with the way out in words, and nothing is written", async () => {
    const wrong: string[] = [];
    const cases: Array<{ entered: string; ghin: string; inMembers: boolean; wayOut: string }> = [
      {
        entered: "the father, with his handicap ID",
        ghin: "7001",
        inMembers: true,
        wayOut: "If this is a different Tom Hale, add a handicap ID and press Add again.",
      },
      {
        entered: "the father, with no handicap ID in Members",
        ghin: "",
        inMembers: true,
        wayOut: "first put a handicap ID on the one already entered, in Members. Then add this one with a handicap ID.",
      },
      {
        entered: "a Tom Hale filed under nobody in Members",
        ghin: "",
        inMembers: false,
        wayOut: "add their email and press Add again. With no email, remove the one already entered and add both, each with a handicap ID.",
      },
    ];
    for (const c of cases) {
      const t = await twoToms(prisma, organizerId, "father made first", `add name only ${c.ghin || (c.inMembers ? "no id" : "nobody")}`);
      if (c.inMembers && !c.ghin) await prisma.member.update({ where: { id: t.father }, data: { ghin: "" } });
      const entered = await enterTheFather(t, "confirmed", c.ghin);
      if (c.inMembers) await prisma.player.update({ where: { id: entered.id }, data: { memberId: t.father } });
      await asTheSecretary(jar, organizerId, t.eventId);
      const r = await addSignup({ name: TOM, handicap: 16.0 });
      if (r.ok) wrong.push(`${c.entered} entered: a second Tom Hale with nothing to tell him apart was added`);
      // The names in the words carry the fixture's mark; the sentence around them is the ruled one.
      else if (!(r.error ?? "").split(`${MARK} `).join("").includes(c.wayOut)) {
        wrong.push(`${c.entered} entered: refused as "${r.error}", without the way out ("${c.wayOut}")`);
      }
      const [father, son, entries] = await Promise.all([member(prisma, t.father), member(prisma, t.son), entriesOf(prisma, t)]);
      if (father.handicap !== 12.4 || son.handicap !== 20.1) wrong.push(`${c.entered} entered: a refused Add wrote a handicap`);
      if (entries.length !== 1) wrong.push(`${c.entered} entered: ${entries.length} entries after a refusal`);
    }
    expect(wrong, "the refusal does not tell the secretary how to add a different person of the name").toEqual([]);
  });

  it("one filed under nobody in Members is already in the field: each way out the words give lets the second person in", async () => {
    // By an email on the new one.
    const byEmail = await twoToms(prisma, organizerId, "father made first", "way out by email");
    await enterTheFather(byEmail, "confirmed", "");
    await asTheSecretary(jar, organizerId, byEmail.eventId);
    expect((await addSignup({ name: TOM, handicap: 20.5 })).ok, "control: the name alone is still refused").toBe(false);
    const son = await addSignup({ name: TOM, email: at("way-out-son"), handicap: 20.5 });
    expect(son.ok, son.error).toBe(true);
    expect(await entriesOf(prisma, byEmail)).toHaveLength(2);

    // With no email: out, and both in again with their handicap IDs.
    const byId = await twoToms(prisma, organizerId, "father made first", "way out by id");
    const entered = await enterTheFather(byId, "confirmed", "");
    await asTheSecretary(jar, organizerId, byId.eventId);
    expect(await removeSignup(entered.id)).toMatchObject({ ok: true, outcome: "deleted" });
    const both = [await addSignup({ name: TOM, ghin: "7001", handicap: 12.4 }), await addSignup({ name: TOM, ghin: "7002", handicap: 20.1 })];
    expect(both.map((r) => r.error ?? "in")).toEqual(["in", "in"]);
    expect((await entriesOf(prisma, byId)).map((e) => filedUnder(byId, e.memberId))).toEqual(["the father", "the son"]);
  });

  it("the father entered and withdrawn: the son, with his own ID, enters, is not told to Put back, and the father's entry stays withdrawn", async () => {
    const wrong: string[] = [];
    const played: Toms[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "add son beside withdrawn father");
      played.push(t);
      const fatherEntry = await enterTheFather(t, "withdrawn");
      await asTheSecretary(jar, organizerId, t.eventId);
      const r = await addSignup({ name: TOM, ghin: "7002", handicap: 20.5 });
      if (!r.ok) wrong.push(`${order}: the son was refused: "${r.error}"`);
      const [entries, father] = await Promise.all([
        entriesOf(prisma, t),
        prisma.player.findUniqueOrThrow({ where: { id: fatherEntry.id }, select: { status: true, memberId: true } }),
      ]);
      const sons = entries.filter((e) => e.memberId === t.son);
      if (sons.length !== 1) wrong.push(`${order}: ${sons.length} entries filed under the son, not 1`);
      if (father.status !== "withdrawn" || father.memberId !== t.father) wrong.push(`${order}: the father's withdrawn entry changed (${father.status})`);
    }
    wrong.push(...bothOrdersReached(played));
    expect(wrong, "the son was sent to Put back his father").toEqual([]);
  });
});

/** Published, with a round and nobody's card in: a removal is a withdrawal now, and a late entry is still taken. */
async function goLive(c: Club) {
  await prisma.stage.create({ data: { eventId: c.eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  await prisma.event.update({ where: { id: c.eventId }, data: { status: "live" } });
}

describe("Add player once the tournament is under way: one entered that nothing is known of", () => {
  const SECOND_WAY = "add their email and press Add again. With no email, withdraw the one already entered and add both, each with a handicap ID.";

  it("ADD-1 and ADD-2 the way out in the words can be followed: he is withdrawn, and both go in, each with a handicap ID", async () => {
    const t = await twoToms(prisma, organizerId, "father made first", "under way way out");
    const entered = await enterTheFather(t, "confirmed", "");
    await goLive(t);
    await asTheSecretary(jar, organizerId, t.eventId);
    const refused = await addSignup({ name: TOM, handicap: 20.5 });
    expect([refused.ok, (refused.error ?? "").endsWith(SECOND_WAY)], refused.error).toEqual([false, true]);
    expect(await removeSignup(entered.id)).toMatchObject({ ok: true, outcome: "withdrawn" });
    const both = [await addSignup({ name: TOM, ghin: "7001", handicap: 12.4 }), await addSignup({ name: TOM, ghin: "7002", handicap: 20.1 })];
    expect(both.map((r) => r.error ?? "in"), "the words sent the secretary to a press that refuses").toEqual(["in", "in"]);
    expect((await entriesOf(prisma, t)).map((e) => [e.status, filedUnder(t, e.memberId)])).toEqual([["withdrawn", "no member"], ["confirmed", "the father"], ["confirmed", "the son"]]);
    // Put back is as it was: his own row, back in the field.
    expect(await reinstateWithdrawn(entered.id)).toMatchObject({ ok: true });
    expect((await entriesOf(prisma, t)).map((e) => e.status)).toEqual(["confirmed", "confirmed", "confirmed"]);
  });

  it("ADD-3 and the other controls: refused as before wherever the new one has no handicap ID, or anything tells who the entry is", async () => {
    const PUT_BACK = "has withdrawn — press Put back beside their name under Withdrawn";
    const cases: Array<{ what: string; status?: string; ghin?: string; email?: string; filedUnderFather?: true; add: { ghin?: string }; says: string }> = [
      { what: "ADD-3 nothing on either", add: {}, says: PUT_BACK },
      { what: "a withdrawn entry with an email", email: at("under-way-email"), add: { ghin: "7001" }, says: PUT_BACK },
      { what: "a withdrawn entry with that handicap ID", ghin: "7001", add: { ghin: "7001" }, says: PUT_BACK },
      { what: "a withdrawn entry filed under a member with no handicap ID", filedUnderFather: true, add: { ghin: "7001" }, says: PUT_BACK },
      { what: "still in the field", status: "confirmed", add: { ghin: "7001" }, says: SECOND_WAY },
      { what: "still in the field, with an email: only the way that works is said", status: "confirmed", email: at("under-way-in"), add: { ghin: "7001" }, says: "add their email and press Add again." },
    ];
    const wrong: string[] = [];
    for (const [i, c] of cases.entries()) {
      const t = await twoToms(prisma, organizerId, "father made first", `under way control ${i}`);
      if (c.filedUnderFather) await prisma.member.update({ where: { id: t.father }, data: { ghin: "" } });
      await prisma.player.create({
        data: { eventId: t.eventId, memberId: c.filedUnderFather ? t.father : null, name: TOM, ghin: c.ghin ?? "", email: c.email ?? "", handicap: 12.4, seed: 1, status: c.status ?? "withdrawn" },
      });
      await goLive(t);
      await asTheSecretary(jar, organizerId, t.eventId);
      const r = await addSignup({ name: TOM, handicap: 12.4, ...c.add });
      if (r.ok) wrong.push(`${c.what}: a second entry was made`);
      else if (!(r.error ?? "").includes(c.says) || (c.status && !(r.error ?? "").endsWith(c.says))) wrong.push(`${c.what}: refused as "${r.error}"`);
      if ((await entriesOf(prisma, t)).length !== 1) wrong.push(`${c.what}: ${(await entriesOf(prisma, t)).length} entries`);
    }
    expect(wrong).toEqual([]);
  });

  it("controls: the entry list still skips a row for a withdrawn entry of the name, and the entry link one on its address", async () => {
    const list = await club(prisma, organizerId, "withdrawn list");
    await prisma.player.create({ data: { eventId: list.eventId, name: TOM, handicap: 12.4, seed: 1, status: "withdrawn" } });
    await asTheSecretary(jar, organizerId, list.eventId);
    const r = await importCsvSignups(csv("name,handicap id,handicap", `${TOM},7001,12.4`));
    expect([r.imported, r.skippedDuplicates]).toEqual([0, 1]);

    const link = await club(prisma, organizerId, "withdrawn link");
    await prisma.player.create({ data: { eventId: link.eventId, name: TOM, email: at("withdrawn-link"), handicap: 12.4, seed: 1, status: "withdrawn" } });
    await provedAs(prisma, jar, at("withdrawn-link"), TOM);
    expect(await registerForEvent(link.token, { name: TOM, email: at("withdrawn-link"), handicap: "12.4", handicapType: "18" })).toMatchObject({ ok: true, already: true });
    expect(await entriesOf(prisma, link)).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ Edit, by the secretary */

describe("Edit an entry: two members of one name", () => {
  it("the son's entry, given a mobile, stays the son's: the mobile is on the son, nothing on the father, and the entry does not move", async () => {
    const wrong: string[] = [];
    const played: Toms[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "edit");
      played.push(t);
      const entry = await prisma.player.create({
        data: { eventId: t.eventId, memberId: t.son, name: TOM, ghin: "7002", handicap: 20.1, seed: 1, status: "confirmed" },
        select: { id: true },
      });
      // The son said yes to texts while no number was held for him.
      await prisma.member.update({ where: { id: t.son }, data: { smsOptIn: true } });
      await asTheSecretary(jar, organizerId, t.eventId);
      const r = await updateSignup(entry.id, { phone: "+1 555 0102" });
      expect(r.ok, `${order}: ${r.error}`).toBe(true);
      const [father, son, after] = await Promise.all([
        member(prisma, t.father),
        member(prisma, t.son),
        prisma.player.findUniqueOrThrow({ where: { id: entry.id }, select: { memberId: true } }),
      ]);
      if (father.phone !== "") wrong.push(`${order}: the son's mobile was written on the father's record`);
      if (father.ghin !== "7001" || father.handicap !== 12.4) wrong.push(`${order}: the father's record changed`);
      if (son.phone !== "+1 555 0102") wrong.push(`${order}: the mobile typed for the son is not on the son's record`);
      if (son.smsOptIn) wrong.push(`${order}: the son's yes to texts, given before any number was held, carried over to the number the secretary typed`);
      if (father.smsOptIn) wrong.push(`${order}: the father was signed up for texts`);
      const under = filedUnder(t, after.memberId);
      if (under !== "the son") wrong.push(`${order}: the son's entry moved to ${under} after an edit of its mobile`);
    }
    wrong.push(...bothOrdersReached(played));
    expect(wrong, "an edit found the member again by the name alone").toEqual([]);
  });

  it("the father's entry given the son's handicap ID: not saved anywhere, the entry stays the father's, and the secretary is told", async () => {
    const wrong: string[] = [];
    const played: Toms[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "edit namesake id");
      played.push(t);
      const entry = await enterTheFather(t);
      await asTheSecretary(jar, organizerId, t.eventId);
      // The Edit form sends no handicap ID today (`SignupPatch` has none), so today it is dropped without a word.
      const r = await updateSignup(entry.id, { ghin: "7002" } as unknown as SignupPatch);
      const [father, after] = await Promise.all([
        member(prisma, t.father),
        prisma.player.findUniqueOrThrow({ where: { id: entry.id }, select: { memberId: true, ghin: true } }),
      ]);
      if (father.ghin !== "7001") wrong.push(`${order}: the son's ID 7002 was written on the father's record`);
      if (after.ghin !== "7001") wrong.push(`${order}: the son's ID 7002 was written on the father's entry`);
      if (filedUnder(t, after.memberId) !== "the father") wrong.push(`${order}: the entry moved to ${filedUnder(t, after.memberId)}`);
      const said = r.ok ? "" : (r.error ?? "");
      if (!said.includes("7002") || !said.includes("so it was not saved")) {
        wrong.push(`${order}: the secretary was not told that 7002 is the other Tom Hale's and was not saved (answered ${JSON.stringify(r)})`);
      }
    }
    wrong.push(...bothOrdersReached(played));
    expect(wrong, "a namesake's handicap ID at Edit").toEqual([]);
  });

  it("the father's entry given an ID that a member of another name holds: not saved anywhere, the entry stays his, and the secretary is told", async () => {
    const c = await club(prisma, organizerId, "edit other name id");
    const father = await hold(prisma, c, { name: TOM, memberNumber: "101", ghin: "7001", handicap: 12.4 });
    const bob = await hold(prisma, c, { name: `${MARK} Bob Hale`, ghin: "7002", handicap: 18.0 });
    const entry = await prisma.player.create({
      data: { eventId: c.eventId, memberId: father, name: TOM, ghin: "7001", handicap: 12.4, seed: 1, status: "confirmed" },
      select: { id: true },
    });
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await updateSignup(entry.id, { ghin: "7002" } as unknown as SignupPatch);
    const [held, other, after] = await Promise.all([
      member(prisma, father),
      member(prisma, bob),
      prisma.player.findUniqueOrThrow({ where: { id: entry.id }, select: { memberId: true, ghin: true } }),
    ]);
    const wrong: string[] = [];
    if (held.ghin !== "7001") wrong.push(`Bob Hale's ID 7002 was written on Tom Hale's record`);
    if (after.ghin !== "7001") wrong.push(`Bob Hale's ID 7002 was written on Tom Hale's entry`);
    if (after.memberId !== father) wrong.push("the entry moved off Tom Hale's record");
    if (other.ghin !== "7002" || other.handicap !== 18.0) wrong.push("Bob Hale's record changed");
    const said = r.ok ? "" : (r.error ?? "");
    if (!said.includes("7002") || !said.includes("so it was not saved")) {
      wrong.push(`the secretary was not told that 7002 is another member's and was not saved (answered ${JSON.stringify(r)})`);
    }
    expect(wrong, "an ID another member holds, of any name, at Edit").toEqual([]);
  });
});


/* ------------------------------------------------------------------ The entry list (a file) */

describe("the entry list: two people of one name", () => {
  it("a father and a son on two lines, with their numbers and IDs (as held, and with zeros in front): both enter, each on his own record", async () => {
    const wrong: string[] = [];
    for (const zeros of ["", "00"]) {
      const played: Toms[] = [];
      for (const order of ORDERS) {
        const t = await twoToms(prisma, organizerId, order, `list both${zeros ? " zeros" : ""}`);
        played.push(t);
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
      wrong.push(...bothOrdersReached(played).map((w) => `${zeros ? "zeros in front" : "as held"}: ${w}`));
    }
    expect(wrong, "the entry list kept one person of a name").toEqual([]);
  });

  it('the father already entered, a file with the son: the son enters (today: "Imported 0, skipped 1 duplicate")', async () => {
    const wrong: string[] = [];
    const played: Toms[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "list son after father");
      played.push(t);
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
    wrong.push(...bothOrdersReached(played));
    expect(wrong, "a second person of one name was not let in").toEqual([]);
  });

  it("two lines of the name with nothing to tell them apart, two members of it held: both enter, and neither member is written", async () => {
    const wrong: string[] = [];
    const played: Toms[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "list two lines no signs");
      played.push(t);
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
    wrong.push(...bothOrdersReached(played));
    expect(wrong, "the list chose, by name alone, which of two members a line was").toEqual([]);
  });

  it("a father and a son on two lines with member numbers only, 101 and 102: both enter, each on his own record with his own index", async () => {
    const wrong: string[] = [];
    const played: Toms[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "list numbers only");
      played.push(t);
      await asTheSecretary(jar, organizerId, t.eventId);
      const res = await importCsvSignups(csv("name,member number,handicap", `${TOM},101,12.0`, `${TOM},102,20.5`));
      expect(res.error, order).toBeUndefined();
      const [father, son, entries] = await Promise.all([member(prisma, t.father), member(prisma, t.son), entriesOf(prisma, t)]);
      if (res.imported !== 2) wrong.push(`${order}: imported ${res.imported}, skipped ${res.skippedDuplicates} as duplicates: the member number was not read`);
      if (father.handicap !== 12.0) wrong.push(`${order}: the father (101) has ${father.handicap}, not his line's 12.0`);
      if (son.handicap !== 20.5) wrong.push(`${order}: the son (102) has ${son.handicap}, not his line's 20.5`);
      const unders = entries.map((e) => filedUnder(t, e.memberId)).sort();
      if (unders.join(",") !== "the father,the son") wrong.push(`${order}: the entries are filed under ${unders.join(" and ")}`);
    }
    wrong.push(...bothOrdersReached(played));
    expect(wrong, "the entry list does not read the member number").toEqual([]);
  });

  it("one line with the father's number but a handicap nearer the son's (20.0): it enters, nobody is written, and it is not filed under the father", async () => {
    const wrong: string[] = [];
    const played: Toms[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "list number nearer the other");
      played.push(t);
      await asTheSecretary(jar, organizerId, t.eventId);
      const res = await importCsvSignups(csv("name,member number,handicap", `${TOM},101,20.0`));
      expect(res.error, order).toBeUndefined();
      const [father, son, entries] = await Promise.all([member(prisma, t.father), member(prisma, t.son), entriesOf(prisma, t)]);
      if (res.imported !== 1 || entries.length !== 1) wrong.push(`${order}: imported ${res.imported}, ${entries.length} entries; the line must enter`);
      if (father.handicap !== 12.4) wrong.push(`${order}: the father (101) was given 20.0 on his number alone, with two Tom Hales held`);
      if (son.handicap !== 20.1) wrong.push(`${order}: the son was given ${son.handicap}`);
      if (filedUnder(t, entries[0]?.memberId) === "the father") wrong.push(`${order}: the entry was filed under the father on his number alone`);
    }
    wrong.push(...bothOrdersReached(played));
    expect(wrong, "a number alone settled a line whose handicap is nearer the other member of the name").toEqual([]);
  });

  it("zeros in front never make another member number (00101 is the father); punctuation does (101-2 is not 101)", async () => {
    const wrong: string[] = [];
    // Another club that also has a Tom Hale numbered 101: a list only ever reads the importing club's own members.
    const elsewhere = await club(prisma, organizerId, "list number another club");
    const theirTom = await hold(prisma, elsewhere, { name: TOM, memberNumber: "101", handicap: 9.9 });
    const played: Toms[] = [];
    for (const order of ORDERS) {
      const t = await twoToms(prisma, organizerId, order, "list number zeros");
      played.push(t);
      await asTheSecretary(jar, organizerId, t.eventId);
      const res = await importCsvSignups(csv("name,member number,handicap", `${TOM},00101,12.0`));
      expect(res.error, order).toBeUndefined();
      const [father, son, entries] = await Promise.all([member(prisma, t.father), member(prisma, t.son), entriesOf(prisma, t)]);
      if (father.handicap !== 12.0) wrong.push(`${order}: 00101 was not the father (101): he has ${father.handicap}, not 12.0`);
      if (son.handicap !== 20.1) wrong.push(`${order}: the son was given ${son.handicap} from a line with the father's number`);
      if (filedUnder(t, entries[0]?.memberId) !== "the father") wrong.push(`${order}: the 00101 line was filed under ${filedUnder(t, entries[0]?.memberId)}`);
    }
    wrong.push(...bothOrdersReached(played));

    const c = await club(prisma, organizerId, "list number punctuation");
    const tom = await hold(prisma, c, { name: TOM, memberNumber: "101", handicap: 12.4 });
    await asTheSecretary(jar, organizerId, c.eventId);
    const res = await importCsvSignups(csv("name,member number,handicap", `${TOM},101-2,15.0`));
    expect(res.error).toBeUndefined();
    const [held, entries] = await Promise.all([member(prisma, tom), entriesOf(prisma, c)]);
    if (entries.length !== 1) wrong.push(`101-2: ${entries.length} entries; the line must enter`);
    if (held.handicap !== 12.4) wrong.push(`101-2: the Tom Hale held as 101 was given ${held.handicap}, though the line's number is another`);
    if (held.memberNumber !== "101") wrong.push(`101-2: the held number became ${held.memberNumber}`);
    if (entries[0]?.memberId === tom) wrong.push("101-2: the line was filed under the Tom Hale held as 101");
    const [theirs, filedThere] = await Promise.all([
      member(prisma, theirTom),
      prisma.player.count({ where: { memberId: theirTom } }),
    ]);
    if (theirs.handicap !== 9.9 || theirs.memberNumber !== "101") wrong.push("another club's Tom Hale (101) was written by this club's list");
    if (filedThere > 0) wrong.push(`${filedThere} entries of this club's list were filed under another club's member`);
    expect(wrong, "leading zeros or punctuation decided who a member number belongs to").toEqual([]);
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
  it("Tom's entry on the address Pat holds writes nothing on Pat's record, is filed under no member, and makes no member", async () => {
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
    else if (entries[0]?.memberId) wrong.push("Tom Hale's entry was filed under a member record the entry link made for him");
    if (entries.length !== 1) wrong.push(`${entries.length} entries, not 1: the entry must stand`);
    const members = await prisma.member.count({ where: { organizationId: c.orgId } });
    if (members !== 1) wrong.push(`${members} members in the club, not 1: the entry link made a member for Tom Hale`);
    expect(wrong, "the entry link matched an email without the name").toEqual([]);
  });
});
