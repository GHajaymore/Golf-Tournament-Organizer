import "dotenv/config";
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE WHOLE ROSTER INTO THE TOURNAMENT IN ONE PRESS (20 Dec 2026, a first event in five presses).
 *
 * One press decides for the secretary who goes in, so every decision is pressed here against real rows: who is left out and why,
 * the waiting list, who may press, a number that is not the one the button showed, a press while published, two presses at once,
 * and a press that fails part way. Who is sorted where, case by case, is `roster-entry.test.ts`; the press as the secretary is
 * `e2e/whole-roster-in-one-press.spec.ts`.
 *
 * Fixtures: a zz-marked club and tournament, invented names, @example.invalid, made again for each case and deleted at the end.
 *
 *   npx vitest run --config vitest.audit.config.ts the-whole-roster
 */

const prisma = new PrismaClient();
const TAG = "zz-audit-wholeroster";
const at = (who: string) => `${TAG}.${who}@example.invalid`;
const session = { userId: "", accountId: "", email: at("sec"), name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => ({ ...session }), setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
/** The sign-in account of this member cannot be written: the press fails after others have gone in. */
const breaks = vi.hoisted(() => ({ on: "" }));
vi.mock("@/lib/services/player-access", async (real) => {
  const mod = await real<typeof import("@/lib/services/player-access")>();
  return {
    ...mod,
    syncPlayerAccountOn: async (...args: Parameters<typeof mod.syncPlayerAccountOn>) => {
      if (breaks.on && args[2].endsWith(breaks.on)) throw new Error("zz: the account could not be written");
      return mod.syncPlayerAccountOn(...args);
    },
  };
});

const { addMembersToEvent, addWholeRosterToEvent, importCsvMembers } = await import("@/app/actions/roster");
const { rosterForEvent } = await import("@/lib/services/roster");

let orgId = "";
let eventId = "";

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

type EventFields = { capacity?: number; requirePhone?: boolean; status?: string; shape?: string };
async function tournament(name: string, over: EventFields = {}) {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${name}`, dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${name}`, format: "stroke", capacity: 0, shape: "single", ...over,
    },
  });
  await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  return event;
}

const member = (who: string, over: { email?: string; phone?: string; status?: string; handicap?: number } = {}) =>
  prisma.member.create({ data: { organizationId: orgId, name: `${TAG} ${who}`, email: at(who), handicap: 9, handicapSource: "manual", ...over } });
const entry = (who: string, seed: number, over: { memberId?: string; email?: string; status?: string; standing?: string; eventId?: string } = {}) =>
  prisma.player.create({ data: { eventId, name: `${TAG} ${who}`, email: at(who), seed, status: "confirmed", handicap: 9, ...over } });

/** The field as stored: who, and where they stand. */
const field = async () =>
  (await prisma.player.findMany({ where: { eventId }, orderBy: { seed: "asc" } })).map((p) => `${p.name.slice(TAG.length + 1)}:${p.status}`);
/** What the button on the screen counts, the number it is pressed with. */
const counted = async () => (await rosterForEvent(eventId)).filter((c) => !c.entered && !c.leftOut).length;
const names = (l: { name: string; why: string }[]) => Object.fromEntries(l.map((x) => [x.name.slice(TAG.length + 1), x.why]));

