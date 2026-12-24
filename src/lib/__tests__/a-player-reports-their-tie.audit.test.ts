import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadEventState } from "../services/tournament";
import { reportOnThePage } from "./report-on-the-page";

/**
 * A PLAYER MAY REPORT THEIR KNOCKOUT TIE; THE CLUB APPROVES IT (Ajay,
 * 2026-09-28: "player may enter it but organizer/club needs to approve it").
 *
 * The rule that matters is the second half. A report is a request: it must not
 * move the draw, crown anybody or count as played until staff approve it — and
 * approving must record exactly what the console's own click records. So these
 * drive the real actions against real rows and read the draw back through
 * `loadEventState`, the one reader every board uses.
 *
 * Needs a live DATABASE_URL:
 *   npx vitest run --config vitest.audit.config.ts
 */

let session: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { reportBracketResult, approveBracketReport, rejectBracketReport, setBracketWinner } = await import(
  "@/app/actions/tournament"
);

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-TIE-REPORT";
let orgId = "";

async function seed(status = "live") {
  const stamp = `${Date.now()}-${Math.random()}`;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${stamp}`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      status,
      shareToken: `audit-tie-${stamp}`,
      bracketMode: "single",
    },
  });
  const eventId = event.id;
  // A straight knockout: the bracket is the first round, so the whole field is drawn.
  await prisma.stage.create({ data: { eventId, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  const players: { id: string; email: string; name: string }[] = [];
  for (let i = 0; i < 4; i += 1) {
    const email = `${TAG.toLowerCase()}-${i}-${stamp}@example.invalid`;
    const p = await prisma.player.create({
      data: { eventId, name: `${TAG} P${i + 1}`, email, handicap: 5 + i, seed: i + 1, status: "confirmed" },
    });
    players.push({ id: p.id, email, name: p.name });
  }
  const state = await loadEventState(eventId);
  const [first, second] = state!.brackets.winners.rounds[0].matches;
  return { eventId, players, first, second };
}

const as = (eventId: string, who: { email: string; name: string }, role = "player") => {
  session = { eventId, email: who.email, viewRole: role, name: who.name, role };
};
const staff = (eventId: string) =>
  as(eventId, { email: `${TAG.toLowerCase()}-staff@example.invalid`, name: `${TAG} staff` }, "admin");
const playerOf = (players: { id: string; email: string; name: string }[], id: string | null) =>
  players.find((p) => p.id === id)!;

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  orgId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club" } })).id;
});

afterAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.$disconnect();
});

describe("a player's report is a request, not a result", () => {
  it("files a report the draw does not read, and the organizer's queue counts it", async () => {
    const { eventId, players, first } = await seed();
    const me = playerOf(players, first.a.playerId);
    as(eventId, me);

    const r = await reportBracketResult(first.key, first.a.playerId!, "3&2", [first.a.playerId!, first.b.playerId!]);
    expect(r).toEqual({ ok: true });

    expect(await prisma.bracketReport.count({ where: { eventId } })).toBe(1);
    expect(await prisma.bracketWinner.count({ where: { eventId } })).toBe(0);
    const state = await loadEventState(eventId);
    expect(state!.brackets.winners.rounds[0].matches[0].winnerId).toBeNull();
    expect(state!.reviewing.knockouts).toBe(1);
    // A report writes the draw down where it is not yet (n14, design 5.3, 23 Dec 2026): the two players say they played
    // that tie, so a correction must not move it under the report. Still no result, and nothing advanced.
    expect((await prisma.event.findUnique({ where: { id: eventId } }))!.bracketDraw).not.toBe("");
  });

  it("approving records the winner and the margin exactly as the console would, and empties the queue", async () => {
    const { eventId, players, first } = await seed();
    as(eventId, playerOf(players, first.b.playerId));
    await reportBracketResult(first.key, first.a.playerId!, "2 up", [first.a.playerId!, first.b.playerId!]);

    staff(eventId);
    expect(await approveBracketReport(first.key, await reportOnThePage(prisma, eventId, first.key))).toEqual({ ok: true, winnerId: first.a.playerId });

    const won = await prisma.bracketWinner.findFirst({ where: { eventId, key: first.key } });
    expect(won?.winnerId).toBe(first.a.playerId);
    expect(won?.result).toBe("2 up");
    expect(await prisma.bracketReport.count({ where: { eventId } })).toBe(0);
    const state = await loadEventState(eventId);
    expect(state!.brackets.winners.rounds[0].matches[0].winnerId).toBe(first.a.playerId);
    expect(state!.reviewing.knockouts).toBe(0);
    // The first result freezes the draw, whichever door it came through.
    expect((await prisma.event.findUnique({ where: { id: eventId } }))!.bracketDraw).not.toBe("");
  });

  it("turning it down leaves the tie open", async () => {
    const { eventId, players, first } = await seed();
    as(eventId, playerOf(players, first.a.playerId));
    await reportBracketResult(first.key, first.a.playerId!, "", [first.a.playerId!, first.b.playerId!]);
    staff(eventId);
    expect(await rejectBracketReport(first.key, await reportOnThePage(prisma, eventId, first.key))).toMatchObject({ ok: true });
    expect(await prisma.bracketReport.count({ where: { eventId } })).toBe(0);
    expect(await prisma.bracketWinner.count({ where: { eventId } })).toBe(0);
  });

  it("an organizer recording the tie themselves answers the report too", async () => {
    const { eventId, players, first } = await seed();
    as(eventId, playerOf(players, first.a.playerId));
    await reportBracketResult(first.key, first.a.playerId!, "", [first.a.playerId!, first.b.playerId!]);
    staff(eventId);
    await setBracketWinner(first.key, first.b.playerId!, [first.a.playerId!, first.b.playerId!], "");
    expect(await prisma.bracketReport.count({ where: { eventId } })).toBe(0);
    expect((await loadEventState(eventId))!.reviewing.knockouts).toBe(0);
  });
});

describe("who may report, and what", () => {
  it("refuses somebody who is not in the tie", async () => {
    const { eventId, players, first, second } = await seed();
    as(eventId, playerOf(players, second.a.playerId)); // in the OTHER tie
    const r = await reportBracketResult(first.key, first.a.playerId!, "", [first.a.playerId!, first.b.playerId!]);
    expect(r.ok).toBe(false);
    expect(await prisma.bracketReport.count({ where: { eventId } })).toBe(0);
  });

  it("CONTROL: the same player may report their own tie", async () => {
    const { eventId, players, second } = await seed();
    as(eventId, playerOf(players, second.a.playerId));
    expect((await reportBracketResult(second.key, second.b.playerId!, "", [second.a.playerId!, second.b.playerId!])).ok).toBe(true);
  });

  it("refuses a winner who is not in the tie", async () => {
    const { eventId, players, first, second } = await seed();
    as(eventId, playerOf(players, first.a.playerId));
    const r = await reportBracketResult(first.key, second.a.playerId!, "", [first.a.playerId!, first.b.playerId!]);
    expect(r.ok).toBe(false);
    expect(await prisma.bracketReport.count({ where: { eventId } })).toBe(0);
  });

  it("refuses before the tournament is launched", async () => {
    const { eventId, players, first } = await seed("draft");
    as(eventId, playerOf(players, first.a.playerId));
    expect((await reportBracketResult(first.key, first.a.playerId!, "", [first.a.playerId!, first.b.playerId!])).ok).toBe(false);
  });

  it("a player cannot approve a report", async () => {
    const { eventId, players, first } = await seed();
    const me = playerOf(players, first.a.playerId);
    as(eventId, me);
    await reportBracketResult(first.key, first.a.playerId!, "", [first.a.playerId!, first.b.playerId!]);
    await expect(approveBracketReport(first.key)).rejects.toThrow();
    expect(await prisma.bracketWinner.count({ where: { eventId } })).toBe(0);
  });
});

/**
 * THE ORGANIZER'S DOOR IS HELD TO THE SAME RULE AS A PLAYER'S (2026-10-23): a
 * tie is decided between two players. Found on a knockout of 129, where the
 * top seed could be pressed through a round-of-128 tie against "TBD".
 */
describe("the organizer records a tie only between two players", () => {
  it("refuses the final while one semi-final is unplayed, and takes it once both are", async () => {
    const { eventId, first, second } = await seed();
    staff(eventId);
    expect((await setBracketWinner(first.key, first.a.playerId!, [first.a.playerId!, first.b.playerId!], "")).ok).toBe(true);
    const finalKey = (await loadEventState(eventId))!.brackets.winners.rounds[1].matches[0].key;
    const early = await setBracketWinner(finalKey, first.a.playerId!);
    expect(early).toEqual({ ok: false, error: "Both players in that tie aren't known yet." });
    expect(await prisma.bracketWinner.count({ where: { eventId, key: finalKey } })).toBe(0);
    // CONTROL: with the other semi-final played, the same press is a result.
    expect((await setBracketWinner(second.key, second.b.playerId!, [second.a.playerId!, second.b.playerId!], "")).ok).toBe(true);
    expect((await setBracketWinner(finalKey, first.a.playerId!, [first.a.playerId!, second.b.playerId!], "")).ok).toBe(true);
    expect((await loadEventState(eventId))!.brackets.winners.champion?.playerId).toBe(first.a.playerId);
  });
});
