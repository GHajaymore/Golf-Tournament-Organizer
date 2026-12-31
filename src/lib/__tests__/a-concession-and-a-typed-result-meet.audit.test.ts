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
 * the holes, the result, the status or a signature. Only STAFF whose page drew the concession may take it off, which is how one
 * recorded against the wrong name is put right; a player never does, and a file never does (sheet s, decisions 1 to 5).
 *
 * WHY IT IS NOT SEEN. A concession leaves the holes as they were, and the write of a typed result asks only for the holes.
 *
 * HOW THE TWO MEET, TWICE. Part A: the organizer's own press is run just before the app's first write of a match, start to finish
 * (`lands-in-between.ts`), so it always falls between the read and the write; `landed()` proves that it did. Nothing sleeps.
 * Part B: it was recorded before the press, and the page is from before it (sheet s, 1f). The cases carry their numbers there;
 * 8, 9, 10 and 14 are cards, not typed results, and 4 is the phone's own queue (`a-concession-stands-on-the-phone.test.tsx`).
 *
 * Every row marked RED UNTIL THE CURE is red on 97db8e512. The CONTROLS are green there, and stay green.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-concession-and-a-typed-result-meet.audit.test.ts
 */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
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
const { applyMatchResult, clearMatch, forfeitMatch, importScores, keepMyMatchHoles, keepMyMatchResult } = await import("@/app/actions/tournament");
const { savePlayMatchHoles, savePlayMatchResult } = await import("@/app/actions/play");
const { matchCardFor } = await import("@/lib/services/match-card");
const { recentChanges } = await import("@/lib/services/recent-changes");
const { readResultOnly } = await import("@/lib/domain/result-only");
const { absenceWritten } = await import("@/lib/domain/absent-pair");
const { concessionMark } = await import("@/lib/domain/concession-stands");
const { MATCH_CHANGED_ELSEWHERE, sendFate, SIGNED_OFF_MATCH_REFUSAL } = await import("@/lib/domain/pending-card");

type Won = "A" | "B" | "H" | null;
/** What any of the doors answers. `match` is the match as the club holds it; `changed` is what makes a screen ask "Replace?". */
type Answer = { ok: boolean; error?: string; match?: { holes: string; forfeitedBy: string }; changed?: { holes: Won[]; result: boolean } };

const won = (...first: Won[]): Won[] => Array.from({ length: 18 }, (_, i) => first[i] ?? null);
/** One hole each, on the 3rd tee. */
const UNDER_WAY = won("A", "B");
/** Not begun. */
const NONE = won();
/** zz-Ann 3 up after fifteen: three won, twelve halved, three to play. */
const THREE_UP_AFTER_15 = won("A", "A", "A", ...new Array<Won>(12).fill("H"));
/** Halved to the last, and going on: a match level after its last hole may still be conceded. */
const LEVEL: Won[] = new Array<Won>(18).fill("H");

/* THE RULING'S WORDS, written out. */
/** What a player whose result was not taken reads. */
const notTaken = (gave: Who) =>
  `Not saved. The organizer recorded that ${NAME[gave]} conceded this match, so ${NAME[other(gave)]} is the winner. Reload to see it. If that is wrong, tell the organizer.`;
/** The one line for the Committee, in Recent changes. */
const ON_THE_RECORD = "zz-Ann v zz-Bea: a result sent from zz-Bea's phone (zz-Bea won 2&1) was not taken, because the match had been conceded.";
/** What staff at a second desk are asked, in the words already there, and what they read after a no. */
const ASKED_AT_THE_DESK = "This match has been entered somewhere else since you opened it: zz-Bea conceded. Replace that with zz-Bea won 2&1?";
const AFTER_A_NO = "Not saved. The club has zz-Bea conceded, entered somewhere else. Reload to see it.";
/** What staff who cannot be asked read: on a phone card, and on a page from before this. */
const STAFF_TOLD =
  "Not saved. This match has been entered somewhere else since you opened it: zz-Bea conceded. Reload to see it. If that is wrong, enter the result again.";
