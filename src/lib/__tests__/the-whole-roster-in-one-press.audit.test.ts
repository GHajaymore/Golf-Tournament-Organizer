import "dotenv/config";
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE WHOLE ROSTER INTO THE TOURNAMENT IN ONE PRESS (20 Dec 2026, journey decision row 5).
 *
 * One press decides for the secretary who goes in, so every decision is pressed here against real rows: who is left out and why,
 * the waiting list, who may press, a list that is not the one the button showed, a press while published, two presses at once,
 * and a press that fails part way, one that waits while somebody publishes it, and one pressed again after its answer was lost. Who is sorted where, case by case, is `roster-entry.test.ts`; the press as the secretary is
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
/** The press fails once this member's list is written, its entries and its sign-ins: whatever is not on the lock's own connection stays behind. */
const breaks = vi.hoisted(() => ({ on: "" }));
vi.mock("@/lib/services/player-access", async (real) => {
  const mod = await real<typeof import("@/lib/services/player-access")>();
  return {
    ...mod,
    grantPlayerAccounts: async (...args: Parameters<typeof mod.grantPlayerAccounts>) => {
      await mod.grantPlayerAccounts(...args);
      if (breaks.on && args[2].some((p) => p.name.endsWith(breaks.on))) throw new Error("zz: the press failed after its writes");
    },
  };
});

const { addMembersToEvent, addWholeRosterToEvent, importCsvMembers } = await import("@/app/actions/roster");
const { importCsvSignups } = await import("@/app/actions/tournament");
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

const member = (who: string, over: { id?: string; email?: string; phone?: string; ghin?: string; memberNumber?: string; status?: string; handicap?: number; handicapSource?: string } = {}) =>
  prisma.member.create({ data: { organizationId: orgId, name: `${TAG} ${who}`, email: at(who), handicap: 9, handicapSource: "manual", ...over } });
const entry = (who: string, seed: number, over: { memberId?: string; email?: string; status?: string; standing?: string; eventId?: string } = {}) =>
  prisma.player.create({ data: { eventId, name: `${TAG} ${who}`, email: at(who), seed, status: "confirmed", handicap: 9, ...over } });

/** The field as stored: who, and where they stand. */
const field = async () =>
  (await prisma.player.findMany({ where: { eventId }, orderBy: { seed: "asc" } })).map((p) => `${p.name.slice(TAG.length + 1)}:${p.status}`);
/** The number on the screen's button. */
const counted = async () => (await rosterForEvent(eventId)).filter((c) => !c.entered && !c.leftOut).length;
/** Who the screen says goes in, by record and in its order: what its press sends. */
const screenTakes = async () => (await rosterForEvent(eventId)).filter((c) => !c.entered && !c.leftOut).map((c) => c.id);
/** The button pressed on a screen just drawn. A row about a screen left open keeps its own `screenTakes` and sends that. */
const thePress = async () => addWholeRosterToEvent(await screenTakes());

/**
 * `press` made while another entry holds the event's entry lock: it is SEEN waiting behind it, then `change` is made and committed, and
 * only then is the lock let go. Held SHARED on purpose: a press asking for it exclusively waits behind that, and one that asked for a
 * shared one would not, and two presses at once would both go in.
 */
