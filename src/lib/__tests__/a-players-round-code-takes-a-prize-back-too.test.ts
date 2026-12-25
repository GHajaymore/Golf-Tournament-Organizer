import { beforeEach, describe, expect, it, vi } from "vitest";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, resultOnlyColumn } from "@/lib/domain/result-only";

/**
 * A RESULT CHANGED FROM A ROUND CODE, UNDER A PRIZE ALREADY GIVEN (S1 of the review of #1775, 13 Dec 2026). A closed round
 * takes nothing from a player, but a knockout decided in its Final has had its prizes given with the round before it never
 * closed. Ann was paid, Bea corrected a score on her phone, and the prize list went on saying Ann. By the rule every other
 * door holds (Rule 20.2e(2): the corrected score decides the prize), she is asked about again, and the player's score is
 * saved whatever happens to the prize. The same cards sent twice move nothing.
 *
 * And a result typed over a concession never takes it off here: it is the organizer's record (Golf Product Lead, 24 Dec 2026),
 * and the player is told so. In a cup it is stored beside the concession, as before. A HOLE is not a result: one tapped
 * before the concession and sent when the phone found a signal is kept, and the concession stands (Rule 3.2b(1)).
 *
 * The four doors of `actions/play.ts`, pressed over a database in memory.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
/** What somebody else does between a door's read of the match and its write. */
const race = vi.hoisted(() => ({ lands: null as (() => void) | null }));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => ({
  prisma: new Proxy(fake.prisma, {
    get: (db, model) =>
      model !== "match" || !race.lands
        ? Reflect.get(db, model)
        : new Proxy(Reflect.get(db, model), {
            get: (match, op) => {
              if (op !== "updateMany") return Reflect.get(match, op);
              race.lands?.();
              race.lands = null;
              return Reflect.get(match, op);
            },
          }),
  }),
}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => null }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => ({ eventId: "e", stageId: "s", playerId: "bea", playerName: "zz Bea" }), createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const P = await import("@/app/actions/play");
const { EVENT_BUSY_REFUSAL } = await import("@/lib/services/round-cards");

type Row = Record<string, unknown>;
const FOURS = new Array<number>(18).fill(4);
const card = (first: number) => [first, ...FOURS.slice(1)];
const holes = (word: string): Array<"A" | "B" | "H" | null> => [...word.padEnd(18, ".")].map((h) => (h === "." ? null : (h as "A" | "B" | "H")));
const only = (model: string) => (fake.db[model] as Row[])[0];
const prize = () => (fake.db.Prize as Row[]).map((p) => p.winnerId);
const lines = (action: string) => (fake.db.AuditLog ?? []).filter((l) => l.action === action).map((l) => `${l.actor}: ${l.detail}`);

