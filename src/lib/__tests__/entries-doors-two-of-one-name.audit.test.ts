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

import { addSignup, removeSignup, reinstateWithdrawn, updateSignup, importCsvSignups, previewCsvSignups, type SignupPatch } from "@/app/actions/tournament";
import { registerForEvent } from "@/app/actions/register";
import { addFieldToRoster } from "@/app/actions/roster";
import { serializeBracketDraw } from "@/lib/domain/bracket";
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
        wayOut: "If this is a different Tom Hale, add a handicap ID, then add them again.",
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
        wayOut: "add their email, then add them again. With no email, remove the one already entered and add both, each with a handicap ID.",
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

/** Golf, 28 Dec 2026, no. 14: which ID was typed is said, and a way out that can be followed. */
describe("Add player, the handicap ID typed is one the name already has", () => {
  const MEMBERS_GIVES = `${TOM} is already in the field under that name, and Members gives handicap ID 7001 to that name. If this is a different ${TOM}, `;

  it("it is only the member's: the son is in off 20.1 with no ID, and his father goes in at the second press, with his email", async () => {
    const c = await club(prisma, organizerId, "id is the member's");
    const member = await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    await prisma.player.create({ data: { eventId: c.eventId, memberId: member, name: TOM, handicap: 20.1, seed: 1, status: "confirmed" } });
    await asTheSecretary(jar, organizerId, c.eventId);
    const father = { name: TOM, ghin: "7001", handicap: 12.4 };
    expect(await addSignup(father)).toEqual({
      ok: false,
      error: `${MEMBERS_GIVES}add their email, then add them again. With no email, remove the one already entered and add both, each with their own handicap ID.`,
    });
    expect(await addSignup({ ...father, email: at("dad") })).toMatchObject({ ok: true });
    const both = await prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { name: true, status: true, handicap: true } });
    expect(both.map((e) => [e.name, e.status, e.handicap])).toEqual([[TOM, "confirmed", 20.1], [TOM, "confirmed", 12.4]]);
  });

  it("it is on the entry itself: he is in, and that is all that is said", async () => {
    const c = await club(prisma, organizerId, "id is the entry's");
    const member = await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    await prisma.player.create({ data: { eventId: c.eventId, memberId: member, name: TOM, ghin: "7001", handicap: 12.4, seed: 1, status: "confirmed" } });
    await asTheSecretary(jar, organizerId, c.eventId);
    expect(await addSignup({ name: TOM, ghin: "7001", handicap: 12.4 })).toEqual({ ok: false, error: `${TOM} is already in the field with handicap ID 7001.` });
    // Withdrawn, or out by a ruling: never "in the field".
    const again = async (status: string) => {
      await prisma.player.updateMany({ where: { eventId: c.eventId }, data: { status } });
      return (await addSignup({ name: TOM, ghin: "7001", handicap: 12.4 })).error;
    };
    expect(await again("withdrawn")).toBe(`${TOM} is already entered with handicap ID 7001 but has withdrawn — press Put back beside their name under Withdrawn rather than adding a second entry.`);
    expect(await again("disqualified")).toBe(`${TOM} is already entered with handicap ID 7001 and has been disqualified — reinstate them on Entries rather than adding a second entry.`);
    // Control: another ID is another person, who goes in.
    expect(await addSignup({ name: TOM, ghin: "7002", handicap: 20.1 })).toMatchObject({ ok: true });
  });
});

