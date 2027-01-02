import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A DRAFT NEVER HIDES A SHEET ANOTHER DESK HAS PUBLISHED SINCE (QA 81.5, written before the cure, 1 Jan 2027).
 *
 * The story. A round's sheet is saved and players have not been shown it. Desk A presses Re-draw and reads, under her new draw,
 * that nobody can see the saved one. Desk B publishes the saved sheet as it stands, and the players get their times. Desk A,
 * still reading that nobody can see it, presses Save sheet. Publishing stamps nothing (the sheet's `savedAt` stays), so the check
 * that stops two desks writing over each other sees the sheet A drew from and lets her through: her draft replaces B's sheet, the
 * sheet is hidden, and every player is told a new time will follow. Nobody chose that.
 *
 * What must happen, worked from the story and not from the code: a desk that says "the sheet I was reading was not shown to
 * players" (the save's fifth argument, `unshown`) is refused once it IS shown, in the sentence every stale press is given.
 * Nothing is written, the sheet stays shown, and nobody is told anything.
 *
 *   row  what is pressed                                                          what must happen
 *   a    saved, not shown; B publishes; A saves her draft, saying `unshown`       refused; B's sheet stored, shown; nobody told
 *   b    the same, B's Publish landing between A's first read and her write       the same
 *   c    CONTROL: nobody published; A saves her draft, saying `unshown`           taken: her draft is stored, not shown, nobody told
 *   d    CONTROL: A read a PUBLISHED sheet and says so; she saves a draft         taken, as today: hidden, its 8 players told once
 *   e    Group 1 has a card in and one of it has left; a change in Group 2        taken; the one who left is on no group
 *        CONTROL: a change that takes somebody still in the field out of Group 1  refused, as today
 *   f    Group 1 has a card in, sheet not shown; each press made by hand over it:   refused in Group 1's own words; the stored sheet
 *        Make empty groups, two change places, one taken out, the draw made again   is the one that was there
 *   g    Group 1's first card arrives while Make empty groups is being saved        the same
 *
 * Rows a and b are RED on the code as it stood on 1 Jan 2027 (the save takes four arguments and hides the sheet); c and d pass
 * there and must keep passing. The counts are made by hand from the fixture: eight entered players, all eight on the sheet, each
 * with one address, so a sheet taken back tells 8. The sentences are typed out, never read from the code that says them.
 *
 * Fixtures: `zz-two-desks-sheet` club, invented names, `@example.invalid`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-draft-never-hides-a-published-sheet.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
/** Every push the app asked for, one line per person told: its title and its body. */
const pushed = vi.hoisted(() => ({ said: [] as string[] }));
/** The other desk's press, landing once, as a save asks for the tournament's lock (`lands-in-between.ts`). */
const lands = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async (keys: string[], payload: { title: string; body: string }) => void pushed.said.push(...keys.map(() => `${payload.title} | ${payload.body}`)),
}));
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

import { createSession, setActiveEvent } from "@/lib/auth";
import { saveTeeSheet, setTeeSheetPublished } from "@/app/actions/tee-sheet";
import { clubToday } from "@/lib/domain/club-clock";
import type { TeeSheet } from "@/lib/domain/tee-sheet";

/**
 * The save as the cure takes it: the fifth argument says the desk was reading a sheet players had not been shown. On the code
 * as it stood the action has four parameters and drops it, which is why this is a cast and why rows a and b are red there.
 */
const save = saveTeeSheet as unknown as (stageId: string, sheet: TeeSheet, publish: boolean, baseSavedAt: string, unshown: boolean) => ReturnType<typeof saveTeeSheet>;

const prisma = new PrismaClient();
const MARK = "zz-two-desks-sheet";
const ZONE = "UTC";
/** The stamp of the sheet both desks opened. */
const SAVED = "2026-12-30T18:00:00.000Z";
/** Eight invented players, in the order they entered. */
const NAMES = ["Ilse Marrow", "Odo Fennick", "Brannoch Vale", "Tamsin Ould", "Per Lindqvar", "Wyn Castellan", "Aurel Dask", "Mirek Hollin"];
const FIELD = NAMES.length;

