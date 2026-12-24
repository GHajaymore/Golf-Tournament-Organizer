import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { MatchFollow } from "@/components/PlayGroupKeeping";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { concessionBeneathWords } from "@/lib/domain/concession-kept";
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

describe.each(CARDS)("%s", (_card, screen) => {
  const said = (m: KeptMatch) => words(renderToStaticMarkup(screen(m)));
  it("says that Ben conceded, that the scores decide, and what to do if one is wrong", () => {
    expect(said(match(WON, LINE))).toContain(LINE);
  });
  it("says it once, and nothing of the kind where nobody conceded", () => {
    expect(said(match(WON, LINE)).split("conceded this match").length - 1).toBe(1);
    expect(said(match(WON))).not.toContain("conceded");
  });
  it("stops saying it where the holes on this screen no longer make a winner", () => {
    expect(said(match(TWO_UP, LINE))).not.toContain("so the scores decide");
  });
});

describe("the desk", () => {
  let desk: Awaited<ReturnType<typeof pressable>>;
  const wait = (ms = 10) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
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
