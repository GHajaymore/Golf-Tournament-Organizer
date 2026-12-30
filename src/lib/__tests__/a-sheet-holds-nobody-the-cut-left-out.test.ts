import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cutFixture, round, SECRETARY } from "./cut-fixture";

/**
 * A SHEET SAVED BEFORE THE CUT, PUBLISHED AFTER IT (hunt H7, F4, 13 Dec 2026). Round two's sheet was saved on Thursday for all
 * eight; on Friday the cut sent through g1, g2 and g3 (68, 70, 71). Publish answered "done": five players who were out were sent
 * a tee time, g1's phone named g4 as his partner, and the printed cards had all eight. Save had refused the same sheet all along.
 *
 * The real actions over a database in memory; the names below are typed from the totals, never asked of the code.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const told = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/auth", () => ({ getSession: async () => SECRETARY, setActiveEvent: async () => {} }));
vi.mock("@/lib/services/push", async (real) => ({
  ...(await real<object>()),
  sendPushTo: async (keys: string[]) => void told.keys.push(keys[0].split("@")[0]),
}));
/** The tournament read as though its rounds with a cut asked for a tee sheet when it is published. */
const status = vi.hoisted(() => ({ choosesCutRounds: false }));
vi.mock("@/lib/services/tournament-status", async (real) => {
  const was = await real<typeof import("@/lib/services/tournament-status")>();
  return {
    ...was,
    tournamentStatusNow: async (eventId: string) => {
      const told = await was.tournamentStatusNow(eventId);
      if (told && status.choosesCutRounds) told.facts.rounds = told.facts.rounds.map((r) => (r.cutFed ? { ...r, teeSheetSaved: true } : r));
      return told;
    },
  };
});

const { setRoundClosed } = await import("@/app/actions/tournament");
const { saveTeeSheet, setTeeSheetPublished } = await import("@/app/actions/tee-sheet");
const { loadEventState } = await import("@/lib/services/tournament");
const { meFor } = await import("@/lib/services/me");
const { printKit } = await import("@/lib/services/print-kit");
const { roundTeeSheet } = await import("@/lib/services/group-keeping");
const { sheetCutRefusal } = await import("@/lib/services/sheet-field");
const { liveBoard } = await import("@/lib/services/live-board");

const F = cutFixture(fake);
const TOTALS: Record<string, number> = { g1: 68, g2: 70, g3: 71, g4: 72, g5: 72, g6: 75, g7: 76, g8: 80 };
const ALL = Object.keys(TOTALS);
const OUT = ["g4", "g5", "g6", "g7", "g8"];
const sheetOf = (...groups: string[][]) => ({ savedAt: "", groups: groups.map((playerIds, i) => ({ name: `Group ${i + 1}`, time: `08:${i}0`, startHole: 1, playerIds })) }) as never;
const THURSDAY = sheetOf(ALL.slice(0, 4), ALL.slice(4));
const close = () => setRoundClosed("r1", true, true);
/** Saved by a desk that had the sheet as it is stored. */
const save = (id: string, sheet: typeof THURSDAY, publish: boolean) => saveTeeSheet(id, sheet, publish, JSON.parse(String(F.row("Stage", id).teeSheet || "{}")).savedAt ?? "");
const me = async (id: string) => (await meFor((await loadEventState("e"))!, `${id}@example.invalid`)).round;
/** Whose names the round's paper carries anywhere. */
const onPaper = async () => {
  const text = JSON.stringify(await printKit("e", { stageId: "r2", origin: "http://zz.invalid" } as never));
  return ALL.filter((p) => text.includes(`zz ${p}`));
};

beforeEach(() => {
  F.clear();
  told.keys = [];
  F.base();
  F.stage("r1", 0);
  F.stage("r2", 1, { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 3, cutTies: "ties" });
  ALL.forEach((p, i) => { F.player(p, i + 1); F.card("r1", p, round(TOTALS[p])); });
});