/** The sentence every press made from a sheet that has changed since is given, typed out. */
const CHANGED_ELSEWHERE = "The saved sheet was published while you were choosing, so players can see it now. Save yours again and they see no sheet until you publish.";
/** What a player is sent when a sheet they were shown is taken back, and when it is first shown (typed out). */
const NEW_TIME_WILL_FOLLOW = "a new time will follow";
const TIME_IS_SET = "Your tee time is set";
/** What the Recent changes line of a sheet hidden after it went out says, whatever the round is called. */
const HIDDEN_LINE = "hidden from players after publish";

const at = (who: string) => `${MARK}.${who}@example.invalid`;
const tomorrowAtTheClub = () => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1, 12)).toISOString().slice(0, 10);
};

let assistantId = "";
let eventId = "";
let stageId = "";
/** p[1] … p[8]: the eight, by their number. p[0] is unused so the rows read as they are written. */
const p: string[] = [""];

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { OR: [{ organizationId: { in: ids } }, { name: { startsWith: MARK } }] } });
  await prisma.user.deleteMany({ where: { email: { startsWith: `${MARK}.` } } });
  await prisma.organizationMember.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

/** A sheet as a desk sends it: two groups by the players' numbers, off the 1st. */
function sheet(groups: number[][], times: readonly string[]): TeeSheet {
  return {
    savedAt: "",
    startType: "tee",
    groups: groups.map((g, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: times[i], playerIds: g.map((n) => p[n]) })),
    byHand: [],
  };
}
/** The sheet that was saved and that desk B publishes as it stands: everybody placed, no group empty, so publishing settles nothing. */
const SAVED_GROUPS = [[1, 2, 3, 4], [5, 6, 7, 8]];
const SAVED_TIMES = ["8:00 AM", "8:10 AM"];
/** Desk A's new draw: other groups, three hours later. */
const DRAFT_GROUPS = [[8, 7, 6, 5], [4, 3, 2, 1]];
const DRAFT_TIMES = ["11:00 AM", "11:10 AM"];

type Stored = { savedAt: string; groups: Array<{ time: string; playerIds: string[] }> };
const row = () => prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeSheet: true, teeSheetPublished: true } });
const storedOf = (text: string) => JSON.parse(text) as Stored;
/** Puts the saved sheet in the row as an earlier save left it, with no door asked. */
async function put(published: boolean): Promise<string> {
  const teeSheet = JSON.stringify({ ...sheet(SAVED_GROUPS, SAVED_TIMES), savedAt: SAVED });
  await prisma.stage.update({ where: { id: stageId }, data: { teeSheetPublished: published, teeSheet } });
  return teeSheet;
}
const toldTakenBack = () => pushed.said.filter((line) => line.includes(NEW_TIME_WILL_FOLLOW));
const toldTheirTime = () => pushed.said.filter((line) => line.includes(TIME_IS_SET));
const hiddenLines = () => prisma.auditLog.count({ where: { eventId, action: "tee-sheet.changed", detail: { contains: HIDDEN_LINE } } });

beforeAll(async () => {
  await cleanup();
  const orgId = (await prisma.organization.create({ data: { name: `${MARK} Larkhill`, kind: "club", timeZone: ZONE } })).id;
  assistantId = (await prisma.user.create({ data: { email: at("assistant"), name: `${MARK} Assistant`, password: "x", emailVerifiedAt: new Date() } })).id;
  const e = await prisma.event.create({
    data: { organizationId: orgId, name: `${MARK} New Year Medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${Date.now()}`, status: "live" },
  });
  eventId = e.id;
  stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, playedOn: tomorrowAtTheClub() } })).id;
  await prisma.account.create({ data: { eventId, email: at("assistant"), name: `${MARK} Assistant`, role: "assistant" } });
  for (const [i, name] of NAMES.entries()) {
    p.push((await prisma.player.create({ data: { eventId, name: `${MARK} ${name}`, email: at(`p${i + 1}`), handicap: 8 + i, seed: i + 1, status: "confirmed" } })).id);
  }
});

