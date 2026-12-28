import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A COMMITTEE'S STROKES CORRECTED UNDER A PRIZE ALREADY GIVEN (row M4, 27 Dec 2026), on real rows, pressed at the app's own door.
 *
 * `correctRoundStrokes` wrote the new figure and asked the draw, and never asked the prizes: the net board moved at the next
 * read and the prize list went on naming whoever had won on the old strokes. A prize can be given while the round is open
 * (a casual round at any time, and a knockout decided in its Final with its medal never closed), so the press is reachable.
 *
 * BY HAND (net is the gross less the whole playing handicap, Rule 3.3; no tees, so 100% of the figure given):
 *   Cal has no handicap index, and the committee gave him 18.  Eighteen fives are 90: net 72.
 *   Dee plays off 10.  Eleven fives and seven fours are 55 + 28 = 83: net 73.
 *   Low net is given to Cal. The committee corrects his strokes:
 *     to 16: net 74, and Dee leads by one.   to 19: net 71, still first.   to 17: net 73, level with Dee.
 * The prize goes back to be confirmed in all three (golf ruling of 27 Dec 2026, no. 4: "did anything the prize stood on change",
 * never "did the winner change"), and in none where the figure saved is the one already there.
 *
 * Written before the cure: M4-1, 2, 3, 6, 7 and 8 are red until the door reads what the prizes stand on and takes them back.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/corrected-strokes-take-the-prize-back.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/**
 * Another desk's write, landing once as the app asks for the tournament's row: `share` as the correction asks to read and
 * write its figure (FOR KEY SHARE), `update` as the prizes are about to be taken back (FOR UPDATE). Nothing is locked yet at
 * either, so what lands waits for nobody.
 */