/**
 * THE ONE PRESS THAT PUBLISHES THE TOURNAMENT sends its saved sheets too (#1773), so it is the third door (13 Dec 2026). Its rule
 * does not choose a round a cut feeds (`asksTeeSheet`); if it ever does, the press asks what the other two doors ask.
 */
describe("Publish to players, over a sheet the cut has left behind", () => {
  const publish = async () => (await import("@/lib/services/publish-to-players")).publishToPlayersNow("e", new Date("2026-06-07T08:00:00Z"));
  beforeEach(async () => {
    F.set("Event", "e", { status: "draft", launchedAt: null });
    F.set("Stage", "r2", { teeSheet: JSON.stringify({ ...(THURSDAY as object), savedAt: "2026-06-04T09:00:00.000Z" }) });
  });
  afterEach(() => void (status.choosesCutRounds = false));

  it("as it is, the sheet of a round a cut feeds stays where it was, and nobody is told", async () => {
    expect(await publish()).toMatchObject({ ok: true, published: [] });
    expect([F.row("Stage", "r2").teeSheetPublished, told.keys]).toEqual([false, []]);
  });

  it("publishes nothing: the round and those who are out are named, the tournament is as it was, and nobody is told a time", async () => {
    status.choosesCutRounds = true;
    await close();
    F.set("Event", "e", { status: "draft", launchedAt: null });
    expect(await publish()).toEqual({
      ok: false,
      error: "Round 2: zz g4, zz g5, zz g6, zz g7 and zz g8 missed the cut, so this tee sheet can't be used as it is. Draw the groups again for the players who made it.",
    });
    expect([F.row("Event", "e").status, F.row("Stage", "r2").teeSheetPublished, told.keys]).toEqual(["draft", false, []]);
  });

  it("CONTROL: with no cut made the same sheet goes out, and every one of the eight is told", async () => {
    status.choosesCutRounds = true;
    expect(await publish()).toMatchObject({ ok: true, published: ["Round 2"] });
    expect(told.keys.sort()).toEqual(ALL);
  });
});

describe("a sheet saved for the whole field, and then the cut", () => {
  it("is not published: refused with the names of those who are out, and nobody is told a time", async () => {
    expect(await save("r2", THURSDAY, false)).toEqual({ ok: true });
    await close();
    expect(await setTeeSheetPublished("r2", true)).toEqual({
      ok: false,
      error: "zz g4, zz g5, zz g6, zz g7 and zz g8 missed the cut, so this tee sheet can't be used as it is. Draw the groups again for the players who made it.",
    });
    expect([F.row("Stage", "r2").teeSheetPublished, told.keys]).toEqual([false, []]);
  });

  it("is refused in the same words by Save, published or not", async () => {
    await close();
    const why = await sheetCutRefusal("e", "r2", THURSDAY, "not shown");
    expect(why).toContain("zz g4");
    for (const publish of [false, true]) expect(await save("r2", THURSDAY, publish)).toEqual({ ok: false, error: why });
  });

  it("the three drawn again are published, and those three are told", async () => {
    await save("r2", THURSDAY, false);
    await close();
    expect(await save("r2", sheetOf(["g1", "g2", "g3"]), false)).toEqual({ ok: true });
    expect((await setTeeSheetPublished("r2", true)).ok).toBe(true);
    expect(told.keys.sort()).toEqual(["g1", "g2", "g3"]);
  });

  it("while round one is open again it is still refused, with round one to be finished first", async () => {
    await save("r2", THURSDAY, false);
    await close();
    await setRoundClosed("r1", false);
    const res = await setTeeSheetPublished("r2", true);
    expect(res.ok).toBe(false);
    expect((res as { error: string }).error).toContain("Round 1 is open again: mark it finished, then draw the groups again.");
    expect(told.keys).toEqual([]);
  });

  it("CONTROL: before the cut the whole field is published and told; a withdrawn player still on a sheet does not hold it", async () => {
    F.set("Player", "g8", { status: "withdrawn" });
    F.set("Stage", "r2", { teeSheet: JSON.stringify(THURSDAY) });
    expect((await setTeeSheetPublished("r2", true)).ok).toBe(true);
    expect(told.keys).toEqual(expect.arrayContaining(ALL.slice(0, 7)));
  });
});

