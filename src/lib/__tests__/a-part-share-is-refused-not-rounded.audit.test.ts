import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PART SHARE IS REFUSED IN WORDS, NEVER ROUNDED TO A WHOLE ONE WITHOUT A WORD
 * (old draft #1563, its second half; QA's gate, section 101.2, 2 Jan 2027).
 *
 * A shared cost split "by shares" stores a whole number of shares for each
 * person. The box on the money screen reads a decimal and sends it, so a typed
 * 1.5 reaches the action. What the action may NOT do is store another split
 * than the one typed and say nothing: the person is then recorded as owing
 * money she does not owe.
 *
 * THE CASE, BY HAND (invented names). A dinner of $90.00 = 9000 cents, Ann 1.5
 * shares, Bea 1 share.
 *
 *   as typed   1.5 + 1 = 2.5 shares.  9000 / 2.5 = 3600 a share.
 *              Ann 1.5 x 3600 = 5400 ($54.00).  Bea 1 x 3600 = 3600 ($36.00).  5400 + 3600 = 9000.
 *   rounded    1.5 becomes 2.  2 + 1 = 3 shares.  9000 / 3 = 3000 a share.
 *              Ann 2 x 3000 = 6000 ($60.00).  Bea 1 x 3000 = 3000 ($30.00).
 *
 * Rounded, Ann is recorded $6.00 (600 cents) over what was typed and Bea $6.00
 * under. The ruling (QA 101.2): the action REFUSES a share that is not a whole
 * number, in words, and stores nothing. The first two rows below are that ruling, at
 * the door that adds a cost and the door that edits one; the three after them
 * are controls that are right today and must stay so.
 *
 * Every row reads what was STORED (the rows of the ledger themselves) and what
 * each person is then charged, so a red names the fault.
 *
 * TourneyHQ records this money; it never moves it.
 *
 *   npx vitest run --config vitest.audit.config.ts a-part-share-is-refused-not-rounded
 */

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
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { addExpense, updateExpense } from "@/app/actions/expenses";
import { moneyFor } from "@/lib/services/expenses";

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-PARTSHARE";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const PEOPLE = ["Ann", "Bea"];
/** $90.00. */
const DINNER = 9_000;

let eventId = "";
let annUserId = "";
const player: Record<string, string> = {};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** Ann, who paid for the dinner, at the money screen of this outing. */
async function signInAnn() {
  jar.clear();
  await createSession(annUserId);
  await setActiveEvent(eventId);
}

/** The split as the ledger's own rows hold it, Ann then Bea; "nothing stored" when no line of that name exists. */
async function stored(description: string): Promise<string> {
  const lines = await prisma.expense.findMany({
    where: { eventId, description },
    select: { shares: { select: { playerId: true, weight: true, amountCents: true } } },
  });
  if (lines.length === 0) return "nothing stored";
  return lines
    .map((line) =>
      PEOPLE.map((who) => {
        const share = line.shares.find((s) => s.playerId === player[who]);
        if (!share) return `${who} not on it`;
        return `${who} weight ${share.weight}${share.amountCents === null ? "" : ` exact ${share.amountCents}`}`;
      }).join(", "),
    )
    .join(" AND AGAIN ");
}

/** What each is charged for that line, in cents, as the money screen works it out. */
async function charged(description: string): Promise<string> {
  const view = await moneyFor(eventId, at("ann"));
  const line = view.expenses.find((e) => e.description === description);
  if (!line) return "no such line on the money screen";
  return PEOPLE.map((who) => `${who} ${line.shares.find((s) => s.playerId === player[who])?.cents ?? 0}`).join(", ");
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} outing`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-outing-${Date.now()}`,
    },
    select: { id: true },
  });
  eventId = event.id;
  await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 },
  });
  for (const [i, who] of PEOPLE.entries()) {
    const p = await prisma.player.create({
      data: { eventId, name: `${TAG} ${who}`, email: at(who), seed: i + 1, status: "confirmed" },
      select: { id: true },
    });
    player[who] = p.id;
    const u = await prisma.user.create({
      data: { email: at(who), name: who, password: "x", emailVerifiedAt: new Date() },
      select: { id: true },
    });
    if (who === "Ann") annUserId = u.id;
    await prisma.account.create({ data: { eventId, email: at(who), name: who, role: "player" } });
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a $90.00 cost split by shares, 1.5 to Ann and 1 to Bea", () => {
  /**
   * BY HAND (the header has the working): as typed the split is 5400 and 3600; 2 : 1 is 6000 and 3000.
   * A weight of 2 was never typed. The action stores whole shares only, so the one honest answer is the refusal.
   */
  it("is refused in words and nothing is stored (never 2 and 1, which charges Ann $60.00 where she typed $54.00)", async () => {
    await signInAnn();
    const description = "Dinner, a share and a half";
    const res = await addExpense({
      description,
      amountCents: DINNER,
      paidBy: player.Ann,
      shares: [
        { playerId: player.Ann, weight: 1.5 },
        { playerId: player.Bea, weight: 1 },
      ],
    });
    const kept = await stored(description);
    expect(
      kept === "nothing stored" ? kept : `${kept}; charged in cents: ${await charged(description)}`,
      "what the ledger holds after 1.5 and 1 shares of 9000 cents were sent (as typed that is Ann 5400, Bea 3600)",
    ).toBe("nothing stored");
    expect(res.ok, "the action answered that it saved a split nobody typed").toBe(false);
    const words = res.error ?? "";
    expect(words.trim().split(/\s+/).length, `the refusal is said in words; it said: "${words}"`).toBeGreaterThan(2);
  });
});

