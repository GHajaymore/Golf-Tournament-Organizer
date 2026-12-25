import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { PlayMatchStep } from "@/components/PlayMatchStep";
import { absenceWritten, BOTH_ABSENT } from "@/lib/domain/absent-pair";
import { writeWhatChanged, type KeptOnThePhone } from "@/lib/domain/card-write";
import { keptCardWords } from "@/lib/domain/kept-copies";
import { marginToHoles } from "@/lib/domain/match";
import { MATCH_CHANGED_ELSEWHERE, NO_SIGNAL_PRESS_AGAIN, sendFate, SIGNED_OFF_MATCH_REFUSAL } from "@/lib/domain/pending-card";
import { NO_NINES, readResultOnly, resultOnlyColumn } from "@/lib/domain/result-only";
import { refusedOver, resultOver, type ResultSaved } from "@/lib/domain/result-over-holes";
import { TRY_SAVING_AGAIN } from "@/lib/domain/score-refusal";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * A CONCESSION THE PHONE WAS TOLD OF IS NOT WIPED BY THE PHONE (24 Dec 2026).
 *
 * The match holds a typed 2&1. Bea taps the 2nd over it, the hole reaches the club with its answer lost, and she takes the tap
 * off. The phone sends the 2&1 again by itself, from its queue. In that moment the organizer records that Ann conceded. The club
 * refuses the result, the concession stands, and Bea is told so. But the refusal carried no mark that it was the last word, so
 * about 15 seconds later the queue sent the result again; the club then read a concession already there, took it off, and the
 * phone said Sent. Nobody had pressed anything.
 *
 * THE RULE (Golf Product Lead, 24 Dec 2026, sheet r section 3 and sheet s, 1d and 1e): a refused copy leaves the queue, and
 * nothing is sent again over a concession without a person. And a second way (the ruling of 24 Dec, second pass): ONLY A PERSON'S
 * PRESS OF A RESULT SAYS WHAT ITS PAGE DREW. What the phone sends by itself says it drew none, whatever its page drew when a hole was
 * tapped and whatever it draws now: a hole tapped and taken off is nobody's word that a concession is wrong. It said what the page
 * drew at the last tap, and for staff that took the concession off.
 *
 * TWO HALVES, JOINED. The refusal the phone is handed is the one the REAL door gives, over a database in memory
 * (`stand-in-db.ts`), so a door that stops marking it turns the phone's own rows red too. Then the real screen, its queue and its
 * timers, against a club that answers by the server's rules.
 */
type Opts = { readHoles?: HoleResult[]; startedFrom?: HoleResult[][]; concession?: string; unpressed?: unknown };
type Answer = ResultSaved;
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const who = vi.hoisted(() => ({ role: "player" }));
/** What the organizer records between a door's read of the match and its write. */
const race = vi.hoisted(() => ({ lands: null as (() => void) | null }));
const drawn = vi.hoisted(() => ({ now: null as unknown }));
/**
 * The club the phone sends to. `loses`: so many results never arrive. `refuses`: what a result is answered as the organizer records,
 * and every one after it while that stands. `forgets`: so many of those answers are lost on their way back. `waits`: an answer held
 * until it is let go. `drew`: what each send said its page had drawn as conceded.
 */
const club = vi.hoisted(() => ({
  holes: [] as unknown[], mark: "", conceded: "", answers: true, loses: 0, refuses: null as unknown, sends: 0, forgets: 0, waits: null as null | Promise<void>, drew: [] as unknown[],
}));

const takesHoles = vi.hoisted(() => ({ now: (async () => ({ ok: true })) as (sent: unknown, read: unknown) => Promise<unknown> }));
const takesResult = vi.hoisted(() => ({ now: (async () => ({ ok: true })) as (winner: unknown, margin: string, startedFrom: unknown, drew: unknown, unpressed: unknown) => Promise<unknown> }));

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
      ? { userId: "u", name: "zz Dee", email: "dee@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" }
      : { userId: "b", name: "zz Bea", email: "bea@example.invalid", role: "player", viewRole: "player", eventId: "e", organizationId: "o" },
}));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => ({ eventId: "e", stageId: "s", playerId: "bea", playerName: "zz Bea" }), createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/components/HoleResultCard", () => ({ HoleResultCard: (p: unknown) => ((drawn.now = p), null) }));
vi.mock("@/components/PlayShell", () => ({ Shell: (p: { children: unknown }) => p.children }));
// The round code's page sends to the club below; its real doors are asked by `importActual`.
vi.mock("@/app/actions/play", async (orig) => ({
  ...(await orig<object>()),
  savePlayMatchHoles: (_id: string, sent: HoleResult[], opts: Opts) => takesHoles.now(sent, opts.readHoles),
  savePlayMatchResult: (_id: string, winner: string, margin: string, opts: Opts) => takesResult.now(winner, margin, opts.startedFrom, opts.concession, opts.unpressed),
}));

const P = await vi.importActual<typeof import("@/app/actions/play")>("@/app/actions/play");
const T = await import("@/app/actions/tournament");
// The doors ask it as they are pressed, for a round that is closed. Read here, so no press below waits for a file.
await import("@/lib/services/knockout-result");

const n = null;
const HOLES = 18;
const FOURS = new Array<number>(HOLES).fill(4);
const BLANK: HoleResult[] = new Array<HoleResult>(HOLES).fill(n);
const TWO_AND_ONE = marginToHoles("A", "2&1", HOLES);
/** A halved match typed as a result: nobody has won it, so it may still be conceded (Rule 3.2b(1)). */
const HALVED = marginToHoles("H", "", HOLES);
/** The 2nd to Bea, tapped over the result: a card of one hole. */
const LANDED: HoleResult[] = BLANK.map((_, i) => (i === 1 ? "B" : n));