it("a withdrawn player still on the sheet after a cut does not hold it: he has no tee time for another reason", async () => {
  F.set("Player", "g8", { status: "withdrawn" });
  await close();
  F.set("Stage", "r2", { teeSheet: JSON.stringify(sheetOf(["g1", "g2", "g3", "g8"])) });
  expect((await setTeeSheetPublished("r2", true)).ok).toBe(true);
  expect(told.keys.sort()).toEqual(["g1", "g2", "g3"]);
});

describe("everybody else who asks who is in the round", () => {
  beforeEach(close);

  it("a pot waits for the three, and for nobody who went home", async () => {
    const { roundFieldFor } = await import("@/lib/services/round-field");
    const cards = fake.db.Scorecard as never;
    expect([...(await roundFieldFor((await loadEventState("e"))!, "e", "r2", cards))!].sort()).toEqual(["g1", "g2", "g3"]);
  });

  it("a second cut names the one card still out, and none of the five who were never in round two", async () => {
    F.stage("r3", 2, { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 1, cutTies: "ties" });
    F.card("r2", "g1", round(72));
    F.card("r2", "g2", round(73));
    expect((await loadEventState("e"))!.cutReady!.noCard).toEqual(["zz g3"]);
  });

  it("g4's list of events says he missed the cut, and g3's does not", async () => {
    for (const id of ["g3", "g4"]) fake.add("Account", { eventId: "e", email: `${id}@example.invalid`, name: `zz ${id}`, role: "player" });
    const { clubEventsFor } = await import("@/lib/services/club-events");
    const cutOut = async (id: string) => (await clubEventsFor(`${id}@example.invalid`)).map((r) => r.cutOut);
    expect([await cutOut("g4"), await cutOut("g3")]).toEqual([[true], [false]]);
  });
});

describe("a sheet published before the cut was made still holds everybody", () => {
  beforeEach(async () => {
    await save("r2", THURSDAY, true);
    await close();
  });

  it("g1 is out with g2 and g3; g4 has no tee time and reads that he missed the cut", async () => {
    expect((await me("g1"))!.group!.partners).toEqual(["zz g2", "zz g3"]);
    const four = (await me("g4"))!;
    expect([four.group, four.cutOut]).toEqual([null, "Round 1"]);
  });

  it("g1 may keep the cards of g2 and g3, and is not offered g4's", async () => {
    const { partnerCardsFor } = await import("@/lib/services/group-cards");
    const confirmed = ALL.map((id) => ({ id, name: `zz ${id}` }));
    const partners = await partnerCardsFor({ eventId: "e", stage: F.row("Stage", "r2") as never, playerId: "g1", holes: 18, confirmed, cleared: "" });
    expect(partners.map((p) => p.id)).toEqual(["g2", "g3"]);
  });

  it("the paper has the three, with a sheet and with none", async () => {
    expect(await onPaper()).toEqual(["g1", "g2", "g3"]);
    F.set("Stage", "r2", { teeSheet: "", teeSheetPublished: false });
    expect((await onPaper()).filter((p) => OUT.includes(p))).toEqual([]);
  });

  it("the round code's groups and the scorer's group hold the three, and the groups keep their places", async () => {
    expect((await roundTeeSheet("e", "r2"))!.groups.map((g) => g.playerIds)).toEqual([["g1", "g2", "g3"], []]);
  });

  it("a change to it tells nobody who is out", async () => {
    told.keys = [];
    const { notifyTeeTimesPublished } = await import("@/lib/services/tee-time-notify");
    await notifyTeeTimesPublished({ eventId: "e", stageId: "r2", previous: null, next: THURSDAY, firstPublish: true, roundLabel: "Round 2", eventName: "zz event" });
    expect(told.keys.sort()).toEqual(["g1", "g2", "g3"]);
  });
});

/**
 * THE SAME INTO A ROUND OF MATCHES (review of #1780, P2). Two groups of five, the winner of each through: a1 plays b1. The sheet
 * had been saved for all ten, and publishing it answered "done" and told all ten a tee time.
 */
