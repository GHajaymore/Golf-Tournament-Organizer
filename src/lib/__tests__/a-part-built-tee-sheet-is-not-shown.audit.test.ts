import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PART-BUILT TEE SHEET IS NOT SHOWN (M1, groups made by hand; written BEFORE the build, 28 Dec 2026).
 *
 * The doors, on real rows: the save, the flag, the launch, Put in a group and the moves. Every sentence here is typed out as it
 * was ruled (Golf Product Lead, 28 Dec, rulings 1 to 3; the brief's section 4), never read from the code that says it, and
 * every count is made by hand from the fixture: twelve entered players, so nine placed leaves 12 - 9 = 3.
 *
 *   row  what is pressed                                                    what must happen
 *   1    a draft, 9 placed, one empty group                                 taken; the empty group and the hand marks are stored
 *   2    the same, publishing                                               refused, 3 with no group; the row untouched
 *   3    the flag door on that draft                                        the same sentence; the row untouched; nobody told
 *   4    all twelve placed, one empty group, a publishing save              shown; the empty group gone; the others keep their times
 *   5    the same through the flag door                                     shown; the settled sheet is stored with the flag
 *   6    a league week, two of twelve out, a sheet of ten                   shown (10 of 10); the same two marked in: refused, 2
 *   8    pairs: two partners in different groups                            refused, draft and publish
 *   9    a shown sheet, a thirteenth enters                                 stays shown; a whole publishing save is refused, 1;
 *   9b                                                                      Put in a group and a move are taken, and it stays shown
 *   10   a stored id that has since withdrawn, the flag door                shown, as today
 *   11   the launch with 9 of 12 placed                                     live; the sheet not shown, untouched; nobody told;
 *   11b                                                                     the dialog said so, with the names, before the press
 *   12   the launch with all placed and one empty group                     the sheet goes; every player keeps their time
 *   13   a draft with an empty group saved over a SHOWN sheet               hidden; its players told once
 *   14   the same once a group has a card in                                refused: the round has scores (main's own sentence)
 *   15   an unshown draft on the morning, its first group empty             not locked: a player goes in; the settle removes it
 *   16   the same with players in it (ruling 3: the clock starts nobody)    not locked: a player moves out
 *   16b  ... with one card in                                               locked, "has a card in"
 *   16c  ... the moment it is shown                                         locked, "teed off"
 *   18   the roster added after a draw was saved                            publish refused, 3; after a draw again it is shown
 *   18b  ... or each of the three Put in a group                            the same publish is taken, with no draw again
 *   19   two desks                                                          the second save is refused calmly; the first is whole
 *   20   `baseSavedAt` "" with nothing stored, "" with one, not a string    taken; refused; refused
 *   21   a save landing between another save's read and its write           the later one refused, never both taken
 *   22   a player's own session                                             refused at the save and at the flag
 *   23   `byHand` naming an id in no group, and one twice                   stored without it, once
 *   24   a sheet of more than 64 KB with `byHand`                           the size refusal, as today
 *
 * Row 7 (a round a cut was made into) is `stroke-cut-is-applied.audit.test.ts`'s, row 17 (the club's day) is worked without
 * rows in `domain/__tests__/tee-sheet-moves.test.ts`, and a player's session at the launch is `the-publish-door.audit.test.ts`'s.
 *
 * WHAT MUST NOT CHANGE for a club that never makes groups by hand is the last block: each of its rows passes on the code as it
 * stood before M1 (by reading; nothing was run on the desk these were written at).
 *
 * Fixtures: `zz-manual-sheet` clubs, invented names, `@example.invalid`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-part-built-tee-sheet-is-not-shown.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
const pushed = vi.hoisted(() => ({ keys: [] as string[] }));
/** The other desk's write, landing once, as a save asks for the tournament's lock (`lands-in-between.ts`). */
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
  sendPushTo: async (keys: string[]) => void pushed.keys.push(...keys),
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
import { moveInTeeSheet, placeInTeeGroup, saveTeeSheet, setTeeSheetPublished } from "@/app/actions/tee-sheet";
import { publishToPlayersNow } from "@/lib/services/publish-to-players";
import { publishToPlayers } from "@/lib/domain/publish-to-players";
import { publishSayingsFor } from "@/lib/services/launch-shell";
import { tournamentStatusNow } from "@/lib/services/tournament-status";
import { settingsOf } from "@/lib/services/tournament";
import { clubToday } from "@/lib/domain/club-clock";
import type { TeeSheet } from "@/lib/domain/tee-sheet";

const prisma = new PrismaClient();
const MARK = "zz-manual-sheet";
const ZONE = "UTC";
const SAVED = "2026-12-20T18:00:00.000Z";
const TIMES = ["8:00 AM", "8:10 AM", "8:20 AM", "8:30 AM", "8:40 AM"];
/** Twelve invented players, in the order they entered. */
const NAMES = ["Ilse Marrow", "Odo Fennick", "Brannoch Vale", "Tamsin Ould", "Per Lindqvar", "Wyn Castellan", "Aurel Dask", "Mirek Hollin", "Sunniva Brae", "Cato Wren", "Edda Quill", "Lorcan Pym"];

/** The ruled sentences, typed out (ruling 1, "Words"; the calm sentence is main's own, ruling 4 decision 9). */
const THREE_UNPLACED = "3 players have no group. Put each in a group, or draw the sheet again.";
const TWO_UNPLACED = "2 players have no group. Put each in a group, or draw the sheet again.";
const ONE_UNPLACED = "1 player has no group. Put them in a group, or draw the sheet again.";
const CHANGED_ELSEWHERE = "The sheet changed while you were choosing. Look again and choose.";
const SHOWN_SINCE = "The saved sheet was published while you were choosing, so players can see it now. Save yours again and they see no sheet until you publish.";
const TOO_LARGE = "That sheet is too large to be one round.";

const at = (who: string) => `${MARK}.${who}@example.invalid`;
const clubDayFrom = (n: number) => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
};

