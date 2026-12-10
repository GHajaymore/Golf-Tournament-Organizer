import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * COPY LAST EVENT DROPS THE PINNED BEST BALL FIGURE, AGAINST REAL ROWS (Golf Product Lead ruling 7, 9 Dec 2026).
 *
 * Last year's event as migration A060 left it: a played Best Ball round with the 85 A060 wrote as its committee
 * figure, a played Best Ball round in a match with A060's 90, beside the controls — a played Best Ball round the
 * committee set at 80, an UNPLAYED Best Ball round at 85 (A060 pinned only played rounds), and a played Stroke Play
 * round at 85 with a count and a split of its own. The club's Commissioner presses Copy last event (`cloneEvent`):
 *
 *   the two pins          copy with no committee figure, marked "copied" (they take the Rules' figure)
 *   80, the unplayed 85   copy as they stand, unmarked
 *   the Stroke Play round copies its figure, split and count as they stand (the fix `clone.ts` records)
 *
 * and the source's rounds are what they were.
 *
 *   npx vitest run --config vitest.audit.config.ts copy-drops-best-ball-pin
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { createSession, setActiveEvent, getSession } from "@/lib/auth";
import { cloneEvent } from "@/app/actions/tournament";
import { BEST_BALL_COPIED } from "@/lib/domain/best-ball-at-change";
import { clubToday } from "@/lib/domain/club-clock";
import { addDays } from "@/lib/domain/round-dates";

const prisma = new PrismaClient();
const MARK = "zz-copy-pin-audit";
const ZONE = "Europe/London";
const email = (who: string) => `${MARK}-${who}@example.invalid`;
const ids = { org: "", owner: "", source: "" };

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

/** The source's rounds as stored, to prove the copy left them alone. */
const sourceRounds = () =>
  prisma.stage.findMany({
    where: { eventId: ids.source },
    orderBy: { position: "asc" },
    select: { id: true, handicapAllowance: true, allowanceWeights: true, countBest: true, bestBallAtChange: true },
  });

let before = "";

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${MARK} Golf Club`, kind: "club", timeZone: ZONE, locale: "en-GB" } });
  ids.org = org.id;
  await prisma.subscription.create({ data: { organizationId: org.id, plan: "society", planTermsApply: false } });
  ids.owner = (await prisma.user.create({ data: { email: email("owner"), name: "Zz Owner", password: "x:unusable", emailVerifiedAt: new Date() } })).id;
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: ids.owner, role: "owner" } });

  const source = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} Fourball Classic`, status: "completed", shape: "single", format: "stroke",
      dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-share-${process.pid}`,
    },
  });
  ids.source = source.id;
  const round = (position: number, data: { type: string; format: string; handicapAllowance: number; countBest?: number; allowanceWeights?: number[] }) =>
    prisma.stage.create({ data: { eventId: source.id, position, holes: 18, scoringBasis: "net", ...data } });
  const pinned = await round(0, { type: "Stroke Play Round", format: "Best Ball", handicapAllowance: 85, countBest: 1 });
  const pinnedMatch = await round(1, { type: "Round Robin", format: "Best Ball", handicapAllowance: 90, countBest: 1 });
  const chosen = await round(2, { type: "Stroke Play Round", format: "Best Ball", handicapAllowance: 80, countBest: 1 });
  await round(3, { type: "Stroke Play Round", format: "Best Ball", handicapAllowance: 85, countBest: 2 });
  const medal = await round(4, { type: "Stroke Play Round", format: "Stroke Play", handicapAllowance: 85, countBest: 3, allowanceWeights: [60, 40] });

  // Played: a returned card on each played round (A060 counted a card on any round, a match round too).
  const players = [];
  for (const i of [0]) {
    players.push(await prisma.player.create({ data: { eventId: source.id, name: `Zz Player ${i}`, email: email(`p${i}`), handicap: 12, seed: i + 1, status: "confirmed" } }));
  }
  for (const s of [pinned, pinnedMatch, chosen, medal]) {
    await prisma.scorecard.create({ data: { eventId: source.id, stageId: s.id, playerId: players[0].id, strokes: JSON.stringify(new Array(18).fill(5)), status: "approved" } });
  }

  before = JSON.stringify(await sourceRounds());
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("Copy last event and a pinned Best Ball figure", () => {
  it("drops the pins A060 wrote, keeps every figure a committee chose, and leaves the source alone", async () => {
    jar.clear();
    await createSession(ids.owner);
    await setActiveEvent(ids.source);
    expect(await getSession()).not.toBeNull();

    const name = `${MARK} Fourball Classic 2027`;
    const res = await cloneEvent(ids.source, name, { startOn: addDays(clubToday(ZONE), 30) });
    expect(res).toEqual({ ok: true });

    const copy = await prisma.event.findFirstOrThrow({ where: { organizationId: ids.org, name } });
    const rounds = await prisma.stage.findMany({
      where: { eventId: copy.id },
      orderBy: { position: "asc" },
      select: { format: true, handicapAllowance: true, allowanceWeights: true, countBest: true, bestBallAtChange: true },
    });
    expect(rounds.map((r) => [r.format, r.handicapAllowance, r.bestBallAtChange])).toEqual([
      ["Best Ball", 0, BEST_BALL_COPIED],
      ["Best Ball", 0, BEST_BALL_COPIED],
      ["Best Ball", 80, ""],
      ["Best Ball", 85, ""],
      ["Stroke Play", 85, ""],
    ]);
    // Acceptance 4: another format's figure, split and count travel as they stand.
    expect(rounds[4]).toMatchObject({ countBest: 3, allowanceWeights: [60, 40] });
    expect(rounds.map((r) => r.countBest)).toEqual([1, 1, 1, 2, 3]);

    expect(JSON.stringify(await sourceRounds())).toBe(before);
  });
});
