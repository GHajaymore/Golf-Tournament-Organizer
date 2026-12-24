import { beforeEach, describe, expect, it, vi } from "vitest";
import { scoreRefusalWords } from "@/lib/domain/score-refusal";

/**
 * A CARD SAVED WHILE THE TOURNAMENT IS BUSY (19 Dec 2026).
 *
 * A match's card and what becomes of its match are one write, which first waits for whoever is changing the draw or the sides. When
 * that wait ran out, the player read the database's own words ("canceling statement due to lock timeout"). Now nothing is stored, the
 * one plain sentence is said, and the same score sent again when the tournament is free is taken: a phone keeps it until then.
 *
 * Every door of a match's card, pressed over a database in memory.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const who = vi.hoisted(() => ({ role: "admin" }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getSession: async () =>
    who.role === "admin"
      ? { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" }
      : { userId: "b", name: "zz Bea", email: "bea@example.invalid", role: "player", viewRole: "player", eventId: "e", organizationId: "o" },
}));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => ({ eventId: "e", stageId: "s", playerId: "bea", playerName: "zz Bea" }), createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
/** What the freeze of the round's handicaps fails with, after the card is in; nothing where it is "". */
const freeze = vi.hoisted(() => ({ fault: "" }));
vi.mock("@/lib/services/round-handicap", async (orig) => {
  const real = await orig<typeof import("@/lib/services/round-handicap")>();
  const freezeRoundHandicaps: typeof real.freezeRoundHandicaps = async (...of) => {
    if (freeze.fault !== "") throw new Error(freeze.fault);
    return real.freezeRoundHandicaps(...of);
  };
  return { ...real, freezeRoundHandicaps };
});

const T = await import("@/app/actions/tournament");
const P = await import("@/app/actions/play");
const { EVENT_BUSY_REFUSAL } = await import("@/lib/services/round-cards");

type Row = Record<string, unknown>;
const FOURS = new Array<number>(18).fill(4);
const card = (first: number) => [first, ...FOURS.slice(1)];
/** Bea, or her ball, as the club holds it: a five on the 1st. What she sends is a three. */
const WAS = card(5);
const NOW = card(3);

beforeEach(() => {
  who.role = "admin";
  freeze.fault = "";
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.hooks.failing = "";
  fake.hooks.onLock = null;
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz event", dates: "6 June 2026", format: "match", course: "zz course", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", launchedAt: new Date("2026-06-01T00:00:00Z"), scoreEntryBy: "players", customPars: JSON.stringify(FOURS),
    customStrokeIndex: JSON.stringify(FOURS.map((_, i) => i + 1)),
  });
  for (const [i, id] of ["ann", "bea", "cat", "dee"].entries()) fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap: 0, seed: i + 1, email: `${id}@example.invalid` });
});
/** Ann v Bea, each on her own card. */
function single() {
  fake.add("Stage", { id: "s", eventId: "e", position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", scoreInput: "cards" });
  fake.add("Match", { id: "m", eventId: "e", stageId: "s", groupId: "", round: 1, playerAId: "ann", playerBId: "bea" });
  fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "A", strokes: JSON.stringify(FOURS) });
  fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "B", strokes: JSON.stringify(WAS) });
}
/** Ann and Cat v Bea and Dee, every ball on its own card. */
function sides() {
  fake.add("Stage", { id: "s", eventId: "e", position: 0, type: "Round Robin", format: "Four-Ball", scoringBasis: "gross" });
  for (const [id, pair] of [["a", ["ann", "cat"]], ["b", ["bea", "dee"]]] as const) {
    fake.add("Team", { id, eventId: "e", stageId: "s", name: `zz side ${id}` });
    for (const [position, playerId] of pair.entries()) fake.add("TeamMember", { teamId: id, playerId, position });
  }
  fake.add("Match", { id: "m", eventId: "e", stageId: "s", groupId: "", round: 1, playerAId: "", playerBId: "", teamAId: "a", teamBId: "b" });
  for (const [teamId, playerId] of [["a", "ann"], ["a", "cat"], ["b", "bea"], ["b", "dee"]]) fake.add("TeamScorecard", { eventId: "e", stageId: "s", matchId: "m", teamId, playerId, strokes: JSON.stringify(playerId === "bea" ? WAS : FOURS) });
}
const hers = () => (fake.db.MatchScorecard ?? []).find((c) => c.slot === "B") ?? (fake.db.TeamScorecard ?? []).find((c) => c.playerId === "bea");
const player = <R>(press: () => R): R => ((who.role = "player"), press());

