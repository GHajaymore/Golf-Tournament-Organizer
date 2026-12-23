import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { holesOf, moneyClub, type MoneyEvent } from "./money-fixture";
import { marginToHoles } from "@/lib/domain/match";

/**
 * P-NASSAU-ASK, THE CONTROLS (Test Engineer, 22 Dec 2026): GREEN on main ba8eab5c9 and green after the build. The red
 * rows are in `an-unfinished-nassau-nine-is-asked-about.audit.test.ts`; the ruling is the Golf Product Lead's Q2 of
 * 18 Dec 2026 (cases 21 to 25, 29, 31 and 33), with the Golf Pro's M4 halving.
 *
 * Cards (A Ann's side won the hole, H halved, . not played):
 *   WON_5_4        AAAAAHHHHHHHHH....  front Ann's; back level with 4 to play, undecided; won 5&4.
 *   WON_3_2        HHHHHHHHHAAAHHHH..  front halved over nine holes; back Ann 3 up with 2 of the nine left: decided,
 *                                      as the match is, 3&2. No nine undecided.
 *   ON_THE_LAST    AHHHHHHHHHHHHHHHHH  every hole played, Ann 1 up: both nines decided.
 * Money, $10 a leg (Rule 3.2a, the Nassau's front, back and overall): WON_5_4 closed with the back halved pays Ann the
 * front and the match, +$20.00; with the back's four holes then given to her she wins all three, +$30.00.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-unfinished-nassau-nine-is-asked-about-controls.audit.test.ts
 */

const who = vi.hoisted(() => ({ session: null as Record<string, unknown> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

const { setRoundClosed, setEventStatus } = await import("@/app/actions/tournament");
const { moneyFor } = await import("@/lib/services/expenses");

const prisma = new PrismaClient();
const TAG = "zz-money-five-nassok";
const club = moneyClub(prisma, TAG);
const DESK = `${TAG}.desk@example.invalid`;
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const WON_5_4 = "AAAAAHHHHHHHHH....";
const WON_3_2 = "HHHHHHHHHAAAHHHH..";
const ON_THE_LAST = "AHHHHHHHHHHHHHHHHH";

async function anEvent(data: NonNullable<Parameters<typeof club.event>[0]> = {}) {
  const e = await club.event({ launchedAt: new Date(), ...data });
  await prisma.account.create({ data: { eventId: e.eventId, email: DESK, name: `${TAG} desk`, role: "admin" } });
  who.session = { eventId: e.eventId, email: DESK, name: `${TAG} desk`, role: "admin" };
  return e;
}
const agreed = (stageId: string) => prisma.match.updateMany({ where: { stageId }, data: { scoreStatus: "confirmed" } });
const closedAt = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).closedAt;
const games = async (e: MoneyEvent, w: "Ann" | "Bea") => (await moneyFor(e.eventId, e.email(w))).gamesCents;

async function fourBall(e: MoneyEvent, holes: string) {
  const stageId = await e.stage({ type: "Round Robin", format: "Four-Ball" });
  const side = async (name: string, a: string, b: string, seed: number) => {
    const { id } = await prisma.team.create({ data: { eventId: e.eventId, stageId, name: `${TAG} ${name}`, seed }, select: { id: true } });
    for (const [i, playerId] of [a, b].entries()) await prisma.teamMember.create({ data: { teamId: id, playerId, position: i + 1 } });
    return id;
  };
  const teamAId = await side("Larks", e.id.Ann, e.id.Bea, 0);
  const teamBId = await side("Hares", e.id.Cat, e.id.Dot, 1);
  await prisma.match.create({
    data: { eventId: e.eventId, stageId, groupId: e.groupId, round: 1, playerAId: "", playerBId: "", teamAId, teamBId, holes: holesOf(holes), scoreStatus: "confirmed" },
  });
  return stageId;
}
async function closesUnasked(stageId: string) {
  const r = await setRoundClosed(stageId, true);
  expect(r, "closing asked where nothing is halved").toMatchObject({ ok: true });
  expect(r.error).toBeUndefined();
  expect(await closedAt(stageId)).not.toBeNull();
}

describe("where the close has nothing to ask about a nine", () => {
  it("N22 the same 5&4 match with no Nassau and no Nassau league: no question", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4]]);
    await agreed(stageId);
    await closesUnasked(stageId);
  });

  it("N22b a side game on the MATCH only, not a Nassau: no question", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4]]);
    await agreed(stageId);
    await e.game(stageId, "match");
    await closesUnasked(stageId);
  });

  it("N24 conceded with the back undecided: not counted (a concession loses the conceder every leg not yet decided)", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4, "Bea"]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    await closesUnasked(stageId);
  });

  it("N24b entered as a Final result with no nines given: not counted, its nines still wait", async () => {
    const e = await anEvent();
    const stageId = await e.stage({ type: "Round Robin", format: "Match Play" });
    const card = marginToHoles("A", "5&4", 18);
    await prisma.match.create({
      data: {
        eventId: e.eventId, stageId, groupId: e.groupId, round: 1, playerAId: e.id.Ann, playerBId: e.id.Bea,
        holes: JSON.stringify(card), resultOnly: JSON.stringify({ card, front: null, back: null }), scoreStatus: "confirmed",
      },
    });
    await e.game(stageId, "nassau");
    await closesUnasked(stageId);
  });

  it("N25 won 3&2 with the back already decided: no question", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_3_2]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    await closesUnasked(stageId);
  });

  it("N25b won on the 18th green, both nines played: no question", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", ON_THE_LAST]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    await closesUnasked(stageId);
  });

  it("N29 a nine-hole round: one segment, no nine to halve, no question", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", "AAAAAHH.."]], { holes: 9 });
    await agreed(stageId);
    await e.game(stageId, "nassau");
    await closesUnasked(stageId);
  });
});

