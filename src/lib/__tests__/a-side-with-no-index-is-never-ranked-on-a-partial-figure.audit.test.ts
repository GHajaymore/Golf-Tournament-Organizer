import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { teamStandings } from "@/lib/services/teams";

/**
 * A SIDE IS NEVER RANKED ON A PARTIAL FIGURE (P44-B1b, gate 1 findings B1 and B2).
 *
 * The Golf Pro's ruling (uncarded-course ruling, 5 Dec 2026, B1): "fail CLOSED ... Never a default",
 * and the sinks "treat cardIncomplete as not final". `aggregateTeamCard` now leaves a hole it cannot
 * price out of the net; the standings must not rank on what is left.
 *
 * B1, a GROSS four-ball on a card with pars and no stroke index (legitimate: a gross round needs
 * none). Both sides have partners off handicap, so every hole's net is unknown, yet the round is
 * decided on gross. Worked by hand, par 4 throughout, the better ball counting:
 *
 *     Ants   a: 5 5 4 4 4 4 4 4 4 | 3 3 3 3 4 4 4 4 4  = 70, b: all 6 (never counts)
 *     Bees   a: 3 3 3 3 4 4 4 4 4 | 5 5 4 4 4 4 4 4 4  = 70, b: all 6
 *
 * Level on 70, par 72 (-2 each). The last nine decides it: Ants 3+3+3+3+4+4+4+4+4 = 32 against
 * Bees 5+5+4*7 = 38, so Ants are first and Bees second, NOT tied. Net is not known for either.
 *
 * B2, a NET four-ball on a card whose 16th hole holds the stored 0 (no index). Ants returned the whole
 * round, so the 16th has strokes that cannot be placed and their net cannot be worked; Bees returned
 * fifteen holes, all with an index. Ants may not top the board on a net that leaves a hole out: they
 * follow Bees, with no place.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-PARTIALFIGURE";
const PARS = new Array(18).fill(4);
const NO_INDEX = new Array(18).fill(0);
const SI_ONE_BLANK = Array.from({ length: 18 }, (_, i) => (i === 15 ? 0 : i + 1));
const HIGH = [5, 5, 4, 4, 4, 4, 4, 4, 4, 3, 3, 3, 3, 4, 4, 4, 4, 4];
const LOW = [3, 3, 3, 3, 4, 4, 4, 4, 4, 5, 5, 4, 4, 4, 4, 4, 4, 4];
const SIX = new Array(18).fill(6);
let eventId = "";
let grossStage = "";
let netStage = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function side(stageId: string, name: string, seed: number, cards: [(number | null)[], (number | null)[]]) {
  const team = await prisma.team.create({ data: { eventId, stageId, name: `${TAG} ${name}`, seed } });
  for (const [i, strokes] of cards.entries()) {
    const player = await prisma.player.create({
      data: { eventId, name: `${TAG} ${name} ${i}`, email: "", handicap: i === 0 ? 14 : 7, seed: seed * 2 + i, status: "confirmed" },
    });
    await prisma.teamMember.create({ data: { teamId: team.id, playerId: player.id, position: i } });
    await prisma.teamScorecard.create({
      data: { eventId, stageId, matchId: "", teamId: team.id, playerId: player.id, strokes: JSON.stringify(strokes) },
    });
  }
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: org.id, name: `${TAG} four-ball`, status: "live", format: "stroke", dates: "", course: "Home", city: "",
        address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}`, customPars: JSON.stringify(PARS),
        customYards: JSON.stringify(new Array(18).fill(380)),
      },
    })
  ).id;
  grossStage = (
    await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Four-Ball", holes: 18, scoringBasis: "gross" } })
  ).id;
  netStage = (
    await prisma.stage.create({ data: { eventId, position: 1, type: "Stroke Play Round", format: "Four-Ball", holes: 18, scoringBasis: "net" } })
  ).id;
  await side(grossStage, "Ants", 1, [HIGH, SIX]);
  await side(grossStage, "Bees", 2, [LOW, SIX]);
  await side(netStage, "Ants", 1, [HIGH, SIX]);
  await side(netStage, "Bees", 2, [LOW.slice(0, 15), SIX.slice(0, 15)]);
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const short = (n: string) => n.replace(`${TAG} `, "");

describe("B1: a gross four-ball on a card with pars and no stroke index", () => {
  it("CONTROL: the fixture is level on gross 70 and the last nine decides it by hand", () => {
    expect(HIGH.reduce((a, b) => a + b, 0)).toBe(70);
    expect(LOW.reduce((a, b) => a + b, 0)).toBe(70);
    expect(HIGH.slice(9).reduce((a, b) => a + b, 0)).toBe(32);
    expect(LOW.slice(9).reduce((a, b) => a + b, 0)).toBe(38);
  });

  it("places the sides by countback on the gross, and does not print a net it cannot work", async () => {
    const rows = await teamStandings(eventId, grossStage, "Four-Ball", PARS, NO_INDEX, "gross");
    expect(rows.map((r) => [short(r.name), r.gross, r.toPar, r.place])).toEqual([
      ["Ants", 70, -2, 1],
      ["Bees", 70, -2, 2],
    ]);
    for (const r of rows) {
      expect(r.netKnown).toBe(false);
      expect(r.parKnown).toBe(true);
      expect(r.ranked).toBe(true);
    }
  });
});

describe("B2: a net four-ball with a returned hole the strokes cannot be placed on", () => {
  it("never ranks or places the side on its partial net: it follows the known side, with no place", async () => {
    const rows = await teamStandings(eventId, netStage, "Four-Ball", PARS, SI_ONE_BLANK, "net");
    const byName = Object.fromEntries(rows.map((r) => [short(r.name), r]));
    expect(byName.Ants.netKnown).toBe(false);
    // Ants' two balls made 4 and 6 on the 16th, so who counted there is unknown, and so is the gross over all 18.
    expect(byName.Ants.grossKnown).toBe(false);
    expect(byName.Bees.netKnown).toBe(true);
    expect(rows.map((r) => short(r.name))).toEqual(["Bees", "Ants"]);
    expect(byName.Bees.place).toBe(1);
    expect(byName.Ants.place).toBeNull();
    expect(byName.Ants.ranked).toBe(false);
  });
});