/* The sentences, written out from sheet r, section 3, and `a-concession-meets-the-committees-own-press.test.ts`. */
const PLAYER_READS =
  "Not saved. The organizer recorded that zz ann conceded this match, so zz bea is the winner. Reload to see it. If that is wrong, tell the organizer.";
const PLAYER_READS_OF_AN_ABSENCE =
  "Not saved. The organizer recorded that zz ann did not turn up for this match. Reload to see it. If that is wrong, tell the organizer.";
const ORGANIZER_READS = "Not saved. This match has been entered somewhere else since you opened it: zz ann conceded. Reload to see it. If that is wrong, enter the result again.";
const ON_THE_RECORD = "zz Bea: zz ann v zz bea: a result sent from zz Bea's phone (zz ann won 2&1) was not taken, because the match had been conceded.";

/* ── The club's real doors ─────────────────────────────────────────────────────────────────────────────────────────── */

type Row = Record<string, unknown>;
const match = () => (fake.db.Match as Row[])[0];
const lines = () => (fake.db.AuditLog ?? []).filter((l) => l.action === "match.result-not-taken").map((l) => `${l.actor}: ${l.detail}`);
/** Ann v Bea at the club, holding `holes`. */
function theClubHolds(holes: HoleResult[], over: Row = {}) {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.hooks.failing = "";
  race.lands = null;
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz event", dates: "6 June 2026", format: "match", course: "zz course", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", launchedAt: new Date("2026-06-01T00:00:00Z"), scoreEntryBy: "players", customPars: JSON.stringify(FOURS),
    customStrokeIndex: JSON.stringify(FOURS.map((_, i) => i + 1)),
  });
  for (const [i, id] of ["ann", "bea"].entries()) fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap: 0, seed: i + 1, email: `${id}@example.invalid` });
  fake.add("Stage", { id: "s", eventId: "e", position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross" });
  fake.add("Match", { id: "m", eventId: "e", stageId: "s", groupId: "", round: 1, playerAId: "ann", playerBId: "bea", holes: JSON.stringify(holes), ...over });
}

/**
 * `page`: as it draws the match, with nobody conceding, or with this side, over the typed 2&1 or another card. `ofAnAbsence`: what is
 * read where the pair did not turn up. `wayOut`: the press to go on from a match that is over. `holesTo`, `resultTo`: the club's own doors.
 */
type Door = {
  door: string; role: "player" | "admin"; reads: string; ofAnAbsence: string; wayOut: string; send: (from: HoleResult[][], drew?: string, unpressed?: true) => Promise<Answer>;
  page: (drew?: string, holes?: HoleResult[]) => ReactElement;
  holesTo: (sent: HoleResult[], read: HoleResult[]) => Promise<unknown>;
  resultTo: (winner: "A" | "B" | "H", margin: string, startedFrom: HoleResult[][], drew: string | undefined) => Promise<unknown>;
};
/** The match as each page drew it: the typed 2&1. */
const shown = {
  id: "m", aId: "ann", bId: "bea", aName: "zz ann", bName: "zz bea", aPlayers: [], bPlayers: [], aTeam: "", bTeam: "", aHandicap: 0, bHandicap: 0,
  holes: TWO_AND_ONE, resultOnly: NO_NINES,
};
/** The same card with nobody conceding (""), zz ann's concession ("ann"), or her pair not there ("absent:ann"), as `matchCardFor` fills it. */
const drawnOver = (drew: string, holes: HoleResult[]) => ({
  // A hole tapped is a card and no typed result, as `matchCardFor` draws it.
  ...shown, holes, resultOnly: holes === LANDED ? null : NO_NINES, concession: drew, concededBy: drew === "" ? null : { side: drew.endsWith("ann") ? ("A" as const) : ("B" as const), absent: drew.startsWith("absent:") },
});
const SIDES = { ids: ["ann", "bea"] as const, names: ["zz ann", "zz bea"] as const };
const myMatch = (drew = "", over: HoleResult[] = TWO_AND_ONE) => (
  <MatchKeeper
    match={drawnOver(drew, over)} sides={SIDES} drawnAgain={false} kept={{ door: "me", playerId: "bea", eventId: "e", stageId: "s", matchWord: "match" }}
    holes={HOLES} pars={FOURS} stageId="s" roundLabel="Round 1" eventName="zz event"
    saveHoles={async (_id, sent, read) => (await takesHoles.now(sent, read)) as { ok: boolean; error?: string; holes?: HoleResult[] }}
    saveResult={async (_id, winner, margin, _nines, startedFrom, _seen, _madeIn, drew, unpressed) => (await takesResult.now(winner, margin, startedFrom, drew, unpressed)) as ResultSaved}
    next={<button type="button">Back to Today</button>}
  />
);
/** What is the same on every phone signed in, a player's and an organizer's. */
const SIGNED_IN: Pick<Door, "wayOut" | "send" | "page" | "holesTo" | "resultTo"> = {
  wayOut: "Back to Today",
  send: (from, drew, unpressed) => T.keepMyMatchResult("m", "A", "2&1", null, from, undefined, undefined, drew, unpressed),
  page: myMatch,
  holesTo: (sent, read) => T.keepMyMatchHoles("m", sent, read),
  resultTo: (winner, margin, from, drew) => T.keepMyMatchResult("m", winner, margin, null, from, undefined, undefined, drew),
};
const DOORS: Door[] = [
  {
    door: "Bea's phone on the round code",
    role: "player",
    reads: PLAYER_READS,
    ofAnAbsence: PLAYER_READS_OF_AN_ABSENCE,
    wayOut: "Enter another round code",
    send: (from, drew, unpressed) => P.savePlayMatchResult("m", "A", "2&1", { startedFrom: from, concession: drew, unpressed }),
    page: (drew = "", over = TWO_AND_ONE) => (
      <PlayMatchStep
        stage="score" stageId="s" eventId="e" playerId="bea" playerName="zz Bea" holes={HOLES} pars={FOURS} roundLabel="Round 1" eventName="zz event" sides={SIDES} match={drawnOver(drew, over)}
      />
    ),
    holesTo: (sent, read) => P.savePlayMatchHoles("m", sent, { readHoles: read }),
    resultTo: (winner, margin, from, drew) => P.savePlayMatchResult("m", winner, margin, { startedFrom: from, concession: drew }),
  },
  { door: "Bea's phone, signed in", role: "player", reads: PLAYER_READS, ofAnAbsence: PLAYER_READS_OF_AN_ABSENCE, ...SIGNED_IN },
  { door: "an organizer's phone, signed in", role: "admin", reads: ORGANIZER_READS, ofAnAbsence: MATCH_CHANGED_ELSEWHERE, ...SIGNED_IN },
];
const PLAYERS = DOORS.filter((d) => d.role === "player");

/** The queue's own send, from the match as the lost tap left it, refused by the real door as `lands` is recorded. */
async function refusedBy(door: Door, lands: Row): Promise<Answer> {
  theClubHolds(LANDED);
  who.role = door.role;
  race.lands = () => void Object.assign(match(), lands);
  const answer = await door.send([TWO_AND_ONE, LANDED], "", true);
  expect(race.lands, "STAGING: nothing landed between the read and the write").toBeNull();
  expect(match(), "nothing is written over what was recorded").toMatchObject({ holes: JSON.stringify(LANDED), resultOnly: "", ...lands });
  return answer;
}
const CONCEDED = { forfeitedBy: "ann" };
/** A league's pair marked as not there: the same column, and nobody conceded. */
const ABSENT = { forfeitedBy: "ann", absentSide: "ann" };

beforeEach(() => {
  who.role = "player";
  theClubHolds(BLANK);
});

describe.each(DOORS)("$door: the club's own answer", (door) => {
  it("a concession landed: the ruling's words, nothing asked, and the phone may let its copy go", async () => {
    const answer = await refusedBy(door, CONCEDED);
    expect(answer).toMatchObject({ ok: false, error: door.reads });
    expect(answer.changed, "a phone would ask whether to replace it").toBeUndefined();
    expect(sendFate(answer), "with no mark, the phone sends it again every 15 seconds").toBe("forgotten");
    expect(lines(), "the Committee's line speaks of a player's phone").toEqual(door.role === "player" ? [ON_THE_RECORD] : []);
  });

  it("the same copy sent again, as a hole tapped and taken off meanwhile sends it, or an answer that was lost: refused the same, with one line", async () => {
    await refusedBy(door, CONCEDED);
    for (const again of ["at once", "15 seconds later"]) {
      const answer = await door.send([TWO_AND_ONE, LANDED], "", true);
      expect(answer, again).toMatchObject({ ok: false, error: door.reads });
      expect(sendFate(answer), again).toBe("forgotten");
    }
    expect(match()).toMatchObject({ ...CONCEDED, holes: JSON.stringify(LANDED), resultOnly: "" });
    expect(lines()).toHaveLength(door.role === "player" ? 1 : 0);
  });

  it("a pair recorded as not turning up: not sent again either, and the club has none of it, so the phone keeps it", async () => {
    const answer = await refusedBy(door, ABSENT);
    expect(answer).toMatchObject({ ok: false, error: door.ofAnAbsence });
    expect(sendFate(answer)).toBe("kept");
  });

  /*
   * A LEAGUE'S PAIR THAT DID NOT TURN UP, AND NO LOSER WRITTEN (Golf's table, 24 Dec). "They'll play it later" waits for exactly this
   * result, so one that meets it is sent again, and is saved. "Neither pair", and the match halved, are the league's own answers, and
   * no phone writes over them by itself. The match is between pairs, as every match with an absence is.
   */
  const aLeagueMatch = () => {
    theClubHolds(BLANK, { playerAId: "", playerBId: "", teamAId: "oaks", teamBId: "elms" });
    for (const [id, name, playerId] of [["oaks", "zz oaks", "ann"], ["elms", "zz elms", "bea"]]) {
      fake.add("Team", { id, eventId: "e", stageId: "s", name });
      fake.add("TeamMember", { teamId: id, playerId });
    }
    who.role = door.role;
  };

  it("\"they'll play it later\" recorded in that moment: told that the match changed, sent again, and the result is saved", async () => {
    aLeagueMatch();
    const later = absenceWritten("oaks", "later", HOLES);
    race.lands = () => void Object.assign(match(), later);
    const first = await door.send([BLANK]);
    expect(race.lands, "STAGING").toBeNull();
    expect(match(), "nothing is written on the first send").toMatchObject(later);
    expect(first).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
    expect(sendFate(first), "the result the week waits for is kept on the phone, and never sent again").toBe("again");
    expect(await door.send([BLANK])).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(TWO_AND_ONE), absentSide: "", forfeitedBy: "" });
  });

  it.each([
    { recorded: "neither pair came", lands: absenceWritten(BOTH_ABSENT, "loses", HOLES) },
    { recorded: "the match halved", lands: absenceWritten("oaks", "halve", HOLES) },
  ])("CONTROL: $recorded, in that moment: the league's own answer stands, and the phone does not send its result again", async ({ lands }) => {
    aLeagueMatch();
    race.lands = () => void Object.assign(match(), lands);
    const answer = await door.send([BLANK]);
    expect(race.lands, "STAGING").toBeNull();
    expect(match(), "the league's answer was written over").toMatchObject(lands);
    expect(answer).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
    expect(sendFate(answer)).toBe("kept");
  });
});

