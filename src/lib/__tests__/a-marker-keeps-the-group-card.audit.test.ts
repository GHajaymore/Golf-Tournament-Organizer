import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * ONE PHONE KEEPS THE FOURSOME'S CARD — AND NOBODY ELSE'S.
 *
 * The club asked for score entry "individual and foursome". `saveScorecard`
 * now lets a player keep the card of a partner drawn into their group on the
 * round's PUBLISHED tee sheet (domain/group-entry.ts). Everything that widens
 * who may write a score is asserted here against real rows, because the rule
 * is a join between the session, the field and a stored sheet — a mocked
 * Prisma would be asserting my own stub.
 *
 *   - a partner in the published group: may keep the card;
 *   - a player in ANOTHER group of the same round: refused;
 *   - the same partner while the sheet is still a DRAFT: refused;
 *   - a partner who has WITHDRAWN but is still on the sheet: refused;
 *   - the partner's card: may NOT be certified or disputed by the marker.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-MARKER";

let session: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;

vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { saveScorecard, certifyScorecard, disputeScorecard } = await import("@/app/actions/tournament");
const { DISQUALIFIED_WORDS, WITHDRAWN_WORDS } = await import("@/lib/domain/score-refusal");

let eventId = "";
let stageId = "";
const ids: Record<"me" | "partner" | "gone" | "other", string> = { me: "", partner: "", gone: "", other: "" };
const email = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();

const NINE = [4, 5, 3, 4, 4, 4, 3, 4, 5, null, null, null, null, null, null, null, null, null];

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function sheet(published: boolean) {
  await prisma.stage.update({
    where: { id: stageId },
    data: {
      teeSheetPublished: published,
      teeSheet: JSON.stringify({
        savedAt: "",
        startType: "tee",
        groups: [
          { name: "Group 1", startHole: 1, time: "8:10", playerIds: [ids.me, ids.partner, ids.gone] },
          { name: "Group 2", startHole: 1, time: "8:20", playerIds: [ids.other] },
        ],
      }),
    },
  });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      status: "live",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
    },
  });
  eventId = event.id;
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 },
  });
  stageId = stage.id;
  const make = async (who: keyof typeof ids, seed: number, status = "confirmed") => {
    const p = await prisma.player.create({
      data: { eventId, name: `${TAG} ${who}`, email: email(who), seed, status },
    });
    ids[who] = p.id;
  };
  await make("me", 1);
  await make("partner", 2);
  await make("gone", 3, "withdrawn");
  await make("other", 4);
});

