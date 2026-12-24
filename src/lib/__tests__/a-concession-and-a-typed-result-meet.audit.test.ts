import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resultOverWords } from "@/lib/domain/result-over-holes";

/**
 * A CONCESSION AND A TYPED RESULT MEET (Test Engineer, 24 Dec 2026), on real rows. Written before the cure, by somebody who is not
 * building it, from the Golf Product Lead's ruling of the same day (section 3), whose words are written out here and never imported.
 *
 * zz-Ann plays zz-Bea. The organizer records that one of them conceded. In the same moment a result typed on zz-Bea's phone, zz-Bea
 * won 2&1, is on its way: the match was read before the concession, and is written after it.
 *
 * THE RULE, BY HAND. A concession ends the match when it is made (Rule 3.2b(1)) and cannot be declined or withdrawn (Rule 3.2b(2)). So
 * a result sent by somebody whose screen never showed it is no result of that match: the concession stands and NOTHING is written, not
 * the holes, the result, the status or a signature. Only a press that SAW the concession may take it off, which is how one recorded
 * against the wrong name is put right.
 *
 * WHY IT IS NOT SEEN. A concession leaves the holes as they were, and the write of a typed result asks only for the holes.
 *
 * HOW THE TWO MEET. The organizer's own press is run just before the app's first write of a match, start to finish
 * (`lands-in-between.ts`), so it always falls between the read and the write; `landed()` proves that it did. Nothing sleeps.
 *
 * Every row marked RED UNTIL THE CURE is red on 97db8e512. The CONTROLS are green there, and stay green.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-concession-and-a-typed-result-meet.audit.test.ts
 */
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

const TAG = "zz-concession-meets";
const at = (who: string) => `${TAG}.${who}@example.invalid`;
type Who = "ann" | "bea";
const NAME: Record<Who, string> = { ann: "zz-Ann", bea: "zz-Bea" };
const other = (who: Who): Who => (who === "ann" ? "bea" : "ann");

