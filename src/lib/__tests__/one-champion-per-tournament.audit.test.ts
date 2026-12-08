import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * ONE CHAMPION PER TOURNAMENT, AND THE REPORT NAMES THAT ONE (FA5, 2026-12-07).
 *
 * `HonoursEntry` is unique on (eventId, playerId), so `confirmChampion` for B
 * after A used to ADD a second line beside the first: two champions of one
 * tournament on the club's board. The final report read the line back with
 * `findFirst` and no order, so it named whichever row the database returned.
 *
 * Built as a club builds it: a completed medal of one round, two players level
 * at the top (the one case the committee picks), a third behind. The secretary
 * confirms A, then — a play-off settled the other way, or a second screen left
 * open — confirms B. Exactly one line must remain, B's, and the report must
 * name B. And a tournament still holding two lines from before the fix must be
 * read in a fixed order (latest confirmed), not the database's.
 *
 *   npx vitest run --config vitest.audit.config.ts one-champion-per-tournament
 */

const auth = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", () => ({ getSession: async () => auth.session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
}));

const { confirmChampion } = await import("@/app/actions/roster");
const { eventReport } = await import("@/lib/services/event-report");
const { championFor } = await import("@/lib/services/honours");

const prisma = new PrismaClient();
const TAG = "zz-fa5-one-champion";
const HOLES = 18;
const PARS = Array.from({ length: HOLES }, () => 4);
const card = (overPar: number) => JSON.stringify(PARS.map((p, i) => (i < overPar ? p + 1 : p)));

let orgId = "";

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  if (ids.length) {
    await prisma.honoursEntry.deleteMany({ where: { organizationId: { in: ids } } });
    await prisma.event.deleteMany({ where: { organizationId: { in: ids } } });
  }
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** A completed one-round medal: `a` and `b` level at the top, `c` two behind. */
async function playedMedal(label: string) {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${label} medal`,
      status: "completed",
      completedAt: new Date(),
      shape: "series",
      format: "stroke",
      sideStyle: "individual",
      dates: "2026",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      shareToken: `${TAG}-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: HOLES }, (_, i) => i + 1)),
    },
  });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      description: "Round 1",
      type: "Stroke Play Round",
      format: "Stroke Play",
      scoringBasis: "gross",
      holes: HOLES,
    },
  });
  const players: Record<"a" | "b" | "c", { id: string; name: string }> = { a: { id: "", name: "" }, b: { id: "", name: "" }, c: { id: "", name: "" } };
  for (const [i, [key, over]] of ([["a", 0], ["b", 0], ["c", 2]] as const).entries()) {
    const name = `${TAG} ${label} Player ${key.toUpperCase()}`;
    const p = await prisma.player.create({
      data: {
        eventId: event.id,
        name,
        email: `${TAG}-${label}-${key}@example.invalid`,
        seed: i + 1,
        status: "confirmed",
        handicap: 0,
      },
    });
    players[key] = { id: p.id, name };
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes: card(over), status: "certified" },
    });
  }
  return { eventId: event.id, ...players };
}

const signInAs = (eventId: string) => {
  auth.session = { eventId, role: "admin", viewRole: "admin", email: `${TAG}@example.invalid`, name: `${TAG} Secretary` };
};

beforeAll(async () => {
  await scrub();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} Heathland Club`, kind: "club" } })).id;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    auth.session = null;
    await prisma.$disconnect();
  }
});

describe("a tournament keeps one champion", () => {
  it("confirming B after A replaces A, and the report names B", async () => {
    const { eventId, a, b } = await playedMedal("replace");
    signInAs(eventId);

    // The fixture's own facts, read rather than assumed: the app sees a tie between A and B.
    const found = await championFor(orgId, eventId);
    expect(found?.suggestion.ok).toBe(false);
    const tied = found && !found.suggestion.ok ? found.suggestion.tied.map((t) => t.playerId).sort() : [];
    expect(tied).toEqual([a.id, b.id].sort());

    const first = await confirmChampion(eventId, a.id);
    expect(first).toMatchObject({ ok: true, championName: a.name });
    expect((await prisma.honoursEntry.findMany({ where: { eventId } })).map((r) => r.championName)).toEqual([a.name]);

    const second = await confirmChampion(eventId, b.id);
    expect(second).toMatchObject({ ok: true, championName: b.name });

    const rows = await prisma.honoursEntry.findMany({ where: { eventId } });
    expect(rows.map((r) => r.championName), "two champions of one tournament on the board").toEqual([b.name]);
    expect(rows[0].playerId).toBe(b.id);
    expect(rows[0].confirmedBy).toBe(`${TAG} Secretary`);

    const report = await eventReport(eventId);
    expect(report?.first?.names).toEqual([b.name]);
  });

  it("confirming the same player again keeps one line and re-stamps it", async () => {
    const { eventId, a } = await playedMedal("again");
    signInAs(eventId);
    await confirmChampion(eventId, a.id);
    const before = await prisma.honoursEntry.findFirstOrThrow({ where: { eventId } });
    await confirmChampion(eventId, a.id);
    const rows = await prisma.honoursEntry.findMany({ where: { eventId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(before.id);
    expect(rows[0].confirmedAt.getTime()).toBeGreaterThanOrEqual(before.confirmedAt.getTime());
  });

  it("a refused pick leaves the confirmed champion where it was", async () => {
    const { eventId, a, c } = await playedMedal("refused");
    signInAs(eventId);
    await confirmChampion(eventId, a.id);
    // C finished behind the tie: not the committee's to pick, and no reason to take A off the board.
    const refused = await confirmChampion(eventId, c.id);
    expect(refused.ok).toBe(false);
    expect((await prisma.honoursEntry.findMany({ where: { eventId } })).map((r) => r.championName)).toEqual([a.name]);
  });

  it("a tournament left holding two lines is reported by the latest confirmed, in a fixed order", async () => {
    // Written straight to the table, as two lines confirmed before the fix would be: the OLDER line
    // (A's) is written first, so a read with no order — which returns rows as they were inserted —
    // names A. The later confirm, B's, is the committee's last word.
    const { eventId, a, b } = await playedMedal("legacy");
    const base = { organizationId: orgId, eventId, eventName: `${TAG} legacy medal`, dates: "2026", year: 2026, note: "", confirmedBy: `${TAG} Secretary` };
    await prisma.honoursEntry.create({ data: { ...base, playerId: a.id, championName: a.name, confirmedAt: new Date("2026-06-01T12:00:00Z") } });
    await prisma.honoursEntry.create({ data: { ...base, playerId: b.id, championName: b.name, confirmedAt: new Date("2026-06-02T12:00:00Z") } });

    const report = await eventReport(eventId);
    expect(report?.first?.names).toEqual([b.name]);
  });
});