let orgId = "";
let assistantId = "";
let memberId = "";
let eventId = "";
let stageId = "";
/** p[1] … p[12]: the twelve, by the number in the table above. p[0] is unused so the rows read as they are written. */
const p: string[] = [""];

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { OR: [{ organizationId: { in: ids } }, { name: { startsWith: MARK } }] } });
  await prisma.user.deleteMany({ where: { email: { startsWith: `${MARK}.` } } });
  await prisma.organizationMember.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

async function as(userId: string, onEvent = eventId) {
  jar.clear();
  await createSession(userId);
  await setActiveEvent(onEvent);
}

/** A sheet as a desk sends it: groups by the players' numbers, off the 1st at ten-minute gaps from 8:00. */
function sheetOf(ids: readonly string[], groups: number[][], byHand: number[] = [], times: readonly string[] = TIMES): TeeSheet {
  return {
    savedAt: "",
    startType: "tee",
    groups: groups.map((g, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: times[i], playerIds: g.map((n) => ids[n]) })),
    byHand: byHand.map((n) => ids[n]),
  };
}
const sheet = (groups: number[][], byHand: number[] = [], times: readonly string[] = TIMES) => sheetOf(p, groups, byHand, times);

const FULL = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]];
const NINE_AND_AN_EMPTY = [[1, 2, 3, 4], [5, 6, 7, 8], [9], []];
const TWELVE_AND_AN_EMPTY = [[1, 2, 3, 4], [], [5, 6, 7, 8], [9, 10, 11, 12]];

