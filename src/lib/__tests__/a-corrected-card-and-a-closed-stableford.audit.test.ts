import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A COURSE'S CARD CORRECTED UNDER A STABLEFORD WHOSE PRIZE IS GIVEN (row N6, 27 Dec 2026; the design of ruling b on #1831), on
 * real rows, pressed at the course editor's own door: whose prize it is, who goes through, and the desk that awards in the
 * same moment.
 *
 * BY HAND (Rule 21.1b: a net par is 2 points, one under 3, one over 1, two or more over 0). Every hole is a par 4.
 *   Card A, as played: stroke index 1 on the 1st and 2 on the 2nd.   Card B, corrected: index 1 on the 3rd and 2 on the 4th.
 *   Ann, off 2: 7 at the 1st and 2nd, 4 everywhere else.
 *     A: net 6 twice is 0 + 0, the 3rd and 4th 2 + 2, the other fourteen 28.  32      B: 0 + 0, net 3 twice is 3 + 3, and 28.  34
 *   Bea, off 0: fifteen pars and three bogeys, 30 + 3.  33 on either.
 *   Cy, off 0: 3s at the 5th and 6th, 32 + 6.  38.     Dot, off 0: a 3 at the 5th, 34 + 3.  37.     Eve, off 0: par.  36.
 * Four go through, first against fourth and second against third. On A: Cy v Bea and Dot v Eve. On B Ann is fourth: Cy v Ann.
 * Not a stroke of any card changes.
 *
 * Written before the cure: N6-1, N6-2 and N6-11 are red until the card is part of what a prize stands on and a round with no
 * match in it is listed. N6-10 is a CONTROL: it was right before, and says why.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-corrected-card-and-a-closed-stableford.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/**
 * Another desk's write, landing once, as the save asks for its first tournament's lock: whatever the save read before that is
 * out of date, and nothing is locked yet, so the write waits for nobody (`lands-in-between.ts`).
 */
