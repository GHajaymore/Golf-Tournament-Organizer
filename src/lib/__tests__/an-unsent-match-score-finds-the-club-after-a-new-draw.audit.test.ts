import "dotenv/config";
import { isValidElement, type ReactElement } from "react";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { outOfDateWords } from "@/lib/domain/card-write";
import { LINEUP_HIDDEN } from "@/lib/domain/cup-lineup";
import { ORGANIZER_KEEPS_THIS_ROUND } from "@/lib/domain/round-scoring";

/**
 * AN UNSENT SCORE FOR A MATCH THE PAGE NO LONGER DRAWS, ON REAL ROWS (Test Engineer, 23 Dec 2026, before the build).
 *
 * What the phone's own file (the same name, `.test.tsx`) cannot hold:
 *
 *   1. WHAT THE CLUB IS TOLD. The block only sends the copy as it was made; that the club then writes a line, and tells Bea
 *      she is no longer in the final, is the doors' own work and is there already. CONTROL: green on the base at three of the
 *      four doors a copy can go through. If one of them asked "is she in this match?" first, every stranded copy would end as a
 *      card kept on her phone and the committee would never hear of it. The fourth, a TAPPED card at the round code, is RED: the
 *      app chose the name that phone is open under, so the phone is told of "this phone's" hole and the club of "a phone at
 *      the round code" (Golf, 23 Dec evening, sections 3a and 4).
 *   2. WHICH REFUSALS ARE ONLY FOR NOW (Golf 3c, and 5.3d for the player who has left the field, which is not one): the eight
 *      returns the phone waits on instead of putting the card away.
 *   3. WHAT EACH PAGE SAYS IT KNOWS. `mine`: every match of Bea's, not the one it draws and not only those it may show: a copy
 *      for a match she still has is its own card's to send. `offered`, at the round code: the round's matches with their pairs,
 *      which is how the phone knows a match is gone (Golf 5.2: one condition, so nothing of who can be chosen by name). RED on
 *      the base: the pages say neither.
 *
 * A MATCH OF TWO SIDES IS NEVER DRAWN AGAIN TODAY: the only writer of `drawnFrom` (`services/round-cards.ts`) keeps two PLAYERS. So
 * Golf 5.4's words for sides have no row: there is no press that reaches them. The sides rows below hold what does happen.
 *
 * Bea keeps the final, Ann v Bea (Ann side A). The rule then names Cat and Ann, and the secretary draws it again.
 * Invented names, `@example.invalid`, every row under one mark and deleted after.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-unsent-match-score-finds-the-club-after-a-new-draw.audit.test.ts
 */

const TAG = "zz-unsent-redraw";
const at = (who: string) => `${TAG}.${who}@example.invalid`;
const session = { eventId: "", email: at("secretary"), viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: `${TAG}-user`, accountId: "" };
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
/** No session because its player has left the field, and not because the code ran out. */
let leftTheField = false;
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", async (original) => ({ ...(await original<object>()), getPlaySession: async () => play, resolvePlay: async () => (play ? { session: play } : { session: null, leftTheField }), createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/page-helpers", async (original) => ({ ...(await original<object>()), requirePlayingViewer: async () => ({ ...session, guest: null }) }));

const { createSingleMatch, keepMyMatchHoles, keepMyMatchCard, keepMyMatchResult } = await import("@/app/actions/tournament");
const { savePlayMatchHoles, savePlayMatchCard, savePlayMatchResult } = await import("@/app/actions/play");
const { refuseScoreWriteIfCompleted } = await import("@/lib/services/tournament-status");
const { default: MyMatchPage } = await import("@/app/(player)/me/match/page");
const { default: PlayPage } = await import("@/app/play/page");
const { KeptCards } = await import("@/components/KeptCards");
const { PlayClient } = await import("@/components/PlayClient");

const prisma = new PrismaClient();
type Won = "A" | "B" | "H" | null;
type Answer = { ok: boolean; error?: string; forGood?: true };
const PARS = new Array(18).fill(4);
const NONE: Won[] = new Array(18).fill(null);
const BLANK: (number | null)[] = new Array(18).fill(null);

const asStaff = () => void Object.assign(session, { email: at("secretary"), role: "admin", viewRole: "admin", name: `${TAG} secretary` });
const asBea = () => void Object.assign(session, { email: at("bea"), role: "player", viewRole: "player", name: `${TAG} bea` });