describe.each(PLAYERS)("$door: the refusals the phone may go on sending", (door) => {
  it("the line for the Committee could not be written: the phone keeps the card, and still does not send it again", async () => {
    theClubHolds(LANDED);
    race.lands = () => void Object.assign(match(), CONCEDED);
    fake.hooks.failing = "auditLog.create";
    const answer = await door.send([TWO_AND_ONE, LANDED]);
    fake.hooks.failing = "";
    expect(answer).toMatchObject({ ok: false, error: door.reads });
    expect(sendFate(answer)).toBe("kept");
    expect(match().forfeitedBy).toBe("ann");
  });

  it.each([
    { landed: "a sign-off", lands: { scoreStatus: "confirmed" }, error: SIGNED_OFF_MATCH_REFUSAL },
    { landed: "another phone's hole", lands: { holes: JSON.stringify(BLANK.map((_, i) => (i === 4 ? "A" : n))) }, error: MATCH_CHANGED_ELSEWHERE },
  ])("$landed: sent again it is refused again, and what was recorded stands", async ({ lands, error }) => {
    theClubHolds(LANDED);
    race.lands = () => void Object.assign(match(), lands);
    const first = await door.send([TWO_AND_ONE, LANDED]);
    expect(race.lands, "STAGING").toBeNull();
    expect(first).toMatchObject({ ok: false, error });
    expect(sendFate(first)).toBe("again");
    const recorded = { ...match() };
    expect(recorded, "STAGING").toMatchObject(lands);
    expect(await door.send([TWO_AND_ONE, LANDED])).toMatchObject({ ok: false, error });
    expect(match()).toEqual(recorded);
  });

  it("who was not there, taken back in that moment: the match goes on, so the result is sent again and lands", async () => {
    theClubHolds(LANDED, { absentSide: "ann" });
    race.lands = () => void Object.assign(match(), { absentSide: "" });
    const first = await door.send([TWO_AND_ONE, LANDED]);
    expect(race.lands, "STAGING").toBeNull();
    expect(first).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
    expect(sendFate(first)).toBe("again");
    expect(await door.send([TWO_AND_ONE, LANDED])).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ absentSide: "", holes: JSON.stringify(TWO_AND_ONE) });
  });
});

