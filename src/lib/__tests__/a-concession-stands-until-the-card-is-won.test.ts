import { readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { scoreOverConcession } from "@/lib/domain/concession-kept";
import { concessionUnder } from "@/lib/domain/entry-under";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A CONCESSION STANDS UNTIL THE COMMITTEE WINS THE CARD OVER IT (C1 of the results train's review, 14 Dec 2026; who may, 24 Dec 2026).
 *
 * A concession is final (Rule 3.2b(1)). Bea conceded, the committee recorded it, and a hole or a stroke that had been
 * waiting on a phone took it off again, the match reading Live with nobody told. One door had been put right; the desk, a
 * stroke card, the signed-in player's older page and a file of holes had not. And a match level after eighteen is not won:
 * conceded on the 19th, it was undone by its own halved 18th.
 *
 * Since 24 Dec 2026 the concession a won card sets aside is kept beneath it: `a-concession-is-not-lost-to-one-score.audit.test.ts`. And
 * only the committee's card does that, from a screen that drew the concession. A player's, a file's, or one from a page that did not
 * draw it is kept on the match, and the concession decides (Golf's ruling, 24 Dec 2026; `domain/concession-stands.ts` owns who).
 *
 * Every door, pressed over a database in memory. On paper, Ann v Bea, gross: after nine Ann is 3 up and Bea concedes.
 *
 * AND A SWEEP, for the door nobody has thought of yet ("the one rule", below). It reads every file of the app and the library, and
 * holds what it finds to a table. WHAT IT STILL DOES NOT SEE: a value that is not written out (`forfeitedBy: nobody`, or one a call
 * answers) outside a write's own `data:`, `update:` or `create:`; the name alone (`{ forfeitedBy }`) outside those; a key held in a variable
 * (`[column]: ""`: the name is not on the line; `["forfeitedBy"]: ""` is seen); a helper brought in under another name by anything but an
 * `as`, or a `{ helper: other }` taken straight from an `import()` or a `require()`; an object built
 * somewhere else and laid over the row without the column's name; a statement that puts the column's name together; a write that
 * takes the place of one on the table, the count being the same; and a writer that is not in `src/app` or `src/lib` (a script, the
 * seed). The rows of the real doors are `a-concession-and-a-typed-result-meet.audit.test.ts`, and it covers the doors it lists.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const who = vi.hoisted(() => ({ role: "admin" }));
/** How often a page was told to draw itself again: what brings a screen the club's holes and the line about them, together. */
const pages = vi.hoisted(() => ({ drawnAgain: 0 }));
/** What somebody else does between a door's read of the match and its write. */
const race = vi.hoisted(() => ({ lands: null as (() => void) | null }));
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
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
/** Bea wins the next seven after Ann's three: 4 up with two to play. The side that conceded has won the card. */
const BEA_WON = `${NINE}BBBBBBB`;
/** Three each and the rest halved: level after eighteen. */
const LEVEL = "AAABBBHHHHHHHHHHHH";
const match = () => (fake.db.Match as Row[])[0];
const beneath = () => concessionUnder(match() as { holes: string; forfeitedBy: string; under: string });
/** What the history says of the concession, in order. */
const history = () => ((fake.db.AuditLog ?? []) as Row[]).filter((l) => String(l.action).startsWith("match.concession")).map((l) => `${l.action}: ${l.detail}`);
const ASIDE = "match.concession.beneath: Conceded by bea. The scores now make ann the winner, 5&4, so the scores decide. The concession is kept";
const STANDS = "match.concession.stands: The card has bea winning, 4&2. The match had been conceded by bea, so ann is still the winner";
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

type Door = [string, (word: string) => Promise<{ ok: boolean; error?: string; problems?: string[] }>];
/** The desk's two doors, sending the card in `word` from a page that drew `drew`: Bea's concession, unless it says otherwise. */
const deskHoles = (w: string, drew: unknown = "bea") => T.saveMatchHoles("m", holes(w), [holes(NINE)], undefined, undefined, drew);
const deskCard = (w: string, drew: unknown = "bea") => T.saveMatchScorecard("m", "B", beaCard(w), beaCard(NINE), undefined, undefined, undefined, drew);
/** Every door that saves a hole or a stroke of a match. The committee's, from a screen that showed the concession. */
const COMMITTEE: Door[] = [
  ["the desk's holes", (w) => deskHoles(w)],
  ["the desk's stroke card", (w) => deskCard(w)],
];
const A_FILE: Door = ["a file of holes", (w) => T.importScores("s", "hole-results", [{ aId: "ann", bId: "bea", holes: holes(w) }])];
/** And everybody else's: no card of theirs sets one aside, whatever their page had drawn. */
const ANYBODY_ELSE: Door[] = [
  ["the desk's holes, the page not showing it", (w) => deskHoles(w, "")],
  ["the desk's holes, an older page", (w) => T.saveMatchHoles("m", holes(w), [holes(NINE)])],
  ["the desk's holes, the page showing Ann's", (w) => deskHoles(w, "ann")],
  ["the desk's holes, the page showing Bea as not there", (w) => deskHoles(w, "absent:bea")],
  ["the desk's stroke card, the page not showing it", (w) => deskCard(w, "")],
  ["a player at the desk's own door, the page showing it", (w) => ((who.role = "player"), deskHoles(w))],
  ["a player's stroke card at the desk's own door, the page showing it", (w) => ((who.role = "player"), deskCard(w))],
  ["the player's app", (w) => ((who.role = "player"), T.keepMyMatchHoles("m", holes(w), holes(NINE)))],
  ["the player's app, an older page", (w) => ((who.role = "player"), T.keepMyMatchHoles("m", holes(w)))],
  ["a round code", (w) => P.savePlayMatchHoles("m", holes(w), { readHoles: holes(NINE) })],
  ["a round code, an older page", (w) => P.savePlayMatchHoles("m", holes(w))],
  ["a round code's stroke card", (w) => P.savePlayMatchCard("m", beaCard(w))],
];

const DOORS = [...COMMITTEE, A_FILE, ...ANYBODY_ELSE];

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
  it("CONTROL: with nothing conceded, a match under way has no day it was scored", async () => {
    conceded({ forfeitedBy: "" });
    expect(await send(LATE)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ forfeitedBy: "", scoredAt: null });
  });
});

