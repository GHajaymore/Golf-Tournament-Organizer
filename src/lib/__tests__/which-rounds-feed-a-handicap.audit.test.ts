import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * GPL ROW 16 — A PROBE: WHICH FORMATS' APPROVED CARDS FEED A MEMBER'S CLUB HANDICAP RECORD.
 *
 * `memberHandicapRecord` rebuilds a member's record from every APPROVED `Scorecard` of their entries
 * in the club's tournaments. It never reads the stage's format or the entry's standing. This file asks
 * the real record, through the real doors (`saveScorecard`, `approveScorecard`), what each format and
 * standing does today.
 *
 * WHAT IS ASSERTED, AND WHAT IS ONLY RECORDED. The Golf Pro's list (golf-pro-handicap-feed-row16) was
 * marked "verify". It was checked against the published Rules of Handicapping (randa.org, Rule 2.1 and
 * 2.1a, Rule 3). That text says: a score is acceptable if played in an authorized format of play over the
 * minimum holes, in company, by the Rules of Golf, on a rated course, in season; each national
 * association chooses its formats "from an authorized list"; and "Only individual 18-hole stroke play
 * competitions and 18-hole Stableford competition formats are mandatory selections." So only
 * Stroke Play and Stableford are ASSERTED as feeding. Every other format, the standing cells
 * (withdrawn, disqualified) and the blank-hole pricing depend on the association or on text the page did
 * not give, so those cells RECORD what the app does (printed at the end) and assert nothing about
 * whether that is right: they are the "Golf Pro to re-rule" list in the PR. Rule 3.1b (net double
 * bogey = par + 2 + handicap strokes received on the hole) is asserted, worked by hand below.
 *
 * Nothing here is `it.fails`: no cell shows a defect that both the WHS text and the code confirm.
 * Touches no source file.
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
import { memberHandicapRecord } from "@/lib/services/handicap-record";
import { GOLF_FORMATS, FORMAT_NAMES } from "@/lib/formats";

const prisma = new PrismaClient();
const TAG = "zz-row16-feed";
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

/** What the app did in each probed cell, printed once at the end. */
const observed: string[] = [];
const note = (line: string) => observed.push(line);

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

