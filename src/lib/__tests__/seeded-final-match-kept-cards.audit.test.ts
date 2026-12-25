import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { cardAsShown } from "./card-as-shown";

/**
 * QA F1 ON #1650 (N-SEEDREL): A MATCH ROUND'S UNFINISHED STROKE CARDS NEVER
 * RELEASE THE SEEDED FINAL. Against real rows, through the real doors.
 *
 * #1650 holds a final seeded "first against second" until the standing it is
 * drawn from is FINAL (Golf Pro ruling 1, 8 Dec 2026: a score does not exist
 * for the competition until the card is returned, Rule 3.3b; once the final's
 * first hole is played the qualifying is closed, Rule 20.2e(2)). For a stroke
 * standing it asked the cards of the board's card rounds (`strokeRounds`),
 * from the `Scorecard` table only. But the stroke standing also ranks a match
 * round's cards kept on the fixture (`MatchScorecard`, `matchStrokeCards`),
 * and where a player holds both, the fixture card WINS
 * (`withoutSupersededStrokeCards`).
 *
 * HOW IT WAS REACHED, BY ROWS:
 *
 *   - Reach. A stroke-format event (`event.format` "stroke") whose Round 1 is
 *     a Round Robin played as Match Play and kept on stroke cards
 *     (`scoreInput` "gross-cards") — the round's own format disagreeing with
 *     the event's, which `setStageFormat` allows by design. `loadEventState`
 *     puts Round 1 in `strokeRounds`, and the standing ranks the fixture cards.
 *   - Fixture cards only: the final was held, but for "4 players have no card
 *     yet", which was not so.
 *   - The secretary also keys and approves the four paper cards in Score entry
 *     (stroke entry is open on a pairings round; `saveScorecard` takes it). The
 *     hold then read four approved `Scorecard` rows and released the final,
 *     while the standing it seeds from still ranked Cat's and Dan's FIXTURE
 *     cards, thru 9, and it seated the wrong player.
 *
 * TWO THINGS NOW. A round robin of matches is read on its match table, as the
 * board prints it (`qualifyingRoundOf`); and where the same round is read on
 * its cards (set to Stroke Play, the fixture cards left behind), the hold asks
 * the cards the standing ranks (`cardRoundFeeding`).
 *
 * THE ARITHMETIC, BY HAND (par 4 on all eighteen, everyone off 0, gross):
 *
 *   Fixture cards                       Paper cards, approved (returned)
 *   Ann  72 thru 18  E                  Ann  72  E
 *   Bea  74 thru 18  +2                 Cat  73  +1  (39 out, 34 home)
 *   Cat  39 thru 9   +3                 Bea  74  +2
 *   Dan  40 thru 9   +4                 Dan  76  +4
 *
 *   Ann v Bea: halved 1–16, Ann wins 17 and 18 — 2 up, over.
 *   Cat v Dan: Cat wins 1–4, 5–6 halved, Dan wins 7–9 — Cat 1 up thru 9, not over.
 *
 * By the Rules the standing is the RETURNED cards (Rule 3.3b), so first
 * against second is Ann v Cat; and while any card the standing ranks is
 * unfinished there is no final at all (ruling 1). Either answer is right.
 * Ann v Bea, Bea seated over Cat on Cat's half-played fixture card, is the one
 * answer that is never right.
 *
 * CONTROL: a Stroke Play Round with every card approved releases the final,
 * Ann v Cat by the same hand-worked cards.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/seeded-final-match-kept-cards.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-seed-matchcards";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const staffEmail = `${TAG}.secretary@example.invalid`;

let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({
  getPlaySession: async () => null,
  createPlaySession: async () => {},
  destroyPlaySession: async () => {},
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveScorecard, approveScorecard, saveMatchScorecard } = await import("@/app/actions/tournament");
const { singleMatchFor } = await import("@/lib/services/single-match");
const { loadEventState } = await import("@/lib/services/tournament");

/** The cards worked above, hole by hole. */
const ANN = new Array(18).fill(4);
const BEA = [...new Array(16).fill(4), 5, 5];
const CAT_OUT = [4, 4, 4, 4, 4, 4, 5, 5, 5];
const DAN_OUT = [5, 5, 5, 5, 4, 4, 4, 4, 4];
const CAT_PAPER = [...CAT_OUT, 3, 3, 4, 4, 4, 4, 4, 4, 4];
const DAN_PAPER = [...DAN_OUT, ...new Array(9).fill(4)];
const thru9 = (out: number[]) => [...out, ...new Array(9).fill(null)];

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** A launched stroke-format event, Round 1 of the given shape, then a final seeded first v second. */
async function eventWith(name: string, round1: { type: string; format: string; scoreInput?: string }) {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${name} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} ${name}`,
      status: "live",
      launchedAt: new Date(),
      scoreEntryBy: "staff",
      shape: "single",
      format: "stroke",
      dates: "",
      course: `${TAG} course`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}-${process.pid}-${Date.now()}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
    },
  });
  const r1 = await prisma.stage.create({
    data: { eventId: event.id, position: 0, holes: 18, scoringBasis: "gross", ...round1 },
  });
  const final = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 1,
      type: "Single Match Stage",
      format: "Match Play",
      holes: 18,
      scoringBasis: "gross",
      singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }),
    },
  });
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} flight`, position: 0 } });
  const ids: Record<string, string> = {};
  for (const [i, who] of ["ann", "bea", "cat", "dan"].entries()) {
    ids[who] = (
      await prisma.player.create({
        data: { eventId: event.id, groupId: group.id, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`, seed: i + 1, handicap: 0, status: "confirmed" },
      })
    ).id;
  }
  await prisma.account.create({ data: { eventId: event.id, email: staffEmail, name: `${TAG} secretary`, role: "admin" } });
  return { eventId: event.id, r1: r1.id, finalId: final.id, groupId: group.id, ids };
}

/** The secretary at Score entry: types a paper card, then approves it. */
async function paperCard(stageId: string, playerId: string, strokes: number[]) {
  const saved = await saveScorecard(stageId, playerId, strokes);
  expect(saved.ok, `Score entry refused the paper card: ${JSON.stringify(saved)}`).toBe(true);
  const approved = await approveScorecard(stageId, playerId, await cardAsShown(prisma, stageId, playerId));
  expect(approved.ok, approved.error).toBe(true);
}

beforeAll(async () => {
  await cleanup();
}, 60_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("F1: a match round kept on stroke cards, feeding a seeded final", () => {
  let e: Awaited<ReturnType<typeof eventWith>>;
  const pair = (a: string, b: string) => ({ playerAId: e.ids[a], playerBId: e.ids[b] });

  beforeAll(async () => {
    e = await eventWith("match round", { type: "Round Robin", format: "Match Play", scoreInput: "gross-cards" });
    session = { eventId: e.eventId, email: staffEmail, viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: `${TAG}-user`, accountId: "" };
    const blank = JSON.stringify(new Array(18).fill(null));
    const annBea = await prisma.match.create({
      data: { eventId: e.eventId, stageId: e.r1, groupId: e.groupId, round: 1, playerAId: e.ids.ann, playerBId: e.ids.bea, holes: blank },
    });
    const catDan = await prisma.match.create({
      data: { eventId: e.eventId, stageId: e.r1, groupId: e.groupId, round: 1, playerAId: e.ids.cat, playerBId: e.ids.dan, holes: blank },
    });
    // The fixture cards, through the match door: the match is derived from them.
    for (const [m, slot, card] of [
      [annBea.id, "A", ANN],
      [annBea.id, "B", BEA],
      [catDan.id, "A", thru9(CAT_OUT)],
      [catDan.id, "B", thru9(DAN_OUT)],
    ] as const) {
      const r = await saveMatchScorecard(m, slot, [...card]);
      expect(r.ok, `the match door refused a fixture card: ${JSON.stringify(r)}`).toBe(true);
    }
  }, 120_000);

  it("reach, by rows: Round 1 is one of the board's card rounds and the standing ranks its fixture cards", async () => {
    const holes = async (id: string) => JSON.parse((await prisma.match.findFirstOrThrow({ where: { stageId: e.r1, playerAId: id } })).holes) as (string | null)[];
    expect(await holes(e.ids.ann), "Ann v Bea by hand: halved 1–16, Ann 17 and 18").toEqual([...new Array(16).fill("H"), "A", "A"]);
    expect((await holes(e.ids.cat)).slice(0, 9), "Cat v Dan by hand: Cat 1–4, halved 5–6, Dan 7–9").toEqual(["A", "A", "A", "A", "H", "H", "B", "B", "B"]);
    expect(await prisma.scorecard.count({ where: { stageId: e.r1 } }), "no Scorecard row yet: the cards are on the fixture").toBe(0);

    const state = await loadEventState(e.eventId);
    expect(state!.isStroke, "the event's format is stroke, so the hold reads strokeRounds").toBe(true);
    expect(state!.strokeRounds.map((s) => s.id), "the match round is one of the board's card rounds").toContain(e.r1);
    const row = (who: string) => state!.strokeStandings.find((s) => s.player.id === e.ids[who]);
    expect({ gross: row("ann")?.gross, thru: row("ann")?.thru }).toEqual({ gross: 72, thru: 18 });
    expect({ gross: row("cat")?.gross, thru: row("cat")?.thru, ranked: row("cat")?.ranked }, "Cat is ranked on his fixture card, thru 9").toEqual({
      gross: 39,
      thru: 9,
      ranked: true,
    });
  });

  it("fixture cards only, Cat v Dan thru 9: the final is held, and it names the match", async () => {
    const view = await singleMatchFor(e.eventId, e.finalId);
    expect(view, "the final round was not found").not.toBeNull();
    expect(view!.resolution.pairing, "a final was drawn off Cat's and Dan's cards thru 9").toBeNull();
    expect(view!.canCreate).toBe(false);
    expect(view!.resolution.problem).toMatch(/^1 match isn't over yet in Round 1\./);
  });

  it("the secretary keys and approves the four paper cards at Score entry: the doors take them", async () => {
    await paperCard(e.r1, e.ids.ann, ANN);
    await paperCard(e.r1, e.ids.bea, BEA);
    await paperCard(e.r1, e.ids.cat, CAT_PAPER);
    await paperCard(e.r1, e.ids.dan, DAN_PAPER);
    const rows = await prisma.scorecard.findMany({ where: { stageId: e.r1 }, select: { status: true } });
    expect(rows.map((r) => r.status)).toEqual(["approved", "approved", "approved", "approved"]);
    const catDan = await prisma.match.findFirstOrThrow({ where: { stageId: e.r1, playerAId: e.ids.cat } });
    expect(JSON.parse(catDan.holes).filter((h: string | null) => h !== null), "Cat v Dan is still thru 9 on the fixture").toHaveLength(9);
  });

  it("approved paper cards beside unfinished fixture cards release nothing: Cat v Dan is still being played", async () => {
    const view = await singleMatchFor(e.eventId, e.finalId);
    expect(view!.resolution.pairing, `drawn (Ann v Bea = ${JSON.stringify(pair("ann", "bea"))}); problem: "${view!.resolution.problem}"`).toBeNull();
    expect(view!.resolution.problem).toMatch(/^1 match isn't over yet in Round 1\./);
    expect(view!.canCreate).toBe(false);
  });

  it("the same round read on its CARDS (set to Stroke Play, the fixture cards left behind): still held by that match", async () => {
    await prisma.stage.update({ where: { id: e.r1 }, data: { format: "Stroke Play" } });
    const state = await loadEventState(e.eventId);
    expect(state!.strokeStandings.find((s) => s.player.id === e.ids.cat)?.thru, "the standing ranks Cat's fixture card, not the approved paper one").toBe(9);
    const view = await singleMatchFor(e.eventId, e.finalId);
    expect(view!.resolution.pairing).toBeNull();
    expect(view!.resolution.problem).toMatch(/^1 match isn't over yet in Round 1\. The final is drawn from the standings once every card and match in Round 1 is final/);
  });

  it("and once Cat v Dan is played out it is released, Ann v Cat: 72 and 73 as worked by hand", async () => {
    const catDan = await prisma.match.findFirstOrThrow({ where: { stageId: e.r1, playerAId: e.ids.cat } });
    for (const [slot, card] of [["A", CAT_PAPER], ["B", DAN_PAPER]] as const) {
      await prisma.matchScorecard.update({ where: { matchId_slot: { matchId: catDan.id, slot } }, data: { strokes: JSON.stringify(card) } });
    }
    // Home: Cat 3 to Dan's 4 on the 10th and 11th, the rest halved. Cat 1 up after nine, so 3 up.
    const home = ["A", "A", ...new Array(7).fill("H")];
    await prisma.match.update({ where: { id: catDan.id }, data: { holes: JSON.stringify([...JSON.parse(catDan.holes).slice(0, 9), ...home]) } });
    const view = await singleMatchFor(e.eventId, e.finalId);
    expect(view!.resolution.problem).toBe("");
    expect(view!.resolution.pairing).toEqual(pair("ann", "cat"));
  });
});

describe("CONTROL: a stroke round with every card final releases the final", () => {
  it("a Stroke Play Round, the same four cards approved: Ann v Cat, as worked by hand", async () => {
    const c = await eventWith("stroke round", { type: "Stroke Play Round", format: "Stroke Play" });
    session = { eventId: c.eventId, email: staffEmail, viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: `${TAG}-user`, accountId: "" };
    await paperCard(c.r1, c.ids.ann, ANN);
    await paperCard(c.r1, c.ids.bea, BEA);
    await paperCard(c.r1, c.ids.cat, CAT_PAPER);
    const held = await singleMatchFor(c.eventId, c.finalId);
    expect(held!.resolution.pairing, "Dan has no card yet: held").toBeNull();
    await paperCard(c.r1, c.ids.dan, DAN_PAPER);
    const view = await singleMatchFor(c.eventId, c.finalId);
    expect(view!.resolution.problem).toBe("");
    expect(view!.resolution.pairing).toEqual({ playerAId: c.ids.ann, playerBId: c.ids.cat });
    expect(view!.canCreate).toBe(true);
  }, 60_000);
});
