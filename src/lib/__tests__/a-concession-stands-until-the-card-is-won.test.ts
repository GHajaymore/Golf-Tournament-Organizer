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
/** How often a page was told to draw itself again: what brings a screen the club's holes and the line about them, together. */
const pages = vi.hoisted(() => ({ drawnAgain: 0 }));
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
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => void (pages.drawnAgain += 1), revalidateTag: () => {} }));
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
const beneath = () => concessionUnder(match() as { holes: string; forfeitedBy: string; under: string });
/** What the history says of the concession, in order. */
const history = () => ((fake.db.AuditLog ?? []) as Row[]).filter((l) => String(l.action).startsWith("match.concession")).map((l) => `${l.action}: ${l.detail}`);
const ASIDE = "match.concession.beneath: Conceded by bea. The scores now make ann the winner, 5&4, so the scores decide. The concession is kept";
const AGAIN = "match.concession.again: Conceded by bea. The scores no longer make a winner, so the concession decides the match again";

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
  it("a card that is won is the result, and the concession comes off, on the record once", async () => {
    conceded();
    expect(await send(WON)).toMatchObject({ ok: true });
    expect(history()).toEqual([ASIDE]);
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(WON)), forfeitedBy: "" });
    expect(+(match().scoredAt as Date), "scored now, not on the day of the concession").toBeGreaterThan(+SETTLED);
  });
  it("CONTROL: with nothing conceded, a match under way has no day it was scored", async () => {
    conceded({ forfeitedBy: "" });
    expect(await send(LATE)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ forfeitedBy: "", scoredAt: null });
  });
});

/**
 * THE LINE ABOUT A CONCESSION IS SHOWN WITH THE HOLES IT WAS SENT WITH (`concessionLineHolds`), so a screen whose save is taken must be
 * sent both again. Also where the club held the card already, the first answer having been lost: there is nothing to write, and the
 * page is as old as before.
 */
