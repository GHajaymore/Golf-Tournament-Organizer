import { beforeEach, describe, expect, it, vi } from "vitest";
import { scoreOverConcession } from "@/lib/services/tapped-holes-write";
import { readSource } from "./source";

/**
 * A CONCESSION STANDS UNTIL THE CARD ITSELF IS WON (C1 of the results train's review, 14 Dec 2026).
 *
 * A concession is final (Rule 3.2b(1)). Bea conceded, the committee recorded it, and a hole or a stroke that had been
 * waiting on a phone took it off again, the match reading Live with nobody told. One door had been put right; the desk, a
 * stroke card, the signed-in player's older page and a file of holes had not. And a match level after eighteen is not won:
 * conceded on the 19th, it was undone by its own halved 18th.
 *
 * Every door, pressed over a database in memory. On paper, Ann v Bea, gross: after nine Ann is 3 up and Bea concedes.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const who = vi.hoisted(() => ({ role: "admin" }));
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
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getSession: async () =>
    who.role === "admin"
      ? { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" }
      : { userId: "b", name: "zz Bea", email: "bea@example.invalid", role: "player", viewRole: "player", eventId: "e", organizationId: "o" },
}));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => ({ eventId: "e", stageId: "s", playerId: "bea", playerName: "zz Bea" }), createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const T = await import("@/app/actions/tournament");
const P = await import("@/app/actions/play");
const { MATCH_CHANGED_ELSEWHERE } = await import("@/lib/domain/pending-card");

type Row = Record<string, unknown>;
type Holes = Array<"A" | "B" | "H" | null>;
const FOURS = new Array<number>(18).fill(4);
const holes = (word: string): Holes => [...word.padEnd(18, ".")].map((h) => (h === "." ? null : (h as "A" | "B" | "H")));
/** Bea's card beside Ann's eighteen fours that gives those holes: a five where Ann wins, a three where Bea does. */
const beaCard = (word: string) => holes(word).map((h) => (h === null ? null : h === "A" ? 5 : h === "B" ? 3 : 4));
const SETTLED = new Date("2026-06-06T15:00:00Z");
const NINE = "AAAHHHHHH";
/** Bea wins the 10th: one hole more, and a match still to be decided. */
const LATE = `${NINE}B`;
/** Ann three up after nine, then she wins two and three are halved: 5 up with four to play. */
const WON = `${NINE}AAHHH`;
/** Three each and the rest halved: level after eighteen. */
const LEVEL = "AAABBBHHHHHHHHHHHH";
const match = () => (fake.db.Match as Row[])[0];

function conceded(over: Row = {}, stage: Row = {}) {
  fake.add("Stage", { id: "s", eventId: "e", position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", ...stage });
  fake.add("Match", { id: "m", eventId: "e", stageId: "s", groupId: "", round: 1, playerAId: "ann", playerBId: "bea", holes: JSON.stringify(holes(NINE)), forfeitedBy: "bea", scoredAt: SETTLED, ...over });
  fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "A", strokes: JSON.stringify(FOURS) });
  fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "B", strokes: JSON.stringify(beaCard(NINE)) });
}
beforeEach(() => {
  who.role = "admin";
  race.lands = null;
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz event", dates: "6 June 2026", format: "match", course: "zz course", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", launchedAt: new Date("2026-06-01T00:00:00Z"), scoreEntryBy: "players", customPars: JSON.stringify(FOURS),
    customStrokeIndex: JSON.stringify(FOURS.map((_, i) => i + 1)),
  });
  for (const [i, id] of ["ann", "bea"].entries()) fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap: 0, seed: i + 1, email: `${id}@example.invalid` });
});

/** Every door that saves a hole or a stroke of a match, sending the card in `word`. */
const DOORS: Array<[string, (word: string) => Promise<{ ok: boolean; error?: string }>]> = [
  ["the desk's holes", (w) => T.saveMatchHoles("m", holes(w), [holes(NINE)])],
  ["the desk's stroke card", (w) => T.saveMatchScorecard("m", "B", beaCard(w), beaCard(NINE))],
  ["a file of holes", (w) => T.importScores("s", "hole-results", [{ aId: "ann", bId: "bea", holes: holes(w) }])],
  ["the player's app", (w) => ((who.role = "player"), T.keepMyMatchHoles("m", holes(w), holes(NINE)))],
  ["the player's app, an older page", (w) => ((who.role = "player"), T.keepMyMatchHoles("m", holes(w)))],
  ["a round code", (w) => P.savePlayMatchHoles("m", holes(w), { readHoles: holes(NINE) })],
  ["a round code, an older page", (w) => P.savePlayMatchHoles("m", holes(w))],
  ["a round code's stroke card", (w) => P.savePlayMatchCard("m", beaCard(w))],
];