beforeEach(() => {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.hooks.failing = "";
  fake.hooks.onLock = null;
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz event", dates: "6 June 2026", format: "match", course: "zz course", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", launchedAt: new Date("2026-06-01T00:00:00Z"), scoreEntryBy: "players", customPars: JSON.stringify(FOURS),
    customStrokeIndex: JSON.stringify(FOURS.map((_, i) => i + 1)),
  });
  for (const [i, id] of ["ann", "bea"].entries()) fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap: 0, seed: i + 1, email: `${id}@example.invalid` });
  // One a score decides, one measured on the course.
  fake.add("Prize", { eventId: "e", position: 1, category: "Winner", winnerId: "ann" });
  fake.add("Prize", { eventId: "e", position: 2, category: "Nearest the pin", winnerId: "ann" });
});
function medal() {
  fake.add("Stage", { id: "s", eventId: "e", position: 0, type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" });
  fake.add("Scorecard", { eventId: "e", stageId: "s", playerId: "bea", strokes: JSON.stringify(card(5)), status: "entered" });
}
/** Ann v Bea, Ann 3 up after sixteen with the holes given. */
function single(over: Row = {}, stage: Row = {}) {
  fake.add("Stage", { id: "s", eventId: "e", position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", ...stage });
  fake.add("Match", { id: "m", eventId: "e", stageId: "s", groupId: "", round: 1, playerAId: "ann", playerBId: "bea", holes: JSON.stringify(holes("AAAHHHHHHHHHHHHH")), ...over });
}

/** Each door: the round it writes, the same result sent again, and another. */
const DOORS: Array<[string, { set: () => void; again: () => Promise<{ ok: boolean; error?: string }>; moves: () => Promise<{ ok: boolean; error?: string }>; saved: () => unknown; to: unknown }]> = [
  ["a player's own card", {
    set: medal, again: () => P.savePlayCard(card(5)), moves: () => P.savePlayCard(card(3)), saved: () => JSON.parse(only("Scorecard").strokes as string)[0], to: 3,
  }],
  ["holes tapped, from a phone that says what it read", {
    set: () => single(), again: () => P.savePlayMatchHoles("m", holes("AAAHHHHHHHHHHHHH"), { readHoles: holes("AAAHHHHHHHHHHHHH") }),
    moves: () => P.savePlayMatchHoles("m", holes("BAAHHHHHHHHHHHHH"), { readHoles: holes("AAAHHHHHHHHHHHHH") }), saved: () => JSON.parse(only("Match").holes as string)[0], to: "B",
  }],
  ["holes tapped, from an older page", {
    set: () => single(), again: () => P.savePlayMatchHoles("m", holes("AAAHHHHHHHHHHHHH")), moves: () => P.savePlayMatchHoles("m", holes("BAAHHHHHHHHHHHHH")),
    saved: () => JSON.parse(only("Match").holes as string)[0], to: "B",
  }],
  ["a result and its margin", {
    set: () => single({ holes: JSON.stringify(marginToHoles("A", "3&2", 18)) }), again: () => P.savePlayMatchResult("m", "A", "3&2"), moves: () => P.savePlayMatchResult("m", "B", "2&1"),
    saved: () => JSON.parse(only("Match").holes as string).filter((h: string) => h === "B").length > 0, to: true,
  }],
  ["her card in a match kept on cards", {
    set: () => {
      single({}, { scoreInput: "cards" });
      fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "A", strokes: JSON.stringify(card(4)) });
      fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "B", strokes: JSON.stringify(card(5)) });
      only("Match").holes = JSON.stringify(holes("AHHHHHHHHHHHHHHHHH"));
    },
    again: () => P.savePlayMatchCard("m", card(5)), moves: () => P.savePlayMatchCard("m", card(3)), saved: () => JSON.parse(only("Match").holes as string)[0], to: "B",
  }],
];

describe("a score corrected from a round code takes back a prize given on the old result", () => {
  it.each(DOORS)("%s", async (_, d) => {
    d.set();
    expect(await d.again()).toMatchObject({ ok: true });
    expect(prize(), "the same again moves nothing").toEqual(["ann", "ann"]);
    expect(await d.moves()).toMatchObject({ ok: true });
    expect(d.saved()).toEqual(d.to);
    expect(prize(), "the winner is asked again; nearest the pin was measured and stays").toEqual([null, "ann"]);
    expect(lines("prize.confirm-again"), "by the player whose phone it was").toEqual(["zz Bea: Winner: ann, until a score was corrected. Confirm the winner again."]);
  });

  it.each(DOORS)("%s: the tournament is busy, so the score is saved, she is told so, and the Committee's record says the prize was not", async (_, d) => {
    d.set();
    // The prize's own lock, and no other: a card's save waits for the tournament on a lighter one (`a-busy-tournament-takes-no-card`).
    let waited = 0;
    fake.hooks.onLock = (sql) => {
      if (!/"Event".* FOR UPDATE$/.test(sql)) return;
      waited += 1;
      throw new Error("canceling statement due to lock timeout");
    };
    const answer = await d.moves();
    expect(answer.error, "never the event's refusal: her score is in").not.toBe(EVENT_BUSY_REFUSAL);
    expect(answer).toMatchObject({ ok: true });
    expect(waited, "CONTROL: the prize found the tournament busy, each time it tried").toBeGreaterThan(0);
    expect(d.saved()).toEqual(d.to);
    expect(prize()).toEqual(["ann", "ann"]);
    expect(lines("prize.confirm-again")).toEqual([
      "zz Bea: The result is saved, but the prizes given on the old one could not be taken back just now. Check Prizes and award them again.",
    ]);
  });
});

