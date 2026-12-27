import type { ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DrawNotChecked } from "@/components/DrawNotChecked";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { act, pressable } from "./pressable";

/**
 * SEVERAL CARDS SAVED IN ONE PRESS, EACH WITH SOMETHING ABOUT THE DRAW (Golf Product Lead, 24 Dec 2026, section 7, TC-1
 * to TC-5; fifth sheet, section 4, TC-6 to TC-8; seventh sheet, sections 1 and 2, TC-9 to TC-11).
 * Written before it is built, by somebody who is not building it.
 *
 * THE RULE, worked by hand and not from the screens. Every card in a closed round asks the WHOLE draw again, so the last card that
 * was answered is how the draw stands. What is shown after "Saved." is therefore:
 *   1. the news, once, if ANY card of the press moved the draw: that it has changed (the players may be holding the old one) or that it
 *      is made (they have none at all until they are told). Said in more than one wording, the LAST one: that is the draw as it is now;
 *   2. then the last answer's own sentence, if it is another one;
 *   3. nothing else, and "could not be checked" not at all once a later card WAS checked, also where that answer has no words.
 * One exception to the first: a draw MADE in this press. When a card leaves two level for the last place the app has taken that draw away
 * again and no player has heard of it, so whatever was said FROM THE FIRST "The draw is made." ON is forgotten, and what was said before
 * it stands. Made and then level is the level sentence alone. Changed and then level is both, for the players hold the old draw, and a
 * draw made and taken away in between changes nothing for them.
 *
 * A CARD THAT LEAVES TWO LEVEL AS THEY WERE HAS NO WORDS EITHER, and its draw does not stand: there is none. So an answer without words
 * takes back "could not be checked" and never the level sentence.
 *
 * A card the club refused, or whose answer was lost, says nothing about the draw, so it takes nothing back.
 *
 * WHAT THE SERVER SAYS WHEN THE DRAW WAS ASKED AND STANDS IS NOT WRITTEN HERE, because its shape is the builder's. It is read off the
 * real save over a database in memory: what the answer for a closed round holds that the answer for an open round does not
 * (`addsWhenItStands`). While that is nothing, no screen can know the draw was asked, and TC-4 is red for that reason.
 *
 * The real screens, on an answer for each card. Only what draws the holes is stood in for. Real rows and real waiting are
 * `a-corrected-card-meets-a-close-or-a-busy-tournament.audit.test.ts`.
 */

/* ── The ruling's words, written out and not imported ────────────────── */
const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
const NOT_CHECKED = "The knockout draw could not be checked just now, so the Bracket may be out of date. Press Check the draw on the Bracket.";
/** The two other ways the app says the draw has changed. Neither begins "The draw has changed. Look". */
const EVE_FOR_CAL = "The draw has changed: Eve Zz is in for Cal Zz. Look at the Bracket and tell the players.";
const BY_HANDICAP = "The draw has changed. Round 1 was scored by hand, so it takes the players by handicap, lowest first. Check on the Bracket that the right ones are in it, then tell the players.";
const LEVEL = "Players are level for the last qualifying place, so the draw waits until that is settled.";
const KEPT = "Who qualified has changed, but the draw is kept because a tie has a result.";
const MADE = "The draw is made. Look at the Bracket and tell the players.";
const SENTENCES = [MADE, CHANGED, NOT_CHECKED, EVE_FOR_CAL, BY_HANDICAP, LEVEL, KEPT];

/* ── The club ────────────────────────────────────────────────────────── */

type Row = Record<string, unknown>;
/**
 * What the club answers one save: "refused" in words, "lost" on the way, "stands" (asked, and the draw is as it was: see above),
 * "still level" (asked, and there is still no draw, for two are level as they were), nothing said, or a sentence.
 */
