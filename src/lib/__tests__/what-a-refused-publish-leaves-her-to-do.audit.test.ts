import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { parkedRows } from "./parked-rows";

/**
 * WHAT A REFUSED PUBLISH LEAVES HER TO DO, against real rows (M1, 28 Dec 2026).
 *
 * Every answer below is worked from the golf rulings by hand, and a RED row is a fault this build has, not one it is meant to have:
 *
 *   R1  the cut let 3 of 8 through to Round 2, and Round 1 is open again to put one card right: Round 2's sheet for the 3 is
 *       still whole, so it is published and those 3 are told. The 5 the cut left out are nobody's to place.
 *   R3  refused because one player has no group: the page is read again with the sentence, at both doors, so that the
 *       player is there under "Not in a group yet" to be put in one.
 *   R4  her own save went through and its answer was lost: pressed again unchanged it is saved, and nobody is told twice. A
 *       different sheet on that old stamp is still refused.
 *   R7  a sheet nobody was shown sent nobody off, so no group on it has teed off by the clock (ruling 3); a card in says one has.
 *   R8  a card in and every group full: nobody can be put in a group and the sheet cannot be drawn again, so there is nothing to ask
 *       of her. It is published as it stands. With a place in any group, or no card in, she is asked as before.
 *   KO  a knockout's or a cup's sheet is for the players its matches name: somebody confirmed later is in none. Parked for its fix.
 *   ALONE  a group of one is said over the groups while there is time to change it (main session, 29 Dec 2026). Never a refusal.
 *
 * Fixtures: `zz-refused-publish` clubs, invented names, `@example.invalid`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/what-a-refused-publish-leaves-her-to-do.audit.test.ts
 */
parkedRows("what-a-refused-publish-leaves-her-to-do.audit.test.ts");
const prisma = new PrismaClient();
const MARK = "zz-refused-publish";
const session = { email: `${MARK}@example.invalid`, name: `${MARK} desk`, eventId: "", role: "admin", viewRole: "admin" };
const pushed = vi.hoisted(() => ({ keys: [] as string[] }));
/** What a press has asked to be read again. */
const again = vi.hoisted(() => ({ paths: [] as string[] }));

vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => void again.paths.push(path), revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/foursomes",
}));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/push", async (original) => ({ ...(await original<object>()), sendPushTo: async (keys: string[]) => void pushed.keys.push(...keys) }));
// Who is looking is the desk's own sign-in, and no redesigned screen is shown. Nothing else of the page is mocked.
vi.mock("@/lib/page-helpers", async (original) => ({ ...(await original<object>()), requireScreen: async () => session }));
vi.mock("@/lib/services/screens-shown", async (original) => ({ ...(await original<object>()), screensShownFor: async () => new Set(), keepingPreview: async (path: string) => path }));

const { placeInTeeGroup, saveTeeSheet, setTeeSheetPublished } = await import("@/app/actions/tee-sheet");
const { setRoundClosed } = await import("@/app/actions/tournament");
const { default: FoursomesPage } = await import("@/app/(app)/foursomes/page");
const { clubToday } = await import("@/lib/domain/club-clock");

const ONE_UNPLACED = "1 player has no group. Put them in a group, or draw the sheet again.";
const CHANGED = "The sheet changed while you were choosing. Look again and choose.";
const FIRST_HOLE = JSON.stringify([4, ...new Array(17).fill(null)]);
const total = (n: number) => JSON.stringify([...new Array(17).fill(4), n - 68]);
const dayFrom = (n: number) => {
  const [y, m, d] = clubToday("UTC").split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
};

