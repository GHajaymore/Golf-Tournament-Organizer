import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { clubToday } from "@/lib/domain/club-clock";

/**
 * A PUBLISHED TEE SHEET STAYS SHOWN WHILE A GROUP IS OUT (row T11 of the golf ruling of 23 Dec 2026), on real rows through the real
 * actions. The hard cases, written before the build.
 *
 * Moving a player already asks each group whether it has begun: its time on the sheet has come at the club, or a card of it is at the
 * club. Hiding the sheet, and saving a draft over it, ask only whether the ROUND has a score. So a sheet can be taken back while its
 * first group is on the 3rd green, and every phone that keeps score for a group loses that group. Ruled: both presses ask the groups
 * too, and are refused in the group's own words with one ending, "The tee sheet stays shown once a group has started.", and the
 * next step, "To change a group that has not started, open this page again."
 *
 *   refused   a group whose time has come, by the CLUB's clock; the round's day gone by; a first card that arrives during the press
 *   taken     no group's time has come; a round with no day; a sheet nobody has been shown; a change that keeps the sheet shown
 *
 * A refusal writes nothing, tells nobody and leaves no line. A round whose card was in before the press keeps today's words, held in
 * `tee-sheet-change.audit.test.ts` ("is refused once the round has a score").
 *
 * THE CLOCK. The club is put in a zone where it is between 12 and 1 in the day now, so 8:00 AM has come and 5:00 PM has not, whenever
 * this runs. One row puts it where it is between 5 and 6 in the morning.
 *
 * A test called CONTROL holds today. The others are red until the guard is built. A red that begins "fixture" is the test's own.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-tee-sheet-stays-shown-while-a-group-is-out.audit.test.ts
 */
const jar = vi.hoisted(() => new Map<string, string>());
const pushed = vi.hoisted(() => ({ emails: [] as string[] }));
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
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async (keys: string[]) => void pushed.emails.push(...keys),
}));

/**
 * A PHONE'S CARD, BETWEEN THE PRESS'S FIRST LOOK AND ITS LOCK. It lands once, after the press has asked whether the round has a score
 * and as it opens its first transaction. The press holds no row yet, so the staging waits for nothing. A press that asks the groups
 * before that and not again does not see it; one that opens no transaction never runs it, and the row says so.
 */
const lands = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), asked: false, ran: 0 }));
vi.mock("@/lib/services/tee-sheet-change", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/tee-sheet-change")>();
  return {
    ...real,
    teeSheetVerdictFor: async (...args: Parameters<typeof real.teeSheetVerdictFor>) => {
      const verdict = await real.teeSheetVerdictFor(...args);
      lands.asked = true;
      return verdict;
    },
  };
});
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  const client = new Client();
  const open = client.$transaction.bind(client) as unknown as (...args: unknown[]) => Promise<unknown>;
  const opened = async (...args: unknown[]) => {
    const run = lands.run;
    if (run && lands.asked) {
      lands.run = null;
      await landsFreely(run);
      lands.ran += 1;
    }
    return open(...args);
  };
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

const { createSession, setActiveEvent } = await import("@/lib/auth");
const { saveTeeSheet, setTeeSheetPublished } = await import("@/app/actions/tee-sheet");

const prisma = new PrismaClient();
const TAG = `zz-sheet-stays-shown`;
const RUN = randomBytes(4).toString("hex");
const at = (who: string) => `${TAG}-${RUN}.${who}@example.invalid`;
const KEYS = ["ann", "bob", "cat", "dan", "eve", "fay", "gus", "hal", "ivy"] as const;
type Key = (typeof KEYS)[number];
const SAVED = "2026-11-28T18:00:00.000Z";
const TIMES = ["8:00 AM", "5:00 PM", "5:10 PM"];
const DRAWN: Key[][] = [["ann", "bob", "cat", "dan"], ["eve", "fay", "gus"], ["hal", "ivy"]];
/** The first group as it was; Hal goes to the second. */
const REDRAWN: Key[][] = [["ann", "bob", "cat", "dan"], ["eve", "fay", "gus", "hal"], ["ivy"]];

/** The ending, and the next step the golf ruling of 23 Dec adds to it (A1): the page opened again, where a group that has not started can be moved. */
const STAYS = "The tee sheet stays shown once a group has started. To change a group that has not started, open this page again.";
const GROUP_ONE_OUT = `Group 1 teed off at 8:00 AM. ${STAYS}`;
const CARD_CAME_IN = [
  `Group 2 has a card in. ${STAYS}`,
  // A press that asks the round again under its lock may answer in the words a scored round has today.
  "Round 1 has scores, so its tee sheet stays published. Correct the times on the sheet instead: only the players whose time changes are sent it.",
];