/** What a player reads where zz-Bea's pair was recorded as not turning up. */
const DID_NOT_COME = "Not saved. The organizer recorded that zz-Bea did not turn up for this match. Reload to see it. If that is wrong, tell the organizer.";
/** What the import's list says of a row it left alone. */
const LEFT_IN_THE_FILE =
  "zz-Ann v zz-Bea: left as it was, because zz-Bea conceded this match. If the file is right, undo the concession and import again.";
const REPLACED = "zz-Ann v zz-Bea: zz-Bea's concession was replaced by zz-Bea won 2&1, entered by zz-Dee.";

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

/** zz-Bea won 2&1, typed over the matches this screen names, on a page that drew this concession. `undefined`: a page that does not say. */
type Door = { door: string; twoAndOne: (from?: Won[][], drew?: string) => Promise<Answer> };
const signedIn = (who: Who, winner: "A" | "B", margin: string, from?: Won[][], drew?: string) => {
  Object.assign(session, { email: at(who), name: NAME[who], role: "player", viewRole: "player" });
  return answered(() => keepMyMatchResult(matchId, winner, margin, null, from, undefined, undefined, drew));
};
const byTheCode = (who: Who, winner: "A" | "B", margin: string, from?: Won[][], drew?: string) => {
  play = { eventId, stageId, playerId: p[who], playerName: NAME[who], roundLabel: "Round 1" };
  const says = { ...(from === undefined ? {} : { startedFrom: from }), ...(drew === undefined ? {} : { concession: drew }) };
  return answered(() => savePlayMatchResult(matchId, winner, margin, says));
};
const PHONES: Door[] = [
  {
    door: "zz-Bea's phone, signed in",
    twoAndOne: (from, drew) => signedIn("bea", "B", "2&1", from, drew),
  },
  {
    door: "zz-Bea's phone, on the round code",
    twoAndOne: (from, drew) => byTheCode("bea", "B", "2&1", from, drew),
  },
];
const DESK: Door = { door: "the desk", twoAndOne: (from, drew) => (atTheDesk(), answered(() => applyMatchResult(matchId, "B", "2&1", null, from, undefined, drew))) };
/** An organizer keeping the match on a phone: staff, at the player's door. */
const STAFF_PHONE: Door = {
  door: "an organizer's phone",
  twoAndOne: (from, drew) => (atTheDesk(), answered(() => keepMyMatchResult(matchId, "B", "2&1", null, from, undefined, undefined, drew))),
};
const EVERY_DOOR = [...PHONES, DESK];

/** 2&1 to zz-Bea, counted off the row: two holes up, one hole never played, and a result rather than a card. */
function isTwoAndOneToBea(r: Row) {
  const holes = JSON.parse(r.holes) as Won[];
  const of = (side: Won) => holes.filter((h) => h === side).length;
  expect({ up: of("B") - of("A"), notPlayed: of(null), aResult: readResultOnly(r) !== null }).toEqual({ up: 2, notPlayed: 1, aResult: true });
}
const linesOnTheRecord = async () => (await recentChanges(eventId)).map((c) => c.what).filter((what) => what.includes("was not taken"));
const replacedOnTheRecord = async () => (await recentChanges(eventId)).map((c) => c.what).filter((what) => what.includes("was replaced by"));

