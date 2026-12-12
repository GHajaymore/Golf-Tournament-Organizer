import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * GPL ROW 16 — WHICH FORMATS' APPROVED CARDS FEED A MEMBER'S CLUB HANDICAP RECORD.
 *
 * `memberHandicapRecord` rebuilds a member's record from every APPROVED `Scorecard` of their entries
 * in the club's tournaments. This file asks the real record, through the real doors (`saveScorecard`,
 * `approveScorecard`), what each format and standing does.
 *
 * It began as a probe (#1657) that only RECORDED what each format did: all sixteen fed the record,
 * a scramble included. The Golf Pro re-ruled from the Rules of Handicapping (2.1a, 2.1b(i), 3.1b,
 * 3.2b, 3.3), and the recorded cells are now assertions of that ruling, written here as the ruling's
 * own table (`RULED`), never read from the code:
 *
 *   - only Stroke Play, Stableford and Modified Stableford feed; the other thirteen are counted out
 *     as "format" (cardsFound still counts them, so "4 found, 3 count" adds up);
 *   - a disqualified entry's card is counted out as "standing"; a withdrawn entry's card feeds;
 *   - a blank on a Stableford card is net double bogey (3.6 here, not the 0.9 net par gave);
 *     a blank on a Stroke Play card refuses the card ("incomplete").
 *
 * The rule itself is `feedsClubHandicap` (`domain/handicap-feed.ts`). Formats an association may also
 * accept (match play, four-ball individual scores) are left out on purpose; Golf Pro to verify after
 * launch.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/which-rounds-feed-a-handicap.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { saveScorecard, approveScorecard } from "@/app/actions/tournament";
import { disqualifyPlayer, reinstatePlayer } from "@/app/actions/disqualify";
import { acceptClubHandicap } from "@/app/actions/roster";
import { memberHandicapRecord } from "@/lib/services/handicap-record";
import { GOLF_FORMATS, FORMAT_NAMES } from "@/lib/formats";
import { isStablefordRound } from "@/lib/domain/week-basis";

const prisma = new PrismaClient();
const TAG = "zz-row16fix-feed";

/** The Golf Pro's ruling, as a table: the three formats that feed. Every other format does not. */
const RULED_FEEDING = ["Stroke Play", "Stableford", "Modified Stableford"];
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();

/** Par 72: 36 out, 36 in. Stroke index 1..18 in order, so hole 4 is index 4 (one stroke at 19). */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5];
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const AT_PAR = [...PARS];

let organizationId = "";
let courseId = "";
let ratedTee = "";
let unratedTee = "";
let userId = "";
let baseEventId = "";
const baseStages: string[] = [];
let seq = 0;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeEvent(label: string, defaultTeeId: string) {
  const event = await prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} ${label}`,
      status: "live",
      shape: "series",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${label}-${process.pid}-${++seq}`.slice(0, 60),
      courseId,
      defaultTeeId,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
    },
    select: { id: true },
  });
  await prisma.account.create({ data: { eventId: event.id, email: at("organizer"), name: "Oona", role: "admin" } });
  return event.id;
}

async function makeStage(eventId: string, format: string, position: number, holes = 18, scoringBasis = "gross") {
  return (
    await prisma.stage.create({
      data: {
        eventId,
        position,
        type: "Stroke Play Round",
        format,
        holes,
        nine: holes === 9 ? "front" : "full",
        scoringBasis,
        courseId,
      },
      select: { id: true },
    })
  ).id;
}

let playerSeq = 0;
async function enter(eventId: string, memberId: string, status = "confirmed") {
  playerSeq += 1;
  return (
    await prisma.player.create({
      data: {
        eventId,
        memberId,
        name: `${TAG} Wren ${playerSeq}`,
        email: at(`wren${playerSeq}`),
        handicap: 18,
        handicapType: "18",
        status,
        seed: playerSeq,
      },
      select: { id: true },
    })
  ).id;
}

