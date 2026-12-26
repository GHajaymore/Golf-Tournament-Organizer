import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSED, FIVE, ONE, SCRATCH, roundsFixture, type Card } from "./rounds-fixture";
import { readSource } from "./source";

/**
 * RULING 10 (14 Dec 2026): A SKINS POT FOLLOWS ITS ROUND WHEN NINE HOLES BECOME EIGHTEEN. The pot of a nine-hole round was
 * stored under that nine, so the round made eighteen played holes nobody could win a skin on. Through the real action, with
 * the pot read by its own service; the same on real rows, with the ledger, is in the `.audit` file beside this one.
 *
 * Four players at $9, so $36, net. By hand: indexes 0.64, 5.6, 0.64, 0.64 play off 0, 5, 0, 0 (`rounds-fixture`), and Bea's
 * five strokes fall on stroke indexes 1 to 5: holes 4, 11, 8, 17 and 6. Everybody is level par but for a birdie by Cat on 1,
 * Ann on 10 and Dot on 12, 13, 14, 15, 16 and 18. A tied hole rolls on:
 *   1 Cat (1) · 2, 3, 4 Bea (3) · 5, 6 Bea (2) · 7, 8 Bea (2) · 9, 10 Ann (2) · 11 Bea (1) · 12 to 16 Dot (5) · 17 Bea (1) · 18 Dot (1)
 *   Over eighteen: Cat 1, Bea 9, Ann 2, Dot 6 = 18 skins at $2. Over the front nine: Cat 1, Bea 7 = 8 skins at $4.50.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const session = { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => session }));
vi.mock("@/lib/services/shown-event", async (orig) => ({ ...(await orig<object>()), sessionOnScreen: async () => session }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { clear, base, stage, player, card } = roundsFixture(fake);
const { setStageHoles } = await import("@/app/actions/tournament");
const { setStageCourse } = await import("@/app/actions/courses");
const { skinsPotFor } = await import("@/lib/services/skins-pot");
const { potsNowOverEighteen } = await import("@/lib/services/skins-holes");

type Row = Record<string, unknown>;
const WHO = ["ann", "bea", "cat", "dot"];
const SAID = "Skins is now played over all 18 holes.";
const birdies = (...holes: number[]): Card => ONE.map((p, i) => (holes.includes(i + 1) ? p - 1 : p));
const CARDS: Record<string, Card> = { ann: birdies(10), bea: birdies(), cat: birdies(1), dot: birdies(12, 13, 14, 15, 16, 18) };

const round = () => fake.db.Stage.find((s: Row) => s.id === "r")!;
const pots = () => fake.db.SkinsPot.map((p: Row) => [p.id, p.scope]);
/** A round with one pot on it, everybody in, at $9 unless told. */
function club(holes: number, nine: string, scope: string, more: Row = {}) {
  clear();
  base();
  stage("r", 1, { holes, nine });
  [SCRATCH, FIVE, SCRATCH, SCRATCH].forEach((index, i) => player(WHO[i], index, i + 1));
  addPot("pot", scope, more);
}
function addPot(id: string, scope: string, more: Row = {}, who = WHO) {
  fake.add("SkinsPot", { id, eventId: "e", stageId: "r", net: true, scope, groupKey: "", buyInCents: 900, ...more });
  for (const playerId of who) fake.add("SkinsEntry", { potId: id, playerId, confirmed: true });
}
/** Everybody's card in, the round closed, and what each is up or down. */
async function paid(cards: Record<string, Card> = CARDS, scope: "full" | "front" | "back" = "full", net = true) {
  for (const [who, strokes] of Object.entries(cards)) card("r", who, strokes);
  round().closedAt = CLOSED;
  const view = (await skinsPotFor("e", "r", net, scope, ""))!;
  return Object.fromEntries(view.result!.shares.map((s) => [s.playerId, s.netCents]));
}
const OVER_EIGHTEEN = { ann: -500, bea: 900, cat: -700, dot: 300 };

