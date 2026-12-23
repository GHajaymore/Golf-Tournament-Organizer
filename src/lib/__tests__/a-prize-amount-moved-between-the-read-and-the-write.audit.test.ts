import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";

/**
 * A FIGURE THAT MOVES BETWEEN THE CLUB'S READ AND ITS WRITE IS NOT WRITTEN OVER (D19-UNTOUCHED-BOX; the Principal Engineer's design,
 * section 3, "Atomic, in every door", and section 8, "Real rows, the gap between read and write"). Hard case written before the
 * build, by the Test Engineer, not the builder. Real rows. Piece A: one single-row door, a prize's amount (`updatePrize`).
 *
 * The secretary typed 25 having seen 20, and the club holds 20 when the door reads it: the press is right to be stored. But another
 * phone's 40 is stored AFTER that read and BEFORE the write. Judged on the read, the press goes through and 25 replaces a 40 nobody
 * showed the secretary: the purse pays the wrong amount. The design's cure puts the held figure in the write's own `WHERE` (or locks
 * the row before reading it), so the write finds the 40, and the press is refused naming it.
 *
 * THE OTHER PHONE LANDS BETWEEN THE READ AND THE WRITE (`landsFreely`, `lands-in-between.ts`, copied unchanged from the branch
 * `claude/the-club-puts-an-entry-back`). A hook on the app's own client runs it once: the moment the door's FIRST read of this prize
 * has answered, or, if the door wrote with no read of it at all (main), just before that write. Landed before the press began, it
 * would prove nothing: the read would see it (PACE "read before the lock"). The landing asks for the row WITHOUT waiting
 * (`FOR UPDATE SKIP LOCKED`): a door that holds the row locked is the very press it is staged in, and then the other phone stores
 * its 40 after the press has answered, as it would have. Either way the club ends on the 40, and a press that saw 20 is never
 * answered yes while a 40 it never saw sat between its read and its write.
 *
 * RED on main: `updatePrize` reads no figure and asks nothing of what the secretary saw, so its write puts 25 over the 40.
 *
 *   npx vitest run --config vitest.audit.config.ts a-prize-amount-moved-between
 */

/** Run once: after the door's first read of this prize has answered, or before its write if it never read it. */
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
        prize: {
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

const { updatePrize } = await import("@/app/actions/tournament");

/** The plain client, for set-up, the other phone and clean-up: never hooked. */
const plain = new PrismaClient();
const MARK = "zz-prize-between-audit";
const RUN = `${process.pid}`;
const ids = { org: "", event: "", prize: "" };

async function scrub() {
  await plain.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const email = `${MARK}-${RUN}@example.invalid`;
  const user = await plain.user.create({ data: { email, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  ids.org = (await plain.organization.create({ data: { name: `${MARK} club`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  ids.event = (
    await plain.event.create({
      data: {
        organizationId: ids.org, name: `${MARK} Summer Medal`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${RUN}`,
      },
    })
  ).id;
  await plain.account.create({ data: { eventId: ids.event, email, name: `${MARK} secretary`, role: "admin" } });
  ids.prize = (await plain.prize.create({ data: { eventId: ids.event, category: "Runner-up", amount: 20 } })).id;
  session = { eventId: ids.event, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await plain.$disconnect();
  }
});

beforeEach(async () => {
  gap.run = null;
  gap.ran = 0;
  await plain.prize.update({ where: { id: ids.prize }, data: { amount: 20 } });
});

const amountHeld = async () => (await plain.prize.findUniqueOrThrow({ where: { id: ids.prize }, select: { amount: true } })).amount;
type Landing = "in between" | "held off" | "not staged";

/** The other phone's 40, staged inside the press: taken in between when nothing holds the row, otherwise held off. */
function stageTheOtherPhone(): { landed: () => Landing } {
  let landed: Landing = "not staged";
  gap.id = ids.prize;
  gap.run = async () => {
    const took = await plain.$transaction(async (tx) => {
      const free = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Prize" WHERE id = ${ids.prize} FOR UPDATE SKIP LOCKED`;
      if (free.length === 0) return false;
      await tx.prize.update({ where: { id: ids.prize }, data: { amount: 40 } });
      return true;
    });
    landed = took ? "in between" : "held off";
  };
  return { landed: () => landed };
}

describe("a prize amount the other phone stored between the club's read and its write", () => {
  it("LB-P 25 typed having seen 20; the club reads 20; another phone's 40 lands before the write: refused naming 40, and the club keeps 40", async () => {
    const staged = stageTheOtherPhone();
    const said = await updatePrize(ids.prize, saw({ amount: 25 }, { amount: 20 }));
    const how = staged.landed();
    expect(how, "STAGING: the door neither read nor wrote this prize, so the other phone never landed and this proves nothing").not.toBe("not staged");
    if (how === "held off") {
      // The door held the row from its read to its write: the other phone stores its 40 after the press, as it would have.
      expect(said.ok, `the press held the row and saw 20, so it was right to be stored, and was refused: ${said.error ?? ""}`).toBe(true);
      await plain.prize.update({ where: { id: ids.prize }, data: { amount: 40 } });
      expect(await amountHeld()).toBe(40);
      return;
    }
    expect(await amountHeld(), "25 was written over the 40 another phone stored between the club's read and its write").toBe(40);
    expect(said.ok, "the press was answered yes, though the 40 it never saw was held when it wrote").toBe(false);
    expect(said.error ?? "", "the refusal does not name the 40, in the ruling's words").toMatch(
      /^Changed to \$40(\.00)? on another screen\. You typed \$25(\.00)?: type it again to replace it\.$/,
    );
  });
});