describe.each(DOORS)("%s, over a concession", (_door, send) => {
  it("one hole more is kept on the card, and the concession stands with its day", async () => {
    conceded();
    expect(await send(LATE)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(LATE)), forfeitedBy: "bea", scoredAt: SETTLED });
  });
  it("level after eighteen is not won: the concession stands", async () => {
    conceded();
    expect(await send(LEVEL)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(LEVEL)), forfeitedBy: "bea", scoredAt: SETTLED });
  });
  it("a card that is won is the result, and the concession comes off", async () => {
    conceded();
    expect(await send(WON)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(WON)), forfeitedBy: "" });
    expect(+(match().scoredAt as Date), "scored now, not on the day of the concession").toBeGreaterThan(+SETTLED);
  });
  it("CONTROL: with nothing conceded, a match under way has no day it was scored", async () => {
    conceded({ forfeitedBy: "" });
    expect(await send(LATE)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ forfeitedBy: "", scoredAt: null });
  });
});

it("in a cup the concession is the organizer's, and a won card does not take it off", async () => {
  conceded({}, { type: "Team Session", lineupPublished: true });
  expect(await T.saveMatchHoles("m", holes(WON), [holes(NINE)])).toMatchObject({ ok: true });
  expect(match()).toMatchObject({ holes: JSON.stringify(holes(WON)), forfeitedBy: "bea" });
});

describe("a concession recorded while a score was on its way", () => {
  const lands = () => void Object.assign(match(), { forfeitedBy: "bea", scoredAt: SETTLED });
  it("a stroke card reads it and leaves it standing", async () => {
    conceded({ forfeitedBy: "" });
    race.lands = lands;
    expect(await T.saveMatchScorecard("m", "B", beaCard(LATE), beaCard(NINE))).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(LATE)), forfeitedBy: "bea", scoredAt: SETTLED });
  });
  it("the desk is told the match changed, and nothing is written", async () => {
    conceded({ forfeitedBy: "" });
    race.lands = lands;
    expect(await T.saveMatchHoles("m", holes(LATE), [holes(NINE)])).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(NINE)), forfeitedBy: "bea" });
  });
  it("an older page on a phone is told so too", async () => {
    conceded({ forfeitedBy: "" });
    race.lands = lands;
    expect(await P.savePlayMatchHoles("m", holes(LATE))).toEqual({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(NINE)), forfeitedBy: "bea" });
  });
});

describe("Undo concession", () => {
  it("after nine holes: the holes stay, and the day and a sign-off that were the concession's go", async () => {
    conceded({ scoreStatus: "confirmed", confirmedBy: "zz Sec" });
    expect(await T.forfeitMatch("m", "")).toEqual({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(NINE)), forfeitedBy: "", scoreStatus: "pending", confirmedBy: "", scoredAt: null });
  });
  it("CONTROL: on a card played to its end, the sign-off stays with the card", async () => {
    conceded({ holes: JSON.stringify(holes(LEVEL)), scoreStatus: "confirmed", confirmedBy: "zz Sec" });
    expect(await T.forfeitMatch("m", "")).toEqual({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(LEVEL)), forfeitedBy: "", scoreStatus: "confirmed", confirmedBy: "zz Sec", scoredAt: SETTLED });
  });
});

describe("the one rule", () => {
  const off = { forfeitedBy: "" };
  it("is counted in the order the holes were played", () => {
    // Off the 10th, Ann wins the 10th to the 18th: 9 up with nine to play is not won; one more hole, the 1st, and it is.
    const back = holes(".........AAAAAAAAA");
    expect(scoreOverConcession({ holes: back, startHole: 10, forfeitedBy: "bea", also: off })).toEqual({});
    expect(scoreOverConcession({ holes: ["A", ...back.slice(1)], startHole: 10, forfeitedBy: "bea", also: off })).toMatchObject(off);
  });

  /**
   * ONLY A TYPED RESULT SPREADS `clearsConcession` INTO ITS WRITE. A door that saves holes or strokes and does so has gone
   * round the rule, whatever it is called. Three doors write a result; anything else fails here by name.
   */
  it("no other door takes a concession off by itself", () => {
    const spreads = (file: string) => {
      const src = readSource(file).replace(/\r\n/g, "\n");
      return [...src.matchAll(/\.\.\.(?:\(\s*await clearsConcession\(|concession\b)/g)].map((m) => {
        const before = src.slice(0, m.index);
        return [...before.matchAll(/\n(?:export )?(?:async )?function (\w+)/g)].pop()?.[1];
      });
    };
    expect(spreads("src/app/actions/play.ts")).toEqual(["savePlayMatchResult"]);
    expect(spreads("src/app/actions/tournament.ts")).toEqual(["applyMatchResult", "importScores"]);
    for (const file of ["src/lib/services/match-from-cards.ts", "src/lib/services/tapped-holes-write.ts", "src/app/actions/courses.ts", "src/lib/services/corrected-card.ts", "src/lib/services/match-played-at.ts"]) expect(spreads(file), file).toEqual([]);
  });
});
