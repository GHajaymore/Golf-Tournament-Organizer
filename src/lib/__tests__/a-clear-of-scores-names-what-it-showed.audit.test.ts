import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";

/**
 * CLEAR SCORES EMPTIES ONLY WHAT ITS PAGE SHOWED (19 Dec 2026), on real rows.
 *
 * The button took whatever was stored when it ran. A page left open while a match was entered on another phone, or a second press
 * after the first one's answer was lost, deleted scores nobody on that page had seen, with no undo.
 *
 * Each row below reads the marks a page would be drawn with, has somebody else change one thing the clear takes, and presses: the
 * answer says the scores have changed, and every row is as it was. Beside them, what must still go through: a clear of what was
 * shown, a ticked player while another group scores, and a second press where nothing was entered since.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-clear-of-scores-names-what-it-showed.audit.test.ts
 */
const prisma = new PrismaClient();
const racer = new PrismaClient();
const TAG = "zz-clear-names-round";

const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
const redrawn = vi.hoisted(() => ({ times: 0 }));
vi.mock("next/cache", () => ({ revalidatePath: () => void (redrawn.times += 1), revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const actions = await import("@/app/actions/tournament");
const { shownNow } = await import("./clear-as-shown");
const { lockEventFirst } = await import("@/lib/services/round-cards");
const { keptUnder } = await import("@/lib/domain/entry-under");
const { readResultOnly } = await import("@/lib/domain/result-only");
const { correctionColumns } = await import("./correction-fixture");

/** The press as a browser sends it: whatever it likes, or nothing. */
const clear = actions.clearRoundScores as unknown as (stageId: string, playerIds: string[], shown?: unknown) => Promise<{ ok: boolean; cleared: number; error?: string }>;

const CHANGED = "Some scores here were saved or changed after this page was opened, so nothing was cleared. Open this page again, look at the scores, then clear them.";
const NOT_NAMED = "This page cannot say which scores it showed you, so nothing was cleared. Reload it, look at the scores, then clear them.";

type Tx = Prisma.TransactionClient;
const FULL = JSON.stringify(new Array(18).fill(4));
const BLANK = JSON.stringify(new Array(18).fill(null));
/** A result kept under a match, as the club stores one. */
const UNDER = JSON.stringify({
  by: "cards", cards: {}, over: BLANK,
  entry: { holes: FULL.replaceAll("4", '"A"'), resultOnly: "", forfeitedBy: "", absentSide: "", scoreStatus: "pending", enteredBy: "Zz Organizer", enteredById: "" },
});
const firstHole = (v: unknown) => JSON.stringify([v, ...new Array(17).fill(null)]);

let eventId = "";
let flight = "";
let position = 0;
const people: Record<string, string> = {};
const WHO = ["ann", "ben", "cal", "dot"] as const;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const name = `${TAG} weekend`;
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: org.id, name, status: "live", ...correctionColumns(name, "rounds"),
        dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}-${Date.now()}`,
        customPars: JSON.stringify(new Array(18).fill(4)),
        customYards: JSON.stringify(new Array(18).fill(400)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    })
  ).id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: session.email, name: session.name, role: "admin" } });
  flight = (await prisma.group.create({ data: { eventId, name: `${TAG} flight`, position: 0 } })).id;
  for (const [i, who] of WHO.entries()) {
    people[who] = (
      await prisma.player.create({ data: { eventId, groupId: flight, name: `${TAG} ${who}`, email: `${TAG}-${who}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 } })
    ).id;
  }
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
    await racer.$disconnect();
  }
});

/**
 * ONE ROUND HOLDING A SCORE OF EVERY KIND A CLEAR TAKES, some of it still blank: Ann has a card and Ben's is blank; a side has one
 * card and the other side none; Ann v Ben is half played off their two cards, Cal v Dot is not begun; one league meeting is settled
 * by a play-off hole. No real round is all of these at once: the action asks the tables, not the format.
 */
