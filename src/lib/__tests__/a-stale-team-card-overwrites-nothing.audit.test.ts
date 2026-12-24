import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * EVERY DOOR THAT SAVES A SIDE'S CARD, OR A PLAYER'S OWN MATCH CARD, WRITES OVER NOTHING SAVED SINCE (N-F1b, 12 Dec 2026).
 *
 * A screen opened before somebody else saved put its old copy back: the console's team card went whole, and the player
 * app's match card (`keepMyMatchCard`) was told what the phone had read and dropped it. And a match worked from both
 * cards could be left without the hole that came in while it was being worked.
 *
 * The facts by hand, level handicaps, so nothing rests on an allowance:
 *   - a hole two people scored differently is for a person to settle (Rule 3.3b), so nothing is written;
 *   - a hole only one of them scored keeps that score;
 *   - a ball picked up on a hole has no score there (Rule 3.2b(1)), and stays picked up when another hole is saved;
 *   - 4 against 5 wins the hole (Rule 3.2c(1)): after seventeen halves, "A" on the 18th.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-stale-team-card-overwrites-nothing.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-STALETEAM";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const session = { email: at("sec"), name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { keepMyMatchCard, saveMatchScorecard, saveTeamScorecard, saveTeamScorecards } = await import("@/app/actions/tournament");
const { savePlayMatchCard } = await import("@/app/actions/play");

type Cell = number | "P" | null;
type Card = (number | null)[];
const BLANK: Card = new Array(18).fill(null);
const NINE: Card = BLANK.map((_, i) => (i < 9 ? 4 : null));
const SEVENTEEN: Card = BLANK.map((_, i) => (i < 17 ? 4 : null));
/** `card` with hole `hole` (1 to 18) made `value`. */
const put = <C extends Cell>(card: C[], hole: number, value: C): C[] => card.map((v, i) => (i === hole - 1 ? value : v));