/** Published, with a round and nobody's card in: a removal is a withdrawal now, and a late entry is still taken. */
async function goLive(c: Club) {
  await prisma.stage.create({ data: { eventId: c.eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  await prisma.event.update({ where: { id: c.eventId }, data: { status: "live" } });
}

describe("Add player once the tournament is under way: one entered that nothing is known of", () => {
  const OUT_AND_BACK = "withdraw the one already entered, add this one with a handicap ID, then press Put back beside the first.";
  const SECOND_WAY = `add their email, then add them again. With no email, ${OUT_AND_BACK}`;
  const ANOTHER_NAME = "make this one's name different, such as with a middle initial, then add them again.";
  const LEAD = `${TOM} is already in the field under that name. If this is a different ${TOM}, `;
  /** The way out, pressed: the first out, this one in with a handicap ID, the first back. */
  const outAndBack = async (enteredId: string, add: Parameters<typeof addSignup>[0]) => {
    expect(await removeSignup(enteredId)).toMatchObject({ ok: true, outcome: "withdrawn" });
    const added = await addSignup(add);
    expect(added.error ?? "in", "the words sent the secretary to a press that refuses").toBe("in");
    expect(await reinstateWithdrawn(enteredId)).toMatchObject({ ok: true });
  };

  it("the ID typed is the one Members gives the first: out, this one in with an ID that is not his, and back", async () => {
    const c = await club(prisma, organizerId, "under way the member's id");
    const memberId = await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    const first = await prisma.player.create({ data: { eventId: c.eventId, memberId, name: TOM, handicap: 12.4, seed: 1, status: "confirmed" }, select: { id: true } });
    await goLive(c);
    await asTheSecretary(jar, organizerId, c.eventId);
    const refused = await addSignup({ name: TOM, ghin: "7001", handicap: 20.1 });
    expect(refused).toEqual({
      ok: false,
      error: `${TOM} is already in the field under that name, and Members gives handicap ID 7001 to that name. If this is a different ${TOM}, add their email, then add them again. With no email, withdraw the one already entered, add this one with their own handicap ID, then press Put back beside the first.`,
    });
    await outAndBack(first.id, { name: TOM, ghin: "7002", handicap: 20.1 });
    expect((await prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { status: true, handicap: true } })).map((e) => [e.status, e.handicap])).toEqual([["confirmed", 12.4], ["confirmed", 20.1]]);
  });

  it("ADD-1 and ADD-2 the way out in the words can be followed, for a member and for a guest: both are in, and the first keeps his card and his flight", async () => {
    for (const standing of ["member", "guest"] as const) {
      const c = await club(prisma, organizerId, `under way way out ${standing}`);
      const flight = await prisma.group.create({ data: { eventId: c.eventId, name: "Flight A", position: 0 }, select: { id: true } });
      const first = await prisma.player.create({ data: { eventId: c.eventId, name: TOM, handicap: 12.4, seed: 1, status: "confirmed", groupId: flight.id }, select: { id: true } });
      await goLive(c);
      const round = await prisma.stage.findFirstOrThrow({ where: { eventId: c.eventId }, select: { id: true } });
      const strokes = JSON.stringify([5, 4, ...Array.from({ length: 16 }, () => null)]);
      await prisma.scorecard.create({ data: { eventId: c.eventId, stageId: round.id, playerId: first.id, strokes } });
      await asTheSecretary(jar, organizerId, c.eventId);
      const refused = await addSignup({ name: TOM, handicap: 20.5, standing });
      // A guest is shown no Email box, so he is not sent to it.
      expect([refused.ok, refused.error], standing).toEqual([false, `${LEAD}${standing === "guest" ? OUT_AND_BACK : SECOND_WAY}`]);
      await outAndBack(first.id, { name: TOM, ghin: "7001", handicap: 20.1, standing });
      const [entries, his] = await Promise.all([
        prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { id: true, status: true, groupId: true, standing: true } }),
        prisma.scorecard.findMany({ where: { eventId: c.eventId }, select: { playerId: true, strokes: true } }),
      ]);
      expect(entries.map((e) => e.status), standing).toEqual(["confirmed", "confirmed"]);
      expect([entries[0].id, entries[0].groupId, entries[1].standing], standing).toEqual([first.id, flight.id, standing]);
      expect(his, standing).toEqual([{ playerId: first.id, strokes }]);
    }
  });

  it("C3 the field is full: withdrawing him would give his place away, so that way is not said, and the one that is costs him nothing", async () => {
    const c = await club(prisma, organizerId, "under way full", 2);
    const first = await prisma.player.create({ data: { eventId: c.eventId, name: TOM, handicap: 12.4, seed: 1, status: "confirmed" }, select: { id: true } });
    await prisma.player.create({ data: { eventId: c.eventId, name: PAT, handicap: 18, seed: 2, status: "confirmed" } });
    await goLive(c);
    await asTheSecretary(jar, organizerId, c.eventId);
    const refused = await addSignup({ name: TOM, handicap: 20.5 });
    expect(refused.error).toBe(`${LEAD}add their email, then add them again. With no email, ${ANOTHER_NAME}`);
    expect(await addSignup({ name: `${TOM} J`, handicap: 20.5 })).toMatchObject({ ok: true });
    expect((await entriesOf(prisma, c)).map((e) => [e.name, e.status])).toEqual([[TOM, "confirmed"], [PAT, "confirmed"], [`${TOM} J`, "waitlisted"]]);
    expect((await prisma.player.findUniqueOrThrow({ where: { id: first.id }, select: { status: true } })).status).toBe("confirmed");
  });

  it("C3 one place free and somebody waiting for it: the same, because she would be moved in while he was out", async () => {
    const c = await club(prisma, organizerId, "under way one waiting", 3);
    await prisma.player.createMany({
      data: [
        { eventId: c.eventId, name: TOM, handicap: 12.4, seed: 1, status: "confirmed" },
        { eventId: c.eventId, name: PAT, handicap: 18, seed: 2, status: "confirmed" },
        { eventId: c.eventId, name: `${MARK} Ann Moss`, handicap: 20, seed: 3, status: "waitlisted" },
      ],
    });
    await goLive(c);
    await asTheSecretary(jar, organizerId, c.eventId);
    expect((await addSignup({ name: TOM, handicap: 20.5 })).error).toBe(`${LEAD}add their email, then add them again. With no email, ${ANOTHER_NAME}`);
    // Control: she is not waiting, and the place is there for the new one.
    await prisma.player.deleteMany({ where: { eventId: c.eventId, status: "waitlisted" } });
    expect((await addSignup({ name: TOM, handicap: 20.5 })).error).toBe(`${LEAD}${SECOND_WAY}`);
  });

  it("C3 the one entered is on the waiting list, where Withdraw takes the entry away and there is nothing to put back", async () => {
    const c = await club(prisma, organizerId, "under way entered waiting");
    await prisma.player.create({ data: { eventId: c.eventId, name: TOM, handicap: 12.4, seed: 1, status: "waitlisted" } });
    await goLive(c);
    await asTheSecretary(jar, organizerId, c.eventId);
    expect((await addSignup({ name: TOM, handicap: 20.5, standing: "guest" })).error).toBe(`${LEAD}${ANOTHER_NAME}`);
  });

  it("C3 a guest beside one entered with an email: he has no Email box, and a withdrawn entry with an email still holds the name, so a different name is the way, and it goes in", async () => {
    const c = await club(prisma, organizerId, "under way guest beside email");
    await prisma.player.create({ data: { eventId: c.eventId, name: TOM, email: at("under-way-guest"), handicap: 12.4, seed: 1, status: "confirmed" } });
    await goLive(c);
    await asTheSecretary(jar, organizerId, c.eventId);
    expect((await addSignup({ name: TOM, handicap: 20.5, ghin: "7001", standing: "guest" })).error).toBe(`${LEAD}${ANOTHER_NAME}`);
    expect(await addSignup({ name: `${TOM} J`, handicap: 20.5, standing: "guest" })).toMatchObject({ ok: true });
  });

  it("C3 a knockout with his walkover already recorded, the new one added as a reserve: the way out works, full or not, and the draw and the walkover stay as they were", async () => {
    const c = await club(prisma, organizerId, "under way knockout", 4);
    const ids: string[] = [];
    for (const [i, name] of [TOM, PAT, `${MARK} Ann Moss`, `${MARK} Lee Reed`].entries()) {
      ids.push((await prisma.player.create({ data: { eventId: c.eventId, name, handicap: 10 + i, seed: i + 1, status: "confirmed" }, select: { id: true } })).id);
    }
    await prisma.stage.create({ data: { eventId: c.eventId, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18 } });
    // Four seeds: 1 v 4 and 2 v 3. He is the first seed, and his tie went to the fourth as a walkover.
    await prisma.event.update({ where: { id: c.eventId }, data: { status: "live", bracketDraw: serializeBracketDraw(ids) } });
    await prisma.bracketWinner.create({ data: { eventId: c.eventId, key: "winners-0-0", winnerId: ids[3], result: "Walkover", players: `${ids[0]}|${ids[3]}` } });
    const drawn = async () => ({
      draw: (await prisma.event.findUniqueOrThrow({ where: { id: c.eventId }, select: { bracketDraw: true } })).bracketDraw,
      results: await prisma.bracketWinner.findMany({ where: { eventId: c.eventId }, select: { key: true, winnerId: true, result: true, players: true } }),
    });
    const before = await drawn();
    await asTheSecretary(jar, organizerId, c.eventId);
    expect((await addSignup({ name: TOM, handicap: 20.5, reserve: true })).error).toBe(`${LEAD}${SECOND_WAY}`);
    await outAndBack(ids[0], { name: TOM, ghin: "7001", handicap: 20.1, reserve: true });
    expect((await entriesOf(prisma, c)).map((e) => e.status)).toEqual(["confirmed", "confirmed", "confirmed", "confirmed", "waitlisted"]);
    expect(await drawn()).toEqual(before);
  });

  it("C3 a round robin: into his own flight the two would have no match against each other, so that way is not said; into another flight it is", async () => {
    const c = await club(prisma, organizerId, "under way round robin");
    const [a, b] = [
      (await prisma.group.create({ data: { eventId: c.eventId, name: "Flight A", position: 0 }, select: { id: true } })).id,
      (await prisma.group.create({ data: { eventId: c.eventId, name: "Flight B", position: 1 }, select: { id: true } })).id,
    ];
    await prisma.player.create({ data: { eventId: c.eventId, name: TOM, handicap: 12.4, seed: 1, status: "confirmed", groupId: a } });
    await prisma.player.create({ data: { eventId: c.eventId, name: PAT, handicap: 18, seed: 2, status: "confirmed", groupId: b } });
    await prisma.stage.create({ data: { eventId: c.eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18 } });
    await prisma.event.update({ where: { id: c.eventId }, data: { status: "live" } });
    await asTheSecretary(jar, organizerId, c.eventId);
    const into = async (flightId: string) => (await addSignup({ name: TOM, handicap: 20.5, flightId })).error;
    expect(await into(a)).toBe(`${LEAD}add their email, then add them again. With no email, ${ANOTHER_NAME}`);
    expect(await into(b)).toBe(`${LEAD}${SECOND_WAY}`);
  });

  it("ADD-3 and the other controls: refused as before wherever the new one has no handicap ID, or anything tells who the entry is", async () => {
    const PUT_BACK = "has withdrawn — press Put back beside their name under Withdrawn";
    const cases: Array<{ what: string; status?: string; ghin?: string; email?: string; filedUnderFather?: true; add: { ghin?: string }; says: string }> = [
      { what: "ADD-3 nothing on either", add: {}, says: PUT_BACK },
      { what: "a withdrawn entry with an email", email: at("under-way-email"), add: { ghin: "7001" }, says: PUT_BACK },
      { what: "a withdrawn entry with that handicap ID", ghin: "7001", add: { ghin: "7001" }, says: PUT_BACK },
      { what: "a withdrawn entry filed under a member with no handicap ID", filedUnderFather: true, add: { ghin: "7001" }, says: PUT_BACK },
      { what: "still in the field", status: "confirmed", add: { ghin: "7001" }, says: SECOND_WAY },
      { what: "still in the field, with an email: only the way that works is said", status: "confirmed", email: at("under-way-in"), add: { ghin: "7001" }, says: `add their email, then add them again. With no email, ${ANOTHER_NAME}` },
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

/* ------------------------------------------------------------------ Nobody is filed under a member who already has an entry */

describe("C2 a member who already has an entry in the event is never given a second one", () => {
  const under = async (c: Club) => (await entriesOf(prisma, c)).map((e) => e.memberId);

  it("the father is withdrawn, his son of one name added with a handicap ID, the father put back, and the field added to Members: the son keeps his own 20.1", async () => {
    const c = await club(prisma, organizerId, "c2 father put back");
    const father = await prisma.player.create({ data: { eventId: c.eventId, name: TOM, handicap: 12.4, seed: 1, status: "confirmed" }, select: { id: true } });
    await goLive(c);
    await asTheSecretary(jar, organizerId, c.eventId);
    expect(await removeSignup(father.id)).toMatchObject({ ok: true, outcome: "withdrawn" });
    expect(await addSignup({ name: TOM, ghin: "7001", handicap: 20.1 })).toMatchObject({ ok: true });
    expect(await reinstateWithdrawn(father.id)).toMatchObject({ ok: true });
    const son = await prisma.member.findFirstOrThrow({ where: { organizationId: c.orgId }, select: { id: true } });
    expect(await addFieldToRoster()).toMatchObject({ ok: true, added: 0, linked: 0, notAdded: [{ name: TOM, lines: 1 }] });
    expect(await member(prisma, son.id), "the son was given his father's handicap").toMatchObject({ handicap: 20.1, ghin: "7001" });
    expect(await under(c), "the father's entry was filed under his son").toEqual([null, son.id]);
    expect(await membersNamed(prisma, c, TOM)).toBe(1);
  });

  it("the field added to Members, the son known to have an entry by his address alone: the father is not filed under him", async () => {
    const c = await club(prisma, organizerId, "c2 by address");
    const son = await hold(prisma, c, { name: TOM, email: at("c2-son"), handicap: 20.1 });
    await prisma.player.createMany({
      data: [
        { eventId: c.eventId, name: TOM, handicap: 12.4, seed: 1, status: "confirmed" },
        { eventId: c.eventId, name: TOM, email: at("c2-son"), handicap: 20.1, seed: 2, status: "confirmed" },
      ],
    });
    await asTheSecretary(jar, organizerId, c.eventId);
    expect(await addFieldToRoster()).toMatchObject({ added: 0, linked: 0, notAdded: [{ name: TOM, lines: 1 }] });
    expect((await member(prisma, son)).handicap).toBe(20.1);
    expect((await under(c))[0]).toBeNull();
  });

  it("the field added to Members, two of one name and neither held: one is made a member, and the other is not filed under him", async () => {
    const c = await club(prisma, organizerId, "c2 one press");
    await prisma.player.createMany({
      data: [
        { eventId: c.eventId, name: TOM, handicap: 12.4, seed: 1, status: "confirmed" },
        { eventId: c.eventId, name: TOM, handicap: 20.1, seed: 2, status: "confirmed" },
      ],
    });
    await asTheSecretary(jar, organizerId, c.eventId);
    expect(await addFieldToRoster()).toMatchObject({ added: 1, linked: 1, notAdded: [{ name: TOM, lines: 1 }] });
    const linked = await prisma.player.findMany({ where: { eventId: c.eventId, memberId: { not: null } }, select: { memberId: true, handicap: true } });
    expect(linked).toHaveLength(1);
    expect((await member(prisma, linked[0].memberId!)).handicap, "the member made for one was given the other's handicap").toBe(linked[0].handicap);
  });

  it("Add player, by an email, beside a father filed under a member with no email and no handicap ID: the father keeps his 12.4 and his blank email", async () => {
    const c = await club(prisma, organizerId, "c2 add by email");
    const father = await hold(prisma, c, { name: TOM, handicap: 12.4 });
    await prisma.player.create({ data: { eventId: c.eventId, memberId: father, name: TOM, handicap: 12.4, seed: 1, status: "confirmed" } });
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await addSignup({ name: TOM, email: at("c2-add"), handicap: 20.5 });
    expect(r.ok, r.error).toBe(true);
    expect(r.said ?? "").toContain("entered without a link to Members");
    expect(await member(prisma, father)).toMatchObject({ handicap: 12.4, email: "" });
    expect(await under(c)).toEqual([father, null]);
  });

  it("the entry list, a son with an email beside that father: the same", async () => {
    const c = await club(prisma, organizerId, "c2 list by email");
    const father = await hold(prisma, c, { name: TOM, handicap: 12.4 });
    await prisma.player.create({ data: { eventId: c.eventId, memberId: father, name: TOM, handicap: 12.4, seed: 1, status: "confirmed" } });
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await importCsvSignups(csv("name,email,handicap", `${TOM},${at("c2-list")},20.5`));
    expect([r.error, r.imported, r.notLinked]).toEqual([undefined, 1, [{ name: TOM, lines: 1 }]]);
    expect(await member(prisma, father)).toMatchObject({ handicap: 12.4, email: "" });
    expect(await under(c)).toEqual([father, null]);
  });

  it("control: Pat, entered on the family address Tom's member has, is not Tom: Tom, added by the name, is filed under his own record", async () => {
    const c = await club(prisma, organizerId, "c2 family address");
    const tom = await hold(prisma, c, { name: TOM, email: at("c2-family"), handicap: 12.4 });
    await prisma.player.create({ data: { eventId: c.eventId, name: PAT, email: at("c2-family"), handicap: 18, seed: 1, status: "confirmed" } });
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await addSignup({ name: TOM, handicap: 12.0 });
    expect(r.ok, r.error).toBe(true);
    expect(await under(c)).toEqual([null, tom]);
  });

  it("Edit of an entry filed under nobody: never linked to a member another entry has. Control: linked where the member has none", async () => {
    for (const fatherEntered of [true, false]) {
      const c = await club(prisma, organizerId, `c2 edit ${fatherEntered}`);
      const father = await hold(prisma, c, { name: TOM, handicap: 12.4 });
      if (fatherEntered) await prisma.player.create({ data: { eventId: c.eventId, memberId: father, name: TOM, handicap: 12.4, seed: 1, status: "confirmed" } });
      const other = await prisma.player.create({ data: { eventId: c.eventId, name: TOM, handicap: 20.1, seed: 2, status: "confirmed" }, select: { id: true } });
      await asTheSecretary(jar, organizerId, c.eventId);
      expect(await updateSignup(other.id, { phone: "+1 555 0104" })).toMatchObject({ ok: true });
      const now = await prisma.player.findUniqueOrThrow({ where: { id: other.id }, select: { memberId: true } });
      expect([now.memberId, (await member(prisma, father)).phone], fatherEntered ? "the father has an entry" : "control").toEqual(fatherEntered ? [null, ""] : [father, "+1 555 0104"]);
    }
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

/* ------------------------------------------------------------------ The entry list, one person on two lines: last, because these rows make many entries */

describe("the entry list: one person named twice", () => {
  it("Ann in the field with her email, or withdrawn, and a line that is only her name: left out and named at the check and the import; with an ID of its own it enters", async () => {
    const ANN = `${MARK} Ann Hale`;
    for (const status of ["confirmed", "withdrawn"]) {
      const c = await club(prisma, organizerId, `list only a name ${status}`);
      await prisma.player.create({ data: { eventId: c.eventId, name: ANN, email: at("only-ann"), handicap: 10, seed: 1, status } });
      await asTheSecretary(jar, organizerId, c.eventId);
      const LEFT = { count: 1, first: [{ line: 3, name: ANN, cell: "" }] };
      const list = csv("name,handicap", `${MARK} Cal,9`, `${ANN},31`);
      const seen = await previewCsvSignups(list);
      const r = await importCsvSignups(list);
      expect([r.error, r.imported], status).toEqual([undefined, 1]);
      if (status === "confirmed") {
        expect(seen.ok && [seen.rows.map((r) => r.skip), seen.inField, r.skippedDuplicates, r.inField]).toEqual([[null, "in-field"], LEFT, 0, LEFT]);
      } else {
        // Golf, 28 Dec 2026, i no. 4: she has withdrawn, so she is not said to be there; she is named with that.
        expect(seen.ok && [seen.rows[1].skip !== null, seen.inField, r.inField]).toEqual([true, undefined, undefined]);
        for (const said of [seen, r]) expect(JSON.stringify(said)).toContain(`because that player has withdrawn: line 3 (${ANN}).`);
      }
      expect(await prisma.player.findMany({ where: { eventId: c.eventId, name: ANN }, select: { status: true, handicap: true } }), status).toEqual([{ status, handicap: 10 }]);
      expect(await prisma.member.count({ where: { organizationId: c.orgId, name: ANN } }), "a line left out made a member").toBe(0);
      // The way out the sentence gives.
      expect(await importCsvSignups(csv("name,handicap id,handicap", `${ANN},7002,31`)), status).toMatchObject({ imported: 1 });
    }
  });

  it("one file with her email on one line and only her name on another: one entry, hers, whichever comes first", async () => {
    const ANN = `${MARK} Ann Hale`;
    for (const rows of [[`${ANN},${at("file-ann")},10`, `${ANN},,31`], [`${ANN},,31`, `${ANN},${at("file-ann")},10`]]) {
      const c = await club(prisma, organizerId, `list one email ${rows[0].endsWith("10")}`);
      await asTheSecretary(jar, organizerId, c.eventId);
      const r = await importCsvSignups(csv("name,email,handicap", ...rows));
      expect([r.error, r.imported, r.sameName]).toEqual([undefined, 1, [{ name: ANN, lines: 1 }]]);
      expect(await prisma.player.findMany({ where: { eventId: c.eventId }, select: { email: true, handicap: true } })).toEqual([{ email: at("file-ann"), handicap: 10 }]);
    }
  });

  it("one name written two ways, José and Jose, Hale, Ann and Ann Hale: one entry, on the member held, and stored as the first line has it", async () => {
    const c = await club(prisma, organizerId, "list two ways");
    const ann = await hold(prisma, c, { name: `${MARK} Ann Hale`, handicap: 12.0 });
    await asTheSecretary(jar, organizerId, c.eventId);
    const list = csv("name,handicap", `"Hale, ${MARK} Ann",12.4`, `${JOSE_ACCENTED},9`, `${MARK} Ann Hale,12.4`, `${JOSE_PLAIN},9`);
    const seen = await previewCsvSignups(list);
    expect(seen.ok && seen.rows.map((r) => r.skip)).toEqual([null, null, "same-name", "same-name"]);
    const r = await importCsvSignups(list);
    expect([r.error, r.imported]).toEqual([undefined, 2]);
    const entered = await prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { name: true, memberId: true } });
    expect(entered.map((p) => p.name)).toEqual([`Hale, ${MARK} Ann`, JOSE_ACCENTED]);
    expect([entered[0].memberId, (await member(prisma, ann)).name]).toEqual([ann, `${MARK} Ann Hale`]);
    expect(await prisma.member.count({ where: { organizationId: c.orgId } }), "Ann, and one José").toBe(2);
    // Loaded again, both are already there; and a line with another handicap ID is another person, who enters.
    expect(await importCsvSignups(list)).toMatchObject({ imported: 0 });
    await prisma.player.updateMany({ where: { eventId: c.eventId, memberId: ann }, data: { ghin: "7001" } });
    expect(await importCsvSignups(csv("name,handicap id,handicap", `${MARK} Ann Hale,7002,20`))).toMatchObject({ imported: 1 });
  });

  it("Ann in the field with her email and a handicap ID, her own or her member's, and a line with that ID and no email: she is not entered twice", async () => {
    const ANN = `${MARK} Ann Hale`;
    for (const [where, line] of [["entry", `${ANN},7001,,31`], ["member", `${ANN},7001,,31`], ["member", `${ANN},,101,31`]]) {
      const c = await club(prisma, organizerId, `list her own id ${where} ${line.length}`);
      const ann = where === "member" ? await hold(prisma, c, { name: ANN, email: at("own-id"), memberNumber: "101", ghin: "7001", handicap: 10 }) : null;
      await prisma.player.create({ data: { eventId: c.eventId, memberId: ann, name: ANN, email: at("own-id"), ghin: ann ? "" : "7001", handicap: 10, seed: 1, status: "confirmed" } });
      await asTheSecretary(jar, organizerId, c.eventId);
      const list = csv("name,handicap id,member number,handicap", `${MARK} Cal,,,9`, line);
      const seen = await previewCsvSignups(list);
      expect(seen.ok && seen.rows.map((r) => r.skip), where).toEqual([null, "duplicate"]);
      const r = await importCsvSignups(list);
      expect([r.error, r.imported, r.skippedDuplicates, r.inField], where).toEqual([undefined, 1, 1, undefined]);
      expect(await prisma.player.findMany({ where: { eventId: c.eventId, name: ANN }, select: { email: true, handicap: true } }), where).toEqual([{ email: at("own-id"), handicap: 10 }]);
      // CONTROL: another ID is another person, who enters.
      expect(await importCsvSignups(csv("name,handicap id,handicap", `${ANN},7002,31`)), where).toMatchObject({ imported: 1 });
    }
  });

  /** Golf, 28 Dec 2026: a line WITH an email beside an entry of that name with none. Each row in both orders of the file. */
  const CAL = `${MARK} Cal`;
  const bothWays = async (label: string, line: string, enter: (c: Club) => Promise<unknown>, then: (c: Club, seen: Awaited<ReturnType<typeof previewCsvSignups>>, r: Awaited<ReturnType<typeof importCsvSignups>>, line: number) => Promise<void>) => {
    const at: number[] = [];
    for (const rows of [[`${CAL},,,,9`, line], [line, `${CAL},,,,9`]]) {
      const c = await club(prisma, organizerId, `list ${label} ${rows.indexOf(line)}`);
      await enter(c);
      await asTheSecretary(jar, organizerId, c.eventId);
      const list = csv("name,email,handicap id,member number,handicap", ...rows);
      const seen = await previewCsvSignups(list);
      at.push(seen.ok ? seen.rows.findIndex((r) => r.name === TOM) : -1);
      const r = await importCsvSignups(list);
      expect(r.error).toBeUndefined();
      await then(c, seen, r, rows.indexOf(line) + 2);
    }
    expect(at, "both orders of the file were not reached").toEqual([1, 0]);
  };
  const besideOf = (seen: Awaited<ReturnType<typeof previewCsvSignups>>) => (seen.ok ? seen.rows.flatMap((r) => r.besideOne ?? []) : null);
  const tomsOf = (c: Club) => prisma.player.findMany({ where: { eventId: c.eventId, name: TOM }, orderBy: { seed: "asc" }, select: { id: true, email: true, handicap: true, memberId: true } });

  it("Tom in the field with no email, and a line with his email and the handicap ID on his entry, or with that his member's number: left out, the email not added and said; the Email box then adds it", async () => {
    for (const [label, on, his, line] of [
      ["same id", "handicap ID", "entry", `${TOM},${at("same-id")},007001,,20`],
      ["same number", "member number", "member", `${TOM},${at("same-id")},,00101,20`],
    ] as const) {
      await bothWays(label, line, async (c) => {
        const member = his === "member" ? await hold(prisma, c, { name: TOM, memberNumber: "101", ghin: "7001", handicap: 12.4 }) : null;
        await prisma.player.create({ data: { eventId: c.eventId, memberId: member, name: TOM, ghin: "7001", handicap: 12.4, seed: 1, status: "confirmed" } });
      }, async (c, seen, r, n) => {
        const SAID = { count: 1, first: [{ line: n, name: TOM, cell: "" }], on, inField: true, emailBox: true };
        expect(seen.ok && [seen.rows.map((row) => row.skip).sort(), seen.emailNotAdded, besideOf(seen)], label).toEqual([["email-not-added", null], SAID, []]);
        expect([r.imported, r.skippedDuplicates, r.emailNotAdded], label).toEqual([1, 0, SAID]);
        const toms = await tomsOf(c);
        expect(toms.map((p) => [p.email, p.handicap]), label).toEqual([["", 12.4]]);
        expect(await prisma.member.count({ where: { organizationId: c.orgId, name: TOM } }), "a line left out made a member").toBe(his === "member" ? 1 : 0);
        if (toms[0].memberId) expect(await member(prisma, toms[0].memberId)).toMatchObject({ handicap: 12.4, email: "" });
        // What the sentence tells her to do can be done.
        expect(await updateSignup(toms[0].id, { email: at("same-id") }), label).toMatchObject({ ok: true });
        expect((await tomsOf(c)).map((p) => p.email), label).toEqual([at("same-id")]);
      });
    }
  });

  /** Golf, 28 Dec 2026, h no. 12: the ID or the number is only his member's, and 20 against 20.1 is 1.0 or less apart: that player again. */
  it("the ID or the number is only his member's, and the entry gave neither, 0.1 apart: the line with the email is left out and named, and nothing is written on the member", async () => {
    for (const [label, line] of [["member id", `${TOM},${at("lent")},7001,,20`], ["member number", `${TOM},${at("lent")},,00101,20`]] as const) {
      await bothWays(label, line, async (c) => {
        const father = await hold(prisma, c, { name: TOM, memberNumber: "101", ghin: "7001", handicap: 12.4 });
        await prisma.player.create({ data: { eventId: c.eventId, memberId: father, name: TOM, handicap: 20.1, seed: 1, status: "confirmed" } });
      }, async (c, seen, r, n) => {
        const SAID = { count: 1, first: [{ line: n, name: TOM, cell: "" }], on: label === "member id" ? "handicap ID" : "member number", inField: true };
        expect(seen.ok && [seen.rows.map((row) => row.skip).sort(), seen.emailNotAdded, besideOf(seen)], label).toEqual([["email-not-added", null], expect.objectContaining(SAID), []]);
        expect([r.imported, r.emailNotAdded, r.notLinked], label).toEqual([1, expect.objectContaining(SAID), undefined]);
        const toms = await tomsOf(c);
        expect(toms.map((p) => [p.email, p.handicap, p.memberId !== null]), label).toEqual([["", 20.1, true]]);
        expect(await prisma.member.findMany({ where: { organizationId: c.orgId, name: TOM }, select: { handicap: true, email: true } }), label).toEqual([{ handicap: 12.4, email: "" }]);
      });
    }
  });

  it("the son entered by his name alone and filed under his father; then the father's own line, with an email or with his ID alone: he enters and is named, and the same list again enters nobody", async () => {
    for (const [label, email] of [["email", at("fathers")], ["id alone", ""]] as const) {
      const c = await club(prisma, organizerId, `list borrowed ${label}`);
      await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
      await asTheSecretary(jar, organizerId, c.eventId);
      expect((await importCsvSignups(csv("name,email,handicap,handicap id", `${TOM},,20.1,`))).imported, label).toBe(1);
      const list = csv("name,email,handicap,handicap id", `${TOM},${email},12.4,7001`);
      const seen = await previewCsvSignups(list);
      const NAMED = { line: 2, name: TOM, cell: "", inField: true, about: expect.objectContaining({ why: "apart", on: "handicap ID", here: 12.4, there: 20.1 }) };
      expect(seen.ok && [seen.rows[0].skip, besideOf(seen), seen.sameNumber], label).toEqual([null, [NAMED], undefined]);
      expect((await importCsvSignups(list)).imported, label).toBe(1);
      const both = [["", 20.1], [email, 12.4]];
      expect((await tomsOf(c)).map((p) => [p.email, p.handicap]), label).toEqual(both);
      // CONTROL: the ID is on his entry now, so it is proof, and he is not entered a third time.
      expect((await importCsvSignups(list)).imported, label).toBe(0);
      expect((await tomsOf(c)).map((p) => [p.email, p.handicap]), label).toEqual(both);
    }
  });

  it("control: a guest's entry holds no email, so nobody is told to add one there", async () => {
    await bothWays("guest's id", `${TOM},${at("guest-id")},7001,,20`, (c) => prisma.player.create({ data: { eventId: c.eventId, name: TOM, ghin: "7001", standing: "guest", handicap: 12.4, seed: 1, status: "confirmed" } }), async (c, seen) => {
      expect(seen.ok && seen.emailNotAdded).toMatchObject({ count: 1, inField: true, emailBox: false });
      expect(await updateSignup((await tomsOf(c))[0].id, { email: at("guest-id") })).toMatchObject({ ok: false });
    });
  });

  it("nothing agrees but the name, the same handicap included: he enters linked to nobody, both are in the field, and Check the list says so first", async () => {
    for (const [label, line] of [["name alone", `${TOM},${at("beside")},,,12.4`], ["the entry has no id", `${TOM},${at("beside")},7002,,12.4`]] as const) {
      await bothWays(label, line, async (c) => {
        const father = await hold(prisma, c, { name: TOM, handicap: 12.4 });
        await prisma.player.create({ data: { eventId: c.eventId, memberId: father, name: TOM, handicap: 12.4, seed: 1, status: "confirmed" } });
      }, async (c, seen, r, n) => {
        expect(seen.ok && [seen.rows.map((row) => row.skip), besideOf(seen), seen.emailNotAdded], label).toEqual([[null, null], [{ line: n, name: TOM, cell: "", inField: true }], undefined]);
        expect([r.imported, r.notLinked, r.emailNotAdded], label).toEqual([2, [{ name: TOM, lines: 1 }], undefined]);
        const toms = await tomsOf(c);
        expect(toms.map((p) => p.email), label).toEqual(["", at("beside")]);
        expect(toms[1].memberId, label).toBeNull();
      });
    }
  });

  it("he waits for a place, or the list is longer than the places left: an entry is what is said, not the field", async () => {
    for (const [label, status, capacity] of [["waits", "waitlisted", 20], ["full", "confirmed", 2]] as const) {
      await bothWays(label, `${TOM},${at("beside")},,,12.4`, async (c) => {
        await prisma.event.update({ where: { id: c.eventId }, data: { capacity } });
        await prisma.player.create({ data: { eventId: c.eventId, name: TOM, handicap: 12.4, seed: 1, status } });
      }, async (c, seen) => {
        expect(besideOf(seen), label).toMatchObject([{ name: TOM, inField: false }]);
        const all = await prisma.player.findMany({ where: { eventId: c.eventId }, select: { status: true } });
        expect(all.map((p) => p.status).sort(), label).toEqual(["confirmed", "confirmed", "waitlisted"]);
      });
    }
  });

  it("a handicap ID that differs is another person: he enters and nothing is said", async () => {
    await bothWays("another id", `${TOM},${at("other-id")},7002,,20`, (c) => prisma.player.create({ data: { eventId: c.eventId, name: TOM, ghin: "7001", handicap: 12.4, seed: 1, status: "confirmed" } }), async (c, seen, r) => {
      expect(seen.ok && [seen.rows.map((row) => row.skip), besideOf(seen), seen.emailNotAdded]).toEqual([[null, null], [], undefined]);
      expect(r.imported).toBe(2);
      expect((await tomsOf(c)).map((p) => p.email)).toEqual(["", at("other-id")]);
    });
  });
});