let orgId = "";
async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}
beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club", timeZone: "UTC" }, select: { id: true } })).id;
});
beforeEach(() => {
  pushed.keys.length = 0;
  again.paths.length = 0;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** A medal of `players`, all confirmed, in as many rounds as asked. `p[1]` is the first. */
async function medal(players: number, rounds: Array<Record<string, unknown>>) {
  const { id: eventId } = await prisma.event.create({
    data: {
      name: `${MARK} ${randomBytes(3).toString("hex")}`, organizationId: orgId, status: "live", launchedAt: new Date(), format: "stroke", scoreApproval: "players",
      dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  session.eventId = eventId;
  const r: string[] = [];
  for (const [position, more] of rounds.entries()) {
    r.push((await prisma.stage.create({ data: { eventId, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross", position, ...more }, select: { id: true } })).id);
  }
  const p = [""];
  for (let i = 1; i <= players; i += 1) {
    p.push((await prisma.player.create({ data: { eventId, name: `${MARK} p${i}`, email: `${MARK}.p${i}@example.invalid`, seed: i, status: "confirmed", handicap: 0 }, select: { id: true } })).id);
  }
  return { eventId, r, p };
}
type Medal = Awaited<ReturnType<typeof medal>>;

const sheet = (m: Medal, ...groups: number[][]) => ({
  savedAt: "",
  startType: "tee" as const,
  byHand: [],
  groups: groups.map((g, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${i}0 AM`, playerIds: g.map((n) => m.p[n]) })),
});
const row = async (id: string) => prisma.stage.findUniqueOrThrow({ where: { id }, select: { teeSheet: true, teeSheetPublished: true } });
const stamp = async (id: string) => (JSON.parse((await row(id)).teeSheet) as { savedAt: string }).savedAt;
/** One more player, confirmed after the rest. */
async function enter(m: Medal, n: number) {
  m.p[n] = (await prisma.player.create({ data: { eventId: m.eventId, name: `${MARK} p${n}`, email: `${MARK}.p${n}@example.invalid`, seed: n, status: "confirmed", handicap: 0 }, select: { id: true } })).id;
}
const cardIn = (m: Medal, n: number) => prisma.scorecard.create({ data: { eventId: m.eventId, stageId: m.r[0], playerId: m.p[n], strokes: FIRST_HOLE, status: "entered" } });
/** The players a push was sent for, by number, in order. */
const toldOf = () => pushed.keys.map((k) => Number(/\.p(\d+)@/.exec(k)?.[1])).sort((a, b) => a - b);
const EIGHT = [1, 2, 3, 4, 5, 6, 7, 8];
/** The stored groups whole: names, times, holes and players. */
const drawn = async (id: string) => (JSON.parse((await row(id)).teeSheet) as { groups: unknown[] }).groups;

describe("R1: Round 1 is open again after the cut, and Round 2's sheet is for the three who made it", () => {
  /** 70, 71 and 72 go through; 73 to 77 do not. Round 2 is drawn as `groups`, saved and not shown, and Round 1 is opened again. */
  async function cutDrawnAndOpened(...groups: number[][]) {
    const m = await medal(8, [{}, { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 3 }]);
    for (let i = 1; i <= 8; i += 1) await prisma.scorecard.create({ data: { eventId: m.eventId, stageId: m.r[0], playerId: m.p[i], strokes: total(69 + i), status: "certified" } });
    expect(await setRoundClosed(m.r[0], true), "SET-UP: the cut is made").toEqual({ ok: true });
    expect(await saveTeeSheet(m.r[1], sheet(m, ...groups), false, ""), "SET-UP: Round 2's draft is saved").toEqual({ ok: true });
    expect(await setRoundClosed(m.r[0], false), "SET-UP: Round 1 is opened again").toEqual({ ok: true });
    pushed.keys.length = 0;
    return m;
  }
  const doors = {
    "the save": async (m: Medal, ...groups: number[][]) => saveTeeSheet(m.r[1], sheet(m, ...groups), true, await stamp(m.r[1])),
    "the flag": async (m: Medal) => setTeeSheetPublished(m.r[1], true),
  };
  it.each(Object.keys(doors) as Array<keyof typeof doors>)("RED R1: by %s it is published, the three are told, and nobody is asked to place the five", async (door) => {
    const m = await cutDrawnAndOpened([1, 2, 3]);
    expect(await doors[door](m, [1, 2, 3])).toEqual({ ok: true });
    expect((await row(m.r[1])).teeSheetPublished).toBe(true);
    expect(pushed.keys).toHaveLength(3);
  });
  it.each(Object.keys(doors) as Array<keyof typeof doors>)("RED R1: by %s, one of the three has no group: refused, and the number is 1, not 6", async (door) => {
    const m = await cutDrawnAndOpened([1, 2]);
    expect(await doors[door](m, [1, 2])).toEqual({ ok: false, error: ONE_UNPLACED });
    expect((await row(m.r[1])).teeSheetPublished).toBe(false);
    expect(pushed.keys).toEqual([]);
  });
  it("CONTROL: with Round 1 still closed the same sheet is published, and the three are told", async () => {
    const m = await cutDrawnAndOpened([1, 2, 3]);
    expect(await setRoundClosed(m.r[0], true)).toMatchObject({ ok: true });
    expect(await doors["the flag"](m)).toEqual({ ok: true });
    expect(pushed.keys).toHaveLength(3);
  });
  it("CONTROL: where no cut was ever made, the players with no group are asked for", async () => {
    const m = await medal(8, [{}, {}]);
    expect(await saveTeeSheet(m.r[1], sheet(m, [1, 2, 3]), true, "")).toEqual({ ok: false, error: "5 players have no group. Put each in a group, or draw the sheet again." });
  });
});

describe("R3: refused for a player with no group, the page is read again so they are there to be placed", () => {
  /** Tee times is open on a whole draft of seven, a group with a place in it; then an eighth enters. */
  async function eighthEnters() {
    const m = await medal(7, [{ playedOn: dayFrom(1) }]);
    expect(await saveTeeSheet(m.r[0], sheet(m, [1, 2, 3, 4], [5, 6, 7]), false, "")).toEqual({ ok: true });
    m.p.push((await prisma.player.create({ data: { eventId: m.eventId, name: `${MARK} p8`, email: `${MARK}.p8@example.invalid`, seed: 8, status: "confirmed", handicap: 0 }, select: { id: true } })).id);
    again.paths.length = 0;
    return m;
  }
  it("CONTROL: a sheet another desk changed is refused and the page read again", async () => {
    const m = await eighthEnters();
    expect(await saveTeeSheet(m.r[0], sheet(m, [1, 2, 3], [4, 5, 6], [7, 8]), false, "2026-01-01T00:00:00.000Z")).toEqual({ ok: false, error: CHANGED });
    expect(again.paths).toEqual(["/"]);
  });
  it("RED R3: by the save", async () => {
    const m = await eighthEnters();
    expect(await saveTeeSheet(m.r[0], sheet(m, [1, 2, 3, 4], [5, 6, 7]), true, await stamp(m.r[0]))).toEqual({ ok: false, error: ONE_UNPLACED });
    expect(again.paths, "the page still shows nobody left to place").toEqual(["/"]);
  });
  it("RED R3: by the flag", async () => {
    const m = await eighthEnters();
    expect(await setTeeSheetPublished(m.r[0], true)).toEqual({ ok: false, error: ONE_UNPLACED });
    expect(again.paths, "the page still shows nobody left to place").toEqual(["/"]);
  });
  it("CONTROL: the page, read again, has the eighth to put in a group", async () => {
    const m = await eighthEnters();
    const html = await page(m);
    expect(html).toContain("Not in a group yet (1)");
    expect(html).toContain(`Group for ${MARK} p8`);
  });
});

describe("R4: her own save whose answer was lost, pressed again", () => {
  it.each([
    ["a draft", false, [[1, 2, 3, 4], [5, 6, 7, 8]], 0],
    ["a draft with an empty group", false, [[1, 2, 3, 4], [], [5, 6, 7, 8]], 0],
    ["a published sheet", true, [[1, 2, 3, 4], [5, 6, 7, 8]], 8],
    ["a published sheet whose empty group was taken off", true, [[1, 2, 3, 4], [], [5, 6, 7, 8]], 8],
  ] as const)("RED R4: %s, unchanged, is saved, and nobody is told a second time", async (_, publish, groups, told) => {
    const m = await medal(8, [{ playedOn: dayFrom(1) }]);
    const mine = () => saveTeeSheet(m.r[0], sheet(m, ...groups.map((g) => [...g])), publish, "");
    expect(await mine()).toEqual({ ok: true });
    expect(pushed.keys, "CONTROL: the first press told whom it should").toHaveLength(told);
    const was = await drawn(m.r[0]);
    // Over a sheet players have, it may say that nobody's time moved.
    expect(await mine(), "the same press, from the screen that never heard").toMatchObject({ ok: true });
    expect(await drawn(m.r[0]), "a group changed its name, time or players").toEqual(was);
    expect((await row(m.r[0])).teeSheetPublished).toBe(publish);
    expect(pushed.keys).toHaveLength(told);
  });
  it.each([
    ["two players changed about", [[1, 2, 3, 5], [4, 6, 7, 8]]],
    ["the same groups at each other's times", [[5, 6, 7, 8], [1, 2, 3, 4]]],
  ])("CONTROL: a different sheet on the old stamp is refused, and nothing is written: %s", async (_, other) => {
    const m = await medal(8, [{ playedOn: dayFrom(1) }]);
    expect(await saveTeeSheet(m.r[0], sheet(m, [1, 2, 3, 4], [5, 6, 7, 8]), true, "")).toEqual({ ok: true });
    const was = await row(m.r[0]);
    expect(await saveTeeSheet(m.r[0], sheet(m, ...other), true, "")).toEqual({ ok: false, error: CHANGED });
    expect(await row(m.r[0])).toEqual(was);
    expect(pushed.keys).toHaveLength(8);
  });
});

/** The Tee times screen as the desk is served it. */
async function page(m: Medal) {
  return renderToStaticMarkup((await FoursomesPage({ searchParams: Promise.resolve({ round: m.r[0] }) } as never)) as ReactElement);
}

describe("R7: 'Put in a group' says a group teed off where it did, and not for a sheet nobody was shown", () => {
  /** Groups of three and three, two players in none, on a day whose every tee time has gone by. */
  async function yesterdays(published: boolean, cardFor?: number) {
    const m = await medal(8, [{ playedOn: dayFrom(-1) }]);
    await prisma.stage.update({
      where: { id: m.r[0] },
      data: { teeSheet: JSON.stringify({ ...sheet(m, [1, 2, 3], [4, 5, 6]), savedAt: "2026-12-20T18:00:00.000Z" }), teeSheetPublished: published },
    });
    if (cardFor) await prisma.scorecard.create({ data: { eventId: m.eventId, stageId: m.r[0], playerId: m.p[cardFor], strokes: FIRST_HOLE, status: "entered" } });
    const html = await page(m);
    const box = html.slice(html.indexOf(`Group for ${MARK} p7`), html.indexOf("</select>", html.indexOf(`Group for ${MARK} p7`)));
    const out = (n: number) => {
      const said = box.match(new RegExp(`<option[^>]*>(Group ${n} · [^<]*)</option>`))?.[1];
      if (!said) throw new Error(`Group ${n} is not offered`);
      return said.endsWith("teed off");
    };
    return [out(1), out(2)];
  }
  it("CONTROL: a sheet players were shown says it by the clock", async () => {
    expect(await yesterdays(true)).toEqual([true, true]);
  });
  it("RED R7: a sheet nobody was shown does not", async () => {
    expect(await yesterdays(false)).toEqual([false, false]);
  });
  it("RED R7: and with a card in one of its groups, that group has gone and the other has not", async () => {
    expect(await yesterdays(false, 2)).toEqual([true, false]);
  });
});

describe("R8: a card in and every group full, and one player over", () => {
  /** The desk drew `groups` and never showed them; then a card came in for player 1 (or none did), and the `late` were confirmed. */
  async function drawnThen(card: boolean, groups: number[][], late: number[]) {
    const m = await medal(Math.max(...groups.flat()), [{ playedOn: dayFrom(0) }]);
    expect(await saveTeeSheet(m.r[0], sheet(m, ...groups), false, ""), "SET-UP: the draft is saved").toEqual({ ok: true });
    if (card) await cardIn(m, 1);
    for (const n of late) await enter(m, n);
    pushed.keys.length = 0;
    return m;
  }
  const doors = {
    "the save": async (m: Medal, groups: number[][]) => saveTeeSheet(m.r[0], sheet(m, ...groups), true, await stamp(m.r[0])),
    "the flag": async (m: Medal) => setTeeSheetPublished(m.r[0], true),
  };
  const each = Object.keys(doors) as Array<keyof typeof doors>;
  const FULL = [[1, 2, 3, 4], [5, 6, 7, 8]];

  it.each(each)("RED R8: by %s, published as on main: the same groups, the eight told, the ninth told nothing", async (door) => {
    const m = await drawnThen(true, FULL, [9]);
    const was = await drawn(m.r[0]);
    expect(await doors[door](m, FULL)).toEqual({ ok: true });
    expect((await row(m.r[0])).teeSheetPublished).toBe(true);
    expect(await drawn(m.r[0])).toEqual(was);
    expect(toldOf()).toEqual(EIGHT);
    expect(await page(m), "the desk is told of the ninth").toContain("1 confirmed player has no tee time.");
  });
  it.each(each)("CONTROL: by %s, no card in: she can draw again, so it is refused", async (door) => {
    const m = await drawnThen(false, FULL, [9]);
    expect(await doors[door](m, FULL)).toEqual({ ok: false, error: ONE_UNPLACED });
    expect((await row(m.r[0])).teeSheetPublished).toBe(false);
    expect(pushed.keys).toEqual([]);
  });
  it.each(each)("CONTROL: by %s, one place, in the group with the card: refused, and published once the player is put in it", async (door) => {
    const groups = [[1, 2, 3], [4, 5, 6, 7]];
    const m = await drawnThen(true, groups, [8]);
    expect(await doors[door](m, groups)).toEqual({ ok: false, error: ONE_UNPLACED });
    expect(await placeInTeeGroup(m.r[0], m.p[8], 0)).toMatchObject({ ok: true });
    expect(await doors[door](m, [[1, 2, 3, 8], [4, 5, 6, 7]])).toEqual({ ok: true });
    expect(toldOf()).toEqual(EIGHT);
  });
  it.each(each)("CONTROL: by %s, an empty group on the sheet is a place: refused", async (door) => {
    const groups = [...FULL, []];
    const m = await drawnThen(true, groups, [9]);
    expect(await doors[door](m, groups)).toEqual({ ok: false, error: ONE_UNPLACED });
    expect(pushed.keys).toEqual([]);
  });
  it.each(each)("RED R8: by %s, two over and one place: the first is asked for, and once they are in it is published and the second told nothing", async (door) => {
    const groups = [[1, 2, 3, 4], [5, 6, 7]];
    const m = await drawnThen(true, groups, [8, 9]);
    expect(await doors[door](m, groups)).toEqual({ ok: false, error: "2 players have no group. Put each in a group, or draw the sheet again." });
    expect(await placeInTeeGroup(m.r[0], m.p[8], 1)).toMatchObject({ ok: true });
    expect(await doors[door](m, FULL)).toEqual({ ok: true });
    expect(toldOf()).toEqual(EIGHT);
  });
});

describe("KO: a round whose matches say who plays", () => {
  const ROUNDS = [["a knockout", "Single Elimination"], ["a cup session", "Team Session"]] as const;
  /** Four singles matches of eight, saved in two groups and not shown. */
  async function matchesDrawn(type: string) {
    const m = await medal(8, [{ playedOn: dayFrom(1), type, format: "Singles Match Play" }]);
    const { id: groupId } = await prisma.group.create({ data: { eventId: m.eventId, name: `${MARK} draw`, position: 0 }, select: { id: true } });
    for (let i = 1; i <= 4; i += 1) await prisma.match.create({ data: { eventId: m.eventId, stageId: m.r[0], groupId, round: 1, playerAId: m.p[i], playerBId: m.p[9 - i], holes: "[]" } });
    expect(await saveTeeSheet(m.r[0], sheet(m, [1, 8, 2, 7], [3, 6, 4, 5]), false, ""), "SET-UP: the draft is saved").toEqual({ ok: true });
    pushed.keys.length = 0;
    return m;
  }
  it.each(ROUNDS)("KO: one confirmed after the draw has no match in it: published, the eight told: %s", async (_, type) => {
    const m = await matchesDrawn(type);
    await enter(m, 9);
    expect(await setTeeSheetPublished(m.r[0], true)).toEqual({ ok: true });
    expect(toldOf()).toEqual(EIGHT);
  });
  it.each(ROUNDS)("CONTROL: nobody confirmed after the draw: published, the eight told: %s", async (_, type) => {
    const m = await matchesDrawn(type);
    expect(await setTeeSheetPublished(m.r[0], true)).toEqual({ ok: true });
    expect(toldOf()).toEqual(EIGHT);
  });
});

describe("ALONE: a group of one is said directly above the groups", () => {
  const ALONE = /Group \d+ goes out with one player\./g;
  const said = (html: string) => html.match(ALONE) ?? [];
  const alone = (n: number) => [`Group ${n} goes out with one player.`];
  /** The number of the group a player stands in on the screen. */
  const groupOn = (html: string, m: Medal, n: number) => 1 + html.split(/id="group-\d+"/).slice(1).findIndex((g) => g.includes(`${MARK} p${n}<`));
  /** Pairs as sides, of the first `players` in twos; an odd one is in none. */
  async function pairs(players: number) {
    const m = await medal(players, [{ playedOn: dayFrom(1), format: "Scramble" }]);
    for (let i = 1; i < players; i += 2) await prisma.team.create({ data: { eventId: m.eventId, name: `${MARK} side ${i}`, members: { create: [i, i + 1].map((n) => ({ playerId: m.p[n] })) } } });
    return m;
  }
  it("RED ALONE: two pairs and one player: on the draw, and on the saved sheet, once", async () => {
    const m = await pairs(5);
    const draw = await page(m);
    expect(said(draw), "on the draw").toEqual(alone(groupOn(draw, m, 5)));
    expect(draw.search(ALONE)).toBeLessThan(draw.indexOf('id="group-1"'));
    expect(await saveTeeSheet(m.r[0], sheet(m, [1, 2], [3, 4], [5]), false, "")).toEqual({ ok: true });
    expect(said(await page(m)), "on the saved sheet").toEqual(alone(3));
    expect(await setTeeSheetPublished(m.r[0], true), "it is never a refusal").toEqual({ ok: true });
    expect(said(await page(m)), "on the published sheet").toEqual(alone(3));
  });
  it("CONTROL: two pairs: nothing is said, on the draw or on the saved sheet", async () => {
    const m = await pairs(4);
    expect(said(await page(m))).toEqual([]);
    expect(await saveTeeSheet(m.r[0], sheet(m, [1, 2], [3, 4]), false, "")).toEqual({ ok: true });
    expect(said(await page(m))).toEqual([]);
  });
  /** A saved sheet of four and one, the one alone in Group 2, in a round of `more`. */
  async function fourAndOne(more: Record<string, unknown> = {}) {
    const m = await medal(5, [{ playedOn: dayFrom(1), ...more }]);
    expect(await saveTeeSheet(m.r[0], sheet(m, [1, 2, 3, 4], [5]), false, "")).toEqual({ ok: true });
    return m;
  }
  it("RED ALONE: a round of players on their own, and a player who has left the field is not counted", async () => {
    const m = await fourAndOne();
    expect(said(await page(m))).toEqual(alone(2));
    await prisma.player.updateMany({ where: { id: { in: [m.p[1], m.p[2], m.p[3]] } }, data: { status: "withdrawn" } });
    expect(said(await page(m))).toEqual([...alone(1), ...alone(2)]);
  });
  it("RED ALONE: not of a group with a card in; of one that waits while another has a card in, yes", async () => {
    const waits = await fourAndOne();
    await cardIn(waits, 1);
    expect(said(await page(waits))).toEqual(alone(2));
    const gone = await fourAndOne();
    await cardIn(gone, 5);
    expect(said(await page(gone))).toEqual([]);
  });
  it("CONTROL: nothing is said in a completed tournament, or in a round of singles matches", async () => {
    const over = await fourAndOne();
    await prisma.event.update({ where: { id: over.eventId }, data: { status: "completed" } });
    expect(said(await page(over))).toEqual([]);
    const singles = await fourAndOne({ type: "Single Elimination", format: "Singles Match Play" });
    expect(said(await page(singles))).toEqual([]);
  });
});