/** Holes 10 to 18, gross: Ann's birdie on the 10th is one skin, Dot's on the 14th is four (11, 12 and 13 tied). $36 over five. */
const BACK_NINE = Object.fromEntries(Object.entries({ ann: birdies(10), bea: birdies(), cat: birdies(), dot: birdies(14) }).map(([who, c]) => [who, c.slice(9)]));
const BACK_NINE_PAYS = { ann: -180, bea: -900, cat: -900, dot: 1980 };

beforeEach(() => {
  fake.hooks.onLock = null;
  fake.hooks.failing = "";
});

describe("nine holes made eighteen", () => {
  it.each(["front", "back"])("a %s nine's pot covers 1 to 18, and the holes won outright on both nines are paid", async (nine) => {
    club(9, nine, nine);
    expect(await setStageHoles("r", 18)).toEqual({ ok: true, said: SAID });
    expect(pots()).toEqual([["pot", "full"]]);
    expect([...(await potsNowOverEighteen("e"))]).toEqual(["pot"]);
    expect(await paid()).toEqual(OVER_EIGHTEEN);
  });

  it("made nine again it is the nine it was, with the same pot: pressed by mistake, nothing has moved", async () => {
    club(9, "back", "back", { net: false });
    expect(await setStageHoles("r", 18)).toEqual({ ok: true, said: SAID });
    expect(await setStageHoles("r", 9)).toEqual({ ok: true });
    expect([round().holes, round().nine, fake.db.SkinsPot.length]).toEqual([9, "back", 1]);
    // Nothing to tell the people in it: it is the nine they agreed.
    expect([...(await potsNowOverEighteen("e"))]).toEqual([]);
    expect(await paid(BACK_NINE, "back", false)).toEqual(BACK_NINE_PAYS);
  });

  it("CONTROL: a pot that was eighteen from the start is not said to have changed, alone or beside one that did", async () => {
    club(18, "full", "full");
    expect([...(await potsNowOverEighteen("e"))]).toEqual([]);
    club(9, "front", "front");
    expect(await setStageHoles("r", 18)).toEqual({ ok: true, said: SAID });
    addPot("always", "full", { net: false });
    expect([...(await potsNowOverEighteen("e"))]).toEqual(["pot"]);
  });

  it("no pot, or one nobody has agreed: the holes change and nothing is said of skins", async () => {
    club(9, "front", "front", { buyInCents: 0 });
    fake.db.SkinsEntry = [];
    expect(await setStageHoles("r", 18)).toEqual({ ok: true });
    fake.db.SkinsPot = [];
    expect(await setStageHoles("r", 9)).toEqual({ ok: true });
  });

  it("one write or none: a pot that cannot be written leaves the round at nine", async () => {
    club(9, "front", "front");
    fake.hooks.failing = "skinsPot.updateMany";
    await expect(setStageHoles("r", 18)).rejects.toThrow("stand-in");
    expect([round().holes, pots()]).toEqual([9, [["pot", "front"]]]);
  });
});