describe.each(DOORS)("$door: a copy from a page that drew a concession taken back since", (door) => {
  it("is not taken, and is not sent again: what it says it drew can never be true of the match again", async () => {
    theClubHolds(LANDED);
    who.role = door.role;
    const answer = await door.send([TWO_AND_ONE, LANDED], "ann");
    expect(answer).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
    expect(sendFate(answer)).toBe("kept");
    expect(match()).toMatchObject({ holes: JSON.stringify(LANDED), forfeitedBy: "" });
  });
});

/* ── The phone ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

let phone: Awaited<ReturnType<typeof pressable>> | null = null;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const card = () => drawn.now as { holes: HoleResult[]; onPick: (hole: number, v: HoleResult) => void };
const theScreen = () => {
  if (!phone) throw new Error("STAGING: the page is not open");
  return phone;
};
const saysInTheStatus = () => theScreen().box.all().filter((x) => x.getAttribute("role") === "status").map((x) => x.textContent);
const tab = (at: 0 | 1) => theScreen().fire(theScreen().box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === "playmode")[at], "onChange");
/** How many times the way on from this match is drawn. */
const waysOut = (door: Door) => theScreen().box.all().filter((x) => x.nodeName === "BUTTON" && x.textContent === door.wayOut).length;
const offersToTryAgain = () => theScreen().box.all().some((x) => x.nodeName === "BUTTON" && x.textContent === TRY_SAVING_AGAIN);
/** Copies still waiting to be sent, and copies the club would not take. */
const under = (key: string) => [...theScreen().kept.entries()].filter(([k]) => k.startsWith(key)).map(([, v]) => v);

takesHoles.now = async (sent, read) => {
  const verdict = writeWhatChanged<HoleResult>({ read: (read ?? []) as HoleResult[], sent: sent as HoleResult[], stored: club.holes as HoleResult[] });
  if (verdict.ok) Object.assign(club, { holes: verdict.card, mark: "" });
  if (!club.answers) throw new TypeError("Failed to fetch");
  return verdict.ok ? { ok: true, holes: club.holes } : { ok: false, error: "Two results for one hole.", holes: club.holes };
};
takesResult.now = async (winner, margin, startedFrom, drew, unpressed) => {
  club.sends += 1;
  club.drew.push(drew);
  if (club.loses > 0) {
    club.loses -= 1;
    throw new TypeError("Failed to fetch");
  }
  if (club.refuses !== null) {
    // The real door's own answer (`refusedBy`), and the same one to every send after it: "the same copy sent again" above.
    club.conceded = "ann";
    if (club.waits) await club.waits;
    if (club.forgets > 0) {
      club.forgets -= 1;
      throw new TypeError("Failed to fetch");
    }
    return club.refuses;
  }
  const holes = marginToHoles(winner as "A" | "B" | "H", margin, HOLES);
  const writing = { holes, resultOnly: resultOnlyColumn(holes, NO_NINES) };
  const over = resultOver({ row: { holes: JSON.stringify(club.holes), resultOnly: club.mark }, total: HOLES, writing, startedFrom, pressed: unpressed !== true });
  if (over !== "already" && over !== "write") return refusedOver(over);
  if (over === "write") Object.assign(club, { holes, mark: writing.resultOnly });
  return { ok: true };
};