async function card(eventId: string, stageId: string, playerId: string, strokes: (number | null)[], status: string) {
  await prisma.scorecard.create({
    data: { eventId, stageId, playerId, strokes: JSON.stringify(strokes), status },
  });
}

/** A member with the three approved Stroke Play cards of case 1 already on file. */
async function memberWithThree(label: string) {
  const member = await prisma.member.create({
    data: { organizationId, name: `${TAG} ${label}`, handicap: 18, handicapSource: "manual" },
    select: { id: true },
  });
  const playerId = await enter(baseEventId, member.id);
  for (const stageId of baseStages) await card(baseEventId, stageId, playerId, AT_PAR, "approved");
  return member.id;
}

/** Sign the organizer in on `eventId` and run the real doors. */
async function onEvent(eventId: string) {
  jar.clear();
  await createSession(userId);
  await setActiveEvent(eventId);
}

const record = async (memberId: string) => {
  const r = await memberHandicapRecord(organizationId, memberId);
  expect(r, "the member exists").not.toBeNull();
  return r!;
};

/** One round of `format` for `memberId`, one full par card put through the real save and approve doors. */
async function throughTheDoors(
  memberId: string,
  format: string,
  strokes: (number | null)[] = AT_PAR,
  holes = 18,
  teeId = ratedTee,
) {
  const eventId = await makeEvent(`${format}-${++seq}`, teeId);
  await prisma.event.update({ where: { id: eventId }, data: { format } });
  const stageId = await makeStage(eventId, format, 0, holes);
  const playerId = await enter(eventId, memberId);
  await onEvent(eventId);
  let saved = "saved";
  try {
    const r = await saveScorecard(stageId, playerId, strokes);
    if (!r.ok) saved = "refused (conflict)";
  } catch (e) {
    saved = `refused: ${(e as Error).message}`;
  }
  let approved = "approved";
  const row = await prisma.scorecard.findFirst({ where: { stageId, playerId } });
  if (!row) approved = "no card to approve";
  else {
    try {
      const r = await approveScorecard(stageId, playerId);
      if (!r.ok) approved = `refused: ${r.error}`;
    } catch (e) {
      approved = `refused: ${(e as Error).message}`;
    }
  }
  const after = await prisma.scorecard.findFirst({ where: { stageId, playerId }, select: { status: true } });
  return { eventId, stageId, playerId, saved, approved, cardStatus: after?.status ?? "none" };
}

