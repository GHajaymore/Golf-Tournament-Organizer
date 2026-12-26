import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { HoleResult } from "../domain/types";
import { moneyClub, type MoneyEvent } from "./money-fixture";

/**
 * SCORES SENT AFTER A CONCESSION THAT CHANGE A NASSAU: WHAT RECENT CHANGES SAYS, ON REAL ROWS (F2, 25 Dec 2026). The words and the
 * arithmetic are worked by hand in `domain/__tests__/scores-after-a-concession.test.ts`. Here: the organizer records the concession, a
 * phone sends holes afterwards, and the club's record has one line for each thing they did, however often they are sent, only where a
 * Nassau reads the match, and never of a pair that did not turn up.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/scores-after-a-concession.audit.test.ts
 */
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { forfeitMatch, keepMyMatchHoles } = await import("@/app/actions/tournament");

const prisma = new PrismaClient();
const TAG = "zz-audit-late-scores";
const club = moneyClub(prisma, TAG);
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const holes = (word: string) => [...word].map((c): HoleResult => (c === "." ? null : (c as "A" | "B" | "H")));
const recordOf = async (matchId: string) =>
  (await prisma.auditLog.findMany({ where: { matchId, action: "match.late-scores" }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((l) => l.detail);
/** The organizer, at the desk and keeping a match on a phone. */
const theSecretaryOf = (e: MoneyEvent) => {
  session = { eventId: e.eventId, email: `${TAG}-sec@example.invalid`, name: `${TAG} secretary`, role: "admin", viewRole: "admin", userId: "", accountId: "" };
};
const sends = async (matchId: string, now: string, read: string) => expect(await keepMyMatchHoles(matchId, holes(now), holes(read)), now).toMatchObject({ ok: true });
const line = (did: string) => `${TAG} Ann v ${TAG} Bea: scores sent after ${TAG} Bea conceded ${did}. If those holes were played after the concession, take them off the card.`;

/** Ann v Bea with this card, which Bea then concedes. */
async function conceded(card: string, type: string, nassau: boolean) {
  const e = await club.event();
  const { stageId, matchIds } = await e.singles([["Ann", "Bea", card]], { type, matchKeptBy: "holes" });
  if (nassau) await e.game(stageId, "nassau");
  theSecretaryOf(e);
  expect(await forfeitMatch(matchIds[0], e.id.Bea)).toMatchObject({ ok: true });
  return matchIds[0];
}
/** Ann 5 up after nine; then Bea wins the 10th to the 14th, five up on the back nine with four to play. */
const AFTER_NINE = "AAAAAHHHH.........";
const HER_BACK = "AAAAAHHHHBBBBB....";
/** Ann 2 up after sixteen; then Bea wins the last two, so the card is level. */
const AFTER_16 = "AHHHHHHHHAHHHHHH..";
const LEVEL = "AHHHHHHHHAHHHHHHBB";

describe("holes sent over a concession that stands", () => {
  it("give the side that conceded the back nine: one line, though the last of them is taken off and sent again", async () => {
    const matchId = await conceded(AFTER_NINE, "Round Robin", true);
    await sends(matchId, HER_BACK, AFTER_NINE);
    const said = [line(`give ${TAG} Bea the back nine, 5&4, and it counts in a Nassau`)];
    expect(await recordOf(matchId)).toEqual(said);
    await sends(matchId, HER_BACK, AFTER_NINE);
    await sends(matchId, "AAAAAHHHHBBBB.....", HER_BACK);
    await sends(matchId, HER_BACK, "AAAAAHHHHBBBB.....");
    expect(await recordOf(matchId), "a line for every time they were sent").toEqual(said);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: matchId } })).forfeitedBy, "the concession stands").not.toBe("");
  });

  it("make the card level: said of a single match, which goes to extra holes, and not of a round robin that stays level", async () => {
    const back = line(`give ${TAG} Bea the back nine, 1 up, and it counts in a Nassau`);
    const single = await conceded(AFTER_16, "Single Match Stage", true);
    await sends(single, LEVEL, AFTER_16);
    expect((await recordOf(single)).sort()).toEqual([back, line("make the card level, so the eighteen is halved in a Nassau")].sort());
    const league = await conceded(AFTER_16, "Round Robin", true);
    await sends(league, LEVEL, AFTER_16);
    expect(await recordOf(league)).toEqual([back]);
  });

  it("say nothing where no Nassau reads the match", async () => {
    const matchId = await conceded(AFTER_NINE, "Round Robin", false);
    await sends(matchId, HER_BACK, AFTER_NINE);
    expect(await recordOf(matchId)).toEqual([]);
  });

  it("say nothing of a pair that did not turn up, whose holes no Nassau reads", async () => {
    const e = await club.event();
    const stageId = await e.stage({ type: "Round Robin", format: "Four-Ball", matchKeptBy: "holes" });
    const [annAndBea, catAndDot] = await e.sides(stageId);
    const matchId = await e.sideMatch(stageId, annAndBea, catAndDot, "..................");
    await prisma.match.update({ where: { id: matchId }, data: { forfeitedBy: catAndDot, absentSide: catAndDot, scoredAt: new Date() } });
    await e.game(stageId, "nassau");
    theSecretaryOf(e);
    await sends(matchId, "BBBBB.............", "..................");
    expect((await prisma.match.findUniqueOrThrow({ where: { id: matchId } })).absentSide, "STAGING: the absence stands").toBe(catAndDot);
    expect(await recordOf(matchId)).toEqual([]);
  });
});
