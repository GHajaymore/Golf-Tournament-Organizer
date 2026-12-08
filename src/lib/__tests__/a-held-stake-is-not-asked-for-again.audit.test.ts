import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A STAKE THE ORGANIZER ALREADY HOLDS IS NOT ASKED FOR AGAIN (PE money addendum A1, 8 Dec 2026).
 *
 * `confirmed` on a pot entry means "the organizer has the cash" (`domain/pot-entry.ts`, `PotDecision`;
 * `services/skins-pot.ts`, "Players whose STAKE is in the pot: confirmed entries only"). The suspected
 * defect: in Split shared-costs mode the ledger nets each confirmed entrant at `wonCents - stake` and
 * `settle` turns that into "Bea pays Ann $10", a stake Bea has, by the model's own word, already
 * handed to the organizer. Asked twice.
 *
 * WORKED FROM THE GAME, by the cash, not by nets (the code nets; this follows the notes):
 *
 *   before play   Ann, Bea and Cat each hand the organizer $10 (all three ticked: "has the cash").
 *                 The organizer holds $30.
 *   the round     a gross skins game, every hole tied at par until Ann birdies the 18th. A tied
 *                 hole carries (the skin rides on to the next hole), so the 18th is worth all 18
 *                 skins and Ann takes every one: the whole $30 is hers.
 *   afterwards    the organizer gives Ann the $30 he holds. Bea and Cat have nothing more to hand
 *                 over: each has lost exactly the $10 already handed in.
 *
 *   The absolute row: Bea, out of pocket in total, $10 (1000 cents), never $20.
 *
 * WHAT IS FOUND ON MAIN (e74656071, 7 Dec 2026): the ledger's list says Bea pays Ann $10 and Cat
 * pays Ann $10, and Bea's standing is -$10, so Bea's total out of pocket is $20 for a $10 stake.
 * The DEFECT WAS REAL; the test asserting the correct answer was `it.fails` until the fix (8 Dec
 * 2026, `domain/held-stakes.ts`): a held stake is a payment already made to whoever holds the pot,
 * so the ledger folds it in as it folds a recorded handover, and the holder is a party to the list.
 *
 * The control beside it holds what both readings of the tick agree on (the pot settled, $30,
 * all to Ann, all three entered), so a broken fixture is red there rather than hidden by `.fails`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-held-stake-is-not-asked-for-again.audit.test.ts
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { moneyFor } = await import("@/lib/services/expenses");
const { settleHalfFor } = await import("@/lib/services/money-settle");
const { skinsPotFor } = await import("@/lib/services/skins-pot");
const { resolveMoneyMode } = await import("@/lib/domain/money-mode");
const { STAKE_HOLDER_ID, STAKE_HOLDER_NAME } = await import("@/lib/domain/held-stakes");

const prisma = new PrismaClient();
const TAG = "zz-audit-held-stake";
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const NAMES = ["ann", "bea", "cat"] as const;
type Who = (typeof NAMES)[number];
const STAKE = 1000;

