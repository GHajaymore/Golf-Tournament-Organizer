import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A ROUND IS CALLED "ROUND 1", NEVER BY THE SENTENCE ITS TYPE CARRIES (23 Dec 2026), on real rows.
 *
 * Every round added on Rounds & formats is stored with its type's own sentence as its description ("The field plays the round
 * and returns cards; standings come from the scores."). `roundWordsFor` took any description for the round's name, so its
 * callers could print that sentence where they mean "Round 1": on the button that re-opens a round, in the advice above it,
 * and in Recent changes. The rounds here are added through the app's own two doors, `addStage` ("Add round") and
 * `applySetupProposal` (a described tournament), so what is stored is what a club has stored.
 *
 * THE RULE IS THE FULL STOP, NOT THE LENGTH (`roundNameInWords`, `roundInWords`): every sentence the app writes ends in one, and
 * a name an organizer gave is said whole however long it is ("Saturday morning foursomes", 26). The 24 characters a label slot
 * takes (`roundKicker`) are not asked here. The same rule is asked at the doors that kept their own spelling: closing and
 * re-opening a round, completing, a cup lineup announced and taken back, and the notice of a match added to it afterwards.
 *
 * The expectations are written down by hand: the first round added is Round 1, the second is Round 2, and a name the
 * organizer gave ("Semi-finals") is the name. Nothing here asks the app's own rule what to expect.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-is-called-by-its-name.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
/** What each phone would have been sent, kept instead of sent. */
const sent = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/services/push", async (real) => ({
  ...(await real<object>()),
  sendPushTo: async (_who: string[], notice: { body: string }) => void sent.push(notice.body),
}));

import { addStage, approveScorecard, setEventStatus, setRoundClosed } from "@/app/actions/tournament";
import { cardAsShown } from "./card-as-shown";
import { addCupMatch, hideCupLineup, nameCupSession, publishCupLineup } from "@/app/actions/cup";
import { applySetupProposal } from "@/app/actions/setup-suggest";
import { disqualifyPlayer } from "@/app/actions/disqualify";
import { roundWordsFor } from "@/lib/services/action-shared";
import { completeAnyway } from "./complete-anyway";

const prisma = new PrismaClient();
const TAG = "zz-round-called";
/** What "Add round" writes on a stroke play round. */
const MEDAL_SENTENCE = "The field plays the round and returns cards; standings come from the scores.";
/** What it writes on a cup session. */
const SESSION_SENTENCE = "A session of the team cup: the captains' lineup, every match worth a point.";
/** Two names an organizer may give in a described tournament: 26 characters, and the 80 that door keeps. */
const LONG_NAME = "Saturday morning foursomes";
const LONGEST_NAME = "Founders Trophy foursomes on the Old Course played from the winter tees at eight";
let organizationId = "";
let n = 0;