describe.each(COMMITTEE)("%s, from a screen that showed the concession", (_door, send) => {
  it("a card that is won is the result, and the concession is kept beneath it, on the record once", async () => {
    conceded();
    expect(await send(WON)).toMatchObject({ ok: true });
    expect(history()).toEqual([ASIDE]);
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(WON)), forfeitedBy: "" });
    expect(beneath()).toBe("bea");
    expect(+(match().scoredAt as Date), "scored now, not on the day of the concession").toBeGreaterThan(+SETTLED);
  });
  it("won by the side that conceded, the card decides too: that is how one given to the wrong name is put right", async () => {
    conceded();
    expect(await send(BEA_WON)).toMatchObject({ ok: true });
    expect([match().holes, match().forfeitedBy, beneath()]).toEqual([JSON.stringify(holes(BEA_WON)), "", "bea"]);
    expect(history()).toHaveLength(1);
    expect(history()[0]).toMatch(/^match\.concession\.beneath: /);
  });
});

/** Rule 3.2b: a concession cannot be withdrawn between the players, so nothing one of them sends turns the match round. */
describe.each(ANYBODY_ELSE)("%s: a won card is kept, and the concession still decides", (_door, send) => {
  it("Ann's: the same winner either way, so nothing is said", async () => {
    conceded();
    expect(await send(WON)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(WON)), forfeitedBy: "bea", under: "", scoredAt: SETTLED });
    expect(history()).toEqual([]);
  });
  it("Bea's, who conceded: Ann is still the winner, and the history says so once, however often it is sent", async () => {
    conceded();
    for (const time of ["sent", "sent again, its answer lost"]) {
      expect(await send(BEA_WON), time).toMatchObject({ ok: true });
      expect(match(), time).toMatchObject({ holes: JSON.stringify(holes(BEA_WON)), forfeitedBy: "bea", under: "", scoredAt: SETTLED });
      expect(history(), time).toEqual([STANDS]);
    }
  });
});

it.each([["Ann's", WON], ["Bea's", BEA_WON]])("a file of holes that would win the card, %s: the row is left out and says why, and nothing is written", async (_whose, word) => {
  conceded();
  const before = { ...match() };
  expect((await A_FILE[1](word)).problems).toEqual(["zz ann v zz bea: left as it was, because zz bea conceded this match. If the file is right, undo the concession and import again."]);
  expect(match()).toEqual(before);
  expect(history()).toEqual([]);
});

