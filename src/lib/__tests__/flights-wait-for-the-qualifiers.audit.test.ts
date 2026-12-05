import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadEventState } from "@/lib/services/tournament";
import { bracketViewFor } from "@/lib/services/bracket-view";
import { bracketFlightsPropsOf } from "@/lib/services/bracket-flights-props";
import { planFlights, serializeFlightPlan } from "@/lib/domain/bracket-flights";
import { FLIGHT_DIVISION_WAITS } from "@/lib/domain/draw-seeding";

/**
 * FLIGHTS WAIT FOR THE QUALIFIERS (B150-G8) AND ARE SEEDED FROM THE MOMENT THEY ARE DIVIDED (B150-G7), on the rows the app
 * really loads. The Golf Pro's by-hand example (ruling-b150-g7-g8-5dec.md): twelve players, one stroke-play qualifying round, a
 * Bracket in Several flights, the top 8 overall. The ruling's totals are played here as gross scores on a par-72 card, so the
 * qualifiers are worked by hand without a handicap calculation; the indexes decide only the order inside a flight.
 *
 *   indexes  P1 3.2  P2 6.5  P3 8.1  P4 10.4  P5 12.7  P6 1.8  P7 14.9  P8 4.0  P9 9.0  P10 17.3  P11 25.0  P12 21.6
 *   totals   P3 70, P2 71, P7 72, P5 73, P1 74, P4 75, P10 76, P12 77 | P6 78, P8 79, P9 80, P11 81
 *
 * The divide ACTION's refusal (`divideIntoFlights` asks `flightDivisionWaits` first) is owed: actions/tournament.ts is held by
 * another pull request. This file reads what the panel is handed and what the board shows.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/flights-wait-for-the-qualifiers.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-FLWAIT";
const PARS = new Array(18).fill(4);
const INDEX: Record<string, number> = { P1: 3.2, P2: 6.5, P3: 8.1, P4: 10.4, P5: 12.7, P6: 1.8, P7: 14.9, P8: 4.0, P9: 9.0, P10: 17.3, P11: 25.0, P12: 21.6 };
const TOTAL: Record<string, number> = { P3: 70, P2: 71, P7: 72, P5: 73, P1: 74, P4: 75, P10: 76, P12: 77, P6: 78, P8: 79, P9: 80, P11: 81 };
const QUALIFIERS = ["P1", "P2", "P3", "P4", "P5", "P7", "P10", "P12"];

let eventId = "";
let medalId = "";
const idOf: Record<string, string> = {};
const short = (name: string) => name.replace(`${TAG} `, "");

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** A card that adds up to `total` on par 72: one over (or under) on each of the first |total - 72| holes. */
const cardOf = (total: number) => {
  const d = total - 72;
  return PARS.map((par, h) => par + (h < Math.abs(d) ? Math.sign(d) : 0));
};
const handIn = async (who: string) => {
  await prisma.scorecard.create({ data: { eventId, stageId: medalId, playerId: idOf[who], strokes: JSON.stringify(cardOf(TOTAL[who])), status: "approved" } });
};
const load = async () => {
  const s = await loadEventState(eventId);
  if (!s) throw new Error("the event did not load");
  return s;
};
const admin = { isAdmin: true, drawLock: null };
/** Store, straight into the row, one flight of `who` divided by handicap: what the panel would have stored. */
const storeOneFlight = async (who: string[]) => {
  const res = planFlights(who.map((p) => ({ id: idOf[p], name: p, handicapIndex: INDEX[p] })), "handicap", [who.length]);
  if (!res.ok) throw new Error(res.error);
  await prisma.event.update({ where: { id: eventId }, data: { bracketDraw: serializeFlightPlan(res.plan) } });
  return res.plan;
};
/** Each name the board seeds, flight by flight: "P1 1", or the bare name where no number is shown. */
const boardSeeds = async () => {
  const view = await bracketViewFor(await load(), { isStaff: true });
  return view.ties.map((t, i) =>
    t.view.rounds[0].matches
      .flatMap((m) => [m.a, m.b])
      .filter((s) => s.playerId)
      .map((s) => (view.seeded[i] ? `${short(s.name)} ${s.seed}` : short(s.name)))
      .sort(),
  );
};

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const ev = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} matchplay`,
      format: "stroke",
      status: "live",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`.toLowerCase(),
      qualifyMode: "overall",
      qualifyOverall: 8,
      bracketMode: "flights",
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = ev.id;
  medalId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
  await prisma.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  for (let i = 1; i <= 12; i++) {
    const p = await prisma.player.create({
      data: {
        eventId,
        name: `${TAG} P${i}`,
        email: `${TAG}.p${i}@example.invalid`.toLowerCase(),
        seed: i,
        status: "confirmed",
        handicap: INDEX[`P${i}`],
        handicapSource: "manual",
        handicapType: "18",
      },
    });
    idOf[`P${i}`] = p.id;
  }
}, 60_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("G7 on real rows: a flight divided by handicap shows its own seeds before any qualifying card, and a card moves none", () => {
  it("no card in: the four seed numbers are shown and are 1, 2, 3, 4 by index", async () => {
    // Stored in an order the index does not give, so the seeds are seen to come from the plan's sort, not entry order.
    const plan = await storeOneFlight(["P3", "P4", "P1", "P2"]);
    expect(plan.brackets[0].playerIds).toEqual(["P1", "P2", "P3", "P4"].map((p) => idOf[p]));
    expect(await boardSeeds()).toEqual([["P1 1", "P2 2", "P3 3", "P4 4"]]);
  });

  it("one qualifying card in (P3, who leads on 70): the same four numbers on the same four names", async () => {
    await handIn("P3");
    expect(await boardSeeds()).toEqual([["P1 1", "P2 2", "P3 3", "P4 4"]]);
    await prisma.scorecard.deleteMany({ where: { eventId } });
    await prisma.event.update({ where: { id: eventId }, data: { bracketDraw: "" } });
  });
});