const lands = vi.hoisted(() => ({ at: "share" as "share" | "update", run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  const client = new Client();
  type Raw = (...args: unknown[]) => Promise<unknown>;
  const asksFor = (args: unknown[]): "share" | "update" | null => {
    const first = args[0] as { strings?: unknown; sql?: unknown } | readonly string[] | undefined;
    const parts = Array.isArray(first) ? first : Array.isArray((first as { strings?: unknown })?.strings) ? ((first as { strings: string[] }).strings) : [];
    const text = parts.length > 0 ? parts.join("?") : typeof (first as { sql?: unknown })?.sql === "string" ? (first as { sql: string }).sql : "";
    if (!/\bFROM\s+"Event"/i.test(text)) return null;
    return /\bFOR\s+KEY\s+SHARE\b/i.test(text) ? "share" : /\bFOR\s+UPDATE\b/i.test(text) ? "update" : null;
  };
  const inside = (tx: object) =>
    new Proxy(tx, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (key === "$queryRaw") {
          return async (...args: unknown[]) => {
            const run = lands.run;
            if (run && asksFor(args) === lands.at) {
              lands.run = null;
              await landsFreely(run);
              lands.ran += 1;
            }
            return (value as Raw).call(target, ...args);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  const open = client.$transaction.bind(client) as unknown as (work: unknown, how?: unknown) => Promise<unknown>;
  const opened = (work: unknown, how?: unknown) =>
    open(typeof work === "function" ? (tx: object) => (work as (t: object) => Promise<unknown>)(inside(tx)) : work, how);
  return {
    prisma: new Proxy(client, {
      get(target, key) {
        if (key === "$transaction") return opened;
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
  };
});

const { correctRoundStrokes } = await import("@/app/actions/committee-figure");
const { correctionClosedSaid } = await import("@/lib/domain/committee-figure");
const { freezeRoundHandicaps } = await import("@/lib/services/round-handicap");
const { prizesToConfirmAgain, resultsUnderAwards } = await import("@/lib/services/confirm-again");
const { loadEventStateUncached } = await import("@/lib/services/tournament");

/** Fixtures, reads and the other desk: a plain client, so nothing here is ever taken for the app's own query. */
const watch = new PrismaClient();
const MARK = "zz-strokes-prize";
const RUN = randomBytes(4).toString("hex");
const REASON = `${MARK} handicap card shown at the desk`;
const FIVES = new Array<number>(18).fill(5);
/** Eleven fives and seven fours: 83. */
const DEES = FIVES.map((s, i) => (i < 11 ? s : 4));
const CAUSE = "a player’s strokes for the round were corrected";
let made = 0;

async function cleanup() {
  const clubs = (await watch.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } })).map((o) => o.id);
  await watch.event.deleteMany({ where: { organizationId: { in: clubs } } });
  await watch.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

interface Medal {
  eventId: string;
  stageId: string;
  cal: string;
  dee: string;
}

/**
 * One net medal round with both cards in. Cal has no index and the committee's 18 on the round; Dee plays off 10. `given` are
 * the prize lines Cal holds; nearest the pin is Dee's in every one, and no card can move it.
 */
async function medal(given: readonly string[] = ["Low net"]): Promise<Medal> {
  made += 1;
  const { id: organizationId } = await watch.organization.create({ data: { name: `${MARK} club ${made} ${RUN}`, kind: "club" } });
  const { id: eventId } = await watch.event.create({
    data: {
      organizationId, name: `${MARK} medal ${made} ${RUN}`, status: "live", shape: "series", format: "stroke", dates: "", course: "", city: "", address: "",
      regDeadline: "", shareToken: `${MARK}-${made}-${RUN}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify([7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14]),
    },
  });
  const { id: stageId } = await watch.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
  });
  const player = async (who: string, seed: number, handicap: number, handicapSource: string) =>
    (await watch.player.create({
      data: { eventId, name: `${MARK} ${who}`, email: `${MARK}.${made}.${RUN}.${who}@example.invalid`.toLowerCase(), handicap, handicapSource, seed, status: "confirmed" },
    })).id;
  const cal = await player("Cal", 1, 0, "none");
  const dee = await player("Dee", 2, 10, "manual");
  // The committee's 18, given before a card was in; the round's first card then freezes it as the figure played off.
  await watch.roundHandicap.create({ data: { eventId, stageId, playerId: cal, override: 18 } });
  await watch.scorecard.create({ data: { eventId, stageId, playerId: cal, strokes: JSON.stringify(FIVES), status: "entered" } });
  await watch.scorecard.create({ data: { eventId, stageId, playerId: dee, strokes: JSON.stringify(DEES), status: "entered" } });
  await freezeRoundHandicaps(eventId, stageId);
  for (const [position, category] of given.entries()) await watch.prize.create({ data: { eventId, position, category, winnerId: cal } });
  await watch.prize.create({ data: { eventId, position: given.length, category: "Nearest the pin", winnerId: dee } });
  session = { eventId, email: `${MARK}.staff@example.invalid`, viewRole: "admin", name: `${MARK} staff`, role: "admin", userId: `${MARK}-user`, accountId: "" };
  return { eventId, stageId, cal, dee };
}

const nets = async (t: Medal) => {
  const rows = (await loadEventStateUncached(t.eventId))!.strokeStandings;
  return Object.fromEntries(rows.map((s) => [s.player.name.replace(`${MARK} `, ""), s.net]));
};
const holders = async (t: Medal) =>
  Object.fromEntries((await watch.prize.findMany({ where: { eventId: t.eventId }, orderBy: { position: "asc" }, select: { category: true, winnerId: true } })).map((p) => [p.category, p.winnerId]));
const record = async (t: Medal, action: string) =>
  (await watch.auditLog.findMany({ where: { eventId: t.eventId, action }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((l) => l.detail);
const figure = async (t: Medal) =>
  (await watch.roundHandicap.findUniqueOrThrow({ where: { stageId_playerId: { stageId: t.stageId, playerId: t.cal } }, select: { frozen: true, override: true } }));
const correct = (t: Medal, strokes: number) => correctRoundStrokes(t.stageId, t.cal, strokes, REASON);

beforeAll(cleanup);
afterAll(async () => {
  try {
    lands.run = null;
    await cleanup();
  } finally {
    await watch.$disconnect();
  }
});

describe("the committee corrects Cal's strokes after low net was given to him", () => {
  it("CONTROL: the fixture is the case worked by hand: 72 and 73, Cal holds low net, and he plays off the committee's 18", async () => {
    expect(FIVES.reduce((a, b) => a + b, 0)).toBe(90);
    expect(DEES.reduce((a, b) => a + b, 0)).toBe(83);
    const t = await medal();
    expect(await nets(t)).toEqual({ Cal: 72, Dee: 73 });
    expect(await holders(t)).toEqual({ "Low net": t.cal, "Nearest the pin": t.dee });
    expect(await figure(t)).toEqual({ frozen: 18, override: 18 });
  });

  it("M4-1: to 16, Dee leads: low net is empty and says why, with one line for the prize and one for the correction", async () => {
    const t = await medal();
    expect(await correct(t, 16)).toEqual({ ok: true });
    expect(await nets(t)).toEqual({ Cal: 74, Dee: 73 });
    expect(await holders(t)).toEqual({ "Low net": null, "Nearest the pin": t.dee });
    expect(await record(t, "prize.confirm-again")).toEqual([`Low net: ${t.cal}, until ${CAUSE}. Confirm the winner again.`]);
    expect(await record(t, "strokes-corrected")).toHaveLength(1);
    const lines = await watch.prize.findMany({ where: { eventId: t.eventId }, select: { id: true, category: true, winnerId: true } });
    expect([...(await prizesToConfirmAgain(t.eventId, lines)).values()]).toEqual([`Was ${MARK} Cal until ${CAUSE}. Confirm the winner again.`]);
  });

  it("M4-2: to 19, Cal still leads on 71: taken back all the same", async () => {
    const t = await medal();
    expect(await correct(t, 19)).toEqual({ ok: true });
    expect(await nets(t)).toEqual({ Cal: 71, Dee: 73 });
    expect(await holders(t)).toEqual({ "Low net": null, "Nearest the pin": t.dee });
  });

  it("M4-3: to 17, level with Dee on 73: taken back", async () => {
    const t = await medal();
    expect(await correct(t, 17)).toEqual({ ok: true });
    expect(await nets(t)).toEqual({ Cal: 73, Dee: 73 });
    expect((await holders(t))["Low net"]).toBeNull();
  });

  it("M4-6: only low gross was given: it goes back too, as every prize a score decides does", async () => {
    const t = await medal(["Low gross"]);
    expect(await correct(t, 16)).toEqual({ ok: true });
    expect(await holders(t)).toEqual({ "Low gross": null, "Nearest the pin": t.dee });
    expect(await record(t, "prize.confirm-again")).toEqual([`Low gross: ${t.cal}, until ${CAUSE}. Confirm the winner again.`]);
  });
});

describe("what the same press leaves alone", () => {
  it("M4-4: no prize given: the correction is saved, and nothing is said of prizes", async () => {
    const t = await medal([]);
    await watch.prize.deleteMany({ where: { eventId: t.eventId } });
    expect(await correct(t, 16)).toEqual({ ok: true });
    expect([await figure(t), await record(t, "prize.confirm-again")]).toEqual([{ frozen: 16, override: 16 }, []]);
  });

  it("the 18 saved again as 18: the prize stands, no line says it was taken back, and none says his strokes were corrected", async () => {
    const t = await medal();
    expect(await correct(t, 18)).toEqual({ ok: true });
    expect(await holders(t)).toEqual({ "Low net": t.cal, "Nearest the pin": t.dee });
    expect(await record(t, "prize.confirm-again")).toEqual([]);
    expect(await record(t, "strokes-corrected")).toEqual([]);
  });

  /**
   * NOT A CORRECTION: the next card saved in a round freezes every confirmed player who has no figure yet, a late entrant among them
   * (`freezeRoundHandicaps`). Counted among what the prizes stand on, his new row took a prize back on a save that changed nobody's
   * score. Only a player with a score in the round is counted, in a round of individual cards. Written after the cure, with its fault.
   */
  it("a late entrant with no score is frozen for the round: what the prizes stand on is the same, and a scorer's figure moved is not (CONTROL)", async () => {
    const t = await medal();
    const before = await resultsUnderAwards(t.eventId, t.stageId);
    expect(before, "fixture: a prize is given, so there is something to stand on").not.toBeNull();
    const { id: late } = await watch.player.create({
      data: { eventId: t.eventId, name: `${MARK} Eli`, email: `${MARK}.${made}.${RUN}.eli@example.invalid`, handicap: 12, handicapSource: "manual", seed: 3, status: "confirmed" },
    });
    await freezeRoundHandicaps(t.eventId, t.stageId);
    expect(await watch.roundHandicap.count({ where: { stageId: t.stageId, playerId: late, frozen: { not: null } } }), "fixture: the freeze wrote his row").toBe(1);
    expect(await resultsUnderAwards(t.eventId, t.stageId)).toBe(before);
    await watch.roundHandicap.update({ where: { stageId_playerId: { stageId: t.stageId, playerId: t.dee } }, data: { frozen: { increment: 1 } } });
    expect(await resultsUnderAwards(t.eventId, t.stageId)).not.toBe(before);
  });

  it("M4-5: the round is closed: refused in the round's own words, with nothing written and the prize where it was", async () => {
    const t = await medal();
    await watch.stage.update({ where: { id: t.stageId }, data: { closedAt: new Date() } });
    expect(await correct(t, 16)).toEqual({ ok: false, error: correctionClosedSaid("Round 1") });
    expect([await figure(t), await holders(t)]).toEqual([{ frozen: 18, override: 18 }, { "Low net": t.cal, "Nearest the pin": t.dee }]);
    expect(await record(t, "prize.confirm-again")).toEqual([]);
  });
});

describe("the correction and another desk", () => {
  it("M4-7: low net is given to Cal as the correction asks for the tournament: it is taken back, never left on the old strokes with no line", async () => {
    const t = await medal([]);
    const { id: lowNet } = await watch.prize.create({ data: { eventId: t.eventId, position: 9, category: "Low net", winnerId: null } });
    await watch.prize.updateMany({ where: { eventId: t.eventId, category: "Nearest the pin" }, data: { winnerId: null } });
    expect(await watch.prize.count({ where: { eventId: t.eventId, winnerId: { not: null } } }), "fixture: nothing is given as the press begins").toBe(0);
    lands.at = "share";
    lands.ran = 0;
    lands.run = () => watch.prize.update({ where: { id: lowNet }, data: { winnerId: t.cal } });
    expect(await correct(t, 16)).toEqual({ ok: true });
    expect(lands.ran, "fixture: the award landed as the correction asked for the tournament's row").toBe(1);
    expect((await holders(t))["Low net"]).toBeNull();
    expect(await record(t, "prize.confirm-again")).toEqual([`Low net: ${t.cal}, until ${CAUSE}. Confirm the winner again.`]);
  });

  it("M4-8: the tournament is busy three times: the correction stands, and the desk is told the prizes could not be taken back", async () => {
    const t = await medal();
    let letGo = async () => {};
    lands.at = "update";
    lands.ran = 0;
    lands.run = async () => {
      let free = () => {};
      const until = new Promise<void>((r) => (free = r));
      let has = () => {};
      const holding = new Promise<void>((r) => (has = r));
      const done = watch.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${t.eventId} FOR UPDATE`;
          has();
          await until;
        },
        { maxWait: 5_000, timeout: 60_000 },
      );
      await holding;
      letGo = async () => {
        free();
        await done;
      };
    };
    try {
      await expect(correct(t, 16)).rejects.toThrow("The result is saved, but the prizes given on the old one could not be taken back just now. Check Prizes and award them again.");
      expect(lands.ran, "fixture: another press took the tournament as the prizes were about to be taken back").toBe(1);
    } finally {
      await letGo();
    }
    expect(await figure(t)).toEqual({ frozen: 16, override: 16 });
    expect(await record(t, "strokes-corrected")).toHaveLength(1);
    expect((await holders(t))["Low net"], "as it was: the desk is told to check Prizes").toBe(t.cal);
  }, 60_000);
});