describe("a result typed over a concession from a round code", () => {
  const READ = holes("AAAHHHHHHHHHHHHH");
  const STANDS = "Not saved. The organizer recorded that zz bea conceded this match, so zz ann is the winner. Reload to see it. If that is wrong, tell the organizer.";
  it.each<[string, { concession?: string } | undefined]>([
    ["an older page, which says nothing of it", undefined],
    ["a page that drew it", { concession: "bea" }],
  ])("%s: the concession stands, what she typed is not written, and she is told why", async (_page, opts) => {
    single({ forfeitedBy: "bea" });
    const answer = await P.savePlayMatchResult("m", "A", "3&2", opts);
    expect(answer).toMatchObject({ ok: false, error: STANDS });
    expect(answer.changed, "this is what makes a phone ask").toBeUndefined();
    expect(only("Match")).toMatchObject({ forfeitedBy: "bea", holes: JSON.stringify(READ) });
  });
  it("the same result again, from a phone that says what it read: nothing is lost, so it is already there, and the concession stands over it", async () => {
    single({});
    expect(await P.savePlayMatchResult("m", "A", "3&2")).toMatchObject({ ok: true });
    const typed = { holes: only("Match").holes, resultOnly: only("Match").resultOnly };
    Object.assign(only("Match"), { forfeitedBy: "bea" });
    const again = () => P.savePlayMatchResult("m", "A", "3&2", { readHoles: marginToHoles("A", "3&2", 18) });
    expect(await again()).toMatchObject({ ok: true });
    expect(only("Match")).toMatchObject({ forfeitedBy: "bea", ...typed });
    Object.assign(only("Match"), { forfeitedBy: "", attestedBy: '["ann"]' });
    expect(await again()).toMatchObject({ ok: true });
    expect(only("Match").attestedBy, "CONTROL: nothing conceded, so it is already there and the signature stands").toBe('["ann"]');
  });
  // She was asked "Replace that?" until 24 Dec 2026. A player gets words only (Golf Product Lead, sheet r, section 3 rule 3, and
  // sheet s, 1d point 2): what stands is the organizer's record, and hers to raise with him, never to replace.
  it("the same result and a concession, both landed while hers was on its way: she is told who conceded, not asked, and not told it is there", async () => {
    const card = marginToHoles("A", "3&2", 18);
    single({});
    race.lands = () => void Object.assign(only("Match"), { holes: JSON.stringify(card), resultOnly: resultOnlyColumn(card, NO_NINES), forfeitedBy: "bea" });
    const answer = await P.savePlayMatchResult("m", "A", "3&2", { readHoles: READ });
    expect(answer).toMatchObject({
      ok: false,
      error: STANDS,
    });
    expect(answer.changed, "this is what makes a phone ask").toBeUndefined();
    expect(only("Match").forfeitedBy).toBe("bea");
  });
  it("a hole of her own that landed over a typed result and was taken off: naming both, the result goes back; naming one, she is asked", async () => {
    const typed = marginToHoles("A", "3&2", 18);
    const one = holes("B");
    single({ holes: JSON.stringify(one), resultOnly: resultOnlyColumn(typed, NO_NINES) });
    expect(await P.savePlayMatchResult("m", "A", "3&2", { startedFrom: [typed] })).toMatchObject({ ok: false, changed: { holes: one, result: false } });
    expect(only("Match").holes).toBe(JSON.stringify(one));
    expect(await P.savePlayMatchResult("m", "A", "3&2", { startedFrom: [typed, one] })).toMatchObject({ ok: true });
    expect(only("Match").holes).toBe(JSON.stringify(typed));
  });
  const TAPS: Array<[string, { readHoles: typeof READ } | undefined]> = [["from a phone that says what it read", { readHoles: READ }], ["from an older page", undefined]];
  it.each(TAPS)("a hole tapped before the concession and sent after it, %s: the hole is kept and the concession stands", async (_, opts) => {
    const settled = new Date("2026-06-06T15:00:00Z");
    single({ forfeitedBy: "bea", scoredAt: settled });
    expect(await P.savePlayMatchHoles("m", holes("BAAHHHHHHHHHHHHH"), opts)).toMatchObject({ ok: true });
    expect(only("Match")).toMatchObject({ forfeitedBy: "bea", scoredAt: settled, holes: JSON.stringify(holes("BAAHHHHHHHHHHHHH")) });
  });
  it.each(TAPS)("the match played out on the card, %s: the card is kept, and the concession still decides (Rule 3.2b)", async (_, opts) => {
    single({ forfeitedBy: "bea" });
    expect(await P.savePlayMatchHoles("m", holes("AAAHHHHHHHHHHHHHH"), opts)).toMatchObject({ ok: true });
    expect(only("Match")).toMatchObject({ holes: JSON.stringify(holes("AAAHHHHHHHHHHHHHH")), forfeitedBy: "bea" });
  });
  it("CONTROL: in a cup it is the organizer's to undo, and stands", async () => {
    single({ forfeitedBy: "bea" }, { type: "Team Session", lineupPublished: true });
    expect(await P.savePlayMatchResult("m", "A", "3&2")).toMatchObject({ ok: true });
    expect(only("Match").forfeitedBy).toBe("bea");
  });
});
