import "dotenv/config";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth";
import type { ThirdPlaceCard } from "@/lib/domain/knockout-ties";

/**
 * THE PLAY-OFF FOR THIRD WITH ONE SCORE ON IT READS "UNDER WAY" ON BOTH SCREENS THAT DRAW IT (20 Dec 2026), ON REAL ROWS.
 *
 * One stroke on the play-off holds both semi-finals, and the refusal sends the secretary to Change result on the
 * play-off's own card. Score entry draws Change result only on a card that has begun: told "to play" it draws the two
 * winner buttons instead, and the way out she was given is not there. The Bracket would say "to be played" of it too.
 *
 * Each screen hands the strokes to the rule itself (`thirdPlaceCard`), so each is asked here: Score entry for its page,
 * as Next asks it, and the Bracket for what it draws. What may change under the play-off is
 * `third-place-asks-who-plays.audit.test.ts`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-play-off-with-a-score-on-it-says-so-on-both-screens.audit.test.ts
 */
const TAG = "ZZ-AUDIT-THIRDSHOWN";
const desk = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => desk.session }));
vi.mock("@/lib/page-helpers", async (original) => ({ ...(await original<object>()), requireScreen: async () => desk.session }));
vi.mock("@/lib/services/screens-shown", async (original) => ({
  ...(await original<object>()),
  screensShownFor: async () => new Set(),
  keepingPreview: async (path: string) => path,
}));

const { prisma } = await import("@/lib/db");
const { loadEventState } = await import("@/lib/services/tournament");
const { bracketViewFor } = await import("@/lib/services/bracket-view");
const { default: EntryPage } = await import("@/app/(app)/entry/page");

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
afterEach(scrub);
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** A knockout of four, both semi-finals decided, and the play-off made between the two beaten: one has a 4 on hole 1, and that is all. */
async function playOffWithOneStroke() {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} knockout`, status: "live", launchedAt: new Date(), shape: "knockout", format: "match",
      qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single",
      dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  desk.session = { userId: "zz-desk", accountId: "", eventId, name: "Zz Desk", email: "zz-audit-thirdshown.desk@example.invalid", role: "admin", viewRole: "admin" };
  const players: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    players.push((await prisma.player.create({ data: { eventId, name: `${TAG} P${i + 1}`, email: `${TAG}.p${i + 1}@example.invalid`.toLowerCase(), handicap: 0, seed: i + 1, status: "confirmed" } })).id);
  }
  const { id: stageId } = await prisma.stage.create({
    data: { eventId, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18, scoringBasis: "gross", thirdPlace: true },
  });
  // Seeds 1 v 4 and 2 v 3: the first and the third seeds win, so the fourth and the second play off.
  await prisma.bracketWinner.createMany({
    data: [
      { eventId, key: "winners-0-0", winnerId: players[0], result: "3&2" },
      { eventId, key: "winners-0-1", winnerId: players[2], result: "1 up" },
    ],
  });
  const carrier = await prisma.group.create({ data: { eventId, stageId, isCarrier: true, name: "Play-off for third", position: 10 } });
  const { id: matchId } = await prisma.match.create({
    data: {
      eventId, stageId, groupId: carrier.id, round: 0, playerAId: players[3], playerBId: players[1],
      holes: JSON.stringify(new Array(18).fill(null)), scoreStatus: "pending", scoredAt: null,
    },
  });
  await prisma.matchScorecard.create({ data: { eventId, matchId, slot: "A", strokes: JSON.stringify([4, ...new Array(17).fill(null)]) } });
  return { eventId, stageId, matchId };
}

/** Every play-off card handed to anything the page draws, wherever in its parts it sits. */
function playOffsIn(page: unknown): ThirdPlaceCard[] {
  const found: ThirdPlaceCard[] = [];
  const met = new WeakSet<object>();
  const walk = (node: unknown): void => {
    if (typeof node !== "object" || node === null || met.has(node)) return;
    met.add(node);
    if ("thirdPlace" in node && typeof node.thirdPlace === "object" && node.thirdPlace !== null) found.push(node.thirdPlace as ThirdPlaceCard);
    // An element holds its parts in its props; its own workings are nobody's screen.
    for (const part of Object.values("props" in node ? (node.props as object) : node)) walk(part);
  };
  walk(page);
  return found;
}

describe("the play-off for third, with one player's 4 on hole 1 and no hole decided", () => {
  it("is under way on Score entry and on the Bracket; with the card gone, to play on both", async () => {
    const { eventId, stageId, matchId } = await playOffWithOneStroke();
    const onScoreEntry = async () => playOffsIn(await EntryPage({ searchParams: Promise.resolve({ round: stageId }) })).map((c) => [c.matchId, c.state]);
    const onTheBracket = async () => (await bracketViewFor((await loadEventState(eventId))!, { isStaff: true })).third?.card?.state;

    expect(await onScoreEntry(), "Score entry offers the two winner buttons over a score, and no Change result").toEqual([[matchId, "under-way"]]);
    expect(await onTheBracket(), "the Bracket says it is still to be played, with a score on it").toBe("under-way");

    // CONTROL: it is the stroke that says so, and nothing else on the match.
    await prisma.matchScorecard.deleteMany({ where: { matchId } });
    expect(await onScoreEntry()).toEqual([[matchId, "to-play"]]);
    expect(await onTheBracket()).toBe("to-play");
  });
});
