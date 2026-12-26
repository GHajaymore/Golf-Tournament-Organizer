import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from "vitest";

/**
 * TWO PHONES ON ONE MATCH, ON REAL ROWS (C2, 12 Dec 2026).
 *
 * 1. A MATCH KEPT BY TAPPING WHO WON EACH HOLE. Anybody in it may tap, so two phones hold it at once. Each sent every hole it
 *    had, and the older phone's blanks wiped what the other had tapped since. By hand: the hole only one phone gave a result
 *    has that result, whoever saves last; a hole the two gave different results is for the two sides to agree (Rule 3.2d),
 *    so nothing is written and the person is asked.
 *
 * 2. A MATCH WORKED FROM BOTH CARDS, WITH THE OTHER SIDE'S 18TH LANDING WHILE IT IS BEING WORKED. Level handicaps: seventeen
 *    halves, then 4 against 5 wins the 18th for side A (Rule 3.2c(1)). The two saves were raced fifteen times in
 *    `a-stale-team-card-overwrites-nothing.audit.test.ts`, and the race never fell the wrong way, so that test stayed green
 *    with its fix taken out. Here the other side's WHOLE save is made to land between this one's read of the cards and its
 *    write of the result, so the stale result is always written last unless the match is worked again.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/two-phones-one-match.audit.test.ts
 */

