import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A DESK THAT DOES AS IT IS TOLD GIVES THE POINT TO THE SIDE THAT WON ON THE CARDS (#1603; golf's ruling of 2 Jan 2027, Q3).
 *
 * A cup four-ball kept on stroke cards, one ball counting, gross, every player scratch: no stroke is given anywhere, so
 * nothing below rests on an allowance. Ann and Bea (Aces) play Cal and Dee (Blues). Every press is the one the screen
 * makes: Team cup adds and announces the match, Score entry saves each card, Entries withdraws (or the desk
 * disqualifies), and Team cup records a concession.
 *
 * THE CARDS
 *   Ann   3 on the 1st and 2nd, 4 on every other hole, and PICKED UP on the 12th.
 *   Bea   5 on every hole but the 12th, where she returned nothing.
 *   Cal   4 on every hole.
 *   Dee   5 on every hole.
 *
 * THE MATCH, BY HAND (Rule 23.2: the side's score for a hole is the lower of its two; Rule 3.2a: the lower score wins it)
 *   holes 1, 2       Aces 3 (Ann) v Blues 4 (Cal)   Aces win      Aces 2 up after two
 *   holes 3 to 11    Aces 4 (Ann) v Blues 4 (Cal)   halved        Aces 2 up after eleven
 *   hole 12          Ann is out of the hole; Bea has no score; Blues 4 (Cal)
 *   holes 13 to 18   Aces 4 (Ann) v Blues 4 (Cal)   halved
 *
 *   While Bea is in the field her blank on the 12th is a score still to come: seventeen holes decided, Aces 2 up, the 12th
 *   open. That is what the cards store, and rightly.
 *
 *   Once Bea has left the field nobody plays the 12th for the Aces (Rule 23.4: Ann may represent the side alone, and she
 *   picked up), so the side loses it (Rule 3.2b). Aces won two holes, Blues one, fifteen halved: 2 - 1 = ACES 1 UP after
 *   eighteen. The match is over on the cards, and a match that is decided cannot be conceded (Rule 3.2b(1)). The point is
 *   the Aces': 1 to 0.
 *
 * THE FAULT THIS WALKS: the leaving press does not work the match again, so it stays "2 up, the 12th open", the desk is
 * told "Concede it on Team cup", and a desk that presses what it is told records the ACES conceding: 0 to 1, to the side
 * that lost on the cards.
 *
 * THE CONTROLS: the same cards with Bea gone BEFORE the last card is saved. That save works the match with her gone, so
 * it ends Aces 1 up by the cards alone, and Team cup's concession is refused on it.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-desk-that-concedes-as-it-is-told.audit.test.ts
 */
const TAG = "zz-cup-concede-as-told";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { addCupMatch, publishCupLineup } = await import("@/app/actions/cup");
const { forfeitMatch, removeSignup, saveTeamScorecard } = await import("@/app/actions/tournament");
const { disqualifyPlayer } = await import("@/app/actions/disqualify");
const { cupBoard } = await import("@/lib/services/cup");

const prisma = new PrismaClient();

type Won = "A" | "B" | "H" | null;
type Card = (number | null)[];
type Who = "Ann" | "Bea" | "Cal" | "Dee";
const HOLES = 18;
const TWELFTH = 11;
const every = (strokes: number): Card => new Array(HOLES).fill(strokes);
const NO_PICKS: boolean[] = new Array(HOLES).fill(false);
const CARDS: Record<Who, { strokes: Card; pickedUp: boolean[] }> = {
  Ann: { strokes: every(4).map((s, h) => (h < 2 ? 3 : h === TWELFTH ? null : s)), pickedUp: NO_PICKS.map((_, h) => h === TWELFTH) },
  Bea: { strokes: every(5).map((s, h) => (h === TWELFTH ? null : s)), pickedUp: NO_PICKS },
  Cal: { strokes: every(4), pickedUp: NO_PICKS },
  Dee: { strokes: every(5), pickedUp: NO_PICKS },
};
/** The match with the 12th as given: the Aces' first two, and fifteen halves. */
const withTwelfth = (twelfth: Won): Won[] => Array.from({ length: HOLES }, (_, h): Won => (h < 2 ? "A" : h === TWELFTH ? twelfth : "H"));
const TWO_UP_TWELFTH_OPEN = withTwelfth(null);
const ONE_UP_AFTER_EIGHTEEN = withTwelfth("B");

let organizationId = "";
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** A live cup of two teams of two and one four-ball session on cards; its one match added and announced on Team cup. */
async function makeCup() {
  const pars = JSON.stringify(new Array(HOLES).fill(4));
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${++made}`, status: "live", shape: "tournament", format: "match", dates: "", course: "Home", city: "", address: "", regDeadline: "",
      capacity: 0, shareToken: `${TAG}-${process.pid}-${made}-${Date.now()}`, scoreEntryBy: "players", scoreEntryWindow: "during",
      customPars: pars, customYards: JSON.stringify(new Array(HOLES).fill(400)), customStrokeIndex: JSON.stringify(Array.from({ length: HOLES }, (_, i) => i + 1)),
    },
  });
  session.eventId = eventId;
  const p = {} as Record<Who, string>;
  for (const [position, [team, pair]] of ([["Aces", ["Ann", "Bea"]], ["Blues", ["Cal", "Dee"]]] as [string, Who[]][]).entries()) {
    const flight = await prisma.group.create({ data: { eventId, name: team, position } });
    for (const [i, who] of pair.entries()) {
      p[who] = (
        await prisma.player.create({
          data: { eventId, name: `${TAG} ${who}`, email: `${TAG}.${made}.${who}@example.invalid`.toLowerCase(), handicap: 0, seed: position * 2 + i + 1, status: "confirmed", groupId: flight.id },
        })
      ).id;
    }
  }
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Team Session", format: "Four-Ball", description: "fourball", holes: HOLES, scoringBasis: "gross", matchKeptBy: "cards" },
  });
  expect(await addCupMatch(stage.id, [p.Ann, p.Bea], [p.Cal, p.Dee]), "STAGING: Team cup adds the match").toEqual({ ok: true });
  expect(await publishCupLineup(stage.id), "STAGING: Team cup announces the lineup").toEqual({ ok: true });
  const match = await prisma.match.findFirstOrThrow({ where: { eventId, stageId: stage.id }, select: { id: true, teamAId: true, teamBId: true } });
  return { eventId, p, match };
}
type Cup = Awaited<ReturnType<typeof makeCup>>;

/** Score entry saves one player's card, as the desk types it. */
async function cardIn(c: Cup, who: Who) {
  const side = who === "Ann" || who === "Bea" ? c.match.teamAId : c.match.teamBId;
  expect(await saveTeamScorecard(side, c.p[who], c.match.id, CARDS[who].strokes, CARDS[who].pickedUp), `STAGING: ${who}'s card is saved`).toMatchObject({ ok: true });
}

/** The match as the staff's cup board shows it, with the holes it is stored with. */
async function asItStands(c: Cup) {
  const read = await cupBoard(c.eventId, { staff: true });
  if (!read.ok) throw new Error(`STAGING: the cup board did not read (${read.reason})`);
  const shown = read.board.sessions[0];
  const m = shown.matches[0];
  const row = await prisma.match.findUniqueOrThrow({ where: { id: c.match.id }, select: { holes: true } });
  return {
    m,
    announced: shown.published,
    holes: JSON.parse(row.holes) as Won[],
    point: { aces: m.state.points[0], blues: m.state.points[1], result: m.state.label, status: m.state.status, concededBy: m.conceded },
    cup: { aces: read.board.tally.a, blues: read.board.tally.b },
  };
}

/** The two ways the desk takes somebody out of the field; each answers what the desk is told. */
const doors: { gone: string; leave: (playerId: string) => Promise<string> }[] = [
  {
    gone: "withdrawn",
    leave: async (playerId) => {
      const res = await removeSignup(playerId);
      expect(res, "STAGING: the withdrawal").toMatchObject({ ok: true, outcome: "withdrawn" });
      return (res as { said?: string }).said ?? "";
    },
  },
  {
    gone: "disqualified",
    leave: async (playerId) => {
      const res = await disqualifyPlayer(playerId, "zz did not come back for the afternoon singles");
      expect(res, "STAGING: the disqualification").toMatchObject({ ok: true });
      return (res as { said?: string }).said ?? "";
    },
  },
];

/**
 * What a desk does with the words it was given. "Concede it on Team cup." with no condition: it goes to Team cup and, where
 * the press is there (an announced session, the match neither final nor conceded), records the side of the player who left
 * as conceding. A sentence that makes it conditional on the partner stopping too is not that, and is not pressed: Ann has
 * not stopped. Answers what was done, for the failure to print.
 */
async function deskDoesAsTold(c: Cup, said: string): Promise<string> {
  if (!/Concede it on Team cup\./.test(said)) return "was not told to concede anything";
  const { m, announced } = await asItStands(c);
  if (!announced || m.conceded || m.state.status === "final") return "was told to concede it, and Team cup has no press on that match";
  const res = await forfeitMatch(m.id, m.aSideId, m.sides);
  return res.ok ? "recorded Ann & Bea as conceding, as it was told" : `was told to concede it, and the press was refused: ${res.error}`;
}

beforeAll(async () => {
  await cleanup();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: "UTC" } })).id;
}, 120_000);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("every card is in, then Bea leaves the field, and the desk does what it is told", () => {
  it.each(doors)("Bea is $gone: Ann and Bea hold the point, 1 up", async ({ leave }) => {
    const c = await makeCup();
    for (const who of ["Ann", "Bea", "Cal", "Dee"] as Who[]) await cardIn(c, who);
    const before = await asItStands(c);
    expect(before.holes, "STAGING: on the cards, with Bea in the field, the Aces are 2 up and the 12th is open").toEqual(TWO_UP_TWELFTH_OPEN);

    const said = await leave(c.p.Bea);
    const did = await deskDoesAsTold(c, said);

    const after = await asItStands(c);
    const how = `The desk was told "${said}" and ${did}.`;
    // The absolute row: two holes to one, so 1 UP, one point to nought, and nobody conceded.
    expect(after.point, how).toEqual({ aces: 1, blues: 0, result: "1 UP", status: "final", concededBy: null });
    expect(after.cup, how).toEqual({ aces: 1, blues: 0 });
    expect(after.holes, "nobody plays the 12th for the Aces, so it is the Blues' (Rules 23.4, 3.2b)").toEqual(ONE_UP_AFTER_EIGHTEEN);
  }, 120_000);
});

describe("CONTROL: Bea leaves before the last card is saved", () => {
  it.each(doors)("Bea is $gone, then Dee's card comes in: 1 up to Ann and Bea on the cards, and it cannot be conceded", async ({ leave }) => {
    const c = await makeCup();
    for (const who of ["Ann", "Bea", "Cal"] as Who[]) await cardIn(c, who);
    await leave(c.p.Bea);
    await cardIn(c, "Dee");

    const worked = await asItStands(c);
    expect(worked.holes).toEqual(ONE_UP_AFTER_EIGHTEEN);
    expect(worked.point).toEqual({ aces: 1, blues: 0, result: "1 UP", status: "final", concededBy: null });
    expect(worked.cup).toEqual({ aces: 1, blues: 0 });

    // Decided on its card, so there is nothing left to concede (Rule 3.2b(1)): the action refuses what the screen no longer offers.
    const pressed = await forfeitMatch(worked.m.id, worked.m.aSideId, worked.m.sides);
    expect(pressed.ok, "a concession was taken on a match already won on its card").toBe(false);
    expect(pressed.error).toMatch(/already won on its card/);
    expect((await asItStands(c)).point).toEqual(worked.point);
  }, 120_000);
});
