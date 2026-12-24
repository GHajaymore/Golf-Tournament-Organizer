import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * P2, THE CONTROLS: green on main (ba8eab5c9) and green after the cure.
 *
 * The red rows and the rule are in `a-casual-round-is-kept-while-it-is-scored.audit.test.ts`. These hold the
 * other half: a casual round is still a day long. One nobody scored goes on its day from set-up; one whose last
 * score is more than a day old goes; and a phone that sends a score AFTER the sweep took the round writes
 * nothing (no card left behind with no round, no round brought back).
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-removal-admin-p2c";
const HOST = `${TAG}.host@example.invalid`;

let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;

vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveScorecards } = await import("@/app/actions/tournament");
const { sweepExpiredRounds } = await import("@/lib/services/round-sweep");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const FIRST_HOLE = [4, ...Array.from({ length: 17 }, () => null)];
let orgId = "";

async function scrub() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

type Round = { id: string; stageId: string; host: string };

async function casualRound(name: string, expiresAt: Date): Promise<Round> {
  const ev = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${name}`,
      status: "live",
      shape: "match",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      expiresAt,
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}-${Math.random().toString(36).slice(2)}`.replace(/\s+/g, "-"),
    },
    select: { id: true },
  });
  await prisma.account.create({ data: { eventId: ev.id, email: HOST, name: `${TAG} host`, role: "admin" } });
  const stage = await prisma.stage.create({
    data: { eventId: ev.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" },
    select: { id: true },
  });
  const host = await prisma.player.create({ data: { eventId: ev.id, name: `${TAG} Ilse Varga`, email: HOST, seed: 1, status: "confirmed" }, select: { id: true } });
  await prisma.player.create({ data: { eventId: ev.id, name: `${TAG} Joss Penhallow`, email: `${TAG}.partner@example.invalid`, seed: 2, status: "confirmed" } });
  session = { eventId: ev.id, email: HOST, viewRole: "admin", name: `${TAG} host`, role: "admin", userId: "zz", accountId: "" };
  return { id: ev.id, stageId: stage.id, host: host.id };
}

const exists = async (id: string) => (await prisma.event.count({ where: { id } })) === 1;

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({
    data: { name: `${TAG} own`, kind: "personal", subscription: { create: { plan: "free", planTermsApply: true } } },
    select: { id: true },
  });
  orgId = org.id;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("P2 controls: a casual round is still a day long", () => {
  it("G1 a round set up 25 hours ago that nobody scored is taken by the sweep", async () => {
    const r = await casualRound("never played", new Date(Date.now() - HOUR));
    await sweepExpiredRounds(new Date());
    expect(await exists(r.id), "an abandoned casual round outlived its day").toBe(false);
  });

  it("G2 a round whose only card went in yesterday morning, more than a day ago, is taken by the sweep", async () => {
    const r = await casualRound("played yesterday", new Date(Date.now() - HOUR));
    // The card as it stands from yesterday's round: written straight to its row, because no door saves in the past.
    await prisma.scorecard.create({ data: { eventId: r.id, stageId: r.stageId, playerId: r.host, strokes: JSON.stringify(FIRST_HOLE), status: "entered" } });
    await sweepExpiredRounds(new Date());
    expect(await exists(r.id), "a casual round last scored more than a day ago was kept").toBe(false);
  });

  it("G3 a full day after its last score, the round goes", async () => {
    const r = await casualRound("a day after the last score", new Date(Date.now() + MINUTE));
    const res = await saveScorecards(r.stageId, [{ playerId: r.host, strokes: FIRST_HOLE }]);
    expect(res[0]?.ok, `PRECONDITION: the host's hole was refused (${JSON.stringify(res[0])})`).toBe(true);
    await sweepExpiredRounds(new Date(Date.now() + 24 * HOUR + 5 * MINUTE));
    expect(await exists(r.id), "a casual round outlived a full day after its last score").toBe(false);
  });

  it("G4 the sweep takes the round FIRST, then a phone sends a score: nothing is written, the round does not come back", async () => {
    const r = await casualRound("swept before the tap", new Date(Date.now() - MINUTE));
    await sweepExpiredRounds(new Date());
    expect(await exists(r.id), "PRECONDITION: the sweep did not take the round, so the late score meets a round that is still there").toBe(false);
    const answer = await saveScorecards(r.stageId, [{ playerId: r.host, strokes: FIRST_HOLE }]).then(
      (res) => (res[0]?.ok ? "saved" : "refused"),
      () => "refused",
    );
    expect(answer, "a score for a round that no longer exists was said to be saved").toBe("refused");
    expect(await prisma.scorecard.count({ where: { stageId: r.stageId } }), "a card was written for a round that is gone").toBe(0);
    expect(await exists(r.id), "the late score brought a deleted round back").toBe(false);
  });
});
