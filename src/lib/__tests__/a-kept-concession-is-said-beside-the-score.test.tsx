import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { MatchFollow } from "@/components/PlayGroupKeeping";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { concessionBeneathWords, concessionLineHolds } from "@/lib/domain/concession-kept";
import type { HoleResult } from "@/lib/domain/types";
import type { KeptMatch } from "@/lib/services/match-card";
import { act, pressable } from "./pressable";

/**
 * A CONCESSION KEPT BENEATH A WON CARD IS SAID BESIDE THE SCORE (Golf's ruling, 20 Dec 2026): on the card kept by taps, the card kept
 * by strokes, the card a phone only follows, and at the desk, where Undo concession is offered too. The screens are the real ones; what
 * the club sends each of them is asked on real rows by `a-concession-is-not-lost-to-one-score.audit.test.ts`.
 *
 * Ann was 2 up after 16 and Ben conceded; a score on 17 then made her the winner, 3&1.
 */
const forfeits = vi.hoisted(() => ({ sent: [] as unknown[][] }));
vi.mock("@/app/actions/tournament", () => {
  const ok = async () => ({ ok: true });
  return {
    saveMatchHoles: ok, saveMatchScorecard: ok, saveScorecard: ok, saveScorecards: ok, saveTeamScorecard: ok, saveTeamScorecards: ok,
    reopenMatch: ok, applyMatchResult: ok, clearMatch: ok, confirmMatch: ok, confirmMatches: ok, disputeMatch: ok,
    forfeitMatch: async (...args: unknown[]) => (forfeits.sent.push(args), { ok: true }),
    readScorecardPhoto: vi.fn(), approveScorecard: vi.fn(),
  };
});
vi.mock("@/app/actions/courses", () => ({ setMatchCourse: async () => ({ ok: true }) }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

const ANN = "zz-Ann Ash";
const BEN = "zz-Ben Birch";
const TWO_UP: HoleResult[] = ["A", "A", ...new Array<HoleResult>(14).fill("H"), null, null];
const WON: HoleResult[] = [...TWO_UP.slice(0, 16), "A", null];
const LINE = `${BEN} conceded this match. The scores now make ${ANN} the winner, 3&1, so the scores decide. If a score is wrong, put it right and the concession stands again.`;
/** Put right on this screen: 17 halved is still a card won, 2&1; and 17 to Ben is not won, 1 up with 1 to play. */
const HALVED_17: HoleResult[] = [...TWO_UP.slice(0, 16), "H", null];
const LINE_2_AND_1 = LINE.replace("3&1", "2&1");
/** A hole each and sixteen halves: over, and nobody won it. */
const ALL_SQUARE: HoleResult[] = ["A", "B", ...new Array<HoleResult>(16).fill("H")];
/**
 * A shotgun, off the 10th, and the same match off the 1st. Ann wins the first two holes played, thirteen are halved, and she wins the
 * sixteenth played: 3 up with two to play, 3&2 (Rule 3.2a(3)). That hole is the 7th, the 8th and 9th still to be played; or the 16th.
 */
const HALVES = (n: number) => new Array<HoleResult>(n).fill("H");
const OFF_THE_10TH: HoleResult[] = [...HALVES(6), "A", null, null, "A", "A", ...HALVES(7)];
const OFF_THE_1ST: HoleResult[] = ["A", "A", ...HALVES(13), "A", null, null];
const LINE_3_AND_2 = LINE.replace("3&1", "3&2");
const FOURS = new Array<number>(18).fill(4);
const INDEX = Array.from({ length: 18 }, (_, i) => i + 1);

const match = (holes: HoleResult[], concededLine?: string): KeptMatch => ({
  id: "zz-match", aId: "ann", bId: "ben", aName: ANN, bName: BEN, aPlayers: [ANN], bPlayers: [BEN],
  aTeam: "", bTeam: "", aHandicap: 0, bHandicap: 0, holes, resultOnly: null, ...(concededLine ? { concededLine } : {}),
});
const ok = async () => ({ ok: true });
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const drawnFor = { sides: { ids: ["", ""] as [string, string], names: [ANN, BEN] as [string, string] }, drawnAgain: false, kept: null };
const CARDS: [string, (m: KeptMatch) => ReactElement][] = [
  ["a card kept by taps", (m) => <MatchKeeper {...drawnFor} match={m} holes={18} pars={FOURS} saveHoles={ok} saveResult={ok} />],
  [
    "a card kept by strokes",
    (m) => (
      <MatchStrokeKeeper {...drawnFor} match={m} card={{ strokes: FOURS, shots: [], sideBall: false, pickUps: false }} submitWhole={false} holes={18} pars={FOURS} yards={[]} strokeIndex={INDEX} firstHole={1} stageId="zz-s" holderId="ann" holderName={ANN} save={ok as never} />
    ),
  ],
  ["a card this phone only follows", (m) => <MatchFollow match={m} holes={18} />],
];

it("CONTROL: the line drawn here is the rule's own", () => {
  const under = JSON.stringify({ over: JSON.stringify(WON), conceded: "ben" });
  expect(concessionBeneathWords({ playerAId: "ann", playerBId: "ben", holes: JSON.stringify(WON), forfeitedBy: "", absentSide: "", under }, 1, { a: ANN, b: BEN })).toBe(LINE);
});

/** The one question all four screens ask of the line they were sent (the Principal Engineer's review, 24 Dec 2026, finding 1). */
describe("the line is true of the holes on the screen", () => {
  /** Ann a hole up from the 1st, Ben from the 2nd, and halved to the 17th. The 18th decides. */
  const last = (h: HoleResult): HoleResult[] => ["A", "B", ...new Array<HoleResult>(15).fill("H"), h];
  it.each([
    ["CONTROL: the holes as the club sent them", WON, WON, true],
    ["CONTROL: sent without the hole nobody has played", WON.slice(0, 17), WON, true],
    ["18 put right to a half: all square after 18", last("B"), last("H"), false],
    ["18 changed to Ann's: the other winner", last("B"), last("A"), false],
    ["17 changed to a half: Ann still, by another margin", WON, HALVED_17, false],
    ["17 given to Ben: under way again", WON, [...TWO_UP.slice(0, 16), "B", null], false],
    ["all square after 18 at the club too", ALL_SQUARE, ALL_SQUARE, false],
  ] as [string, HoleResult[], HoleResult[], boolean][])("%s", (_what, sent, onScreen, holds) => {
    expect(concessionLineHolds({ holes: sent }, onScreen)).toBe(holds);
  });
  it.each([
    ["off the 10th, won 3&2 on the 7th", 10, OFF_THE_10TH, true],
    ["off the 10th, the 7th put right to a half: 2 up with two to play", 10, [...HALVES(7), ...OFF_THE_10TH.slice(7)], false],
    ["CONTROL: the same match off the 1st, won 3&2 on the 16th", 1, OFF_THE_1ST, true],
    ["CONTROL: the card off the 10th read from the 1st: the 8th is still to be played", 1, OFF_THE_10TH, false],
  ] as [string, number, HoleResult[], boolean][])("is worked in the order the match was played: %s", (_what, startHole, sent, holds) => {
    expect(concessionLineHolds({ holes: sent, startHole }, sent)).toBe(holds);
  });
});

describe.each(CARDS)("%s", (_card, screen) => {
  const said = (m: KeptMatch) => words(renderToStaticMarkup(screen(m)));
  it("says that Ben conceded, that the scores decide, and what to do if one is wrong", () => {
    expect(said(match(WON, LINE))).toContain(LINE);
  });
  it("says it once, and nothing of the kind where nobody conceded", () => {
    expect(said(match(WON, LINE)).split("conceded this match").length - 1).toBe(1);
    expect(said(match(WON))).not.toContain("conceded");
  });
  it("a match off the 10th won on the 7th: said, with two holes still to play; CONTROL: off the 1st the same card is not won", () => {
    expect(said({ ...match(OFF_THE_10TH, LINE_3_AND_2), startHole: 10 })).toContain(LINE_3_AND_2);
    expect(said({ ...match(OFF_THE_1ST, LINE_3_AND_2), startHole: 1 })).toContain(LINE_3_AND_2);
    expect(said({ ...match(OFF_THE_10TH, LINE_3_AND_2), startHole: 1 })).not.toContain("conceded this match");
  });
  it("stops saying it where the holes on this screen no longer make a winner", () => {
    expect(said(match(TWO_UP, LINE))).not.toContain("so the scores decide");
  });
  it("all square after 18 is over and nobody has won it: nothing said", () => {
    expect(said(match(ALL_SQUARE, LINE))).not.toContain("conceded this match");
  });
});

/** While the concession decides the match, the card kept by taps says who conceded over the way on. The line beside the score opens with the same words. */
describe("a concession that stands over a card its own side has won, on the card kept by taps", () => {
  const SHORT = `${ANN} conceded this match, so ${BEN} is the winner.`;
  const LONG = `${SHORT} The scores on this card make ${ANN} the winner, 3&1, but the concession stands. If that is wrong, tell the organizer.`;
  const card = (m: KeptMatch) =>
    words(renderToStaticMarkup(<MatchKeeper {...drawnFor} match={{ ...m, concededBy: { side: "A", absent: false } }} holes={18} pars={FOURS} saveHoles={ok} saveResult={ok} next={<a href="/me">Back to today</a>} />));
  it.each([
    ["the card won: the whole line", WON, LONG],
    ["the card not won: only who conceded", TWO_UP, SHORT],
  ])("says who conceded once, and keeps the way on: %s", (_what, holes, says) => {
    const drawn = card(match(holes, LONG));
    expect(drawn).toContain(says);
    expect(drawn.split("conceded this match").length - 1).toBe(1);
    expect(drawn.includes("but the concession stands")).toBe(says === LONG);
    expect(drawn).toContain("Back to today");
  });
});

const wait = (ms = 10) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("a tap on the card kept by taps", () => {
  let phone: Awaited<ReturnType<typeof pressable>>;
  beforeEach(async () => {
    vi.useFakeTimers();
    phone = await pressable(<i />);
  });
  afterEach(() => {
    phone.close();
    vi.useRealTimers();
  });
  const saveHoles = async (_id: string, holes: HoleResult[]) => ({ ok: true, holes });
  const open = async (m: KeptMatch) => {
    phone.show(<MatchKeeper {...drawnFor} match={m} holes={18} pars={FOURS} saveHoles={saveHoles} saveResult={ok} />);
    await wait(1_500);
  };

  it("changes the holes before the club has them, and the line goes; its own save brings the club's holes and line together, and it is said again", async () => {
    await open(match(WON, LINE));
    expect(phone.text(), "CONTROL: holes as sent").toContain(LINE);
    phone.press(phone.button(/^Hole 17, /));
    phone.press(phone.button("Hole 17 halved"));
    expect(phone.text(), "CONTROL: the tap is on the card, and won by another margin").toContain("Match over");
    expect(phone.text(), "3&1 was said over a card that reads 2&1").not.toContain("conceded this match");
    await wait(1_500);
    await open(match(HALVED_17, LINE_2_AND_1));
    expect(phone.text()).toContain(LINE_2_AND_1);
  });
});

describe("the desk", () => {
  let desk: Awaited<ReturnType<typeof pressable>>;
  beforeEach(async () => {
    vi.useFakeTimers();
    forfeits.sent = [];
    desk = await pressable(<i />);
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  });
  afterEach(() => {
    desk.close();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const open = async (over: Partial<EntryMatch>, isAdmin = true) => {
    const blank = new Array<null>(18).fill(null);
    const one: EntryMatch = {
      id: "m1", aId: "ann", bId: "ben", aName: ANN, bName: BEN, aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
      holes: WON, status: "pending", aStrokes: blank, bStrokes: blank, ...over,
    };
    desk.show(<ScoreEntryClient pars={FOURS} strokeIndex={INDEX} matches={[one]} format="Match Play" isStaff isAdmin={isAdmin} scoreInput="hole-results" />);
    await wait();
  };

  it("says it beside the score, and offers Undo concession, which takes back the one kept beneath", async () => {
    await open({ concededLine: LINE });
    expect(desk.text()).toContain(LINE);
    desk.press(desk.button(/Undo concession/));
    await wait();
    expect(desk.text()).toContain("The scores decide the match, and the concession does not come back.");
    desk.press(desk.button(/Undo it/));
    await wait();
    expect(forfeits.sent.map((a) => a.slice(0, 2))).toEqual([["m1", ""]]);
  });
  it("a tap changes the holes, and the line goes; the save brings holes and line together, and it is said again", async () => {
    await open({ concededLine: LINE });
    expect(desk.text(), "CONTROL: holes as sent").toContain(LINE);
    desk.press(desk.button("Hole 17 halved"));
    expect(desk.text(), "3&1 was said over a card that reads 2&1").not.toContain("conceded this match");
    await wait(1_500);
    await open({ holes: HALVED_17, concededLine: LINE_2_AND_1 });
    expect(desk.text()).toContain(LINE_2_AND_1);
  });
  it("all square after 18 is over and nobody has won it: nothing said", async () => {
    await open({ holes: ALL_SQUARE, concededLine: LINE });
    expect(desk.text(), "CONTROL: the match is on the screen, over").toContain("Final");
    expect(desk.text()).not.toContain("conceded this match");
  });
  it("a match off the 10th won on the 7th: said, with two holes still to play; CONTROL: off the 1st the same card is not won", async () => {
    await open({ holes: OFF_THE_10TH, startHole: 10, concededLine: LINE_3_AND_2 });
    expect(desk.text()).toContain(LINE_3_AND_2);
    await open({ holes: OFF_THE_10TH, startHole: 1, concededLine: LINE_3_AND_2 });
    expect(desk.text(), "CONTROL: the match is on the screen").toContain(BEN);
    expect(desk.text()).not.toContain("conceded this match");
  });
  it("an assistant is told, and is offered no press the club would refuse", async () => {
    await open({ concededLine: LINE }, false);
    expect(desk.text()).toContain(LINE);
    expect(desk.text()).not.toContain("Undo concession");
  });
  it("CONTROL: a card won with nobody's concession says nothing and offers no Undo; one conceded on the course still does", async () => {
    await open({});
    expect(desk.text()).not.toMatch(/conceded this match|Undo concession/);
    await open({ holes: TWO_UP, forfeitedBy: "ben" });
    expect(desk.text()).toContain("Undo concession");
    expect(desk.text()).not.toContain("so the scores decide");
  });
});