beforeEach(async () => {
  await prisma.scorecard.deleteMany({ where: { eventId } });
  await prisma.auditLog.deleteMany({ where: { eventId } });
  await put(false);
  pushed.said.length = 0;
  lands.run = null;
  lands.ran = 0;
  // Both desks are the club's assistant, on two machines.
  jar.clear();
  await createSession(assistantId);
  await setActiveEvent(eventId);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a draft made over a sheet nobody could see is refused once another desk has published that sheet", () => {
  it("row a: B publishes the saved sheet; A's draft, made over the same stamp and saying `unshown`, is refused: B's sheet is stored, shown, and nobody is told", async () => {
    const saved = await put(false);
    expect(await setTeeSheetPublished(stageId, true), "fixture: desk B's Publish was refused").toMatchObject({ ok: true });
    const shownByB = await row();
    expect(shownByB.teeSheetPublished, "fixture: desk B's Publish did not show the sheet").toBe(true);
    expect(shownByB.teeSheet, "STAGING: publishing changed the stored sheet or its stamp, so the older two-desk check answers this and the row proves nothing").toBe(saved);
    expect(toldTheirTime(), "fixture: the eight were not each sent their time").toHaveLength(FIELD);
    pushed.said.length = 0;

    const res = await save(stageId, sheet(DRAFT_GROUPS, DRAFT_TIMES), false, SAVED, true);

    const after = await row();
    expect(after.teeSheetPublished, "desk A's draft hid the sheet desk B had published").toBe(true);
    expect(after.teeSheet, "desk A's draft replaced the sheet the players were sent").toBe(shownByB.teeSheet);
    expect(toldTakenBack(), "players were told a new time will follow, for a sheet nobody chose to take back").toEqual([]);
    expect(pushed.said, "a refused draft told somebody something").toEqual([]);
    expect(await hiddenLines(), "Recent changes says the sheet was hidden").toBe(0);
    expect(res, "desk A was not told the sheet had changed").toEqual({ ok: false, error: CHANGED_ELSEWHERE });
  });

  it("row b: B's Publish lands between A's first read and her write: A is refused the same way, and the players keep the times they were sent", async () => {
    const saved = await put(false);
    let publish: unknown = null;
    lands.run = async () => {
      publish = await setTeeSheetPublished(stageId, true);
    };

    const res = await save(stageId, sheet(DRAFT_GROUPS, DRAFT_TIMES), false, SAVED, true);

    expect(lands.ran, "STAGING: the save never asked for the tournament's lock, so nothing landed in between").toBe(1);
    expect(publish, "STAGING: desk B's Publish was refused, so nothing was published in between").toMatchObject({ ok: true });
    expect(toldTheirTime(), "STAGING: desk B's Publish did not send the eight their times").toHaveLength(FIELD);
    const after = await row();
    expect(after.teeSheetPublished, "desk A's draft hid the sheet desk B published while she was saving").toBe(true);
    expect(after.teeSheet, "desk A's draft replaced the sheet the players were sent").toBe(saved);
    expect(toldTakenBack(), "players were told a new time will follow, for a sheet nobody chose to take back").toEqual([]);
    expect(await hiddenLines(), "Recent changes says the sheet was hidden").toBe(0);
    expect(res, "desk A was not told the sheet had changed").toEqual({ ok: false, error: CHANGED_ELSEWHERE });
  });
});

