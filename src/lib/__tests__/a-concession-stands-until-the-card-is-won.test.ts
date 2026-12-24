import { beforeEach, describe, expect, it, vi } from "vitest";
import { scoreOverConcession } from "@/lib/domain/concession-kept";
import { concessionUnder } from "@/lib/domain/entry-under";
import { readSource } from "./source";

/**
 * A CONCESSION STANDS UNTIL THE CARD ITSELF IS WON (C1 of the results train's review, 14 Dec 2026).
 *
 * A concession is final (Rule 3.2b(1)). Bea conceded, the committee recorded it, and a hole or a stroke that had been
 * waiting on a phone took it off again, the match reading Live with nobody told. One door had been put right; the desk, a
 * stroke card, the signed-in player's older page and a file of holes had not. And a match level after eighteen is not won:
 * conceded on the 19th, it was undone by its own halved 18th.
 *
 * Since 24 Dec 2026 the concession a won card sets aside is kept beneath it: `a-concession-is-not-lost-to-one-score.audit.test.ts`.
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

/**
 * WHAT KEEPS ONE BENEATH A WON CARD, AND WHAT ENDS IT (24 Dec 2026). Bea conceded three down after nine; a score made Ann 5 up with 4 to
 * play, 5&4. With the 11th halved in its place Ann is 4 up with 7 to play: not won, and Bea's concession decides.
 */
describe("a concession kept beneath a won card", () => {
  const RIGHT = `${NINE}AH`;
  const beneath = () => concessionUnder(match() as { holes: string; forfeitedBy: string; under: string });
  const history = () => ((fake.db.AuditLog ?? []) as Row[]).filter((l) => String(l.action).startsWith("match.")).map((l) => `${l.action}: ${l.detail}`);
  const shown = { card: holes(WON), forfeitedBy: "" };
  const won = async (over?: Row) => {
    conceded(over);
    expect(await T.saveMatchHoles("m", holes(WON), [holes(NINE)])).toMatchObject({ ok: true });
    expect([match().forfeitedBy, beneath()], "CONTROL: set aside, and kept").toEqual(["", "bea"]);
  };
  const putRight = () => T.saveMatchHoles("m", holes(RIGHT), [holes(WON)]);

  it("the history has one line when it is set aside and one when it comes back", async () => {
    await won();
    const aside = "match.concession.beneath: Conceded by bea. The scores now make ann the winner, 5&4, so the scores decide. The concession is kept";
    expect(history()).toEqual([aside]);
    expect(await T.saveMatchHoles("m", holes(`${WON}H`), [holes(WON)]), "another score, on a card still won").toMatchObject({ ok: true });
    expect(history()).toEqual([aside]);
    expect(await T.saveMatchHoles("m", holes(RIGHT), [holes(`${WON}H`)])).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ forfeitedBy: "bea", scoreStatus: "pending" });
    expect(history()).toEqual([aside, "match.concession.again: Conceded by bea. The scores no longer make a winner, so the concession decides the match again"]);
  });

  it("a dispute approves nothing, and nor does putting the match back to be scored again: it is still kept", async () => {
    await won();
    expect(await T.disputeMatch("m", shown)).toEqual({ ok: true });
    expect([match().scoreStatus, beneath()]).toEqual(["disputed", "bea"]);
    expect(await T.reopenMatch("m")).toEqual({ ok: true });
    expect(beneath()).toBe("bea");
    expect(await putRight()).toMatchObject({ ok: true });
    expect(match().forfeitedBy).toBe("bea");
  });

  it("approved by the committee, it has ended, whatever is put right after", async () => {
    await won();
    expect(await T.confirmMatch("m", shown)).toMatchObject({ ok: true });
    expect(await T.reopenMatch("m")).toEqual({ ok: true });
    expect(await putRight()).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(RIGHT)), forfeitedBy: "", scoredAt: null });
  });

  it("approved by the clock, where players approve, it has ended too, by whichever press comes next", async () => {
    for (const next of ["a score", "a reopening", "a dispute"]) {
      fake.db.Match = [];
      fake.db.MatchScorecard = [];
      Object.assign((fake.db.Event as Row[])[0], { scoreApproval: "players" });
      await won();
      match().scoredAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
      if (next === "a reopening") expect(await T.reopenMatch("m")).toEqual({ ok: true });
      if (next === "a dispute") expect(await T.disputeMatch("m", shown)).toEqual({ ok: true });
      expect(await putRight(), next).toMatchObject({ ok: true });
      expect(match(), next).toMatchObject({ holes: JSON.stringify(holes(RIGHT)), forfeitedBy: "", scoredAt: null });
      fake.db.Stage = [];
    }
  });

  it("Undo concession ends it, says whose it was, and moves nothing of the result", async () => {
    await won();
    const { holes: card, scoredAt, scoreStatus } = match();
    expect(await T.forfeitMatch("m", "")).toEqual({ ok: true });
    expect(match()).toMatchObject({ holes: card, scoredAt, scoreStatus, forfeitedBy: "", under: "" });
    expect(history().at(-1)).toBe("match.forfeit.undo: Forfeit removed (was bea)");
    expect(await putRight()).toMatchObject({ ok: true });
    expect(match().forfeitedBy).toBe("");
  });

  it("a hole tapped on a page that read it before Undo does not bring it back", async () => {
    await won();
    // Undo lands between that save's read of the match and its write: only what is kept beneath has changed.
    race.lands = () => void Object.assign(match(), { under: "" });
    expect(await P.savePlayMatchHoles("m", holes(RIGHT), { readHoles: holes(WON) })).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(RIGHT)), forfeitedBy: "" });
  });
});

describe("the one rule", () => {
  const over = (card: Holes) =>
    scoreOverConcession({ row: { holes: "[]", forfeitedBy: "bea", absentSide: "", under: "" }, holes: card, startHole: 10, entryUnder: "", cup: false, approved: false, now: SETTLED });
  it("is counted in the order the holes were played", () => {
    // Off the 10th, Ann wins the 10th to the 18th: 9 up with nine to play is not won; one more hole, the 1st, and it is.
    const back = holes(".........AAAAAAAAA");
    expect(over(back)).toEqual({ under: "" });
    expect(over(["A", ...back.slice(1)])).toMatchObject({ forfeitedBy: "", scoredAt: SETTLED });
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
