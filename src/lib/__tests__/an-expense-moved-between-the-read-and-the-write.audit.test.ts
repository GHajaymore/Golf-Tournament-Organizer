import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";

/**
 * AN EXPENSE THAT MOVES BETWEEN THE CLUB'S READ AND ITS WRITE IS NOT WRITTEN OVER (D19-UNTOUCHED-BOX; the Principal Engineer's
 * design, section 3, "a fact spread over rows", and section 8). Hard case written before the build, by the Test Engineer, not the
 * builder. Real rows. Piece C: `updateExpense`, whose amount, payer and split are one fact spread over the expense and its shares.
 *
 * The treasurer typed $70 having seen $60, and the club holds $60 when the door first reads the expense. Another phone's $80 is
 * stored AFTER that read and before the write. Judged on that read, $70 replaces an $80 nobody showed the treasurer, and the
 * shares are rebuilt on it: everybody's share of the bill is wrong. The design's cure locks the expense row inside the transaction
 * (`SELECT … FOR UPDATE`) BEFORE it reads the figures it judges; a door that reads first and locks after (PACE "read before the
 * lock") is exactly what this catches.
 *
 * THE OTHER PHONE LANDS BETWEEN THE READ AND THE WRITE (`landsFreely`, `lands-in-between.ts`, copied unchanged from the branch
 * `claude/the-club-puts-an-entry-back`). A hook on the app's own client runs it once: the moment the door's FIRST read of this
 * expense has answered (on main, the read before the transaction), or just before its write if it never read it. The landing asks
 * for the row WITHOUT waiting (`FOR UPDATE SKIP LOCKED`): a door that already holds the row is the very press it is staged in, and
 * then the other phone stores its $80 after the press has answered. Either way, a press that saw $60 is never answered yes while
 * an $80 it never saw sat between its read and its write.
 *
 * RED on main: `updateExpense` asks nothing of what the treasurer saw and rebuilds the expense whole, so $70 goes over the $80.
 *
 *   npx vitest run --config vitest.audit.config.ts an-expense-moved-between
 */