describe("a pot set to one nine of an eighteen-hole round", () => {
  it("CONTROL: Front 9 pays holes 1 to 9 only", async () => {
    club(18, "full", "front");
    expect(await paid(CARDS, "front")).toEqual({ ann: -900, bea: 2250, cat: -450, dot: -900 });
  });

  it("cut to its own nine and put back, it is the Front 9 still", async () => {
    club(18, "full", "front");
    expect(await setStageHoles("r", 9)).toEqual({ ok: true });
    expect(await setStageHoles("r", 18)).toEqual({ ok: true });
    expect(pots()).toEqual([["pot", "front"]]);
    expect(await paid(CARDS, "front")).toEqual({ ann: -900, bea: 2250, cat: -450, dot: -900 });
  });

  it("an eighteen that names no nine, with its only game on the back: cut, it is the back nine, and the game pays 10 to 18", async () => {
    club(18, "full", "back", { net: false });
    expect(await setStageHoles("r", 9)).toEqual({ ok: true, said: "This round is now the back nine, as its Skins game is.", nine: "back" });
    expect([round().holes, round().nine, pots()]).toEqual([9, "back", [["pot", "back"]]]);
    expect(await paid(BACK_NINE, "back", false)).toEqual(BACK_NINE_PAYS);
  });

  it("and a casual round's match goes to that nine with it; CONTROL: one somebody put on its own tees keeps what it has", async () => {
    club(18, "full", "back");
    fake.db.Event[0].shape = "match";
    for (const [id, teeId] of [["m", null], ["own", "t1"]] as const)
      fake.add("Match", { id, eventId: "e", stageId: "r", groupId: "g", round: 1, playerAId: "ann", playerBId: "bea", teeId, nine: "full", holes: JSON.stringify(Array(18).fill(null)) });
    expect(await setStageHoles("r", 9)).toMatchObject({ ok: true, nine: "back" });
    expect(fake.db.Match.map((m: Row) => [m.id, m.nine])).toEqual([["m", "back"], ["own", "full"]]);
  });

  it("CONTROL: a game on each nine, and neither can be cut away: refused, and nothing is written", async () => {
    club(18, "full", "front");
    addPot("other", "back");
    expect(await setStageHoles("r", 9)).toEqual({ ok: false, error: "Back 9 Skins has no holes on the front nine. Change or remove that game first." });
    expect([round().holes, round().nine, pots()]).toEqual([18, "full", [["pot", "front"], ["other", "back"]]]);
  });

  it("cut to the other nine: refused in words, and the round and the pot are as they were", async () => {
    club(18, "back", "front");
    expect(await setStageHoles("r", 9)).toEqual({ ok: false, error: "Front 9 Skins has no holes on the back nine. Change or remove that game first." });
    expect([round().holes, pots()]).toEqual([18, [["pot", "front"]]]);
  });
});

describe("a nine-hole round moved to the other nine", () => {
  it("is refused where a club set the game to this one, and nothing is written", async () => {
    club(18, "full", "front");
    expect(await setStageHoles("r", 9)).toEqual({ ok: true });
    expect(await setStageCourse("r", "c1", "front")).toEqual({ ok: true });
    expect(await setStageCourse("r", "c1", "back")).toEqual({ ok: false, error: "Front 9 Skins has no holes on the back nine. Change or remove that game first." });
    expect([round().nine, pots()]).toEqual(["front", [["pot", "front"]]]);
  });

  it("CONTROL: a nine-hole night's own game goes with the round, and pays the nine it is played on", async () => {
    club(9, "front", "front", { net: false });
    expect(await setStageCourse("r", "c1", "back")).toEqual({ ok: true });
    expect(round().nine).toBe("back");
    expect(await paid(BACK_NINE, "front", false)).toEqual(BACK_NINE_PAYS);
  });
});

it("two people press 18 at once: the second finds it done, and one line is written", async () => {
  club(9, "front", "front");
  fake.hooks.onLock = () => {
    fake.hooks.onLock = null;
    round().holes = 18;
    Object.assign(fake.db.SkinsPot[0], { scope: "full" });
  };
  expect(await setStageHoles("r", 18)).toEqual({ ok: true });
  expect([pots(), fake.db.AuditLog?.filter((l: Row) => String(l.action).startsWith("skins.")).length ?? 0]).toEqual([[["pot", "full"]], 0]);
});