async function pressedWhileHeld<T>(press: () => Promise<T>, change: () => Promise<unknown> = async () => {}): Promise<T> {
  let pressed: Promise<T> | null = null;
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${eventId}))`;
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      pressed = press();
      pressed.catch(() => {});
      let waiting = 0;
      for (let i = 0; i < 200 && waiting === 0; i += 1) {
        await new Promise((done) => setTimeout(done, 25));
        [{ n: waiting }] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND ${pid}::int = ANY(pg_blocking_pids(pid))`;
      }
      expect(waiting, "the press did not wait for the entry lock").toBeGreaterThan(0);
      await change();
    },
    { timeout: 15_000 },
  );
  return pressed!;
}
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
    const res = await thePress();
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

    const res = await thePress();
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
    const res = await thePress();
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
    const res = await thePress();
    expect(res).toMatchObject({ ok: true, added: 1, alreadyIn: 0 });
    expect(names(res.leftOut)).toEqual({ ann: "same-name" });
    expect(await field()).toEqual(["ann:confirmed", "bea:confirmed"]);
    // She can still be ticked: two people of one name is the secretary's to say.
    expect((await addMembersToEvent([ann.id])).added).toBe(1);
  });

  it("CONTROL: the same name with another email is another person, and the member goes in", async () => {
    await member("ann");
    await entry("ann", 1, { email: at("another.ann") });
    expect(await thePress()).toMatchObject({ ok: true, added: 1, leftOut: [] });
    expect(await field()).toEqual(["ann:confirmed", "ann:confirmed"]);
  });

  it("typed on Entries first and the club's list brought in after: the list puts the email on her one record, and she is in once", async () => {
    const typed = await member("ann", { email: "" });
    await entry("ann", 1, { memberId: typed.id, email: "" });
    const list = `name,email\n${TAG} ann,${at("ann")}\n${TAG} bea,${at("bea")}`;
    expect(await importCsvMembers(list)).toMatchObject({ imported: 1, updated: 1 });
    expect((await prisma.member.findMany({ where: { name: `${TAG} ann` } })).map((m) => [m.id, m.email])).toEqual([[typed.id, at("ann")]]);
    expect(await counted()).toBe(1);
    expect(await thePress()).toMatchObject({ ok: true, added: 1, alreadyIn: 1, leftOut: [] });
    expect(await field()).toEqual(["ann:confirmed", "bea:confirmed"]);
  });

  it("two of one name with no email, and a handicap ID or member number that differs: both go in, on the press and beside an entry", async () => {
    await member("ann", { email: "", ghin: "7001" });
    await member("ann", { email: "", ghin: "7002" });
    await member("bea", { email: "", memberNumber: "41" });
    const typed = await member("bea", { email: "", memberNumber: "42" });
    // Bea's number is on the member her entry is filed under, not on the entry: it is read from there.
    await entry("bea", 1, { memberId: typed.id, email: "" });
    expect(await counted()).toBe(3);
    expect(await thePress()).toMatchObject({ ok: true, added: 3, alreadyIn: 1, leftOut: [] });
    expect(await field()).toEqual(["bea:confirmed", "ann:confirmed", "ann:confirmed", "bea:confirmed"]);
  });

  it("an organizer who plays keeps the role on her sign-in, and it takes her name as the club has it", async () => {
    await prisma.account.create({ data: { eventId, name: "zz as she typed it", email: at("ann"), role: "assistant" } });
    await member("ann");
    await member("bea");
    expect((await thePress()).added).toBe(2);
    expect((await prisma.account.findMany({ where: { eventId }, orderBy: { email: "asc" } })).map((a) => [a.email, a.name, a.role])).toEqual([
      [at("ann"), `${TAG} ann`, "assistant"],
      [at("bea"), `${TAG} bea`, "player"],
    ]);
  });

  it("the entry list as well: a sign-in that was there keeps its role and takes the name on the list", async () => {
    await prisma.account.create({ data: { eventId, name: "zz as she typed it", email: at("ann"), role: "assistant" } });
    const list = [["Name", "Email", "Handicap"], [TAG + " ann", at("ann"), "9"], [TAG + " bea", at("bea"), "9"]].map((line) => line.join(",")).join("\n");
    expect(await importCsvSignups(list)).toMatchObject({ imported: 2 });
    expect((await prisma.account.findMany({ where: { eventId }, orderBy: { email: "asc" } })).map((a) => [a.email, a.name, a.role])).toEqual([
      [at("ann"), `${TAG} ann`, "assistant"],
      [at("bea"), `${TAG} bea`, "player"],
    ]);
  });

  it("two records of her on the roster, one with the email: still one entry", async () => {
    const typed = await member("ann", { email: "" });
    await member("ann");
    await member("bea");
    // Neither is entered: the one with the email goes in, and the other is named.
    expect(await counted()).toBe(2);
    const res = await thePress();
    expect(res).toMatchObject({ ok: true, added: 2, noEmailYet: [] });
    expect(names(res.leftOut)).toEqual({ ann: "twin" });
    expect((await prisma.player.findMany({ where: { eventId }, orderBy: { name: "asc" } })).map((p) => p.email)).toEqual([at("ann"), at("bea")]);
    // And where the typed record is the one in the field, the listed one is not put in beside it.
    await prisma.player.deleteMany({ where: { eventId } });
    await entry("ann", 1, { memberId: typed.id, email: "" });
    const again = await thePress();
    expect(names(again.leftOut)).toEqual({ ann: "same-name" });
    expect(await field()).toEqual(["ann:confirmed", "bea:confirmed"]);
  });

  it("two records of one name and no email: the screen and the press choose the same one, whichever was made first", async () => {
    // The later id is written first, so the order they were stored in is not the order of their ids.
    for (const id of ["b", "a"]) await member("ann", { id: `${TAG}-${process.pid}-${id}`, email: "" });
    const first = `${TAG}-${process.pid}-a`;
    expect(await screenTakes(), "the screen counts the other record").toEqual([first]);
    const res = await thePress();
    expect(res).toMatchObject({ ok: true, added: 1 });
    expect(names(res.leftOut)).toEqual({ ann: "twin" });
    expect((await prisma.player.findMany({ where: { eventId } })).map((p) => p.memberId), "the press took the other record").toEqual([first]);
  });

  it("two records of one name and no email, and only one has an index: that one goes in", async () => {
    await member("ann", { id: `${TAG}-${process.pid}-a`, email: "", handicap: 0, handicapSource: "none" });
    const known = await member("ann", { id: `${TAG}-${process.pid}-b`, email: "", handicap: 14.2 });
    expect(await screenTakes()).toEqual([known.id]);
    expect((await thePress()).added).toBe(1);
    expect((await prisma.player.findMany({ where: { eventId } })).map((p) => [p.memberId, p.handicap]), "she plays off nothing").toEqual([[known.id, 14.2]]);
  });

  it("a member with no email goes in, is named, and round codes come on so they can score", async () => {
    await member("ann");
    await member("nomail", { email: "" });
    const res = await thePress();
    expect(res).toMatchObject({ ok: true, added: 2, noEmailYet: [`${TAG} nomail`], codesTurnedOn: true });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).playerAccess).toBe("both");
  });

  it("nobody from another club, whatever is open next door", async () => {
    await member("ann");
    const other = await prisma.organization.create({ data: { name: `${TAG} next door`, kind: "club" } });
    await prisma.member.create({ data: { organizationId: other.id, name: `${TAG} stranger`, email: at("stranger") } });
    expect((await thePress()).added).toBe(1);
    expect(await field()).toEqual(["ann:confirmed"]);
  });

  it("is an assistant's to press as well, and nobody else's", async () => {
    await member("ann");
    Object.assign(session, { role: "player", viewRole: "player" });
    await expect(thePress()).rejects.toThrow();
    expect(await field()).toEqual([]);
    Object.assign(session, { role: "assistant", viewRole: "assistant" });
    expect((await thePress()).added).toBe(1);
  });
});