type Stored = { savedAt: string; groups: Array<{ name: string; time: string; startHole: number; playerIds: string[] }>; byHand?: string[] };
const row = (id = stageId) => prisma.stage.findUniqueOrThrow({ where: { id }, select: { teeSheet: true, teeSheetPublished: true } });
const stored = async (id = stageId) => JSON.parse((await row(id)).teeSheet) as Stored;
/** Puts a sheet in the row as an earlier save left it, with no door asked. */
async function put(s: TeeSheet | null, published: boolean, id = stageId, playedOn = clubDayFrom(1)) {
  await prisma.stage.update({ where: { id }, data: { playedOn, teeSheetPublished: published, teeSheet: s ? JSON.stringify({ ...s, savedAt: SAVED }) : "" } });
}

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${MARK} Larkhill`, kind: "club", timeZone: ZONE } })).id;
  assistantId = (await prisma.user.create({ data: { email: at("assistant"), name: `${MARK} Assistant`, password: "x", emailVerifiedAt: new Date() } })).id;
  memberId = (await prisma.user.create({ data: { email: at("member"), name: `${MARK} Member`, password: "x", emailVerifiedAt: new Date() } })).id;
  const e = await prisma.event.create({
    data: { organizationId: orgId, name: `${MARK} Winter Medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${Date.now()}`, status: "live" },
  });
  eventId = e.id;
  stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, playedOn: clubDayFrom(1) } })).id;
  await prisma.account.create({ data: { eventId, email: at("assistant"), name: `${MARK} Assistant`, role: "assistant" } });
  await prisma.account.create({ data: { eventId, email: at("member"), name: `${MARK} Member`, role: "player" } });
  for (const [i, name] of NAMES.entries()) {
    p.push((await prisma.player.create({ data: { eventId, name: `${MARK} ${name}`, email: at(`p${i + 1}`), handicap: 8 + i, seed: i + 1, status: "confirmed" } })).id);
  }
});

beforeEach(async () => {
  await prisma.scorecard.deleteMany({ where: { eventId } });
  await put(null, false);
  pushed.keys.length = 0;
  lands.run = null;
  lands.ran = 0;
  await as(assistantId);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a draft may be part-built; a sheet shown to players may not (rows 1 to 5)", () => {
  it("row 1: a draft with 9 of 12 placed and one empty group is taken, and the empty group and the hand marks are stored", async () => {
    expect(await saveTeeSheet(stageId, sheet(NINE_AND_AN_EMPTY, [1, 9]), false, "")).toEqual({ ok: true });
    const s = await stored();
    expect(s.groups.map((g) => g.playerIds.length)).toEqual([4, 4, 1, 0]);
    expect(s.groups[3].time, "the empty group lost its time").toBe("8:30 AM");
    expect(s.byHand).toEqual([p[1], p[9]]);
    expect((await row()).teeSheetPublished).toBe(false);
  });

  it("row 2: the same sheet, publishing, is refused with the count (12 - 9 = 3) and the row is untouched", async () => {
    await put(sheet(NINE_AND_AN_EMPTY, [1, 9]), false);
    const before = await row();
    expect(await saveTeeSheet(stageId, sheet(NINE_AND_AN_EMPTY, [1, 9]), true, SAVED)).toEqual({ ok: false, error: THREE_UNPLACED });
    expect(await row()).toEqual(before);
    expect(pushed.keys, "a refused publish told somebody").toEqual([]);
  });

  it("row 3: the flag door on that draft says the same sentence, writes nothing and tells nobody", async () => {
    await put(sheet(NINE_AND_AN_EMPTY, [1, 9]), false);
    const before = await row();
    expect(await setTeeSheetPublished(stageId, true)).toEqual({ ok: false, error: THREE_UNPLACED });
    expect(await row()).toEqual(before);
    expect(pushed.keys).toEqual([]);
  });

  it("row 4: all twelve placed and one empty group, a publishing save: shown, the empty group gone, the others keep their own times", async () => {
    expect(await saveTeeSheet(stageId, sheet(TWELVE_AND_AN_EMPTY), true, "")).toEqual({ ok: true });
    const s = await stored();
    // The 8:10 group was empty and goes. Nothing is re-timed: 8:00, 8:20 and 8:30 stay with their players.
    expect(s.groups.map((g) => g.time)).toEqual(["8:00 AM", "8:20 AM", "8:30 AM"]);
    expect(s.groups.map((g) => g.playerIds)).toEqual([[p[1], p[2], p[3], p[4]], [p[5], p[6], p[7], p[8]], [p[9], p[10], p[11], p[12]]]);
    // It was not shown before this press, so the groups are numbered by their place (`settleSheet`, published false).
    expect(s.groups.map((g) => g.name)).toEqual(["Group 1", "Group 2", "Group 3"]);
    expect((await row()).teeSheetPublished).toBe(true);
    expect(pushed.keys, "the twelve drawn were not each told once").toHaveLength(12);
  });

  it("row 5: the same through the flag door: shown, and the settled sheet is what is stored with the flag", async () => {
    await put(sheet(TWELVE_AND_AN_EMPTY), false);
    expect(await setTeeSheetPublished(stageId, true)).toEqual({ ok: true });
    const s = await stored();
    expect(s.groups.map((g) => g.time)).toEqual(["8:00 AM", "8:20 AM", "8:30 AM"]);
    expect(s.groups.every((g) => g.playerIds.length === 4)).toBe(true);
    expect((await row()).teeSheetPublished).toBe(true);
    expect(pushed.keys).toHaveLength(12);
  });
});

describe("the field is the round's own (rows 6 and 8)", () => {
  let leagueEvent = "";
  let week = "";
  const q: string[] = [""];

  beforeAll(async () => {
    const e = await prisma.event.create({
      data: { organizationId: orgId, name: `${MARK} Thursday League`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-league-${Date.now()}`, status: "live", attendanceMode: "opt-out" },
    });
    leagueEvent = e.id;
    week = (await prisma.stage.create({ data: { eventId: leagueEvent, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, playedOn: clubDayFrom(1) } })).id;
    await prisma.account.create({ data: { eventId: leagueEvent, email: at("assistant"), name: `${MARK} Assistant`, role: "assistant" } });
    for (const [i, name] of NAMES.entries()) {
      q.push((await prisma.player.create({ data: { eventId: leagueEvent, name: `${MARK} L ${name}`, email: at(`l${i + 1}`), handicap: 8 + i, seed: i + 1, status: "confirmed" } })).id);
    }
  });

  const mark = async (n: number, status: "in" | "out") =>
    prisma.roundAttendance.upsert({
      where: { stageId_playerId: { stageId: week, playerId: q[n] } },
      update: { status },
      create: { eventId: leagueEvent, stageId: week, playerId: q[n], status, decidedBy: "test" },
    });
  const TEN = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10]];

  it("row 6: a league week with two of twelve out: a sheet of the ten is shown (10 of 10, nobody unplaced)", async () => {
    await mark(11, "out");
    await mark(12, "out");
    await prisma.stage.update({ where: { id: week }, data: { teeSheet: "", teeSheetPublished: false } });
    await as(assistantId, leagueEvent);
    expect(await saveTeeSheet(week, sheetOf(q, TEN), true, "")).toEqual({ ok: true });
    expect((await row(week)).teeSheetPublished).toBe(true);
  });

  it("row 6, the control: the same two marked in, the same sheet of ten is refused with 12 - 10 = 2", async () => {
    await mark(11, "in");
    await mark(12, "in");
    await prisma.stage.update({ where: { id: week }, data: { teeSheet: "", teeSheetPublished: false } });
    await as(assistantId, leagueEvent);
    expect(await saveTeeSheet(week, sheetOf(q, TEN), true, "")).toEqual({ ok: false, error: TWO_UNPLACED });
    expect((await row(week)).teeSheet).toBe("");
  });

  it("row 8: pairs: two partners in different groups is refused, as a draft and publishing; together it is taken", async () => {
    const pairs = (await prisma.stage.create({ data: { eventId, position: 1, type: "Stroke Play Round", format: "Four-Ball", holes: 18, playedOn: clubDayFrom(2) } })).id;
    try {
      // Six sides of two, by entry order: (1,2) (3,4) (5,6) (7,8) (9,10) (11,12).
      for (let s = 0; s < 6; s += 1) {
        const t = await prisma.team.create({ data: { eventId, stageId: pairs, name: `${MARK} Side ${"ABCDEF"[s]}` } });
        for (const [k, n] of [2 * s + 1, 2 * s + 2].entries()) await prisma.teamMember.create({ data: { teamId: t.id, playerId: p[n], position: k } });
      }
      // Side A's two (1 and 2) are split over Groups 1 and 2, and so are Side C's; everybody is placed and no group is over four.
      const split = [[1, 3, 4, 5], [2, 6, 7, 8], [9, 10, 11, 12]];
      // Sides B (3 and 4) and D (7 and 8) are whole; C (5 and 6) is split as well, so the sentence counts two.
      const TWO_SPLIT = "2 sides are split between groups. Put each side in one group.";
      // Side A alone: 5 and 6 are together in Group 2, and 8 goes with 7 to Group 3.
      const oneSplit = [[1, 3, 4], [2, 5, 6], [7, 8, 9, 10], [11, 12]];
      const A_SPLIT = `${MARK} Ilse Marrow and ${MARK} Odo Fennick are a side, but they are in different groups. Put them in one group.`;
      const draft = await saveTeeSheet(pairs, sheet(split), false, "");
      expect(draft.ok, "a draft that splits a side was stored").toBe(false);
      expect(draft.error).toBe(TWO_SPLIT);
      const shown = await saveTeeSheet(pairs, sheet(split), true, "");
      expect(shown.ok).toBe(false);
      expect(shown.error).toBe(TWO_SPLIT);
      expect(await saveTeeSheet(pairs, sheet(oneSplit), false, "")).toEqual({ ok: false, error: A_SPLIT });
      expect(await saveTeeSheet(pairs, sheet(oneSplit), true, "")).toEqual({ ok: false, error: A_SPLIT });
      expect((await row(pairs)).teeSheet, "a refused save wrote").toBe("");
      // The control: every side whole.
      expect(await saveTeeSheet(pairs, sheet(FULL), false, "")).toEqual({ ok: true });
    } finally {
      await prisma.stage.deleteMany({ where: { id: pairs } });
    }
  });
});