type Said = "refused" | "lost" | "stands" | "still level" | "" | (string & {});
type Extra = Record<string, unknown>;
const REFUSED = "The club did not take that card";
const club = vi.hoisted(() => ({
  signal: true,
  answers: {} as Record<string, ("refused" | "lost" | Record<string, unknown>)[]>,
  until: {} as Record<string, Promise<void>>,
  sent: [] as string[],
}));
type Hole = { onSet: (id: string, hole: number, v: number | null) => void };
const drawn = vi.hoisted(() => ({ now: null as null | { onSet: (id: string, hole: number, v: number | null) => void } }));

const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const who = vi.hoisted(() => ({ role: "admin" }));
/** What somebody else does as a match is being written. */
const race = vi.hoisted(() => ({ lands: null as (() => void) | null }));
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
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getSession: async () =>
    who.role === "admin"
      ? { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" }
      : { userId: "c", name: "zz p03", email: "p03@example.invalid", role: "player", viewRole: "player", eventId: "e", organizationId: "o" },
}));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("next/navigation", async (orig) => ({
  ...(await orig<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: Hole) => {
    drawn.now = props;
    return null;
  },
}));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("@/app/actions/courses", () => ({ setMatchCourse: async () => ({ ok: true }) }));
/** The three saves the screens send, answered as the row says. Everything else is the real thing. */
vi.mock("@/app/actions/tournament", async (orig) => {
  type Cells = (number | null)[];
  const REFUSAL = "The club did not take that card.";
  /** null where it is refused in words; a lost one throws, as no signal does. A save no row asked for has nothing to say. */
  const answer = async (id: string): Promise<Record<string, unknown> | null> => {
    if (!club.signal) throw new TypeError("Failed to fetch");
    club.sent.push(id);
    const next = club.answers[id]?.shift() ?? {};
    await club.until[id];
    if (next === "lost") throw new TypeError("Failed to fetch");
    return next === "refused" ? null : next;
  };
  return {
    ...(await orig<object>()),
    saveScorecard: async (_stage: string, id: string, sent: Cells) => {
      const extra = await answer(id);
      const unmarked = sent.map((v) => (v === null ? null : false));
      return extra ? { ok: true, stored: sent, storedPickUps: unmarked, ...extra } : { ok: false, refused: REFUSAL, conflict: { strokes: sent.map(() => null), pickUps: sent.map(() => null) } };
    },
    saveTeamScorecard: async (teamId: string, playerId: string, matchId: string, sent: Cells) => {
      const extra = await answer(`${teamId}:${matchId}:${playerId}`);
      return extra ? { ok: true, stored: sent, ...extra } : { ok: false, error: REFUSAL };
    },
    saveMatchScorecard: async (id: string, slot: string) => {
      const extra = await answer(`${id}:${slot}`);
      return extra ? { ok: true, ...extra } : { ok: false, error: REFUSAL };
    },
    saveMatchHoles: async () => ({ ok: true }),
  };
});

const T = await vi.importActual<typeof import("@/app/actions/tournament")>("@/app/actions/tournament");

/* ── A knockout in memory, for the real saves ────────────────────────── */

const P = (n: number) => `p0${n}`;
const CLOSED = new Date("2026-06-06T18:00:00Z");
const FOURS = new Array<number>(18).fill(4);
/** A whole card adding up to `total` on a par of 72. */
const strokes = (total: number): number[] => FOURS.map((par, i) => par + (i < total - 72 ? 1 : 0) - (i < 72 - total ? 1 : 0));
const event = () => fake.db.Event[0] as Row;
const firstRound = () => fake.db.Stage[0] as Row;

function theClub(stage: Row, ev: Row) {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.hooks.onLock = null;
  race.lands = null;
  who.role = "admin";
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz knockout", dates: "6 June 2026", course: "zz course", city: "", address: "", regDeadline: "", shareToken: "zz",
    status: "live", launchedAt: new Date("2026-06-01T00:00:00Z"), scoreEntryBy: "players", bracketMode: "single", qualifyMode: "overall",
    customPars: JSON.stringify(FOURS), customStrokeIndex: JSON.stringify(FOURS.map((_, i) => i + 1)), ...ev,
  });
  fake.add("Stage", { id: "s0", eventId: "e", position: 0, ...stage });
  fake.add("Stage", { id: "s1", eventId: "e", position: 1, type: "Bracket Stage", format: "Match Play" });
}
const player = (n: number, more: Row = {}) => fake.add("Player", { id: P(n), eventId: "e", name: `zz ${P(n)}`, handicap: 0, seed: n, email: `${P(n)}@example.invalid`, ...more });

