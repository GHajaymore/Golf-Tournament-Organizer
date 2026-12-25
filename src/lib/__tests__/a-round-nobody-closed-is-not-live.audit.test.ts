import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { clubToday } from "@/lib/domain/club-clock";
import { addDays } from "@/lib/domain/round-dates";

/**
 * A ROUND NOBODY CLOSED, ON REAL ROWS (N-NOTCLOSED; the Golf Product Lead, 11 Dec 2026). The day is told; the score is saved through the
 * one writer of a card, and the day it went on is read back in the CLUB's zone, by the machine (`tournamentStepsFor`) and by What's next
 * (`eventNextForMany`), which must say one thing.
 *
 * Throwaway clubs and events marked `zz-not-closed`, invented names, `@example.invalid`, removed before and after.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-nobody-closed-is-not-live.audit.test.ts
 */

vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));

const { eventNextForMany } = await import("@/lib/services/event-next");
const { tournamentStepsFor } = await import("@/lib/services/tournament-facts");
const { scoreWrite, cardOfRow } = await import("@/lib/services/side-in-round");
const { SCORE_DAY_ACTION, lastScoredAt } = await import("@/lib/services/score-day");
const { recentChanges } = await import("@/lib/services/recent-changes");
const { writeTappedHoles } = await import("@/lib/services/tapped-holes-write");

const prisma = new PrismaClient();
const TAG = "zz-not-closed";
/**
 * Two clubs whose calendars are NEVER on the same day: UTC+14 and UTC-11, twenty-five hours apart, and neither changes its clock. The day
 * asked about is each club's own. (Auckland and Honolulu share a day for an hour or two from 10:00 UTC, when this test would have failed.)
 */
const KIRITIMATI = "Pacific/Kiritimati";
const PAGO_PAGO = "Pacific/Pago_Pago";

async function clean() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const CARD = [4, 5, 3, 4, 4, 5, 3, 4, 4, 4, 5, 3, 4, 4, 5, 3, 4, 4];

/** A launched medal of one round or two, Round 1 played on `played` with a full card from each of two players and not closed. */
async function medal(orgId: string, name: string, played: string, next: string | null) {
  const event = await prisma.event.create({
    data: {
      name: `${TAG} ${name}`, organizationId: orgId, dates: "", startOn: played, endOn: next ?? played, course: "Invented Links", city: "", address: "",
      regDeadline: "", shareToken: `${TAG}-${name}`, status: "live",
    },
    select: { id: true },
  });
  const players: string[] = [];
  for (const n of [1, 2]) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `Invented Player ${n}`, email: `${TAG}-${name}-${n}@example.invalid`, seed: n, status: "confirmed", handicap: 10 },
      select: { id: true },
    });
    players.push(p.id);
  }
  const days = next ? [played, next] : [played];
  const rounds: string[] = [];
  for (const [position, playedOn] of days.entries()) {
    const s = await prisma.stage.create({
      data: { eventId: event.id, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, playedOn },
      select: { id: true },
    });
    rounds.push(s.id);
  }
  // Written straight to the table, as rows from before the day was ever marked: their round reads by its set day alone.
  for (const playerId of players) {
    await prisma.scorecard.create({ data: { eventId: event.id, stageId: rounds[0], playerId, strokes: JSON.stringify(CARD), status: "approved" } });
  }
  return { id: event.id, players, rounds };
}

/** One hole changed on a player's card, through the one wrap of every card write. */
async function saveHole(e: { id: string; players: string[]; rounds: string[] }, card: number[]) {
  const key = { stageId_playerId: { stageId: e.rounds[0], playerId: e.players[0] } };
  await scoreWrite(
    e.id,
    { id: e.rounds[0], format: "Stroke Play" },
    { teamId: null, playerIds: [e.players[0]], card, before: async (db) => cardOfRow(await db.scorecard.findUnique({ where: key, select: { strokes: true } })) },
    async (db) => ({ landed: true, result: await db.scorecard.update({ where: key, data: { strokes: JSON.stringify(card) } }) }),
  );
}

const said = async (eventId: string, today: string) => {
  const step = (await tournamentStepsFor(new Map([[eventId, today]]))).get(eventId)!;
  const next = (await eventNextForMany([eventId], today)).get(eventId)!;
  expect(step.play, "the list's batch and What's next disagree").toBe(next.phase);
  return { phase: next.phase, detail: step.chipDetail, job: next.job.action, text: next.job.text, suspend: next.playStopOffered };
};

const marks = (eventId: string) => prisma.auditLog.count({ where: { eventId, action: SCORE_DAY_ACTION } });

let ahead = "";
let behind = "";

beforeAll(async () => {
  await clean();
  ahead = (await prisma.organization.create({ data: { name: `${TAG} Kiritimati club`, kind: "club", timeZone: KIRITIMATI }, select: { id: true } })).id;
  behind = (await prisma.organization.create({ data: { name: `${TAG} Pago Pago club`, kind: "club", timeZone: PAGO_PAGO }, select: { id: true } })).id;
}, 60_000);