describe("a shown sheet and a late entry (rows 9, 9b, 10, 18, 18b)", () => {
  const extra = async (n: number) => (await prisma.player.create({ data: { eventId, name: `${MARK} Late ${n}`, email: at(`late${n}`), handicap: 20, seed: 20 + n, status: "confirmed" } })).id;
  const noExtras = () => prisma.player.deleteMany({ where: { eventId, name: { startsWith: `${MARK} Late` } } });
  const WITH_ROOM = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11], [12]];

  it("row 9: a thirteenth enters after the sheet is shown: a whole publishing save is refused with 1, and the row stays shown, untouched", async () => {
    try {
      await put(sheet(WITH_ROOM), true);
      await extra(1);
      const before = await row();
      expect(await saveTeeSheet(stageId, sheet(WITH_ROOM), true, SAVED)).toEqual({ ok: false, error: ONE_UNPLACED });
      expect(await row()).toEqual(before);
      expect(before.teeSheetPublished).toBe(true);
    } finally {
      await noExtras();
    }
  });

  it("row 9b: the day's single presses ask nothing new: a move and Put in a group are taken, the sheet is never hidden, and then the whole save is taken", async () => {
    try {
      await put(sheet(WITH_ROOM), true);
      const late = await extra(1);
      // A move while the thirteenth is still unplaced.
      const moved = await moveInTeeSheet(stageId, SAVED, [{ kind: "player", playerId: p[12], toGroup: 2 }]);
      expect(moved.ok, JSON.stringify(moved)).toBe(true);
      expect((await row()).teeSheetPublished).toBe(true);
      // Group 4 was emptied by the move and went on Save; three groups are left, Group 3 with four.
      expect(await placeInTeeGroup(stageId, late, 2)).toEqual({ ok: false, error: "Group 3 is full. Choose a group with room." });
      await put(sheet(WITH_ROOM), true);
      const placed = await placeInTeeGroup(stageId, late, 3);
      expect(placed.ok, JSON.stringify(placed)).toBe(true);
      expect((await row()).teeSheetPublished).toBe(true);
      const now = await stored();
      expect(now.groups[3].playerIds).toEqual([p[12], late]);
      // Everybody has a group again, so the whole publishing save is taken (ruling 1, 8 Dec, acceptance).
      const whole = { ...sheet(WITH_ROOM), groups: sheet(WITH_ROOM).groups.map((g, i) => (i === 3 ? { ...g, playerIds: [p[12], late] } : g)) };
      expect(await saveTeeSheet(stageId, whole, true, now.savedAt)).toMatchObject({ ok: true });
      expect((await row()).teeSheetPublished).toBe(true);
    } finally {
      await noExtras();
    }
  });

  it("row 10: a stored id that has since withdrawn does not stop the flag door, and the stored sheet still holds the id", async () => {
    try {
      await put(sheet(FULL), false);
      await prisma.player.update({ where: { id: p[12] }, data: { status: "withdrawn" } });
      expect(await setTeeSheetPublished(stageId, true)).toEqual({ ok: true });
      expect((await row()).teeSheetPublished).toBe(true);
      expect((await stored()).groups[2].playerIds).toEqual([p[9], p[10], p[11], p[12]]);
    } finally {
      await prisma.player.update({ where: { id: p[12] }, data: { status: "confirmed" } });
    }
  });

  it("row 18: three more entered after a draw was saved: both publish doors are refused with 3; after a draw again it is shown", async () => {
    try {
      await put(sheet(FULL), false);
      const late = [await extra(1), await extra(2), await extra(3)];
      const before = await row();
      expect(await saveTeeSheet(stageId, sheet(FULL), true, SAVED)).toEqual({ ok: false, error: THREE_UNPLACED });
      expect(await setTeeSheetPublished(stageId, true)).toEqual({ ok: false, error: THREE_UNPLACED });
      expect(await row()).toEqual(before);
      expect(pushed.keys).toEqual([]);
      // Drawn again: fifteen in 4, 4, 4, 3.
      const all = [...p, ...late];
      const again = sheetOf(all, [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15]]);
      expect(await saveTeeSheet(stageId, again, true, SAVED)).toEqual({ ok: true });
      expect((await row()).teeSheetPublished).toBe(true);
      expect(pushed.keys).toHaveLength(15);
    } finally {
      await noExtras();
    }
  });

  it("row 18b: after the refusal, each of the three is Put in a group and the same publish is taken, with no draw again", async () => {
    try {
      await put(sheet(WITH_ROOM), false);
      const late = [await extra(1), await extra(2), await extra(3)];
      expect(await setTeeSheetPublished(stageId, true)).toEqual({ ok: false, error: THREE_UNPLACED });
      // Group 3 has one place and Group 4 has three: 1 + 3 = 4 places for three players.
      expect((await placeInTeeGroup(stageId, late[0], 2)).ok).toBe(true);
      expect((await placeInTeeGroup(stageId, late[1], 3)).ok).toBe(true);
      expect(await setTeeSheetPublished(stageId, true), "two of three placed is still one short").toEqual({ ok: false, error: ONE_UNPLACED });
      expect((await placeInTeeGroup(stageId, late[2], 3)).ok).toBe(true);
      expect(await setTeeSheetPublished(stageId, true)).toEqual({ ok: true });
      expect((await stored()).groups.map((g) => g.playerIds.length)).toEqual([4, 4, 4, 3]);
    } finally {
      await noExtras();
    }
  });
});