describe("a $90.00 cost already split 2 and 1, edited to 1.5 and 1", () => {
  /**
   * BY HAND. Kept as 2 : 1 it is 9000 / 3 = 3000 a share: Ann 6000, Bea 3000. The edit asks for 5400 and 3600, which
   * whole shares of 1.5 cannot say. Refused, the line stays exactly as it was, and the answer is not "Saved".
   */
  it("is refused in words and the line keeps the split it had; 3 and 2, as the words say, is saved", async () => {
    await signInAnn();
    const description = "Dinner, edited to a share and a half";
    const added = await addExpense({
      description,
      amountCents: DINNER,
      paidBy: player.Ann,
      shares: [
        { playerId: player.Ann, weight: 2 },
        { playerId: player.Bea, weight: 1 },
      ],
    });
    expect(added, "CONTROL: the cost to edit was not added").toMatchObject({ ok: true });
    const line = await prisma.expense.findFirstOrThrow({ where: { eventId, description }, select: { id: true } });
    const split = (ann: number, bea: number) => [
      { playerId: player.Ann, weight: ann },
      { playerId: player.Bea, weight: bea },
    ];
    // What her screen was drawn with travels with the press, as the form sends it.
    const saw = { amountCents: DINNER, paidBy: player.Ann, shares: split(2, 1) };
    const res = await updateExpense(line.id, { amountCents: DINNER, paidBy: player.Ann, shares: split(1.5, 1), saw });
    expect(res.ok, "the action answered that it saved a split nobody typed").toBe(false);
    const words = res.error ?? "";
    expect(words, `the refusal says what is wrong with the shares; it said: "${words}"`).toMatch(/whole numbers/);
    expect(await stored(description), "the shares the ledger holds after the refused edit").toBe("Ann weight 2, Bea weight 1");
    expect(await charged(description), "what each is charged, in cents").toBe("Ann 6000, Bea 3000");

    // CONTROL, and what the refusal tells her to type: 3 + 2 = 5 shares, 9000 / 5 = 1800. Ann 5400, Bea 3600.
    const again = await updateExpense(line.id, { amountCents: DINNER, paidBy: player.Ann, shares: split(3, 2), saw });
    expect(again.error ?? "", "3 and 2, typed as the refusal says, was refused").toBe("");
    expect(await charged(description), "what each is charged after 3 and 2, in cents").toBe("Ann 5400, Bea 3600");
  });
});

describe("THE CONTROLS: what was typed is what is stored", () => {
  /**
   * BY HAND. 2 + 1 = 3 shares. 9000 / 3 = 3000 a share. Ann 2 x 3000 = 6000. Bea 3000. 6000 + 3000 = 9000.
   */
  it("whole shares, 2 and 1, are stored as typed: $60.00 and $30.00", async () => {
    await signInAnn();
    const description = "Dinner, two shares and one";
    const res = await addExpense({
      description,
      amountCents: DINNER,
      paidBy: player.Ann,
      shares: [
        { playerId: player.Ann, weight: 2 },
        { playerId: player.Bea, weight: 1 },
      ],
    });
    expect(res, "whole shares were refused").toMatchObject({ ok: true });
    expect(await stored(description), "the shares the ledger holds").toBe("Ann weight 2, Bea weight 1");
    expect(await charged(description), "what each is charged, in cents").toBe("Ann 6000, Bea 3000");
  });

  /**
   * BY HAND. A percent line is sent in hundredths of a percent: 50.4% is 5040 and 49.6% is 4960; together 10000,
   * a whole. Ann 9000 x 5040 / 10000 = 4536 ($45.36). Bea 9000 x 4960 / 10000 = 4464 ($44.64). 4536 + 4464 = 9000.
   * Both are whole numbers of hundredths, so a refusal of part shares leaves a percent line alone.
   */
  it("a split by percent, 50.4 and 49.6, is stored as typed: $45.36 and $44.64", async () => {
    await signInAnn();
    const description = "Dinner, by percent";
    const res = await addExpense({
      description,
      amountCents: DINNER,
      paidBy: player.Ann,
      shares: [
        { playerId: player.Ann, weight: 5_040 },
        { playerId: player.Bea, weight: 4_960 },
      ],
    });
    expect(res, "a split by percent was refused").toMatchObject({ ok: true });
    expect(await stored(description), "the hundredths of a percent the ledger holds").toBe("Ann weight 5040, Bea weight 4960");
    expect(await charged(description), "what each is charged, in cents").toBe("Ann 4536, Bea 4464");
  });

  /**
   * BY HAND. Exact amounts are the way to say a share and a half: $54.00 and $36.00, 5400 + 3600 = 9000, the bill.
   * Each is stored to the cent and charged to the cent; the weight beside an exact amount is the form's own 1.
   */
  it("exact amounts, $54.00 and $36.00, are untouched", async () => {
    await signInAnn();
    const description = "Dinner, exact amounts";
    const res = await addExpense({
      description,
      amountCents: DINNER,
      paidBy: player.Ann,
      shares: [
        { playerId: player.Ann, weight: 1, amountCents: 5_400 },
        { playerId: player.Bea, weight: 1, amountCents: 3_600 },
      ],
    });
    expect(res, "exact amounts that total the bill were refused").toMatchObject({ ok: true });
    expect(await stored(description), "the amounts the ledger holds").toBe("Ann weight 1 exact 5400, Bea weight 1 exact 3600");
    expect(await charged(description), "what each is charged, in cents").toBe("Ann 5400, Bea 3600");
  });
});