let eventId = "";
let single = "";
let fourStage = "";
let fourMatch = "";
const p: Record<string, string> = {};
let sideA = "";
let sideB = "";

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} day`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = session.eventId = event.id;
  const group = await prisma.group.create({ data: { eventId, name: "A", position: 0 } });
  for (const [i, who] of ["ann", "bea", "cal", "dee", "eve", "fay"].entries()) {
    p[who] = (await prisma.player.create({ data: { eventId, groupId: group.id, name: `${TAG} ${who}`, email: at(who), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
    await prisma.account.create({ data: { eventId, email: at(who), name: who, role: "player" } });
  }
  const singles = await prisma.stage.create({
    data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", scoreInput: "gross-cards", lineupPublished: true },
  });
  single = (
    await prisma.match.create({ data: { eventId, stageId: singles.id, groupId: group.id, round: 1, playerAId: p.ann, playerBId: p.bea, holes: JSON.stringify(BLANK) } })
  ).id;
  fourStage = (
    await prisma.stage.create({ data: { eventId, position: 1, type: "Team Session", format: "Four-Ball", holes: 18, scoringBasis: "gross", matchKeptBy: "cards", lineupPublished: true } })
  ).id;
  const carrier = await prisma.group.create({ data: { eventId, name: "Four-Ball", position: 1, stageId: fourStage, isCarrier: true } });
  const side = async (name: string, members: string[]) =>
    (await prisma.team.create({ data: { eventId, stageId: fourStage, name, clubGroupId: group.id, members: { create: members.map((playerId, position) => ({ playerId, position })) } } })).id;
  sideA = await side(`${TAG} blues`, [p.cal, p.dee]);
  sideB = await side(`${TAG} whites`, [p.eve, p.fay]);
  fourMatch = (
    await prisma.match.create({
      data: { eventId, stageId: fourStage, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: sideA, teamBId: sideB, holes: JSON.stringify(BLANK) },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const asStaff = () => void Object.assign(session, { email: at("sec"), role: "admin", viewRole: "admin" });
const asPlayer = (who: string) => void Object.assign(session, { email: at(who), role: "player", viewRole: "player" });

/** Cal's ball as its row holds it, "P" where it was picked up. Null: nothing but what `given` put there. */
async function given(cells: Cell[]) {
  await prisma.teamScorecard.deleteMany({ where: { matchId: fourMatch } });
  await prisma.match.update({ where: { id: fourMatch }, data: { holes: JSON.stringify(BLANK), scoreStatus: "pending" } });
  await prisma.teamScorecard.create({
    data: {
      eventId, stageId: fourStage, matchId: fourMatch, teamId: sideA, playerId: p.cal,
      strokes: JSON.stringify(cells.map((c) => (c === "P" ? null : c))), pickedUp: JSON.stringify(cells.some((c) => c === "P") ? cells.map((c) => c === "P") : []),
    },
  });
}
async function ball(): Promise<Cell[]> {
  const row = await prisma.teamScorecard.findFirstOrThrow({ where: { matchId: fourMatch, playerId: p.cal } });
  const picks = JSON.parse(row.pickedUp) as boolean[];
  return (JSON.parse(row.strokes) as Card).map((s, i) => (picks[i] ? "P" : s));
}

type Door = { name: string; as: () => void; save: (sent: Cell[], read: Cell[]) => Promise<{ ok: boolean; error?: string; theirs?: Cell[]; wait?: string }> };
const NO_PICKS = new Array(18).fill(false);
const doors: Door[] = [
  { name: "the console's one card", as: asStaff, save: (sent, read) => saveTeamScorecard(sideA, p.cal, fourMatch, sent as Card, NO_PICKS, read) },
  {
    name: "the console's cards together",
    as: asStaff,
    save: async (sent, read) => (await saveTeamScorecards([{ teamId: sideA, playerId: p.cal, matchId: fourMatch, strokes: sent as Card, pickedUp: NO_PICKS, read }]))[0],
  },
  { name: "the player app", as: () => asPlayer("cal"), save: (sent, read) => keepMyMatchCard(fourMatch, sent, read) },
  {
    name: "the round code",
    as: () => void (play = { eventId, stageId: fourStage, playerId: p.cal, playerName: `${TAG} cal`, roundLabel: "Round 2" }),
    save: (sent, read) => savePlayMatchCard(fourMatch, sent, { read }),
  },
];

describe.each(doors)("a four-ball ball saved through $name", ({ as, save }) => {
  it("CONTROL: nothing changed since it was read, so it lands", async () => {
    as();
    await given(NINE);
    const res = await save(put(NINE, 10, 5), NINE);
    expect(res.ok, res.error).toBe(true);
    expect(await ball()).toEqual(put(NINE, 10, 5));
  });

  it("an older screen: another phone's 10th and its picked-up 11th stand, and this one's 14th lands", async () => {
    as();
    const since = put(put(NINE as Cell[], 10, 5), 11, "P");
    await given(since);
    const res = await save(put(NINE, 14, 6), NINE);
    expect(res.ok, res.error).toBe(true);
    expect(await ball()).toEqual(put(since, 14, 6));
  });

  it("two scores for one hole: refused with both figures, the card as it stands comes back, nothing is written", async () => {
    as();
    const since = put(NINE, 4, 6);
    await given(since);
    const res = await save(put(put(NINE, 4, 5), 10, 3), NINE);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/hole 4 is now 6, you have 5/);
    expect(res.theirs).toEqual(since);
    expect(await ball()).toEqual(since);
    // "Keep mine": the person has now read the 6, and changes it.
    const again = await save(put(put(since, 4, 5), 10, 3), since);
    expect(again.ok, again.error).toBe(true);
    expect(await ball()).toEqual(put(put(NINE, 4, 5), 10, 3));
  });
});

/**
 * C3 (12 Dec 2026). Whole cards only, after the round. One partner holing out is enough in four-ball (Rule 23.2a), so cal
 * picked up on the 11th: seventeen scores and one pick-up is his whole card. Both of a player's own doors refused it.
 */
describe.each(doors.slice(2))("cards entered after the round, a partner who picked up, through $name", ({ as, save }) => {
  beforeAll(() => prisma.event.update({ where: { id: eventId }, data: { scoreEntryWindow: "after" } }));
  afterAll(() => prisma.event.update({ where: { id: eventId }, data: { scoreEntryWindow: "during" } }));
  const FULL: Cell[] = new Array(18).fill(4);

  it("seventeen scores and one pick-up lands, the hole has no score on it, and the answer says so", async () => {
    as();
    await given(BLANK);
    const res = (await save(put(FULL, 11, "P"), BLANK)) as { ok: boolean; error?: string; card?: Card; cells?: Cell[] };
    expect(res.ok, res.error).toBe(true);
    expect(await ball()).toEqual(put(FULL, 11, "P"));
    expect(res.cells).toEqual(put(FULL, 11, "P"));
    expect(res.card).toEqual(put(FULL, 11, null));
    // Holed after all: a 5 typed over it takes the pick-up back.
    const again = await save(put(FULL, 11, 5), put(FULL, 11, "P"));
    expect(again.ok, again.error).toBe(true);
    expect(await ball()).toEqual(put(FULL, 11, 5));
  });

  it("CONTROL: a hole with neither a score nor a pick-up is still a hole to enter", async () => {
    as();
    await given(BLANK);
    const res = await save(put(put(FULL, 11, "P"), 12, null), BLANK);
    expect(res).toMatchObject({ ok: false, error: "Enter the full round, then submit it." });
    expect(await ball()).toEqual(BLANK);
  });
});

/**
 * Written by the BUILDER, after the Principal Engineer's review of 24 Dec 2026 (C1). Refused only because another save landed
 * first is refused for now: a copy with no card on the screen goes again (`RefusalMarks.wait`).
 */
describe.each(doors)("another save lands between this one's read and its write, through $name", ({ as, save }) => {
  it("nothing is overwritten, and it says the refusal is only for now (RED before); sent again it lands", async () => {
    as();
    await given(NINE);
    const waitsOnTheRow = async () => {
      const [row] = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0 AND query LIKE 'UPDATE%TeamScorecard%'`;
      return (row?.n ?? 0) > 0;
    };
    // The other phone's 12th is written and not yet in: this save reads the row as it was, then waits to write it.
    const sent = await prisma.$transaction(
      async (tx) => {
        await tx.teamScorecard.updateMany({ where: { matchId: fourMatch, playerId: p.cal }, data: { strokes: JSON.stringify(put(NINE, 12, 4)) } });
        const out = save(put(NINE, 10, 5), NINE);
        out.catch(() => {});
        const end = Date.now() + 8_000;
        while (!(await waitsOnTheRow())) {
          if (Date.now() > end) throw new Error("the save never came to its write: this step did not run");
          await new Promise((res) => setTimeout(res, 25));
        }
        return { out };
      },
      { timeout: 15_000 },
    );
    const res = await sent.out;
    expect(res.ok).toBe(false);
    expect(res.wait, "a card the club takes in a moment reads as one it never will").toBe("moment");
    expect(await ball(), "the other phone's 12th was overwritten").toEqual(put(NINE, 12, 4));
    const again = await save(put(NINE, 10, 5), NINE);
    expect(again.ok, again.error).toBe(true);
    expect(await ball()).toEqual(put(put(NINE, 12, 4), 10, 5));
  });

  it("CONTROL. Two scores for one hole is not for now", async () => {
    as();
    await given(put(NINE, 10, 6));
    const res = await save(put(NINE, 10, 5), NINE);
    expect(res.ok).toBe(false);
    expect(res.wait).toBeUndefined();
  });
});