beforeEach(async () => {
  breaks.on = "";
  Object.assign(session, { role: "admin", viewRole: "admin" });
  await scrub();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  eventId = session.eventId = (await tournament("medal")).id;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("one press puts in everybody who can go in", () => {
  it("as a ticked member goes in: the index as it stands, a member, no flight and no tees, with a way to sign in", async () => {
    const a = await member("ann", { handicap: 12.4 });
    const b = await member("bea");
    const res = await addWholeRosterToEvent(await counted());
    expect(res).toMatchObject({ ok: true, added: 2, waitlisted: 0, alreadyIn: 0, leftOut: [] });
    const rows = await prisma.player.findMany({ where: { eventId }, orderBy: { name: "asc" } });
    expect(rows.map((p) => [p.memberId, p.status, p.standing, p.handicap, p.groupId, p.teeId])).toEqual([
      [a.id, "confirmed", "member", 12.4, null, null],
      [b.id, "confirmed", "member", 9, null, null],
    ]);
    expect(await prisma.account.count({ where: { eventId, role: "player" } })).toBe(2);
    const log = await prisma.auditLog.findMany({ where: { eventId, action: "roster-entered" } });
    expect(log.map((l) => l.detail)).toEqual(["Added 2 from the club roster in one press. Left out: 0."]);
  });

  it("leaves out, and names with the reason, everybody somebody has to decide about", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { requirePhone: true } });
    const phone = "07700 900111";
    await member("goes", { phone });
    await member("nophone");
    await member("inactive", { phone, status: "inactive" });
    const waits = await member("waits", { phone });
    const left = await member("left", { phone });
    const ruled = await member("ruled", { phone });
    const inside = await member("inside", { phone });
    const visitor = await member("visitor", { phone });
    await entry("waits", 1, { memberId: waits.id, status: "pending" });
    await entry("left", 2, { memberId: left.id, status: "withdrawn" });
    await entry("ruled", 3, { memberId: ruled.id, status: "disqualified" });
    await entry("inside", 4, { memberId: inside.id });
    await entry("visitor", 1, { memberId: visitor.id, standing: "guest", eventId: (await tournament("last year")).id });

    // The screen's count and the names it shows before the press are the server's own.
    const before = await rosterForEvent(eventId);
    const said = { nophone: "mobile", waits: "waiting", left: "withdrawn", ruled: "disqualified", visitor: "guest" };
    expect(names(before.flatMap((c) => (c.leftOut ? [{ name: c.name, why: c.leftOut }] : [])))).toEqual(said);
    expect(await counted()).toBe(1);

    const res = await addWholeRosterToEvent(1);
    expect(res).toMatchObject({ ok: true, added: 1, alreadyIn: 1 });
    expect(names(res.leftOut)).toEqual(said);
    expect(await field()).toEqual(["waits:pending", "left:withdrawn", "ruled:disqualified", "inside:confirmed", "goes:confirmed"]);
  });

  it("a guest left out by the one press can still be ticked in", async () => {
    const visitor = await member("visitor");
    await entry("visitor", 1, { memberId: visitor.id, standing: "guest", eventId: (await tournament("last year")).id });
    expect((await addMembersToEvent([visitor.id])).added).toBe(1);
    expect(await field()).toEqual(["visitor:confirmed"]);
  });

  it("a field of 10 with 8 in it and 5 to go in: two in the field and three wait, in name order, behind whoever is in", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { capacity: 10 } });
    const inside = ["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"];
    for (const [i, who] of inside.entries()) await entry(who, i + 1);
    for (const who of ["eve", "dee", "cat", "bob", "abe"]) await member(who);
    const res = await addWholeRosterToEvent(5);
    expect(res).toMatchObject({ ok: true, added: 5, waitlisted: 3 });
    expect(await field()).toEqual([
      ...inside.map((who) => `${who}:confirmed`),
      "abe:confirmed", "bob:confirmed", "cat:waitlisted", "dee:waitlisted", "eve:waitlisted",
    ]);
  });

  it("a name typed in with no email is the same name on the roster: left out and named, never entered twice", async () => {
    const ann = await member("ann");
    await member("bea");
    await entry("ann", 1, { email: "" });
    expect(await counted(), "the button counts her").toBe(1);
    const res = await addWholeRosterToEvent(1);
    expect(res).toMatchObject({ ok: true, added: 1, alreadyIn: 0 });
    expect(names(res.leftOut)).toEqual({ ann: "same-name" });
    expect(await field()).toEqual(["ann:confirmed", "bea:confirmed"]);
    // She can still be ticked: two people of one name is the secretary's to say.
    expect((await addMembersToEvent([ann.id])).added).toBe(1);
  });

  it("CONTROL: the same name with another email is another person, and the member goes in", async () => {
    await member("ann");
    await entry("ann", 1, { email: at("another.ann") });
    expect(await addWholeRosterToEvent(await counted())).toMatchObject({ ok: true, added: 1, leftOut: [] });
    expect(await field()).toEqual(["ann:confirmed", "ann:confirmed"]);
  });

  it("typed on Entries first and the club's list brought in after: two records of her, and still one entry", async () => {
    const typed = await member("ann", { email: "" });
    const list = `name,email\n${TAG} ann,${at("ann")}\n${TAG} bea,${at("bea")}`;
    expect(await importCsvMembers(list)).toMatchObject({ imported: 2 });
    expect(await prisma.member.count({ where: { name: `${TAG} ann` } }), "CONTROL: the list made a second record of her").toBe(2);
    // Neither is entered: the one with the email goes in, and the other is named.
    expect(await counted()).toBe(2);
    const res = await addWholeRosterToEvent(2);
    expect(res).toMatchObject({ ok: true, added: 2, noEmailYet: [] });
    expect(names(res.leftOut)).toEqual({ ann: "twin" });
    expect((await prisma.player.findMany({ where: { eventId }, orderBy: { name: "asc" } })).map((p) => p.email)).toEqual([at("ann"), at("bea")]);
    // And where the typed record is the one in the field, the listed one is not put in beside it.
    await prisma.player.deleteMany({ where: { eventId } });
    await entry("ann", 1, { memberId: typed.id, email: "" });
    const again = await addWholeRosterToEvent(await counted());
    expect(names(again.leftOut)).toEqual({ ann: "same-name" });
    expect(await field()).toEqual(["ann:confirmed", "bea:confirmed"]);
  });

  it("a member with no email goes in, is named, and round codes come on so they can score", async () => {
    await member("ann");
    await member("nomail", { email: "" });
    const res = await addWholeRosterToEvent(2);
    expect(res).toMatchObject({ ok: true, added: 2, noEmailYet: [`${TAG} nomail`], codesTurnedOn: true });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).playerAccess).toBe("both");
  });

  it("nobody from another club, whatever is open next door", async () => {
    await member("ann");
    const other = await prisma.organization.create({ data: { name: `${TAG} next door`, kind: "club" } });
    await prisma.member.create({ data: { organizationId: other.id, name: `${TAG} stranger`, email: at("stranger") } });
    expect((await addWholeRosterToEvent(1)).added).toBe(1);
    expect(await field()).toEqual(["ann:confirmed"]);
  });

  it("is an assistant's to press as well, and nobody else's", async () => {
    await member("ann");
    Object.assign(session, { role: "player", viewRole: "player" });
    await expect(addWholeRosterToEvent(1)).rejects.toThrow();
    expect(await field()).toEqual([]);
    Object.assign(session, { role: "assistant", viewRole: "assistant" });
    expect((await addWholeRosterToEvent(1)).added).toBe(1);
  });
});

