import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { potCents } from "@/lib/domain/money";
import { saw } from "./a-press-says-what-it-saw";
import { DRAWN, drawn, makeClub, scrubClub, type Club } from "./money-settings-fixture-untouched-box";

/**
 * TWO PEOPLE TAKING STAKES AT TWO DESKS (slot 17 of the launch order; found while listing the money boxes that still write blind).
 * Hard cases written before the build, by the Test Engineer, not the builder. Real rows.
 *
 * "In the pot" is a row of names to tick, on Winners & money and on Skins. One tick sends the WHOLE list as that page drew it, with
 * the one name added, and the door replaces everybody who is in with that list. So: the Birdie pot holds Perpetua. At the first desk
 * Ambrose pays and is ticked. At the second desk, whose page was drawn before that, Lettice pays and is ticked. Ambrose is out of
 * the pot: he paid $10, he is not in the settle-up, and the pot is a stake short. No figure was typed and nobody is told.
 *
 *   PT-1  Lettice ticked on a page that shows only Perpetua, Ambrose in since: all three are in, a $30 pot
 *   PT-2  Perpetua unticked on that same page: she is out, and Ambrose stays
 *   PT-3  CONTROL nobody else changed anything: the list sent is the list held, as today
 *   PT-4  CONTROL the same tick sent again after a lost answer: in once, never twice
 *
 * THE DEFAULT, for Golf to confirm (no ruling names these lists): only the names this person ticked or unticked are changed;
 * everybody else stays as the club holds them. It is rule 1 of the untouched box: what was not touched is never written. Nothing is
 * refused, so there is no sentence. RED today: PT-1 and PT-2 at all three doors.
 *
 *   npx vitest run --config vitest.audit.config.ts a-tick-in-a-pot-changes-only-who-was-ticked
 */
const prisma = new PrismaClient();
const MARK = "zz-lastbox-pots";
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setSideGameEntrants } = await import("@/app/actions/side-games");
const { setSkinsEntrants } = await import("@/app/actions/skins");
const { setContestEntrants } = await import("@/app/actions/contests");

let club: Club;
let contest = "";
const PIN = 200;

type AnyDoor = (...args: unknown[]) => Promise<{ ok: boolean; error?: string }>;
/** THE ADAPTER: how a tick says who its page showed as in. One more trailing object, `{ saw: { playerIds } }`. Change it here only. */
const showed = (ids: readonly string[]) => saw({}, { playerIds: [...ids] });

interface Pot {
  name: string;
  stake: number;
  /** Who is in, exactly, as the club holds it before the row. */
  holds: (ids: readonly string[]) => Promise<unknown>;
  tick: (send: readonly string[], shown: readonly string[]) => Promise<{ ok: boolean; error?: string }>;
  whoIsIn: () => Promise<string[]>;
}
const ids = (rows: { playerId: string }[]) => rows.map((r) => r.playerId).sort();
const POTS: Pot[] = [
  {
    name: "a side game (`setSideGameEntrants`)",
    stake: DRAWN.birdies,
    holds: async (who) => {
      await prisma.sideGameEntry.deleteMany({ where: { sideGameId: club.birdies } });
      await prisma.sideGameEntry.createMany({ data: who.map((playerId) => ({ sideGameId: club.birdies, playerId })) });
    },
    tick: (send, shown) => (setSideGameEntrants as unknown as AnyDoor)(club.birdies, [...send], showed(shown)),
    whoIsIn: async () => ids(await prisma.sideGameEntry.findMany({ where: { sideGameId: club.birdies, confirmed: true, excluded: false }, select: { playerId: true } })),
  },
  {
    name: "the skins (`setSkinsEntrants`)",
    stake: DRAWN.skins,
    holds: async (who) => {
      await prisma.skinsEntry.deleteMany({ where: { potId: club.pot } });
      await prisma.skinsEntry.createMany({ data: who.map((playerId) => ({ potId: club.pot, playerId })) });
    },
    tick: (send, shown) => (setSkinsEntrants as unknown as AnyDoor)(club.stage, true, "full", [...send], "", showed(shown)),
    whoIsIn: async () => ids(await prisma.skinsEntry.findMany({ where: { potId: club.pot, confirmed: true }, select: { playerId: true } })),
  },
  {
    name: "a contest (`setContestEntrants`)",
    stake: PIN,
    holds: async (who) => {
      await prisma.contestEntry.deleteMany({ where: { contestId: contest } });
      await prisma.contestEntry.createMany({ data: who.map((playerId) => ({ contestId: contest, playerId })) });
    },
    tick: (send, shown) => (setContestEntrants as unknown as AnyDoor)(contest, [...send], showed(shown)),
    whoIsIn: async () => ids(await prisma.contestEntry.findMany({ where: { contestId: contest, confirmed: true, excluded: false }, select: { playerId: true } })),
  },
];

beforeAll(async () => {
  club = await makeClub(prisma, MARK, `${process.pid}`);
  contest = (await prisma.contest.create({ data: { eventId: club.event, stageId: club.stage, kind: "closest-pin", name: `${MARK} nearest the pin`, hole: 7, buyInCents: PIN } })).id;
});
afterAll(async () => {
  try {
    await scrubClub(prisma, MARK);
  } finally {
    await prisma.$disconnect();
  }
});
beforeEach(async () => {
  await drawn(prisma, club);
  session = club.session;
});

for (const pot of POTS) {
  describe(pot.name, () => {
    it("PT-1 Ambrose was ticked in at the other desk; Lettice is ticked on a page that shows only Perpetua: all three are in", async () => {
      const [perpetua, ambrose, lettice] = club.players;
      await pot.holds([perpetua, ambrose]);
      const said = await pot.tick([perpetua, lettice], [perpetua]);
      expect(said.ok, said.error ?? "").toBe(true);
      const now = await pot.whoIsIn();
      expect(now, "Ambrose paid at the other desk and was taken out by a tick on somebody else").toEqual([perpetua, ambrose, lettice].sort());
      expect(potCents(pot.stake, now.length), "the pot is a stake short").toBe(3 * pot.stake);
    });

    it("PT-2 Perpetua is unticked on that same page: she is out, and Ambrose stays in", async () => {
      const [perpetua, ambrose] = club.players;
      await pot.holds([perpetua, ambrose]);
      const said = await pot.tick([], [perpetua]);
      expect(said.ok, said.error ?? "").toBe(true);
      expect(await pot.whoIsIn(), "one name was unticked and everybody was taken out").toEqual([ambrose]);
    });

    it("PT-3 CONTROL nobody else changed anything: Lettice in, Perpetua out, exactly as ticked", async () => {
      const [perpetua, ambrose, lettice] = club.players;
      await pot.holds([perpetua, ambrose]);
      expect((await pot.tick([perpetua, ambrose, lettice], [perpetua, ambrose])).ok).toBe(true);
      expect(await pot.whoIsIn()).toEqual([perpetua, ambrose, lettice].sort());
      expect((await pot.tick([ambrose, lettice], [perpetua, ambrose, lettice])).ok).toBe(true);
      expect(await pot.whoIsIn()).toEqual([ambrose, lettice].sort());
    });

    it("PT-4 CONTROL the same tick sent again after its answer was lost: Lettice is in once", async () => {
      const [perpetua, , lettice] = club.players;
      await pot.holds([perpetua]);
      for (let sent = 0; sent < 2; sent += 1) expect((await pot.tick([perpetua, lettice], [perpetua])).ok).toBe(true);
      expect(await pot.whoIsIn()).toEqual([perpetua, lettice].sort());
    });
  });
}