/** Run once, just before the app writes a match row it does not hold (`lands-in-between.ts`): the other phone's save, start to finish. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { keptWithTheCard, landsFreely } = await import("./lands-in-between");
  const first = async (data: object) => {
    const run = meanwhile.run;
    if (!run || keptWithTheCard(data)) return;
    meanwhile.run = null;
    await landsFreely(run);
    meanwhile.ran += 1;
  };
  return {
    prisma: new Client().$extends({
      query: {
        match: {
          async update({ args, query }) {
            await first(args.data);
            return query(args);
          },
          async updateMany({ args, query }) {
            await first(args.data);
            return query(args);
          },
        },
      },
    }),
  };
});

const TAG = "ZZ-AUDIT-TWOPHONES";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const session = { email: at("sec"), name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { prisma } = await import("@/lib/db");
const { keepMyMatchHoles, saveMatchScorecard, saveTeamScorecard } = await import("@/app/actions/tournament");
const { savePlayMatchHoles } = await import("@/app/actions/play");
const { MATCH_CHANGED_ELSEWHERE, SIGNED_OFF_MATCH_REFUSAL } = await import("@/lib/domain/pending-card");
const { marginToHoles } = await import("@/lib/domain/match");
const { NO_NINES, resultOnlyColumn, workedFromCardsColumn } = await import("@/lib/domain/result-only");

type Won = "A" | "B" | "H" | null;
type Card = (number | null)[];
const NONE: Won[] = new Array(18).fill(null);
const won = (...first: Won[]): Won[] => NONE.map((_, i) => first[i] ?? null);
const SEVENTEEN: Card = new Array(18).fill(null).map((_, i) => (i < 17 ? 4 : null));
const eighteenth = (v: number): Card => [...SEVENTEEN.slice(0, 17), v];
const NO_PICKS = new Array(18).fill(false);

let eventId = "";
let groupId = "";
let tapStage = "";
let tapMatch = "";
let cardMatch = "";
let fourStage = "";
let fourMatch = "";
let sideA = "";
let sideB = "";
const p: Record<string, string> = {};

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
  groupId = (await prisma.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  for (const [i, who] of ["ann", "bea", "cal", "dee", "eve", "fay"].entries()) {
    p[who] = (await prisma.player.create({ data: { eventId, groupId, name: `${TAG} ${who}`, email: at(who), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
    await prisma.account.create({ data: { eventId, email: at(who), name: who, role: "player" } });
  }
  const singles = async (position: number, data: Record<string, unknown>) => {
    const stage = await prisma.stage.create({
      data: { eventId, position, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", lineupPublished: true, ...data },
    });
    const match = await prisma.match.create({
      data: { eventId, stageId: stage.id, groupId, round: 1, playerAId: p.ann, playerBId: p.bea, holes: JSON.stringify(NONE) },
    });
    return { stageId: stage.id, matchId: match.id };
  };
  ({ stageId: tapStage, matchId: tapMatch } = await singles(0, {}));
  ({ matchId: cardMatch } = await singles(1, { scoreInput: "gross-cards" }));
  fourStage = (
    await prisma.stage.create({ data: { eventId, position: 2, type: "Team Session", format: "Four-Ball", holes: 18, scoringBasis: "gross", matchKeptBy: "cards", lineupPublished: true } })
  ).id;
  const carrier = await prisma.group.create({ data: { eventId, name: "Four-Ball", position: 1, stageId: fourStage, isCarrier: true } });
  const side = async (name: string, members: string[]) =>
    (await prisma.team.create({ data: { eventId, stageId: fourStage, name, clubGroupId: groupId, members: { create: members.map((playerId, position) => ({ playerId, position })) } } })).id;
  sideA = await side(`${TAG} blues`, [p.cal, p.dee]);
  sideB = await side(`${TAG} whites`, [p.eve, p.fay]);
  fourMatch = (
    await prisma.match.create({
      data: { eventId, stageId: fourStage, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: sideA, teamBId: sideB, holes: JSON.stringify(NONE) },
    })
  ).id;
}, 120_000);

beforeEach(() => {
  meanwhile.run = null;
  meanwhile.ran = 0;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const asPlayer = (who: string) => void Object.assign(session, { email: at(who), role: "player", viewRole: "player" });
const withCode = (who: string) => void (play = { eventId, stageId: tapStage, playerId: p[who], playerName: `${TAG} ${who}`, roundLabel: "Round 1" });

async function clubHolds(holes: Won[], scoreStatus = "pending", resultOnly = "") {
  await prisma.match.update({ where: { id: tapMatch }, data: { holes: JSON.stringify(holes), resultOnly, scoreStatus, enteredBy: "", enteredById: "" } });
}
const tapRow = () => prisma.match.findUniqueOrThrow({ where: { id: tapMatch } });
const tapped = async () => JSON.parse((await tapRow()).holes) as Won[];

type Door = { name: string; as: (who: string) => void; save: (sent: Won[], read: Won[]) => Promise<{ ok: boolean; error?: string; holes?: Won[]; replaced?: Won[] }>; older: (sent: Won[]) => Promise<{ ok: boolean; error?: string }> };
const doors: Door[] = [
  { name: "the round code", as: withCode, save: (sent, read) => savePlayMatchHoles(tapMatch, sent, { readHoles: read }), older: (sent) => savePlayMatchHoles(tapMatch, sent) },
  { name: "the player app", as: asPlayer, save: (sent, read) => keepMyMatchHoles(tapMatch, sent, read), older: (sent) => keepMyMatchHoles(tapMatch, sent) },
];

describe.each(doors)("a match kept by tapping, through $name", ({ as, save }) => {
  beforeEach(() => as("ann"));

  it("CONTROL: nothing tapped since it was read, so the tap lands, and the row says who tapped it", async () => {
    await clubHolds(won("A"));
    expect(await save(won("A", "B"), won("A"))).toMatchObject({ ok: true, holes: won("A", "B") });
    expect(await tapped()).toEqual(won("A", "B"));
    expect(await tapRow()).toMatchObject({ scoreStatus: "pending", enteredById: p.ann });
  });

  it("an older phone: the other phone's 2nd and 3rd stand, this one's 4th lands, and the match comes back whole", async () => {
    await clubHolds(won("A", "B", "H"));
    expect(await save(won("A", null, null, "A"), won("A"))).toMatchObject({ ok: true, holes: won("A", "B", "H", "A") });
    expect(await tapped()).toEqual(won("A", "B", "H", "A"));
  });

  it("a result taken back is taken back, and nothing else with it", async () => {
    await clubHolds(won("A", "B", "H"));
    expect((await save(won("A", null), won("A", "B"))).ok).toBe(true);
    expect(await tapped()).toEqual(won("A", null, "H"));
  });

  it("two results for one hole: refused naming the hole, nothing written, the match as it stands comes back; then Keep mine", async () => {
    const since = won("A", "B", "H");
    await clubHolds(since);
    const res = await save(won("A", "A", null, "B"), won("A"));
    expect(res).toMatchObject({ ok: false, holes: since });
    expect(res.error).toContain("Hole 2 was given a different result somewhere else. Nothing was overwritten");
    expect(await tapped()).toEqual(since);
    expect(await save(won("A", "A", "H", "B"), since)).toMatchObject({ ok: true });
    expect(await tapped()).toEqual(won("A", "A", "H", "B"));
  });

  it("the other phone's tap lands between this one's read and its write: worked again, and both stand", async () => {
    await clubHolds(won("A"));
    meanwhile.run = () => prisma.$executeRaw`UPDATE "Match" SET "holes" = ${JSON.stringify(won("A", "B"))} WHERE "id" = ${tapMatch}`;
    expect(await save(won("A", null, "H"), won("A"))).toMatchObject({ ok: true, holes: won("A", "B", "H") });
    expect(meanwhile.ran, "the other tap never landed: this step did not run").toBe(1);
    expect(await tapped()).toEqual(won("A", "B", "H"));
  });

  it("signed off: a tap that would change it is refused and it stays signed off; a tap it already holds writes nothing", async () => {
    const over = won("A", "A");
    await clubHolds(over, "confirmed");
    expect(await save(won("B"), NONE)).toMatchObject({ ok: false });
    expect((await save(won("A", "A", "B"), over)).error).toBe(SIGNED_OFF_MATCH_REFUSAL);
    expect(await tapRow()).toMatchObject({ scoreStatus: "confirmed", holes: JSON.stringify(over) });
  });

  /**
   * The two stroke cards finished it: side A won the first ten, ten up with eight to play, 10&8 (Rule 3.2a(3)). This phone had
   * read nine. Nobody entered a Final result, so it is never told that somebody did: the 10th it agrees on is there already,
   * and the 10th it has the other way is the one hole the two sides have to agree (Rule 3.2d).
   */
  it("a match its cards have finished since: the same 10th is already there, another is asked about by its hole", async () => {
    const nine = won(...new Array<Won>(9).fill("A"));
    const ten = won(...new Array<Won>(10).fill("A"));
    const finished = { holes: JSON.stringify(ten), resultOnly: workedFromCardsColumn(ten) };
    await clubHolds(ten, "pending", finished.resultOnly);
    expect(await save(ten, nine)).toMatchObject({ ok: true, holes: ten });
    expect(await tapRow()).toMatchObject(finished);

    const res = await save(won(...new Array<Won>(9).fill("A"), "B"), nine);
    expect(res).toMatchObject({ ok: false, holes: ten });
    expect(res.error).toContain("Hole 10 was given a different result somewhere else. Nothing was overwritten");
    expect(await tapRow()).toMatchObject(finished);
  });

  it("a read that is not a match is refused, and nothing is written", async () => {
    await clubHolds(won("A"));
    for (const read of ["A", [1, 2], [["A"]]] as unknown[]) {
      expect((await save(won("A", "B"), read as Won[])).ok, JSON.stringify(read)).toBe(false);
    }
    expect(await tapped()).toEqual(won("A"));
  });
});