/** The concession stands, and the player is told so and nothing else. Soft, so a red row prints every part of it that is wrong. */
async function theConcessionStands(left: Row, gave: Who, answer: Answer, inBetween = true) {
  if (inBetween) landed();
  else expect(meanwhile.ran, "STAGING: it was recorded before the press").toBe(0);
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

  // Until sheet s this was a page that might take off the one it saw, with zz-Ann's landing in between. A player takes neither
  // off, so the press meets whichever stands, and he is told that name.
  it("the wrong name put right, zz-Bea first and then zz-Ann, under a page that drew zz-Bea's: zz-Ann's concession stands, by name", async () => {
    await theOrganizerRecords("bea");
    await theOrganizerRecords("ann");
    const left = await row();
    await theConcessionStands(left, "ann", await twoAndOne([UNDER_WAY], p.bea), false);
  });

  // The review of ac670efed, points 1 and 2: a hole tapped and taken off while the refusal is on its way sends the same result
  // again at once, and a refusal lost on its way back sends it about 15 seconds later. Nobody pressed anything.
  it("the phone's queue sends the same copy again, at once and later: refused every time, and one line on the record", async () => {
    const meets = meanwhileTheOrganizerRecords("bea");
    const first = await twoAndOne([UNDER_WAY]);
    await theConcessionStands(meets.left(), "bea", first);
    for (const again of ["at once", "15 seconds later"]) {
      const answer = await twoAndOne([UNDER_WAY]);
      expect(answer, again).toMatchObject({ ok: false, error: notTaken("bea") });
      expect(sendFate(answer), `${again}: the copy leaves the queue`).toBe("forgotten");
    }
    expect(await row()).toEqual(meets.left());
    expect(await linesOnTheRecord(), "a line for every time the phone tried").toEqual([ON_THE_RECORD]);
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

    expect(await DESK.twoAndOne([answer.changed!.holes], answer.match!.forfeitedBy), "Replace it: yes, to the concession the question named").toMatchObject({ ok: true });
    const now = await row();
    expect(now.forfeitedBy, "the Committee took the concession off").toBe("");
    isTwoAndOneToBea(now);
  });

  it("before that yes the organizer puts the name right, to zz-Ann: asked again, naming zz-Ann, and the first yes writes nothing", async () => {
    const yesFor = (who: Who) => (atTheDesk(), answered(() => applyMatchResult(matchId, "B", "2&1", null, [UNDER_WAY], undefined, p[who])));
    meanwhileTheOrganizerRecords("bea");
    expect((await DESK.twoAndOne([UNDER_WAY])).match, "STAGING: the first question is about zz-Bea").toMatchObject({ forfeitedBy: p.bea });
    landed();
    await theOrganizerRecords("ann");
    const left = await row();
    const answer = await yesFor("bea");
    expect.soft(await row(), "a yes about zz-Bea wrote over zz-Ann's concession").toEqual(left);
    expect(answer).toMatchObject({ ok: false, changed: { holes: UNDER_WAY, result: true, conceded: true }, match: { forfeitedBy: p.ann } });
    expect(await replacedOnTheRecord()).toEqual([]);

    expect(await yesFor("ann"), "and yes to that").toMatchObject({ ok: true });
    const now = await row();
    expect(now.forfeitedBy).toBe("");
    isTwoAndOneToBea(now);
    expect(await replacedOnTheRecord()).toEqual([REPLACED.replace("zz-Bea's", "zz-Ann's")]);
  });

  // The review of ac670efed, point 3: the same side is in the same column, and the yes was not about this.
  it.each([
    { when: "before the club reads the yes", early: true },
    { when: "between that read and the write", early: false },
  ])("while the question is open the concession is taken back and the same pair marked as not turning up, $when: the yes takes nothing off", async ({ early }) => {
    const absent = async () => void (await prisma.match.update({ where: { id: matchId }, data: absenceWritten(p.bea, "loses", 18) }));
    await theOrganizerRecords("bea");
    expect(await DESK.twoAndOne([UNDER_WAY], ""), "STAGING: asked about the concession").toMatchObject({ changed: { conceded: true } });
    if (early) await absent();
    else meanwhile.run = () => prisma.$executeRaw`UPDATE "Match" SET "absentSide" = ${p.bea} WHERE "id" = ${matchId}`;
    const answer = await DESK.twoAndOne([UNDER_WAY], p.bea);
    if (!early) landed();
    expect(answer).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE, match: { forfeitedBy: p.bea, absentSide: p.bea } });
    const now = await row();
    expect([now.forfeitedBy, now.absentSide, now.resultOnly]).toEqual([p.bea, p.bea, ""]);
    expect(await replacedOnTheRecord()).toEqual([]);
  });

  it("CONTROL: with nothing in between, 2&1 is saved", async () => {
    expect(await DESK.twoAndOne([UNDER_WAY])).toMatchObject({ ok: true });
    isTwoAndOneToBea(await row());
  });
});

/* ════════════ B. RECORDED BEFORE THE PRESS, ON A PAGE FROM BEFORE IT (sheet s, 1f) ════════════ */

