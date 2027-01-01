import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { membershipFor, messageableField, openDirectThreadWithPlayers, postToScope, threadsFor, threadView } from "@/lib/services/messaging";

/**
 * A PLAYER WRITES TO THE OTHERS PLAYING (Golf Product Lead, 1 Jan 2027), against real rows.
 *
 * Who may see the list of entrants in Messages and start a conversation with one:
 *
 *   the organizer, an assistant   every entry, whatever its state
 *   a player with a confirmed entry   the confirmed entries
 *   anybody else                  nobody; they have their own line to the organizer
 *
 * The rows are the ruling's, worked by hand. The field: zz-Ann and zz-Ben confirmed, zz-Cal waiting for approval, zz-Di on the
 * waiting list, zz-Ed disqualified (zz-Ann wrote to him while he was still playing), zz-Gus withdrawn once and entered again;
 * zz-Fay is a member of the club with no entry; zz-Org runs the event and does not play.
 *
 * It is about STARTING a conversation. One already begun is read and answered by those in it.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const MARK = "zz-writes-to-the-field";
const at = (who: string) => `${MARK}-${who}@example.invalid`;
const ONCE_CONFIRMED = "You can write to other players once your entry is confirmed.";
const ORGANIZER_NOW = "You can message the organizer now.";
const LEFT = "You're not playing in this event now, so you can read this but not post. Ask the organizer if that is wrong.";

let eventId = "";
let begun = "";
const id: Record<string, string> = {};

async function cleanUp() {
  const clubs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const ids = clubs.map((c) => c.id);
  await prisma.thread.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.event.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.member.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

const as = async (who: string, role: "admin" | "assistant" | "player" = "player") => (await membershipFor({ email: at(who), role }, eventId))!;
const listOf = async (who: string, role: "admin" | "assistant" | "player" = "player") => (await messageableField(await as(who, role))).map((p) => p.id).sort();
const ids = (...who: string[]) => who.map((w) => id[w]).sort();
const directThreads = () => prisma.thread.count({ where: { eventId, scopeKey: { startsWith: "direct:" } } });

beforeAll(async () => {
  await cleanUp();
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: { organizationId: org.id, name: `${MARK} open`, dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${Date.now()}` },
  });
  eventId = event.id;
  await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  // The older row at zz-Gus's address comes first: whichever door asks, he is the confirmed one.
  const field: [string, string, string][] = [
    ["ann", "zz-Ann", "confirmed"],
    ["ben", "zz-Ben", "confirmed"],
    ["cal", "zz-Cal", "pending"],
    ["di", "zz-Di", "waitlisted"],
    ["ed", "zz-Ed", "confirmed"],
    ["gusOld", "zz-Gus", "withdrawn"],
    ["gus", "zz-Gus", "confirmed"],
  ];
  for (const [i, [who, name, status]] of field.entries()) {
    id[who] = (await prisma.player.create({ data: { eventId, name, email: at(who.replace("Old", "")), seed: i + 1, status } })).id;
  }
  await prisma.member.create({ data: { organizationId: org.id, name: "zz-Fay", email: at("fay") } });
  // zz-Ann writes to zz-Ed while he is still playing; the Committee then disqualifies him.
  const first = await openDirectThreadWithPlayers(await as("ann"), [id.ed], "zz-Ann", "zz See you on the first tee.");
  if (!first.ok || !first.threadId) throw new Error(`the fixture's first conversation was not begun: ${first.error ?? ""}`);
  begun = first.threadId;
  await prisma.player.update({ where: { id: id.ed }, data: { status: "disqualified" } });
});

afterAll(async () => {
  try {
    await cleanUp();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a player with a confirmed entry", () => {
  it("is offered the others with a confirmed entry, and nobody else", async () => {
    expect(await listOf("ann")).toEqual(ids("ben", "gus"));
  });

  it.each(["cal", "di", "ed", "gusOld"])("asks for %s by the entry's id: refused, and no conversation is made", async (who) => {
    const before = await directThreads();
    const res = await openDirectThreadWithPlayers(await as("ann"), [id[who]], "zz-Ann", "zz hello");
    expect(res.ok).toBe(false);
    expect(res.error).toContain("isn't in this tournament");
    expect(await directThreads()).toBe(before);
  });

  it("one refused name refuses the whole request", async () => {
    const before = await directThreads();
    expect((await openDirectThreadWithPlayers(await as("ann"), [id.ben, id.cal], "zz-Ann", "zz hello both")).ok).toBe(false);
    expect(await directThreads()).toBe(before);
  });

  it("CONTROL: writes to another confirmed player, who reads it", async () => {
    const res = await openDirectThreadWithPlayers(await as("ann"), [id.ben], "zz-Ann", "zz Fancy nine holes on Friday?");
    expect(res.ok).toBe(true);
    expect((await threadsFor(await as("ben"))).map((t) => t.id)).toContain(res.threadId);
  });

  it("CONTROL: two entries at one address, one of them confirmed: he is in", async () => {
    expect(await listOf("gus")).toEqual(ids("ann", "ben"));
    expect((await openDirectThreadWithPlayers(await as("gus"), [id.ann], "zz-Gus", "zz Back in the field.")).ok).toBe(true);
  });
});

describe("somebody with no confirmed entry", () => {
  const rows: [string, string, string][] = [
    ["cal", "waiting for approval", `${ONCE_CONFIRMED} ${ORGANIZER_NOW}`],
    ["di", "on the waiting list", `${ONCE_CONFIRMED} ${ORGANIZER_NOW}`],
    ["ed", "disqualified", LEFT],
    ["fay", "a member with no entry", ONCE_CONFIRMED],
  ];

  it.each(rows)("%s (%s) is offered nobody, and a request naming a player is refused in words", async (who, state, words) => {
    expect(await listOf(who), state).toEqual([]);
    const before = await directThreads();
    const res = await openDirectThreadWithPlayers(await as(who), [id.ann], who, "zz hello");
    expect(res).toEqual({ ok: false, error: words });
    expect(await directThreads()).toBe(before);
    // And not to each other either.
    expect((await openDirectThreadWithPlayers(await as(who), [id.di], who, "zz hello")).ok).toBe(false);
    expect(await directThreads()).toBe(before);
  });

  it.each(["cal", "di", "ed"])("%s still writes to the organizer on their own line, and the organizer reads it", async (who) => {
    const sent = await postToScope(await as(who), `desk:${id[who]}`, `zz Am I in? (${who})`, who);
    expect(sent.ok).toBe(true);
    expect((await threadsFor(await as("org", "admin"))).map((t) => t.id)).toContain(sent.threadId);
    // Their own line only: nobody else's, and nothing a round or a flight holds.
    expect((await postToScope(await as(who), `desk:${id.ann}`, "zz not mine", who)).ok).toBe(false);
    expect((await threadsFor(await as(who))).some((t) => /^(round|flight|match|team|foursome):/.test(t.scopeKey))).toBe(false);
  });

  it("somebody waiting reads none of the event's notices: the line to the organizer is all they have", async () => {
    const told = await postToScope(await as("org", "admin"), "event:", "zz Tee times are out.", "zz-Org");
    expect(told.ok).toBe(true);
    for (const who of ["cal", "di"]) expect((await threadsFor(await as(who))).map((t) => t.id), who).not.toContain(told.threadId);
    // CONTROL: a player in the field is shown it.
    expect((await threadsFor(await as("ann"))).map((t) => t.id)).toContain(told.threadId);
  });
});

describe("the organizer and an assistant", () => {
  it.each(["admin", "assistant"] as const)("%s: is offered every entry, whatever its state", async (role) => {
    expect(await listOf("org", role)).toEqual(ids("ann", "ben", "cal", "di", "ed", "gus", "gusOld"));
  });

  it("writes to somebody waiting for approval, who reads it and answers", async () => {
    const res = await openDirectThreadWithPlayers(await as("org", "admin"), [id.cal], "zz-Org", "zz We are checking your handicap.");
    expect(res.ok).toBe(true);
    const cal = await as("cal");
    const view = await threadView(cal, res.threadId!);
    expect(view?.messages.map((m) => m.body)).toEqual(["zz We are checking your handicap."]);
    expect((await postToScope(cal, view!.scopeKey, "zz Thank you.", "zz-Cal")).ok).toBe(true);
  });

  it("an organizer who has an entry of their own still waiting is the organizer", async () => {
    expect(await listOf("cal", "admin")).toEqual(ids("ann", "ben", "di", "ed", "gus", "gusOld"));
    expect((await openDirectThreadWithPlayers(await as("cal", "admin"), [id.di], "zz-Cal", "zz A place has come up.")).ok).toBe(true);
  });
});

describe("a conversation already begun", () => {
  it("stays with the two in it: both read it, and the one who has left the field answers", async () => {
    const ed = await as("ed");
    const view = await threadView(ed, begun);
    expect(view?.messages.map((m) => m.body)).toEqual(["zz See you on the first tee."]);
    expect((await postToScope(ed, view!.scopeKey, "zz I will not be there now.", "zz-Ed")).ok).toBe(true);
    expect((await threadView(await as("ann"), begun))?.messages.map((m) => m.body)).toEqual(["zz See you on the first tee.", "zz I will not be there now."]);
  });
});

describe("once the entry is confirmed", () => {
  it("the list is the field, and the press goes through", async () => {
    await prisma.player.update({ where: { id: id.cal }, data: { status: "confirmed" } });
    expect(await listOf("cal")).toEqual(ids("ann", "ben", "gus"));
    expect((await openDirectThreadWithPlayers(await as("cal"), [id.ben], "zz-Cal", "zz I am in.")).ok).toBe(true);
  });
});