/**
 * A PHONE STILL SHOWS A FINAL RESULT THAT ANOTHER PHONE HAS PUT HOLES OVER (19 Dec 2026). Its card is blank, and 3&2 is written
 * out as thirteen halves and three wins, so against that read every hole it never tapped is a hole taken off: where the club held
 * what the result had there, the blank was written. By hand: nothing is written, and the match as it stands comes back.
 */
describe.each(doors)("a Final result this phone read, with another phone's holes there since, through $name", ({ as, save, older }) => {
  const RESULT = marginToHoles("A", "3&2", 18) as Won[];
  const THEIRS = won(null, null, "H");
  const one = (hole: number, v: Won) => NONE.map((_, i) => (i === hole - 1 ? v : null));
  const markOf = (card: Won[]) => resultOnlyColumn(card, NO_NINES);
  const clubHas = async (holes: Won[], resultOnly: string) => {
    await clubHolds(holes);
    await prisma.match.update({ where: { id: tapMatch }, data: { resultOnly } });
  };
  beforeEach(() => as("ann"));
  afterEach(async () => void (await prisma.match.update({ where: { id: tapMatch }, data: { resultOnly: "" } })));

  const MARKS: Array<[string, string]> = [
    ["the result it read", markOf(RESULT)],
    ["another result typed after it", markOf(marginToHoles("B", "1 UP", 18) as Won[])],
    ["no result any more", ""],
  ];
  const TAPS: Array<[string, Won[]]> = [
    ["a hole given what the result had there", one(14, "A")],
    ["the hole they halved, won here", one(3, "B")],
    ["a hole nobody has", one(1, "B")],
  ];
  it.each(MARKS.flatMap(([was, mark]) => TAPS.map(([what, sent]) => [what, was, sent, mark] as const)))(
    "%s, over %s: nothing is written, and the match as it stands comes back",
    async (_what, _was, sent, mark) => {
      expect([RESULT[2], RESULT[13]], "CONTROL: 3&2 is written out with the 3rd halved and the 14th won by A").toEqual(["H", "A"]);
      await clubHas(THEIRS, mark);
      expect(await save(sent, RESULT)).toEqual({ ok: false, error: MATCH_CHANGED_ELSEWHERE, replaced: THEIRS, writeNo: expect.any(Number) });
      expect(await tapRow()).toMatchObject({ holes: JSON.stringify(THEIRS), enteredById: "", resultOnly: mark });
      // And the phone goes on from that match: its own tap goes in, and theirs stays.
      const both = THEIRS.map((h, i) => sent[i] ?? h);
      expect(await save(both, THEIRS)).toMatchObject({ ok: true, holes: both });
      expect(await tapped()).toEqual(both);
    },
  );

  it("CONTROL: its own tap, landed with its answer lost and sent again: taken, and nothing is written", async () => {
    await clubHas(one(14, "A"), markOf(RESULT));
    expect(await save(one(14, "A"), RESULT)).toMatchObject({ ok: true, holes: one(14, "A") });
    expect(await tapRow()).toMatchObject({ holes: JSON.stringify(one(14, "A")), enteredById: "" });
  });

  it("CONTROL: the result still stands, so the first tap replaces it whole", async () => {
    await clubHas(RESULT, markOf(RESULT));
    expect(await save(one(1, "B"), RESULT)).toMatchObject({ ok: true, holes: one(1, "B") });
    expect(await tapped()).toEqual(one(1, "B"));
  });

  it("an older page that does not say what it read: a card without their hole is refused in words, and one that has it is taken", async () => {
    await clubHas(THEIRS, markOf(RESULT));
    expect(await older(one(1, "B"))).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
    expect(await tapped()).toEqual(THEIRS);
    expect(await older(won("B", null, "H"))).toMatchObject({ ok: true });
    expect(await tapped()).toEqual(won("B", null, "H"));
  });
});