describe("never more than the button said, never twice, never half of it", () => {
  it("the roster changed under the screen: nobody goes in, and it says the number as it is now", async () => {
    await member("ann");
    const shown = await screenTakes();
    await member("bea");
    const res = await addWholeRosterToEvent(shown);
    expect(res.ok).toBe(false);
    expect(res.error).toContain("It is 2 members now");
    expect(await field()).toEqual([]);
    expect((await thePress()).added).toBe(2);
  });

  it("swapped, the number unchanged: one made inactive and another added, and nobody goes in, because it is not who she was shown", async () => {
    await member("ann");
    await member("bea");
    const cat = await member("cat");
    const shown = await screenTakes();
    await prisma.member.update({ where: { id: cat.id }, data: { status: "inactive" } });
    await member("dee");
    expect(await counted(), "CONTROL: the number on the button is the same").toBe(shown.length);
    const res = await addWholeRosterToEvent(shown);
    expect(await field(), "somebody she was never shown went in").toEqual([]);
    expect(res).toMatchObject({ ok: false, added: 0 });
    expect(res.error).toContain("the roster or the entries changed after this screen was opened. It is 3 members now");
    // The screen as it is now, and the same press: it goes through.
    expect((await thePress()).added).toBe(3);
    expect(await field()).toEqual(["ann:confirmed", "bea:confirmed", "dee:confirmed"]);
  });

  it("the same people in another order: the order decides who waits, so nobody goes in until she has seen it", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { capacity: 1 } });
    const ann = await member("ann");
    const bea = await member("bea");
    const shown = await screenTakes();
    expect(shown, "CONTROL: ann is first, and would have the one place").toEqual([ann.id, bea.id]);
    await prisma.member.update({ where: { id: ann.id }, data: { name: `${TAG} zoe` } });
    const res = await addWholeRosterToEvent(shown);
    expect(res.ok).toBe(false);
    expect(await field()).toEqual([]);
    expect(await thePress()).toMatchObject({ ok: true, added: 2, waitlisted: 1 });
    expect(await field()).toEqual(["bea:confirmed", "zoe:waitlisted"]);
  });

  it("an empty list, and anything but a list of records, is refused in words", async () => {
    const ann = await member("ann");
    for (const bad of [[], [""], [ann.id, ""], [ann.id, 5], [null], [[ann.id]], ["x".repeat(65)], ann.id, 1, null, undefined, { length: 1, 0: ann.id }]) {
      const res = await addWholeRosterToEvent(bad as string[]);
      expect(res.ok, JSON.stringify(bad)).toBe(false);
      // Its own sentence: the comparison further on would say "Nobody was added" too, for another reason.
      expect(res.error, JSON.stringify(bad)).toContain("Nobody was added. Reload this screen");
    }
    expect(await field()).toEqual([]);
    // CONTROL: her record alone, the list the screen would send, goes in.
    expect((await addWholeRosterToEvent([ann.id])).added).toBe(1);
  });

  it("two presses at once: everybody goes in once, and the second says they are in", async () => {
    for (const who of ["ann", "bea", "cat", "dee"]) await member(who);
    const shown = await screenTakes();
    const both = await Promise.all([addWholeRosterToEvent(shown), addWholeRosterToEvent(shown)]);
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
    const shown = await screenTakes();
    await Promise.all([addWholeRosterToEvent(shown), addMembersToEvent(people.map((m) => m.id))]);
    const rows = await prisma.player.findMany({ where: { eventId }, select: { memberId: true } });
    expect(new Set(rows.map((r) => r.memberId)).size).toBe(4);
    expect(rows).toHaveLength(4);
  });

  it("a press that fails part way leaves nobody in and no sign-in behind; pressed again, everybody goes in", async () => {
    for (const who of ["ann", "bea", "cat"]) await member(who);
    const shown = await screenTakes();
    breaks.on = "cat";
    await expect(addWholeRosterToEvent(shown)).rejects.toThrow();
    expect(await field()).toEqual([]);
    expect(await prisma.account.count({ where: { eventId } })).toBe(0);
    breaks.on = "";
    expect((await addWholeRosterToEvent(shown)).added).toBe(3);
  });
});