describe("a draft over a shown sheet goes through the one way a sheet is hidden (rows 13 and 14)", () => {
  it("row 13: nobody started: the sheet is hidden, the part-built draft is stored and its twelve players are told once", async () => {
    await put(sheet(FULL), true);
    expect(await saveTeeSheet(stageId, sheet(NINE_AND_AN_EMPTY), false, SAVED)).toMatchObject({ ok: true });
    expect((await row()).teeSheetPublished).toBe(false);
    const first = await stored();
    expect(first.groups.map((g) => g.playerIds.length)).toEqual([4, 4, 1, 0]);
    expect(pushed.keys, "the twelve it had given a time were not each told once").toHaveLength(12);
    // The same draft again: nothing was shown, so nobody is told again.
    expect(await saveTeeSheet(stageId, sheet(NINE_AND_AN_EMPTY), false, first.savedAt)).toMatchObject({ ok: true });
    expect(pushed.keys).toHaveLength(12);
  });

  it("row 14: once a group has a card in, the round has scores, so the same draft is refused in the words main says for that press, and nothing is written or sent", async () => {
    await put(sheet(FULL), true);
    await prisma.scorecard.create({ data: { eventId, stageId, playerId: p[1], strokes: JSON.stringify(Array(18).fill(5)), status: "entered" } });
    const before = await row();
    expect(await saveTeeSheet(stageId, sheet(NINE_AND_AN_EMPTY), false, SAVED)).toEqual({
      ok: false,
      error: "Round 1 has scores, so its tee sheet stays published. Correct the times on the sheet instead: only the players whose time changes are sent it.",
    });
    expect(await row()).toEqual(before);
    expect(pushed.keys).toEqual([]);
  });
});

describe("a draft finished on the morning (rows 15, 16, 16b, 16c; Rule 5.3a turns on a time the players were given)", () => {
  // Midnight has come at every minute of the round's own day, so the first group's time has passed whenever this runs.
  const MORNING = ["12:00 AM", "11:57 PM", "11:58 PM", "11:59 PM"];
  const today = () => clubToday(ZONE);

  it("row 15: an unshown draft whose first group is empty and whose time has passed: a player is moved into it", async () => {
    await put(sheet([[], [1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]], [], MORNING), false, stageId, today());
    const moved = await moveInTeeSheet(stageId, SAVED, [{ kind: "player", playerId: p[9], toGroup: 0 }]);
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
    const s = await stored();
    expect(s.groups[0].playerIds).toEqual([p[9]]);
    expect(s.groups[0].time).toBe("12:00 AM");
  });

  it("row 15: still empty when the sheet is shown through the flag door: the settle removes it and the other three keep their times", async () => {
    await put(sheet([[], [1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]], [], MORNING), false, stageId, today());
    expect(await setTeeSheetPublished(stageId, true)).toEqual({ ok: true });
    expect((await stored()).groups.map((g) => g.time)).toEqual(["11:57 PM", "11:58 PM", "11:59 PM"]);
    expect((await row()).teeSheetPublished).toBe(true);
  });

  const STARTED = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11], [12]];

  it("row 16: unshown, the first group has players and its time has passed, no card: not locked, a player moves out of it", async () => {
    await put(sheet(STARTED, [], MORNING), false, stageId, today());
    const moved = await moveInTeeSheet(stageId, SAVED, [{ kind: "player", playerId: p[1], toGroup: 2 }]);
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
    expect((await stored()).groups[2].playerIds).toEqual([p[9], p[10], p[11], p[1]]);
  });

  it("row 16b: the same with one card in: locked, and the reason is the card, not the clock", async () => {
    await put(sheet(STARTED, [], MORNING), false, stageId, today());
    await prisma.scorecard.create({ data: { eventId, stageId, playerId: p[2], strokes: JSON.stringify(Array(18).fill(5)), status: "entered" } });
    const before = await row();
    expect(await moveInTeeSheet(stageId, SAVED, [{ kind: "player", playerId: p[1], toGroup: 2 }])).toEqual({ ok: false, error: "Group 1 has a card in. Nobody moves out of it." });
    expect(await row()).toEqual(before);
  });

  it("row 16c: the moment it is shown, the same group reads as teed off", async () => {
    await put(sheet(STARTED, [], MORNING), true, stageId, today());
    expect(await moveInTeeSheet(stageId, SAVED, [{ kind: "player", playerId: p[1], toGroup: 2 }])).toEqual({ ok: false, error: "Group 1 teed off at 12:00 AM. Nobody moves out of it." });
  });
});