describe("G8 on real rows: the field is divided only once the qualifying is over", () => {
  it("Step 1: five cards in (P3, P2, P6, P8, P11), the round open: P6 is on the live list, and the panel offers nothing to divide by", async () => {
    for (const who of ["P3", "P2", "P6", "P8", "P11"]) await handIn(who);
    const state = await load();
    expect(state.qualifyingSettled, "the qualifier must be open").toBe(false);
    // CONTROL: why it matters. The live list holds P6, who will not qualify (78 is 9th).
    expect(state.qualifiers.map((q) => short(q.name))).toContain("P6");
    const props = bracketFlightsPropsOf(state, admin);
    expect(props.waits).toBe(FLIGHT_DIVISION_WAITS);
    expect(props.criteria).toEqual([]);
    expect(props.shapes).toEqual([]);
  });

  it("Step 2: all twelve cards in and the round finished: the qualifiers by hand, and the panel offers the ways", async () => {
    for (const who of ["P7", "P5", "P1", "P4", "P10", "P12", "P9"]) await handIn(who);
    await prisma.stage.update({ where: { id: medalId }, data: { closedAt: new Date() } });
    const state = await load();
    expect(state.qualifyingSettled).toBe(true);
    expect(state.qualifiers.map((q) => short(q.name)).sort()).toEqual([...QUALIFIERS].sort());
    const props = bracketFlightsPropsOf(state, admin);
    expect(props.waits).toBe("");
    expect(props.criteria.map((c) => c.key)).toContain("handicap");
    expect(props.fieldSize).toBe(8);
  });

  it("Step 3 (a plan stored before G8): P6, P8, P11 did not qualify, never a walkover; the six qualifiers in no flight QUALIFIED", async () => {
    const plan = await storeOneFlight(["P3", "P2", "P6", "P8", "P11"]);
    // What the early division stored, by hand: P6 (1.8) its top seed, although he does not qualify.
    expect(plan.brackets[0].playerIds).toEqual(["P6", "P8", "P2", "P3", "P11"].map((p) => idOf[p]));
    const props = bracketFlightsPropsOf(await load(), admin);
    expect(props.notQualified.map(short)).toEqual(["P6", "P8", "P11"]);
    expect(props.departed).toEqual([]);
    expect(props.unplaced.map((p) => short(p.name)).sort()).toEqual(["P1", "P10", "P12", "P4", "P5", "P7"]);
    expect(props.unplacedQualified).toBe(true);
  });
});