interface Round { stage: string; annsCard: string; bensCard: string; sideOne: string; sideTwo: string; sideCard: string; played: string; blank: string; annsMatchCard: string; playoff: string }
let r: Round;
beforeEach(async () => {
  position += 1;
  const stage = (await prisma.stage.create({ data: { eventId, position, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross" } })).id;
  const base = { eventId, stageId: stage };
  const card = async (who: string, strokes: string) => (await prisma.scorecard.create({ data: { ...base, playerId: people[who], strokes } })).id;
  const side = async (seed: number) => (await prisma.team.create({ data: { ...base, name: `${TAG} side ${position}-${seed}`, seed } })).id;
  const match = async (a: string, b: string, holes: string) =>
    (await prisma.match.create({ data: { ...base, groupId: flight, round: 1, playerAId: people[a], playerBId: people[b], teamAId: "", teamBId: "", holes } })).id;
  const [annsCard, bensCard, sideOne, sideTwo] = [await card("ann", FULL), await card("ben", BLANK), await side(1), await side(2)];
  const [played, blank] = [await match("ann", "ben", firstHole("H")), await match("cal", "dot", BLANK)];
  const matchCard = async (slot: string) => (await prisma.matchScorecard.create({ data: { eventId, matchId: played, slot, strokes: firstHole(4) } })).id;
  const annsMatchCard = await matchCard("A");
  await matchCard("B");
  r = {
    stage, annsCard, bensCard, sideOne, sideTwo, played, blank, annsMatchCard,
    sideCard: (await prisma.teamScorecard.create({ data: { ...base, teamId: sideOne, strokes: FULL } })).id,
    playoff: (await prisma.leaguePlayoffHole.create({ data: { ...base, clubLowId: "zz-low", clubHighId: "zz-high", winnerId: "zz-low", decidedBy: "Zz Organizer" } })).id,
  };
});

/** What the page of this round is drawn with now. */
const onThePage = async (): Promise<readonly string[]> => (await shownNow(eventId))[r.stage] ?? [];
/** Every score of the round, as stored. */
const stored = async (): Promise<string> => {
  const where = { stageId: r.stage };
  const orderBy = { id: "asc" } as const;
  return JSON.stringify([
    await prisma.scorecard.findMany({ where, orderBy }),
    await prisma.teamScorecard.findMany({ where, orderBy }),
    await prisma.match.findMany({ where, orderBy }),
    await prisma.matchScorecard.findMany({ where: { match: where }, orderBy }),
    await prisma.leaguePlayoffHole.findMany({ where, orderBy }),
  ]);
};

/** What somebody else does after the page was drawn: one for each thing a clear takes. */
const SINCE: Record<string, (db: PrismaClient | Tx) => Promise<unknown>> = {
  "a player's card entered": (db) => db.scorecard.create({ data: { eventId, stageId: r.stage, playerId: people.cal, strokes: firstHole(5) } }),
  "a first stroke on a card that was blank": (db) => db.scorecard.update({ where: { id: r.bensCard }, data: { strokes: firstHole(5) } }),
  "a first hole picked up on a card that was blank": (db) => db.scorecard.update({ where: { id: r.bensCard }, data: { pickUpMarks: JSON.stringify([true, ...new Array(17).fill(false)]) } }),
  "one stroke of a card corrected": (db) => db.scorecard.update({ where: { id: r.annsCard }, data: { strokes: JSON.stringify([5, ...new Array(17).fill(4)]) } }),
  "a ball picked up, the strokes as they were": (db) => db.scorecard.update({ where: { id: r.annsCard }, data: { pickUpMarks: JSON.stringify([true, ...new Array(17).fill(false)]) } }),
  "a card signed by its player": (db) => db.scorecard.update({ where: { id: r.annsCard }, data: { status: "certified", certifiedBy: "Zz Ann", certifiedAt: new Date() } }),
  "a card disputed": (db) => db.scorecard.update({ where: { id: r.annsCard }, data: { status: "disputed" } }),
  "a side's card entered": (db) => db.teamScorecard.create({ data: { eventId, stageId: r.stage, teamId: r.sideTwo, strokes: firstHole(5) } }),
  "a side's card entered, its first hole picked up": (db) => db.teamScorecard.create({ data: { eventId, stageId: r.stage, teamId: r.sideTwo, strokes: BLANK, pickedUp: JSON.stringify([true, ...new Array(17).fill(false)]) } }),
  "a side's stroke corrected": (db) => db.teamScorecard.update({ where: { id: r.sideCard }, data: { strokes: firstHole(5) } }),
  "a side's ball picked up": (db) => db.teamScorecard.update({ where: { id: r.sideCard }, data: { pickedUp: JSON.stringify([true, ...new Array(17).fill(false)]) } }),
  "a match begun": (db) => db.match.update({ where: { id: r.blank }, data: { holes: firstHole("A") } }),
  "the next hole of a match": (db) => db.match.update({ where: { id: r.played }, data: { holes: JSON.stringify(["H", "B", ...new Array(16).fill(null)]) } }),
  "a match entered again, the same holes": (db) => db.match.update({ where: { id: r.played }, data: { scoredAt: new Date() } }),
  "a Final result over the same holes": (db) => db.match.update({ where: { id: r.played }, data: { resultOnly: JSON.stringify({ only: true }) } }),
  "a concession": (db) => db.match.update({ where: { id: r.blank }, data: { forfeitedBy: people.dot } }),
  "a concession over the holes played": (db) => db.match.update({ where: { id: r.played }, data: { forfeitedBy: people.ben } }),
  "a pair gone home from a match under way": (db) => db.match.update({ where: { id: r.played }, data: { absentSide: "B" } }),
  "a pair who did not turn up": (db) => db.match.update({ where: { id: r.blank }, data: { absentSide: "both" } }),
  // Nothing the match itself shows has moved: only the result the club keeps under its scores (`Match.under`).
  "a result kept under a match's scores": (db) => db.match.update({ where: { id: r.played }, data: { under: UNDER } }),
  "a result kept under a match that shows none": (db) => db.match.update({ where: { id: r.blank }, data: { under: UNDER } }),
  "a match disputed": (db) => db.match.update({ where: { id: r.played }, data: { scoreStatus: "disputed" } }),
  "a match agreed by a player": (db) => db.match.update({ where: { id: r.played }, data: { attestedBy: JSON.stringify([people.ann]) } }),
  "a stroke on a match card": (db) => db.matchScorecard.update({ where: { id: r.annsMatchCard }, data: { strokes: JSON.stringify([4, 5, ...new Array(16).fill(null)]) } }),
  "a match card begun": (db) => db.matchScorecard.create({ data: { eventId, matchId: r.blank, slot: "A", strokes: firstHole(5) } }),
  "another league meeting settled": (db) => db.leaguePlayoffHole.create({ data: { eventId, stageId: r.stage, clubLowId: "zz-east", clubHighId: "zz-west", winnerId: "zz-east", decidedBy: "Zz Organizer" } }),
  "a play-off hole decided the other way": (db) => db.leaguePlayoffHole.update({ where: { id: r.playoff }, data: { winnerId: "zz-high" } }),
  "a play-off hole put under another meeting, its first club": (db) => db.leaguePlayoffHole.update({ where: { id: r.playoff }, data: { clubLowId: "zz-east" } }),
  "a play-off hole put under another meeting, its second club": (db) => db.leaguePlayoffHole.update({ where: { id: r.playoff }, data: { clubHighId: "zz-west" } }),
  "what was said of a play-off hole": (db) => db.leaguePlayoffHole.update({ where: { id: r.playoff }, data: { note: "zz: played again after a wrong ball" } }),
  "a play-off hole decided again, the same way": (db) => db.leaguePlayoffHole.update({ where: { id: r.playoff }, data: { decidedAt: new Date(Date.now() + 60_000) } }),
};

describe("a whole round is cleared only of the scores its page was drawn over", () => {
  it("CONTROL: nothing has changed since, so every kind of score goes", async () => {
    expect(await clear(r.stage, [], await onThePage())).toMatchObject({ ok: true, cleared: 5, playoffs: 1 });
    expect(await prisma.scorecard.count({ where: { stageId: r.stage } })).toBe(0);
    expect(await prisma.teamScorecard.count({ where: { stageId: r.stage } })).toBe(0);
    expect(await prisma.matchScorecard.count({ where: { matchId: r.played } })).toBe(0);
    expect(await prisma.leaguePlayoffHole.count({ where: { stageId: r.stage } })).toBe(0);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: r.played } })).holes).toBe(BLANK);
    expect(await onThePage(), "and the page is drawn over no score").toEqual([]);
  });

  for (const [what, since] of Object.entries(SINCE)) {
    it(`${what} since: refused in words, and every score is as it was`, async () => {
      const shown = await onThePage();
      await since(prisma);
      const before = await stored();
      expect(await clear(r.stage, [], shown)).toMatchObject({ ok: false, cleared: 0, error: CHANGED });
      expect(await stored()).toBe(before);
      // Looked at again: the page as it is drawn now clears it.
      expect(await clear(r.stage, [], await onThePage())).toMatchObject({ ok: true });
    });
  }

  it("the refusal draws the page again, so it shows what is stored now", async () => {
    const shown = await onThePage();
    await SINCE["a match begun"](prisma);
    redrawn.times = 0;
    expect(await clear(r.stage, [], shown)).toMatchObject({ ok: false, error: CHANGED });
    expect(redrawn.times).toBeGreaterThan(0);
  });

  it("pressed again after a lost answer, with nothing entered since: nothing is cleared twice, and it is not refused", async () => {
    const shown = await onThePage();
    expect(await clear(r.stage, [], shown)).toMatchObject({ ok: true });
    expect(await clear(r.stage, [], shown)).toMatchObject({ ok: true, cleared: 0 });
  });

  it("pressed again after a lost answer, the same card entered again meanwhile: that card is another card, and stays", async () => {
    const shown = await onThePage();
    expect(await clear(r.stage, [], shown)).toMatchObject({ ok: true });
    await prisma.scorecard.create({ data: { eventId, stageId: r.stage, playerId: people.ann, strokes: FULL } });
    expect(await clear(r.stage, [], shown)).toMatchObject({ ok: false, error: CHANGED });
    expect(await prisma.scorecard.count({ where: { stageId: r.stage } })).toBe(1);
  });

  it("a round nobody has scored clears as before: nothing to clear, and no refusal", async () => {
    await clear(r.stage, [], await onThePage());
    expect(await clear(r.stage, [], [])).toMatchObject({ ok: true, cleared: 0 });
  });
});