/** A tournament with no rounds yet, and its organizer signed in. */
async function tournament() {
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${++n}`, status: "draft", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
      format: "stroke", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", shareToken: `${TAG}-${process.pid}-${n}`,
    },
    select: { id: true },
  });
  session = { eventId, email: `${TAG}.staff@example.invalid`, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
  return eventId;
}

/** "Add round", as Rounds & formats presses it. */
async function add(type: string, format: string): Promise<string> {
  const made = await addStage(type, { format });
  expect(made.error, `${type} was refused`).toBeUndefined();
  return made.id!;
}

/** A described tournament's rounds, each with what the organizer accepted as its description. */
async function described(eventId: string, descriptions: string[]): Promise<string[]> {
  const res = await applySetupProposal(descriptions.map((description) => ({ type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", description })));
  expect(res.ok).toBe(true);
  const rounds = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, description: true } });
  expect(rounds.map((r) => r.description), "CONTROL: stored as it was accepted").toEqual(descriptions);
  return rounds.map((r) => r.id);
}

const ROUND = { Ann: 70, Bob: 72, Cal: 74, Dee: 77, Eve: 78 };
type Who = keyof typeof ROUND;
/** A whole card adding up to `total` on a par of 72: fours, with the odd strokes on the last holes. */
const card = (total: number) => Array.from({ length: 18 }, (_, i) => 4 + (17 - i < Math.abs(total - 72) ? Math.sign(total - 72) : 0));

/** A medal and then a bracket for the top four, both added with "Add round", and the medal played. */
async function playedMedal() {
  const eventId = await tournament();
  const medal = await add("Stroke Play Round", "Stroke Play");
  await add("Bracket Stage", "Match Play");
  const { description } = await prisma.stage.findUniqueOrThrow({ where: { id: medal }, select: { description: true } });
  expect(description, "CONTROL: the round carries its type's sentence").toBe(MEDAL_SENTENCE);
  // A scratch medal under way, so what each player shot is what ranks them.
  await prisma.stage.updateMany({ where: { eventId }, data: { scoringBasis: "gross" } });
  await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
  const groupId = (await prisma.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  const id = {} as Record<Who, string>;
  for (const [i, w] of (Object.keys(ROUND) as Who[]).entries()) {
    id[w] = (await prisma.player.create({ data: { eventId, groupId, name: `${TAG} ${w}`, email: `${TAG}.${n}.${w}@example.invalid`.toLowerCase(), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
    await prisma.scorecard.create({ data: { eventId, stageId: medal, playerId: id[w], strokes: JSON.stringify(card(ROUND[w])) } });
  }
  return { eventId, medal, id };
}

/** The tournament under way, and one whole card in for a round, so there is a result to close and to complete. */
async function underWay(eventId: string, stageId: string) {
  await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
  const player = await prisma.player.create({ data: { eventId, name: `${TAG} Ann`, email: `${TAG}.${n}.ann@example.invalid`, handicap: 0, seed: 1, status: "confirmed" } });
  await prisma.scorecard.create({ data: { eventId, stageId, playerId: player.id, strokes: JSON.stringify(card(70)) } });
}

/** A cup session described after the one already there, by the same door: both, in the order they are played. */
async function describedAfter(eventId: string, already: string, description: string): Promise<string[]> {
  const res = await applySetupProposal([{ type: "Team Session", format: "Match Play", holes: 18, scoringBasis: "gross", description }]);
  expect(res.ok).toBe(true);
  const rounds = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, description: true } });
  expect(rounds.map((r) => r.description), "CONTROL: stored as it was accepted").toEqual([already, description]);
  return rounds.map((r) => r.id);
}

/** What Recent changes keeps of one kind of press, oldest first. */
const kept = async (eventId: string, action: string): Promise<string[]> =>
  (await prisma.auditLog.findMany({ where: { eventId, action }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((line) => line.detail);

const CLOSED = "Anybody without a complete card for it no longer holds a place on a stroke board.";
const COMPLETED = "Anybody without a complete card for a closed round no longer holds a place on a stroke board.";

/** A cup's two teams of two, once its sessions are there: Blues Ann and Bob, Whites Cal and Dee. */
async function teams(eventId: string): Promise<Record<"Ann" | "Bob" | "Cal" | "Dee", string>> {
  await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
  const blues = (await prisma.group.create({ data: { eventId, name: `${TAG} Blues`, position: 0 } })).id;
  const whites = (await prisma.group.create({ data: { eventId, name: `${TAG} Whites`, position: 1 } })).id;
  const player = async (name: string, groupId: string, seed: number) =>
    (await prisma.player.create({ data: { eventId, groupId, name: `${TAG} ${name}`, email: `${TAG}.${n}.${name}@example.invalid`.toLowerCase(), handicap: 0, seed, status: "confirmed" } })).id;
  return { Ann: await player("Ann", blues, 1), Bob: await player("Bob", blues, 2), Cal: await player("Cal", whites, 3), Dee: await player("Dee", whites, 4) };
}

beforeAll(async () => {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club" } })).id;
});
afterAll(async () => {
  try {
    await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("what a round is called in a sentence", () => {
  it("a round of every kind, added with Add round, is called by its number and not by its type's sentence", async () => {
    const eventId = await tournament();
    const ids = [
      await add("Stroke Play Round", "Stroke Play"),
      await add("Round Robin", "Match Play"),
      await add("Single Match Stage", "Match Play"),
      await add("Team Session", "Match Play"),
      await add("Bracket Stage", "Match Play"),
    ];
    const stored = await prisma.stage.findMany({ where: { eventId }, select: { description: true } });
    expect(stored.filter((s) => s.description.endsWith(".")), "CONTROL: each carries a sentence nobody typed").toHaveLength(5);
    const said: string[] = [];
    for (const id of ids) said.push(await roundWordsFor(eventId, id));
    expect(said).toEqual(["Round 1", "Round 2", "Round 3", "Round 4", "Round 5"]);
  });

  it("a name the organizer gave is still the round's name", async () => {
    const eventId = await tournament();
    const [first, semis] = await described(eventId, ["Qualifying", "Semi-finals"]);
    expect([await roundWordsFor(eventId, first), await roundWordsFor(eventId, semis)]).toEqual(["Qualifying", "Semi-finals"]);
  });

  it("a long name is kept whole: 26 characters, and the 80 a described tournament may store", async () => {
    expect([LONG_NAME.length, LONGEST_NAME.length], "CONTROL").toEqual([26, 80]);
    const eventId = await tournament();
    const [long, longest] = await described(eventId, [LONG_NAME, LONGEST_NAME]);
    expect([await roundWordsFor(eventId, long), await roundWordsFor(eventId, longest)]).toEqual([
      "Saturday morning foursomes",
      "Founders Trophy foursomes on the Old Course played from the winter tees at eight",
    ]);
  });

  it("a name of 81 characters is stored as its first 80, and said as it is stored", async () => {
    const eventId = await tournament();
    const accepted = { type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", description: `${LONGEST_NAME}s` };
    expect(accepted.description, "CONTROL").toHaveLength(81);
    expect((await applySetupProposal([accepted])).ok).toBe(true);
    const { id, description } = await prisma.stage.findFirstOrThrow({ where: { eventId }, select: { id: true, description: true } });
    expect(description, "CONTROL: the door keeps 80").toBe(LONGEST_NAME);
    expect(await roundWordsFor(eventId, id)).toBe(LONGEST_NAME);
  });

  it("a sentence the organizer accepted is a sentence still: the round is called by its number", async () => {
    const eventId = await tournament();
    const [first, second] = await described(eventId, ["Day one.", "Everybody plays the second day off the same tees."]);
    expect([await roundWordsFor(eventId, first), await roundWordsFor(eventId, second)]).toEqual(["Round 1", "Round 2"]);
  });

  it("a round with no description, or only spaces, is called by its number", async () => {
    const eventId = await tournament();
    const [none, spaces] = await described(eventId, ["", "   "]);
    expect([await roundWordsFor(eventId, none), await roundWordsFor(eventId, spaces)]).toEqual(["Round 1", "Round 2"]);
  });

  it("a round that has gone is \"a round\", never a gap in the sentence", async () => {
    const eventId = await tournament();
    await add("Stroke Play Round", "Stroke Play");
    expect(await roundWordsFor(eventId, `${TAG}-no-such-round`)).toBe("a round");
  });
});

describe("what a person reads, and what is kept", () => {
  /**
   * Ann 70, Bob 72, Cal 74, Dee 77, Eve 78, top four: Ann v Dee and Bob v Cal. Cal disqualified for his medal card leaves
   * Ann, Bob, Dee and Eve, so Eve is the one who comes in, and Bob is the one with a walkover if nothing is done.
   */
  it("the advice beside Disqualify says to reopen Round 1, and the button under it is given that name", async () => {
    const { medal, id } = await playedMedal();
    expect(await setRoundClosed(medal, true, true)).toMatchObject({ ok: true });
    const told = await disqualifyPlayer(id.Cal, "zz signed for a wrong score");
    expect(told).toEqual({
      ok: true,
      inDraw: {
        playerId: id.Cal,
        said:
          `${TAG} Cal is still in the draw, and the draw has not changed. If he was disqualified for his card in Round 1, reopen Round 1 and close it ` +
          `again: ${TAG} Eve comes in and the draw is made again. If it was for anything else, leave it: ${TAG} Bob has a walkover.`,
        // The button is `Reopen ${round.name}` (`DisqualifiedInDrawAdvice`).
        round: { stageId: medal, name: "Round 1", open: false },
      },
    });
  });

  it("Recent changes keeps \"Round 1 card approved\"", async () => {
    const { eventId, medal, id } = await playedMedal();
    expect(await approveScorecard(medal, id.Ann, await cardAsShown(prisma, medal, id.Ann))).toEqual({ ok: true });
    const kept = await prisma.auditLog.findMany({ where: { eventId, action: "card.approve" }, select: { detail: true } });
    expect(kept).toEqual([{ detail: `${id.Ann}'s Round 1 card approved` }]);
  });

  it("closing and re-opening an added round say Round 1", async () => {
    const eventId = await tournament();
    const first = await add("Stroke Play Round", "Stroke Play");
    await add("Stroke Play Round", "Stroke Play");
    await underWay(eventId, first);
    expect(await setRoundClosed(first, true, true)).toEqual({ ok: true });
    expect(await setRoundClosed(first, false)).toEqual({ ok: true });
    expect(await kept(eventId, "round-closed")).toEqual([`Closed Round 1. ${CLOSED}`, "Re-opened Round 1."]);
  });

  it("completing says which added rounds it closed: Round 1, Round 2", async () => {
    const eventId = await tournament();
    const first = await add("Stroke Play Round", "Stroke Play");
    await add("Stroke Play Round", "Stroke Play");
    await underWay(eventId, first);
    expect(await completeAnyway((yes) => setEventStatus(eventId, "completed", true, yes))).toEqual({ ok: true });
    expect(await kept(eventId, "round-closed")).toEqual([`Completing the tournament closed Round 1, Round 2. ${COMPLETED}`]);
  });

  it("closing, re-opening and completing keep a long name whole", async () => {
    const eventId = await tournament();
    const [first] = await described(eventId, [LONG_NAME, LONGEST_NAME]);
    await underWay(eventId, first);
    expect(await setRoundClosed(first, true, true)).toEqual({ ok: true });
    expect(await setRoundClosed(first, false)).toEqual({ ok: true });
    expect(await completeAnyway((yes) => setEventStatus(eventId, "completed", true, yes))).toEqual({ ok: true });
    expect(await kept(eventId, "round-closed")).toEqual([
      `Closed Saturday morning foursomes. ${CLOSED}`,
      "Re-opened Saturday morning foursomes.",
      `Completing the tournament closed Saturday morning foursomes, Founders Trophy foursomes on the Old Course played from the winter tees at eight. ${COMPLETED}`,
    ]);
  });

  it("a lineup announced and taken back in an added cup session is \"a session\"", async () => {
    const eventId = await tournament();
    const added = await add("Team Session", "Match Play");
    const { description } = await prisma.stage.findUniqueOrThrow({ where: { id: added }, select: { description: true } });
    expect(description, "CONTROL: the session carries its type's sentence").toBe(SESSION_SENTENCE);
    const { Ann, Cal } = await teams(eventId);
    expect(await addCupMatch(added, [Ann], [Cal])).toEqual({ ok: true });
    expect(await publishCupLineup(added)).toEqual({ ok: true });
    expect(await hideCupLineup(added)).toEqual({ ok: true });
    expect([await kept(eventId, "cup.lineup.publish"), await kept(eventId, "cup.lineup.hide")]).toEqual([
      ["Lineup announced: a session"],
      ["Lineup taken back: a session"],
    ]);
  });

  it("a session's own name is said: the one typed on Team cup, and a longer one from a described cup", async () => {
    const eventId = await tournament();
    const named = await add("Team Session", "Match Play");
    expect(await nameCupSession(named, " Saturday four-balls. ")).toEqual({ ok: true });
    // Team cup takes a full stop off the end before it saves, so what a person types there is always a name.
    const [, long] = await describedAfter(eventId, "Saturday four-balls", LONG_NAME);
    const { Ann, Cal } = await teams(eventId);
    for (const stageId of [named, long]) {
      expect(await addCupMatch(stageId, [Ann], [Cal])).toEqual({ ok: true });
      expect(await publishCupLineup(stageId)).toEqual({ ok: true });
      expect(await hideCupLineup(stageId)).toEqual({ ok: true });
    }
    expect([await kept(eventId, "cup.lineup.publish"), await kept(eventId, "cup.lineup.hide")]).toEqual([
      ["Lineup announced: Saturday four-balls", "Lineup announced: Saturday morning foursomes"],
      ["Lineup taken back: Saturday four-balls", "Lineup taken back: Saturday morning foursomes"],
    ]);
  });

  it("a match added to a lineup already announced: each player is told \"Your session\", or its name", async () => {
    const eventId = await tournament();
    const added = await add("Team Session", "Match Play");
    const [, long] = await describedAfter(eventId, SESSION_SENTENCE, LONG_NAME);
    const { Ann, Bob, Cal, Dee } = await teams(eventId);
    const told: string[][] = [];
    for (const stageId of [added, long]) {
      expect(await addCupMatch(stageId, [Ann], [Cal])).toEqual({ ok: true });
      expect(await publishCupLineup(stageId)).toEqual({ ok: true });
      sent.length = 0; // The announcement's own notices name the session as the cup's board does.
      expect(await addCupMatch(stageId, [Bob], [Dee])).toEqual({ ok: true });
      told.push([...sent].sort());
    }
    expect(told).toEqual([
      [`You v ${TAG} Bob · Your session`, `You v ${TAG} Dee · Your session`],
      [`You v ${TAG} Bob · Saturday morning foursomes`, `You v ${TAG} Dee · Saturday morning foursomes`],
    ]);
  });
});
