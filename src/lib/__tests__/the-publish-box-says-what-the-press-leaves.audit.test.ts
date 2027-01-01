import "dotenv/config";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { withoutTags } from "./without-tags";

/**
 * THE NEW PUBLISH BOX SAYS WHAT THE PRESS THEN DOES, on real rows (29 Dec 2026; written BEFORE the build, from the page and never from
 * the code). In each row the box is worked as the organizer screens' layout works it and drawn; then the real press is made by a
 * signed-in Organizer; then the round's sheet is, or is not, shown to players just as the box said.
 *
 *   entered   on the saved sheet                      the box's Times line                                    the press
 *   12        4 + 4 + 3, so 12 - 11 = 1 left out      Round 1's ... not published: 1 player has no group.     live; sheet kept back
 *   12        4 + 4 + 4                               Round 1, from 8:00 AM, every 10 minutes                 live; shown, 12 told
 *   12        4 + 4 + 4, the first four withdrawn     Round 1, from 8:10 AM, every 10 minutes                 live; shown, off at 8:10
 *   12        a league, two out this week, 4 + 4 + 1  Week 1's ... not published: 1 player has no group.      live; sheet kept back
 *   12        a league, two out this week, 4 + 4 + 2  Week 1, from 8:00 AM, every 10 minutes                  live; shown, 10 told
 *   12        Round 1 whole, Round 2 leaves 1 out     Round 1's times; What players see names both            1 shown, 2 kept back
 *   12 + 1    whole, one approved after the box       Round 1's times (true when it was drawn)                kept back, and says so
 *   12 + 1    whole, one approved as it is worked     Round 1's ... not published: 1 player has no group.     kept back
 *   12        already shown, its first four gone      Round 1, from 8:00 AM, as it stands                     left as it is
 *
 * AND WHAT IT COSTS: the lines are worked on every organizer screen while Publish is offered, so with a whole saved sheet not yet
 * shown they send no query of their own, and the box's words and lines together send no more than they did on 29 Dec 2026. Counted as
 * `tournament-facts-cost.audit.test.ts` counts: every statement the client sends, with the request's `cache()` played by a memo.
 *
 * Fixtures: `zz-publishbox` clubs, invented names, `@example.invalid`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-publish-box-says-what-the-press-leaves.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
const told = vi.hoisted(() => ({ keys: [] as string[] }));
/** One request's worth of `cache()`: emptied as `generation` moves on. */
const request = vi.hoisted(() => ({ generation: 0 }));

vi.mock("react", async (importOriginal) => {
  const real = await importOriginal<typeof import("react")>();
  const cache = <A extends unknown[], R>(fn: (...args: A) => R) => {
    let seen = -1;
    const memo = new Map<string, R>();
    return (...args: A): R => {
      if (seen !== request.generation) {
        memo.clear();
        seen = request.generation;
      }
      const key = JSON.stringify(args);
      if (!memo.has(key)) memo.set(key, fn(...args));
      return memo.get(key) as R;
    };
  };
  return { ...real, cache, default: { ...(real as unknown as { default: object }).default, cache } };
});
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
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async (keys: string[]) => void told.keys.push(...keys),
}));

/* ------------------------------------------------- counting: one marked statement each side of what is counted */

const MARK = "zz-publishbox-settle";
let settled = 0;
let statements: string[] = [];
const counted = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
counted.$on("query", (e) => {
  if (e.query.includes(MARK)) settled += 1;
  // The pool's own look at an idle connection is no read of ours.
  else if (e.query.trim() !== "SELECT 1") statements.push(e.query);
});
/** Until the report of a statement sent now has come, every one before it has been counted (reports arrive in order). */
async function settle(): Promise<void> {
  const want = settled + 1;
  await counted.$queryRawUnsafe(`SELECT '${MARK}' AS settle`);
  const until = Date.now() + 10_000;
  while (settled < want) {
    if (Date.now() > until) throw new Error("the settle statement was never reported: the count cannot be trusted");
    await new Promise((r) => setTimeout(r, 1));
  }
}
// `src/lib/db.ts` takes the client already on `globalThis`.
(globalThis as unknown as { prisma?: PrismaClient }).prisma = counted;