const lands = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely, takesTheEventLock } = await import("./lands-in-between");
  const client = new Client();
  type Raw = (...args: unknown[]) => Promise<unknown>;
  const inside = (tx: object) =>
    new Proxy(tx, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (key === "$queryRaw") {
          return async (...args: unknown[]) => {
            const run = lands.run;
            if (run && takesTheEventLock("$queryRaw", args)) {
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

const { saveClubCourse } = await import("@/app/actions/courses");
const { setRoundClosed } = await import("@/app/actions/tournament");
const { loadEventStateUncached } = await import("../services/tournament");

/** Fixtures, reads and the other desk: a plain client. */
const watch = new PrismaClient();
const MARK = "zz-card-stableford";
const RUN = randomBytes(4).toString("hex");
const FOURS = new Array<number>(18).fill(4);
const CARD_A = [1, 2, 17, 18, ...Array.from({ length: 14 }, (_, i) => i + 3)];
const CARD_B = [17, 18, 1, 2, ...CARD_A.slice(4)];
const PLAYED: Record<string, { off: number; card: Record<number, number> }> = {
  Ann: { off: 2, card: { 1: 7, 2: 7 } },
  Bea: { off: 0, card: { 16: 5, 17: 5, 18: 5 } },
  Cy: { off: 0, card: { 5: 3, 6: 3 } },
  Dot: { off: 0, card: { 5: 3 } },
  Eve: { off: 0, card: {} },
};
const CAUSE = "the course card was corrected";
let made = 0;
const club = { id: "", email: "", user: "", course: "", courseName: "" };

async function cleanup() {
  const clubs = (await watch.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } })).map((o) => o.id);
  await watch.event.deleteMany({ where: { organizationId: { in: clubs } } });
  await watch.course.deleteMany({ where: { organizationId: { in: clubs } } });
  await watch.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await watch.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

/** A club of its own for each test, its secretary, and its course on card A. */
async function aClub() {
  made += 1;
  club.id = (await watch.organization.create({ data: { name: `${MARK} club ${made} ${RUN}`, kind: "club" } })).id;
  club.email = `${MARK}.sec.${made}.${RUN}@example.invalid`;
  club.user = (await watch.user.create({ data: { email: club.email, name: `${MARK} secretary`, password: "x", emailVerifiedAt: new Date() } })).id;
  await watch.organizationMember.create({ data: { organizationId: club.id, userId: club.user, role: "owner" } });
  club.courseName = `${MARK} links ${made} ${RUN}`;
  club.course = (
    await watch.course.create({ data: { organizationId: club.id, name: club.courseName, city: "", pars: JSON.stringify(FOURS), yards: "", strokeIndex: JSON.stringify(CARD_A) } })
  ).id;
}

interface Made {
  eventId: string;
  name: string;
  round: string;
  id: Record<string, string>;
}

/** A net Stableford on the club's course, each of `who` with the card worked above; `knockout` puts a bracket after it. */
async function stableford(called: string, who: string[], knockout = false): Promise<Made> {
  const name = `${MARK} ${called} ${made} ${RUN}`;
  const { id: eventId } = await watch.event.create({
    data: {
      organizationId: club.id, courseId: club.course, name, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
      format: "stroke", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", shareToken: randomBytes(10).toString("hex"),
    },
  });
  await watch.eventCourse.create({ data: { eventId, courseId: club.course } });
  await watch.account.create({ data: { eventId, email: club.email, name: `${MARK} secretary`, role: "admin" } });
  const groupId = (await watch.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  const round = (
    await watch.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stableford", holes: 18, nine: "full", scoringBasis: "net", handicapAllowance: 100 } })
  ).id;
  if (knockout) await watch.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  const id: Record<string, string> = {};
  for (const [i, w] of who.entries()) {
    id[w] = (
      await watch.player.create({
        data: { eventId, groupId, name: `${MARK} ${w}`, email: `${MARK}.${made}.${RUN}.${called}.${w}@example.invalid`.toLowerCase(), handicap: PLAYED[w].off, seed: i + 1, status: "confirmed" },
      })
    ).id;
  }
  return { eventId, name, round, id };
}
const cardIn = (t: Made, w: string) =>
  watch.scorecard.create({ data: { eventId: t.eventId, stageId: t.round, playerId: t.id[w], strokes: JSON.stringify(FOURS.map((p, h) => PLAYED[w].card[h + 1] ?? p)) } });
async function scored(called: string, who: string[], knockout = false): Promise<Made> {
  const t = await stableford(called, who, knockout);
  for (const w of who) await cardIn(t, w);
  return t;
}
/** The secretary, with this tournament open. */
const atTheDesk = (t: Made) => {
  session = { eventId: t.eventId, email: club.email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: club.user, accountId: "" };
};
const correct = (strokeIndex: number[], played?: "rescore" | "keep-history") =>
  saveClubCourse({ id: club.course, name: club.courseName, city: "", pars: FOURS, yards: [], strokeIndex, played });
const short = (name: string) => name.replace(`${MARK} `, "");
const board = async (t: Made) => (await loadEventStateUncached(t.eventId))!.strokeStandings.map((s) => `${short(s.player.name)} ${s.points}`);
const ties = async (t: Made) => (await loadEventStateUncached(t.eventId))!.brackets.winners.rounds[0].matches.map((m) => `${short(m.a.name)} v ${short(m.b.name)}`);
const holders = async (t: Made) =>
  Object.fromEntries((await watch.prize.findMany({ where: { eventId: t.eventId }, orderBy: { position: "asc" }, select: { category: true, winnerId: true } })).map((p) => [p.category, p.winnerId]));
const takenBack = async (t: Made) =>
  (await watch.auditLog.findMany({ where: { eventId: t.eventId, action: "prize.confirm-again" }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((l) => l.detail);

beforeAll(cleanup);
afterAll(async () => {
  try {
    lands.run = null;
    session = null;
    await cleanup();
  } finally {
    await watch.$disconnect();
  }
});

describe("the stroke index corrected under a live Stableford", () => {
  it("N6-1: first was given to Bea: Ann leads on the new card, the prize is empty with one line that says why, and nearest the pin stands", async () => {
    await aClub();
    const t = await scored("medal", ["Ann", "Bea"]);
    await watch.prize.createMany({ data: [{ eventId: t.eventId, position: 1, category: "Winner", winnerId: t.id.Bea }, { eventId: t.eventId, position: 2, category: "Nearest the pin", winnerId: t.id.Bea }] });
    atTheDesk(t);
    expect(await board(t), "CONTROL: card A, worked by hand").toEqual(["Bea 33", "Ann 32"]);
    expect(await correct(CARD_B)).toMatchObject({ ok: false, needsConfirm: true });
    expect((await holders(t)).Winner, "asked, and nothing moves before the answer").toBe(t.id.Bea);

    expect(await correct(CARD_B, "rescore")).toEqual({ ok: true, courseId: club.course });
    expect(await board(t)).toEqual(["Ann 34", "Bea 33"]);
    expect(await holders(t)).toEqual({ Winner: null, "Nearest the pin": t.id.Bea });
    expect(await takenBack(t)).toEqual([`Winner: ${t.id.Bea}, until ${CAUSE}. Confirm the winner again.`]);
    expect(await watch.auditLog.count({ where: { eventId: t.eventId, action: "card-correction-owed" } }), "nothing is left owed").toBe(0);
  });

  it("N6-11: first is given to Bea as the save asks for the tournament: it is taken back, never left on card A's order with no line", async () => {
    await aClub();
    const t = await scored("medal", ["Ann", "Bea"]);
    const { id: first } = await watch.prize.create({ data: { eventId: t.eventId, position: 1, category: "Winner", winnerId: null } });
    atTheDesk(t);
    lands.ran = 0;
    lands.run = () => watch.prize.update({ where: { id: first }, data: { winnerId: t.id.Bea } });
    expect(await correct(CARD_B, "rescore")).toEqual({ ok: true, courseId: club.course });
    expect(lands.ran, "fixture: the award landed as the save asked for the tournament's lock").toBe(1);
    expect(await board(t)).toEqual(["Ann 34", "Bea 33"]);
    expect(await holders(t)).toEqual({ Winner: null });
    expect(await takenBack(t)).toEqual([`Winner: ${t.id.Bea}, until ${CAUSE}. Confirm the winner again.`]);
  });

  // It was right before this change: a score the answer was not given for is asked about, with every tournament locked.
  it("N6-10 (CONTROL): Keep was answered, and a first card lands in another tournament at the course meanwhile: asked again, and nothing is written", async () => {
    await aClub();
    const t = await scored("medal", ["Ann", "Bea"]);
    const late = await stableford("autumn", ["Eve"]);
    atTheDesk(t);
    lands.ran = 0;
    lands.run = () => cardIn(late, "Eve");
    expect(await correct(CARD_B, "keep-history")).toMatchObject({ ok: false, needsConfirm: true, events: expect.arrayContaining([t.name, late.name]) });
    expect(lands.ran, "fixture: the card landed as the save asked for the first tournament's lock").toBe(1);
    expect((await watch.course.findUniqueOrThrow({ where: { id: club.course }, select: { strokeIndex: true } })).strokeIndex).toBe(JSON.stringify(CARD_A));
  });
});

describe("the stroke index corrected under a closed qualifying round", () => {
  it("N6-2: Ann is in for Bea, and the draw is made again", async () => {
    await aClub();
    const t = await scored("qualifier", Object.keys(PLAYED), true);
    atTheDesk(t);
    expect(await board(t), "CONTROL: card A, worked by hand").toEqual(["Cy 38", "Dot 37", "Eve 36", "Bea 33", "Ann 32"]);
    expect((await setRoundClosed(t.round, true, true)).ok).toBe(true);
    expect(await ties(t), "CONTROL: the close drew first against fourth").toEqual(["Cy v Bea", "Dot v Eve"]);

    expect(await correct(CARD_B, "rescore")).toEqual({ ok: true, courseId: club.course });
    expect(await board(t)).toEqual(["Cy 38", "Dot 37", "Eve 36", "Ann 34", "Bea 33"]);
    expect(await ties(t)).toEqual(["Cy v Ann", "Dot v Eve"]);
  });

  it("the old card kept: nobody's place moves, and neither does the draw", async () => {
    await aClub();
    const t = await scored("qualifier", Object.keys(PLAYED), true);
    atTheDesk(t);
    expect((await setRoundClosed(t.round, true, true)).ok).toBe(true);
    expect(await correct(CARD_B, "keep-history")).toMatchObject({ ok: true });
    expect(await board(t)).toEqual(["Cy 38", "Dot 37", "Eve 36", "Bea 33", "Ann 32"]);
    expect(await ties(t)).toEqual(["Cy v Bea", "Dot v Eve"]);
  });
});
