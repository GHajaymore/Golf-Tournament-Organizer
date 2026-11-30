import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadEventState } from "@/lib/services/tournament";
import { bracketViewFor } from "@/lib/services/bracket-view";

/**
 * A TIE FOR THE LAST QUALIFYING PLACE IS SAID, AND A CLEAR CUT IS NOT (B150-GP G2), on real rows.
 *
 * The knockout's line is the first N of the qualifying standings. When the player at the line and the one after it share a place,
 * the draw cannot say who is through, and the board names those level. `levelAtTheLine` is pure and unit-tested; this reads the
 * standings the app really builds, because a standing's `rank` is 0 for a player with no card and two such players are not "level".
 *
 * Four players on a gross medal: P1 plays to par, P2 and P3 are two over (level), P4 is five over. A fifth entry, P5, and a sixth,
 * P6, hand in no card at all (unranked: rank 0). The cut is moved with `qualifyOverall`:
 *
 *   1 -> P1 alone is through, P2 and P3 are behind him: no tie at the line
 *   2 -> P2 and P3 share the last place:               LEVEL
 *   3 -> both of the level pair are in, P4 is next:    no tie at the line
 *   5 -> P5 and P6 (no card, rank 0) at the line:      NOT level
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-tie-at-the-qualifying-line-is-said.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-QLINE";
const PARS = new Array(18).fill(4);
let eventId = "";
const names: Record<string, string> = {};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const ev = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} championship`,
      format: "stroke",
      status: "live",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      qualifyMode: "overall",
      qualifyOverall: 2,
      bracketMode: "single",
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = ev.id;
  // Open, not closed: the draw can still move, which is when the tie is said.
  const medal = await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" },
  });
  await prisma.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  const over = [0, 2, 2, 5, null, null];
  for (const [i, o] of over.entries()) {
    const p = await prisma.player.create({
      data: { eventId, name: `${TAG} P${i + 1}`, email: `${TAG}.${i}@example.invalid`.toLowerCase(), seed: i + 1, status: "confirmed", handicap: 0 },
    });
    names[p.id] = `P${i + 1}`;
    if (o === null) continue;
    await prisma.scorecard.create({
      data: { eventId, stageId: medal.id, playerId: p.id, strokes: JSON.stringify(PARS.map((par, h) => par + (h < o ? 1 : 0))), status: "approved" },
    });
  }
}, 60_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** The names the board says are level at the line when the cut is `n`, as a player would read them. */
async function levelWhenCutIs(n: number): Promise<string[][]> {
  await prisma.event.update({ where: { id: eventId }, data: { qualifyOverall: n } });
  const state = await loadEventState(eventId);
  if (!state) throw new Error("the event did not load");
  const view = await bracketViewFor(state, { isStaff: false });
  return view.levelAtLine.map((g) => g.map((name) => name.replace(`${TAG} `, "")));
}

describe("the qualifying line, on the standings the app builds", () => {
  it("CONTROL: the fixture is a draw that can still move, and the pair really are level", async () => {
    const state = await loadEventState(eventId);
    expect(state!.qualifyingSettled, "the qualifier must be open").toBe(false);
    const ranks = Object.fromEntries(state!.strokeStandings.map((s) => [names[s.player.id], s.rank]));
    expect(ranks.P2).toBe(ranks.P3);
    expect(ranks.P1).toBeLessThan(ranks.P2);
    expect(ranks.P4).toBeGreaterThan(ranks.P3);
  });

  it("names the pair who share the last place", async () => {
    expect(await levelWhenCutIs(2)).toEqual([["P2", "P3"]]);
  });

  it("says nothing when the cut falls cleanly between two places", async () => {
    expect(await levelWhenCutIs(1)).toEqual([[]]);
    expect(await levelWhenCutIs(3)).toEqual([[]]);
  });

  it("says nothing about two players with no card, who are not level but unranked (rank 0)", async () => {
    expect(await levelWhenCutIs(5)).toEqual([[]]);
  });
});