beforeAll(async () => {
  await scrub();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
  courseId = (
    await prisma.course.create({
      data: {
        organizationId,
        name: `${TAG} course`,
        city: "",
        pars: JSON.stringify(PARS),
        yards: JSON.stringify(new Array(18).fill(400)),
        strokeIndex: JSON.stringify(SI),
      },
      select: { id: true },
    })
  ).id;
  // Course Rating 71.0, Slope 125, par 72 (the Golf Pro's fixture); and a tee the club never rated.
  ratedTee = (await prisma.tee.create({ data: { courseId, name: "White", courseRating: 71.0, slopeRating: 125, par: 72 }, select: { id: true } })).id;
  unratedTee = (await prisma.tee.create({ data: { courseId, name: "Unrated", courseRating: 0, slopeRating: 0, par: 72 }, select: { id: true } })).id;
  userId = (await prisma.user.create({ data: { email: at("organizer"), name: "Oona", password: "x", emailVerifiedAt: new Date() }, select: { id: true } })).id;

  baseEventId = await makeEvent("base", ratedTee);
  await prisma.event.update({ where: { id: baseEventId }, data: { format: "Stroke Play" } });
  for (let i = 0; i < 3; i++) baseStages.push(await makeStage(baseEventId, "Stroke Play", i));
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("case 1: the control — three approved Stroke Play cards", () => {
  it("are three cards found, three differentials and a suggestion", async () => {
    const r = await record(await memberWithThree("c1"));
    expect(r.cardsFound).toBe(3);
    expect(r.differentials).toHaveLength(3);
    expect(r.suggestion, "three scores are the minimum").not.toBeNull();
    // Rule 5.1 by hand: 113/125 x (72 - 71.0) = 0.904, one decimal.
    expect(r.differentials).toEqual([0.9, 0.9, 0.9]);
  });
});

describe("case 2: only an approved card counts", () => {
  for (const status of ["entered", "certified", "disputed"]) {
    it(`a fourth Stroke Play card on "${status}" adds nothing`, async () => {
      const memberId = await memberWithThree(`c2-${status}`);
      const eventId = await makeEvent(`status-${status}`, ratedTee);
      const stageId = await makeStage(eventId, "Stroke Play", 0);
      await card(eventId, stageId, await enter(eventId, memberId), AT_PAR, status);
      const r = await record(memberId);
      expect(r.differentials).toHaveLength(3);
      expect(r.cardsFound, "cards found is approved cards only").toBe(3);
    });
  }
});

describe("case 3: Stroke Play, Stableford and Modified Stableford feed", () => {
  // Rules of Handicapping 2.1a: individual 18-hole stroke play and 18-hole Stableford are mandatory
  // selections. Modified Stableford is the same individual gross card on another points table (the
  // Golf Pro's ruling: the app's default, the club's own handicap).
  for (const format of RULED_FEEDING) {
    it(`one approved ${format} card, through the real doors, makes four differentials`, async () => {
      const memberId = await memberWithThree(`c3-${format}`);
      const door = await throughTheDoors(memberId, format);
      expect(door.cardStatus, `${format} card saved and approved`).toBe("approved");
      const r = await record(memberId);
      expect(r.differentials).toHaveLength(4);
      expect(r.cardsFound).toBe(4);
      expect(r.skipped.format).toBe(0);
    });
  }
});

describe("cases 4 to 6: every other format is counted out as 'format', and the card is still a result", () => {
  const rest = GOLF_FORMATS.filter((f) => !RULED_FEEDING.includes(f.name));
  it("enumerates them from GOLF_FORMATS, never a typed list: thirteen", () => {
    expect(rest).toHaveLength(13);
  });
  for (const f of rest) {
    it(`${f.name}: the card is saved and approved, and adds no differential`, async () => {
      const memberId = await memberWithThree(`c4-${f.name}`);
      const door = await throughTheDoors(memberId, f.name);
      // Not at the doors: a four-ball or scramble card is still a result (the Golf Pro's ruling).
      expect(door.cardStatus, `${f.name}: the save and approve doors still take the card`).toBe("approved");
      const r = await record(memberId);
      expect(r.differentials, `${f.name} must not feed the record`).toHaveLength(3);
      expect(r.skipped.format).toBe(1);
      expect(r.cardsFound, "found, and said as not counted").toBe(4);
    });
  }
});

describe("enumeration guard", () => {
  it("every format in GOLF_FORMATS is ruled; a new format fails here until it is", () => {
    const covered = [...RULED_FEEDING, ...GOLF_FORMATS.filter((f) => !RULED_FEEDING.includes(f.name)).map((f) => f.name)].sort();
    expect(covered).toEqual([...FORMAT_NAMES].sort());
    expect(RULED_FEEDING.every((n) => FORMAT_NAMES.includes(n)), "the three ruled names are real formats").toBe(true);
    // The ruling named 16 entries. A 17th is a format nobody has said whether it feeds.
    expect(FORMAT_NAMES, "17th format: ask the Golf Pro whether it feeds a handicap").toHaveLength(16);
  });
});

describe("case 7: the scramble that hurts", () => {
  it("a scramble side's 62 puts no -8.1 on the member's record and leaves the suggestion as it was", async () => {
    // By hand, Rule 5.1: (113 / 125) x (62 - 71.0) = -8.136, so -8.1 had it fed. The record takes the
    // LOWEST differentials, so one such card would have set the suggestion.
    const control = await record(await memberWithThree("c7-control"));
    const memberId = await memberWithThree("c7");
    // Ten birdies: 72 - 10 = 62.
    const sixtyTwo = AT_PAR.map((p, i) => (i < 10 ? p - 1 : p));
    expect(sixtyTwo.reduce((a, b) => a + b, 0)).toBe(62);
    await throughTheDoors(memberId, "Scramble", sixtyTwo);
    const r = await record(memberId);
    expect(r.differentials).not.toContain(-8.1);
    expect(r.differentials).toEqual([0.9, 0.9, 0.9]);
    expect(r.suggestion).toEqual(control.suggestion);
    expect(r.skipped.format).toBe(1);
  });

  it("and accepting it, the one write, stores the three cards' figure: plus 1.1, never a figure off the scramble", async () => {
    // Rule 5.2a, three scores: the lowest less 2.0. 0.9 - 2.0 = -1.1 (plus 1.1). Four with the scramble's
    // -8.136 would have been -8.1 - 1.0 = -9.1.
    const memberId = await memberWithThree("c7-accept");
    const sixtyTwo = AT_PAR.map((p, i) => (i < 10 ? p - 1 : p));
    await throughTheDoors(memberId, "Scramble", sixtyTwo);
    // And as an 18-hole index, whatever the member held before: left marked nine-hole, the next eighteen doubles it.
    await prisma.member.update({ where: { id: memberId }, data: { handicapType: "9" } });
    expect(await acceptClubHandicap(memberId)).toEqual({ ok: true, handicap: -1.1 });
    const stored = await prisma.member.findUniqueOrThrow({ where: { id: memberId }, select: { handicap: true, handicapType: true, handicapSource: true } });
    expect(stored).toEqual({ handicap: -1.1, handicapType: "18", handicapSource: "manual" });
  });
});

describe("cases 9 and 10: the entry's standing", () => {
  for (const [standing, feeds] of [
    ["withdrawn", true],
    ["disqualified", false],
  ] as const) {
    it(`an approved Stroke Play card whose entry is "${standing}" ${feeds ? "feeds" : "is counted out as 'standing'"}`, async () => {
      const memberId = await memberWithThree(`c910-${standing}`);
      const eventId = await makeEvent(`standing-${standing}`, ratedTee);
      const stageId = await makeStage(eventId, "Stroke Play", 0);
      const playerId = await enter(eventId, memberId);
      await card(eventId, stageId, playerId, AT_PAR, "approved");
      await prisma.player.update({ where: { id: playerId }, data: { status: standing } });
      const r = await record(memberId);
      // Rule 2.1 asks nobody to finish the event; Rule 2.1b(i) leaves a disqualified card to the committee.
      expect(r.differentials).toHaveLength(feeds ? 4 : 3);
      expect(r.skipped.standing).toBe(feeds ? 0 : 1);
      expect(r.cardsFound).toBe(4);
    });
  }

  it("the doors write the word the rule reads: disqualified, the card is held out; reinstated, it counts again", async () => {
    const memberId = await memberWithThree("c10-doors");
    const eventId = await makeEvent("standing-doors", ratedTee);
    const stageId = await makeStage(eventId, "Stroke Play", 0);
    const playerId = await enter(eventId, memberId);
    await card(eventId, stageId, playerId, AT_PAR, "approved");
    await onEvent(eventId);
    expect(await disqualifyPlayer(playerId, "zz wrong ball played")).toEqual({ ok: true });
    const out = await record(memberId);
    expect(out.differentials).toEqual([0.9, 0.9, 0.9]);
    expect(out.skipped.standing).toBe(1);
    expect(await reinstatePlayer(playerId)).toEqual({ ok: true });
    const back = await record(memberId);
    expect(back.differentials).toEqual([0.9, 0.9, 0.9, 0.9]);
    expect(back.skipped.standing).toBe(0);
  });
});

describe("net double bogey, worked from Rule 3.1b by hand", () => {
  it("par on 17 holes and a 10 on a par 4 where one stroke is received is a 7, adjusted gross 75, differential 3.6", async () => {
    /**
     * By hand, from the Rules, not from the code's route. Index 18.0, Slope 125, Course Rating 71.0, par 72:
     *   course handicap = 18.0 x 125 / 113 + (71.0 - 72) = 19.91 - 1 = 18.9, so 19: one stroke a hole
     *   and a second on stroke index 1 (the club may also give 20; the 10 sits on index 4 either way).
     * Rule 3.1b: net double bogey = par + 2 + strokes received = 4 + 2 + 1 = 7 on hole 4.
     * Gross 17 x par + 10 = 72 - 4 + 10 = 78; adjusted = 72 - 4 + 7 = 75.
     * Rule 5.1: (113 / 125) x (75 - 71.0) = 3.616, so 3.6. Uncapped it would be 78: 6.3.
     */
    const memberId = await memberWithThree("c-ndb");
    const eventId = await makeEvent("ndb", ratedTee);
    const stageId = await makeStage(eventId, "Stroke Play", 0);
    const playerId = await enter(eventId, memberId);
    const strokes = AT_PAR.map((p, i) => (i === 3 ? 10 : p));
    await card(eventId, stageId, playerId, strokes, "approved");
    const r = await record(memberId);
    expect(r.differentials).toHaveLength(4);
    // Order-free: the record orders by the day played, and every card here has none.
    expect([...r.differentials].sort((a, b) => a - b), "the 10 is counted as a 7").toEqual([0.9, 0.9, 0.9, 3.6]);
  });
});

describe("cases 11 and 12: a blank hole", () => {
  const blank = AT_PAR.map((p, i) => (i === 3 ? null : p));

  for (const format of ["Stableford", "Modified Stableford"]) {
    it(`on a ${format} card it is a hole picked up: net double bogey, 7, so 3.6 and not 0.9`, async () => {
      // Rules 3.1b and 3.3, the same hand-working as the case above: the blank par 4 at stroke index 4,
      // one stroke received, counts 7; adjusted 75; (113 / 125) x (75 - 71.0) = 3.6. Net par gave 0.9.
      const memberId = await memberWithThree(`c11-${format}`);
      const door = await throughTheDoors(memberId, format, blank);
      expect(door.cardStatus).toBe("approved");
      const r = await record(memberId);
      expect(r.differentials).toHaveLength(4);
      const stored = await prisma.scorecard.findFirst({ where: { stageId: door.stageId, playerId: door.playerId }, select: { strokes: true } });
      expect([...r.differentials].sort((a, b) => a - b), `the blank counts net double bogey; stored ${stored?.strokes}`).toEqual([0.9, 0.9, 0.9, 3.6]);
    });
  }

  it("on a Stroke Play card the card does not feed: counted out as 'incomplete'", async () => {
    // Rules 3.2a, 3.2b, 3.2b/2: no score for the round; the app has no valid reason and no expected score.
    const memberId = await memberWithThree("c12");
    const eventId = await makeEvent("blank-stroke", ratedTee);
    const stageId = await makeStage(eventId, "Stroke Play", 0);
    await card(eventId, stageId, await enter(eventId, memberId), blank, "approved");
    const r = await record(memberId);
    expect(r.differentials).toHaveLength(3);
    expect(r.skipped.incomplete).toBe(1);
    expect(r.cardsFound).toBe(4);
  });

  it("case 13: a Stroke Play round stored the legacy way, scoringBasis 'stableford', is a points round here as on the board", async () => {
    /**
     * QA's gate SHOULD 1, decided fail-safe (9 Dec 2026). The row is written directly: `basisFor`, the one
     * writer, no longer stores it, but rows written before the format carried the unit still hold it, and
     * every board scores them on points (`isStablefordRound`). So a blank is a hole picked up, as on the
     * board. By hand, as case 11: index 18.0 off 71.0 / 125, par 72, course handicap 19; hole 4, par 4 at
     * stroke index 4, one stroke received: net double bogey 4 + 2 + 1 = 7 (Rule 3.1b). Adjusted 72 - 4 + 7
     * = 75; (113 / 125) x (75 - 71.0) = 3.616, so 3.6. Read as Stroke Play it was refused ('incomplete').
     * Net double bogey is the most a hole counts for handicap, so this can never lower a handicap.
     */
    const memberId = await memberWithThree("c13");
    const eventId = await makeEvent("legacy-basis", ratedTee);
    const stageId = await makeStage(eventId, "Stroke Play", 0, 18, "stableford");
    const stage = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { format: true, scoringBasis: true } });
    expect(isStablefordRound(stage.scoringBasis, stage.format), "the boards read this row as a points round").toBe(true);
    await card(eventId, stageId, await enter(eventId, memberId), blank, "approved");
    const r = await record(memberId);
    expect(r.skipped.incomplete, "not refused as a Stroke Play blank").toBe(0);
    expect([...r.differentials].sort((a, b) => a - b), "the pick-up counts net double bogey").toEqual([0.9, 0.9, 0.9, 3.6]);
    expect(r.cardsFound).toBe(4);
  });
});

