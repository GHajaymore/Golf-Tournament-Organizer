import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { asShown } from "./as-shown";
import { PrismaClient } from "@prisma/client";

/**
 * THE CONFIRMATION THAT COMES BY ITSELF AFTER 24 HOURS WAITS UNTIL THE MATCH IS OVER (Golf rulings of 27 Dec 2026, sheet d,
 * no. 13; MODERATE, the score release, by 15 Jan 2027). HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 28 Dec 2026).
 *
 * THE RULING, not the code: "A match that is not over stays Pending however old it is. The clock still runs from the last
 * score." A match is over when it is won with holes left (Rule 3.2a(3)), level or won after its last hole, or conceded
 * (Rule 3.2b). The ruling's table, where players approve, 25 hours after the last score:
 *
 *   4&3                    confirmed by itself
 *   2 up after 11          NO: Pending, phones still open
 *   4&3, under 24 hours    NO: Pending
 *
 * THE FAULT ON LIVE (0a0f222e5): the effective status reads only the stored status and the time, so a match stopped at the
 * 11th and picked up two days later reads signed off, with nobody having pressed anything. Seen here at the door a player
 * meets: told "That result has been confirmed" of a match that has no result.
 *
 * The cards, by hand. "A" is a hole won by the first player, "H" a halved hole.
 *   2 up after 11   A A H H H H H H H H H, seven holes left: 2 up with 7 to play is not won (the lead is not more than
 *                   the holes left).
 *   4&3             A A A A, then eleven halved: 4 up after 15 with 3 to play, won (4 is more than 3).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-unfinished-match-is-never-confirmed-by-the-clock.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-CLOCK-UNFINISHED";
const B_EMAIL = `${TAG}-b@example.invalid`.toLowerCase();

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { disputeMatch } = await import("@/app/actions/tournament");
const { NOT_FINISHED_TO_DISPUTE } = await import("@/lib/domain/match-started-from");

const ids = { event: "", stage: "", group: "", a: "", b: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const padded = (played: string[]) => JSON.stringify([...played, ...new Array(18 - played.length).fill(null)]);
const TWO_UP_AFTER_11 = padded(["A", "A", ...new Array(9).fill("H")]);
const FOUR_AND_THREE = padded(["A", "A", "A", "A", ...new Array(11).fill("H")]);
const HOUR = 60 * 60 * 1000;
const CONFIRMED = "That result has been confirmed. Ask the organizer to reopen it.";

const aMatch = async (holes: string, hoursAgo: number) =>
  (
    await prisma.match.create({
      data: {
        eventId: ids.event, stageId: ids.stage, groupId: ids.group, round: 1, playerAId: ids.a, playerBId: ids.b,
        holes, scoreStatus: "pending", scoredAt: new Date(Date.now() - hoursAgo * HOUR),
      },
    })
  ).id;
const stored = async (id: string) => (await prisma.match.findUniqueOrThrow({ where: { id } })).scoreStatus;

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} matchplay`,
      status: "live",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      scoreEntryBy: "players",
      // The players approve: a finished result nobody disputes for a day confirms itself.
      scoreApproval: "players",
    },
  });
  ids.event = event.id;
  ids.group = (await prisma.group.create({ data: { eventId: event.id, name: `${TAG} flight`, position: 0 } })).id;
  ids.stage = (await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", holes: 18 } })).id;
  for (const [k, who, email] of [["a", "Ainsley", `${TAG}-a@example.invalid`], ["b", "Brody", B_EMAIL]] as const) {
    ids[k] = (await prisma.player.create({ data: { eventId: event.id, groupId: ids.group, name: `${TAG} ${who}`, email, status: "confirmed", seed: 1 } })).id;
  }
  // Brody, who is behind.
  session = { eventId: event.id, email: B_EMAIL, viewRole: "player", name: `${TAG} Brody`, role: "player", userId: "", accountId: "" };
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the confirmation that comes by itself, where players approve", () => {
  it.fails("RED UNTIL THE 24-HOUR CLOCK WAITS FOR THE MATCH TO BE OVER (that change takes `.fails` off): 2 up after 11, left 25 hours, is still Pending: its player is told the match isn't finished, never that its result has been confirmed", async () => {
    const id = await aMatch(TWO_UP_AFTER_11, 25);
    const res = await disputeMatch(id, await asShown(id));
    expect(res.ok).toBe(false);
    expect(res.error, "a match with seven holes to play was called confirmed, with nobody having pressed anything").not.toBe(CONFIRMED);
    expect(res.error, "an unfinished match is answered as one: there is no result yet").toBe(NOT_FINISHED_TO_DISPUTE);
    expect(await stored(id)).toBe("pending");
  });

  it("CONTROL (green today): 4&3, left 25 hours, has confirmed itself: its player asks the organizer to reopen it", async () => {
    const id = await aMatch(FOUR_AND_THREE, 25);
    expect(await disputeMatch(id, await asShown(id))).toEqual({ ok: false, error: CONFIRMED });
    expect(await stored(id), "the confirmation that comes by itself is never stored").toBe("pending");
  });

  it("CONTROL (green today): 4&3, left 23 hours, is still Pending: its player may dispute it", async () => {
    const id = await aMatch(FOUR_AND_THREE, 23);
    expect((await disputeMatch(id, await asShown(id))).ok).toBe(true);
    expect(await stored(id)).toBe("disputed");
  });

  it("CONTROL (green today): 2 up after 11, an hour old, is answered as unfinished", async () => {
    const id = await aMatch(TWO_UP_AFTER_11, 1);
    expect(await disputeMatch(id, await asShown(id))).toEqual({ ok: false, error: NOT_FINISHED_TO_DISPUTE });
  });
});
