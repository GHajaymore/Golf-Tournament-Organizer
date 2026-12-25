import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { potCents } from "@/lib/domain/money";
import { DRAWN, drawn, held, makeClub, presses, scrubClub, stakeSeen, type Club } from "./money-settings-fixture-untouched-box";

/**
 * A STAKE THAT MOVES BETWEEN THE CLUB'S READ AND ITS WRITE IS NOT WRITTEN OVER (D19-UNTOUCHED-BOX piece D; the Golf Product Lead's
 * ruling of 23 Dec, "Piece D, Fable": "wanted for ONE money door (the stake, an upsert). A stake checked before the lock and written
 * after it is the same fault as N1c with real timing"). Hard case written before the build, by the Test Engineer, not the builder.
 * Real rows. The door: a side game's stake, `saveSideGame`, as the Money screen's stake box presses it.
 *
 * The secretary typed $20 in the Birdie pot having seen $10, and the club holds $10 when the door reads it: the press is right to be
 * stored. But another phone's $15 is stored AFTER that read and BEFORE the write. Judged on the read, the press goes through and $20
 * replaces a $15 nobody showed the secretary: three players pay $60 into a pot the other phone set at $45. The cure puts the held
 * stake in the write's own condition (or holds the row from the read to the write), so the write finds the $15 and the press is
 * refused naming it.
 *
 * THE OTHER PHONE LANDS BETWEEN THE READ AND THE WRITE (`landsFreely`, `lands-in-between.ts`, as the prize's row LB-P stages it on the
 * branch `claude/tests-untouched-box`). A hook on the app's own client runs it once: the moment the door's FIRST read of this game has
 * answered, or, if the door writes with no read of it at all (main: an upsert on the round, the kind and the group), just before that
 * write. Landed before the press began, it would prove nothing: the read would see it (PACE "read before the lock"). The landing asks
 * for the row WITHOUT waiting (`FOR UPDATE SKIP LOCKED`): a door that holds the row locked is the very press it is staged in, and then
 * the other phone stores its $15 after the press has answered, as it would have. Either way the club ends on the $15, and a press that
 * saw $10 is never answered yes while a $15 it never saw sat between its read and its write.
 *
 * The words: the ruling's two asserts, the held figure and "on another screen" (the stake box's sentence is said beside the box).
 *
 * RED on main: `saveSideGame` reads no stake and asks nothing of what the secretary saw, so its upsert puts $20 over the $15.
 *
 *   npx vitest run --config vitest.audit.config.ts a-stake-moved-between
 */

/** Run once: after the door's first read of this game has answered, or before its write if it never read it. */
const gap = vi.hoisted(() => ({ id: "", stage: "", run: null as null | (() => Promise<unknown>), ran: 0 }));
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
  /** This game, by its id or by the key the door upserts on (the round and the kind; the field's own game has no group). */
  const names = (where: unknown) => {
    const said = JSON.stringify(where ?? {});
    return gap.id !== "" && (said.includes(gap.id) || (said.includes(gap.stage) && said.includes('"birdies"')));
  };
  return {
    prisma: new Client().$extends({
      query: {
        sideGame: {
          async $allOperations({ operation, args, query }) {
            const named = names((args as { where?: unknown } | undefined)?.where);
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

const { saveSideGame } = await import("@/app/actions/side-games");
const { saveSkinsPot } = await import("@/app/actions/skins");
const { setCupSettings } = await import("@/app/actions/cup");
const { setLeagueSettings } = await import("@/app/actions/league");
const { setStageAllowance } = await import("@/app/actions/teams");

/** The plain client, for set-up, the other phone and clean-up: never hooked. */
const plain = new PrismaClient();
const MARK = "zz-stake-between-audit";
const RUN = `${process.pid}`;
const ANOTHER = /on another screen/;
const dollars = (n: number) => new RegExp(`\\$${n}(\\.00)?(?![0-9])`);

let club: Club;
let press: ReturnType<typeof presses>;

beforeAll(async () => {
  club = await makeClub(plain, MARK, RUN);
  press = presses(club, { saveSideGame, saveSkinsPot, setCupSettings, setLeagueSettings, setStageAllowance });
});

afterAll(async () => {
  try {
    await scrubClub(plain, MARK);
  } finally {
    await plain.$disconnect();
  }
});

beforeEach(async () => {
  gap.run = null;
  gap.ran = 0;
  session = club.session;
  await drawn(plain, club);
});

type Landing = "in between" | "held off" | "not staged";

/** The other phone's $15, staged inside the press: taken in between when nothing holds the row, otherwise held off. */
function stageTheOtherPhone(): { landed: () => Landing } {
  let landed: Landing = "not staged";
  gap.id = club.birdies;
  gap.stage = club.stage;
  gap.run = async () => {
    const took = await plain.$transaction(async (tx) => {
      const free = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "SideGame" WHERE id = ${club.birdies} FOR UPDATE SKIP LOCKED`;
      if (free.length === 0) return false;
      await tx.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
      return true;
    });
    landed = took ? "in between" : "held off";
  };
  return { landed: () => landed };
}

describe("a side game's stake the other phone stored between the club's read and its write", () => {
  it("SG-LB $20 typed having seen $10; the club reads $10; another phone's $15 lands before the write: refused naming $15, the pot three at $15", async () => {
    const staged = stageTheOtherPhone();
    const said = await press.stake("birdies", 2000, stakeSeen(DRAWN.birdies));
    const how = staged.landed();
    expect(how, "STAGING: the door neither read nor wrote this game, so the other phone never landed and this proves nothing").not.toBe("not staged");
    if (how === "held off") {
      // The door held the row from its read to its write: the other phone stores its $15 after the press, as it would have.
      expect(said.ok, `the press held the row and saw $10, so it was right to be stored, and was refused: ${said.error ?? ""}`).toBe(true);
      await plain.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
      expect((await held(plain, club)).birdies).toBe(1500);
      return;
    }
    const h = await held(plain, club);
    expect(h.birdies, "$20 was written over the $15 another phone stored between the club's read and its write").toBe(1500);
    expect(said.ok, "the press was answered yes, though the $15 it never saw was held when it wrote").toBe(false);
    expect(said.error ?? "", "the refusal does not name the $15").toMatch(dollars(15));
    expect(said.error ?? "").toMatch(ANOTHER);
    // Three players at $15 is $45 (not $60 at the $20 typed).
    expect(potCents(h.birdies, h.birdieEntrants)).toBe(4500);
  });
});
