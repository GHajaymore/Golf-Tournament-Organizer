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
// A signed-in caller for the action (F-g, S1): the cookie jar the session reads and writes.
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));

const { moneyFor } = await import("@/lib/services/expenses");
const { recordSettlement } = await import("@/app/actions/expenses");
const { createSession, setActiveEvent } = await import("@/lib/auth");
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
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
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

  it("F-g: the pot is a party to the list, never a person: three people, the pot on its own line, its one line typed pot", async () => {
    const { ledger: l } = await ledger();
    // By hand: three players, so three people; the tin holds $30 and pays out all of it to Ann.
    expect((l?.standing ?? []).map((s) => s.playerId).sort()).toEqual([id.ann, id.bea, id.cat].sort());
    expect(l?.pot).toEqual({ name: STAKE_HOLDER_NAME, toPayOutCents: 3000 });
    expect((l?.transfers ?? []).map((t) => [t.fromKind, t.toKind])).toEqual([["pot", "player"]]);
  });
});

/**
 * NOBODY PAYS THE POT THROUGH THE LIST (F-g, the Principal Engineer's S1; Security review owed).
 *
 * Once the pot is a party, `recordSettlement` would take it as either end. A stake goes INTO the pot by the tick and by
 * nothing else, so the pot as PAYEE is refused for everybody, staff included: "Bea paid the pot $10" recorded by a player
 * moved Bea +10 and the pot -10, and the list then told the secretary the pot owes Bea $10, a record nobody but the
 * recorder can see is wrong. The pot as PAYER is the list's own line: staff, or the player it pays, record it (`mayMarkPaid`,
 * the rule the Mark paid button is offered by). A player it does not pay may not.
 */
describe("who may record a payment that names the pot (S1)", () => {
  const userIds = {} as Record<Who | "organizer", string>;
  async function signIn(who: Who | "organizer") {
    jar.clear();
    await createSession(userIds[who]);
    await setActiveEvent(eventId);
  }
  const rows = () => prisma.settlement.count({ where: { eventId } });

  beforeAll(async () => {
    for (const w of NAMES) {
      userIds[w] = (await prisma.user.create({ data: { email: email(w), name: `${TAG} ${w}`, password: "x", emailVerifiedAt: new Date() } })).id;
      await prisma.account.create({ data: { eventId, email: email(w), name: `${TAG} ${w}`, role: "player" } });
    }
    userIds.organizer = (await prisma.user.create({ data: { email: organizer, name: "zz Secretary", password: "x", emailVerifiedAt: new Date() } })).id;
    await prisma.account.create({ data: { eventId, email: organizer, name: "zz Secretary", role: "admin" } });
  });

  it("refuses 'Bea paid the pot' from Bea and from staff, and writes nothing", async () => {
    await prisma.settlement.deleteMany({ where: { eventId } });
    try {
      await signIn("bea");
      expect((await recordSettlement(id.bea, STAKE_HOLDER_ID, STAKE)).ok, "a player paid the pot through the list").toBe(false);
      await signIn("organizer");
      expect((await recordSettlement(id.bea, STAKE_HOLDER_ID, STAKE)).ok, "staff paid the pot through the list").toBe(false);
      expect(await rows(), "a payment to the pot was written").toBe(0);
    } finally {
      await prisma.settlement.deleteMany({ where: { eventId } });
    }
  });

  it("records 'the pot paid Ann' from staff and from Ann, and refuses it from Bea, whom it does not pay", async () => {
    await prisma.settlement.deleteMany({ where: { eventId } });
    try {
      await signIn("bea");
      expect((await recordSettlement(STAKE_HOLDER_ID, id.ann, 3000)).ok, "Bea recorded a line that names only Ann").toBe(false);
      expect(await rows()).toBe(0);
      await signIn("organizer");
      expect((await recordSettlement(STAKE_HOLDER_ID, id.ann, 3000)).ok, "staff could not record the pot's line").toBe(true);
      expect(await rows()).toBe(1);
      await prisma.settlement.deleteMany({ where: { eventId } });
      await signIn("ann");
      const res = await recordSettlement(STAKE_HOLDER_ID, id.ann, 3000);
      expect(res.ok, `Ann could not record the pot paying her: ${res.error ?? ""}`).toBe(true);
      expect(await rows()).toBe(1);
      expect((await moneyFor(eventId, email("ann"))).netCents, "Ann is square once the pot has paid her").toBe(0);
    } finally {
      await prisma.settlement.deleteMany({ where: { eventId } });
    }
  });

  /**
   * THE POT PAYS ONLY WHAT THE LIST SAYS IT OWES (Security F1). By hand: the tin holds three $10 stakes and owes Ann the
   * whole $30 (3000), and nobody else anything. So "the pot paid Ann $30" is the line; $30.01 is more than the pot owes
   * her; "the pot paid Bea" is a line that does not exist; and with every tick taken back the event holds no stake at all,
   * so the pot owes nobody. Each case for Ann (the payee) and for staff alike.
   */
  for (const who of ["ann", "organizer"] as const) {
    it(`${who}: refuses the pot paying where no stake is held, paying more than its line, or paying somebody it owes nothing`, async () => {
      await prisma.settlement.deleteMany({ where: { eventId } });
      try {
        await signIn(who);
        expect((await recordSettlement(STAKE_HOLDER_ID, id.ann, 3001)).ok, "the pot paid Ann more than it owes her").toBe(false);
        if (who === "organizer") {
          expect((await recordSettlement(STAKE_HOLDER_ID, id.bea, 500)).ok, "the pot paid Bea, whom it owes nothing").toBe(false);
        }
        await prisma.skinsEntry.updateMany({ where: { pot: { eventId } }, data: { confirmed: false } });
        try {
          expect((await moneyFor(eventId, email("ann"))).pot, "setup: with no tick the event still holds a stake").toBeNull();
          expect((await recordSettlement(STAKE_HOLDER_ID, id.ann, 1000)).ok, "a pot was made where no stake is held").toBe(false);
        } finally {
          await prisma.skinsEntry.updateMany({ where: { pot: { eventId } }, data: { confirmed: true } });
        }
        expect(await rows(), "a refused payment from the pot was written").toBe(0);
        // CONTROL: exactly the line is recorded, and leaves Ann square.
        const exact = await recordSettlement(STAKE_HOLDER_ID, id.ann, 3000);
        expect(exact.ok, `the pot's own line was refused: ${exact.error ?? ""}`).toBe(true);
        expect(await rows()).toBe(1);
        expect((await moneyFor(eventId, email("ann"))).netCents).toBe(0);
      } finally {
        await prisma.settlement.deleteMany({ where: { eventId } });
      }
    });
  }
});