it("a pair that did not turn up: a player's card leaves it standing, and the committee's own, from a screen that showed it, ends it for good", async () => {
  conceded({ absentSide: "bea" });
  expect(await P.savePlayMatchHoles("m", holes(BEA_WON), { readHoles: holes(NINE) })).toMatchObject({ ok: true });
  expect(match()).toMatchObject({ forfeitedBy: "bea", absentSide: "bea", under: "" });
  expect(history()).toEqual(["match.concession.stands: The card has bea winning, 4&2. bea did not turn up for the match, so ann is still the winner"]);
  // The page that drew a concession of Bea's has not drawn this.
  const again = (drew: string) => T.saveMatchHoles("m", holes(`${BEA_WON}H`), [holes(BEA_WON)], undefined, undefined, drew);
  expect(await again("bea")).toMatchObject({ ok: true });
  expect(match()).toMatchObject({ forfeitedBy: "bea", absentSide: "bea" });
  match().holes = JSON.stringify(holes(BEA_WON));
  expect(await again("absent:bea")).toMatchObject({ ok: true });
  expect(match(), "an absence is a fact the card disproves: nothing is kept to stand again").toMatchObject({ forfeitedBy: "", absentSide: "", under: "" });
});

/**
 * THE LINE ABOUT A CONCESSION IS SHOWN WITH THE HOLES IT WAS SENT WITH (`concessionLineHolds`), so a screen whose save is taken must be
 * sent both again. Also where the club held the card already, the first answer having been lost: there is nothing to write, and the
 * page is as old as before.
 */
describe.each([
  ...DOORS.filter(([door]) => !/older page|a file/.test(door)),
  ["the desk's holes, in their order", (w) => T.saveMatchHoles("m", holes(w), [holes(NINE)], undefined, undefined, "bea", { p: "zzpage0001", seen: 0, n: new Array<number>(18).fill(1) })],
] as Door[])("%s, taken", (door, send) => {
  it("draws the page again, and so does the same save sent again", async () => {
    const decides = ["the desk's holes, in their order", ...COMMITTEE.map(([name]) => name)].includes(door) ? "" : "bea";
    conceded();
    for (const time of ["taken", "sent again, its answer lost"]) {
      pages.drawnAgain = 0;
      expect(await send(WON), time).toMatchObject({ ok: true });
      expect(match(), time).toMatchObject({ holes: JSON.stringify(holes(WON)), forfeitedBy: decides });
      expect(pages.drawnAgain, time).toBeGreaterThan(0);
    }
  });
});

it("in a cup the concession is the organizer's, and a won card does not take it off", async () => {
  conceded({}, { type: "Team Session", lineupPublished: true });
  expect(await deskHoles(WON)).toMatchObject({ ok: true });
  expect(match()).toMatchObject({ holes: JSON.stringify(holes(WON)), forfeitedBy: "bea", under: "" });
});

describe("a concession recorded while a score was on its way", () => {
  const lands = () => void Object.assign(match(), { forfeitedBy: "bea", scoredAt: SETTLED });
  it("a stroke card reads it and leaves it standing", async () => {
    conceded({ forfeitedBy: "" });
    race.lands = lands;
    expect(await T.saveMatchScorecard("m", "B", beaCard(LATE), beaCard(NINE))).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(LATE)), forfeitedBy: "bea", scoredAt: SETTLED });
  });
  it("a stroke card that wins it leaves it standing too: the page had not drawn it", async () => {
    conceded({ forfeitedBy: "" });
    race.lands = lands;
    expect(await deskCard(BEA_WON, "")).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(BEA_WON)), forfeitedBy: "bea", under: "", scoredAt: SETTLED });
    expect(history()).toEqual([STANDS]);
  });
  it("and so does a phone's own card that wins it", async () => {
    conceded({ forfeitedBy: "" });
    race.lands = lands;
    expect(await P.savePlayMatchHoles("m", holes(BEA_WON), { readHoles: holes(NINE) })).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(BEA_WON)), forfeitedBy: "bea", under: "" });
    expect(history()).toEqual([STANDS]);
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
    expect(await deskHoles(WON)).toMatchObject({ ok: true });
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

  it("a player who puts the score right brings it back: that takes no concession off", async () => {
    await won();
    expect(await P.savePlayMatchHoles("m", holes(RIGHT), { readHoles: holes(WON) })).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(RIGHT)), forfeitedBy: "bea", under: "" });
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
    expect(await deskCard(WON)).toMatchObject({ ok: true });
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
    expect(await T.saveMatchScorecard("m", "B", beaCard(WON), none, undefined, [holes(NINE)], undefined, "bea")).toMatchObject({ ok: true });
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
const teeSheetOff = (startHole: number) => JSON.stringify({ groups: [{ name: "zz 1", startHole, time: "09:00", playerIds: ["ann", "bea"] }] });
describe.each([
  { off: "the 10th", startHole: 10, before: "HHHHHH...AAHHHHHHH", wins: "HHHHHHA..AAHHHHHHH", right: "HHHHHHB..AAHHHHHHH" },
  { off: "the 1st, the control", startHole: 1, before: "AAHHHHHHHHHHHHH", wins: "AAHHHHHHHHHHHHHA", right: "AAHHHHHHHHHHHHHB" },
])("a match that went off $off", ({ startHole, before, wins, right }) => {
  const atTheDesk = (w: string, read: string) => T.saveMatchHoles("m", holes(w), [holes(read)], undefined, undefined, "bea");
  const byCode = (w: string, read: string) => P.savePlayMatchHoles("m", holes(w), { readHoles: holes(read) });
  it("by round code: won 3&2, the concession still decides, and nothing is said of a winner it makes already", async () => {
    conceded({ holes: JSON.stringify(holes(before)) }, { teeSheet: teeSheetOff(startHole) });
    fake.db.MatchScorecard = [];
    expect(await byCode(wins, before)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(wins)), forfeitedBy: "bea", under: "" });
    expect(history()).toEqual([]);
  });
  it.each([
    ["at the desk", atTheDesk],
    ["by round code", byCode],
  ] as [string, (w: string, read: string) => Promise<{ ok: boolean; error?: string }>][])("won 3&2 at the desk the concession is kept beneath, and put right %s it decides again", async (_door, send) => {
    conceded({ holes: JSON.stringify(holes(before)) }, { teeSheet: teeSheetOff(startHole) });
    fake.db.MatchScorecard = [];
    expect(await atTheDesk(wins, before)).toMatchObject({ ok: true });
    expect([match().holes, match().forfeitedBy, beneath()]).toEqual([JSON.stringify(holes(wins)), "", "bea"]);
    expect(history()).toEqual([ASIDE.replace("5&4", "3&2")]);
    expect(await send(right, wins)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(right)), forfeitedBy: "bea", under: "" });
    expect(history()).toEqual([ASIDE.replace("5&4", "3&2"), AGAIN]);
  });
});