async function makeStage(eventId: string, format: string, position: number, holes = 18) {
  return (
    await prisma.stage.create({
      data: {
        eventId,
        position,
        type: "Stroke Play Round",
        format,
        holes,
        nine: holes === 9 ? "front" : "full",
        scoringBasis: "gross",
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
    console.log(`\nROW 16 PROBE — what the app did (observed, not asserted):\n${observed.map((l) => `  ${l}`).join("\n")}\n`);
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

describe("case 3: the formats the Rules make mandatory feed", () => {
  // Rules of Handicapping 2.1a: individual 18-hole stroke play and 18-hole Stableford are mandatory selections.
  for (const format of ["Stroke Play", "Stableford"]) {
    it(`one approved ${format} card, through the real doors, makes four differentials`, async () => {
      const memberId = await memberWithThree(`c3-${format}`);
      const door = await throughTheDoors(memberId, format);
      expect(door.cardStatus, `${format} card saved and approved`).toBe("approved");
      const r = await record(memberId);
      expect(r.differentials).toHaveLength(4);
      expect(r.cardsFound).toBe(4);
    });
  }
});

describe("case 4: individual formats the Rules leave to the association, or do not name (recorded, not asserted)", () => {
  const rest = GOLF_FORMATS.filter((f) => f.sideSize === 1 && !["Stroke Play", "Stableford"].includes(f.name));
  it("enumerates them from GOLF_FORMATS, never a typed list", () => {
    expect(rest.length).toBeGreaterThan(0);
  });
  for (const f of rest) {
    it(`${f.name}: what one approved card does to the record`, async () => {
      const memberId = await memberWithThree(`c4-${f.name}`);
      const door = await throughTheDoors(memberId, f.name);
      const r = await record(memberId);
      note(
        `[case 4] ${f.name}: save ${door.saved}; approve ${door.approved}; card ${door.cardStatus}; differentials ${r.differentials.length} (3 = does not feed, 4 = feeds); cardsFound ${r.cardsFound}`,
      );
      // The three base cards must be intact whatever this format does.
      expect(r.differentials.length).toBeGreaterThanOrEqual(3);
    });
  }
});

describe("case 5: team formats (recorded, not asserted)", () => {
  const teams = GOLF_FORMATS.filter((f) => f.sideSize > 1);
  it("enumerates them from GOLF_FORMATS", () => {
    expect(teams.length).toBeGreaterThan(0);
  });
  for (const f of teams) {
    it(`${f.name}: whether a Scorecard is written at all, and what it does to the record`, async () => {
      const memberId = await memberWithThree(`c5-${f.name}`);
      const door = await throughTheDoors(memberId, f.name);
      const r = await record(memberId);
      note(
        `[case 5] ${f.name}: save ${door.saved}; approve ${door.approved}; card ${door.cardStatus}; differentials ${r.differentials.length}; cardsFound ${r.cardsFound}`,
      );
      expect(r.differentials.length).toBeGreaterThanOrEqual(3);
    });
  }
});

describe("case 6: enumeration guard", () => {
  it("every format in GOLF_FORMATS falls in exactly one of the cells above; a new format fails here until it is ruled", () => {
    const asserted = ["Stroke Play", "Stableford"];
    const individualRecorded = GOLF_FORMATS.filter((f) => f.sideSize === 1 && !asserted.includes(f.name)).map((f) => f.name);
    const teamRecorded = GOLF_FORMATS.filter((f) => f.sideSize > 1).map((f) => f.name);
    const covered = [...asserted, ...individualRecorded, ...teamRecorded].sort();
    expect(covered).toEqual([...FORMAT_NAMES].sort());
    expect(new Set(covered).size, "no format in two cells").toBe(covered.length);
    // The ruling named 16 entries. A 17th is a format nobody has said whether it feeds.
    expect(FORMAT_NAMES, "17th format: ask the Golf Pro whether it feeds a handicap").toHaveLength(16);
  });
});

describe("cases 7 and 8: the entry's standing (recorded, not asserted)", () => {
  for (const standing of ["withdrawn", "disqualified"]) {
    it(`a fourth approved card whose entry is then "${standing}"`, async () => {
      const memberId = await memberWithThree(`c78-${standing}`);
      const eventId = await makeEvent(`standing-${standing}`, ratedTee);
      const stageId = await makeStage(eventId, "Stroke Play", 0);
      const playerId = await enter(eventId, memberId);
      await card(eventId, stageId, playerId, AT_PAR, "approved");
      await prisma.player.update({ where: { id: playerId }, data: { status: standing } });
      const r = await record(memberId);
      note(`[case ${standing === "withdrawn" ? 7 : 8}] ${standing} entry with an approved Stroke Play card: differentials ${r.differentials.length} (3 = held out, 4 = counted)`);
      expect(r.differentials.length).toBeGreaterThanOrEqual(3);
    });
  }
});

describe("case 9: net double bogey, worked from Rule 3.1b by hand", () => {
  it("par on 17 holes and a 10 on a par 4 where one stroke is received is a 7, adjusted gross 75, differential 3.6", async () => {
    /**
     * By hand, from the Rules, not from the code's route. Index 18.0, Slope 125, Course Rating 71.0, par 72:
     *   course handicap = 18.0 x 125 / 113 + (71.0 - 72) = 19.91 - 1 = 18.9, so 19: one stroke a hole
     *   and a second on stroke index 1 (the club may also give 20; the 10 sits on index 4 either way).
     * Rule 3.1b: net double bogey = par + 2 + strokes received = 4 + 2 + 1 = 7 on hole 4.
     * Gross 17 x par + 10 = 72 - 4 + 10 = 78; adjusted = 72 - 4 + 7 = 75.
     * Rule 5.1: (113 / 125) x (75 - 71.0) = 3.616, so 3.6. Uncapped it would be 78: 6.3.
     */
    const memberId = await memberWithThree("c9");
    const eventId = await makeEvent("ndb", ratedTee);
    const stageId = await makeStage(eventId, "Stroke Play", 0);
    const playerId = await enter(eventId, memberId);
    const strokes = AT_PAR.map((p, i) => (i === 3 ? 10 : p));
    await card(eventId, stageId, playerId, strokes, "approved");
    const r = await record(memberId);
    expect(r.differentials).toHaveLength(4);
    expect(r.differentials[3], "the 10 is counted as a 7").toBe(3.6);
    note("[case 9] net double bogey: differential 3.6 as worked by hand");
  });
});

describe("case 10: a blank hole on a Stableford card, through the one-card door (recorded, not asserted)", () => {
  it("what the door does with a card holding a blank, and what the record prices it at", async () => {
    // Rule 3.2 (not played: expected score) and 3.3 (started, not holed out) differ by edition and by
    // association, and the page gave no hole-count table: so the pricing is recorded, not asserted.
    const memberId = await memberWithThree("c10");
    const blank = AT_PAR.map((p, i) => (i === 3 ? null : p));
    const door = await throughTheDoors(memberId, "Stableford", blank);
    const r = await record(memberId);
    note(
      `[case 10] Stableford card with hole 4 blank: save ${door.saved}; approve ${door.approved}; card ${door.cardStatus}; differentials ${r.differentials.length}; fourth differential ${r.differentials[3] ?? "none"} (0.9 = the blank hole counted as par, so the round reads 72; 3.6 = counted as net double bogey, 7); skipped ${JSON.stringify(r.skipped)}`,
    );
    expect(r.differentials.length).toBeGreaterThanOrEqual(3);
  });
});

describe("case 11: nine-hole and unrated-tee rounds keep their own skip reasons", () => {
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