describe.each(PHONES)("$door, on a page from before the concession", ({ twoAndOne }) => {
  it("cases 1 and 2: no hole is stored, zz-Bea did not come, and her 2&1 of the match they played anyway is not taken", async () => {
    await clubHolds(NONE);
    await theOrganizerRecords("bea");
    const left = await row();
    await theConcessionStands(left, "bea", await twoAndOne([NONE]), false);
  });

  it("the same as it is being saved: no hole stored either", async () => {
    await clubHolds(NONE);
    const meets = meanwhileTheOrganizerRecords("bea");
    const answer = await twoAndOne([NONE]);
    await theConcessionStands(meets.left(), "bea", answer);
  });

  it("case 3: pressed again on the same screen, and again after a reload that drew the concession: refused each time, and one line", async () => {
    await clubHolds(NONE);
    await theOrganizerRecords("bea");
    const left = await row();
    for (const [press, drew] of [["the first", undefined], ["the same screen", ""], ["reloaded", p.bea]] as const) {
      const answer = await twoAndOne([NONE], drew);
      expect(answer, press).toMatchObject({ ok: false, error: notTaken("bea") });
      expect(answer.changed, press).toBeUndefined();
    }
    expect(await row()).toEqual(left);
    expect(await linesOnTheRecord()).toEqual([ON_THE_RECORD]);
  });

  it("a second concession is a ruling of its own: what is sent over that one has a line of its own", async () => {
    await theOrganizerRecords("bea");
    await twoAndOne([UNDER_WAY]);
    await theOrganizerRecords("");
    await theOrganizerRecords("bea");
    await twoAndOne([UNDER_WAY]);
    expect(await linesOnTheRecord()).toEqual([ON_THE_RECORD, ON_THE_RECORD]);
  });

  it("case 16: zz-Bea's pair was marked as not turning up, and loses: the absence stands, in its own words", async () => {
    // The row as the league writes it (`absenceWritten`), for the side of this match.
    await prisma.match.update({ where: { id: matchId }, data: absenceWritten(p.bea, "loses", 18) });
    const left = await row();
    const answer = await twoAndOne([NONE]);
    expect(answer).toMatchObject({ ok: false, error: DID_NOT_COME });
    expect(answer.changed).toBeUndefined();
    expect(sendFate(answer), "the club has none of it, so the phone keeps it and stops").toBe("kept");
    expect(await row()).toEqual(left);
    expect(await linesOnTheRecord(), "nobody conceded, so no line says so").toEqual([]);
  });

  it("case 12: taken back since a page that drew it: the match has changed, and nothing is written; but the same 2&1 already in is a yes", async () => {
    const answer = await twoAndOne([UNDER_WAY], p.bea);
    expect(answer).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE, match: { forfeitedBy: "", holes: JSON.stringify(UNDER_WAY) } });
    expect(sendFate(answer), "what the copy says it drew never changes, so no other try can be taken").toBe("kept");
    expect((await row()).holes).toBe(JSON.stringify(UNDER_WAY));
    expect(await twoAndOne([UNDER_WAY]), "STAGING: 2&1 goes in").toMatchObject({ ok: true });
    const left = await row();
    expect(await twoAndOne([UNDER_WAY], p.bea)).toMatchObject({ ok: true });
    expect(await row()).toEqual(left);
  });
});

describe.each([
  { door: "zz-Ann's phone, signed in", send: signedIn },
  { door: "zz-Ann's phone, on the round code", send: byTheCode },
])("$door: case 5, the same winner", ({ send }) => {
  it("three up after fifteen, zz-Bea concedes; zz-Ann's older page sends “zz-Ann won 3&2”: she has won by concession, and nothing is written", async () => {
    await clubHolds(THREE_UP_AFTER_15);
    await theOrganizerRecords("bea");
    const left = await row();
    const answer = await send("ann", "A", "3&2", [THREE_UP_AFTER_15]);
    expect(answer).toMatchObject({ ok: false, error: notTaken("bea") });
    expect(await row()).toEqual(left);
    expect(await linesOnTheRecord()).toEqual([ON_THE_RECORD.replace("zz-Bea's phone (zz-Bea won 2&1)", "zz-Ann's phone (zz-Ann won 3&2)")]);
  });
});