/**
 * "NOBODY GOES IN TWICE" IS WHAT THE SCREEN SAYS WHEN AN ANSWER IS LOST, so it is pressed again here, for both presses. The ticks are the
 * hard case: a same name and a guest are put in because she ticked them, with no email to be known by.
 */
describe("pressed again after the answer was lost", () => {
  it("the ticks: a same name with no email, and a guest, are in once each, and the second press skips them", async () => {
    await entry("ann", 1, { email: "" });
    const ann = await member("ann", { email: "" });
    const visitor = await member("visitor", { email: "" });
    await entry("visitor", 1, { memberId: visitor.id, email: "", standing: "guest", eventId: (await tournament("last year")).id });
    const ticked = [ann.id, visitor.id];
    expect(await addMembersToEvent(ticked)).toMatchObject({ ok: true, added: 2, skipped: 0 });
    expect(await addMembersToEvent(ticked)).toMatchObject({ ok: true, added: 0, skipped: 2 });
    expect((await prisma.player.findMany({ where: { eventId, memberId: { in: ticked } } })).map((p) => p.memberId).sort()).toEqual([...ticked].sort());
    expect(await field()).toHaveLength(3);
  });

  it("the one press: the same list sent twice, everybody is in once, and the second says they are in", async () => {
    for (const who of ["ann", "bea"]) await member(who, { email: "" });
    const shown = await screenTakes();
    expect(await addWholeRosterToEvent(shown)).toMatchObject({ ok: true, added: 2 });
    expect(await addWholeRosterToEvent(shown)).toMatchObject({ ok: true, added: 0, alreadyIn: 2 });
    expect(await field()).toEqual(["ann:confirmed", "bea:confirmed"]);
  });
});