describe("what must not change (controls: each passes on the code as it stood)", () => {
  it("row c: nobody published: A's draft, saying `unshown`, is taken; it is stored, not shown, and nobody is told", async () => {
    await put(false);

    const res = await save(stageId, sheet(DRAFT_GROUPS, DRAFT_TIMES), false, SAVED, true);

    expect(res, "a draft over a sheet nobody has been shown was refused").toEqual({ ok: true });
    const after = await row();
    expect(after.teeSheetPublished).toBe(false);
    const now = storedOf(after.teeSheet);
    expect(now.groups.map((g) => g.time)).toEqual(DRAFT_TIMES);
    expect(now.groups[0].playerIds).toEqual([p[8], p[7], p[6], p[5]]);
    expect(now.savedAt, "the draft was stored without a stamp of its own").not.toBe(SAVED);
    expect(pushed.said, "a draft told somebody").toEqual([]);
    expect(await hiddenLines()).toBe(0);
  });

  it("row d: A read a PUBLISHED sheet and says so: her draft still takes it back, and the eight it gave a time are each told once", async () => {
    await put(true);

    const res = await save(stageId, sheet(DRAFT_GROUPS, DRAFT_TIMES), false, SAVED, false);

    expect(res, "a desk that knows the sheet is out may no longer take it back with a draft").toMatchObject({ ok: true });
    const after = await row();
    expect(after.teeSheetPublished, "the draft was stored and the sheet left out").toBe(false);
    expect(storedOf(after.teeSheet).groups.map((g) => g.time)).toEqual(DRAFT_TIMES);
    // 8 on the sheet, one address each: 8 told, once.
    expect(toldTakenBack(), "the eight it had given a time were not each told once").toHaveLength(FIELD);
    expect(pushed.said, "somebody was told something else as well").toHaveLength(FIELD);
    // The same count row a asks to be nought: it can see a line when there is one.
    expect(await hiddenLines(), "Recent changes does not say the sheet was hidden").toBe(1);
  });

  it("row e: one of a group with a card in has left the field: every other group can still be changed, and that group still cannot", async () => {
    await put(false);
    await prisma.scorecard.create({ data: { eventId, stageId, playerId: p[1], strokes: JSON.stringify([4, ...new Array(17).fill(null)]) } });
    await prisma.player.update({ where: { id: p[4] }, data: { status: "withdrawn" } });
    try {
      const moved = await save(stageId, sheet([[1, 2], [5, 6, 7, 8]], SAVED_TIMES), false, SAVED, true);
      expect(moved.ok, "CONTROL: somebody was taken out of a group that has started").toBe(false);
      expect(storedOf((await row()).teeSheet).savedAt).toBe(SAVED);

      expect(await save(stageId, sheet([[1, 2, 3], [5, 6, 7]], SAVED_TIMES), false, SAVED, true), "nobody in Group 2 can be changed once one of Group 1 has left").toEqual({ ok: true });
      expect(storedOf((await row()).teeSheet).groups.map((g) => g.playerIds)).toEqual([[p[1], p[2], p[3]], [p[5], p[6], p[7]]]);
    } finally {
      await prisma.player.update({ where: { id: p[4] }, data: { status: "confirmed" } });
    }
  });
});

describe("a group that has begun is never emptied by a press made by hand (Golf, 1 Jan 2027; rows f and g)", () => {
  /** The refusal, typed out: Group 1 is the group of players 1 to 4, and player 1's card has a stroke on it. */
  const STARTED = "Group 1 has a card in. Its players, time and hole stay as they are. Change the groups that have not started.";
  const firstCard = () => prisma.scorecard.create({ data: { eventId, stageId, playerId: p[1], strokes: JSON.stringify([4, ...new Array(17).fill(null)]) } });
  /** Each press made by hand, as the sheet it sends: every one of them is a draft over a sheet players have not been shown. */
  const ROADS: [string, number[][]][] = [
    ["Make empty groups", [[], []]],
    ["two change places, 1 and 5", [[5, 2, 3, 4], [1, 6, 7, 8]]],
    ["one taken out, 4", [[1, 2, 3], [5, 6, 7, 8]]],
    ["the draw made again", DRAFT_GROUPS],
  ];

  for (const [road, groups] of ROADS) {
    it(`row f, ${road}: refused in the group's own words, and the stored sheet is the one that was there`, async () => {
      const saved = await put(false);
      await firstCard();
      expect(await save(stageId, sheet(groups, SAVED_TIMES), false, SAVED, true)).toEqual({ ok: false, error: STARTED });
      expect((await row()).teeSheet, `${road} wrote over a sheet whose first group has begun`).toBe(saved);
    });
  }

  it("row f, CONTROL: with that card in, somebody taken out of Group 2 is taken, and Group 1 is as it was", async () => {
    await put(false);
    await firstCard();
    expect(await save(stageId, sheet([[1, 2, 3, 4], [5, 6, 7]], SAVED_TIMES), false, SAVED, true)).toEqual({ ok: true });
    expect(storedOf((await row()).teeSheet).groups.map((g) => g.playerIds)).toEqual([[p[1], p[2], p[3], p[4]], [p[5], p[6], p[7]]]);
  });

  it("row g: Group 1's first card reaches the club while Make empty groups is being saved: refused the same way, and nothing is written", async () => {
    const saved = await put(false);
    lands.run = firstCard;
    const res = await save(stageId, sheet([[], []], SAVED_TIMES), false, SAVED, true);
    expect(lands.ran, "STAGING: the save never asked for the tournament's lock, so no card landed in between").toBe(1);
    expect(res, "a card that came in during the press was not seen").toEqual({ ok: false, error: STARTED });
    expect((await row()).teeSheet).toBe(saved);
  });
});