it("the card every phone is drawn from says whose concession it shows, for a press on it to say", async () => {
  const kept = async () => (await matchCardFor({ match: await row() })).match;
  const drew = async () => (await kept()).concession;
  expect(await drew()).toBe("");
  expect((await kept()).concededBy, "CONTROL: nobody conceded").toBeNull();
  await theOrganizerRecords("bea");
  expect(await drew()).toBe(p.bea);
  expect((await kept()).concededBy).toEqual({ side: "B", absent: false });
  const absent = await prisma.match.update({ where: { id: matchId }, data: absenceWritten(p.bea, "loses", 18) });
  expect([await drew(), concessionMark(absent) === p.bea]).toEqual([concessionMark(absent), false]);
  expect((await kept()).concededBy).toEqual({ side: "B", absent: true });
});

describe("the desk, and a concession recorded before the press", () => {
  it("case 6: asked, and a no writes nothing; asked again at the next press; yes replaces it, and the record says so", async () => {
    await theOrganizerRecords("bea");
    const left = await row();
    for (const press of ["the first", "the same screen again"]) {
      const answer = await DESK.twoAndOne([UNDER_WAY], "");
      expect(answer, press).toMatchObject({ ok: false, error: STAFF_TOLD, changed: { holes: UNDER_WAY, result: true, conceded: true }, match: { forfeitedBy: p.bea } });
      expect(resultOverWords(answer.changed!, "zz-Bea conceded", "zz-Bea won 2&1")).toEqual({ ask: ASKED_AT_THE_DESK, kept: AFTER_A_NO });
    }
    expect([await row(), await replacedOnTheRecord()]).toEqual([left, []]);
    expect(await DESK.twoAndOne([UNDER_WAY], p.bea), "yes").toMatchObject({ ok: true });
    const now = await row();
    expect([now.forfeitedBy, now.scoreStatus]).toEqual(["", "pending"]);
    isTwoAndOneToBea(now);
    expect(await replacedOnTheRecord()).toEqual([REPLACED]);
  });

  it("case 7: before her yes the organizer undoes it and records that zz-Ann conceded: asked again, by that name", async () => {
    await theOrganizerRecords("bea");
    expect((await DESK.twoAndOne([UNDER_WAY], "")).match, "STAGING: the first question is about zz-Bea").toMatchObject({ forfeitedBy: p.bea });
    await theOrganizerRecords("");
    await theOrganizerRecords("ann");
    const left = await row();
    expect(await DESK.twoAndOne([UNDER_WAY], p.bea)).toMatchObject({ ok: false, error: STAFF_TOLD.replace("zz-Bea conceded", "zz-Ann conceded"), match: { forfeitedBy: p.ann } });
    expect(await row()).toEqual(left);
  });

  it.each([DESK, STAFF_PHONE])("case 11, CONTROL, $door: a page that draws “Conceded by zz-Bea”, the wrong name: saved, the concession off, no question", async ({ twoAndOne }) => {
    await theOrganizerRecords("bea");
    expect(await twoAndOne([UNDER_WAY], p.bea)).toMatchObject({ ok: true });
    const now = await row();
    expect(now.forfeitedBy).toBe("");
    isTwoAndOneToBea(now);
    expect([await linesOnTheRecord(), await replacedOnTheRecord()]).toEqual([[], [REPLACED]]);
  });

  it("case 12: the organizer undoes it under a page that drew it: the match has changed; and where 2&1 is already in, that is a yes", async () => {
    const answer = await DESK.twoAndOne([UNDER_WAY], p.bea);
    expect(answer).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE, match: { forfeitedBy: "", holes: JSON.stringify(UNDER_WAY) } });
    expect(answer.changed).toBeUndefined();
    expect((await row()).holes).toBe(JSON.stringify(UNDER_WAY));
    expect(await DESK.twoAndOne([UNDER_WAY]), "STAGING: 2&1 goes in").toMatchObject({ ok: true });
    const left = await row();
    expect(await DESK.twoAndOne([UNDER_WAY], p.bea)).toMatchObject({ ok: true });
    expect(await row(), "nothing written a second time").toEqual(left);
  });

  it("taken back between the read and the write of a page that drew it: the match has changed, and nobody is told of a sign-off", async () => {
    await theOrganizerRecords("bea");
    meanwhileTheOrganizerRecords("");
    const answer = await DESK.twoAndOne([UNDER_WAY], p.bea);
    landed();
    expect(answer).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
    const now = await row();
    expect([now.forfeitedBy, now.holes]).toEqual(["", JSON.stringify(UNDER_WAY)]);
  });

  it.each([DESK, STAFF_PHONE])("case 17, $door: a page from before this says nothing, opened after the concession: the sentence for it, and reloaded it is as case 11", async ({ twoAndOne }) => {
    await theOrganizerRecords("bea");
    const left = await row();
    expect(await twoAndOne([UNDER_WAY])).toMatchObject({ ok: false, error: STAFF_TOLD });
    expect(await row()).toEqual(left);
    expect(await twoAndOne([UNDER_WAY], p.bea)).toMatchObject({ ok: true });
    isTwoAndOneToBea(await row());
  });

  it("case 18: the older page's Clear is refused, and its result then goes as case 6", async () => {
    await theOrganizerRecords("bea");
    const left = await row();
    atTheDesk();
    expect((await answered(() => clearMatch(matchId, undefined, [UNDER_WAY], ""))).ok, "a Clear that names no concession").toBe(false);
    expect(await DESK.twoAndOne([UNDER_WAY], "")).toMatchObject({ ok: false, changed: { conceded: true } });
    expect(await row()).toEqual(left);
  });

  /*
   * HALVED, THEN CONCEDED, THEN A HOLE TAPPED AND TAKEN OFF (24 Dec 2026, second pass). A match won on its card cannot be conceded, so
   * the typed result under a concession is a halved one, as before a play-off that is not on the card. An organizer keeps it on a phone
   * whose page draws the concession. The 2nd is tapped, its answer is lost, and it is taken off: the phone sends Halved back by itself,
   * and says that nothing was drawn, because only a person's press of a result says what its page drew. That the phone does say so is
   * `a-concession-stands-on-the-phone.test.tsx`; here is what the club does with it, on real rows.
   */
  it("an organizer's phone, a halved match that zz-Ann conceded, the 2nd tapped and taken off: her concession stands, and no line says it was replaced", async () => {
    atTheDesk();
    expect(await applyMatchResult(matchId, "H", "", null, [UNDER_WAY]), "STAGING: Halved goes in").toMatchObject({ ok: true });
    const halved = JSON.parse((await row()).holes) as Won[];
    expect(halved, "STAGING").toEqual(LEVEL);
    await theOrganizerRecords("ann");
    const tapped = won(null, "B");
    expect(await answered(() => keepMyMatchHoles(matchId, tapped, halved)), "the 2nd, tapped").toMatchObject({ ok: true });
    const left = await row();
    expect([left.forfeitedBy, left.holes, readResultOnly(left)], "a hole won takes no concession off").toEqual([p.ann, JSON.stringify(tapped), null]);
    const goesBack = (drew: string, unpressed?: true) => answered(() => keepMyMatchResult(matchId, "H", "", null, [halved, tapped], undefined, undefined, drew, unpressed));

    const byItself = await goesBack("", true);
    expect(byItself).toMatchObject({ ok: false, error: STAFF_TOLD.replace("zz-Bea conceded", "zz-Ann conceded") });
    expect(byItself.changed, "a phone would ask about a result nobody pressed").toBeUndefined();
    expect(sendFate(byItself), "with no mark the phone sends it again by itself").toBe("forgotten");
    expect(await row(), "nothing is written over the concession").toEqual(left);
    expect(await replacedOnTheRecord()).toEqual([]);
    expect((await matchCardFor({ match: await row() })).match.concededBy, "the page opened again says who conceded").toEqual({ side: "A", absent: false });

    // CONTROL: what the phone used to say of that page. It is a yes, and a yes is a person's.
    expect(await goesBack(p.ann), "CONTROL: the same result pressed by hand, on that page").toMatchObject({ ok: true });
    const now = await row();
    expect([now.forfeitedBy, now.holes]).toEqual(["", JSON.stringify(LEVEL)]);
    expect(await replacedOnTheRecord()).toHaveLength(1);
  });

  it("a pair that did not turn up, on a page that did not draw it: the match has changed, and nothing is written; on one that did, it is taken off", async () => {
    await prisma.match.update({ where: { id: matchId }, data: absenceWritten(p.bea, "loses", 18) });
    const left = await row();
    expect(await DESK.twoAndOne([NONE], "")).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE, match: { forfeitedBy: p.bea } });
    expect(await row()).toEqual(left);
    expect(await DESK.twoAndOne([NONE], concessionMark(left)), "reloaded, the page draws it").toMatchObject({ ok: true });
    const now = await row();
    expect([now.forfeitedBy, now.absentSide]).toEqual(["", ""]);
    expect(await replacedOnTheRecord(), "nobody conceded, so no line says so").toEqual([]);
  });
});

