import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * P-NASSAU-ASK, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 22 Dec 2026). RED on main ba8eab5c9 for the fault's
 * reason; the controls are in `an-unfinished-nassau-nine-is-asked-about-controls.audit.test.ts`.
 *
 * THE RULING (Golf Product Lead, next-job rulings of 18 Dec 2026, Q2): the halving stands (Golf Pro, M4, 12 Dec), but the
 * organizer is ASKED before it happens, on closing a round and on Make results final. A match is counted ONCE when it
 * was won with a nine still undecided, nobody conceded, it was not entered as a final result, and league Nassau points
 * or a staked Nassau ride on it. Singles and sides, from any starting hole; for a group's own game only that group's
 * matches; no Nassau riding on it, no question. The words never name the game, the group, the players or the stake.
 * "No" writes nothing. TourneyHQ changes only the record; nothing is paid or moved.
 *
 * THE FAULT ON MAIN: `roundCloseFactsFor` counts a halved nine only in a Nassau-points league with TEAMS
 * (`event.leaguePoints === "nassau"`, `teamAId !== ""`), so a staked Nassau, or league points on singles, is halved by
 * the close without a word, and Make results final asks nothing at all.
 *
 * The exact words wait for the Golf Pro (the ruling says so), so these rows hold the words main and the ruling share:
 * "1 match has a nine unfinished" / "2 matches have a nine unfinished", "has a nine unfinished" on completing.
 *
 * Cards (holes 1 to 18; A Ann's side won it, H halved, . not played), worked from Rule 3.2a and the Nassau's three legs:
 *   WON_5_4    AAAAAHHHHHHHHH....  front: Ann 5 up, done. Back: 10-14 halved, 15-18 unplayed, level with 4 to play:
 *                                  UNDECIDED. Match: 5 up with 4 to play after the 14th, won 5&4.
 *   OFF_TENTH  HHHHH....AAAAAHHHH  sent off the 10th: 10-18 played first (Ann 5 up, the back is done), then 1-5
 *                                  halved: 5 up with 4 to play, won 5&4, and the FRONT is the nine left undecided.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-unfinished-nassau-nine-is-asked-about.audit.test.ts
 */

import { holesOf, moneyClub, type MoneyEvent } from "./money-fixture";

const who = vi.hoisted(() => ({ session: null as Record<string, unknown> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

const { setRoundClosed, setEventStatus } = await import("@/app/actions/tournament");

const prisma = new PrismaClient();
const TAG = "zz-money-five-nassred";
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
const OFF_TENTH = "HHHHH....AAAAAHHHH";

/** A launched tournament with its secretary at the desk. */
async function anEvent(data: NonNullable<Parameters<typeof club.event>[0]> = {}) {
  const e = await club.event({ launchedAt: new Date(), ...data });
  await prisma.account.create({ data: { eventId: e.eventId, email: DESK, name: `${TAG} desk`, role: "admin" } });
  who.session = { eventId: e.eventId, email: DESK, name: `${TAG} desk`, role: "admin" };
  return e;
}
/** Every result agreed, so nothing but the nine can be what closing or completing asks about. */
const agreed = (stageId: string) => prisma.match.updateMany({ where: { stageId }, data: { scoreStatus: "confirmed" } });
const closedAt = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).closedAt;

/** A four-ball: Ann and Bea against Cat and Dot, one match on the card given. */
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

/** The close was asked, in the shared words, and wrote nothing. */
async function askedOnClose(stageId: string, words: string) {
  const r = await setRoundClosed(stageId, true);
  expect(r.ok, "closing halved a Nassau nine without asking").toBe(false);
  expect(r.error ?? "").toContain(words);
  expect(await closedAt(stageId), "asked, and closed anyway").toBeNull();
  return r.error ?? "";
}

describe("closing a round asks before it halves a Nassau nine", () => {
  it("N20 singles, a staked Nassau, won 5&4 with the back unfinished: asked, and No writes nothing", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    await askedOnClose(stageId, "1 match has a nine unfinished");
  });

  it("N23b league Nassau points on a SINGLES match, no stake: asked (singles count as sides do)", async () => {
    const e = await anEvent({ leaguePoints: "nassau" });
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4]]);
    await agreed(stageId);
    await askedOnClose(stageId, "1 match has a nine unfinished");
  });

  it("N26 sent off the 10th and won 5&4 with the FRONT undecided: asked", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", OFF_TENTH]], { off: 10 });
    await agreed(stageId);
    await e.game(stageId, "nassau");
    await askedOnClose(stageId, "1 match has a nine unfinished");
  });

  it("N27 sides (four-ball) with a staked Nassau and no league: asked", async () => {
    const e = await anEvent();
    const stageId = await fourBall(e, WON_5_4);
    await e.game(stageId, "nassau");
    await askedOnClose(stageId, "1 match has a nine unfinished");
  });

  it("N28 a group's own staked Nassau: only that group's match is counted, and nobody, no group and no stake is named", async () => {
    const e = await anEvent();
    // Group 1: Ann v Bea, Group 2: Cat v Dot, both won 5&4 with the back unfinished. Only Group 1 has a Nassau on it.
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4], ["Cat", "Dot", WON_5_4]], { off: 1 });
    await agreed(stageId);
    await e.game(stageId, "nassau", { groupKey: "Group 1" });
    const said = await askedOnClose(stageId, "1 match has a nine unfinished");
    for (const private_ of ["Group 1", `${TAG} Ann`, `${TAG} Bea`, "$10", "10.00"]) {
      expect(said, `the question names "${private_}" of a group's private game`).not.toContain(private_);
    }
  });

  it("N30 two such matches under the field's staked Nassau: the plural words", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4], ["Cat", "Dot", WON_5_4]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    await askedOnClose(stageId, "2 matches have a nine unfinished");
  });
});

describe("Make results final asks too", () => {
  it("N31 the round still open with one such match: completing asks, and No leaves the event and the round open", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    const r = await setEventStatus(e.eventId, "completed");
    expect(r.ok, "making the results final halved a Nassau nine without asking").toBe(false);
    expect(r.error ?? "").toContain("has a nine unfinished");
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.eventId } })).status, "asked, and completed anyway").toBe("live");
    expect(await closedAt(stageId)).toBeNull();
  });
});