describe("a sheet saved for everybody, and then the matches of the round drawn from the cut", () => {
  const generateNextRound = async () => (await import("@/lib/services/regroup")).generateCutRound("e", "r2", false);
  const TEN = ["a", "b"].flatMap((k) => [1, 2, 3, 4, 5].map((n) => `${k}${n}`));
  const TENS = sheetOf(TEN.slice(0, 4), TEN.slice(4, 7), TEN.slice(7));
  const groups = () => {
    F.twoGroups({ type: "Round Robin", format: "Match Play", scoringBasis: "net", cutCount: 1 });
    told.keys = [];
  };

  it("players: it is not published, the eight who are out are not told, and the two drawn are", async () => {
    groups();
    expect(await save("r2", TENS, false)).toEqual({ ok: true });
    expect(await generateNextRound()).toEqual({ ok: true });
    expect(F.inMatches("r2")).toEqual(["a1", "b1"]);
    expect(await setTeeSheetPublished("r2", true)).toEqual({
      ok: false,
      error: "zz a2, zz a3, zz a4, zz a5 and 4 others missed the cut, so this tee sheet can't be used as it is. Draw the groups again for the players who made it.",
    });
    expect(told.keys).toEqual([]);
    expect(await save("r2", sheetOf(["a1", "b1"]), true)).toEqual({ ok: true });
    expect(told.keys.sort()).toEqual(["a1", "b1"]);
  });

  it("players: a sheet already published gives a2 no tee time and no partner, and he reads that he missed the cut", async () => {
    groups();
    expect(await save("r2", TENS, true)).toEqual({ ok: true });
    await generateNextRound();
    F.set("Stage", "r1", { closedAt: new Date("2026-06-07") });
    const [one, two] = [(await me("a1"))!, (await me("a2"))!];
    expect([one.name, one.group!.partners, one.cutOut]).toEqual(["Round 2", [], ""]);
    expect([two.group, two.cutOut]).toEqual([null, "Round 1"]);
    const paper = JSON.stringify(await printKit("e", { stageId: "r2", origin: "http://zz.invalid" } as never));
    expect(TEN.filter((p) => paper.includes(`zz ${p}`))).toEqual(["a1", "b1"]);
    fake.add("Account", { eventId: "e", email: "a2@example.invalid", name: "zz a2", role: "player" });
    const { clubEventsFor } = await import("@/lib/services/club-events");
    expect((await clubEventsFor("a2@example.invalid")).map((r) => r.cutOut)).toEqual([true]);
  });

  it("sides: the four players of the two pairs that go through, and nobody of the other two", async () => {
    const pairs = { type: "Round Robin", format: "Four-Ball", scoringBasis: "net" };
    F.fourSides(pairs, { ...pairs, cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2, cutTies: "ties" });
    F.sideMatches("r1", "r1", true);
    told.keys = [];
    const all = [0, 1, 2, 3].flatMap((i) => [`m${i}`, `n${i}`]);
    expect(await save("r2", sheetOf(all.slice(0, 4), all.slice(4)), false)).toEqual({ ok: true });
    expect(await generateNextRound()).toEqual({ ok: true });
    const res = await setTeeSheetPublished("r2", true);
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining("zz m2, zz n2, zz m3 and zz n3 missed the cut") });
    expect(told.keys).toEqual([]);
    expect(await save("r2", sheetOf(all.slice(0, 4)), true)).toEqual({ ok: true });
    expect(told.keys.sort()).toEqual(["m0", "m1", "n0", "n1"]);
  });
});

it("a qualifier withdraws: the next player is not lit on round one's public board, nor called up on his phone", async () => {
  await close();
  F.set("Player", "g2", { status: "withdrawn" });
  const rows = (await liveBoard("e", "r1"))!.rows;
  expect(rows.filter((r) => r.advancing).map((r) => r.name)).toEqual(["zz g1", "zz g3"]);
  expect((await me("g4"))!.cutOut).toBe("Round 1");
});