describe("case 13: a file of results", () => {
  type FileRow = { aId: string; bId: string; winner: "A" | "B"; margin: string };
  /** Two more matches of the round, for the file's good rows. */
  async function twoMore(): Promise<{ rows: FileRow[]; matches: string[]; players: string[] }> {
    const players: string[] = [];
    for (const [i, name] of ["zz-Cat", "zz-Eve", "zz-Fay", "zz-Gil"].entries()) {
      players.push((await prisma.player.create({ data: { eventId, name, email: at(name.slice(3).toLowerCase()), handicap: 0, seed: 3 + i, status: "confirmed" } })).id);
    }
    const rows: FileRow[] = [];
    const matches: string[] = [];
    const { groupId } = await row();
    for (const [aId, bId] of [[players[0], players[1]], [players[2], players[3]]]) {
      matches.push((await prisma.match.create({ data: { eventId, stageId, groupId, round: 1, playerAId: aId, playerBId: bId, holes: JSON.stringify(NONE) } })).id);
      rows.push({ aId, bId, winner: "A", margin: "3&2" });
    }
    return { rows, matches, players };
  }
  const beasRow = (): FileRow => ({ aId: p.ann, bId: p.bea, winner: "B", margin: "2&1" });

  it.each([
    { when: "before the file", early: true },
    { when: "between the row's read and its write", early: false },
  ])("zz-Bea conceded $when: her row is left as it was and listed, and the two good rows go in", async ({ early }) => {
    const more = await twoMore();
    try {
      let left: () => Row;
      if (early) {
        await theOrganizerRecords("bea");
        const signed = await prisma.match.update({ where: { id: matchId }, data: { scoreStatus: "confirmed", confirmedBy: "zz-Dee" } });
        left = () => signed;
      } else {
        left = meanwhileTheOrganizerRecords("bea").left;
      }
      atTheDesk();
      // Her row is the first of the file, so what lands between a read and a write lands on it.
      expect(await importScores(stageId, "match-results", [beasRow(), ...more.rows])).toMatchObject({ ok: true, written: 2, problems: [LEFT_IN_THE_FILE] });
      if (!early) landed();
      expect(await row(), "the concession, and any sign-off, untouched").toEqual(left());
      const filed = await prisma.match.findMany({ where: { id: { in: more.matches } } });
      expect(filed.map((m) => readResultOnly(m) !== null)).toEqual([true, true]);
      expect([await linesOnTheRecord(), await replacedOnTheRecord()], "the list says it at the press; Recent changes does not").toEqual([[], []]);
    } finally {
      await prisma.match.deleteMany({ where: { id: { in: more.matches } } });
      await prisma.player.deleteMany({ where: { id: { in: more.players } } });
    }
  });

  it("CONTROL: with nobody conceding, her row goes in", async () => {
    atTheDesk();
    expect(await importScores(stageId, "match-results", [beasRow()])).toMatchObject({ ok: true, written: 1 });
    isTwoAndOneToBea(await row());
  });
});

/* ════════════ CONTROLS: what the cure must leave as it is ════════════ */

describe.each(EVERY_DOOR)("CONTROLS, $door", ({ door, twoAndOne }) => {
  it("case 15: in a cup the concession is the organizer's and outlives what is sent, landing in that moment or there before", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { type: "Team Session" } });
    try {
      await theOrganizerRecords("bea");
      expect(await twoAndOne([UNDER_WAY]), `${door}: the result is stored beside it`).toMatchObject({ ok: true });
      const beside = await row();
      expect(beside.forfeitedBy, "the point goes by the concession").toBe(p.bea);
      isTwoAndOneToBea(beside);
      await clubHolds(UNDER_WAY);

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