const { createSession, setActiveEvent } = await import("@/lib/auth");
const { publishToPlayers } = await import("@/app/actions/tournament");
const { launchShellFor } = await import("@/lib/services/launch-shell");
const { publishLinesFor } = await import("@/lib/services/publish-lines");
const { tournamentStatusFor } = await import("@/lib/services/tournament-status");
const { eventNextFor } = await import("@/lib/services/event-next");
const { loadEventState, settingsOf } = await import("@/lib/services/tournament");
const { clubToday } = await import("@/lib/domain/club-clock");
const { LaunchConfirm } = await import("@/components/launch/LaunchConfirm");
const { PublishBoxLook } = await import("@/components/launch/BoxLook");

const prisma = new PrismaClient();
const TAG = "zz-publishbox";
const ZONE = "UTC";
const TIMES = ["8:00 AM", "8:10 AM", "8:20 AM"];
const NAMES = ["Ilse Marrow", "Odo Fennick", "Brannoch Vale", "Tamsin Ould", "Per Lindqvar", "Wyn Castellan", "Aurel Dask", "Mirek Hollin", "Sunniva Brae", "Cato Wren", "Edda Quill", "Lorcan Pym"];
const at = (who: string) => `${TAG}.${who}@example.invalid`;

/** The words, typed from the page. */
const ONE_OUT = "Round 1's tee times are not published: 1 player has no group.";
const WEEK_OUT = "Week 1's tee times are not published: 1 player has no group.";

let orgId = "";
let organizerId = "";
let n = 0;

const clubDayFrom = (d: number) => {
  const [y, m, day] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day + d, 12)).toISOString().slice(0, 10);
};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: `${TAG}.` } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** A sheet as it is stored: groups by the players' numbers (1 to 13), off the 1st at 8:00, 8:10 and 8:20. */
const sheetOf = (ids: readonly string[], groups: number[][]) =>
  JSON.stringify({ savedAt: "2026-12-20T18:00:00.000Z", startType: "tee", groups: groups.map((g, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: TIMES[i], playerIds: g.map((x) => ids[x - 1]) })) });

const ALL = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]];
const ONE_LEFT = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11]];

interface Made {
  eventId: string;
  ids: string[];
  stages: string[];
}