beforeEach(async () => {
  session = { eventId, email: email("me"), viewRole: "player", name: "me", role: "player" };
  await prisma.scorecard.deleteMany({ where: { stageId } });
  await sheet(true);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const cardOf = (playerId: string) => prisma.scorecard.findFirst({ where: { stageId, playerId } });

describe("a player keeping score for their group", () => {
  it("may keep their own card, as before", async () => {
    const res = await saveScorecard(stageId, ids.me, NINE);
    expect(res.ok).toBe(true);
  });

  it("may keep a partner's card when the published sheet drew them together", async () => {
    const res = await saveScorecard(stageId, ids.partner, NINE);
    expect(res.ok).toBe(true);
    expect(JSON.parse((await cardOf(ids.partner))!.strokes)).toEqual(NINE);
  });

  it("may not keep the card of a player in another group", async () => {
    await expect(saveScorecard(stageId, ids.other, NINE)).rejects.toThrow(/group you were drawn with/);
    expect(await cardOf(ids.other)).toBeNull();
  });

  it("may not keep a partner's card while the sheet is still a draft", async () => {
    await sheet(false);
    await expect(saveScorecard(stageId, ids.partner, NINE)).rejects.toThrow(/group you were drawn with/);
    expect(await cardOf(ids.partner)).toBeNull();
  });

  it("may not keep the card of a partner who has withdrawn", async () => {
    // Refused one guard earlier or here — either way nothing is written.
    await expect(saveScorecard(stageId, ids.gone, NINE)).rejects.toThrow();
    expect(await cardOf(ids.gone)).toBeNull();
  });

  /**
   * WITHDRAWN WHILE THEIR PHONE HELD THE CARD (19 Dec 2026). They were told "You can only enter your own scorecard", about
   * their own scorecard. Every press on it says what happened, and nothing is written.
   */
  it.each([["withdrawn", WITHDRAWN_WORDS], ["disqualified", DISQUALIFIED_WORDS]])("a player who was %s is told so, on a hole, a signature and a flag", async (status, words) => {
    await prisma.player.update({ where: { id: ids.gone }, data: { status } });
    session = { eventId, email: email("gone"), viewRole: "player", name: "gone", role: "player" };
    try {
      await expect(saveScorecard(stageId, ids.gone, NINE)).rejects.toThrow(words);
      expect(await certifyScorecard(stageId, ids.gone)).toEqual({ ok: false, error: words });
      expect(await disputeScorecard(stageId, ids.gone)).toEqual({ ok: false, error: words });
      // Somebody who has gone keeps nobody's card either, and is told the same true thing.
      await expect(saveScorecard(stageId, ids.partner, NINE)).rejects.toThrow(words);
      expect(await prisma.scorecard.count({ where: { stageId } })).toBe(0);
    } finally {
      await prisma.player.update({ where: { id: ids.gone }, data: { status: "withdrawn" } });
    }
  });

  it("CONTROL: a partner is not told that somebody else was withdrawn", async () => {
    const said = await saveScorecard(stageId, ids.gone, NINE).then(() => "", (e: Error) => e.message);
    expect(said).toMatch(/group you were drawn with/);
    expect(said).not.toMatch(/withdrawn|disqualified/i);
  });

  it("may not certify or dispute the partner's card it kept", async () => {
    await saveScorecard(stageId, ids.partner, NINE);
    expect(await certifyScorecard(stageId, ids.partner)).toEqual({ ok: false, error: expect.stringMatching(/own scorecard/) });
    expect(await disputeScorecard(stageId, ids.partner)).toEqual({ ok: false, error: expect.stringMatching(/own scorecard/) });
    expect((await cardOf(ids.partner))!.status).toBe("entered");
  });

  /**
   * A RETURNED CARD IS NOT THE MARKER'S (2026-10-09). Walked in a 120-player
   * championship: Faye certified a 72, her marker pressed + on the 1st, and
   * the card went back to unsigned at 73 with nothing said and no record.
   */
  it("may not change a partner's card once its player has signed it, or flagged it", async () => {
    await saveScorecard(stageId, ids.partner, NINE);
    for (const status of ["certified", "disputed"]) {
      await prisma.scorecard.updateMany({ where: { stageId, playerId: ids.partner }, data: { status } });
      const changed = [5, ...NINE.slice(1)];
      await expect(saveScorecard(stageId, ids.partner, changed), status).rejects.toThrow(/has already signed or flagged this card, so nothing was saved/);
      const card = (await cardOf(ids.partner))!;
      expect(card.status, `${status}: the signature was taken off`).toBe(status);
      expect(JSON.parse(card.strokes), `${status}: the score was changed`).toEqual(NINE);
    }
  });

  it("CONTROL: may still fix its OWN card after signing it, until the committee approves", async () => {
    await saveScorecard(stageId, ids.me, [...NINE.slice(0, 9), 4, 4, 3, 5, 4, 4, 3, 4, 5]);
    await certifyScorecard(stageId, ids.me);
    const fixed = [5, ...NINE.slice(1, 9), 4, 4, 3, 5, 4, 4, 3, 4, 5];
    expect((await saveScorecard(stageId, ids.me, fixed)).ok).toBe(true);
    expect(JSON.parse((await cardOf(ids.me))!.strokes)[0]).toBe(5);
  });

  it("a player in the other group cannot reach into this one either", async () => {
    session = { eventId, email: email("other"), viewRole: "player", name: "other", role: "player" };
    await expect(saveScorecard(stageId, ids.me, NINE)).rejects.toThrow(/group you were drawn with/);
  });
});