async function cleanup() {
  const clubs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(cleanup, 60_000);
beforeEach(() => {
  play = null;
  leftTheField = false;
  asStaff();
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

let n = 0;
type Who = "ann" | "bea" | "cat" | "dan";
/**
 * A live tournament whose one round is the final, made Ann v Bea by the secretary's own press. The secretary PICKED the two, so what a
 * person is told calls it "this match": "this final" is said only where the round's own rule makes it one (Golf 1-g, 22 Dec 2026;
 * `matchCalledOf`). The same doors on a final by its rule: `a-final-drawn-again-takes-no-old-score.audit.test.ts`.
 */
async function final(keptBy: "holes" | "cards" = "holes") {
  n += 1;
  asStaff();
  const org = await prisma.organization.create({ data: { name: `${TAG} ${n} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} ${n}`, status: "live", launchedAt: new Date(), shape: "single", format: "match",
      dates: "", course: `${TAG} course`, city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}-${n}-${Date.now()}`,
      scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(PARS.map((_, i) => i + 1)),
    },
  });
  const eventId = event.id;
  session.eventId = eventId;
  const group = await prisma.group.create({ data: { eventId, name: "Flight 1", position: 0 } });
  // Dan is in the field and in neither pair, before or after.
  const ids = {} as Record<Who, string>;
  for (const [i, who] of (["ann", "bea", "cat", "dan"] as const).entries()) {
    ids[who] = (await prisma.player.create({ data: { eventId, groupId: group.id, name: `${TAG} ${who}`, email: at(who), seed: i + 1, handicap: 10, status: "confirmed" } })).id;
    await prisma.account.create({ data: { eventId, email: at(who), name: `${TAG} ${who}`, role: "player" } });
  }
  await prisma.account.create({ data: { eventId, email: at("secretary"), name: `${TAG} secretary`, role: "admin" } });
  const rule = (a: string, b: string) => JSON.stringify({ kind: "named", a, b });
  const stage = await prisma.stage.create({
    data: {
      eventId, position: 0, type: "Single Match Stage", format: "Match Play", holes: 18, scoringBasis: "gross",
      scoreInput: keptBy === "cards" ? "gross-cards" : "hole-results", singleMatchRule: rule(ids.ann, ids.bea),
    },
  });
  expect(await createSingleMatch(stage.id)).toEqual({ ok: true });
  const match = await prisma.match.findFirstOrThrow({ where: { eventId, stageId: stage.id } });
  expect([match.playerAId, match.playerBId], "CONTROL: the final is Ann v Bea, Ann side A").toEqual([ids.ann, ids.bea]);
  const drawAgain = async () => {
    asStaff();
    await prisma.stage.update({ where: { id: stage.id }, data: { singleMatchRule: rule(ids.cat, ids.ann) } });
    expect(await createSingleMatch(stage.id, true)).toEqual({ ok: true });
    const now = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect([now.playerAId, now.playerBId], "CONTROL: drawn again as Cat v Ann").toEqual([ids.cat, ids.ann]);
  };
  /** Another round of the same tournament, with matches in it. */
  const round = async (type: string, lineupPublished: boolean, pairs: Array<[string, string]>, by: "holes" | "cards" = "holes") => {
    const scoreInput = by === "cards" ? "gross-cards" : "hole-results";
    const s = await prisma.stage.create({ data: { eventId, position: 1, type, format: "Match Play", holes: 18, scoringBasis: "gross", scoreInput, lineupPublished } });
    const matches: string[] = [];
    for (const [a, b] of pairs) matches.push((await prisma.match.create({ data: { eventId, stageId: s.id, groupId: group.id, round: 1, playerAId: a, playerBId: b, holes: JSON.stringify(NONE) } })).id);
    return { stageId: s.id, matches };
  };
  const atTheCode = (who: Who, stageId = stage.id) => void (play = { eventId, stageId, playerId: ids[who], playerName: `${TAG} ${who}`, roundLabel: "Final" });
  const beaAtTheCode = (stageId = stage.id) => atTheCode("bea", stageId);
  return { orgId: org.id, eventId, stageId: stage.id, matchId: match.id, ids, drawAgain, round, atTheCode, beaAtTheCode };
}
type Final = Awaited<ReturnType<typeof final>>;

/** Every mark an answer carries, by name: what decides whether the phone keeps its copy, forgets it or waits. */
const marksOn = (res: Answer): string[] => {
  const said = res as Answer & { stopped?: unknown; wait?: unknown };
  return [...(said.forGood ? ["forGood"] : []), ...(said.stopped !== undefined ? ["stopped"] : []), ...(said.wait !== undefined ? [`wait: ${String(said.wait)}`] : [])];
};
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const [ANN, BEA, CAT] = ["ann", "bea", "cat"].map((who) => literal(`${TAG} ${who}`));
/** The ruling's sentence for a player no longer in it, and the club's line for a send that says its pair. */
const toldBea = (what: string) => new RegExp(`^This match was drawn again and you are no longer in it: it is now ${CAT} v ${ANN}\\. ${what} not saved, and the club has been told\\.$`, "i");
const clubsLine = (what: string, ends: string) => new RegExp(`^${BEA}['’]s phone sent ${what} for ${ANN} v ${BEA}, after the match was drawn again as ${CAT} v ${ANN}\\. ${ends} not saved\\.$`, "i");
/** Any club line for a refused press, in both its first words. */
const PHONE_SENT = /phone (?:at the round code )?sent/i;
/** A tapped card at the round code: nobody knows who held the phone, so it is told of "this phone's" and the club of no name. */
const HOLES_AT_THE_CODE = {
  told: new RegExp(`^This match was drawn again: it is now ${CAT} v ${ANN}\\. This phone['’]s ["“]hole 1 won by ${ANN}["”] was not saved, and the club has been told\\.$`, "i"),
  line: new RegExp(`^A phone at the round code sent hole 1 won by ${ANN} for ${ANN} v ${BEA}, after the match was drawn again as ${CAT} v ${ANN}\\. It was not saved\\.$`, "i"),
};
const HOLES = { told: toldBea(`Your ["“]hole 1 won by ${ANN}["”] was`), line: clubsLine(`hole 1 won by ${ANN}`, "It was") };
const SCORES = { told: toldBea("Your scores for holes 1 and 2 were"), line: clubsLine(`${BEA}['’]s scores, hole 1: 5, hole 2: 4,`, "They were") };
const ONE_WON: Won[] = NONE.map((_, i) => (i === 0 ? "A" : null));
const TWO_SCORES = BLANK.map((_, i) => (i === 0 ? 5 : i === 1 ? 4 : null));

describe("the copy as it was made, sent by Bea after the redraw (CONTROL: green on the base, but for the round code's tapped card: RED)", () => {
  type Row = { door: string; keptBy: "holes" | "cards"; says: { told: RegExp; line: RegExp }; send: (w: Final, seen: [string, string]) => Promise<Answer> };
  const ROWS: Row[] = [
    { door: "My match, tapped", keptBy: "holes", says: HOLES, send: (w, seen) => keepMyMatchHoles(w.matchId, ONE_WON, NONE, seen, w.eventId) as Promise<Answer> },
    { door: "My match, her strokes", keptBy: "cards", says: SCORES, send: (w, seen) => keepMyMatchCard(w.matchId, TWO_SCORES, BLANK, seen, w.eventId) as Promise<Answer> },
    { door: "the round code, tapped", keptBy: "holes", says: HOLES_AT_THE_CODE, send: (w, seen) => savePlayMatchHoles(w.matchId, ONE_WON, { readHoles: NONE, seen, madeIn: `${w.eventId}|${w.stageId}` }) as Promise<Answer> },
    { door: "the round code, her strokes", keptBy: "cards", says: SCORES, send: (w, seen) => savePlayMatchCard(w.matchId, TWO_SCORES, { read: BLANK, seen, madeIn: `${w.eventId}|${w.stageId}` }) as Promise<Answer> },
  ];
  it.each(ROWS)("$door: told in the ruled words, for good; ONE club line with what it held and Ann v Bea; nothing on Cat v Ann; the same send again adds no line", async ({ keptBy, says, send }) => {
    const w = await final(keptBy);
    await w.drawAgain();
    asBea();
    w.beaAtTheCode();
    for (const time of ["first", "second"]) {
      const res = await send(w, [w.ids.ann, w.ids.bea]);
      expect(res.ok, `the ${time} send was TAKEN for a pair that is no longer drawn`).toBe(false);
      expect(res.error, `the ${time} send is not answered in the ruling's words`).toMatch(says.told);
      expect(res.forGood, `the ${time} send is not marked as the last word: the phone would keep the card and say nobody was told`).toBe(true);
    }
    const lines = (await prisma.auditLog.findMany({ where: { eventId: w.eventId }, select: { detail: true } })).map((l) => l.detail).filter((d) => PHONE_SENT.test(d));
    expect(lines, "not ONE line in Recent changes").toHaveLength(1);
    expect(lines[0]).toMatch(says.line);
    const now = await prisma.match.findUniqueOrThrow({ where: { id: w.matchId } });
    expect(JSON.parse(now.holes), "Bea's hole is on Cat v Ann").toEqual(NONE);
    const cards = await prisma.matchScorecard.findMany({ where: { matchId: w.matchId }, select: { strokes: true } });
    expect(cards.filter((c) => (JSON.parse(c.strokes) as unknown[]).some((v) => v !== null)), "Bea's strokes are on Cat v Ann").toEqual([]);
  });
});

const clubLines = async (w: Final) => (await prisma.auditLog.findMany({ where: { eventId: w.eventId }, select: { detail: true } })).map((l) => l.detail).filter((d) => PHONE_SENT.test(d));

/**
 * S4b (Golf 3a). By hand: a tapped match opens at the round code as its first player, so two phones that kept Ann v Bea are both
 * "Ann", in the final before and after; and a phone whose new match was opened first is "Cat". And one opened as Dan, who was never
 * in either pair: the copy says it was made at this round's code, for a pair the match really had, so the club is told (Golf 5.1).
 * One hole, one answer, one line.
 */
it("S4b. the round code, tapped, the final drawn again without Bea: whatever name the phone is open under, the same answer with no 'you', and ONE club line naming nobody's phone (RED on the base)", async () => {
  const w = await final();
  await w.drawAgain();
  for (const who of ["ann", "cat", "dan"] as const) {
    w.atTheCode(who);
    const res = (await savePlayMatchHoles(w.matchId, ONE_WON, { readHoles: NONE, seen: [w.ids.ann, w.ids.bea], madeIn: `${w.eventId}|${w.stageId}` })) as Answer;
    expect(res.ok, `opened as ${who}: TAKEN for Cat v Ann`).toBe(false);
    expect(res.error, `opened as ${who}`).toMatch(HOLES_AT_THE_CODE.told);
    expect(res.forGood).toBe(true);
  }
  const lines = await clubLines(w);
  expect(lines, "one hole, told to the club once for each name the phone was opened under").toHaveLength(1);
  expect(lines[0], "a phone nobody named is said to be somebody's").toMatch(HOLES_AT_THE_CODE.line);
  expect(JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: w.matchId } })).holes), "laid on the new final").toEqual(NONE);
});

/**
 * Golf 5.2: nobody opens a name that has no match, so Bea's strokes are sent by whoever the phone is opened as next: Cat or
 * Ann, who are in the final now, or Dan, in neither pair. Whoever it is, the line is Bea's scores and nobody's phone. Cat is first: a
 * send already on the record adds no line, so a name on a later one would not be seen.
 */
it("the round code, strokes: Bea's card, sent once she is out of the final by a phone opened as Cat, then as Dan, twice, and as Ann: told as Bea's and never 'your'; ONE club line, her scores, nobody's phone (RED on the base)", async () => {
  const w = await final("cards");
  await w.drawAgain();
  for (const [time, who] of [["first, as Cat,", "cat"], ["second, as Dan,", "dan"], ["third, as Dan,", "dan"], ["fourth, as Ann,", "ann"]] as const) {
    w.atTheCode(who);
    const res = (await savePlayMatchCard(w.matchId, TWO_SCORES, { read: BLANK, seen: [w.ids.ann, w.ids.bea], madeIn: `${w.eventId}|${w.stageId}`, playerId: w.ids.bea })) as Answer;
    expect(res.ok, `the ${time} send was TAKEN for Cat v Ann`).toBe(false);
    expect(res.error, `the ${time} send`).toMatch(new RegExp(`^This match was drawn again: it is now ${CAT} v ${ANN}\\. ${BEA}['’]s scores for holes 1 and 2 were not saved, and the club has been told\\.$`, "i"));
    expect(res.forGood, "the phone would keep the card and say nobody was told").toBe(true);
  }
  const lines = await clubLines(w);
  expect(lines, "not ONE line in Recent changes").toHaveLength(1);
  expect(lines[0], "the line does not say whose scores they were, or says whose phone it was").toMatch(
    new RegExp(`^A phone at the round code sent ${BEA}['’]s scores, hole 1: 5, hole 2: 4, for ${ANN} v ${BEA}, after the match was drawn again as ${CAT} v ${ANN}\\. They were not saved\\.$`, "i"),
  );
  const cards = await prisma.matchScorecard.findMany({ where: { matchId: w.matchId }, select: { strokes: true } });
  expect(cards.filter((c) => (JSON.parse(c.strokes) as unknown[]).some((v) => v !== null)), "Bea's strokes are on Cat v Ann").toEqual([]);
});

/**
 * A MATCH OF TWO SIDES. The pair on the copy is two TEAM ids, and the match keeps them when a partner is changed, so the copy is not
 * "for a pair before": Bea is off her side, and the door says so. No mark, so the phone keeps the card with Remove, and no line.
 */
describe("a match of sides, Bea's place on her side given to Cat (CONTROL: green on the base, at all four doors)", () => {
  type Pair = [string, string];
  const SIDES: Array<{ door: string; keptBy: "holes" | "cards"; send: (w: Final, matchId: string, seen: Pair, stageId: string) => Promise<Answer> }> = [
    { door: "My match, tapped", keptBy: "holes", send: (w, m, seen) => keepMyMatchHoles(m, ONE_WON, NONE, seen, w.eventId) as Promise<Answer> },
    { door: "My match, strokes", keptBy: "cards", send: (w, m, seen) => keepMyMatchCard(m, TWO_SCORES, BLANK, seen, w.eventId) as Promise<Answer> },
    { door: "the round code, tapped", keptBy: "holes", send: (w, m, seen, s) => savePlayMatchHoles(m, ONE_WON, { readHoles: NONE, seen, madeIn: `${w.eventId}|${s}` }) as Promise<Answer> },
    { door: "the round code, strokes", keptBy: "cards", send: (w, m, seen, s) => savePlayMatchCard(m, TWO_SCORES, { read: BLANK, seen, madeIn: `${w.eventId}|${s}` }) as Promise<Answer> },
  ];
  it.each(SIDES)("$door: refused as not her match, with no mark and no club line; nothing on the match", async ({ keptBy, send }) => {
    const w = await final();
    const { stageId, matches } = await w.round("Team Session", true, [["", ""]], keptBy);
    const side = async (name: string, playerId: string) =>
      (await prisma.team.create({ data: { eventId: w.eventId, stageId, name: `${TAG} ${name}`, members: { create: [{ playerId, position: 0 }] } } })).id;
    const seen: Pair = [await side("reds", w.ids.ann), await side("blues", w.ids.bea)];
    await prisma.match.update({ where: { id: matches[0] }, data: { teamAId: seen[0], teamBId: seen[1] } });
    await prisma.teamMember.updateMany({ where: { teamId: seen[1], playerId: w.ids.bea }, data: { playerId: w.ids.cat } });
    asBea();
    w.beaAtTheCode(stageId);
    const res = await send(w, matches[0], seen, stageId);
    expect(res.ok, "a player off the side wrote its match").toBe(false);
    expect(res.error).toBe("You can only enter scores for your own match.");
    expect(marksOn(res), "a mark the club did not earn: nobody was told").toEqual([]);
    expect(await clubLines(w)).toEqual([]);
    expect(JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: matches[0] } })).holes)).toEqual(NONE);
  });
});