describe("a press that waited for another entry", () => {
  it("published while it waited: nobody goes in, as if it had been pressed after", async () => {
    for (const who of ["ann", "bea"]) await member(who);
    const shown = await screenTakes();
    const res = await pressedWhileHeld(() => addWholeRosterToEvent(shown), () => prisma.event.update({ where: { id: eventId }, data: { status: "live" } }));
    expect(res.ok, "the whole roster went into a published tournament").toBe(false);
    expect(res.error).toBe("Nobody was added. This tournament is published now, so tick the players who are joining, then add them.");
    expect(await field()).toEqual([]);
  });

  it("CONTROL: nothing changed while it waited, and everybody goes in", async () => {
    for (const who of ["ann", "bea"]) await member(who);
    const shown = await screenTakes();
    expect(await pressedWhileHeld(() => addWholeRosterToEvent(shown))).toMatchObject({ ok: true, added: 2 });
  });

  it("an entry list, while the members on it went in from the roster: they are in once, and only the rest of the list goes in", async () => {
    const ann = await member("ann");
    const cat = await member("cat", { email: "" });
    const line = (who: string, email: string) => [TAG + " " + who, email, "9"].join(",");
    const res = await pressedWhileHeld(
      () => importCsvSignups(["Name,Email,Handicap", line("ann", at("ann")), line("cat", ""), line("dee", at("dee"))].join("\n")),
      async () => {
        await entry("ann", 1, { memberId: ann.id });
        await entry("cat", 2, { memberId: cat.id, email: "" });
      },
    );
    expect(await field(), "the list entered somebody the roster had just put in").toEqual(["ann:confirmed", "cat:confirmed", "dee:confirmed"]);
    expect(res).toMatchObject({ imported: 1, skippedDuplicates: 2 });
    expect(await prisma.account.count({ where: { eventId, email: at("dee"), role: "player" } })).toBe(1);
  });

  it("the ticks, while an entry list put two of the three in: they are in once, and the third goes in", async () => {
    const [ann, cat, dee] = [await member("ann"), await member("cat", { email: "" }), await member("dee")];
    const res = await pressedWhileHeld(
      () => addMembersToEvent([ann.id, cat.id, dee.id]),
      async () => {
        await entry("ann", 1, { memberId: ann.id });
        await entry("cat", 2, { memberId: cat.id, email: "" });
      },
    );
    expect(await field(), "a tick entered somebody the list had just put in").toEqual(["ann:confirmed", "cat:confirmed", "dee:confirmed"]);
    expect(res).toMatchObject({ ok: true, added: 1, skipped: 2 });
  });

  it("the ticks wait for it as well, and still take a late entry once it is published", async () => {
    const ann = await member("ann");
    const res = await pressedWhileHeld(() => addMembersToEvent([ann.id]), () => prisma.event.update({ where: { id: eventId }, data: { status: "live" } }));
    expect(res).toMatchObject({ ok: true, added: 1 });
    expect(await field()).toEqual(["ann:confirmed"]);
  });
});

describe("where the one press is shut", () => {
  it("after publish it enters nobody and says to tick them; a tick still takes a late entry", async () => {
    const ann = await member("ann");
    await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
    const res = await thePress();
    expect(res.ok).toBe(false);
    expect(res.error).toBe("Nobody was added. This tournament is published now, so tick the players who are joining, then add them.");
    expect(await field()).toEqual([]);
    // CONTROL: the field itself is open, so it is the one press that is shut.
    expect((await addMembersToEvent([ann.id])).added).toBe(1);
  });

  it("CONTROL: published before the press, with a committee correction to the field open, it is open too", async () => {
    await member("ann");
    await prisma.event.update({
      where: { id: eventId },
      data: { status: "live", correctionScope: "field", correctionReason: "The list came in late", correctionBy: `${TAG} secretary`, correctionUntil: new Date(Date.now() + 3_600_000) },
    });
    expect(await thePress()).toMatchObject({ ok: true, added: 1 });
  });

  it("a completed tournament and a casual round take nobody", async () => {
    await member("ann");
    for (const data of [{ status: "completed" }, { status: "draft", shape: "match" }]) {
      await prisma.event.update({ where: { id: eventId }, data });
      const res = await thePress();
      expect(res.ok, JSON.stringify(data)).toBe(false);
      expect(res.error, JSON.stringify(data)).toBeTruthy();
    }
    expect(await field()).toEqual([]);
  });
});