describe("two desks on one sheet (rows 19, 20, 21)", () => {
  const DESK_A = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]];
  const DESK_B = [[12, 11, 10, 9], [8, 7, 6, 5], [4, 3, 2, 1]];

  it("row 19: desk B saves with the `savedAt` it drew from after desk A saved: refused calmly, A's sheet whole; with A's `savedAt` it is taken", async () => {
    await put(sheet(FULL), false);
    expect(await saveTeeSheet(stageId, sheet(DESK_A, [1]), false, SAVED)).toEqual({ ok: true });
    const afterA = await row();
    const stampA = (await stored()).savedAt;
    expect(stampA, "the fixture's stamp did not move, so this row would prove nothing").not.toBe(SAVED);
    expect(await saveTeeSheet(stageId, sheet(DESK_B), false, SAVED)).toEqual({ ok: false, error: CHANGED_ELSEWHERE });
    expect(await saveTeeSheet(stageId, sheet(DESK_B), true, SAVED), "a stale publishing save was taken").toEqual({ ok: false, error: CHANGED_ELSEWHERE });
    expect(await row(), "desk A's sheet was written over").toEqual(afterA);
    expect(pushed.keys).toEqual([]);
    expect(await saveTeeSheet(stageId, sheet(DESK_B), false, stampA)).toEqual({ ok: true });
    expect((await stored()).groups[0].playerIds).toEqual([p[12], p[11], p[10], p[9]]);
  });

  it("row 20: `baseSavedAt` \"\" is taken where no sheet is stored, refused where one is, and anything but a string is refused", async () => {
    expect(await saveTeeSheet(stageId, sheet(FULL), false, "")).toEqual({ ok: true });
    const before = await row();
    expect(await saveTeeSheet(stageId, sheet(DESK_B), false, "")).toEqual({ ok: false, error: CHANGED_ELSEWHERE });
    for (const sent of [undefined, null, 5, {}, [SAVED]]) {
      const res = await saveTeeSheet(stageId, sheet(DESK_B), false, sent as unknown as string);
      expect(res.ok, `a save carrying ${JSON.stringify(sent)} for the stamp was taken`).toBe(false);
    }
    expect(await row()).toEqual(before);
  });

  it("row 21: desk A's save lands between desk B's read and its write: B is refused, and A's sheet is the one stored", async () => {
    await put(sheet(FULL), false);
    const landed = JSON.stringify({ ...sheet(DESK_A, [1]), savedAt: "2026-12-21T07:30:00.000Z" });
    lands.run = () => prisma.stage.update({ where: { id: stageId }, data: { teeSheet: landed } });
    const res = await saveTeeSheet(stageId, sheet(DESK_B), false, SAVED);
    expect(lands.ran, "STAGING: the save never asked for the tournament's lock, so nothing landed in between").toBe(1);
    expect(res).toEqual({ ok: false, error: CHANGED_ELSEWHERE });
    expect((await row()).teeSheet).toBe(landed);
  });
});