/**
 * ONLY FOR NOW (Golf 3c; the design's answer 5, eight returns of `play.ts`). Each is asked before the door gets as far as the draw, so
 * without the mark a card the club would have written a line for tomorrow is put away today as "Not saved". The club ARCHIVED is not
 * one of them: for a player that is the last word this year, so it is a kept card, and nothing is sent again.
 */
describe.each<["holes" | "cards"]>([["holes"], ["cards"]])("which refusals at the round code are only for now, a final kept by %s", (keptBy) => {
  const send = (w: Final, matchId: string, stageId: string) => {
    const opts = { seen: [w.ids.ann, w.ids.bea] as [string, string], madeIn: `${w.eventId}|${stageId}` };
    return (keptBy === "holes" ? savePlayMatchHoles(matchId, ONE_WON, { ...opts, readHoles: NONE }) : savePlayMatchCard(matchId, TWO_SCORES, { ...opts, read: BLANK })) as Promise<Answer>;
  };
  type State = { state: string; says: RegExp; marks: string[]; make: (w: Final) => Promise<{ matchId: string; stageId: string } | null> };
  const STATES: State[] = [
    {
      state: "RED on the base: the code's session has ended", says: /^Your session expired\. Enter the round code again\.$/, marks: ["wait: code"],
      make: async () => {
        play = null;
        return null;
      },
    },
    {
      // Golf 5.3d: the code entered again cannot help this player, so nothing waits for it.
      state: "CONTROL, green on the base: the player has left the field, which the code entered again cannot mend", says: /^You're not in this round any more\. Ask the organizer\.$/, marks: [],
      make: async () => {
        play = null;
        leftTheField = true;
        return null;
      },
    },
    {
      state: "RED on the base: the tournament is not published yet", says: /play hasn['’]t started/, marks: ["wait: later"],
      make: async (w) => {
        await prisma.event.update({ where: { id: w.eventId }, data: { status: "draft", launchedAt: null } });
        return null;
      },
    },
    {
      state: "RED on the base: two courses, and none chosen for the round", says: /^Scores can['’]t go in yet, because no course has been chosen for /, marks: ["wait: later"],
      make: async (w) => {
        for (const name of ["Old", "New"]) {
          const course = await prisma.course.create({
            data: { organizationId: w.orgId, name: `${TAG} ${name}`, pars: JSON.stringify(PARS), yards: JSON.stringify(new Array(18).fill(380)), strokeIndex: JSON.stringify(PARS.map((_, i) => i + 1)) },
          });
          await prisma.eventCourse.create({ data: { eventId: w.eventId, courseId: course.id } });
        }
        await prisma.event.update({ where: { id: w.eventId }, data: { course: "", customPars: "", customStrokeIndex: "" } });
        // Gross match play needs no card at all: net needs its stroke index.
        await prisma.stage.update({ where: { id: w.stageId }, data: { scoringBasis: "net" } });
        return null;
      },
    },
    {
      state: "RED on the base: a cup lineup not announced", says: /^This session['’]s lineup hasn['’]t been announced yet/, marks: ["wait: later"],
      make: async (w) => {
        const cup = await w.round("Team Session", false, [[w.ids.ann, w.ids.bea]], keptBy);
        w.beaAtTheCode(cup.stageId);
        return { matchId: cup.matches[0], stageId: cup.stageId };
      },
    },
    {
      state: "CONTROL, green on the base: the club is archived, which waits for nothing", says: /^This tournament is paused: the club['’]s subscription ended on /, marks: [],
      make: async (w) => {
        await prisma.event.update({ where: { id: w.eventId }, data: { archivedAt: new Date() } });
        return null;
      },
    },
  ];
  it.each(STATES)("$state", async ({ says, marks, make }) => {
    const w = await final(keptBy);
    w.beaAtTheCode();
    const at = (await make(w)) ?? { matchId: w.matchId, stageId: w.stageId };
    const res = await send(w, at.matchId, at.stageId);
    expect(res.ok).toBe(false);
    expect(res.error, "CONTROL: not this refusal, so its mark says nothing").toMatch(says);
    expect(marksOn(res)).toEqual(marks);
  });
});

/** Every element of a drawn page, however deep. */
function partsOf(node: unknown, out: ReactElement<Record<string, unknown>>[] = []): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) for (const one of node) partsOf(one, out);
  else if (isValidElement(node)) {
    const part = node as ReactElement<Record<string, unknown>>;
    out.push(part);
    partsOf(part.props.children, out);
  }
  return out;
}
/** THE ONE ADAPTER: what each page hands the block, `mine` and `offered`; each fails where the page says nothing. */
function blockOf(drawn: unknown, door: "me" | "code"): Record<string, unknown> | undefined {
  const parts = partsOf(drawn);
  const block = door === "me" ? parts.find((p) => p.type === KeptCards)?.props : (parts.find((p) => p.type === PlayClient)?.props.keptCards as Record<string, unknown> | undefined);
  expect(block, "CONTROL: the page draws the kept cards").toBeDefined();
  return block;
}
/** The round's list as the round code's page hands it: "<match> <first> <second>". */
function offeredBy(drawn: unknown): string[] | null {
  const offered = blockOf(drawn, "code")?.offered as { matches: Array<{ id: string; seen: [string, string] }> } | null | undefined;
  expect(offered, "the page does not tell the block what the round's list offers (Golf, section 4: how the phone knows a match is gone)").toBeDefined();
  return offered ? offered.matches.map((m) => [m.id, ...m.seen].join(" ")).sort() : null;
}
/** Whose matches the page knows, sorted. */
function mineOf(drawn: unknown, door: "me" | "code"): string[] {
  const block = blockOf(drawn, door);
  expect(Array.isArray(block?.mine), "the page does not tell the block which matches are Bea's (design, section 1: `mine`)").toBe(true);
  return [...(block?.mine as string[])].sort();
}
const myMatch = (m?: string) => MyMatchPage({ searchParams: Promise.resolve(m ? { m } : {}) });
const playPage = (m?: string) => PlayPage({ searchParams: Promise.resolve(m ? { m } : {}) });

describe("which matches each page says are Bea's (RED on the base: neither page says)", () => {
  it("My match: every match of hers in the tournament, not only the one on the screen; the final she has left is not one", async () => {
    const w = await final();
    const pool = await w.round("Round Robin", true, [[w.ids.bea, w.ids.cat], [w.ids.bea, w.ids.ann], [w.ids.ann, w.ids.cat]]);
    asBea();
    expect(mineOf(await myMatch(pool.matches[0]), "me")).toEqual([w.matchId, pool.matches[0], pool.matches[1]].sort());
    await w.drawAgain();
    asBea();
    expect(mineOf(await myMatch(pool.matches[0]), "me"), "the final, drawn again without her, is still called hers").toEqual([pool.matches[0], pool.matches[1]].sort());
  });

  it("My match, and no match left at all: an empty list, so the final's copy is found", async () => {
    const w = await final();
    await w.drawAgain();
    asBea();
    expect(mineOf(await myMatch(), "me")).toEqual([]);
  });

  it("the round code: every match of hers in the round, not only the one on the screen", async () => {
    const w = await final();
    const pool = await w.round("Round Robin", true, [[w.ids.bea, w.ids.cat], [w.ids.bea, w.ids.ann], [w.ids.ann, w.ids.cat]]);
    w.beaAtTheCode(pool.stageId);
    expect(mineOf(await playPage(pool.matches[0]), "code")).toEqual([pool.matches[0], pool.matches[1]].sort());
  });

  it("the round code, the final drawn again: an empty list, over 'No match for you in …'", async () => {
    const w = await final();
    await w.drawAgain();
    w.beaAtTheCode();
    expect(mineOf(await playPage(), "code")).toEqual([]);
  });

  it("a cup lineup taken back: her match is off the screen and still hers, at both doors; sent now it would be refused, and put away as not saved", async () => {
    const w = await final();
    const cup = await w.round("Team Session", false, [[w.ids.ann, w.ids.bea]]);
    await w.drawAgain();
    asBea();
    expect(mineOf(await myMatch(), "me"), "My match calls a match she still has nobody's").toEqual(cup.matches);
    w.beaAtTheCode(cup.stageId);
    expect(mineOf(await playPage(), "code"), "the round code calls a match she still has nobody's").toEqual(cup.matches);
  });

  it("the round code, one phone keeping the group: the group's matches are the phone's while it keeps them, and no longer when another phone does", async () => {
    const w = await final();
    const pool = await w.round("Round Robin", true, [[w.ids.bea, w.ids.cat], [w.ids.ann, w.ids.cat]]);
    const group = [w.ids.ann, w.ids.bea, w.ids.cat];
    const teeSheet = JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: group }] });
    await prisma.stage.update({ where: { id: pool.stageId }, data: { scoreKeeping: "group", teeSheet, teeSheetPublished: true } });
    const groupKey = `tee:${[...group].sort().join(",")}`;
    const keeper = await prisma.scoringKeeper.create({ data: { eventId: w.eventId, stageId: pool.stageId, groupKey, playerId: w.ids.bea } });
    w.beaAtTheCode(pool.stageId);
    expect(mineOf(await playPage(), "code"), "a card this phone is keeping would be sent behind its back").toEqual([...pool.matches].sort());
    await prisma.scoringKeeper.update({ where: { id: keeper.id }, data: { playerId: w.ids.cat, epoch: 2 } });
    expect(mineOf(await playPage(), "code"), "another phone keeps the group now").toEqual([pool.matches[0]]);
  });
});