/** The page open on the 2&1; the 2nd tapped, stored with its answer lost, and taken off again: the result is in the queue. */
async function theResultIsInTheQueue(door: Door) {
  vi.useFakeTimers();
  Object.assign(club, { holes: TWO_AND_ONE, mark: resultOnlyColumn(TWO_AND_ONE, NO_NINES), conceded: "", answers: true, sends: 0, drew: [], waits: null, forgets: 0 });
  phone = await pressable(<i />);
  phone.show(door.page());
  await wait(10);
  expect(phone.text(), "CONTROL: the page opens on the result it was drawn with").toContain("Match over:");
  tab(0);
  club.answers = false;
  act(() => card().onPick(1, "B"));
  await wait(1_000);
  expect(club.holes, "CONTROL: the hole is in, and the result is gone").toEqual(LANDED);
  club.answers = true;
  act(() => card().onPick(1, "B"));
}

describe.each(DOORS)("$door: a result sent again by the phone's own queue", (door) => {
  beforeEach(() => void Object.assign(club, { refuses: null, loses: 0 }));
  afterEach(() => {
    phone?.close();
    phone = null;
    vi.useRealTimers();
  });

  it("refused because the match was conceded: nothing more is sent, the concession stands, and the words stay on the screen", async () => {
    club.refuses = await refusedBy(door, CONCEDED);
    await theResultIsInTheQueue(door);
    await wait(3_000);
    expect({ sends: club.sends, conceded: club.conceded }, "CONTROL: it went once, and was refused").toEqual({ sends: 1, conceded: "ann" });
    // The queue tries again about every 15 seconds, and once more when the signal comes back.
    await wait(40_000);
    theScreen().heard("online");
    await wait(20_000);
    expect({ sends: club.sends, conceded: club.conceded, holes: club.holes }, "the phone sent it again by itself").toEqual({ sends: 1, conceded: "ann", holes: LANDED });
    expect(saysInTheStatus(), "the ruling's sentence, once and whole").toContain(door.reads);
    expect(offersToTryAgain(), "a press to send it again is offered beside the words that say it is over").toBe(false);
    expect(card().holes, "no hole is drawn that the person took off").toEqual(BLANK);
    expect(theScreen().kept.size, "nothing waits on the phone").toBe(0);
    tab(1);
    expect(theScreen().text(), "the page still says the refused result is the match").not.toContain("Match over:");
    expect(saysInTheStatus()).toContain(door.reads);
  });

  it("the 2nd tapped and taken off again while the refusal is on its way: the same result goes once more, is refused, and leaves the queue", async () => {
    club.refuses = await refusedBy(door, CONCEDED);
    await theResultIsInTheQueue(door);
    let letGo = () => {};
    club.waits = new Promise<void>((go) => (letGo = go));
    await wait(1_500);
    expect(club.sends, "STAGING: it is out, and not answered").toBe(1);
    act(() => card().onPick(1, "B"));
    act(() => card().onPick(1, "B"));
    club.waits = null;
    letGo();
    await wait(60_000);
    expect(club.sends, "it went on being sent, with nobody pressing anything").toBeLessThanOrEqual(2);
    expect({ conceded: club.conceded, holes: club.holes }).toEqual({ conceded: "ann", holes: LANDED });
    expect(saysInTheStatus()).toContain(door.reads);
    expect(under("tourneyhq:pending-card:"), "still in the queue").toEqual([]);
  });

  it("the refusal is lost on its way back: sent again after its wait, refused the same, and then it leaves the queue", async () => {
    club.refuses = await refusedBy(door, CONCEDED);
    await theResultIsInTheQueue(door);
    club.forgets = 1;
    await wait(3_000);
    expect(club.sends, "STAGING: it went, and no answer came").toBe(1);
    await wait(60_000);
    expect({ sends: club.sends, conceded: club.conceded, holes: club.holes }).toEqual({ sends: 2, conceded: "ann", holes: LANDED });
    expect(saysInTheStatus()).toContain(door.reads);
    expect(under("tourneyhq:pending-card:"), "still in the queue").toEqual([]);
  });

  /*
   * CASE 4. The result waits with no signal while the organizer records the concession and the page is drawn again, saying so. What
   * goes out is the phone's own, so it says that it drew none: a send that said what the page draws would be staff's word for taking
   * the concession off, with nobody having pressed a result.
   */
  it("no signal, and the page is drawn again with the concession on it: what the phone sends by itself says it drew none, and is refused", async () => {
    club.refuses = await refusedBy(door, CONCEDED);
    club.loses = 1;
    await theResultIsInTheQueue(door);
    await wait(1_500);
    expect(club.sends, "STAGING: it went, and never arrived").toBe(1);
    theScreen().show(door.page("ann"));
    await wait(30_000);
    expect(club.drew.map((d) => d ?? ""), "what the page draws now was sent as what the person saw").toEqual(["", ""]);
    expect({ conceded: club.conceded, holes: club.holes }).toEqual({ conceded: "ann", holes: LANDED });
    expect(under("tourneyhq:pending-card:")).toEqual([]);
  });

  it("the phone put away and the match opened again, the page now drawing the concession: the copy it finds goes out saying it drew none", async () => {
    club.refuses = await refusedBy(door, CONCEDED);
    club.loses = 5;
    await theResultIsInTheQueue(door);
    await wait(1_500);
    theScreen().show(<i />);
    await wait(10);
    const waiting = under("tourneyhq:pending-card:");
    expect(waiting, "STAGING: the copy waits on the phone").toHaveLength(1);
    Object.assign(club, { loses: 0, drew: [] });
    theScreen().show(door.page("ann"));
    await wait(30_000);
    expect(club.drew.map((d) => d ?? ""), "the copy was made over as this page's, which draws the concession").toEqual([""]);
    expect({ conceded: club.conceded, holes: club.holes }).toEqual({ conceded: "ann", holes: LANDED });
  });

  it("a copy found on the phone that names the concession, as one kept by an earlier page may: it goes out saying it drew none", async () => {
    club.refuses = await refusedBy(door, CONCEDED);
    club.loses = 5;
    await theResultIsInTheQueue(door);
    await wait(1_500);
    theScreen().show(<i />);
    await wait(10);
    const waiting = [...theScreen().kept.entries()].filter(([key]) => key.startsWith("tourneyhq:pending-card:"));
    expect(waiting, "STAGING: the copy waits on the phone").toHaveLength(1);
    const [key, stored] = waiting[0];
    const copy = JSON.parse(stored) as Record<string, unknown>;
    expect(copy, "STAGING: the copy is not kept the way this row reads it").toHaveProperty("strokes");
    theScreen().kept.set(key, JSON.stringify({ ...copy, concession: "ann" }));
    Object.assign(club, { loses: 0, drew: [] });
    theScreen().show(door.page("ann"));
    await wait(30_000);
    expect(club.drew.map((d) => d ?? ""), "a copy's own word took the place of a person's").toEqual([""]);
    expect({ conceded: club.conceded, holes: club.holes }).toEqual({ conceded: "ann", holes: LANDED });
    expect(under("tourneyhq:pending-card:"), "still in the queue").toEqual([]);
  });

  /*
   * THE FAULT ITSELF. The page draws the concession. A hole is tapped over the typed result, its answer is lost, and it is taken off:
   * the phone sends the result back by itself, and it said "my page drew the concession". From an organizer's phone that is a yes to
   * taking it off, so the club took it off, with nobody having pressed a result.
   */
  it.each([
    { when: "on a page that draws the concession", opened: "ann" },
    { when: "with the page drawn again, the concession on it, between the two taps", opened: "" },
  ])("a hole tapped and taken off $when: the result goes back as the phone's own, says it drew none, and the concession stands", async ({ opened }) => {
    club.refuses = await refusedBy(door, CONCEDED);
    vi.useFakeTimers();
    Object.assign(club, { holes: TWO_AND_ONE, mark: resultOnlyColumn(TWO_AND_ONE, NO_NINES), conceded: "", answers: false, sends: 0, drew: [], waits: null, forgets: 0 });
    phone = await pressable(<i />);
    phone.show(door.page(opened));
    await wait(10);
    tab(0);
    act(() => card().onPick(1, "B"));
    await wait(1_000);
    expect(club.holes, "CONTROL: the hole is in, and its answer was lost").toEqual(LANDED);
    club.answers = true;
    // As the club holds it by then: the hole, and the concession.
    if (opened === "") phone.show(door.page("ann", LANDED));
    act(() => card().onPick(1, "B"));
    await wait(60_000);
    expect(club.drew.map((d) => d ?? ""), "the phone's own send spoke for the person").toEqual([""]);
    expect({ conceded: club.conceded, holes: club.holes }).toEqual({ conceded: "ann", holes: LANDED });
    expect(under("tourneyhq:pending-card:"), "still in the queue").toEqual([]);
    expect(saysInTheStatus().filter((said) => said.includes(door.reads)), "the ruling's sentence, once").toHaveLength(1);
    expect(offersToTryAgain(), "a press to send it again").toBe(false);
    // The other way the card is open, where the refusal is said in the box that said "Match over": one way on, never two.
    tab(1);
    await wait(10);
    if (opened === "ann") expect(saysInTheStatus().filter((said) => said.includes(door.reads)), "the sentence, once, on Final result too").toHaveLength(1);
    expect(waysOut(door), "the way on from the match").toBe(1);
  });

  /** What a refused result was told is "Reload to see it": so the page drawn again has to say it, whichever way the card is open. */
  it.each([
    { drew: "", says: null },
    { drew: "ann", says: "zz ann conceded this match, so zz bea is the winner." },
    { drew: "bea", says: "zz bea conceded this match, so zz ann is the winner." },
    { drew: "absent:ann", says: "zz ann did not turn up for this match." },
  ])("the match opened again says who conceded, and nothing else about how it stands: $drew", async ({ drew, says }) => {
    vi.useFakeTimers();
    Object.assign(club, { holes: TWO_AND_ONE, mark: resultOnlyColumn(TWO_AND_ONE, NO_NINES), conceded: "", answers: true, sends: 0, drew: [], waits: null, forgets: 0 });
    phone = await pressable(<i />);
    phone.show(door.page(drew));
    for (const way of [0, 1] as const) {
      tab(way);
      await wait(10);
      const text = phone.text();
      if (says === null) expect(text, "CONTROL: nobody conceded").not.toMatch(/conceded|did not turn up/);
      else expect(text).toContain(says);
      // The typed 2&1 is still in the row under a concession. It is not how the match ended.
      if (way === 1) expect(text.includes("Match over:"), "how the match stands").toBe(says === null);
    }
  });

  it.each(["ann", "bea", "absent:ann"])("the match is over by %s: the way on from it is there, once, whichever way the card is open", async (drew) => {
    vi.useFakeTimers();
    Object.assign(club, { holes: TWO_AND_ONE, mark: resultOnlyColumn(TWO_AND_ONE, NO_NINES), conceded: "", answers: true, sends: 0, drew: [], waits: null, forgets: 0 });
    phone = await pressable(<i />);
    const seen: number[][] = [];
    // The same page with nobody conceding, as the control: over by its typed result, which only Final result says.
    for (const over of ["", drew]) {
      phone.show(<i />);
      phone.show(door.page(over));
      const ways: number[] = [];
      for (const way of [0, 1] as const) {
        tab(way);
        await wait(10);
        ways.push(waysOut(door));
      }
      seen.push(ways);
    }
    expect(seen[0], "CONTROL: nobody conceded").toEqual([0, 1]);
    expect(seen[1], "hole by hole, and Final result").toEqual([1, 1]);
  });

  it.each(["", "ann"])("a Final result pressed by hand says whose concession its page draws: %j", async (drew) => {
    vi.useFakeTimers();
    Object.assign(club, { holes: TWO_AND_ONE, mark: resultOnlyColumn(TWO_AND_ONE, NO_NINES), conceded: "", answers: true, sends: 0, drew: [], waits: null, forgets: 0 });
    phone = await pressable(<i />);
    phone.show(door.page(drew));
    await wait(10);
    tab(1);
    await wait(10);
    // Halved: the one result that needs no margin typed.
    phone.fire(phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === "playwinner")[1], "onChange");
    await wait(10);
    phone.press(phone.button("Save result"));
    await wait(1_000);
    expect(club.drew).toEqual([drew]);
  });

  it("refused because the pair did not turn up: nothing more is sent, and the phone keeps it as the result it was", async () => {
    club.refuses = await refusedBy(door, ABSENT);
    await theResultIsInTheQueue(door);
    await wait(43_000);
    expect({ sends: club.sends, conceded: club.conceded }).toEqual({ sends: 1, conceded: "ann" });
    expect(saysInTheStatus(), "said once").toContain(`Not saved. ${door.ofAnAbsence.replace("Not saved. ", "")}`);
    expect(under("tourneyhq:pending-card:"), "still in the queue").toEqual([]);
    const kept = under("tourneyhq:not-taken:").flatMap((v) => JSON.parse(v) as KeptOnThePhone[]);
    expect(kept.map((k) => keptCardWords(k)), "read out to the club as eighteen holes taken off").toEqual([{ match: expect.stringContaining("zz ann v zz bea"), held: "Result: zz ann won 2&1." }]);
  });

  /*
   * WHAT THE PHONE KEEPS, WHILE IT WAITS. A card says nothing of a concession, so there is nothing a later page or a later release
   * could send as somebody's word.
   */
  it("a card waiting on the phone, tapped on a page that draws the concession, says nothing of one", async () => {
    vi.useFakeTimers();
    Object.assign(club, { holes: TWO_AND_ONE, mark: resultOnlyColumn(TWO_AND_ONE, NO_NINES), conceded: "ann", answers: false, sends: 0, drew: [], waits: null, forgets: 0 });
    phone = await pressable(<i />);
    phone.show(door.page("ann"));
    await wait(10);
    tab(0);
    act(() => card().onPick(1, "B"));
    await wait(1_000);
    const waiting = under("tourneyhq:pending-card:").map((v) => JSON.parse(v) as Record<string, unknown>);
    expect(waiting, "STAGING: the copy waits on the phone").toHaveLength(1);
    expect(waiting[0]).toHaveProperty("strokes");
    expect(waiting[0]).not.toHaveProperty("concession");
  });

  it("CONTROL: an ordinary send that never arrived is sent again, and lands", async () => {
    club.loses = 1;
    await theResultIsInTheQueue(door);
    await wait(3_000);
    expect({ sends: club.sends, holes: club.holes }, "CONTROL: it went, and never arrived").toEqual({ sends: 1, holes: LANDED });
    await wait(40_000);
    expect({ sends: club.sends, holes: club.holes }).toEqual({ sends: 2, holes: TWO_AND_ONE });
    expect(saysInTheStatus()).toContain("Sent");
    expect(theScreen().kept.size).toBe(0);
  });
});