describe("ticked players: only what goes with them is asked about", () => {
  it("another group scores meanwhile: one player is still cleared, and the other group's scores stay", async () => {
    const shown = await onThePage();
    await SINCE["a match begun"](prisma);
    await SINCE["a side's card entered"](prisma);
    await SINCE["a player's card entered"](prisma);
    expect(await clear(r.stage, [people.ann], shown)).toMatchObject({ ok: true, cleared: 2 });
    expect((await prisma.match.findUniqueOrThrow({ where: { id: r.blank } })).holes).toBe(firstHole("A"));
    expect(await prisma.scorecard.count({ where: { stageId: r.stage, playerId: people.cal } })).toBe(1);
  });

  it("their own match moved on meanwhile: refused, and it stands", async () => {
    const shown = await onThePage();
    await SINCE["the next hole of a match"](prisma);
    const before = await stored();
    expect(await clear(r.stage, [people.ann], shown)).toMatchObject({ ok: false, cleared: 0, error: CHANGED });
    expect(await stored()).toBe(before);
  });

  it("a stroke on their match's card meanwhile: refused, and it stands", async () => {
    const shown = await onThePage();
    await SINCE["a stroke on a match card"](prisma);
    const before = await stored();
    expect(await clear(r.stage, [people.ben], shown)).toMatchObject({ ok: false, cleared: 0, error: CHANGED });
    expect(await stored()).toBe(before);
  });
});

