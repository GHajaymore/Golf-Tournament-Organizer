import "dotenv/config";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { Session } from "@/lib/auth";
import { clubToday } from "@/lib/domain/club-clock";
import { addDays, shortDate } from "@/lib/domain/round-dates";

/**
 * THE ONE "NEXT", AGAINST REAL ROWS (navigation slice S1). `eventNextForMany` reads the sign-up, the prizes and
 * the field off real rows and hands them to `eventNext`: the entries hinge, the placing prizes owed, and no home
 * for a casual round.
 *
 * Throwaway club and events marked `zz-event-next`, invented names, `@example.invalid`, removed before and
 * after. Development database only. The day is TOLD (`TODAY`): this file has no clock.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-next-job-reads-real-rows.audit.test.ts
 */

vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/app/actions/auth", () => ({ enterTournament: async () => {} }));

const { eventNextForMany } = await import("@/lib/services/event-next");

const { openTournamentJob, secretaryHomeFor } = await import("@/lib/services/whats-next");
const { needsYouNow } = await import("@/lib/domain/needs-you-now");
const { cupBoard } = await import("@/lib/services/cup");
const { NeedsYouNow } = await import("@/components/NeedsYouNow");

const prisma = new PrismaClient();
const TAG = "zz-event-next";
const TODAY = "2026-11-03";
const ids = { open: "", finished: "", casual: "" };
const finishedPlayers: string[] = [];

async function clean() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

async function eventWith(orgId: string, name: string, over: Record<string, unknown>) {
  const ev = await prisma.event.create({
    data: {
      name: `${TAG} ${name}`,
      organizationId: orgId,
      dates: "14 Nov 2026",
      startOn: "2026-11-14",
      course: "Invented Links",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}`,
      status: "draft",
      ...over,
    },
    select: { id: true },
  });
  return ev.id;
}

async function players(eventId: string, n: number): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const p = await prisma.player.create({
      data: { eventId, name: `Invented Player ${i + 1}`, email: `${TAG}-${eventId.slice(-6)}-${i + 1}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 10 },
      select: { id: true },
    });
    out.push(p.id);
  }
  return out;
}