/* ── The two halves in one walk ────────────────────────────────────────────────────────────────────────────────────── */

/**
 * THE SAME SCREEN, SENDING TO THE CLUB'S OWN DOORS. Above, what the phone says and what a door does with it are proved apart: a door
 * is right to take a concession off for an organizer whose page drew it, and a phone could say so with nobody having pressed. Here
 * one walk goes through both. The match was halved and typed as that. Ann concedes it, as in a play-off that is not on the card, and
 * the organizer records it by the real press. Then a hole is tapped and taken off.
 */
describe.each(DOORS)("$door: the phone and the club's real doors together", (door) => {
  const stubs = { holes: takesHoles.now, result: takesResult.now };
  /** Sends the club is still answering, what each result said its page drew, and what is to be lost on the way. */
  const line = { out: 0, drew: [] as string[], tapAnswerLost: false, tapNeverLeaves: false, resultNeverLeaves: false };
  const sent = async (answers: () => Promise<unknown>): Promise<unknown> => {
    line.out += 1;
    try {
      return await answers();
    } finally {
      line.out -= 1;
    }
  };
  const lost = (): never => {
    throw new TypeError("Failed to fetch");
  };
  /** Time passes on the phone, and the club gets to the end of what it was asked before any more of it does. */
  const passes = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 500) {
      await wait(500);
      for (let i = 0; line.out > 0 && i < 500; i += 1) await wait(1);
      expect(line.out, "STAGING: the club never answered").toBe(0);
    }
  };
  /** The organizer's own press, over the match as the club holds it. */
  const annConcedes = async (over: HoleResult[]) => {
    who.role = "admin";
    const recorded = await T.forfeitMatch("m", "ann");
    who.role = door.role;
    expect(recorded, "STAGING: the organizer records it").toMatchObject({ ok: true });
    expect(match(), "STAGING").toMatchObject({ forfeitedBy: "ann", holes: JSON.stringify(over) });
  };
  const replaced = () => (fake.db.AuditLog ?? []).filter((l) => String(l.detail).includes("was replaced by")).length;
  const opens = async (drew: string) => {
    // Scored just now: one that has stood for a day has confirmed itself, and takes no hole from a player.
    theClubHolds(HALVED, { resultOnly: resultOnlyColumn(HALVED, NO_NINES), scoredAt: new Date() });
    who.role = door.role;
    if (drew !== "") await annConcedes(HALVED);
    vi.useFakeTimers();
    phone = await pressable(<i />);
    phone.show(door.page(drew, HALVED));
    await wait(10);
  };

  beforeEach(() => {
    Object.assign(line, { out: 0, drew: [], tapAnswerLost: false, tapNeverLeaves: false, resultNeverLeaves: false });
    takesHoles.now = (holes, read) =>
      sent(async () => {
        if (line.tapNeverLeaves) lost();
        const answer = await door.holesTo(holes as HoleResult[], read as HoleResult[]);
        if (line.tapAnswerLost) lost();
        return answer;
      });
    takesResult.now = (winner, margin, startedFrom, drew) =>
      sent(async () => {
        line.drew.push((drew ?? "") as string);
        if (line.resultNeverLeaves) lost();
        return door.resultTo(winner as "A" | "B" | "H", margin, startedFrom as HoleResult[][], drew as string | undefined);
      });
  });
  afterEach(() => {
    phone?.close();
    phone = null;
    vi.useRealTimers();
    takesHoles.now = stubs.holes;
    takesResult.now = stubs.result;
  });

  it.each([
    { when: "on a page that draws the concession", opened: "ann" },
    { when: "with the concession recorded, and the page drawn again, between the two taps", opened: "" },
  ])("the 2nd tapped, its answer lost, and taken off, $when: the concession is still zz ann's, and nobody replaced it", async ({ opened }) => {
    await opens(opened);
    tab(0);
    line.tapAnswerLost = true;
    act(() => card().onPick(1, "B"));
    await passes(1_000);
    expect(match().holes, "CONTROL: the hole is at the club, and the halved match is gone").toBe(JSON.stringify(LANDED));
    line.tapAnswerLost = false;
    if (opened === "") {
      // The hole is on the card by now, so what is conceded is a match under way.
      await annConcedes(LANDED);
      theScreen().show(door.page("ann", LANDED));
    }
    act(() => card().onPick(1, "B"));
    await passes(60_000);
    expect(match(), "a hole tapped and taken off took the concession with it").toMatchObject({ forfeitedBy: "ann", holes: JSON.stringify(LANDED) });
    // A tapped hole leaves the old mark in its column; it is of other holes, so nobody reads it as a typed result any more.
    expect(readResultOnly(match() as { holes: string; resultOnly: string }), "the halved match is still read as a typed result").toBeNull();
    expect(replaced(), "Recent changes says that somebody replaced it").toBe(0);
    expect(line.drew, "the phone's own send spoke for the person").toEqual([""]);
    expect(under("tourneyhq:pending-card:"), "still in the queue").toEqual([]);
    expect(saysInTheStatus().filter((said) => said.includes(door.reads)), "the ruling's sentence, once").toHaveLength(1);
  });

  it("both taps inside a second, so the hole never left: the same result goes back, the club has it already, and the concession stands", async () => {
    await opens("ann");
    tab(0);
    act(() => card().onPick(1, "B"));
    await wait(200);
    act(() => card().onPick(1, "B"));
    await passes(30_000);
    expect(match()).toMatchObject({ forfeitedBy: "ann", holes: JSON.stringify(HALVED) });
    expect(line.drew, "the phone's own send spoke for the person").toEqual([""]);
    expect(replaced()).toBe(0);
    expect(under("tourneyhq:pending-card:")).toEqual([]);
  });

  /*
   * A RESULT PRESSED BY HAND IS A PERSON'S WORD, AND IS SENT WHILE THE PERSON IS THERE OR NOT AT ALL. With no signal nothing is kept to
   * go later, over whatever is recorded meanwhile. Pressed again, it is this page's word, and this page draws the concession.
   */
  it("a Final result pressed with no signal is not left on the phone to go by itself; pressed again on the page that draws the concession, it is that page's word", async () => {
    await opens("");
    tab(1);
    await wait(10);
    const winners = () => theScreen().box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === "playwinner");
    const margin = () => theScreen().find("By how much", (x) => x.nodeName === "INPUT" && String(x.props.placeholder ?? "").includes("3&2"));
    theScreen().fire(winners()[0], "onChange");
    theScreen().fire(margin(), "onChange", { target: { value: "2&1" } });
    await annConcedes(HALVED);
    line.resultNeverLeaves = true;
    theScreen().press(theScreen().button("Save result"));
    await passes(1_000);
    expect(theScreen().text(), "no signal, said where the press was").toContain(NO_SIGNAL_PRESS_AGAIN);
    expect([winners()[0].props.checked, margin().props.value], "what was typed is still on the form").toEqual([true, "2&1"]);
    expect(under("tourneyhq:pending-card:"), "a result nobody will press again waits on the phone").toEqual([]);
    line.resultNeverLeaves = false;
    theScreen().heard("online");
    await passes(40_000);
    expect(line.drew, "it went by itself when the signal came back").toEqual([""]);
    expect(match()).toMatchObject({ forfeitedBy: "ann", holes: JSON.stringify(HALVED) });

    theScreen().show(door.page("ann", HALVED));
    await wait(10);
    theScreen().press(theScreen().button("Save result"));
    await passes(2_000);
    expect(line.drew).toEqual(["", "ann"]);
    if (door.role === "admin") {
      expect(match(), "an organizer who was shown it, and pressed, takes it off").toMatchObject({ forfeitedBy: "", holes: JSON.stringify(TWO_AND_ONE) });
      expect(replaced(), "and Recent changes says so, once").toBe(1);
    } else {
      expect(match(), "a player takes nothing off").toMatchObject({ forfeitedBy: "ann", holes: JSON.stringify(HALVED) });
      expect(theScreen().text()).toContain(door.reads);
      expect(replaced()).toBe(0);
    }
  });
});