const session = { email: at("desk"), name: "zz-Dee", eventId: "", role: "admin", viewRole: "admin" };
// A copy each time: the organizer's press runs inside the player's, and the player's own save goes on as the player.
vi.mock("@/lib/auth", () => ({ getSession: async () => ({ ...session }), setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { prisma } = await import("@/lib/db");
const { applyMatchResult, forfeitMatch, keepMyMatchResult } = await import("@/app/actions/tournament");
const { savePlayMatchHoles, savePlayMatchResult } = await import("@/app/actions/play");
const { recentChanges } = await import("@/lib/services/recent-changes");
const { readResultOnly } = await import("@/lib/domain/result-only");
const { sendFate, SIGNED_OFF_MATCH_REFUSAL } = await import("@/lib/domain/pending-card");

type Won = "A" | "B" | "H" | null;
/** What any of the doors answers. `match` is the match as the club holds it; `changed` is what makes a screen ask "Replace?". */
type Answer = { ok: boolean; error?: string; match?: { holes: string; forfeitedBy: string }; changed?: { holes: Won[]; result: boolean } };

const won = (...first: Won[]): Won[] => Array.from({ length: 18 }, (_, i) => first[i] ?? null);
/** One hole each, on the 3rd tee. */
const UNDER_WAY = won("A", "B");
/** Halved to the last, and going on: a match level after its last hole may still be conceded. */
const LEVEL: Won[] = new Array<Won>(18).fill("H");

/* THE RULING'S WORDS, written out. */
/** What a player whose result was not taken reads. */
const notTaken = (gave: Who) =>
  `Not saved. The organizer recorded that ${NAME[gave]} conceded this match while you were saving, so ${NAME[other(gave)]} is the winner. Reload to see it. If that is wrong, tell the organizer.`;
/** The one line for the Committee, in Recent changes. */
const ON_THE_RECORD = "zz-Ann v zz-Bea: a result sent from zz-Bea's phone (zz-Bea won 2&1) was not taken, because the match had been conceded.";
/** What staff at a second desk are asked, in the words already there. */
const ASKED_AT_THE_DESK = "This match has been entered somewhere else since you opened it: zz-Bea conceded. Replace that with zz-Bea won 2&1?";

let eventId = "";
let stageId = "";
let matchId = "";
const p = {} as Record<Who, string>;

async function scrub() {
  const clubs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await scrub();
  const club = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: club.id, name: `${TAG} day`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      scoreApproval: "players", attestBy: "marker",
    },
  });
  eventId = session.eventId = event.id;
  const groupId = (await prisma.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  for (const [i, who] of (["ann", "bea"] as const).entries()) {
    p[who] = (await prisma.player.create({ data: { eventId, groupId, name: NAME[who], email: at(who), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
    await prisma.account.create({ data: { eventId, email: at(who), name: NAME[who], role: "player" } });
  }
  stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", lineupPublished: true } })).id;
  matchId = (await prisma.match.create({ data: { eventId, stageId, groupId, round: 1, playerAId: p.ann, playerBId: p.bea, holes: JSON.stringify(won()) } })).id;
}, 120_000);

beforeEach(async () => {
  meanwhile.run = null;
  meanwhile.ran = 0;
  play = null;
  atTheDesk();
  await clubHolds(UNDER_WAY);
  await prisma.auditLog.deleteMany({ where: { eventId } });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

function atTheDesk() {
  Object.assign(session, { email: at("desk"), name: "zz-Dee", role: "admin", viewRole: "admin" });
}
/** The match as the club holds it before the row begins: these holes, and these signatures. */
async function clubHolds(holes: Won[], signedBy: string[] = []) {
  await prisma.match.update({
    where: { id: matchId },
    data: {
      holes: JSON.stringify(holes), resultOnly: "", under: "", scoreStatus: "pending", forfeitedBy: "", absentSide: "", scoredAt: null,
      confirmedBy: "", confirmedById: null, attestedBy: JSON.stringify(signedBy), enteredBy: "zz-Ann", enteredById: p.ann,
    },
  });
}
/** Every column of the match, so "nothing is written" is asked of all of them. */
const row = () => prisma.match.findUniqueOrThrow({ where: { id: matchId } });
type Row = Awaited<ReturnType<typeof row>>;

/** The organizer's own press on Score entry: this side conceded, or "" to take a concession back. */
async function theOrganizerRecords(gave: Who | "") {
  const saving = { ...session };
  atTheDesk();
  try {
    expect(await forfeitMatch(matchId, gave === "" ? "" : p[gave]), "STAGING: the organizer's press was not taken").toMatchObject({ ok: true });
  } finally {
    Object.assign(session, saving);
  }
}
/** It lands between the read and the write of whatever is pressed next. Answers the match as that press left it. */
function meanwhileTheOrganizerRecords(gave: Who | ""): { left: () => Row } {
  let left: Row | null = null;
  meanwhile.run = async () => {
    await theOrganizerRecords(gave);
    left = await row();
  };
  return {
    left: () => {
      if (!left) throw new Error("STAGING: the organizer's press never landed");
      return left;
    },
  };
}
const landed = () => expect(meanwhile.ran, "STAGING: nothing landed between the read and the write, so this row proves nothing").toBe(1);

/** What a press answered, whether it returned its words or threw them. */
async function answered(press: () => Promise<Answer>): Promise<Answer> {
  try {
    return await press();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** zz-Bea won 2&1, typed over the matches this screen names. `undefined`: a page from before screens said so. */
type Door = { door: string; twoAndOne: (from?: Won[][]) => Promise<Answer> };
const PHONES: Door[] = [
  {
    door: "zz-Bea's phone, signed in",
    twoAndOne: (from) => {
      Object.assign(session, { email: at("bea"), name: NAME.bea, role: "player", viewRole: "player" });
      return answered(() => keepMyMatchResult(matchId, "B", "2&1", null, from));
    },
  },
  {
    door: "zz-Bea's phone, on the round code",
    twoAndOne: (from) => {
      play = { eventId, stageId, playerId: p.bea, playerName: NAME.bea, roundLabel: "Round 1" };
      return answered(() => savePlayMatchResult(matchId, "B", "2&1", from === undefined ? undefined : { startedFrom: from }));
    },
  },
];
const DESK: Door = { door: "the desk", twoAndOne: (from) => (atTheDesk(), answered(() => applyMatchResult(matchId, "B", "2&1", null, from))) };
const EVERY_DOOR = [...PHONES, DESK];

/** 2&1 to zz-Bea, counted off the row: two holes up, one hole never played, and a result rather than a card. */
function isTwoAndOneToBea(r: Row) {
  const holes = JSON.parse(r.holes) as Won[];
  const of = (side: Won) => holes.filter((h) => h === side).length;
  expect({ up: of("B") - of("A"), notPlayed: of(null), aResult: readResultOnly(r) !== null }).toEqual({ up: 2, notPlayed: 1, aResult: true });
}
const linesOnTheRecord = async () => (await recentChanges(eventId)).map((c) => c.what).filter((what) => what.includes("was not taken"));

/** The concession stands, and the player is told so and nothing else. Soft, so a red row prints every part of it that is wrong. */
async function theConcessionStands(left: Row, gave: Who, answer: Answer) {
  landed();
  expect(left.forfeitedBy, "STAGING: the concession is on the match").toBe(p[gave]);
  expect.soft(await row(), "something was written over a match that had been conceded").toEqual(left);
  expect.soft(answer.ok, "the phone was told it is saved").toBe(false);
  expect.soft(answer.error, "what the player reads").toBe(notTaken(gave));
  expect.soft(answer.changed, "a player is never asked whether to replace a concession").toBeUndefined();
  expect.soft(sendFate(answer), "with no mark the phone sends it again by itself, over the concession it was told of").toBe("forgotten");
  expect.soft(answer.match, "the answer carries the match as the club holds it").toMatchObject({ forfeitedBy: p[gave], holes: left.holes });
  expect.soft(await linesOnTheRecord(), "Recent changes, once").toEqual([ON_THE_RECORD]);
}

/* ════════════ A. THE CONCESSION LANDS BETWEEN THE READ AND THE WRITE ════════════ */

describe.each(PHONES)("$door sends “zz-Bea won 2&1” as the organizer records a concession", ({ twoAndOne }) => {
  // RED UNTIL THE CURE, each: the write asks only for the holes, which a concession leaves as they were. So 2&1 is stored, the
  // concession is wiped, the phone says Saved, and nobody is told.
  it.each(["bea", "ann"] as Who[])("%s conceded after two holes: the concession stands, nothing is written, and the player is told who won", async (gave) => {
    const meets = meanwhileTheOrganizerRecords(gave);
    const answer = await twoAndOne([UNDER_WAY]);
    await theConcessionStands(meets.left(), gave, answer);
  });

  // RED UNTIL THE CURE, for the same reason: here zz-Ann's signature goes as well.
  it("zz-Bea conceded a match level after eighteen, which zz-Ann had signed: the signature stands too", async () => {
    await clubHolds(LEVEL, [p.ann]);
    const meets = meanwhileTheOrganizerRecords("bea");
    const answer = await twoAndOne([LEVEL]);
    expect(JSON.parse(meets.left().attestedBy), "STAGING: zz-Ann's signature is on it").toEqual([p.ann]);
    await theConcessionStands(meets.left(), "bea", answer);
  });

  // RED UNTIL THE CURE: a page that does not say what it started from asks nothing of the row but the sign-off.
  it("a page from before screens said what they started from: the same", async () => {
    const meets = meanwhileTheOrganizerRecords("bea");
    const answer = await twoAndOne();
    await theConcessionStands(meets.left(), "bea", answer);
  });

  // RED UNTIL THE CURE. This screen had seen zz-Bea's concession and may take THAT one off; zz-Ann's it had never seen.
  it("the wrong name put right in that moment, zz-Bea first and then zz-Ann: zz-Ann's concession stands", async () => {
    await theOrganizerRecords("bea");
    const meets = meanwhileTheOrganizerRecords("ann");
    const answer = await twoAndOne([UNDER_WAY]);
    await theConcessionStands(meets.left(), "ann", answer);
  });

  it("CONTROL: with nothing in between, 2&1 is saved", async () => {
    expect(await twoAndOne([UNDER_WAY])).toMatchObject({ ok: true });
    isTwoAndOneToBea(await row());
    expect(await linesOnTheRecord()).toEqual([]);
  });

  it("CONTROL: a sign-off landing in that moment is still told as a sign-off, and nothing is written", async () => {
    await clubHolds(LEVEL);
    meanwhile.run = () => prisma.$executeRaw`UPDATE "Match" SET "scoreStatus" = 'confirmed' WHERE "id" = ${matchId}`;
    const answer = await twoAndOne([LEVEL]);
    landed();
    expect(answer).toMatchObject({ ok: false, error: SIGNED_OFF_MATCH_REFUSAL });
    const now = await row();
    expect([now.scoreStatus, now.holes, now.resultOnly]).toEqual(["confirmed", JSON.stringify(LEVEL), ""]);
    expect(await linesOnTheRecord()).toEqual([]);
  });

  it("CONTROL: a hole another phone tapped in that moment is still asked about, and nothing is written", async () => {
    const three = won("A", "B", "A");
    meanwhile.run = () => prisma.$executeRaw`UPDATE "Match" SET "holes" = ${JSON.stringify(three)} WHERE "id" = ${matchId}`;
    const answer = await twoAndOne([UNDER_WAY]);
    landed();
    expect(answer).toMatchObject({ ok: false, changed: { holes: three, result: false } });
    expect((await row()).holes).toBe(JSON.stringify(three));
  });
});

describe("a second desk sends “zz-Bea won 2&1” as the organizer records that zz-Bea conceded", () => {
  // RED UNTIL THE CURE: the desk's write asks only for the holes too, so it reads Saved and the concession is gone.
  it("nothing is written, the second desk is asked first, and a yes is the Committee's decision: the concession comes off", async () => {
    const meets = meanwhileTheOrganizerRecords("bea");
    const answer = await DESK.twoAndOne([UNDER_WAY]);
    landed();
    expect.soft(await row(), "something was written over a match that had been conceded").toEqual(meets.left());
    expect.soft(answer.ok, "the desk was told it is saved").toBe(false);
    expect.soft(answer.error ?? "", "nobody signed it off").not.toMatch(/signed off/i);
    expect.soft(answer.match, "the answer carries the match as the club holds it").toMatchObject({ forfeitedBy: p.bea, holes: JSON.stringify(UNDER_WAY) });
    // What makes a screen ask, and which of its two questions: over a result, and never "2 holes have been entered".
    expect(answer.changed, "the second desk is not asked").toMatchObject({ holes: UNDER_WAY, result: true });
    expect(resultOverWords(answer.changed!, "zz-Bea conceded", "zz-Bea won 2&1").ask).toBe(ASKED_AT_THE_DESK);

    expect(await DESK.twoAndOne([answer.changed!.holes]), "Replace it: yes").toMatchObject({ ok: true });
    const now = await row();
    expect(now.forfeitedBy, "the Committee took the concession off").toBe("");
    isTwoAndOneToBea(now);
  });

  it("before that yes the organizer puts the name right, to zz-Ann: asked again, naming zz-Ann, and the first yes writes nothing", async () => {
    const yesFor = (who: Who) => (atTheDesk(), answered(() => applyMatchResult(matchId, "B", "2&1", null, [UNDER_WAY], undefined, p[who])));
    const replaced = async () => (await recentChanges(eventId)).map((c) => c.what).filter((what) => what.includes("was replaced by"));
    meanwhileTheOrganizerRecords("bea");
    expect((await DESK.twoAndOne([UNDER_WAY])).match, "STAGING: the first question is about zz-Bea").toMatchObject({ forfeitedBy: p.bea });
    landed();
    await theOrganizerRecords("ann");
    const left = await row();
    const answer = await yesFor("bea");
    expect.soft(await row(), "a yes about zz-Bea wrote over zz-Ann's concession").toEqual(left);
    expect(answer).toMatchObject({ ok: false, changed: { holes: UNDER_WAY, result: true, conceded: true }, match: { forfeitedBy: p.ann } });
    expect(await replaced()).toEqual([]);

    expect(await yesFor("ann"), "and yes to that").toMatchObject({ ok: true });
    const now = await row();
    expect(now.forfeitedBy).toBe("");
    isTwoAndOneToBea(now);
    expect(await replaced()).toEqual(["zz-Ann v zz-Bea: zz-Ann's concession was replaced by zz-Bea won 2&1, entered by zz-Dee."]);
  });

  it("CONTROL: with nothing in between, 2&1 is saved", async () => {
    expect(await DESK.twoAndOne([UNDER_WAY])).toMatchObject({ ok: true });
    isTwoAndOneToBea(await row());
  });
});

/* ════════════ CONTROLS: what the cure must leave as it is ════════════ */

describe.each(EVERY_DOOR)("CONTROLS, $door", ({ door, twoAndOne }) => {
  it("a result sent with the concession already there takes it off, as a wrong one is put right today", async () => {
    await theOrganizerRecords("bea");
    expect((await row()).forfeitedBy, "STAGING").toBe(p.bea);
    expect(await twoAndOne([UNDER_WAY])).toMatchObject({ ok: true });
    const now = await row();
    expect(now.forfeitedBy).toBe("");
    isTwoAndOneToBea(now);
    expect(await linesOnTheRecord()).toEqual([]);
  });

  it("the concession taken back in that moment: nobody is told of a sign-off or a concession that is not there", async () => {
    await theOrganizerRecords("bea");
    meanwhileTheOrganizerRecords("");
    const answer = await twoAndOne([UNDER_WAY]);
    landed();
    expect(answer.error ?? "", door).not.toMatch(/signed off|conceded/i);
    expect((await row()).forfeitedBy).toBe("");
  });

  it("in a cup the concession is the organizer's and outlives what is sent, landing in that moment or not", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { type: "Team Session" } });
    try {
      meanwhileTheOrganizerRecords("bea");
      const answer = await twoAndOne([UNDER_WAY]);
      landed();
      expect((await row()).forfeitedBy).toBe(p.bea);
      expect(answer.error ?? "", door).not.toMatch(/signed off/i);
    } finally {
      await prisma.stage.update({ where: { id: stageId }, data: { type: "Round Robin" } });
    }
  });
});

describe("CONTROLS: the concession by itself, and the door that has the rule right already", () => {
  it("both sides in turn, zz-Bea and then zz-Ann: the last one the organizer recorded stands, on the same holes", async () => {
    await theOrganizerRecords("bea");
    await theOrganizerRecords("ann");
    const now = await row();
    expect([now.forfeitedBy, now.holes]).toEqual([p.ann, JSON.stringify(UNDER_WAY)]);
  });

  it("a HOLE tapped on zz-Bea's phone in that moment is kept on the card, and the concession stands", async () => {
    const three = won("A", "B", "B");
    const meets = meanwhileTheOrganizerRecords("bea");
    play = { eventId, stageId, playerId: p.bea, playerName: NAME.bea, roundLabel: "Round 1" };
    expect(await answered(() => savePlayMatchHoles(matchId, three, { readHoles: UNDER_WAY }))).toMatchObject({ ok: true });
    landed();
    expect(meets.left().forfeitedBy, "STAGING").toBe(p.bea);
    const now = await row();
    expect([now.forfeitedBy, now.holes]).toEqual([p.bea, JSON.stringify(three)]);
  });
});