describe("the two phones in the same moment, one by code and one signed in", () => {
  it("both taps stand, every time", async () => {
    withCode("ann");
    asPlayer("bea");
    for (let i = 0; i < 10; i += 1) {
      await clubHolds(won("A"));
      const both = await Promise.all([
        savePlayMatchHoles(tapMatch, won("A", "B"), { readHoles: won("A") }),
        keepMyMatchHoles(tapMatch, won("A", null, "H"), won("A")),
      ]);
      expect(both.map((r) => r.ok), JSON.stringify(both)).toEqual([true, true]);
      expect(await tapped(), `go ${i + 1}`).toEqual(won("A", "B", "H"));
    }
  });
});

describe("both sides save the 18th at once, the other side's landing while this one's is being worked", () => {
  beforeEach(() => void Object.assign(session, { email: at("sec"), role: "admin", viewRole: "admin" }));
  const last = async (id: string) => (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id } })).holes) as Won[])[17];

  it("singles: A's 4 against B's 5 is in the result, whichever is written last", async () => {
    await prisma.matchScorecard.deleteMany({ where: { matchId: cardMatch } });
    await prisma.matchScorecard.createMany({ data: ["A", "B"].map((slot) => ({ eventId, matchId: cardMatch, slot, strokes: JSON.stringify(SEVENTEEN) })) });
    meanwhile.run = () => saveMatchScorecard(cardMatch, "B", eighteenth(5), SEVENTEEN);
    const res = await saveMatchScorecard(cardMatch, "A", eighteenth(4), SEVENTEEN);
    expect(res.ok, res.ok ? "" : res.error).toBe(true);
    expect(meanwhile.ran, "the other side's save never ran in between").toBe(1);
    expect(await last(cardMatch)).toBe("A");
  });

  it("four-ball, their partners out of every hole: the same", async () => {
    const card = (teamId: string, playerId: string, strokes: Card, out = false) => ({
      eventId, stageId: fourStage, matchId: fourMatch, teamId, playerId, strokes: JSON.stringify(out ? new Array(18).fill(null) : strokes), pickedUp: out ? JSON.stringify(new Array(18).fill(true)) : "[]",
    });
    await prisma.teamScorecard.createMany({
      data: [card(sideA, p.cal, SEVENTEEN), card(sideA, p.dee, SEVENTEEN, true), card(sideB, p.eve, SEVENTEEN), card(sideB, p.fay, SEVENTEEN, true)],
    });
    meanwhile.run = () => saveTeamScorecard(sideB, p.eve, fourMatch, eighteenth(5), NO_PICKS, SEVENTEEN);
    const res = await saveTeamScorecard(sideA, p.cal, fourMatch, eighteenth(4), NO_PICKS, SEVENTEEN);
    expect(res.ok, res.ok ? "" : res.error).toBe(true);
    expect(meanwhile.ran, "the other side's save never ran in between").toBe(1);
    expect(await last(fourMatch)).toBe("A");
  });
});
