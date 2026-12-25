import "dotenv/config";
import { describe, it, expect, afterAll, afterEach, vi } from "vitest";
import { playOffShows, type ThirdPlaceCard } from "@/lib/domain/knockout-ties";

/**
 * THE PLAY-OFF FOR THIRD, KEPT ON BOTH PLAYERS' STROKES, IS CLEARED FROM THE LIST OF TIES (19 Dec 2026), ON REAL ROWS.
 *
 * A Clear takes off only what its screen showed (`domain/match-started-from.ts`), the stroke cards too. The list of ties draws no
 * strokes, so Score entry has to hand it both cards for its "Clear the result" to name. Without them the club answers that the
 * match has scores the secretary has not seen, after a reload as before it, and the play-off can never be cleared from there.
 *
 * Score entry is asked for its page as Next asks it, and its own button's press is made with what that page carries.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-play-off-kept-on-strokes-is-cleared-from-its-list.audit.test.ts
 */
const TAG = "ZZ-AUDIT-PLAYOFFCLEAR";
const desk = vi.hoisted(() => ({ eventId: "", email: "zz-audit-playoffclear.desk@example.invalid", name: "Zz desk", role: "admin", viewRole: "admin", guest: null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => desk }));
vi.mock("@/lib/page-helpers", async (original) => ({ ...(await original<object>()), requireScreen: async () => desk }));
vi.mock("@/lib/services/screens-shown", async (original) => ({
  ...(await original<object>()),
  screensShownFor: async () => new Set(),
  keepingPreview: async (path: string) => path,
}));

const { prisma } = await import("@/lib/db");
const { clearMatch } = await import("@/app/actions/tournament");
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

/** The first three holes to one player, the next thirteen halved: 3&2. The strokes say the same: 3 against 4, then 4 each. */
const HOLES = [...new Array(3).fill("A"), ...new Array(13).fill("H"), null, null];
const strokes = (firstThree: number): (number | null)[] => [...new Array(3).fill(firstThree), ...new Array(13).fill(4), null, null];

/** A knockout of four, both semi-finals decided, and the play-off between the two beaten players returned on stroke cards. */
async function playOffOnStrokes() {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} knockout`, status: "live", launchedAt: new Date(), shape: "knockout", format: "match",
      qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single",
      dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const eventId = (desk.eventId = event.id);
  const players: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    players.push((await prisma.player.create({ data: { eventId, name: `${TAG} P${i}`, email: `${TAG}.p${i}@example.invalid`.toLowerCase(), handicap: 0, seed: i + 1, status: "confirmed" } })).id);
  }
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18, scoringBasis: "gross", thirdPlace: true },
  });
  await prisma.bracketWinner.createMany({
    data: [
      { eventId, key: "winners-0-0", winnerId: players[0], result: "3&2" },
      { eventId, key: "winners-0-1", winnerId: players[2], result: "1 up" },
    ],
  });
  const carrier = await prisma.group.create({ data: { eventId, stageId: stage.id, isCarrier: true, name: "Play-off for third", position: 10 } });
  const match = await prisma.match.create({
    data: { eventId, stageId: stage.id, groupId: carrier.id, round: 0, playerAId: players[3], playerBId: players[1], holes: JSON.stringify(HOLES), scoreStatus: "pending", scoredAt: new Date() },
  });
  await prisma.matchScorecard.createMany({
    data: [
      { eventId, matchId: match.id, slot: "A", strokes: JSON.stringify(strokes(3)) },
      { eventId, matchId: match.id, slot: "B", strokes: JSON.stringify(strokes(4)) },
    ],
  });
  return { stageId: stage.id, matchId: match.id };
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

describe("the play-off for third, with both players' strokes on it", () => {
  it("Clear the result, pressed with what Score entry gave the list, takes off the match and both cards", async () => {
    const { stageId, matchId } = await playOffOnStrokes();
    const cards = playOffsIn(await EntryPage({ searchParams: Promise.resolve({ round: stageId }) }));
    expect(cards.map((c) => [c.matchId, c.state]), "Score entry does not list the play-off, or lists it twice").toEqual([[matchId, "decided"]]);
    const [p] = cards;
    const held = async () => ({
      holes: JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true } })).holes) as unknown[],
      cards: await prisma.matchScorecard.count({ where: { matchId } }),
    });
    const stands = p.stands ? [p.stands] : undefined;

    // CONTROL: the club asks for the strokes by name. A press that names none of them takes off nothing.
    const without = await clearMatch(p.matchId, undefined, stands, p.concededBy, undefined, playOffShows(p));
    expect(without.ok).toBe(false);
    expect(without.error).toContain("This match has scores you have not seen, on 16 holes. Nothing was cleared.");
    expect(await held()).toEqual({ holes: HOLES, cards: 2 });

    // As `KnockoutTies.tsx` presses it.
    expect(await clearMatch(p.matchId, undefined, stands, p.concededBy, p.strokes, playOffShows(p))).toMatchObject({ ok: true });
    expect(await held()).toEqual({ holes: new Array(18).fill(null), cards: 0 });
  });
});