describe("groups made by hand, each press saved (1 Jan 2027)", () => {
  it("a draft made over a sheet players could not see is refused once another desk has published it: they keep their times, and nobody is told", async () => {
    await put(sheet(FULL), true);
    const before = await row();
    expect(await saveTeeSheet(stageId, sheet(FULL, [1]), false, SAVED, true)).toEqual({ ok: false, error: SHOWN_SINCE });
    expect(await row()).toEqual(before);
    expect(pushed.keys).toEqual([]);
    // CONTROL: the same draft over a sheet nobody has been shown is taken.
    await put(sheet(FULL), false);
    expect(await saveTeeSheet(stageId, sheet(FULL, [1]), false, SAVED, true)).toEqual({ ok: true });
  });

  it("two puts, one after the other, each over the sheet the last one stored; the same put sent again is taken as her own", async () => {
    await put(sheet([[], [], []]), false);
    const first = sheet([[1, 2, 3, 4], [], []], [1, 2, 3, 4]);
    expect(await saveTeeSheet(stageId, first, false, SAVED, true)).toEqual({ ok: true });
    expect(await saveTeeSheet(stageId, first, false, SAVED, true), "her own save, its answer lost").toEqual({ ok: true });
    const stamp = (await stored()).savedAt;
    expect(await saveTeeSheet(stageId, sheet([[1, 2, 3, 4], [5, 6], []], [1, 2, 3, 4, 5, 6]), false, stamp, true)).toEqual({ ok: true });
    expect((await stored()).groups.map((g) => g.playerIds.length)).toEqual([4, 2, 0]);
    expect([...((await stored()).byHand ?? [])].sort()).toEqual([1, 2, 3, 4, 5, 6].map((n) => p[n]).sort());
  });

  it("two change places on a published sheet: those two are told, and no other; a round of sides takes no such move", async () => {
    await put(sheet(FULL), true);
    expect(await moveInTeeSheet(stageId, SAVED, [{ kind: "swap", a: p[1], b: p[5] }])).toMatchObject({ ok: true });
    expect((await stored()).groups.map((g) => g.playerIds)).toEqual([[5, 2, 3, 4], [1, 6, 7, 8], [9, 10, 11, 12]].map((g) => g.map((n) => p[n])));
    expect((await row()).teeSheetPublished).toBe(true);
    expect(new Set(pushed.keys).size, "the two whose time changed").toBe(2);
    await prisma.stage.update({ where: { id: stageId }, data: { format: "Four-Ball" } });
    try {
      await put(sheet(FULL), false);
      const before = await row();
      expect((await moveInTeeSheet(stageId, SAVED, [{ kind: "swap", a: p[1], b: p[5] }])).ok).toBe(false);
      expect(await row()).toEqual(before);
    } finally {
      await prisma.stage.update({ where: { id: stageId }, data: { format: "Stroke Play" } });
    }
  });
});

describe("what is sent is not trusted (rows 22, 23, 24)", () => {
  it("row 22: a player's own session is refused at the save and at the flag, before anything is read", async () => {
    await put(sheet(FULL), false);
    const before = await row();
    await as(memberId);
    await expect(saveTeeSheet(stageId, sheet(FULL), true, SAVED)).rejects.toThrow(/Organizer access required/);
    await expect(setTeeSheetPublished(stageId, true)).rejects.toThrow(/Organizer access required/);
    expect(await row()).toEqual(before);
  });

  it("row 23: `byHand` naming somebody in no group, a stranger, and one player twice is stored as the one who is in a group, once", async () => {
    const sent = { ...sheet(NINE_AND_AN_EMPTY), byHand: [p[1], p[1], p[12], "zz-nobody", 7 as unknown as string] };
    expect(await saveTeeSheet(stageId, sent, false, "")).toEqual({ ok: true });
    expect((await stored()).byHand).toEqual([p[1]]);
  });

  it("row 24: a sheet of more than 64 KB that carries `byHand` is refused for its size, as today", async () => {
    // 70,000 letters in one group's name: 70,000 > 64 x 1,024 = 65,536.
    const big = { ...sheet(FULL, [1]), groups: sheet(FULL).groups.map((g, i) => (i === 0 ? { ...g, name: "G".repeat(70_000) } : g)) };
    expect(await saveTeeSheet(stageId, big, false, "")).toEqual({ ok: false, error: TOO_LARGE });
    expect((await row()).teeSheet).toBe("");
  });
});