describe("the same cell from two screens at once", () => {
  it("one lands, the other is told: never both, never neither", async () => {
    asStaff();
    for (let i = 0; i < 10; i += 1) {
      await given(NINE);
      const both = await Promise.all([5, 6].map((v) => saveTeamScorecard(sideA, p.cal, fourMatch, put(NINE, 10, v), NO_PICKS, NINE)));
      expect(both.filter((r) => r.ok)).toHaveLength(1);
      expect((await ball())[9]).toBe(both[0].ok ? 5 : 6);
    }
  });
});

describe("a player's own singles card", () => {
  const givenSingle = async (a: Card, b: Card) => {
    await prisma.matchScorecard.deleteMany({ where: { matchId: single } });
    await prisma.match.update({ where: { id: single }, data: { holes: JSON.stringify(BLANK), scoreStatus: "pending" } });
    await prisma.matchScorecard.createMany({ data: [["A", a] as const, ["B", b] as const].map(([slot, card]) => ({ eventId, matchId: single, slot, strokes: JSON.stringify(card) })) });
  };
  const cardOf = async (slot: string) => JSON.parse((await prisma.matchScorecard.findUniqueOrThrow({ where: { matchId_slot: { matchId: single, slot } } })).strokes) as Card;

  it("the desk's hole stands when an older phone saves the next one, and one hole scored twice is put to the player", async () => {
    asPlayer("ann");
    await givenSingle(put(NINE, 4, 6), NINE);
    const next = await keepMyMatchCard(single, put(NINE, 10, 5), NINE);
    expect(next.ok, next.error).toBe(true);
    expect(await cardOf("A")).toEqual(put(put(NINE, 4, 6), 10, 5));
    const same = await keepMyMatchCard(single, put(NINE, 4, 5), NINE);
    expect(same.ok).toBe(false);
    expect(same.theirs).toEqual(put(put(NINE, 4, 6), 10, 5));
    expect(await cardOf("A")).toEqual(put(put(NINE, 4, 6), 10, 5));
  });

  it("CONTROL: a singles card takes no pick-up: refused, and nothing written", async () => {
    asPlayer("ann");
    await givenSingle(NINE, NINE);
    expect((await keepMyMatchCard(single, put(NINE as Cell[], 10, "P"), NINE)).ok).toBe(false);
    expect(await cardOf("A")).toEqual(NINE);
  });

  it("both sides' 18th in the same moment: the result is worked from both (4 against 5 wins the hole)", async () => {
    asStaff();
    const last = async () => (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: single } })).holes) as Cell[])[17];
    for (let i = 0; i < 15; i += 1) {
      await givenSingle(SEVENTEEN, SEVENTEEN);
      await Promise.all([saveMatchScorecard(single, "A", put(SEVENTEEN, 18, 4), SEVENTEEN), saveMatchScorecard(single, "B", put(SEVENTEEN, 18, 5), SEVENTEEN)]);
      expect(await last(), `go ${i + 1}`).toBe("A");
    }
  });

  it("both sides' 18th in the same moment in a four-ball", async () => {
    asStaff();
    const card = (teamId: string, playerId: string, strokes: Card) => ({ eventId, stageId: fourStage, matchId: fourMatch, teamId, playerId, strokes: JSON.stringify(strokes), pickedUp: "[]" });
    for (let i = 0; i < 15; i += 1) {
      await given(SEVENTEEN);
      // Their partners are out of every hole, so the 18th is cal's 4 against eve's 5 and nobody is still to come.
      const out = { strokes: JSON.stringify(BLANK), pickedUp: JSON.stringify(new Array(18).fill(true)) };
      await prisma.teamScorecard.createMany({
        data: [card(sideB, p.eve, SEVENTEEN), { ...card(sideA, p.dee, BLANK), ...out }, { ...card(sideB, p.fay, BLANK), ...out }],
      });
      await Promise.all([
        saveTeamScorecard(sideA, p.cal, fourMatch, put(SEVENTEEN, 18, 4), NO_PICKS, SEVENTEEN),
        saveTeamScorecard(sideB, p.eve, fourMatch, put(SEVENTEEN, 18, 5), NO_PICKS, SEVENTEEN),
      ]);
      const holes = JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: fourMatch } })).holes) as Cell[];
      expect(holes[17], `go ${i + 1}`).toBe("A");
    }
  });
});
