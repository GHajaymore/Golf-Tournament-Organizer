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
 * The expectations are written down by hand: the first round added is Round 1, the second is Round 2, and a name the
 * organizer gave ("Semi-finals") is the name. Nothing here asks `roundKicker` or `roundLabel` what to expect.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-is-called-by-its-name.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));

import { addStage, approveScorecard, setRoundClosed } from "@/app/actions/tournament";
import { applySetupProposal } from "@/app/actions/setup-suggest";
import { disqualifyPlayer } from "@/app/actions/disqualify";
import { roundWordsFor } from "@/lib/services/action-shared";

const prisma = new PrismaClient();
const TAG = "zz-round-called";
/** What "Add round" writes on a stroke play round. */
const MEDAL_SENTENCE = "The field plays the round and returns cards; standings come from the scores.";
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
    expect(await approveScorecard(medal, id.Ann)).toEqual({ ok: true });
    const kept = await prisma.auditLog.findMany({ where: { eventId, action: "card.approve" }, select: { detail: true } });
    expect(kept).toEqual([{ detail: `${id.Ann}'s Round 1 card approved` }]);
  });
});