describe("a press that does not name what it showed clears nothing", () => {
  it("no marks, as a page from before this rule sends, or something that is not marks", async () => {
    const shown = await onThePage();
    const before = await stored();
    for (const sent of [undefined, null, "all", {}, { length: 0 }, [null], [""], ["zz"], [...shown, 7], [shown], new Array(20_001).fill(shown[0])]) {
      expect(await clear(r.stage, [], sent), JSON.stringify(sent)?.slice(0, 60) ?? "nothing sent").toMatchObject({ ok: false, cleared: 0, error: NOT_NAMED });
    }
    expect(await stored()).toBe(before);
  });

  it("no mark at all, or another round's, over a round with scores: refused as changed", async () => {
    const before = await stored();
    const others = Object.entries(await shownNow(eventId)).flatMap(([stage, marks]) => (stage === r.stage ? [] : marks));
    for (const sent of [[], others]) expect(await clear(r.stage, [], sent)).toMatchObject({ ok: false, cleared: 0, error: CHANGED });
    expect(await stored()).toBe(before);
  });
});

/** Polls until something waits for `pid`; says so in words if nothing ever does. */
async function waitedFor(pid: number): Promise<void> {
  const until = Date.now() + 2500;
  while (Date.now() < until) {
    const [{ count }] = await prisma.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
    if (count > 0) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error("the clear never waited");
}

/** Somebody else's `write` is on its way when the clear is pressed: the clear is seen to wait, the write lands, and it is judged. */
async function pressedDuring(write: (tx: Tx) => Promise<unknown>, how: "holding the event" | "one bare write"): Promise<{ ok: boolean; cleared: number; error?: string }> {
  const shown = await onThePage();
  let pressed: Promise<{ ok: boolean; cleared: number; error?: string }> | undefined;
  await racer.$transaction(
    async (tx) => {
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid()::int AS pid`;
      if (how === "holding the event") await lockEventFirst(tx, eventId);
      else await write(tx);
      pressed = clear(r.stage, [], shown);
      await waitedFor(pid);
      if (how === "holding the event") await write(tx);
    },
    { timeout: 20_000, maxWait: 5_000 },
  );
  return await pressed!;
}

describe("a score saved while the clear is on its way is not taken", () => {
  it("CONTROL: the clear that waited, with nothing written, goes through", async () => {
    expect(await pressedDuring(async () => {}, "holding the event")).toMatchObject({ ok: true, cleared: 5 });
  });

  it("the clear waits for the event, and the match is begun meanwhile: refused", async () => {
    expect(await pressedDuring(SINCE["a match begun"], "holding the event")).toMatchObject({ ok: false, error: CHANGED });
    expect((await prisma.match.findUniqueOrThrow({ where: { id: r.blank } })).holes).toBe(firstHole("A"));
  });

  // A save on a row already there waits for no event: the clear has to hold each kind of row before it reads it.
  for (const what of ["one stroke of a card corrected", "a side's stroke corrected", "the next hole of a match", "a stroke on a match card", "a play-off hole decided the other way"]) {
    it(`${what}, not yet landed when the clear is pressed: waited for, then refused`, async () => {
      expect(await pressedDuring(SINCE[what], "one bare write")).toMatchObject({ ok: false, cleared: 0, error: CHANGED });
      const now = await stored();
      expect(now, "the score that landed is still there").toContain(r.playoff);
      expect(await prisma.scorecard.count({ where: { stageId: r.stage } })).toBe(2);
    });
  }
});

describe("what a page is drawn with", () => {
  it("a mark for each score, under its own round; none for a blank card, a match not begun, or a decision the clear keeps", async () => {
    // Ann's card, one side card, one match, its two cards, one play-off hole.
    expect(await onThePage()).toHaveLength(6);
    expect(new Set(await onThePage()).size).toBe(6);
    await prisma.leaguePlayoffHole.create({ data: { eventId, stageId: r.stage, clubLowId: "zz-n", clubHighId: "zz-s", winnerId: "zz-s", overrode: true, note: "zz: an ineligible side", decidedBy: "Zz Organizer" } });
    expect(await onThePage(), "a committee decision stays through a clear, so it is no reason to refuse one").toHaveLength(6);
  });

  it("an approved card reopened is the same score: the step the clear itself asks for does not refuse it", async () => {
    await prisma.scorecard.update({ where: { id: r.annsCard }, data: { status: "approved", certifiedBy: "Zz Ann", approvedBy: "Zz Organizer" } });
    const shown = await onThePage();
    expect((await clear(r.stage, [], shown)).error).toContain("Reopen it first");
    await prisma.scorecard.update({ where: { id: r.annsCard }, data: { status: "entered" } });
    expect(await clear(r.stage, [], shown)).toMatchObject({ ok: true });
  });
});

/**
 * A RESULT TYPED OVER IS KEPT ON ITS MATCH, AND A CLEAR ENDS IT (review of 20 Dec 2026, correction 1). 2&1 is entered and a score goes
 * over it: the club keeps 2&1 to put it back when the score comes off (`domain/entry-under.ts`). The match may then look as it did
 * before 2&1 was ever entered, so a clear would take a result nobody on its page had seen. All of it through the doors people press.
 */
describe("a result kept under a match's scores", () => {
  type Card = (number | null)[];
  const NO_CARD: Card = new Array<number | null>(18).fill(null);
  const one = (n: number): Card => [n, ...NO_CARD.slice(1)];
  let round = { stage: "", match: "" };
  const row = () => prisma.match.findUniqueOrThrow({ where: { id: round.match } });
  const kept = async () => keptUnder(await row());
  const lines = () => prisma.auditLog.findMany({ where: { eventId, action: "clear-round-scores" }, select: { detail: true } });
  const shownHere = async () => (await shownNow(eventId))[round.stage] ?? [];

  /** One side's card saved at the desk, naming the match as it stands there. */
  async function types(slot: "A" | "B", card: Card, read: Card) {
    const holes = JSON.parse((await row()).holes);
    expect(await actions.saveMatchScorecard(round.match, slot, card, read, undefined, [holes]), `CONTROL: side ${slot}'s card was saved`).toMatchObject({ ok: true });
  }
  async function entersTwoAndOne() {
    const holes = JSON.parse((await row()).holes);
    expect(await actions.applyMatchResult(round.match, "A", "2&1", null, [holes]), "CONTROL: 2&1 was taken").toMatchObject({ ok: true });
    expect(readResultOnly(await row()), "CONTROL: it stands as a result").not.toBeNull();
  }

  beforeEach(async () => {
    position += 1;
    const stage = await prisma.stage.create({
      data: { eventId, position, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", lineupPublished: true },
    });
    const match = await prisma.match.create({
      data: { eventId, stageId: stage.id, groupId: flight, round: 1, playerAId: people.cal, playerBId: people.dot, teamAId: "", teamBId: "", holes: BLANK },
    });
    round = { stage: stage.id, match: match.id };
  });

  it("entered since the page was opened, under the same strokes: every score looks as it did, and nothing is cleared", async () => {
    await types("A", one(4), NO_CARD);
    await types("B", one(5), NO_CARD);
    /** All the page can show of the match: its own columns, and its two cards. */
    const looks = async () => {
      const { holes, resultOnly, forfeitedBy, absentSide, scoreStatus, attestedBy, scoredAt } = await row();
      const cards = await prisma.matchScorecard.findMany({ where: { matchId: round.match }, orderBy: { slot: "asc" }, select: { id: true, strokes: true } });
      return JSON.stringify([holes, resultOnly, forfeitedBy, absentSide, scoreStatus, attestedBy, scoredAt, cards]);
    };
    const [shown, before] = [await shownHere(), await looks()];

    // Another phone: the strokes come off, 2&1 goes in, and the same strokes are typed again.
    await types("A", NO_CARD, one(4));
    await types("B", NO_CARD, one(5));
    await entersTwoAndOne();
    await types("A", one(4), NO_CARD);
    await types("B", one(5), NO_CARD);
    expect(await looks(), "CONTROL: nothing that can be seen has changed").toBe(before);
    const under = (await kept())?.entry.resultOnly;
    expect(under, "CONTROL: 2&1 is kept under them").toBeTruthy();

    for (const who of [[], [people.cal]]) expect(await clear(round.stage, who, shown)).toMatchObject({ ok: false, cleared: 0, error: CHANGED });
    expect(await looks()).toBe(before);
    expect((await kept())?.entry.resultOnly, "2&1 is kept still").toBe(under);
  });

  it("cleared by a page that showed it: it goes, it is counted and on the record, and a score typed and taken off does not bring it back", async () => {
    await entersTwoAndOne();
    await types("A", one(4), NO_CARD);
    const typed = await row();
    expect({ holes: typed.holes, status: typed.scoreStatus }, "CONTROL: one side's stroke decides no hole, so the match shows nothing").toEqual({ holes: BLANK, status: "pending" });
    expect(keptUnder(typed), "CONTROL: 2&1 is kept under it").not.toBeNull();

    await prisma.auditLog.deleteMany({ where: { eventId, action: "clear-round-scores" } });
    expect(await clear(round.stage, [], await shownHere())).toMatchObject({ ok: true, cleared: 1 });
    expect((await row()).under).toBe("");
    expect(await lines()).toEqual([{ detail: expect.stringContaining("0 player cards, 0 side cards, 1 match") }]);

    await types("A", one(4), NO_CARD);
    await types("A", NO_CARD, one(4));
    const after = await row();
    expect({ holes: after.holes, resultOnly: after.resultOnly, under: after.under }).toEqual({ holes: BLANK, resultOnly: "", under: "" });
  });

  it("a pair recorded as not there, and no other score: cleared, counted, and on the record (correction 2)", async () => {
    await prisma.match.update({ where: { id: round.match }, data: { absentSide: "both" } });
    const was = (await lines()).length;
    expect(await clear(round.stage, [], await shownHere())).toMatchObject({ ok: true, cleared: 1 });
    expect((await row()).absentSide).toBe("");
    expect(await lines()).toHaveLength(was + 1);
  });

  it("CONTROL: a match with nothing on it is not counted, and leaves no line", async () => {
    const was = (await lines()).length;
    expect(await clear(round.stage, [], await shownHere())).toMatchObject({ ok: true, cleared: 0 });
    expect(await lines()).toHaveLength(was);
  });
});