/**
 * A CUP LINEUP NOT ANNOUNCED YET IS NOT SHOWN. By hand: a cup's singles, Ann v Bea, picked and not announced. Until it is, every
 * door that takes a player's score gives the one sentence, whatever pair the copy says. Once it is announced the doors go on as
 * before: the match as it is drawn is taken, and a pair it never had is "out of date". So they do for the organizer, and for any
 * match that is not a cup's.
 */
describe("a cup lineup not announced: one answer, whatever pair the copy says", () => {
  type Pair = [string, string];
  type At = { matchId: string; stageId: string };
  const madeAt = (w: Final, at: At) => `${w.eventId}|${at.stageId}`;
  const DOORS: Array<{ door: string; keptBy: "holes" | "cards"; marks: string[]; send: (w: Final, at: At, seen: Pair) => Promise<Answer> }> = [
    { door: "My match, tapped", keptBy: "holes", marks: [], send: (w, at, seen) => keepMyMatchHoles(at.matchId, ONE_WON, NONE, seen, w.eventId) as Promise<Answer> },
    { door: "My match, strokes", keptBy: "cards", marks: [], send: (w, at, seen) => keepMyMatchCard(at.matchId, TWO_SCORES, BLANK, seen, w.eventId) as Promise<Answer> },
    { door: "My match, a final result", keptBy: "holes", marks: [], send: (w, at, seen) => keepMyMatchResult(at.matchId, "A", "3&2", null, [NONE], seen, w.eventId) as Promise<Answer> },
    { door: "the round code, tapped", keptBy: "holes", marks: ["wait: later"], send: (w, at, seen) => savePlayMatchHoles(at.matchId, ONE_WON, { readHoles: NONE, seen, madeIn: madeAt(w, at) }) as Promise<Answer> },
    { door: "the round code, strokes", keptBy: "cards", marks: ["wait: later"], send: (w, at, seen) => savePlayMatchCard(at.matchId, TWO_SCORES, { read: BLANK, seen, madeIn: madeAt(w, at) }) as Promise<Answer> },
    { door: "the round code, a final result", keptBy: "holes", marks: [], send: (w, at, seen) => savePlayMatchResult(at.matchId, "A", "3&2", { readHoles: NONE, seen, madeIn: madeAt(w, at) }) as Promise<Answer> },
  ];
  /** Bea's match with Ann in another round of the tournament, and Bea on the phone at both doors. */
  const beasMatch = async (type: string, keptBy: "holes" | "cards") => {
    const w = await final();
    const { stageId, matches } = await w.round(type, false, [[w.ids.ann, w.ids.bea]], keptBy);
    asBea();
    w.beaAtTheCode(stageId);
    const drawn: Pair = [w.ids.ann, w.ids.bea];
    const turned: Pair = [w.ids.bea, w.ids.ann];
    const another: Pair = [w.ids.cat, w.ids.bea];
    return { w, at: { matchId: matches[0], stageId }, drawn, turned, another };
  };
  const nothingOn = async (matchId: string) => {
    const row = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
    expect(JSON.parse(row.holes), "a hole was written by a save that was refused").toEqual(NONE);
    const cards = await prisma.matchScorecard.findMany({ where: { matchId }, select: { strokes: true } });
    expect(cards.filter((c) => (JSON.parse(c.strokes) as unknown[]).some((v) => v !== null)), "a stroke was written by a save that was refused").toEqual([]);
  };

  it.each(DOORS)("$door: the same whole answer for the pair as drawn, turned round, and with another opponent; no club line, nothing on the match. Announced: another opponent is out of date, and the match as drawn is taken", async ({ keptBy, marks, send }) => {
    const { w, at, drawn, turned, another } = await beasMatch("Team Session", keptBy);
    const answer = await send(w, at, drawn);
    expect(answer).toMatchObject({ ok: false, error: LINEUP_HIDDEN });
    expect(marksOn(answer)).toEqual(marks);
    expect(await send(w, at, turned), "the pair turned round is answered another way").toEqual(answer);
    expect(await send(w, at, another), "another opponent is answered another way").toEqual(answer);
    expect(await clubLines(w)).toEqual([]);
    await nothingOn(at.matchId);

    await prisma.stage.update({ where: { id: at.stageId }, data: { lineupPublished: true } });
    expect(await send(w, at, another), "CONTROL: announced, a pair the match never had").toMatchObject({ ok: false, error: outOfDateWords("match") });
    await nothingOn(at.matchId);
    expect(await send(w, at, drawn), "CONTROL: announced, the match as it is drawn").toMatchObject({ ok: true });
  });

  it.each(DOORS)("$door, CONTROL, green before the cure: a match that is not a cup's has no lineup to announce, so a pair it never had is out of date", async ({ keptBy, send }) => {
    const { w, at, another } = await beasMatch("Round Robin", keptBy);
    expect(await send(w, at, another)).toMatchObject({ ok: false, error: outOfDateWords("match") });
    await nothingOn(at.matchId);
  });

  it("CONTROL, green before the cure: the organizer, who sees the lineup, is told the page is out of date", async () => {
    const { w, at, another } = await beasMatch("Team Session", "holes");
    asStaff();
    expect(await keepMyMatchHoles(at.matchId, ONE_WON, NONE, another, w.eventId)).toMatchObject({ ok: false, error: outOfDateWords("match") });
    await nothingOn(at.matchId);
  });

  /**
   * THE LINEUP IS ASKED BEFORE WHETHER THE ROUND TAKES SCORES. By hand, a lineup not announced where a player may enter nothing anyway: My
   * match asks whose match it is first, and that answers for the lineup; the round code asks whether it takes scores at all before it looks
   * at the match, so there the answer is that one, for every pair. Announced, or no cup: every door says why it takes no score.
   */
  const SHUT: Array<{ why: string; shut: (w: Final, at: At) => Promise<unknown>; says: (w: Final) => Promise<string | null> }> = [
    { why: "the organizer keeps this round's scores", shut: (_w, at) => prisma.stage.update({ where: { id: at.stageId }, data: { scoreKeeping: "organizer" } }), says: async () => ORGANIZER_KEEPS_THIS_ROUND },
    { why: "the tournament is completed", shut: (w) => prisma.event.update({ where: { id: w.eventId }, data: { status: "completed", completedAt: new Date() } }), says: (w) => refuseScoreWriteIfCompleted(w.eventId) },
  ];
  const CELLS = SHUT.flatMap((s) => DOORS.map((d) => ({ ...s, ...d })));
  const onMyMatch = (c: { door: string }) => c.door.startsWith("My match");
  type Cell = (typeof CELLS)[number];
  /** The three pairs get one whole answer, with `sentence` in it; then the lineup is announced and a wrong pair is told why no score is taken. */
  const oneAnswer = async (cell: Cell, sentence: "the lineup" | "why it takes no score") => {
    const { w, at, drawn, turned, another } = await beasMatch("Team Session", cell.keptBy);
    await cell.shut(w, at);
    const takesNone = await cell.says(w);
    expect(takesNone, "CONTROL: this round takes a player's scores").toEqual(expect.any(String));
    const answer = await cell.send(w, at, drawn);
    expect(answer).toMatchObject({ ok: false, error: sentence === "the lineup" ? LINEUP_HIDDEN : takesNone });
    expect(marksOn(answer)).toEqual([]);
    expect(await cell.send(w, at, turned), "the pair turned round is answered another way").toEqual(answer);
    expect(await cell.send(w, at, another), "another opponent is answered another way").toEqual(answer);

    await prisma.stage.update({ where: { id: at.stageId }, data: { lineupPublished: true } });
    expect(await cell.send(w, at, another), "CONTROL: announced, it is not told why no score is taken").toMatchObject({ ok: false, error: takesNone });
    expect(await clubLines(w)).toEqual([]);
    await nothingOn(at.matchId);
  };

  it.each(CELLS.filter(onMyMatch))("$door, and $why: the lineup's sentence for the pair as drawn, turned round, and with another opponent. Announced: why it takes no score", async (cell) => {
    await oneAnswer(cell, "the lineup");
  });

  it.each(CELLS.filter((c) => !onMyMatch(c)))("$door, and $why, CONTROL, green before the cure: why it takes no score, for the pair as drawn, turned round, and with another opponent", async (cell) => {
    await oneAnswer(cell, "why it takes no score");
  });

  it.each(CELLS)("$door, and $why, CONTROL, green before the cure: a match that is not a cup's is told why it takes no score", async ({ keptBy, shut, says, send }) => {
    const { w, at, another } = await beasMatch("Round Robin", keptBy);
    await shut(w, at);
    expect(await send(w, at, another)).toMatchObject({ ok: false, error: await says(w) });
    await nothingOn(at.matchId);
  });

  it("CONTROL, green before the cure: the organizer, once the tournament is completed, is told that and not of the lineup", async () => {
    const { w, at, another } = await beasMatch("Team Session", "holes");
    await SHUT[1].shut(w, at);
    asStaff();
    const says = await SHUT[1].says(w);
    expect(says, "CONTROL: the tournament is completed").toEqual(expect.any(String));
    expect(await keepMyMatchHoles(at.matchId, ONE_WON, NONE, another, w.eventId)).toMatchObject({ ok: false, error: says });
    await nothingOn(at.matchId);
  });
});