describe("the one rule", () => {
  const over = (card: Holes) =>
    scoreOverConcession({ row: { holes: "[]", forfeitedBy: "bea", absentSide: "", under: "" }, holes: card, startHole: 10, entryUnder: "", cup: false, approved: false, now: SETTLED, by: "staff", drew: "bea" });
  it("is counted in the order the holes were played", () => {
    // Off the 10th, Ann wins the 10th to the 18th: 9 up with nine to play is not won; one more hole, the 1st, and it is.
    const back = holes(".........AAAAAAAAA");
    expect(over(back)).toEqual({ under: "" });
    expect(over(["A", ...back.slice(1)])).toMatchObject({ forfeitedBy: "", scoredAt: SETTLED });
  });

  it("a concession recorded over a kept entry leaves nothing to put back over it", async () => {
    // `putBack` writes the column from the entry kept underneath, so nothing may be kept under a concession.
    conceded({ forfeitedBy: "", under: JSON.stringify({ zz: "an entry kept" }) });
    expect(await T.forfeitMatch("m", "bea")).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ forfeitedBy: "bea", under: "" });
  });

  /** How many times a function names each helper that carries the column, and how many times it writes the column "by name" itself. */
  type Carried = Record<string, number>;

  /**
   * EVERY FUNCTION THAT WRITES WHO CONCEDED, BY WHAT, AND HOW MANY TIMES (24 Dec 2026). A door that takes one off by itself has gone
   * round the rule, whatever it is called and whatever file it is in, so every file of the app and the library is read, and anything
   * not on these tables fails by name. So does a function on them found with another helper, or with one of its own once more.
   */
  const WRITES: Record<string, Carried> = {
    // A typed result, or a file of them: it takes one off only where `concessionStands` lets it (held below).
    "src/app/actions/play.ts: savePlayMatchResult": { clearsConcession: 1 },
    "src/app/actions/tournament.ts: applyMatchResult": { clearsConcession: 1 },
    // The same for a row of results; a row of holes asks the card, and hands it what a won one writes.
    "src/app/actions/tournament.ts: importScores": { clearsConcession: 1, overTheConcession: 1 },
    // Holes and strokes: only a card that is won, and only by a press that may (`overTheConcession` asks). The desk's holes may also put
    // back the entry kept underneath, its own column with it.
    "src/app/actions/play.ts: savePlayMatchHoles": { overTheConcession: 1 },
    "src/app/actions/tournament.ts: saveMatchHoles": { overTheConcession: 1, putBack: 1 },
    "src/lib/services/match-from-cards.ts: storeFromCards": { overTheConcession: 1 },
    "src/lib/services/match-from-cards.ts: asStored": { overTheConcession: 1 },
    "src/lib/services/tapped-holes-write.ts: writeTappedHoles": { overTheConcession: 1 },
    "src/lib/services/match-started-from.ts: ruleOnTheCard": { putBack: 1 },
    // The organizer's own record: who conceded, and who did not turn up. Taken back, a pair's match is empty again or keeps its holes.
    "src/app/actions/tournament.ts: forfeitMatch": { "by name": 1 },
    "src/app/actions/league.ts: markAbsentPair": { absenceWritten: 1, noResult: 2 },
    "src/app/actions/league.ts: setLeagueSettings": { absenceWritten: 1 },
    // Cleared by an organizer who was shown what stands: one match, and a whole round.
    "src/app/actions/tournament.ts: clearMatch": { noResult: 1 },
    "src/app/actions/tournament.ts: clearRoundScores": { noResult: 1 },
  };

  /** The helpers themselves: the four that write the column out, and the one that asks the rule for a row of the database. `putBack` writes what it is handed. */
  const HELPERS: Record<string, Carried> = {
    "src/lib/domain/concession-kept.ts: scoreOverConcession": { "by name": 1 },
    "src/lib/services/concession-kept.ts: overTheConcession": { scoreOverConcession: 1 },
    "src/lib/services/match-from-cards.ts: clearsConcession": { "by name": 1 },
    "src/lib/domain/absent-pair.ts: absenceWritten": { "by name": 1 },
    "src/lib/domain/clear-scores.ts: noResult": { "by name": 1 },
  };

  /** The column written out where nothing is stored. Each was read before it was put here. */
  const NOT_A_WRITE: Record<string, Carried> = {
    // What a board is shown of a match in dispute: a copy with no result on it.
    "src/lib/domain/board-hold.ts: onBoard": { "by name": 1 },
    // A match made up to be asked who won on countback, once it is known that nobody conceded.
    "src/lib/domain/match-line.ts: matchLine": { "by name": 1 },
    "src/lib/domain/my-match.ts: myMatchView": { "by name": 1 },
    // The words of a Clear that saw the concession and not the holes: the match without it, to say what the holes come to.
    "src/lib/services/match-started-from.ts: whyNotCleared": { "by name": 1 },
    // A `where`: a match is taken out with a withdrawn pair only where nobody has conceded it.
    "src/app/actions/league.ts: withdrawPair": { "by name": 1 },
    // A `where` again: a player leaves the field, or is put back, and only the matches nobody has conceded are worked again.
    "src/lib/services/match-from-cards.ts: hisMatchesFromCards": { "by name": 1 },
  };
  const ON_THE_TABLES = { ...WRITES, ...HELPERS, ...NOT_A_WRITE };
  const CARRIES = ["absenceWritten", "clearsConcession", "noResult", "overTheConcession", "putBack", "scoreOverConcession"];

  /** What is given to a write's `data:`, `update:` or `create:`, or to a `const data`: to the comma or the bracket that ends it. */
  const dataIn = (body: string): string[] =>
    [...body.matchAll(/\b(?:data|update|create):|\bconst data\b[^=\n]*=/g)].map((m) => {
      const from = m.index + m[0].length;
      let depth = 0;
      let to = from;
      for (; to < body.length; to += 1) {
        const c = body[to];
        if ("{([".includes(c)) depth += 1;
        if ("})]".includes(c)) depth -= 1;
        if (depth < 0 || (depth === 0 && ",;".includes(c))) break;
      }
      return body.slice(from, to);
    });

  /**
   * What stands at the top of a file, each with its body: a function, a value outside one, a class. Not the imports, and not a type,
   * which writes nothing and names the column as every row does.
   */
  const functionsIn = (source: string): Array<[string, string]> => {
    const src = source.replace(/\r\n/g, "\n").replace(/^import\b[^;]*;/gm, "");
    const tops = [...src.matchAll(/^(?:export )?(?:default )?(?:declare )?(?:abstract )?(?:async )?(function\*?|const|let|var|class|type|interface|enum)\b ?(\w*)/gm)];
    const parts = tops.map((top, i) => ({ kind: top[1], name: top[2] || "(no name)", body: src.slice(top.index, tops[i + 1]?.index ?? src.length) }));
    const before = { kind: "", name: "(before the first)", body: src.slice(0, tops[0]?.index ?? src.length) };
    return [before, ...parts].filter(({ kind }) => !["type", "interface", "enum"].includes(kind)).map(({ name, body }) => [name, body]);
  };

  const count = (text: string, what: RegExp) => [...text.matchAll(what)].length;
  /** How often a function writes the column by its name: given a value written out, set on a row held in hand, in a statement, or in a write's data. */
  const byName = (body: string): number => {
    // In brackets too, `["forfeitedBy"]: ""`, but not where a row is read: `won ? row["forfeitedBy"] : ""`.
    const writtenOut = /(?:(?<![.\w])["'`]?forfeitedBy["'`]?|(?<![\w)\].!])\[["'`]forfeitedBy["'`]\])\s*:\s*(?:"[^"\n]*"|'[^'\n]*'|``|null\b|undefined\b)/g;
    const setLater = /(?:\.forfeitedBy|\[["'`]forfeitedBy["'`]\])\s*(?:\?\?|\|\||&&)?=(?![=>])/g;
    const inAStatement = /"forfeitedBy\\?"\s*=(?!=)/g;
    // What a helper is asked with is not the column: `scoreOverConcession({ ..., forfeitedBy: row.forfeitedBy })`.
    const asked = new RegExp(`\\b(?:${CARRIES.join("|")})\\(\\{(?:[^{}]|\\{[^{}]*\\})*\\}\\)`, "g");
    const given = /(?<![.\w])["'`]?forfeitedBy["'`]?\s*(?::(?!\s*true\b)|[,}])|(?<![\w)\].!])\[["'`]forfeitedBy["'`]\]\s*:(?!\s*true\b)/g;
    const inTheData = dataIn(body).map((data) => count(data.replace(asked, "").replace(writtenOut, ""), given));
    return count(body, writtenOut) + count(body, setLater) + count(body, inAStatement) + inTheData.reduce((sum, n) => sum + n, 0);
  };

  /**
   * How often a function names a helper, whatever it then does with it: spread, kept under any name, chosen between, or handed whole to
   * the write. Not a key or a property of the same name, nor a value of its own that is called the same: there only the helper called on
   * what it came from is counted, `const noResult = scores.noResult(18)`, the value's own uses being the same one carried on.
   */
  const names = (body: string, called: readonly string[]): number =>
    called
      .filter((helper) => body.includes(helper))
      .map((helper) => {
        const itsOwn = new RegExp(`\\b(?:const|let|var|function) ${helper}\\b`).test(body);
        // One dot, not the last of three: `...putBack(row)` spreads its own, and is not a call on something.
        const how = itsOwn ? `(?<!\\.)\\.${helper}\\(` : `(?<!(?<!\\.)\\.)(?<![\\w"'\`])${helper}\\b(?!\\??:)|\\.${helper}\\(`;
        return count(body, new RegExp(how, "g"));
      })
      .reduce((sum, n) => sum + n, 0);
  /**
   * What a file calls a helper: its own name, and any it is brought in under, `helper as other` or `{ helper: other } = await import(...)`.
   * The second only from an import or a require: any other `{ putBack: x }` is an object, not a name.
   */
  const calledIn = (source: string, helper: string): string[] => {
    const renamed = [`\\b${helper} as (\\w+)`, `\\{[^{}]*\\b${helper}\\s*:\\s*(\\w+)[^{}]*\\}\\s*=\\s*(?:await\\s+)?(?:import|require)\\(`];
    return [...new Set([helper, ...renamed.flatMap((how) => [...source.matchAll(new RegExp(how, "g"))].map((m) => m[1]))])];
  };

  /**
   * What the sweep finds in these files. One found writing the column by name that is on no table is a helper itself from then on, so
   * whoever calls it, or spreads it, is found too.
   */
  const sweep = (sources: Array<[string, string]>): Record<string, Carried> => {
    const read = sources.map(([file, source]) => ({ source, parts: functionsIn(source).map(([name, body]) => ({ at: `${file}: ${name}`, name, body, named: byName(body) })) }));
    const fresh = read.flatMap(({ parts }) => parts).filter(({ at, name, named }) => named > 0 && /^\w+$/.test(name) && !(at in ON_THE_TABLES));
    const helpers = [...new Set([...CARRIES, ...fresh.map(({ name }) => name)])];
    const found: Record<string, Carried> = {};
    for (const { source, parts } of read) {
      const called = helpers.map((helper) => ({ helper, as: calledIn(source, helper) }));
      for (const { at, name, body, named } of parts) {
        const by: Carried = {};
        for (const { helper, as } of called) {
          const times = helper === name ? 0 : names(body, as);
          if (times > 0) by[helper] = times;
        }
        if (named > 0) by["by name"] = named;
        if (Object.keys(by).length > 0) found[at] = by;
      }
    }
    return found;
  };

  const files = ["src/app", "src/lib"].flatMap((dir) =>
    readdirSync(join(process.cwd(), dir), { recursive: true, encoding: "utf8" })
      .map((name) => `${dir}/${name.replace(/\\/g, "/")}`)
      .filter((name) => /\.tsx?$/.test(name) && !/__tests__|\.test\./.test(name)),
  );

  it("no other door takes a concession off by itself", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(files, "CONTROL: a screen's file is read, and one outside the services").toEqual(expect.arrayContaining(["src/app/(app)/entry/page.tsx", "src/lib/round-allowance.ts"]));
    expect(sweep(files.map((file) => [file, readSource(file)]))).toEqual(ON_THE_TABLES);
  });

  it("only the three doors of a typed result hold what takes a concession off, and each asks `concessionStands`: a hole or a stroke has a won card's rule", () => {
    const TYPED = ["src/app/actions/play.ts: savePlayMatchResult", "src/app/actions/tournament.ts: applyMatchResult", "src/app/actions/tournament.ts: importScores"];
    const holding = Object.entries(WRITES).filter(([, by]) => by.clearsConcession).map(([at]) => at);
    expect(holding.sort()).toEqual([...TYPED].sort());
    for (const at of holding) {
      const [file, name] = at.split(": ");
      const body = functionsIn(readSource(file)).find(([called]) => called === name)?.[1] ?? "";
      expect(body, at).toMatch(/\bconcessionStands\(/);
    }
  });

  it("Score entry's page is told who was not there, or its press would call an absence a concession and be refused for ever", () => {
    const page = readSource("src/app/(app)/entry/page.tsx");
    expect(page).toMatch(/forfeitedBy: m\.forfeitedBy \?\? "",\s*absentSide: m\.absentSide,/);
  });

  /** What the sweep names in one file made up for it. */
  const seen = (source: string) => Object.keys(sweep([["zz.ts", source]])).map((at) => at.replace("zz.ts: ", ""));
  const A_WRITE = `function zzWrites() { return tx.match.update({ where: { id }, data: { forfeitedBy: "" } }); }`;

  it.each<[string, string, string[]]>([
    ["the column in the data", A_WRITE, ["zzWrites"]],
    ["a helper that answers it, and the caller that spreads it", `const zzOff = () => ({ forfeitedBy: "" });\nfunction zzWrites() { return tx.match.update({ data: { ...zzOff() } }); }`, ["zzOff", "zzWrites"]],
    ["one of the helpers, chosen with a question", `async function zzWrites() { return tx.match.update({ data: { ...(won ? await clearsConcession(id) : {}) } }); }`, ["zzWrites"]],
    ["one of the helpers, chosen with an and", `async function zzWrites() { return tx.match.update({ data: { ...(won && (await clearsConcession(id))) } }); }`, ["zzWrites"]],
    ["a value called something else, given as the data", `function zzWrites() { const row = { forfeitedBy: "" }; return tx.match.update({ data: row }); }`, ["zzWrites"]],
    ["the same, spread", `function zzWrites() { const row = { forfeitedBy: "" }; return tx.match.update({ data: { ...row, holes } }); }`, ["zzWrites"]],
    ["a value outside the function", `const ZZ_OFF = { forfeitedBy: "" };\nfunction zzWrites() { return tx.match.update({ data: { ...ZZ_OFF } }); }`, ["ZZ_OFF", "zzWrites"]],
    ["the data made over again", `function zzWrites() { let data = { holes }; data = { ...data, forfeitedBy: "" }; return tx.match.update({ data }); }`, ["zzWrites"]],
    ["the column set on it later", `function zzWrites() { const row = asRead(); row.forfeitedBy = ""; return tx.match.update({ data: row }); }`, ["zzWrites"]],
    ["the column in quotes", `function zzWrites() { return tx.match.update({ data: { "forfeitedBy": "" } }); }`, ["zzWrites"]],
    ["the column in brackets", `function zzWrites() { const row = { ["forfeitedBy"]: "" }; return tx.match.update({ data: row }); }`, ["zzWrites"]],
    ["the column in brackets in the data, given what is held", `function zzWrites() { return tx.match.update({ data: { holes, ["forfeitedBy"]: nobody } }); }`, ["zzWrites"]],
    ["one of the helpers, brought in where it is used under another name", `async function zzWrites() { const { clearsConcession: off } = await import("@/lib/services/match-from-cards"); return tx.match.update({ data: await off(id) }); }`, ["zzWrites"]],
    ["the same, with a require", `function zzWrites() { const { clearSet, noResult: blank } = require("@/lib/domain/clear-scores"); return tx.match.update({ data: blank(18) }); }`, ["zzWrites"]],
    ["one of the helpers, called on what it came from and kept under its own name", `function zzWrites() { const noResult = C.noResult(18); return tx.match.update({ data: noResult }); }`, ["zzWrites"]],
    ["a row made or changed in one", `function zzWrites() { return tx.match.upsert({ where: { id }, create: made, update: { forfeitedBy } }); }`, ["zzWrites"]],
    ["one of the helpers, given whole", `function zzWrites() { return tx.match.update({ data: noResult(18) }); }`, ["zzWrites"]],
    ["a statement of its own", 'function zzWrites() { return tx.$executeRaw`UPDATE "Match" SET "forfeitedBy" = null`; }', ["zzWrites"]],
  ])("CONTROL: the sweep names a write in a new place: %s", (_how, source, named) => {
    expect(seen(source)).toEqual(named);
  });

  it.each<[string, string]>([
    ["a `where`", `function zzReads(row: Row) { return prisma.match.findMany({ where: { OR: [{ forfeitedBy: row.forfeitedBy }, { forfeitedBy: { not: "" } }] } }); }`],
    ["a `select`", `function zzReads() { return prisma.match.findMany({ select: { holes: true, forfeitedBy: true } }); }`],
    ["the row taken apart", `function zzReads(row: Row) { const { holes, forfeitedBy } = row; return forfeitedBy === "" && row.forfeitedBy === "" ? holes : null; }`],
    ["a type", `interface ZzRow { holes: string; forfeitedBy: string }\nexport type ZzSeen = { forfeitedBy: "" | "zz-ann" };`],
    ["a view that copies it", `function zzReads(m: Row) { return { id: m.id, forfeitedBy: m.forfeitedBy ?? "" }; }`],
    ["things of the same name as a helper", `function zzReads(board: Board) { const putBack = pair.filter(isOut); return { noResult: board.noResult, out: [...putBack] }; }`],
    ["the column read in brackets, in a question", `function zzReads(row: Row) { return [won ? row["forfeitedBy"] : "", won ? rows[0]["forfeitedBy"] : null, won ? asRead()["forfeitedBy"] : "", won ? row?.["forfeitedBy"] : ""]; }`],
    ["the same, in a write of something else", `function zzReads(row: Row) { return tx.match.update({ data: { winner: won ? row["forfeitedBy"] : row.winner } }); }`],
    ["an object with a helper's name for a key", `function zzReads(x: Row) { const given = { putBack: x }; const { noResult: y } = given; return [x, y]; }`],
    ["a function of its own with a helper's name, called and spread", `function zzReads(row: Row) { const putBack = (r: Row) => ({ holes: r.holes }); return { ...putBack(row), again: putBack(row) }; }`],
  ])("CONTROL: a read is not a write: %s", (_what, source) => {
    expect(seen(source)).toEqual([]);
    expect(seen(`${source}\n${A_WRITE}`), "and a write beside it is still seen").toEqual(["zzWrites"]);
  });

  it("CONTROL: a second write in a function on the table is a different count, and a helper under another name is still that helper", () => {
    const once = `await tx.match.update({ data: { ...(await clearsConcession(id)) } });`;
    expect(sweep([["zz.ts", `async function zzWrites() { ${once} }`]])).toEqual({ "zz.ts: zzWrites": { clearsConcession: 1 } });
    expect(sweep([["zz.ts", `async function zzWrites() { ${once} ${once} }`]])).toEqual({ "zz.ts: zzWrites": { clearsConcession: 2 } });
    const renamed = `import { noResult as zzBlank } from "@/lib/domain/clear-scores";\nfunction zzWrites() { return tx.match.update({ data: zzBlank(18) }); }`;
    expect(sweep([["zz.ts", renamed]])).toEqual({ "zz.ts: zzWrites": { noResult: 1 } });
    // Named where it is brought in, and again where it is used.
    const broughtIn = `async function zzWrites() { const { noResult: zzBlank } = await import("@/lib/domain/clear-scores"); return tx.match.update({ data: zzBlank(18) }); }`;
    expect(sweep([["zz.ts", broughtIn]])).toEqual({ "zz.ts: zzWrites": { noResult: 2 } });
    // Once: where it is called. The value's own two uses are what that call answered.
    const kept = `function zzWrites() { const noResult = C.noResult(18); return tx.match.update({ data: { ...noResult, holes: noResult.holes } }); }`;
    expect(sweep([["zz.ts", kept]])).toEqual({ "zz.ts: zzWrites": { noResult: 1 } });
    // Once, though it is both written out and in the data.
    expect(sweep([["zz.ts", `function zzWrites() { return tx.match.update({ data: { ["forfeitedBy"]: "" } }); }`]])).toEqual({ "zz.ts: zzWrites": { "by name": 1 } });
  });
});