describe("never more than the button said, never twice, never half of it", () => {
  it("the roster changed under the screen: nobody goes in, and it says the number as it is now", async () => {
    await member("ann");
    const said = await counted();
    await member("bea");
    const res = await addWholeRosterToEvent(said);
    expect(res.ok).toBe(false);
    expect(res.error).toContain("It is 2 members now");
    expect(await field()).toEqual([]);
    expect((await addWholeRosterToEvent(2)).added).toBe(2);
  });

  it("anything but a whole number, 0 or more, is refused in words", async () => {
    await member("ann");
    for (const bad of [-1, 1.5, Number.NaN, "1", null, undefined, { length: 1 }]) {
      const res = await addWholeRosterToEvent(bad as number);
      expect(res.ok, String(bad)).toBe(false);
      // Its own sentence: the number check further on would say "Nobody was added" too, for another reason.
      expect(res.error, String(bad)).toContain("Nobody was added. Reload this screen");
    }
    expect(await field()).toEqual([]);
  });

  it("two presses at once: everybody goes in once, and the second says they are in", async () => {
    for (const who of ["ann", "bea", "cat", "dee"]) await member(who);
    const both = await Promise.all([addWholeRosterToEvent(4), addWholeRosterToEvent(4)]);
    expect(both.map((r) => r.ok)).toEqual([true, true]);
    expect(both.map((r) => r.added).sort()).toEqual([0, 4]);
    expect(both.find((r) => r.added === 0)!.alreadyIn).toBe(4);
    expect(await field()).toHaveLength(4);
    // Nothing done is nothing written down.
    expect(await prisma.auditLog.count({ where: { eventId, action: "roster-entered" } })).toBe(1);
  });

  it("the one press and the ticks at once enter nobody twice", async () => {
    const people = [];
    for (const who of ["ann", "bea", "cat", "dee"]) people.push(await member(who));
    await Promise.all([addWholeRosterToEvent(4), addMembersToEvent(people.map((m) => m.id))]);
    const rows = await prisma.player.findMany({ where: { eventId }, select: { memberId: true } });
    expect(new Set(rows.map((r) => r.memberId)).size).toBe(4);
    expect(rows).toHaveLength(4);
  });

  it("a press that fails part way leaves nobody in and no sign-in behind; pressed again, everybody goes in", async () => {
    for (const who of ["ann", "bea", "cat"]) await member(who);
    breaks.on = "cat";
    await expect(addWholeRosterToEvent(3)).rejects.toThrow();
    expect(await field()).toEqual([]);
    expect(await prisma.account.count({ where: { eventId } })).toBe(0);
    breaks.on = "";
    expect((await addWholeRosterToEvent(3)).added).toBe(3);
  });
});

describe("where the one press is shut", () => {
  it("after publish it enters nobody and says to tick them; a tick still takes a late entry", async () => {
    const ann = await member("ann");
    await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
    const res = await addWholeRosterToEvent(1);
    expect(res.ok).toBe(false);
    expect(res.error).toBe("Nobody was added. This tournament is published now, so tick the players who are joining, then add them.");
    expect(await field()).toEqual([]);
    // CONTROL: the field itself is open, so it is the one press that is shut.
    expect((await addMembersToEvent([ann.id])).added).toBe(1);
  });

  it("a completed tournament and a casual round take nobody", async () => {
    await member("ann");
    for (const data of [{ status: "completed" }, { status: "draft", shape: "match" }]) {
      await prisma.event.update({ where: { id: eventId }, data });
      const res = await addWholeRosterToEvent(1);
      expect(res.ok, JSON.stringify(data)).toBe(false);
      expect(res.error, JSON.stringify(data)).toBeTruthy();
    }
    expect(await field()).toEqual([]);
  });
});
