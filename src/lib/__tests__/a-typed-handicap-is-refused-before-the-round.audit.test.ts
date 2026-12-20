import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

let session: { email: string; name: string; eventId: string; role: string; viewRole: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, renewSession: async () => false, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { createMatch } = await import("@/app/actions/match-setup");

/**
 * A HANDICAP TYPED WRONGLY NEVER REACHES A ROW (2026-12-18).
 *
 * The casual-round set-up stored 0 for "abc" and 54 for "124". The screen refuses both now, and an
 * action is a public endpoint, so this asks the action itself, past any screen: it must say no, and
 * leave no round behind. `quick-match.test.ts` holds the rule's values; this is the wiring.
 *
 * CONTROL: an empty box and a plus handicap still make a round, on 0 and on -2.4.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-TYPEDHCP";
const EMAIL = `${TAG}-owner@example.invalid`.toLowerCase();

let courseId = "";

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
}

beforeAll(async () => {
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${TAG} owner` }, select: { id: true } });
  const org = await prisma.organization.create({ data: { name: `${TAG} personal`, kind: "personal" }, select: { id: true } });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: "owner" } });
  const course = await prisma.course.create({
    data: {
      organizationId: org.id,
      name: `${TAG} course`,
      city: "",
      pars: JSON.stringify(new Array(18).fill(4)),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  courseId = course.id;
  session = { email: EMAIL, name: `${TAG} owner`, eventId: "", role: "admin", viewRole: "admin" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const ANN = `${TAG} Ann`;
const BEA = `${TAG} Bea`;

const setUp = (name: string, ann: string | number, bea: string) =>
  createMatch({
    players: [
      { name: ANN, handicap: ann },
      { name: BEA, handicap: bea },
    ],
    format: "Stroke Play",
    holes: 18,
    useHandicaps: true,
    courseId,
    name: `${TAG} ${name}`,
  });

const roundsMade = () => prisma.event.count({ where: { name: { startsWith: TAG } } });

describe("a casual round set up with a handicap nobody can have", () => {
  it("is refused in words, and no round is made", async () => {
    const before = await roundsMade();
    for (const [typed, why] of [
      ["abc", "Enter the handicap as a number, like 12.4 — or +2.4 for a plus handicap."],
      ["124", "A handicap index runs from +10 to 54."],
      [124, "A handicap index runs from +10 to 54."],
    ] as const) {
      expect(await setUp(`refused ${typed}`, typed, "8"), String(typed)).toEqual({ ok: false, error: `${ANN}: ${why}` });
    }
    expect(await roundsMade(), "a refused round was written anyway").toBe(before);
  });

  it("CONTROL: a plus handicap and an empty box make a round, on -2.4 and on 0", async () => {
    const made = await setUp("taken", "+2.4", "");
    expect(made.ok, made.error ?? "").toBe(true);
    const players = await prisma.player.findMany({
      where: { eventId: made.eventId },
      select: { name: true, handicap: true },
      orderBy: { seed: "asc" },
    });
    expect(players).toEqual([
      { name: ANN, handicap: -2.4 },
      { name: BEA, handicap: 0 },
    ]);
  });
});