const DOORS: Array<[string, () => void, () => Promise<{ ok: boolean; error?: string }>]> = [
  ["a round code, her own ball", single, () => P.savePlayMatchCard("m", NOW, { read: WAS })],
  ["a round code, an older page", single, () => P.savePlayMatchCard("m", NOW)],
  ["a round code, her ball in a four-ball", sides, () => P.savePlayMatchCard("m", NOW, { read: WAS })],
  ["a round code, her ball in a four-ball, an older page", sides, () => P.savePlayMatchCard("m", NOW)],
  ["her own phone", single, () => player(() => T.keepMyMatchCard("m", NOW, WAS))],
  ["her own phone, her ball in a four-ball", sides, () => player(() => T.keepMyMatchCard("m", NOW, WAS))],
  ["the desk's match card", single, () => T.saveMatchScorecard("m", "B", NOW, WAS)],
  ["the desk's side card", sides, () => T.saveTeamScorecard("b", "bea", "m", NOW, undefined, WAS)],
  ["the desk's side card, an older page", sides, () => T.saveTeamScorecard("b", "bea", "m", NOW)],
];

describe("a card saved while the tournament is busy", () => {
  it.each(DOORS)("%s: nothing is stored, she is told so in plain words, and the same score sent again is taken", async (_, set, send) => {
    set();
    const asked: string[] = [];
    fake.hooks.onLock = (sql) => {
      asked.push(sql);
      throw new Error("canceling statement due to lock timeout");
    };
    const before = JSON.stringify(fake.db);
    // Only for now (`RefusalMarks.wait`): a copy whose card is on no screen goes again, and is not put away as not saved.
    expect(await send()).toMatchObject({ ok: false, error: EVENT_BUSY_REFUSAL, wait: "moment" });
    expect(JSON.stringify(fake.db), "something was stored").toBe(before);
    expect(asked, "CONTROL: it was the card's own wait that ran out").toEqual([expect.stringMatching(/"Event".* FOR KEY SHARE$/)]);

    fake.hooks.onLock = null;
    expect(await send()).toMatchObject({ ok: true });
    expect(JSON.parse(hers()!.strokes as string)[0]).toBe(3);
    expect(JSON.parse((fake.db.Match as Row[])[0].holes as string)[0], "and the match is worked from it").toBe("B");
  });

  it.each(DOORS)("%s: the card is in and only what follows it could wait no longer: the match is worked, and she is not told the database's words", async (_, set, send) => {
    set();
    freeze.fault = "canceling statement due to lock timeout";
    expect(await send()).toMatchObject({ ok: true });
    expect(JSON.parse(hers()!.strokes as string)[0]).toBe(3);
    expect(JSON.parse((fake.db.Match as Row[])[0].holes as string)[0], "the card is in, and its match was not worked").toBe("B");
  });

  it.each(DOORS.filter(([door]) => door.startsWith("the desk's")))("CONTROL: %s: another fault after the card is in is thrown", async (_, set, send) => {
    set();
    freeze.fault = "zz another fault";
    await expect(send()).rejects.toThrow("zz another fault");
  });

  it("what followed the card ran out of time: it is in the log, though nobody is told", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      single();
      freeze.fault = "zz P2028 the transaction ran out of time";
      expect(await T.saveMatchScorecard("m", "B", NOW, WAS)).toMatchObject({ ok: true });
      expect(logged.mock.calls.flat().join(" "), "let go, and nobody can find it").toContain("zz P2028");
    } finally {
      logged.mockRestore();
    }
  });

  it("a fault of another kind is not called busy", async () => {
    single();
    fake.hooks.onLock = () => {
      throw new Error("zz another fault");
    };
    await expect(T.saveMatchScorecard("m", "B", NOW, WAS)).rejects.toThrow("zz another fault");
  });

  it("the phone says those words beside the hole, as it says any refusal", () => {
    expect(scoreRefusalWords(new Error(EVENT_BUSY_REFUSAL))).toBe(EVENT_BUSY_REFUSAL);
  });
});