describe("the sentence is drawn where it is owed", () => {
  it("beside each of the three presses that change a round's holes", () => {
    expect(readSource("src/components/rounds/use-round-ctx.tsx")).toContain('else setHolesSaid(res?.said ?? "");');
    expect(readSource("src/components/rounds/RoundFormatControl.tsx")).toMatch(/\{holesSaid && \(\s*<p role="status"/);
    expect(readSource("src/components/StagesClient.tsx")).toContain("note(s.id, await setStageHoles(s.id, h), true)");
    expect(readSource("src/components/StagesClient.tsx")).toContain("...alsoSaid,");
    // The redesigned card's "Every round" (`rounds-card.test.tsx` presses it) and a round's own line, whose save says it.
    expect(readSource("src/components/rounds/RoundsCard.tsx")).toContain("if (answer?.said) also.add(");
    const casual = readSource("src/components/CasualRoundPanel.tsx");
    expect(casual).toContain('else setSaid(res?.said ?? "");');
    expect(casual).toMatch(/\{said && \(\s*<p role="status"/);
  });

  it("on Money, and on the pot's own card wherever a card is drawn", () => {
    expect(readSource("src/components/MoneyClient.tsx")).toMatch(/\{g\.note && <span/);
    for (const file of ["src/components/money/GroupGames.tsx", "src/app/(app)/prizes/page.tsx"]) {
      const src = readSource(file);
      expect(src.match(/<SkinsPotClient/g)?.length, file).toBeGreaterThan(0);
      expect(src.match(/overAllEighteen=\{/g)?.length, `${file}: every card it draws`).toBe(src.match(/<SkinsPotClient/g)?.length);
    }
  });

  it("the money page asks for a casual round's own pot, which no group has, and for its other games, after they are read", () => {
    const src = readSource("src/components/money/GroupGames.tsx");
    const asks = src.indexOf("groupPotRows.length > 0 || roundPot?.potId || otherRoundPots.length > 0 ? await potsNowOverEighteen(");
    for (const read of ["const roundPot =", "const otherRoundPots ="]) {
      expect(src.indexOf(read), read).toBeGreaterThan(-1);
      expect(asks, read).toBeGreaterThan(src.indexOf(read));
    }
  });
});

describe("one writer of a round's holes", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const at = join(dir, f);
      if (statSync(at).isDirectory()) return f === "__tests__" ? [] : files(at);
      return /\.tsx?$/.test(f) ? [at.split("\\").join("/")] : [];
    });
  const WRITES_HOLES = /\bstage\.(?:update|updateMany|upsert)\(\{(?:(?!\}\);)[\s\S])*?data:\s*\{[^}]*\bholes\b/;

  it("only `roundHolesOn` gives a round new holes, for `changeRoundHoles` and a round's one save, so no door leaves its pots behind", () => {
    expect(files("src").filter((f) => WRITES_HOLES.test(readSource(f))).sort()).toEqual([
      // The same number saved again: no hole is added or taken away.
      "src/app/actions/tournament.ts",
      "src/lib/services/cup-lineup.ts",
    ]);
    expect(readSource("src/app/actions/tournament.ts").match(new RegExp(WRITES_HOLES.source, "g"))).toHaveLength(1);
    const lineup = readSource("src/lib/services/cup-lineup.ts");
    expect(lineup.match(new RegExp(WRITES_HOLES.source, "g"))).toHaveLength(1);
    expect(lineup.search(WRITES_HOLES)).toBeGreaterThan(lineup.indexOf("export async function roundHolesOn("));
    // Both doors hand it the round, and both pass on what it says of the pots.
    expect(lineup).toContain("return roundHolesOn(tx, eventId, stageId, holes, actor, null);");
    const save = readSource("src/app/actions/rounds.ts");
    expect(save).toContain("await roundHolesOn(tx, eventId, stageId, holes, actor, nineChosen)");
    expect(save).toContain("if (holesSaid) said.push(holesSaid);");
  });

  it("CONTROL: the sweep sees a second door", () => {
    expect(WRITES_HOLES.test('await prisma.stage.update({ where: { id }, data: { nine, holes: 18 } });')).toBe(true);
    expect(WRITES_HOLES.test('await prisma.stage.update({ where: { id }, data: { nine } });')).toBe(false);
  });
});