afterAll(async () => {
  try {
    await clean();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the day after a round nobody closed", () => {
  it("two rounds: Live on the day, Between rounds the next, and the one job is Close Round 1", async () => {
    const e = await medal(ahead, "two", "2026-12-12", "2026-12-19");
    expect(await said(e.id, "2026-12-11")).toMatchObject({ phase: "upcoming", suspend: false });
    expect(await said(e.id, "2026-12-12")).toMatchObject({ phase: "live", suspend: true });
    expect(await said(e.id, "2026-12-13")).toMatchObject({ phase: "between-rounds", detail: "", job: "Close Round 1", suspend: false });
  });

  it("one round: Play over, the line names the round, and the job closes it", async () => {
    const e = await medal(ahead, "one", "2026-12-12", null);
    expect(await said(e.id, "2026-12-13")).toEqual({ phase: "play-over", detail: "Round 1 is still open", job: "Close Round 1", text: "Round 1 · all 2 cards in", suspend: false });
  });
});

describe("a score that goes on later is a day of play, in the club's own day", () => {
  it("marks the day once, and only for a hole that was saved", async () => {
    const today = clubToday(KIRITIMATI);
    const e = await medal(ahead, "typed", addDays(today, -3), null);
    expect((await said(e.id, today)).phase).toBe("play-over");
    // The same card sent again saves no hole: nobody played, and nobody typed a score.
    await saveHole(e, CARD);
    expect(await marks(e.id)).toBe(0);
    await saveHole(e, [6, ...CARD.slice(1)]);
    await saveHole(e, [7, ...CARD.slice(1)]);
    expect(await marks(e.id), "one line for the day, however many holes").toBe(1);
    expect((await said(e.id, today)).phase).toBe("live");
    expect((await said(e.id, addDays(today, 1))).phase, "and not the day after").toBe("play-over");
    // The app's own note is not a change anybody made.
    expect(await recentChanges(e.id)).toEqual([]);
  });

  it("the same instant is a different day at each club, and each is told its own", async () => {
    const at = { ahead: clubToday(KIRITIMATI), behind: clubToday(PAGO_PAGO) };
    expect(at.ahead, "Kiritimati is always a day ahead of Pago Pago, or two").not.toBe(at.behind);
    const e = await medal(behind, "pago-pago", addDays(at.behind, -3), null);
    await saveHole(e, [6, ...CARD.slice(1)]);
    expect((await lastScoredAt([e.id])).get(e.rounds[0])).toBeInstanceOf(Date);
    expect((await said(e.id, at.behind)).phase).toBe("live");
    expect((await said(e.id, at.ahead)).phase, "Kiritimati's today is not a day this club played").toBe("play-over");
  });
});

describe("a match tapped on a phone is a day of play (both doors end in writeTappedHoles)", () => {
  /** An undated match round with one match between two players, nothing tapped. */
  async function matchRound(name: string) {
    const e = await medal(ahead, name, "2026-12-01", null);
    await prisma.scorecard.deleteMany({ where: { eventId: e.id } });
    const today = clubToday(KIRITIMATI);
    await prisma.event.update({ where: { id: e.id }, data: { startOn: addDays(today, 7), endOn: addDays(today, 7) } });
    const stage = await prisma.stage.update({ where: { id: e.rounds[0] }, data: { type: "Round Robin", format: "Match Play", playedOn: "" } });
    const group = await prisma.group.create({ data: { eventId: e.id, name: `${TAG} flight`, position: 0 } });
    const m = await prisma.match.create({ data: { eventId: e.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: e.players[0], playerBId: e.players[1], holes: "[]" } });
    return { e, matchId: m.id, today };
  }
  const tap = (e: { id: string }, matchId: string, sent: Array<"A" | "B" | "H" | null>, read: Array<"A" | "B" | "H" | null>) =>
    writeTappedHoles({ eventId: e.id, matchId, holes: 18, firstHole: 1, read, sent, seen: null, mayBePartial: true, enteredBy: { name: "Invented Player 1", playerId: "" }, terms: { cup: false, clock: false }, by: "player" });

  it("a hole won marks the day once and reads Live with Suspend offered; a hole only cleared marks nothing", async () => {
    const { e, matchId, today } = await matchRound("tapped");
    const blank = Array<null>(18).fill(null);
    expect((await said(e.id, today)).phase).not.toBe("live");
    const first = [...blank] as Array<"A" | "B" | "H" | null>;
    first[0] = "A";
    expect((await tap(e, matchId, first, blank)).ok).toBe(true);
    expect(await marks(e.id), "a tapped hole is a day of play").toBe(1);
    expect(await said(e.id, today)).toMatchObject({ phase: "live", suspend: true });
    const second = [...first];
    second[1] = "H";
    expect((await tap(e, matchId, second, first)).ok).toBe(true);
    expect(await marks(e.id), "one line for the day, however many holes").toBe(1);
  });

  it("clearing a hole leaves no mark", async () => {
    const { e, matchId } = await matchRound("cleared");
    await prisma.match.update({ where: { id: matchId }, data: { holes: JSON.stringify(["A", ...Array(17).fill(null)]) } });
    const held = ["A", ...Array(17).fill(null)] as Array<"A" | "B" | "H" | null>;
    expect((await tap(e, matchId, Array<null>(18).fill(null), held)).ok).toBe(true);
    expect(await marks(e.id)).toBe(0);
  });
});