describe("a pick-up the card RECORDS is priced off the course handicap, not the playing one (9 Dec 2026)", () => {
  /**
   * The second reader of #1665, SHOULD 4 and 5. The card writes a Stableford pick-up as net double bogey
   * off the PLAYING handicap (zero points); the record read it as a played score. Through the real save and
   * approve doors (which freeze the round's handicap), on a Stableford round at the allowance given.
   */
  async function stablefordRound(memberId: string, label: string, allowance: number, strokes: (number | null)[], index = 18) {
    const eventId = await makeEvent(`pickup-${label}`, ratedTee);
    await prisma.event.update({ where: { id: eventId }, data: { format: "Stableford" } });
    const stageId = await makeStage(eventId, "Stableford", 0, 18, "net");
    await prisma.stage.update({ where: { id: stageId }, data: { handicapAllowance: allowance } });
    const playerId = await enter(eventId, memberId);
    await prisma.player.update({ where: { id: playerId }, data: { handicap: index } });
    await onEvent(eventId);
    expect((await saveScorecard(stageId, playerId, strokes)).ok, "saved").toBe(true);
    expect((await approveScorecard(stageId, playerId)).ok, "approved").toBe(true);
    const frozen = await prisma.roundHandicap.findFirst({ where: { stageId, playerId }, select: { frozen: true } });
    return { stageId, playerId, frozen: frozen?.frozen ?? null };
  }

  it("index 18.0 at 95%: the card's 7 on stroke index 1 counts 8, so 4.5, not 3.6", async () => {
    /**
     * By hand (Rule 6.1, then 6.2a, then 3.1b), decimal index, 71.0 / 125, par 72:
     *   course handicap 18.0 x 125 / 113 + (71.0 - 72) = 19.912 - 1 = 18.912, so 19: a stroke a hole and a
     *   second on stroke index 1. Playing handicap at 95% of the unrounded 18.912 = 17.966, so 18: one a hole.
     *   Hole 1, par 4, stroke index 1: the card records the pick-up off 18, 4 + 2 + 1 = 7 (net 6: no points).
     *   Rule 3.1b off the course handicap 19: 4 + 2 + 2 = 8. Adjusted 72 - 4 + 8 = 76.
     *   Rule 5.1: (113 / 125) x (76 - 71.0) = 4.52, so 4.5. At face value 75 gave 3.616, so 3.6: 0.9 low.
     */
    const memberId = await memberWithThree("pickup-95");
    const strokes = AT_PAR.map((p, i) => (i === 0 ? 7 : p));
    const round = await stablefordRound(memberId, "95", 95, strokes);
    expect(round.frozen, "the round froze at the course handicap 19").toBe(19);
    const r = await record(memberId);
    expect(r.skipped.incomplete).toBe(0);
    expect([...r.differentials].sort((a, b) => a - b), "the recorded pick-up counts 8").toEqual([0.9, 0.9, 0.9, 4.5]);
  });

  it("the control, index 18.0 at 100%: the card records 8 (the Rule's own figure), and the record counts 8, 4.5", async () => {
    // Playing handicap at 100% is the course handicap, 19; the card's pick-up 4 + 2 + 2 = 8 is the Rule 3.1b cap.
    const memberId = await memberWithThree("pickup-100");
    await stablefordRound(memberId, "100", 100, AT_PAR.map((p, i) => (i === 0 ? 8 : p)));
    const r = await record(memberId);
    expect([...r.differentials].sort((a, b) => a - b)).toEqual([0.9, 0.9, 0.9, 4.5]);
  });

  it("a plus index through memberHandicapRecord: plus 1.3 gives a stroke back, on the recorded pick-up and on a blank", async () => {
    /**
     * By hand: course handicap -1.3 x 125 / 113 + (71.0 - 72) = -1.438 - 1 = -2.438, so plus 2 (Rule 6.1).
     * At 95%, -2.316: plus 2 again, so the card and the record agree here. Appendix E: plus 2 gives back on
     * stroke index 18 (hole 18, par 5) and 17 (hole 17, par 4).
     *   Hole 17, picked up on the card: 4 + 2 - 1 = 5 (net 6, a net double bogey: no points). Counts 5.
     *   Hole 18, left blank: Rule 3.1b, 5 + 2 - 1 = 6 (never the floored 7).
     *   Adjusted 72 - 4 - 5 + 5 + 6 = 74; (113 / 125) x 3 = 2.712, so 2.7.
     * Rule 5.2a with four scores: the lowest one, minus 1.0: 0.9 - 1.0 = -0.1, a plus 0.1 suggestion.
     */
    const memberId = await memberWithThree("pickup-plus");
    const strokes: (number | null)[] = AT_PAR.map((p, i) => (i === 16 ? 5 : i === 17 ? null : p));
    const round = await stablefordRound(memberId, "plus", 95, strokes, -1.3);
    expect(round.frozen, "the round froze at plus 2").toBe(-2);
    const r = await record(memberId);
    expect(r.skipped.incomplete).toBe(0);
    expect([...r.differentials].sort((a, b) => a - b)).toEqual([0.9, 0.9, 0.9, 2.7]);
    expect(r.suggestion?.handicap).toBe(-0.1);
  });

  it("an approved Stableford card whose strokes are valid JSON but not a list is skipped, never a thrown record", async () => {
    // Written directly: no door stores it, and a row that holds it must not take the member's record down.
    const memberId = await memberWithThree("pickup-not-a-list");
    const eventId = await makeEvent("pickup-not-a-list", ratedTee);
    const stageId = await makeStage(eventId, "Stableford", 0, 18, "net");
    const playerId = await enter(eventId, memberId);
    await prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: JSON.stringify({ hole1: 7 }), status: "approved" } });
    const r = await record(memberId);
    expect(r.differentials).toEqual([0.9, 0.9, 0.9]);
    expect(r.cardsFound, "found, and not counted").toBe(4);
  });
});

describe("nine-hole and unrated-tee rounds keep their own skip reasons", () => {
  it("counts them as found, skips them under their own reasons, and adds no differential", async () => {
    const memberId = await memberWithThree("c11");
    const nineEvent = await makeEvent("nine", ratedTee);
    const nineStage = await makeStage(nineEvent, "Stroke Play", 0, 9);
    await card(nineEvent, nineStage, await enter(nineEvent, memberId), AT_PAR.slice(0, 9), "approved");
    const unratedEvent = await makeEvent("unrated", unratedTee);
    const unratedStage = await makeStage(unratedEvent, "Stroke Play", 0);
    await card(unratedEvent, unratedStage, await enter(unratedEvent, memberId), AT_PAR, "approved");
    const r = await record(memberId);
    expect(r.differentials).toHaveLength(3);
    expect(r.skipped["nine-hole"]).toBe(1);
    expect(r.skipped["unrated-tee"]).toBe(1);
    expect(r.cardsFound).toBe(5);
  });
});