/** Run once: after the door's first read of this expense has answered, or before its write if it never read it. */
const gap = vi.hoisted(() => ({ id: "", run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  const READS = ["findFirst", "findFirstOrThrow", "findUnique", "findUniqueOrThrow", "findMany"];
  const WRITES = ["update", "updateMany", "upsert"];
  const land = async () => {
    const run = gap.run;
    if (!run) return;
    gap.run = null;
    gap.ran += 1;
    await landsFreely(run);
  };
  return {
    prisma: new Client().$extends({
      query: {
        expense: {
          async $allOperations({ operation, args, query }) {
            const named = gap.id !== "" && JSON.stringify((args as { where?: unknown } | undefined)?.where ?? {}).includes(gap.id);
            if (named && WRITES.includes(operation)) await land();
            const answered = await query(args);
            if (named && READS.includes(operation)) await land();
            return answered;
          },
        },
      },
    }),
  };
});
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { updateExpense } = await import("@/app/actions/expenses");
type Expense = Parameters<typeof updateExpense>[1];

/** The plain client, for set-up, the other phone and clean-up: never hooked. */
const plain = new PrismaClient();
const MARK = "zz-expense-between-audit";
const RUN = `${process.pid}`;
const ids = { org: "", event: "", expense: "", p1: "", p2: "", p3: "" };

async function scrub() {
  await plain.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const email = `${MARK}-${RUN}@example.invalid`;
  const user = await plain.user.create({ data: { email, name: `${MARK} treasurer`, emailVerifiedAt: new Date() } });
  ids.org = (await plain.organization.create({ data: { name: `${MARK} club`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  ids.event = (
    await plain.event.create({
      data: {
        organizationId: ids.org, name: `${MARK} Away Day`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${RUN}`,
      },
    })
  ).id;
  await plain.account.create({ data: { eventId: ids.event, email, name: `${MARK} treasurer`, role: "admin" } });
  await plain.stage.create({ data: { eventId: ids.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  const player = (n: string, seed: number) =>
    plain.player.create({ data: { eventId: ids.event, name: `${MARK} ${n}`, email: `${MARK}-${n}-${RUN}@example.invalid`, handicap: 12.4, seed, status: "confirmed" } });
  ids.p1 = (await player("Hesketh Arblaster", 1)).id;
  ids.p2 = (await player("Ottoline Brayshaw", 2)).id;
  ids.p3 = (await player("Gervase Kilburn", 3)).id;
  ids.expense = (await plain.expense.create({ data: { eventId: ids.event, description: `${MARK} buggy hire`, amountCents: 6000, paidBy: ids.p1, category: "cart" } })).id;
  session = { eventId: ids.event, email, viewRole: "admin", name: `${MARK} treasurer`, role: "admin", userId: user.id, accountId: "" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await plain.$disconnect();
  }
});

const even = () => [ids.p1, ids.p2, ids.p3].map((playerId) => ({ playerId, weight: 1 }));

beforeEach(async () => {
  gap.run = null;
  gap.ran = 0;
  await plain.expenseShare.deleteMany({ where: { expenseId: ids.expense } });
  await plain.expense.update({
    where: { id: ids.expense },
    data: { description: `${MARK} buggy hire`, amountCents: 6000, paidBy: ids.p1, shares: { create: even().map((s) => ({ ...s, amountCents: null })) } },
  });
});

const amountHeld = async () => (await plain.expense.findUniqueOrThrow({ where: { id: ids.expense }, select: { amountCents: true } })).amountCents;
type Landing = "in between" | "held off" | "not staged";

/** The other phone's $80, staged inside the press: taken in between when nothing holds the row, otherwise held off. */
function stageTheOtherPhone(): { landed: () => Landing } {
  let landed: Landing = "not staged";
  gap.id = ids.expense;
  gap.run = async () => {
    const took = await plain.$transaction(async (tx) => {
      const free = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Expense" WHERE id = ${ids.expense} FOR UPDATE SKIP LOCKED`;
      if (free.length === 0) return false;
      await tx.expense.update({ where: { id: ids.expense }, data: { amountCents: 8000 } });
      return true;
    });
    landed = took ? "in between" : "held off";
  };
  return { landed: () => landed };
}

describe("an expense the other phone changed between the club's read and its write", () => {
  it("LB-X $70 typed having seen $60; the club reads $60; another phone's $80 lands before the write: refused naming $80, and the club keeps $80", async () => {
    const staged = stageTheOtherPhone();
    const press: Expense = saw(
      { description: `${MARK} buggy hire`, amountCents: 7000, paidBy: ids.p1, shares: even(), category: "cart" },
      { amountCents: 6000, paidBy: ids.p1, shares: even() },
    );
    const said = await updateExpense(ids.expense, press);
    const how = staged.landed();
    expect(how, "STAGING: the door neither read nor wrote this expense, so the other phone never landed and this proves nothing").not.toBe("not staged");
    if (how === "held off") {
      // The door held the row from before its read to its write: the other phone stores its $80 after the press, as it would have.
      expect(said.ok, `the press held the row and saw $60, so it was right to be stored, and was refused: ${said.error ?? ""}`).toBe(true);
      await plain.expense.update({ where: { id: ids.expense }, data: { amountCents: 8000 } });
      expect(await amountHeld()).toBe(8000);
      return;
    }
    expect(await amountHeld(), "$70 was written over the $80 another phone stored between the club's read and its write").toBe(8000);
    expect(said.ok, "the press was answered yes, though the $80 it never saw was held when it wrote").toBe(false);
    expect(said.error ?? "", "the refusal does not name the $80 now held").toMatch(/\$80(\.00)?/);
    expect(said.error ?? "").toMatch(/on another screen\. Look again before saving\./);
  });
});