describe("what the round code's page says the round's list offers (RED on the base: it says nothing)", () => {
  it("every match of the round with its pair as it is drawn NOW, not only this player's", async () => {
    const w = await final();
    w.atTheCode("cat");
    expect(offeredBy(await playPage()), "Cat is in no match yet, and the list holds Ann v Bea").toEqual([`${w.matchId} ${w.ids.ann} ${w.ids.bea}`]);
    await w.drawAgain();
    w.atTheCode("dan");
    expect(offeredBy(await playPage()), "a list drawn before the redraw calls Ann v Bea still there, and its copy waits for ever").toEqual([`${w.matchId} ${w.ids.cat} ${w.ids.ann}`]);
  });

  it("a cup lineup not announced: no list, and nothing the page hands the phone names a match that is not Bea's", async () => {
    const w = await final();
    const cup = await w.round("Team Session", false, [[w.ids.ann, w.ids.bea], [w.ids.ann, w.ids.cat]]);
    w.beaAtTheCode(cup.stageId);
    const drawn = await playPage();
    expect(offeredBy(drawn)).toBeNull();
    expect(JSON.stringify(blockOf(drawn, "code")), "the lineup is readable in the page before it is announced").not.toMatch(new RegExp([cup.matches[1], w.ids.ann, w.ids.cat].join("|")));
  });
});