describe("what the answer does", () => {
  it("N23 league Nassau points AND a staked Nassau on one four-ball match: counted ONCE", async () => {
    const e = await anEvent({ leaguePoints: "nassau" });
    const stageId = await fourBall(e, WON_5_4);
    await e.game(stageId, "nassau");
    const r = await setRoundClosed(stageId, true);
    expect(r.ok).toBe(false);
    expect(r.error ?? "", "one match counted twice, once for the league and once for the stake").toContain("1 match has a nine unfinished");
    expect(await closedAt(stageId)).toBeNull();
  });

  it("N21 Yes: the round closes, the nine pays nobody, the front and the match still pay (Ann +$20.00)", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    expect(await setRoundClosed(stageId, true, true)).toMatchObject({ ok: true });
    expect(await closedAt(stageId)).not.toBeNull();
    expect(await games(e, "Ann")).toBe(2000);
    expect(await games(e, "Bea")).toBe(-2000);
  });

  it("N33 Yes, reopened, the four holes left given to Ann, closed again: no question, and she wins all three (+$30.00)", async () => {
    const e = await anEvent();
    const { stageId, matchIds } = await e.singles([["Ann", "Bea", WON_5_4]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    expect(await setRoundClosed(stageId, true, true)).toMatchObject({ ok: true });
    expect(await setRoundClosed(stageId, false)).toMatchObject({ ok: true });
    await prisma.match.update({ where: { id: matchIds[0] }, data: { holes: holesOf("AAAAAHHHHHHHHHAAAA") } });
    await closesUnasked(stageId);
    expect(await games(e, "Ann")).toBe(3000);
  });

  it("N31b Make results final with the same round and NO Nassau: completes without a question (nothing else holds it)", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4]]);
    await agreed(stageId);
    expect(await setEventStatus(e.eventId, "completed")).toMatchObject({ ok: true });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.eventId } })).status).toBe("completed");
  });
});