describe.each([
  ...DOORS.filter(([door]) => !/older page|a file/.test(door)),
  ["the desk's holes, in their order", (w) => T.saveMatchHoles("m", holes(w), [holes(NINE)], undefined, undefined, { p: "zzpage0001", seen: 0, n: new Array<number>(18).fill(1) })],
] as typeof DOORS)("%s, taken", (_door, send) => {
  it("draws the page again, and so does the same save sent again", async () => {
    conceded();
    for (const time of ["taken", "sent again, its answer lost"]) {
      pages.drawnAgain = 0;
      expect(await send(WON), time).toMatchObject({ ok: true });
      expect(match(), time).toMatchObject({ holes: JSON.stringify(holes(WON)), forfeitedBy: "" });
      expect(pages.drawnAgain, time).toBeGreaterThan(0);
    }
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
  const shown = { card: holes(WON), forfeitedBy: "" };
  const won = async (over?: Row, stage?: Row) => {
    conceded(over, stage);
    expect(await T.saveMatchHoles("m", holes(WON), [holes(NINE)])).toMatchObject({ ok: true });
    expect([match().forfeitedBy, beneath()], "CONTROL: set aside, and kept").toEqual(["", "bea"]);
  };
  const putRight = () => T.saveMatchHoles("m", holes(RIGHT), [holes(WON)]);

  it("the history has one line when it is set aside and one when it comes back", async () => {
    await won();
    expect(history()).toEqual([ASIDE]);
    expect(await T.saveMatchHoles("m", holes(`${WON}H`), [holes(WON)]), "another score, on a card still won").toMatchObject({ ok: true });
    expect(history()).toEqual([ASIDE]);
    expect(await T.saveMatchHoles("m", holes(RIGHT), [holes(`${WON}H`)])).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ forfeitedBy: "bea", scoreStatus: "pending" });
    expect(history()).toEqual([ASIDE, AGAIN]);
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

  it.each([
    ["signed in", () => ((who.role = "player"), T.confirmMatch("m", shown))],
    ["by round code", () => P.confirmPlayMatch("m", shown)],
  ] as [string, () => Promise<unknown>][])("one signature of the two this club asks for, %s, does not approve it: it is still kept", async (_door, sign) => {
    Object.assign((fake.db.Event as Row[])[0], { scoreApproval: "players", attestBy: "all" });
    await won({}, { endCheck: "on" });
    expect(await sign(), "CONTROL: signed, and one still to sign").toMatchObject({ ok: true, status: "pending", outstanding: 1 });
    expect([match().scoreStatus, match().attestedBy, beneath()]).toEqual(["pending", JSON.stringify(["bea"]), "bea"]);
    who.role = "admin";
    expect(await putRight()).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(RIGHT)), forfeitedBy: "bea" });
  });

  it("a dispute by round code approves nothing either: it is still kept", async () => {
    await won({}, { endCheck: "on" });
    expect(await P.disputePlayMatch("m", shown)).toMatchObject({ ok: true, status: "disputed" });
    expect([match().scoreStatus, beneath()]).toEqual(["disputed", "bea"]);
    expect(await T.reopenMatch("m")).toEqual({ ok: true });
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

  /** The day after, where players approve, the clock has approved it; an hour after, nobody has. */
  const HOURS: [number, string][] = [[1, "bea"], [25, ""]];
  const settledHoursAgo = (hours: number) => void (match().scoredAt = new Date(Date.now() - hours * 60 * 60 * 1000));

  it.each(HOURS)("on stroke cards, %i hours on, a score put right leaves the concession of: '%s'", async (hours, conceder) => {
    Object.assign((fake.db.Event as Row[])[0], { scoreApproval: "players" });
    conceded();
    expect(await T.saveMatchScorecard("m", "B", beaCard(WON), beaCard(NINE))).toMatchObject({ ok: true });
    expect(beneath(), "CONTROL: set aside, and kept").toBe("bea");
    settledHoursAgo(hours);
    expect(await T.saveMatchScorecard("m", "B", beaCard(RIGHT), beaCard(WON))).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(RIGHT)), forfeitedBy: conceder });
    if (hours > 24) expect(match().scoredAt, "nobody's result has a day").toBeNull();
  });

  it.each(HOURS)("holes entered at the desk, conceded, and kept under a stroke card that wins: %i hours on, taken off, they come back with the concession of: '%s'", async (hours, conceder) => {
    Object.assign((fake.db.Event as Row[])[0], { scoreApproval: "players" });
    conceded();
    const none: (number | null)[] = new Array<null>(18).fill(null);
    // Bea has no card, so the nine holes are somebody's entry and not the cards' own.
    (fake.db.MatchScorecard as Row[])[1].strokes = JSON.stringify(none);
    expect(await T.saveMatchScorecard("m", "B", beaCard(WON), none, undefined, [holes(NINE)])).toMatchObject({ ok: true });
    expect([match().holes, match().forfeitedBy, beneath()], "CONTROL: the card wins, and both are kept").toEqual([JSON.stringify(holes(WON)), "", "bea"]);
    settledHoursAgo(hours);
    expect(await T.saveMatchScorecard("m", "B", none, beaCard(WON), undefined, [holes(WON)])).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(NINE)), forfeitedBy: conceder });
    expect(beneath()).toBe("");
    expect(history(), "the entry came back with the concession, or without it").toEqual(conceder ? [ASIDE, AGAIN] : [ASIDE]);
  });

  it("Undo concession ends it, says whose it was, and moves nothing of the result", async () => {
    await won();
    const { holes: card, scoredAt, scoreStatus } = match();
    expect(await T.forfeitMatch("m", "")).toEqual({ ok: true });
    expect(match()).toMatchObject({ holes: card, scoredAt, scoreStatus, forfeitedBy: "", under: "" });
    const last = (fake.db.AuditLog as Row[]).at(-1);
    expect(`${last?.action}: ${last?.detail}`).toBe("match.forfeit.undo: Forfeit removed (was bea)");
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

/**
 * A SHOTGUN START, off the round's own tee sheet. A match is won by more holes than are left to PLAY (Rule 3.2a(3)): off the 10th, 10 to 18
 * and then 1 to 9. By hand: Ann wins the first two holes played and thirteen are halved, 2 up with three to play, and Bea concedes. The
 * sixteenth played is the 7th; off the 1st, the control, it is the 16th. Ann's, she is 3 up with two to play, 3&2. Bea's, Ann is 1 up with
 * two to play, not won.
 */
describe.each([
  { off: "the 10th", startHole: 10, before: "HHHHHH...AAHHHHHHH", wins: "HHHHHHA..AAHHHHHHH", right: "HHHHHHB..AAHHHHHHH" },
  { off: "the 1st, the control", startHole: 1, before: "AAHHHHHHHHHHHHH", wins: "AAHHHHHHHHHHHHHA", right: "AAHHHHHHHHHHHHHB" },
])("a match that went off $off", ({ startHole, before, wins, right }) => {
  it.each([
    ["at the desk", (w, read) => T.saveMatchHoles("m", holes(w), [holes(read)])],
    ["by round code", (w, read) => P.savePlayMatchHoles("m", holes(w), { readHoles: holes(read) })],
  ] as [string, (w: string, read: string) => Promise<{ ok: boolean; error?: string }>][])("%s: won 3&2 the concession is kept beneath, and put right it decides again", async (_door, send) => {
    const teeSheet = JSON.stringify({ groups: [{ name: "zz 1", startHole, time: "09:00", playerIds: ["ann", "bea"] }] });
    conceded({ holes: JSON.stringify(holes(before)) }, { teeSheet });
    fake.db.MatchScorecard = [];
    expect(await send(wins, before)).toMatchObject({ ok: true });
    expect([match().holes, match().forfeitedBy, beneath()]).toEqual([JSON.stringify(holes(wins)), "", "bea"]);
    expect(history()).toEqual([ASIDE.replace("5&4", "3&2")]);
    expect(await send(right, wins)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(right)), forfeitedBy: "bea", under: "" });
    expect(history()).toEqual([ASIDE.replace("5&4", "3&2"), AGAIN]);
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
