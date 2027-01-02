import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { ball, cupOnCards, EVERYBODY, holesAre, type Ball, type Cup, type Who } from "./cup-on-cards";

/**
 * EVERY WAY OUT OF THE FIELD GIVES THE MATCH THE DESK'S WITHDRAW GIVES (#1603 step 2; the Principal Engineer's row 8, 2 Jan 2027).
 * Written before the build, from the Rules. The desk's Withdraw and Disqualify are walked in
 * `a-desk-that-concedes-as-it-is-told.audit.test.ts`; these are the other three presses that end an entry:
 *   the member's own withdrawal      Events, "Withdraw", while entries are open and she is in no published draw
 *   the tee sheet's replacement      a later round's sheet: a guest steps in for her, and she is withdrawn in the same press
 *   several at once                  Entries, "Delete selected", which a live tournament takes only under a committee
 *                                    correction to the field
 *
 * The cup is `cup-on-cards.ts`; gross, scratch, one ball counting. THE CARDS, and the match BY HAND, are those of the desk's
 * row: Ann 3 on the 1st and 2nd, 4 elsewhere, PICKED UP on the 12th; Bea 5 everywhere, nothing on the 12th; Cal 4; Dee 5.
 *   holes 1, 2      Ann 3 v Cal 4    Aces win
 *   holes 3 to 11   Ann 4 v Cal 4    halved
 *   hole 12         Ann out, Bea nothing, Cal 4: it waits for Bea while she is in the field
 *   holes 13 to 18  Ann 4 v Cal 4    halved
 * Bea gone: nobody plays the 12th for the Aces (Rules 23.4, 3.2b). Two holes to one: ACES WIN 1 UP, the point 1 to 0,
 * whichever press took her out.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/every-way-out-of-the-field-works-the-match.audit.test.ts
 */