beforeAll(async () => {
  await clean();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });

  // A draft medal with its sign-up link open and a closing date a week ahead: the hinge.
  ids.open = await eventWith(org.id, "open", { registrationOpen: true, regDeadline: "2026-11-10" });
  await prisma.stage.create({ data: { eventId: ids.open, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  await players(ids.open, 3);

  // A completed medal with two placing prizes (one awarded) and one skill prize nobody has won.
  ids.finished = await eventWith(org.id, "finished", { status: "completed" });
  await prisma.stage.create({ data: { eventId: ids.finished, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, closedAt: new Date() } });
  finishedPlayers.push(...(await players(ids.finished, 3)));
  await prisma.prize.create({ data: { eventId: ids.finished, position: 0, category: "Winner", amount: 40, winnerId: finishedPlayers[0] } });
  await prisma.prize.create({ data: { eventId: ids.finished, position: 1, category: "Runner-up", amount: 20 } });
  await prisma.prize.create({ data: { eventId: ids.finished, position: 2, category: "Closest to Pin (Hole 7)", amount: 10, countsForOnePrize: false } });

  // A casual round has no event home.
  ids.casual = await eventWith(org.id, "casual", { shape: "match", status: "live" });
  await prisma.stage.create({ data: { eventId: ids.casual, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  await players(ids.casual, 2);
}, 120_000);

afterAll(async () => {
  await clean();
  await prisma.$disconnect();
}, 120_000);

/**
 * THE EVENT'S DAY IS ROUND 1'S DAY (12 Dec 2026), on the rows the app really writes: Event details sets `Event.startOn`, and nothing
 * sets a one-round event's `Stage.playedOn`. Each event is launched, with a tee sheet saved and not published.
 */
describe("a launched event with a saved tee sheet, by whose day is set", () => {
  const SHEET = JSON.stringify({ groups: [{ time: "09:00", playerIds: [] }] });
  const own: Record<string, string> = {};
  let orgId = "";

  async function launchedWith(name: string, startOn: string, playedOn: readonly string[], firstClosed = false) {
    const id = await eventWith(orgId, name, { status: "live", startOn, dates: startOn ? shortDate(startOn, "en-US") : "" });
    const field = await players(id, 3);
    for (const [position, on] of playedOn.entries()) {
      const closedAt = firstClosed && position === 0 ? new Date() : null;
      const s = await prisma.stage.create({ data: { eventId: id, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, playedOn: on, teeSheet: SHEET, closedAt } });
      if (closedAt) for (const playerId of field) await prisma.scorecard.create({ data: { eventId: id, stageId: s.id, playerId, strokes: JSON.stringify(new Array(18).fill(5)), status: "approved" } });
    }
    own[name] = id;
  }
  const jobOf = async (name: string) => (await eventNextForMany([own[name]], TODAY)).get(own[name])!;

  beforeAll(async () => {
    orgId = (await prisma.organization.create({ data: { name: `${TAG} day club`, kind: "club", timeZone: "UTC" }, select: { id: true } })).id;
    await launchedWith("blank", "2026-11-14", [""]);
    await launchedWith("own-day", "2026-11-14", ["2026-11-15"]);
    await launchedWith("second-blank", "2026-11-14", ["", ""], true);
    await launchedWith("no-day", "", [""]);
  }, 120_000);

  it("the event dated, the round blank: Upcoming, and the job is Publish Round 1's tee times for the event's day", async () => {
    const n = await jobOf("blank");
    expect(n.phase).toBe("upcoming");
    expect(n.job).toMatchObject({ key: "tee-sheet", action: "Publish Round 1's tee times", text: `Round 1 tee sheet for ${shortDate("2026-11-14", "en-US")} is not published` });
  });

  it("the tee times room's own reading (`openTournamentJob`) says the same", async () => {
    expect(await openTournamentJob(own.blank, TODAY)).toMatchObject({ key: "tee-sheet", text: `Round 1 tee sheet for ${shortDate("2026-11-14", "en-US")} is not published` });
  });

  it("the round dated differently: its own day wins", async () => {
    expect((await jobOf("own-day")).job.text).toBe(`Round 1 tee sheet for ${shortDate("2026-11-15", "en-US")} is not published`);
  });

  it("Round 1 closed and Round 2 never dated: Round 2 borrows no day, and the job is to set one", async () => {
    const n = await jobOf("second-blank");
    expect(n.job.key).toBe("schedule");
    expect(n.job.text).toMatch(/^Round 2 has no date/);
  });

  it("a knockout nobody dated is never asked for a tee sheet: it waits for the event's day, as before", async () => {
    const id = await eventWith(orgId, "knockout", { status: "live", shape: "knockout", bracketMode: "single", qualifyMode: "overall", qualifyOverall: 4 });
    await players(id, 4);
    await prisma.stage.create({ data: { eventId: id, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18 } });
    const n = (await eventNextForMany([id], TODAY)).get(id)!;
    expect(n.phase).toBe("upcoming");
    expect(n.job).toMatchObject({ key: "waiting", action: null, quiet: true });
    expect(n.job.text).toContain(`tees off ${shortDate("2026-11-14", "en-US")} · nothing to do until then`);
    expect((await openTournamentJob(id, TODAY))?.key).not.toBe("tee-sheet");
  });

  it("no day anywhere: no sheet is asked for, as before", async () => {
    const n = await jobOf("no-day");
    // Nobody said when, and nothing is in: not Live (N-LIVE, 11 Dec 2026). The way in to scoring stays open.
    expect(n.phase).toBe("upcoming");
    expect(n.job).toMatchObject({ key: "cards", action: "Open score entry" });
  });

  it("What's next files that line under the event's day, not under today", async () => {
    const today = clubToday("UTC");
    const startOn = addDays(today, 6);
    const user = await prisma.user.create({ data: { email: `${TAG}-owner@example.invalid`, name: "Invented Owner", password: "x:unusable", emailVerifiedAt: new Date() } });
    await prisma.organizationMember.create({ data: { organizationId: orgId, userId: user.id, role: "owner" } });
    await launchedWith("ahead", startOn, [""]);
    const home = await secretaryHomeFor({ userId: user.id, email: user.email, eventId: own.blank, role: "admin" } as unknown as Session);
    expect(home.jobs.find((l) => l.eventId === own.ahead)).toMatchObject({ key: "tee-sheet", due: startOn });
  });
});

describe("the one 'next', read from real rows", () => {
  it("entries open with a closing date ahead: Entries is the Now, the job is a quiet wait, and the draw waits for it", async () => {
    const n = (await eventNextForMany([ids.open], TODAY)).get(ids.open)!;
    const entries = n.stops.find((s) => s.key === "setup-entries")!;
    expect(entries.state).toBe("todo");
    expect(entries.reason).toMatch(/^Open · closes /);
    const draw = n.stops.find((s) => s.key === "setup-draw")!;
    expect(draw.reason).toMatch(/^Waits for entries to close /);
  });

  it("the same event, asked on its closing day's other side, is told the day and nothing else", async () => {
    const before = (await eventNextForMany([ids.open], "2026-11-09")).get(ids.open)!;
    const after = (await eventNextForMany([ids.open], "2026-11-11")).get(ids.open)!;
    expect(before.stops.find((s) => s.key === "setup-entries")!.reason).toMatch(/^Open · closes /);
    // The closing day has gone by: the entries are closed by the date, whatever the server's own clock says.
    expect(after.stops.find((s) => s.key === "setup-entries")!.state).toBe("done");
  });

  it("a completed event with a placing prize unawarded is Results final, owes one prize, and the skill prize is not counted", async () => {
    const n = (await eventNextForMany([ids.finished], TODAY)).get(ids.finished)!;
    expect(n.phase).toBe("results-final");
    expect(n.job.key).toBe("award");
    expect(n.job.text).toBe("1 prize to award");
    expect(n.stops.find((s) => s.key === "winners")!.state).toBe("now");
  });

  it("award the second placing prize and the event is Complete, with no Now", async () => {
    const owed = await prisma.prize.findFirstOrThrow({ where: { eventId: ids.finished, category: "Runner-up" } });
    await prisma.prize.update({ where: { id: owed.id }, data: { winnerId: finishedPlayers[1] } });
    const n = (await eventNextForMany([ids.finished], TODAY)).get(ids.finished)!;
    expect(n.phase).toBe("complete");
    expect(n.now).toBeNull();
    expect(n.stops.every((s) => s.state === "done" || s.state === "not-used")).toBe(true);
  });

  it("a casual round has no event home, and a missing id is absent", async () => {
    const got = await eventNextForMany([ids.casual, "zz-event-next-missing"], TODAY);
    expect(got.size).toBe(0);
  });
});

/**
 * A TEAM CUP WHOSE FIRST SESSION IS ALL OVER, on today's Home and today's What's next, with no redesigned room shown. A lineup picked and
 * never announced does not hide the next session with none; and a session nobody closed is the job on What's next.
 */
describe("a team cup, Session 1 all over and Session 2 with no lineup", () => {
  const SCORED = JSON.stringify(new Array(18).fill("A"));
  const today = clubToday("UTC");
  let orgId = "";
  const cupOf = async (name: string, first: string, second: string, announced: boolean) => {
    const id = await eventWith(orgId, name, { status: "live", format: "match", startOn: first });
    const session = { eventId: id, type: "Team Session", format: "Match Play", holes: 18 };
    const s1 = await prisma.stage.create({ data: { ...session, position: 0, playedOn: first, lineupPublished: announced }, select: { id: true } });
    await prisma.stage.create({ data: { ...session, position: 1, playedOn: second } });
    const field = await players(id, 8);
    for (const [i, team] of ["zz Oaks", "zz Elms"].entries()) {
      const g = await prisma.group.create({ data: { eventId: id, name: team, position: i } });
      await prisma.player.updateMany({ where: { id: { in: field.filter((_, n) => n % 2 === i) } }, data: { groupId: g.id } });
    }
    const carrier = await prisma.group.create({ data: { eventId: id, stageId: s1.id, isCarrier: true, name: "Match Play", position: 10 } });
    for (let m = 0; m < 4; m += 1) {
      await prisma.match.create({ data: { eventId: id, stageId: s1.id, groupId: carrier.id, round: 1, playerAId: field[2 * m], playerBId: field[2 * m + 1], holes: SCORED } });
    }
    return { id, s1: s1.id };
  };

  beforeAll(async () => {
    orgId = (await prisma.organization.create({ data: { name: `${TAG} cup club`, kind: "club", timeZone: "UTC" }, select: { id: true } })).id;
  });

  it("today's Home, Session 1 never announced: the card says both lineups, in order, each leading to Team cup", async () => {
    const c = await cupOf("cup home", today, addDays(today, 1), false);
    const read = await cupBoard(c.id, { staff: true });
    if (!read.ok) throw new Error(read.reason);
    const sessions = read.board.sessions.map((s) => ({ id: s.id, name: s.name, published: s.published, matches: s.matches.length }));
    const html = renderToStaticMarkup(createElement(NeedsYouNow, { items: needsYouNow({ reviewing: { disputed: 0, cards: 0, matches: 0, knockouts: 0, total: 0 }, cup: { sessions } }) }));
    expect(html.match(/Session \d (?:lineup is ready to announce|has no lineup yet)/g)).toEqual(["Session 1 lineup is ready to announce", "Session 2 has no lineup yet"]);
    expect(html.match(/<a [^>]*href="\/cup"/g)).toHaveLength(2);
  }, 60_000);

  // This pins what clubs are told today, not what is wanted: the next Home change, where a lineup can be the job, replaces it.
  it("today's What's next, Session 1 never closed, played weeks ago or today and never announced: closing it is the line, due today", async () => {
    const weeksAgo = await cupOf("cup next", addDays(today, -20), addDays(today, 10), true);
    const unannounced = await cupOf("cup next two", today, addDays(today, 1), false);
    const secretary = await prisma.user.create({ data: { email: `${TAG}-cup-secretary@example.invalid`, name: "Invented Secretary", password: "x:unusable", emailVerifiedAt: new Date() }, select: { id: true, email: true } });
    await prisma.organizationMember.create({ data: { organizationId: orgId, userId: secretary.id, role: "owner" } });
    const open = await eventWith(orgId, "cup open", { status: "live" });
    const { jobs } = await secretaryHomeFor({ userId: secretary.id, email: secretary.email, eventId: open, role: "admin" } as unknown as Session);
    for (const c of [unannounced, weeksAgo]) expect(jobs.find((j) => j.eventId === c.id)).toMatchObject({ key: "close", roundId: c.s1, quiet: false, due: today });
  }, 60_000);
});
