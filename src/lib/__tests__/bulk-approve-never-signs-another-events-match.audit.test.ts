import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * BULK APPROVE NAMES ONLY THIS TOURNAMENT'S CARDS (B182, 2026-12-05).
 *
 * `confirmMatches` now answers with `signedBy` and `signedIds`, read back from the rows so the
 * screen can show "Signed off by" in the same render as "Approved N". That read-back is a read
 * across tournaments: it takes ids the CALLER sends. Proved on real rows with two tournaments
 * of one club: the organizer of event A asks for approval of a pending match of event A AND a
 * pending match of event B. Event B's match is neither approved nor named in `signedIds`, and
 * stays pending. CONTROL: event A's own match is approved and named.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/bulk-approve-never-signs-another-events-match.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-bulk-approve-scope";

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { confirmMatches } = await import("@/app/actions/tournament");

const ids = { orgId: "", eventA: "", eventB: "", matchA: "", matchB: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeEvent(label: string) {
  const event = await prisma.event.create({
    data: {
      organizationId: ids.orgId,
      name: `${TAG} ${label}`,
      status: "live",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${label}-${process.pid}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} flight ${label}`, position: 0 } });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 9 },
  });
  const [a, b] = await Promise.all(
    ["Ailsa", "Bram"].map((who, i) =>
      prisma.player.create({
        data: { eventId: event.id, groupId: group.id, name: `${TAG} ${label} ${who}`, email: `${TAG}-${label}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
      }),
    ),
  );
  const match = await prisma.match.create({
    data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: a.id, playerBId: b.id, holes: JSON.stringify(new Array(9).fill(null)) },
  });
  return { event: event.id, match: match.id };
}

beforeAll(async () => {
  await cleanup();
  ids.orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  const a = await makeEvent("a");
  const b = await makeEvent("b");
  ids.eventA = a.event;
  ids.matchA = a.match;
  ids.eventB = b.event;
  ids.matchB = b.match;
}, 120_000);

beforeEach(async () => {
  await prisma.match.updateMany({
    where: { id: { in: [ids.matchA, ids.matchB] } },
    data: { scoreStatus: "pending", confirmedById: null, confirmedBy: "" },
  });
  session = { eventId: ids.eventA, email: `${TAG}-sec@example.invalid`, viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: "", accountId: "" };
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("confirmMatches, asked about a match of another tournament", () => {
  it("approves and names its own tournament's match, and never another's", async () => {
    const res = await confirmMatches([ids.matchA, ids.matchB]);
    expect(res.ok).toBe(true);
    // CONTROL: the call did its work on this tournament's own card.
    expect(res.confirmed, "CONTROL: the own match was approved").toBe(1);
    expect(res.signedIds, "CONTROL: the own match is named").toContain(ids.matchA);
    expect(res.signedBy, "CONTROL: the signer is named").toBe(`${TAG} secretary`);
    // The guarantee.
    expect(res.signedIds, "another tournament's match was named as signed off").not.toContain(ids.matchB);
    expect(res.signedIds).toEqual([ids.matchA]);
    const other = await prisma.match.findUniqueOrThrow({ where: { id: ids.matchB }, select: { scoreStatus: true, confirmedBy: true } });
    expect(other, "another tournament's match was approved").toEqual({ scoreStatus: "pending", confirmedBy: "" });
  });

  it("asked about only the other tournament's match, signs nothing and names nothing", async () => {
    const res = await confirmMatches([ids.matchB]);
    expect(res.confirmed).toBe(0);
    expect(res.signedIds).toEqual([]);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: ids.matchB } })).scoreStatus).toBe("pending");
  });
});