/** A gross medal (or a league that asks each week) that may be published: twelve entered, a thirteenth waiting for approval, a saved sheet a round. */
async function made(sheets: number[][][], event: Record<string, unknown> = {}): Promise<Made> {
  n += 1;
  const e = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} Medal ${n}`,
      dates: "Soon",
      course: `${TAG} Links`,
      city: "",
      address: "",
      regDeadline: "",
      startOn: clubDayFrom(7),
      endOn: clubDayFrom(6 + sheets.length),
      shareToken: `${TAG}-${Date.now()}-${n}`,
      status: "draft",
      moneyMode: "none",
      customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      ...event,
    },
  });
  await prisma.account.create({ data: { eventId: e.id, email: at("organizer"), name: `${TAG} Organizer`, role: "admin" } });
  const ids: string[] = [];
  for (const [i, name] of [...NAMES, "Bram Tolliver"].entries()) {
    const status = i < NAMES.length ? "confirmed" : "pending";
    ids.push((await prisma.player.create({ data: { eventId: e.id, name: `${TAG} ${name}`, email: at(`p${n}-${i + 1}`), handicap: 8 + i, handicapSource: "manual", seed: i + 1, status } })).id);
  }
  const stages: string[] = [];
  for (const [i, groups] of sheets.entries()) {
    stages.push((await prisma.stage.create({ data: { eventId: e.id, position: i, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", playedOn: clubDayFrom(7 + i), teeSheet: sheetOf(ids, groups) } })).id);
  }
  jar.clear();
  await createSession(organizerId);
  await setActiveEvent(e.id);
  return { eventId: e.id, ids, stages };
}

/** A league that asks each week: everybody plays unless they said they are out. The last two are out of Week 1. */
async function week(sheet: number[][]): Promise<Made> {
  const m = await made([sheet], { attendanceMode: "opt-out" });
  for (const playerId of [m.ids[10], m.ids[11]]) await prisma.roundAttendance.create({ data: { eventId: m.eventId, stageId: m.stages[0], playerId, status: "out", decidedBy: "test" } });
  return m;
}

const enter = (m: Made) => prisma.player.update({ where: { id: m.ids[12] }, data: { status: "confirmed" } });

/* ------------------------------------------------- the box, worked and drawn as the layout does it, in one request */

/** What the layout holds before it works the box; `null` answers are a fixture that may not be published. */
async function held(m: Made) {
  request.generation += 1;
  const event = await prisma.event.findUniqueOrThrow({ where: { id: m.eventId } });
  const state = await loadEventState(m.eventId);
  if (!state) throw new Error("the event was not read");
  const machine = await tournamentStatusFor(m.eventId, state.today);
  const next = await eventNextFor(m.eventId, state.today);
  if (!machine || !next) throw new Error("the machine did not answer");
  return { event, state, machine, next };
}
type Held = Awaited<ReturnType<typeof held>>;

async function wordsOf({ event, state, machine }: Held) {
  const shell = await launchShellFor({ event, state, told: machine, settings: settingsOf(event) });
  if (!shell) throw new Error("Publish is not offered");
  return shell;
}
const linesOf = ({ event, state, machine, next }: Held, shell: Awaited<ReturnType<typeof wordsOf>>) =>
  publishLinesFor({ eventId: event.id, state, told: machine, stops: next.stops, launch: { enabled: shell.action.enabled, refusal: shell.action.disabledBecause, wayOut: shell.action.wayOut } });

/** As it is read; a hard space kept, so that the held-back words can be held to having none. */
const plain = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
const read = (words: string | null) => (words ?? "").split(String.fromCharCode(160)).join(" ");

async function box(m: Made, before: (h: Held) => Promise<unknown> = async () => undefined) {
  const h = await held(m);
  await before(h);
  const shell = await wordsOf(h);
  const lines = await linesOf(h, shell);
  expect(lines.stopped, "CONTROL: this fixture may be published").toBeNull();
  const html = renderToStaticMarkup(
    createElement(LaunchConfirm, { summary: shell.summary, launchOpen: shell.launchOpen, lists: shell.lists, drawn: shell.drawn, look: { Box: PublishBoxLook, ...lines }, onClose: () => {} }),
  ).replace(/<!-- -->/g, "");
  const line = html.match(/data-box-line="times"><dt>[\s\S]*?<\/dt><dd>([\s\S]*?)<\/dd>/);
  const list = html.match(/data-launch-list="players"[^>]*>([\s\S]*?)<\/section>/);
  return { times: line ? plain(line[1]) : null, playersSee: list ? plain(list[1]) : "", unsaved: html.includes("data-draw-not-saved") };
}

const stage = (id: string) => prisma.stage.findUniqueOrThrow({ where: { id }, select: { teeSheet: true, teeSheetPublished: true } });
const firstTime = (sheet: string) => (JSON.parse(sheet) as { groups: { time: string }[] }).groups[0].time;
const status = async (m: Made) => (await prisma.event.findUniqueOrThrow({ where: { id: m.eventId }, select: { status: true } })).status;
async function press(m: Made) {
  request.generation += 1;
  told.keys.length = 0;
  const res = await publishToPlayers(m.eventId);
  expect(res, "the press was refused").toMatchObject({ ok: true });
  expect(await status(m)).toBe("live");
  return res.said;
}

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: ZONE } })).id;
  organizerId = (await prisma.user.create({ data: { email: at("organizer"), name: `${TAG} Organizer`, password: "x", emailVerifiedAt: new Date() } })).id;
});
beforeEach(() => {
  jar.clear();
  told.keys.length = 0;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
    await counted.$disconnect();
  }
});

describe("what the box says of a round's times is what the press then does with its sheet", () => {
  it("1 left out: the box says the times are not published, and after the press the sheet is not shown and nobody is told", async () => {
    const m = await made([ONE_LEFT]);
    const before = await stage(m.stages[0]);
    const says = await box(m);
    // As it stands, hard spaces and all: the held-back words have none.
    expect(says.times).toBe(ONE_OUT);
    expect(says.playersSee, "What players see, in the same box").toContain(ONE_OUT);
    expect(says.unsaved, "nothing is open on a screen").toBe(false);
    expect(await press(m)).toBe(`Published to players. ${ONE_OUT}`);
    expect(await stage(m.stages[0])).toEqual(before);
    expect(before.teeSheetPublished).toBe(false);
    expect(told.keys).toEqual([]);
  });

  it("CONTROL: all placed: the sheet's first time and its gap, and after the press it is shown and all twelve are told", async () => {
    const m = await made([ALL]);
    const says = await box(m);
    expect(read(says.times)).toBe("Round 1, from 8:00 AM, every 10 minutes");
    expect(says.playersSee).toContain("Tee times go out for Round 1.");
    expect(await press(m)).toBe("Published to players. Tee times are out for Round 1.");
    expect((await stage(m.stages[0])).teeSheetPublished).toBe(true);
    expect(told.keys).toHaveLength(12);
  });

  it("the first group all withdrawn: the box's first time is the next group's, which is the first time players are then shown", async () => {
    const m = await made([ALL]);
    await prisma.player.updateMany({ where: { id: { in: m.ids.slice(0, 4) } }, data: { status: "withdrawn" } });
    const says = await box(m);
    expect(read(says.times)).toBe("Round 1, from 8:10 AM, every 10 minutes");
    await press(m);
    const after = await stage(m.stages[0]);
    expect(after.teeSheetPublished).toBe(true);
    expect(firstTime(after.teeSheet), "the sheet players see").toBe("8:10 AM");
    expect(told.keys).toHaveLength(8);
  });

  it("a league's week, 1 of the ten who play left out: the week's own word, and the week's sheet is not shown", async () => {
    const m = await week([[1, 2, 3, 4], [5, 6, 7, 8], [9]]);
    const says = await box(m);
    expect(says.times).toBe(WEEK_OUT);
    expect(says.playersSee).toContain(WEEK_OUT);
    expect(await press(m)).toBe(`Published to players. ${WEEK_OUT}`);
    expect((await stage(m.stages[0])).teeSheetPublished).toBe(false);
    expect(told.keys).toEqual([]);
  });

  it("CONTROL: a league's week, all ten who play placed: the two who are out hold nothing back", async () => {
    const m = await week([[1, 2, 3, 4], [5, 6, 7, 8], [9, 10]]);
    const says = await box(m);
    expect(read(says.times)).toBe("Week 1, from 8:00 AM, every 10 minutes");
    await press(m);
    expect((await stage(m.stages[0])).teeSheetPublished).toBe(true);
    expect(told.keys).toHaveLength(10);
  });

  it("CONTROL: Round 1 whole, Round 2 held back: Times gives Round 1's, What players see names both, and one goes out and one does not", async () => {
    const m = await made([ALL, ONE_LEFT]);
    const says = await box(m);
    expect(read(says.times)).toBe("Round 1, from 8:00 AM, every 10 minutes");
    expect(says.playersSee).toContain("Tee times go out for Round 1. Round 2's tee times are not published: 1 player has no group.");
    expect(await press(m)).toBe("Published to players. Tee times are out for Round 1. Round 2's tee times are not published: 1 player has no group.");
    expect([(await stage(m.stages[0])).teeSheetPublished, (await stage(m.stages[1])).teeSheetPublished]).toEqual([true, false]);
  });

  it("CONTROL: an entry approved between the box and the press: the box was true when it was drawn, and the line after the press says what was done", async () => {
    const m = await made([ALL]);
    const says = await box(m);
    expect(read(says.times), "a player waiting for approval holds nothing back").toBe("Round 1, from 8:00 AM, every 10 minutes");
    await enter(m);
    expect(await press(m)).toBe(`Published to players. ${ONE_OUT}`);
    expect((await stage(m.stages[0])).teeSheetPublished).toBe(false);
    expect(told.keys).toEqual([]);
  });

  it("an entry approved while the box is worked, after the machine has answered: the line counts them, and never reads the sheet as none", async () => {
    const m = await made([ALL]);
    const says = await box(m, (h) => {
      expect(h.machine.facts.rounds[0].teeSheetUnplaced, "CONTROL: the machine was asked before they were in").toBe(0);
      return enter(m);
    });
    expect(says.times).toBe(ONE_OUT);
    expect(await press(m)).toBe(`Published to players. ${ONE_OUT}`);
    expect((await stage(m.stages[0])).teeSheetPublished).toBe(false);
  });

  it("CONTROL: a sheet players were already shown is said as it is played, its first group gone, and the press does not touch it", async () => {
    const m = await made([ALL]);
    await prisma.stage.update({ where: { id: m.stages[0] }, data: { teeSheetPublished: true } });
    await prisma.player.updateMany({ where: { id: { in: m.ids.slice(0, 4) } }, data: { status: "withdrawn" } });
    const before = await stage(m.stages[0]);
    const says = await box(m);
    // Tee times & draw says the same of it (`sheetStateOf`): nobody goes off at 8:00.
    expect(read(says.times)).toBe("Round 1, from 8:10 AM, every 10 minutes");
    await press(m);
    expect(await stage(m.stages[0])).toEqual(before);
    expect(told.keys).toEqual([]);
  });
});

/**
 * WHAT THE BOX MAY ASK THE DATABASE, on every organizer screen while Publish is offered (the event, its state, the machine and the stops
 * already read): its words and its lines together, for one round with a whole saved sheet not yet shown. Measured on ce24d0788, 29 Dec
 * 2026. A count does not move with the machine, so there is none to spare: one read more on every screen is what this is here to stop.
 */
const TODAY_ASKS = { medal: 7, week: 8 } as const;

describe("the read cost: the box asks no more than it did, with a whole saved sheet not yet shown", () => {
  for (const which of ["medal", "week"] as const) {
    it(`CONTROL: ${which === "medal" ? "a medal" : "a league that asks each week"}: the lines send no query of their own, and words and lines together no more than on 29 Dec 2026`, async () => {
      const m = which === "medal" ? await made([ALL]) : await week([[1, 2, 3, 4], [5, 6, 7, 8], [9, 10]]);
      const seen = new Set<string>();
      for (let i = 0; i < 3; i += 1) {
        const h = await held(m);
        await settle();
        statements = [];
        const shell = await wordsOf(h);
        await settle();
        const words = statements.length;
        const lines = await linesOf(h, shell);
        await settle();
        const own = statements.slice(words);
        expect(read(lines.lines.find((l) => l.key === "times")?.value ?? null), "CONTROL: the sheet was read").toBe(`${which === "medal" ? "Round" : "Week"} 1, from 8:00 AM, every 10 minutes`);
        expect(words, "CONTROL: a count of nothing counts nothing").toBeGreaterThan(0);
        expect(own, "the lines asked the database something the request had already been told").toEqual([]);
        expect(statements.length).toBeLessThanOrEqual(TODAY_ASKS[which]);
        seen.add(`${words} and ${own.length}`);
      }
      expect([...seen], "the same screen sent a different number of queries on two runs").toHaveLength(1);
    });
  }
});