const TAG = "zz-cup-ways-out";
const DESK = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, role: "admin", viewRole: "admin" };
const session = { ...DESK, eventId: "" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
// Whoever moves in from a waiting list is told by email; nothing leaves the test.
vi.mock("@/lib/services/field-notify", async (original) => ({ ...(await original<typeof import("@/lib/services/field-notify")>()), notifyFieldChange: async () => {} }));

const { addCupMatch, publishCupLineup } = await import("@/app/actions/cup");
const { openCorrection, removeSignups, saveTeamScorecard } = await import("@/app/actions/tournament");
const { withdrawMyEntry } = await import("@/app/actions/enter");
const { replaceInTeeSheet } = await import("@/app/actions/tee-sheet");
const { cupBoard } = await import("@/lib/services/cup");

const prisma = new PrismaClient();
const club = cupOnCards(prisma, { addCupMatch, publishCupLineup, saveTeamScorecard, cupBoard }, session, TAG);

const CARDS: Record<Who, Ball> = { Ann: ball(4, { 1: 3, 2: 3, 12: "P" }), Bea: ball(5, { 12: null }), Cal: ball(4), Dee: ball(5) };
const TWO_UP_TWELFTH_OPEN = holesAre("H", { 1: "A", 2: "A", 12: null });
const ONE_UP_AFTER_EIGHTEEN = holesAre("H", { 1: "A", 2: "A", 12: "B" });
const ACES_ONE_UP = { aces: 1, blues: 0, result: "1 UP", status: "final", concededBy: null };

const statusOf = async (playerId: string) => (await prisma.player.findUniqueOrThrow({ where: { id: playerId }, select: { status: true } })).status;

/** Every card in: the Aces 2 up with the 12th waiting for Bea. */
async function allCardsIn(c: Cup) {
  for (const who of EVERYBODY) await club.cardIn(c, who, CARDS[who]);
  expect((await club.asItStands(c)).holes, "STAGING: on the cards, with Bea in the field, the Aces are 2 up and the 12th is open").toEqual(TWO_UP_TWELFTH_OPEN);
}

/** Bea is out of the field, and the match is the one the Rules give. */
async function acesHoldThePoint(c: Cup, how: string) {
  expect(await statusOf(c.p.Bea), `STAGING: ${how} left Bea in the field`).toBe("withdrawn");
  const after = await club.asItStands(c);
  expect(after.holes, `${how}: nobody plays the 12th for the Aces, so it is the Blues' (Rules 23.4, 3.2b)`).toEqual(ONE_UP_AFTER_EIGHTEEN);
  expect(after.point, how).toEqual(ACES_ONE_UP);
  expect(after.cup, how).toEqual({ aces: 1, blues: 0 });
}

beforeAll(() => club.openClub(), 120_000);
afterAll(async () => {
  try {
    await club.cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("row 8: the presses that end an entry away from the desk's Withdraw", () => {
  it("the member's own withdrawal: Ann and Bea hold the point, 1 up", async () => {
    // Entries are still open and no sheet is published, so her own Withdraw is there (`ownWithdrawalOpen`).
    const hers = `${TAG}.${randomBytes(4).toString("hex")}.bea@example.invalid`;
    const c = await club.makeCup({ emails: { Bea: hers }, event: { registrationOpen: true, registrationApproval: "auto", registrationToken: randomBytes(8).toString("hex") } });
    await prisma.account.create({ data: { eventId: c.eventId, email: hers, name: `${TAG} Bea`, role: "player" } });
    await allCardsIn(c);

    Object.assign(session, { email: hers, name: `${TAG} Bea`, role: "player", viewRole: "player" });
    try {
      expect(await withdrawMyEntry(c.eventId), "STAGING: Bea's own withdrawal").toEqual({ ok: true });
    } finally {
      Object.assign(session, DESK);
    }

    await acesHoldThePoint(c, "her own withdrawal");
  }, 120_000);

  it("replaced on a later round's tee sheet: Ann and Bea hold the point, 1 up", async () => {
    const c = await club.makeCup();
    await allCardsIn(c);
    // The afternoon's round, nobody out yet: the four are on its sheet, and Bea has not come back for it.
    const savedAt = "2027-01-02T12:00:00.000Z";
    const teeSheet = JSON.stringify({ savedAt, startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "1:30 PM", playerIds: [c.p.Ann, c.p.Bea, c.p.Cal, c.p.Dee] }] });
    const later = await prisma.stage.create({ data: { eventId: c.eventId, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", teeSheet } });

    expect(await replaceInTeeSheet(later.id, savedAt, c.p.Bea, { kind: "guest", name: `${TAG} Gil Orr`, index: "12.4" }, "no-show"), "STAGING: a guest steps in for Bea").toMatchObject({ ok: true });

    await acesHoldThePoint(c, "the replacement");
  }, 120_000);

  it("several at once, under a committee correction to the field: Ann and Bea hold the point, 1 up", async () => {
    const c = await club.makeCup();
    await allCardsIn(c);
    expect(await openCorrection("field", "zz a player went home at lunch"), "STAGING: the Organizer opens the field").toEqual({ ok: true });

    const res = await removeSignups([c.p.Bea]);
    expect(res, "STAGING: Delete selected").toMatchObject({ deleted: 0, withdrawn: 1, missing: 0 });
    expect(res.error, "STAGING: Delete selected").toBeUndefined();

    await acesHoldThePoint(c, "Delete selected");
  }, 120_000);

  it("CONTROL: several at once with the field not opened is refused: Bea is in the field and the match is as it was", async () => {
    const c = await club.makeCup();
    await allCardsIn(c);

    const res = await removeSignups([c.p.Bea]);
    expect(res).toMatchObject({ deleted: 0, withdrawn: 0, missing: 0 });
    expect(res.error).toMatch(/Withdraw players one at a time/);
    expect(await statusOf(c.p.Bea)).toBe("confirmed");
    expect((await club.asItStands(c)).holes).toEqual(TWO_UP_TWELFTH_OPEN);
  }, 120_000);
});