let orgId = "";
let assistantId = "";
let eventId = "";
let stageId = "";
const ids = {} as Record<Key, string>;

/** A fixed-offset zone where the hour is `hour` now. The sign of an "Etc/GMT" name is the other way round. */
function zoneWhereItIs(hour: number): string {
  const ahead = hour - new Date().getUTCHours();
  const offset = ahead < -12 ? ahead + 24 : ahead;
  if (offset === 0) return "UTC";
  return `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}
const dayAfter = (day: string, n: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
};

const sheetOf = (groups: Key[][], times = TIMES) => ({
  savedAt: SAVED,
  byHand: [],
  startType: "tee",
  groups: groups.map((g, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: times[i], playerIds: g.map((k) => ids[k]) })),
});
const row = () => prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeSheet: true, teeSheetPublished: true } });
const lines = async () => (await prisma.auditLog.findMany({ where: { eventId, action: "tee-sheet.changed" } })).map((l) => l.detail);
const everybody = () => KEYS.map(at).sort();

/** The round as each row finds it: a sheet, shown or not, on a day, at a club whose clock says `hour`. */
async function theRound(o: { hour?: number; day?: (today: string) => string; shown?: boolean; times?: string[] }): Promise<void> {
  const zone = zoneWhereItIs(o.hour ?? 12);
  await prisma.organization.update({ where: { id: orgId }, data: { timeZone: zone } });
  await prisma.stage.update({
    where: { id: stageId },
    data: { playedOn: (o.day ?? ((today) => today))(clubToday(zone)), teeSheetPublished: o.shown ?? true, teeSheet: JSON.stringify(sheetOf(DRAWN, o.times)) },
  });
}

/** Refused, and nothing at all came of it: the sheet, its flag, the alerts and Recent changes are as they were. */
async function nothingCameOf(before: Awaited<ReturnType<typeof row>>): Promise<void> {
  const now = await row();
  expect(now.teeSheetPublished, "the sheet was hidden while a group is out").toBe(true);
  expect(now.teeSheet, "the sheet was written over while a group is out").toBe(before.teeSheet);
  expect(pushed.emails, "players were told of a sheet that was not taken back").toEqual([]);
  expect(await lines(), "Recent changes says the sheet was hidden").toEqual([]);
}

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club", timeZone: "UTC" } })).id;
  assistantId = (await prisma.user.create({ data: { email: at("assistant"), name: `${TAG} Assistant`, password: "x", emailVerifiedAt: new Date() } })).id;
  eventId = (
    await prisma.event.create({
      data: { organizationId: orgId, name: `${TAG} medal ${RUN}`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${RUN}`, status: "live" },
    })
  ).id;
  stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } })).id;
  // A second round, so the first is called "Round 1".
  await prisma.stage.create({ data: { eventId, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  await prisma.account.create({ data: { eventId, email: at("assistant"), name: `${TAG} Assistant`, role: "assistant" } });
  for (const [i, key] of KEYS.entries()) {
    ids[key] = (await prisma.player.create({ data: { eventId, name: `zz-${key}`, email: at(key), handicap: 10 + i, seed: i + 1, status: "confirmed" } })).id;
  }
});

beforeEach(async () => {
  lands.run = null;
  lands.asked = false;
  lands.ran = 0;
  await prisma.scorecard.deleteMany({ where: { eventId } });
  await prisma.auditLog.deleteMany({ where: { eventId } });
  jar.clear();
  await createSession(assistantId);
  await setActiveEvent(eventId);
  pushed.emails.length = 0;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** The two presses that take a shown sheet back, each as the desk makes it. */
const TAKES_IT_BACK = [
  { press: "Unpublish", act: () => setTeeSheetPublished(stageId, false) },
  { press: "saving a draft over it", act: () => saveTeeSheet(stageId, sheetOf(REDRAWN), false, SAVED) },
] as const;

describe("a shown tee sheet is not taken back while a group is out", () => {
  for (const { press, act } of TAKES_IT_BACK) {
    it(`${press}: refused once the first group's time has come at the club`, async () => {
      await theRound({});
      const before = await row();
      const answer = await act();
      expect(answer, `${press} was taken while Group 1 is out on the course`).toEqual({ ok: false, error: GROUP_ONE_OUT });
      await nothingCameOf(before);
    });

    it(`${press}: refused the day after, when every group has been out`, async () => {
      await theRound({ day: (today) => dayAfter(today, -1) });
      const before = await row();
      // The draft keeps no group back: on a later day every one of them has begun, so it is sent as it stands.
      const answer = press === "Unpublish" ? await act() : await saveTeeSheet(stageId, sheetOf(DRAWN), false, SAVED);
      expect(answer, `${press} was taken a day after the round went out`).toEqual({ ok: false, error: GROUP_ONE_OUT });
      await nothingCameOf(before);
    });

    it(`${press}: refused when a group's first card reaches the club during the press`, async () => {
      // Nobody's time has come, and no card is in when the press is made. Group 2 went off early and its card arrives.
      await theRound({ times: ["4:50 PM", "5:00 PM", "5:10 PM"] });
      const before = await row();
      lands.run = () =>
        prisma.scorecard.create({ data: { eventId, stageId, playerId: ids.eve, strokes: JSON.stringify([5, ...new Array<number>(17).fill(0)]), status: "entered" } });
      const answer = press === "Unpublish" ? await act() : await saveTeeSheet(stageId, sheetOf(DRAWN, ["4:50 PM", "5:00 PM", "5:10 PM"]), false, SAVED);
      expect(lands.ran, `${press} asked nothing under a lock, so a card that arrives meanwhile is never seen`).toBe(1);
      expect(answer.ok, `${press} hid the sheet from a group whose card had just come in`).toBe(false);
      expect(CARD_CAME_IN).toContain(answer.error);
      await nothingCameOf(before);
    });
  }

  it("the clock asked is the club's own: at a club where it is not yet 6 in the morning the same sheet is taken back", async () => {
    await theRound({ hour: 5 });
    const answer = await setTeeSheetPublished(stageId, false);
    expect(answer.ok, "an 8:00 AM group was called out at a club where it is not yet 6 in the morning").toBe(true);
    expect((await row()).teeSheetPublished).toBe(false);
    // The other side of the same question, so this row cannot pass where nothing is asked at all.
    await theRound({ hour: 12 });
    expect((await setTeeSheetPublished(stageId, false)).ok, "the same sheet was taken back at a club where it is past noon").toBe(false);
  });
});

describe("CONTROL: a sheet nobody is playing from is still the desk's to take back", () => {
  it("CONTROL: no group's time has come: both presses are taken, and everybody on the sheet is told once", async () => {
    for (const { press } of TAKES_IT_BACK) {
      const later = ["4:50 PM", "5:00 PM", "5:10 PM"];
      await theRound({ times: later });
      pushed.emails.length = 0;
      const answer = press === "Unpublish" ? await setTeeSheetPublished(stageId, false) : await saveTeeSheet(stageId, sheetOf(REDRAWN, later), false, SAVED);
      expect(answer.ok, `${press} was refused before anybody has teed off: ${answer.error ?? ""}`).toBe(true);
      expect((await row()).teeSheetPublished).toBe(false);
      expect([...pushed.emails].sort()).toEqual(everybody());
    }
  });

  it("CONTROL: a round with no day, and one tomorrow, have nobody out whatever the times say", async () => {
    for (const day of [() => "", (today: string) => dayAfter(today, 1)]) {
      await theRound({ day });
      const answer = await setTeeSheetPublished(stageId, false);
      expect(answer.ok, `refused with nobody out: ${answer.error ?? ""}`).toBe(true);
      expect((await row()).teeSheetPublished).toBe(false);
    }
  });

  it("CONTROL: a draft of a sheet nobody has been shown is saved while the first group's time has come", async () => {
    await theRound({ shown: false });
    const answer = await saveTeeSheet(stageId, sheetOf(REDRAWN), false, SAVED);
    expect(answer, "a sheet that was never shown was refused as one that must stay shown").toEqual({ ok: true });
    const now = await row();
    expect(now.teeSheetPublished).toBe(false);
    expect(JSON.parse(now.teeSheet).groups[1].playerIds).toEqual(REDRAWN[1].map((k) => ids[k]));
    expect(pushed.emails).toEqual([]);
  });

  it("CONTROL: a change that keeps the sheet shown is still taken with a group out, and moves only who it moves", async () => {
    await theRound({});
    const answer = await saveTeeSheet(stageId, sheetOf(REDRAWN), true, SAVED);
    expect(answer.ok, `a change to a group that has not started was refused: ${answer.error ?? ""}`).toBe(true);
    const now = await row();
    expect(now.teeSheetPublished).toBe(true);
    expect(JSON.parse(now.teeSheet).groups[0].playerIds).toEqual(DRAWN[0].map((k) => ids[k]));
    expect(pushed.emails).toEqual([at("hal")]);
  });
});