let eventId = "";
let stageId = "";
const id = {} as Record<Who, string>;
const email = (w: Who) => `${TAG}.${w}@example.invalid`;
const organizer = `${TAG}.organizer@example.invalid`;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      status: "live",
      shape: "single",
      // Split shared costs: the mode whose ledger draws Who pays whom.
      moneyMode: "split",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  for (const [i, w] of NAMES.entries()) {
    id[w] = (
      await prisma.player.create({
        data: { eventId, name: `${TAG} ${w}`, email: email(w), seed: i + 1, status: "confirmed", handicap: 0 },
      })
    ).id;
  }
  // Closed by the committee: the round is over and its pot may settle.
  stageId = (
    await prisma.stage.create({
      data: { eventId, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross", closedAt: new Date() },
    })
  ).id;
  const pot = await prisma.skinsPot.create({ data: { eventId, stageId, buyInCents: STAKE, net: false } });
  // Every entrant ticked: the organizer has each one's cash.
  await prisma.skinsEntry.createMany({ data: NAMES.map((w) => ({ potId: pot.id, playerId: id[w], confirmed: true })) });
  const par = (birdieOn18: boolean) => JSON.stringify(PARS.map((p, i) => (birdieOn18 && i === 17 ? p - 1 : p)));
  await prisma.scorecard.create({ data: { eventId, stageId, playerId: id.ann, strokes: par(true), status: "approved" } });
  await prisma.scorecard.create({ data: { eventId, stageId, playerId: id.bea, strokes: par(false), status: "approved" } });
  await prisma.scorecard.create({ data: { eventId, stageId, playerId: id.cat, strokes: par(false), status: "approved" } });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** The organizer's ledger as the Money screen reads it: the resolved mode, staff. */
async function ledger() {
  const ev = await prisma.event.findUniqueOrThrow({
    where: { id: eventId },
    select: { moneyMode: true, organization: { select: { moneyMode: true, kind: true } } },
  });
  const moneyMode = resolveMoneyMode({ eventMode: ev.moneyMode, orgMode: ev.organization.moneyMode, orgKind: ev.organization.kind });
  const half = await settleHalfFor({ eventId, email: organizer, name: "Organizer", isStaff: true, moneyMode });
  return { moneyMode, ledger: half.ledger };
}

describe("a Split-mode skins pot whose every stake the organizer holds", () => {
  it("control: the pot settles at $30, every skin to Ann, all three entered, and the ledger is drawn", async () => {
    const view = await skinsPotFor(eventId, stageId, false, "full", "");
    expect(view?.result?.provisional, "the round is closed and every card is in").toBe(false);
    expect([...(view?.entrantIds ?? [])].sort()).toEqual([id.ann, id.bea, id.cat].sort());
    expect(view?.result?.potCents).toBe(3 * STAKE);
    const ann = view?.result?.shares.find((s) => s.playerId === id.ann);
    expect(ann?.skins, "the 18th carried every tied hole").toBe(18);
    expect(ann?.wonCents, "the whole pot is Ann's").toBe(3000);
    const { moneyMode, ledger: l } = await ledger();
    expect(moneyMode).toBe("split");
    expect(l, "Split mode draws the organizer's ledger").not.toBeNull();
  });

  it("A1: a loser whose stake is held is asked for nothing more; Bea's total out of pocket is $10, not $20", async () => {
    const { ledger: l } = await ledger();
    const transfers = l?.transfers ?? [];
    const pays = (w: Who) => transfers.filter((t) => t.fromPlayerId === id[w]).reduce((a, t) => a + t.cents, 0);
    const bea = await moneyFor(eventId, email("bea"));
    const cat = await moneyFor(eventId, email("cat"));
    expect({
      // What the list asks each loser to hand over, on top of the stake already handed in.
      beaPaysOnTheList: pays("bea"),
      catPaysOnTheList: pays("cat"),
      // The player's own standing on their Money screen: what they still owe.
      beaStanding: bea.netCents,
      catStanding: cat.netCents,
      // The absolute row: the stake already handed in plus what the list asks for.
      beaOutOfPocket: STAKE + pays("bea"),
    }).toEqual({ beaPaysOnTheList: 0, catPaysOnTheList: 0, beaStanding: 0, catStanding: 0, beaOutOfPocket: 1000 });
  });

  it("A1: the one handover left is the organizer paying Ann the $30 he holds, and Mark paid squares it", async () => {
    const { ledger: l } = await ledger();
    expect(
      (l?.transfers ?? []).map((t) => ({ from: t.fromPlayerId, fromName: t.fromName, to: t.toPlayerId, cents: t.cents })),
    ).toEqual([{ from: STAKE_HOLDER_ID, fromName: STAKE_HOLDER_NAME, to: id.ann, cents: 3000 }]);
    const ann = await moneyFor(eventId, email("ann"));
    expect({ standing: ann.netCents, games: ann.gamesCents, handedIn: ann.heldCents }).toEqual({ standing: 3000, games: 2000, handedIn: 1000 });
    expect((await moneyFor(eventId, email("bea"))).heldCents, "Bea's breakdown says why she is square").toBe(STAKE);
    // The pot's own card says the same, through the same function.
    const view = await skinsPotFor(eventId, stageId, false, "full", "");
    expect(view?.transfers).toEqual([{ fromPlayerId: STAKE_HOLDER_ID, toPlayerId: id.ann, cents: 3000 }]);
    expect(view?.nameById[STAKE_HOLDER_ID]).toBe(STAKE_HOLDER_NAME);
    // The organizer hands Ann the $30 and records it, as the list's Mark settled does: everybody is square.
    await prisma.settlement.create({ data: { eventId, fromPlayerId: STAKE_HOLDER_ID, toPlayerId: id.ann, cents: 3000, recordedBy: organizer } });
    try {
      const after = await ledger();
      expect(after.ledger?.transfers ?? []).toEqual([]);
      expect((await moneyFor(eventId, email("ann"))).netCents).toBe(0);
    } finally {
      await prisma.settlement.deleteMany({ where: { eventId } });
    }
  });
});