/** Eight return 71 to 78 and four go through: 1 v 4 and 2 v 3. p08's 78 made a 79 leaves him last, so the draw stands. */
function medal(closed: boolean) {
  theClub({ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", closedAt: closed ? CLOSED : null }, { format: "stroke", qualifyOverall: 4, bracketDraw: JSON.stringify([1, 2, 3, 4].map(P)) });
  for (let i = 1; i <= 8; i++) {
    player(i);
    fake.add("Scorecard", { eventId: "e", stageId: "s0", playerId: P(i), strokes: JSON.stringify(strokes(70 + i)), status: "certified" });
  }
}
const holesWon = (by: "A" | "B", up: number) => FOURS.map((_, i): "A" | "B" | "H" => (i < up ? by : "H"));
/**
 * Four play each other and the better number wins each match 2 up: three wins, two, one and none, so p01 v p02. p03 really beat p02,
 * who then has one win to p03's two: p01 v p03. And p03 beating p04 by one and not by two moves nobody.
 */
function matches(closed: boolean) {
  theClub({ type: "Round Robin", format: "Match Play", scoringBasis: "gross", closedAt: closed ? CLOSED : null }, { format: "match", qualifyOverall: 2, bracketDraw: JSON.stringify([1, 2].map(P)) });
  fake.add("Group", { id: "g1", eventId: "e", name: "A", position: 1 });
  for (let i = 1; i <= 4; i++) player(i, { groupId: "g1" });
  for (const [i, [a, b]] of [[1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4]].entries())
    fake.add("Match", { id: `m${i}`, eventId: "e", stageId: "s0", groupId: "g1", round: 1, playerAId: P(a), playerBId: P(b), holes: JSON.stringify(holesWon("A", 2)), scoreStatus: "pending" });
}
const TWO_V_THREE = "m3";
const THREE_V_FOUR = "m5";

type RealAnswer = { ok: boolean; error?: string; said?: string };
/** These cards are certified, so the desk has said yes to its question first (26 Dec 2026). */
const theDeskMakesIt = async (n: number, total: number) => (await T.saveScorecard("s0", P(n), strokes(total), undefined, undefined, { certificate: "change" })) as RealAnswer;
const eighthIsLastEitherWay = async (closed: boolean) => {
  medal(closed);
  return theDeskMakesIt(8, 79);
};
/** p05's 75 made p04's 74, hole for hole, so no matching of cards parts them: two are level for the fourth place, and the draw is taken away. */
const fifthLevelWithFourth = () => theDeskMakesIt(5, 74);
/** Then the last man's card, which leaves them level. */
const eighthLeavesThemLevel = async (closed: boolean) => {
  medal(closed);
  await fifthLevelWithFourth();
  return theDeskMakesIt(8, 79);
};
const thirdWinsByOneAndNotTwo = async (closed: boolean) => {
  matches(closed);
  return (await T.saveMatchHoles(THREE_V_FOUR, holesWon("A", 1), [holesWon("A", 2)])) as RealAnswer;
};
/** What an answer holds beside the card itself. */
const THE_CARD = new Set(["stored", "storedPickUps", "revision", "status", "holes", "replaced", "match"]);
const beside = (answer: object): Extra => Object.fromEntries(Object.entries(answer).filter(([k, v]) => v !== undefined && !THE_CARD.has(k)));
/** What the answer says of the draw where it was asked and stands: whatever the same save into an open round does not say. */
async function addsWhenItStands(press: (closed: boolean) => Promise<RealAnswer>): Promise<Extra> {
  const open = beside(await press(false));
  const asked = beside(await press(true));
  return Object.fromEntries(Object.entries(asked).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(open[k])));
}
const stands: { card: Extra; match: Extra; stillLevel: Extra; fault: unknown } = { card: {}, match: {}, stillLevel: {}, fault: null };
beforeAll(async () => {
  try {
    stands.card = await addsWhenItStands(eighthIsLastEitherWay);
    stands.match = await addsWhenItStands(thirdWinsByOneAndNotTwo);
    stands.stillLevel = await addsWhenItStands(eighthLeavesThemLevel);
  } catch (err) {
    stands.fault = err; // thrown by the rows that need it, so the others still say what they say
  }
});

/* ── The three screens ───────────────────────────────────────────────── */

let phone: Awaited<ReturnType<typeof pressable>>;
const n = null;
const wait = (ms = 10) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const put = (id: string, hole: number, v: number | null) => act(() => drawn.now!.onSet(id, hole - 1, v));
const open = async (e: ReactElement) => {
  phone.show(<i />);
  phone.show(e);
  await wait();
};
const press = async (name: string | RegExp) => {
  phone.press(phone.button(name));
  await wait();
};
const four = { pars: [4, 4, 4, 4], strokeIndex: [1, 2, 3, 4], holes: 4 };
const NAMES = ["Ann Zz", "Bob Zz", "Cal Zz", "Dee Zz", "Fay Zz"];
const side = (i: number) =>
  ({ teamId: `t${i}`, teamName: `Side ${i}`, matchId: "m1", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0, cards: [{ playerId: `c${i}`, playerName: NAMES[i], handicap: 0, strokes: [n, n, n, n], pickedUp: [false, false, false, false] }] }) as never;
const match: EntryMatch = {
  id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Bob Zz", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
  holes: [n, n, n, n], status: "pending", aStrokes: [n, n, n, n], bStrokes: [n, n, n, n],
};
interface Screen {
  called: string;
  /** Its cards, in the order one press sends them. */
  cards: string[];
  show: ReactElement;
  /** The press that sends everything waiting. */
  sends: RegExp;
  /** A card here goes to the club as it is typed, so for one press to send two there was no signal as they were. */
  byItself: boolean;
  adds: "card" | "match";
}
const STROKE_CARDS: Screen = {
  called: "the stroke cards", cards: ["p0", "p1", "p2", "p3", "p4"], sends: /Save scorecard/, byItself: false, adds: "card",
  show: <StrokePlayEntry {...four} yards={[]} stageId="r1" players={NAMES.map((name, i) => ({ id: `p${i}`, name, handicap: 0 })) as never} cardsByPlayer={{ p0: [n, n, n, n], p1: [n, n, n, n], p2: [n, n, n, n], p3: [n, n, n, n], p4: [n, n, n, n] }} />,
};
const SIDES: Screen = {
  called: "the sides' cards", cards: ["t0:m1:c0", "t1:m1:c1", "t2:m1:c2", "t3:m1:c3", "t4:m1:c4"], sends: /Save scores/, byItself: false, adds: "card",
  show: <TeamEntryClient {...four} stageId="r1" round="Four-Ball" note="" pickUp teams={[0, 1, 2, 3, 4].map(side)} />,
};
const MATCH_CARD: Screen = {
  called: "the match card", cards: ["m1:A", "m1:B"], sends: /Save them now/, byItself: true, adds: "match",
  show: <ScoreEntryClient {...four} matches={[match]} format="Match Play" netMode isStaff scoreInput="gross-cards" />,
};
const typedAs = (s: Screen, card: string) => (s.byItself ? card.split(":")[1] : card);

/** The answer the club gives, as the server sends it to staff. */
const asSent = (s: Screen, said: Said): "refused" | "lost" | Extra => {
  if (said === "refused") return "refused";
  if (said === "lost") return "lost";
  if (said !== "stands" && said !== "still level") return said === "" ? {} : { said };
  if (stands.fault) throw stands.fault;
  return said === "still level" ? stands.stillLevel : stands[s.adds];
};
/** One press that sends a card for each answer, in that order. */
async function onePress(s: Screen, answers: readonly Said[]) {
  const cards = s.cards.slice(0, answers.length);
  await open(s.show);
  club.signal = !s.byItself;
  for (const [i, card] of cards.entries()) {
    put(typedAs(s, card), 1, 4 + i);
    await wait();
  }
  club.signal = true;
  expect(club.sent, "SET-UP: nothing is at the club before the press").toEqual([]);
  cards.forEach((card, i) => (club.answers[card] = [asSent(s, answers[i])]));
  await press(s.sends);
  expect(club.sent, "SET-UP: one press, and each card sent once").toEqual(cards);
}
/** Every sentence of the draw's on the screen, in the order it is read. */
const readOnScreen = (): string[] => {
  const text = phone.text();
  return SENTENCES.flatMap((words) => {
    const at: { from: number; words: string }[] = [];
    for (let from = text.indexOf(words); from >= 0; from = text.indexOf(words, from + 1)) at.push({ from, words });
    return at;
  })
    .sort((a, b) => a.from - b.from)
    .map((x) => x.words);
};

beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  Object.assign(club, { signal: true, answers: {}, until: {}, sent: [] });
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type Case = { called: string; answers: Said[]; shown: string[] };
const TWO: Case[] = [
  { called: "TC-1. the first changes the draw, the second could not be checked: both, in that order", answers: [CHANGED, NOT_CHECKED], shown: [CHANGED, NOT_CHECKED] },
  { called: "TC-2. the first changes it, and it stands after the second: still said", answers: [CHANGED, "stands"], shown: [CHANGED] },
  { called: "TC-3. both change it: said once", answers: [CHANGED, CHANGED], shown: [CHANGED] },
  { called: "TC-4. the first could not be checked, and it stands after the second: neither", answers: [NOT_CHECKED, "stands"], shown: [] },
  { called: "the first could not be checked, and the second changes it: only that it has changed", answers: [NOT_CHECKED, CHANGED], shown: [CHANGED] },
  // The second card asked nothing, so nobody has checked the draw since: the line is on the Bracket, and she is told.
  { called: "the first could not be checked, and the second is refused: still not checked", answers: [NOT_CHECKED, "refused"], shown: [NOT_CHECKED] },
  { called: "the first could not be checked, and the second is lost on the way: still not checked", answers: [NOT_CHECKED, "lost"], shown: [NOT_CHECKED] },
  { called: "the first changes it, and the second is lost on the way: still said", answers: [CHANGED, "lost"], shown: [CHANGED] },
  { called: "the first is refused, and the second changes it", answers: ["refused", CHANGED], shown: [CHANGED] },
  { called: "the first is lost on the way, and the second could not be checked", answers: ["lost", NOT_CHECKED], shown: [NOT_CHECKED] },
  // The app has three ways to say the draw has changed. Known by its first words and not by the whole sentence, or the other two are lost.
  { called: "the first brings somebody in for a disqualified player, and the second could not be checked: both", answers: [EVE_FOR_CAL, NOT_CHECKED], shown: [EVE_FOR_CAL, NOT_CHECKED] },
  { called: "the first draws a round scored by hand, and the second could not be checked: both", answers: [BY_HANDICAP, NOT_CHECKED], shown: [BY_HANDICAP, NOT_CHECKED] },
  { called: "the first changes it, and the second leaves two level: both, for both are true", answers: [CHANGED, LEVEL], shown: [CHANGED, LEVEL] },
  // The first took the draw away. The second has no words, and there is still no draw: what is on the screen is still so.
  { called: "the first leaves two level, and they are level after the second: still said", answers: [LEVEL, "still level"], shown: [LEVEL] },
  { called: "the first leaves two level, and the second parts them: only that the draw is made", answers: [LEVEL, MADE], shown: [MADE] },
  { called: "TC-6. the first makes the draw, and it stands after the second: still said", answers: [MADE, "stands"], shown: [MADE] },
  { called: "TC-7. the first makes the draw, the second could not be checked: both, in that order", answers: [MADE, NOT_CHECKED], shown: [MADE, NOT_CHECKED] },
  { called: "TC-8. the first makes the draw, the second leaves two level: only that they are level, for that draw is gone and nobody has heard of it", answers: [MADE, LEVEL], shown: [LEVEL] },
];
const ONE: Case[] = [
  { called: "made", answers: [MADE], shown: [MADE] },
  { called: "changed", answers: [CHANGED], shown: [CHANGED] },
  { called: "could not be checked", answers: [NOT_CHECKED], shown: [NOT_CHECKED] },
  { called: "stands", answers: ["stands"], shown: [] },
  { called: "a player's own save, which the club tells nothing of the draw", answers: [""], shown: [] },
];
const THREE: Case[] = [
  { called: "changed, could not be checked, stands: only that it has changed", answers: [CHANGED, NOT_CHECKED, "stands"], shown: [CHANGED] },
  { called: "changed, kept for a result, could not be checked: the one between is not said", answers: [CHANGED, KEPT, NOT_CHECKED], shown: [CHANGED, NOT_CHECKED] },
  { called: "could not be checked, changed, could not be checked: each once, the change first", answers: [NOT_CHECKED, CHANGED, NOT_CHECKED], shown: [CHANGED, NOT_CHECKED] },
  { called: "changed in two wordings, could not be checked: the later wording, then that", answers: [EVE_FOR_CAL, CHANGED, NOT_CHECKED], shown: [CHANGED, NOT_CHECKED] },
  { called: "made, changed, level: only level, for the players had no draw before this press", answers: [MADE, CHANGED, LEVEL], shown: [LEVEL] },
  { called: "made, level, and level as they were: only level, though the last answer has no words", answers: [MADE, LEVEL, "still level"], shown: [LEVEL] },
  // The draw that was made is gone and nobody heard of it; level is how it stood before a card nobody has checked.
  { called: "TC-9. made, level, could not be checked: only that it could not be checked", answers: [MADE, LEVEL, NOT_CHECKED], shown: [NOT_CHECKED] },
  { called: "level, made, level: only level", answers: [LEVEL, MADE, LEVEL], shown: [LEVEL] },
  { called: "changed, level, made: only that the draw is made", answers: [CHANGED, LEVEL, MADE], shown: [MADE] },
  { called: "could not be checked, refused, stands: the third checked for the first", answers: [NOT_CHECKED, "refused", "stands"], shown: [] },
  { called: "could not be checked, stands, lost: the second checked for the first", answers: [NOT_CHECKED, "stands", "lost"], shown: [] },
];
/** The players had a draw before this press and hold it still. The draw made between is gone, with everything said since it was made. */
const MORE: Case[] = [
  { called: "four cards. TC-10. changed, level, made, level: changed, then level", answers: [CHANGED, LEVEL, MADE, LEVEL], shown: [CHANGED, LEVEL] },
  { called: "five cards. TC-11. changed, level, made, changed in other words, level: the FIRST change, then level", answers: [CHANGED, LEVEL, MADE, EVE_FOR_CAL, LEVEL], shown: [CHANGED, LEVEL] },
];
const allTaken = (answers: Said[]) => !answers.some((a) => a === "refused" || a === "lost");

describe.each([STROKE_CARDS, SIDES, MATCH_CARD])("one press on $called", (screen) => {
  const says = async ({ answers, shown }: Case) => {
    await onePress(screen, answers);
    expect(readOnScreen()).toEqual(shown);
    if (allTaken(answers)) expect(phone.text(), "beside Saved.").toContain(["Saved", ...(shown.length > 0 ? [`. ${shown.join(" ")}`] : [])].join(""));
    if (answers.includes("refused")) expect(phone.text(), "CONTROL: the card not taken is said").toContain(REFUSED);
  };

  it.each(TWO)("two cards. $called", says);
  it.each(ONE)("TC-5 CONTROL. one card, one sentence: $called", says);
  it.each(screen.cards.length < 3 ? [] : THREE)("three cards. $called", says);
  it.each(screen.cards.length < 5 ? [] : MORE)("$called", says);

  /** The draw as it now is. In both orders, so neither the first one nor a favourite passes; and made then changed is one piece of news. */
  it.each([
    { called: "by name, then plainly", answers: [EVE_FOR_CAL, CHANGED] },
    { called: "plainly, then by name", answers: [CHANGED, EVE_FOR_CAL] },
    { called: "made, then changed", answers: [MADE, CHANGED] },
  ])("two cards, two wordings of the news, $called: the last one, once", async ({ answers }) => {
    await onePress(screen, answers);
    expect(readOnScreen()).toEqual([answers[1]]);
    expect(phone.text().split("The draw has changed"), "said once").toHaveLength(2);
  });

  it("the next press answers for itself: the last one's change is not said again", async () => {
    await onePress(screen, [CHANGED, NOT_CHECKED]);
    club.sent.length = 0;
    club.answers[screen.cards[0]] = [asSent(screen, "stands")];
    put(typedAs(screen, screen.cards[0]), 2, 5);
    if (!screen.byItself) await press(screen.sends);
    await wait();
    expect(club.sent.length, "SET-UP: it was sent").toBeGreaterThan(0);
    expect(readOnScreen()).toEqual([]);
  });
});

/**
 * A MATCH TAPPED IN AT THE COURSE'S PACE. Every stroke is a save of its own, and the screen says "Saving…" until the last of them is
 * answered. The first changes the draw, and its answer comes while the second is still out. A third stroke then starts: nothing has
 * been shown yet, so what the first one did must be there when the screen does speak.
 */
it("the match card, three strokes one behind the other: what the first did to the draw is said once they are all in", async () => {
  await open(MATCH_CARD.show);
  let answerTheSecond = () => {};
  club.until["m1:B"] = new Promise<void>((r) => (answerTheSecond = r));
  club.answers["m1:A"] = [{ said: CHANGED }, asSent(MATCH_CARD, "stands")];
  club.answers["m1:B"] = [asSent(MATCH_CARD, "stands")];
  put("A", 1, 4);
  put("B", 1, 5);
  await wait();
  expect([club.sent, phone.text().includes("Saving")], "SET-UP: the first is answered and the second is out").toEqual([["m1:A", "m1:B"], true]);
  put("A", 2, 4);
  answerTheSecond();
  await wait();
  await wait();
  expect(club.sent, "SET-UP: all three went").toEqual(["m1:A", "m1:B", "m1:A"]);
  expect(readOnScreen()).toEqual([CHANGED]);
});

/* ── The real answers ────────────────────────────────────────────────── */

/** The tournament is busy from the moment the round is marked, which is just before its draw is asked: the save itself is in. */
const busyForTheAsk = () => {
  fake.hooks.onLock = () => {
    if (firstRound().drawOwedAt) throw new Error("canceling statement due to lock timeout");
  };
};
/** p03 beat p02 after all. */
const thirdBeatSecond = async () => (await T.saveMatchHoles(TWO_V_THREE, holesWon("B", 2), [holesWon("A", 2)])) as RealAnswer;

describe("what the club answers a save", () => {
  beforeEach(() => void vi.useRealTimers()); // the real saves, with no screen to wait for

  it.each([
    { called: "a stroke card", save: eighthIsLastEitherWay },
    { called: "a match", save: thirdWinsByOneAndNotTwo },
  ])("$called, the draw asked and standing: no words, and the answer says it was asked, which a save into an open round does not", async ({ save }) => {
    const asked = await save(true);
    expect([asked.ok, asked.said ?? "", firstRound().drawOwedAt], "CONTROL: taken, nothing to tell, and nothing owed").toEqual([true, "", null]);
    const unasked = await save(false);
    expect(unasked.ok, "CONTROL: taken").toBe(true);
    expect(beside(asked), "the screen cannot know that the draw was checked, so it goes on saying that it was not").not.toEqual(beside(unasked));
  });

  it("a card that leaves two level as they were: no words, as one card alone has none, and the answer says the draw was asked", async () => {
    medal(true);
    const level = await fifthLevelWithFourth();
    expect([level.said, event().bracketDraw], "SET-UP: two are level, and the draw is taken away").toEqual([LEVEL, ""]);
    const asked = await eighthLeavesThemLevel(true);
    expect([asked.ok, asked.said ?? "", event().bracketDraw, firstRound().drawOwedAt], "CONTROL: taken, nothing new to tell, still no draw, and nothing owed").toEqual([true, "", "", null]);
    const unasked = await eighthLeavesThemLevel(false);
    expect(unasked.ok, "CONTROL: taken").toBe(true);
    expect(beside(asked), "the screen cannot know that the draw was checked").not.toEqual(beside(unasked));
  });

  it("a match saved while the tournament is busy: the one sentence, and nothing that says the draw was asked", async () => {
    const adds = await addsWhenItStands(thirdWinsByOneAndNotTwo);
    matches(true);
    busyForTheAsk();
    const answer = await thirdBeatSecond();
    expect(answer).toMatchObject({ ok: true, said: NOT_CHECKED });
    expect([event().bracketDraw, firstRound().drawOwedAt], "CONTROL: the old draw, and owed a check").toEqual([JSON.stringify([P(1), P(2)]), expect.any(Date)]);
    const got = beside(answer);
    expect(Object.entries(adds).filter(([k, v]) => JSON.stringify(got[k]) === JSON.stringify(v)), "busy, and answered as if it had been checked").toEqual([]);
  });

  it("TC-5. a player's own save, landing as the round is closed: the draw is asked, and the player's answer is the one an open round gives", async () => {
    matches(false);
    who.role = "player";
    const open = await thirdBeatSecond();
    expect(open.ok, "SET-UP: the player may keep the match").toBe(true);
    matches(false);
    who.role = "player";
    race.lands = () => void (firstRound().closedAt = CLOSED);
    const closing = await thirdBeatSecond();
    expect(event().bracketDraw, "CONTROL: the draw was asked, and has changed").toBe(JSON.stringify([P(1), P(3)]));
    expect(closing, "a player is told nothing of the draw, by any field").toEqual(open);
  });
});

it("a match on Score entry says the draw was not checked, and the button it names is the Bracket's, which answers", async () => {
  vi.useRealTimers(); // the real save, and further down the real press, each waiting for real
  matches(true);
  busyForTheAsk();
  const answer = await thirdBeatSecond();
  const owed = firstRound().drawOwedAt as Date | null;
  expect(owed, "the Bracket has its line only while the round is owed a check").not.toBeNull();
  const mark = owed!.toISOString();

  vi.useFakeTimers();
  await open(MATCH_CARD.show);
  club.answers["m1:A"] = [beside(answer)];
  put("A", 1, 4);
  await wait();
  expect(phone.text()).toContain(`Saved. ${NOT_CHECKED}`);
  const named = /Press ([^.]+) on the Bracket\./.exec(answer.said ?? "")?.[1] ?? "no button is named";

  phone.show(<DrawNotChecked owed={mark} />);
  const button = phone.button(named);
  fake.hooks.onLock = null;
  vi.useRealTimers();
  phone.press(button);
  for (let i = 0; i < 400 && !phone.text().includes("The draw has changed"); i += 1) await act(() => new Promise<void>((r) => void setTimeout(r, 5)));
  expect(readOnScreen()).toEqual([CHANGED]);
  expect([event().bracketDraw, firstRound().drawOwedAt]).toEqual([JSON.stringify([P(1), P(3)]), null]);
});