describe("the launch never shows a part-built sheet and is never refused over one (rows 11, 11b, 12)", () => {
  const AT = new Date("2031-03-12T09:00:00Z");

  /** A two-round medal ready to publish: twelve entered, Round 1 with the sheet given, Round 2 with none. */
  async function medal(who: string, groups: number[][], byHand: number[]) {
    // Its own club, so the plan's count of tournaments in play is this one alone.
    const club = await prisma.organization.create({ data: { name: `${MARK} ${who} Quarry Hill`, kind: "club", timeZone: ZONE } });
    const event = await prisma.event.create({
      data: {
        organizationId: club.id,
        name: `${MARK} ${who} Spring Medal`,
        dates: "Soon",
        course: `${MARK} Links`,
        city: "",
        address: "",
        regDeadline: "",
        startOn: clubDayFrom(7),
        endOn: clubDayFrom(8),
        shareToken: `${MARK}-${who}-${Date.now()}`,
        status: "draft",
        moneyMode: "none",
        customPars: JSON.stringify(new Array(18).fill(4)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        customYards: JSON.stringify(new Array(18).fill(400)),
      },
    });
    await prisma.account.create({ data: { eventId: event.id, email: at(`${who}.admin`), name: `${MARK} Organizer`, role: "admin" } });
    const ids: string[] = [""];
    for (const [i, name] of NAMES.entries()) {
      ids.push((await prisma.player.create({ data: { eventId: event.id, name: `${MARK} ${name}`, email: at(`${who}.p${i + 1}`), handicap: 8 + i, handicapSource: "manual", seed: i + 1, status: "confirmed" } })).id);
    }
    const round = (position: number, teeSheet: string) =>
      prisma.stage.create({ data: { eventId: event.id, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", playedOn: clubDayFrom(7 + position), teeSheet } });
    const r1 = await round(0, JSON.stringify({ ...sheetOf(ids, groups, byHand), savedAt: SAVED }));
    await round(1, "");
    return { eventId: event.id, r1: r1.id, ids };
  }

  it("rows 11 and 11b: 9 of 12 placed: the dialog says so with the names before the press; the event goes live; the sheet is not shown, untouched, and nobody is told", async () => {
    const m = await medal("part", NINE_AND_AN_EMPTY, [1, 9]);
    const read = await tournamentStatusNow(m.eventId);
    expect(read?.status.refusals.launch ?? null, "the fixture is not ready to publish").toBeNull();
    if (!read) return;

    // BEFORE the press. The rule's own list leaves the sheet out, and no line says tee times go out.
    const answer = publishToPlayers({ status: read.facts.status, launchRefusal: read.status.refusals.launch, rounds: read.facts.rounds });
    expect(answer).toMatchObject({ ok: true, publishSheets: [] });
    if (answer.ok) expect(answer.tells.map((t) => t.text).join(" ")).not.toMatch(/go out for|Tee times go out/);
    const event = await prisma.event.findUniqueOrThrow({ where: { id: m.eventId } });
    const said = await publishSayingsFor({ eventId: m.eventId, told: read, settings: settingsOf(event) });
    const first = said.launchOpen.warnings[0]?.says ?? "";
    // The three with no group are the tenth, eleventh and twelfth to enter.
    expect(first).toBe(`Round 1: ${MARK} Cato Wren, ${MARK} Edda Quill and ${MARK} Lorcan Pym have no group. Put each in a group, then publish Round 1's tee times.`);
    // And how many, under what players see the moment she publishes.
    expect(said.lists.players.map((x) => x.text)).toContain("Round 1's tee times are not published: 3 players have no group.");

    // THE PRESS.
    const before = await row(m.r1);
    expect(await publishToPlayersNow(m.eventId, AT)).toMatchObject({ ok: true, published: [], said: "Published to players. Round 1's tee times are not published: 3 players have no group." });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: m.eventId } })).status).toBe("live");
    expect(await row(m.r1), "the part-built sheet was shown or rewritten").toEqual(before);
    expect(before.teeSheetPublished).toBe(false);
    expect(pushed.keys, "a tee-time notice went out for a sheet that was not published").toEqual([]);
  });

  it("row 12 (and the control for row 11): all twelve placed and one empty group: the sheet goes, each player keeps their time, and the twelve are told once", async () => {
    const m = await medal("whole", TWELVE_AND_AN_EMPTY, []);
    expect(await publishToPlayersNow(m.eventId, AT)).toMatchObject({ ok: true, published: ["Round 1"] });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: m.eventId } })).status).toBe("live");
    expect((await row(m.r1)).teeSheetPublished).toBe(true);
    const s = await stored(m.r1);
    const timeOf = (id: string) => s.groups.find((g) => g.playerIds.includes(id))?.time;
    expect([1, 5, 9].map((n) => timeOf(m.ids[n]))).toEqual(["8:00 AM", "8:20 AM", "8:30 AM"]);
    expect(pushed.keys).toHaveLength(12);
  });
});

describe("WHAT MUST NOT CHANGE for a club that never makes groups by hand (each row passes before M1)", () => {
  it("an automatic draw of the whole field saves as a draft, then publishes, and each player is told once; the same sheet again tells nobody", async () => {
    expect(await saveTeeSheet(stageId, sheet(FULL), false, "")).toEqual({ ok: true });
    const draft = await stored();
    expect(draft.groups.map((g) => g.playerIds)).toEqual([[p[1], p[2], p[3], p[4]], [p[5], p[6], p[7], p[8]], [p[9], p[10], p[11], p[12]]]);
    expect(draft.groups.map((g) => `${g.name} ${g.time} ${g.startHole}`)).toEqual(["Group 1 8:00 AM 1", "Group 2 8:10 AM 1", "Group 3 8:20 AM 1"]);
    expect(pushed.keys, "a draft told somebody").toEqual([]);
    expect(await saveTeeSheet(stageId, sheet(FULL), true, draft.savedAt)).toEqual({ ok: true });
    expect((await row()).teeSheetPublished).toBe(true);
    expect(pushed.keys).toHaveLength(12);
    expect(await saveTeeSheet(stageId, sheet(FULL), true, (await stored()).savedAt)).toMatchObject({ ok: true });
    expect(pushed.keys, "publishing the same sheet again told somebody twice").toHaveLength(12);
  });

  it("a sheet stored before M1 (no `byHand` key) is shown through the flag door, and its stored text is not rewritten by a single byte", async () => {
    const old = JSON.stringify({ savedAt: SAVED, startType: "tee", groups: sheet(FULL).groups });
    expect(old, "the fixture carries the new key, so this row would prove nothing").not.toContain("byHand");
    await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: old, teeSheetPublished: false } });
    expect(await setTeeSheetPublished(stageId, true)).toEqual({ ok: true });
    expect(await row()).toEqual({ teeSheet: old, teeSheetPublished: true });
    expect(pushed.keys).toHaveLength(12);
  });

  it("a shown sheet stays shown through the flag pressed again, and nobody is told a second time", async () => {
    await put(sheet(FULL), true);
    const before = await row();
    expect(await setTeeSheetPublished(stageId, true)).toEqual({ ok: true });
    expect(await row()).toEqual(before);
    expect(pushed.keys).toEqual([]);
  });

  it("a group of five is still refused at the save, by name, with the way out", async () => {
    const five = [[1, 2, 3, 4, 5], [6, 7, 8], [9, 10, 11, 12]];
    expect(await saveTeeSheet(stageId, sheet(five), true, "")).toEqual({ ok: false, error: "Group 1 has 5 players. A group takes four at most. Move one to another group." });
    expect((await row()).teeSheet).toBe("");
  });
});
