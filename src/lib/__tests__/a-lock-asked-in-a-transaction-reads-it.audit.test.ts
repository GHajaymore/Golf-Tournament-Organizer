import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * THE COMPLETED LOCK, ASKED ON A TRANSACTION, READS THAT TRANSACTION (14 Dec 2026).
 *
 * A write asks the lock twice: once before it opens its transaction, and again inside, on the transaction's own client
 * (`refuseIfCompleted(…, tx)`, B124). The second answer must be the rows as the transaction sees them, not one from another
 * connection and not one a draw remembered.
 *
 * The other completed tests commit `completed` and then press, so both readings see the same row and neither can tell them
 * apart. Here the tournament is completed INSIDE the transaction and not committed: only a reading on `tx` can see it, and a
 * reading from outside, at the same moment, is the control.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-lock-asked-in-a-transaction-reads-it.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-lock-on-a-transaction";

// Who is pressing only chooses the refusal's words.
vi.mock("@/lib/auth", () => ({ getSession: async () => ({ role: "admin" }) }));

const { refuseIfCompleted, refuseScoreWriteIfCompleted } = await import("@/lib/services/tournament-status");

const DONE = "Locked because the tournament is completed.";
let eventId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      status: "live",
      launchedAt: new Date(),
      dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"),
    },
    select: { id: true },
  });
  eventId = event.id;
  await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** Thrown to take the transaction back: nothing here is ever committed. */
class TakeBack extends Error {}

describe("the completed lock asked inside a transaction", () => {
  it("sees the tournament that transaction completed, while a reading from outside does not", async () => {
    let inside: string | null | undefined;
    let aScore: string | null | undefined;
    let outside: string | null | undefined;
    await expect(
      prisma.$transaction(
        async (tx) => {
          await tx.event.update({ where: { id: eventId }, data: { status: "completed" } });
          inside = (await refuseIfCompleted(eventId, "rounds", "correct a card", tx))?.error ?? null;
          aScore = await refuseScoreWriteIfCompleted(eventId, undefined, tx);
          outside = (await refuseIfCompleted(eventId, "rounds", "correct a card"))?.error ?? null;
          throw new TakeBack();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(TakeBack);

    expect(inside, "asked on the transaction, the lock did not read it").toContain(DONE);
    expect(aScore, "a score's own question, asked on the transaction, did not read it").toContain(DONE);
    // THE CONTROL: not committed, so nobody outside may be refused by it.
    expect(outside, "the reading from outside saw a change nobody has committed").toBeNull();
  });

  it("and once that is taken back, neither refuses", async () => {
    expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true } })).status).toBe("live");
    expect(await refuseIfCompleted(eventId, "rounds", "correct a card")).toBeNull();
    expect(await prisma.$transaction((tx) => refuseIfCompleted(eventId, "rounds", "correct a card", tx))).toBeNull();
  });
});
