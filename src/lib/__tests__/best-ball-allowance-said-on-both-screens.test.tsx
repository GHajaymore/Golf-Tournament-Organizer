import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { drawnWords } from "./drawn-words";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
// A click is the only thing that calls an action; a render only holds them.
function actionModule() {
  return new Proxy({}, { get: (_t, key) => (typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined) }) as Record<string, unknown>;
}
vi.mock("@/app/actions/teams", actionModule);
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/committee-figure", actionModule);

import { TeamsClient } from "@/components/TeamsClient";
import { RoundTeamScoring } from "@/components/RoundTeamScoring";
import { NeedsStrokesBand, type BandPlayer } from "@/components/NeedsStrokesBand";
import { bestBallAllowanceSaid, recommendedAllowance, type BestBallSheetPriced } from "@/lib/round-allowance";

/**
 * A BEST BALL ROUND'S ALLOWANCE, IN THE SAME WORDS ON EVERY SCREEN THAT STATES IT (N-BB2, 12 Dec 2026).
 *
 * The allowance is each SIDE's: a four counting one ball plays Appendix C's 75%, a three 85% by club convention, and a
 * side that has begun keeps the figure it has (golfpro-f1515-1). Teams & pairs said "Handicap allowance 85%" over
 * fours playing 75%; the band that gives a player his strokes worked them at 85% for a man on a 75% side; the round's
 * card said "set for each side" in a round where every side plays the figure the round began at. Each is asked here by
 * what it SAYS, from the sides a round could have.
 */
const STROKE = "Stroke Play Round";
const MATCH = "Round Robin";
const sides = (...s: { size: number; pct: number }[]): BestBallSheetPriced => ({ sizes: s.map((x) => x.size), countBest: 1, pinned: false, sides: s });
const FOUR = { size: 4, pct: 75 };
const FOUR_KEEPING_85 = { size: 4, pct: 85 };
const THREE_KEEPING_75 = { size: 3, pct: 75 };
const THREE = { size: 3, pct: 85 };

const textOf = (html: string) => drawnWords(html).replaceAll("&#x27;", "'").replaceAll("&amp;", "&");

function saidOn(sheet: BestBallSheetPriced | null, over: { type?: string; handicapAllowance?: number; format?: string } = {}) {
  const s = { format: over.format ?? "Best Ball", type: over.type ?? STROKE, handicapAllowance: over.handicapAllowance ?? 0 };
  const shared = {
    name: s.format,
    allowance: s.handicapAllowance || recommendedAllowance(s.format, s.type),
    recommendedAllowance: recommendedAllowance(s.format, s.type),
    allowanceOverridden: s.handicapAllowance > 0,
    allowanceIsConvention: false,
    bestBall: bestBallAllowanceSaid(s, sheet),
    shares: null,
    recommendedShares: null,
    sharesOverridden: false,
    countBest: 1,
    countBestOverridden: false,
  };
  const teams = textOf(
    renderToStaticMarkup(
      <TeamsClient matchesHere={false} drawnAsNextRound={false} teeTimesHref="/foursomes?round=r1" rounds={[{ id: "r1", label: "R1", format: s.format }]} activeRoundId="r1"
        format={{ ...shared, desc: "", min: 2, max: 4, sharesOneCard: false, maxCountBest: 4 }}
        teams={[]} problems={[]} unassigned={[]} matchCount={0} drawsMatches={false} />,
    ),
  );
  const card = textOf(
    renderToStaticMarkup(
      <RoundTeamScoring stageId="r1" info={{ ...shared, maxSide: 4, entryChoices: ["side-only"], entryMode: "side-only", sideOnlyCost: null, fixedReason: "" }} />,
    ),
  );
  return { teams, card };
}

describe("the round's card and Teams & pairs say each side's figure", () => {
  it.each([
    ["two fours", sides(FOUR, FOUR), "set for each side: every side plays 75%"],
    ["a four and a three", sides(FOUR, THREE), "set for each side: 75% for sides of 4, 85% for sides of 3"],
    ["a four that keeps 85 beside one that plays 75", sides(FOUR, FOUR_KEEPING_85), "set for each side: 75% for sides of 4, 85% kept by a side of 4"],
    ["a three that keeps the four's 75 beside a fresh three", sides(THREE, THREE_KEEPING_75), "set for each side: 85% for sides of 3, 75% kept by a side of 3"],
    ["only a four that keeps 85", sides(FOUR_KEEPING_85), "set for each side: every side plays 85%"],
  ])("%s", (_what, sheet, words) => {
    const { teams, card } = saidOn(sheet);
    expect(card).toContain(`Handicap allowance ${words}.`);
    expect(teams).toContain(`Handicap allowance ${words} · best 1 of 4 — set on Rounds & formats.`);
  });

  it("a four that keeps 85 is nowhere said to play 75", () => {
    const { teams, card } = saidOn(sides(FOUR_KEEPING_85));
    expect(teams).not.toContain("75%");
    expect(card).not.toContain("75%");
  });

  it("no sides drawn: no figure is stated, because none is true yet", () => {
    const { teams, card } = saidOn(null);
    for (const t of [teams, card]) {
      expect(t).toContain("Handicap allowance set for each side, by its size and how many scores count");
      expect(t).not.toContain("%");
    }
  });

  it("a round that keeps the figure it began at says that one figure: 85, and 90 in a match", () => {
    const pinned = { ...sides({ size: 4, pct: 85 }), pinned: true };
    expect(saidOn(pinned).card).toContain("Handicap allowance 85% on every side, the figure the round began at.");
    expect(saidOn(pinned).teams).toContain("Handicap allowance 85% on every side, the figure the round began at ·");
    expect(saidOn({ ...pinned, sides: [{ size: 4, pct: 90 }] }, { type: MATCH }).card).toContain("Handicap allowance 90% on every side, the figure the round began at.");
  });

  it("a committee's figure is on every side, in place of each side's own, never of one usual 85%", () => {
    const { teams, card } = saidOn(sides(FOUR, THREE), { handicapAllowance: 80 });
    for (const t of [teams, card]) {
      expect(t).toContain("Handicap allowance 80% on every side, set by your committee in place of each side's own figure");
      expect(t).not.toContain("85%");
    }
    const own = (sheet: BestBallSheetPriced | null) => bestBallAllowanceSaid({ format: "Best Ball", type: STROKE, handicapAllowance: 80 }, sheet)?.ownFigures;
    // What "Back to …" goes back to.
    expect(own(sides(FOUR, THREE))).toBe("each side's own figure");
    expect(own({ ...sides(FOUR), pinned: true })).toBe("85%");
  });

  it("CONTROL: a four-ball, whose one figure is true, says it as before", () => {
    const { teams, card } = saidOn(null, { format: "Four-Ball" });
    expect(card).toContain("Handicap allowance 85% — the recommended allowance for this format.");
    expect(teams).toContain("Handicap allowance 85% · best 1 of 4");
  });
});

describe("giving strokes to a player with no handicap index works them at his side's figure", () => {
  const player = (id: string, allowance: number | null): BandPlayer => ({ id, name: `zz-${id}`, mode: "give", member: 0, memberExact: 0, parStrokes: 0, allowance });
  const band = (format: string, handicapAllowance: number, players: BandPlayer[]) =>
    textOf(
      renderToStaticMarkup(
        <NeedsStrokesBand rounds={[{ stageId: "r1", label: "Round 1", sideGame: false, pricing: { format, type: STROKE, scoringBasis: "net", handicapAllowance }, players }]} />,
      ),
    );
  it("a man on a four is told net at 75%, not the round's 85%", () => {
    expect(band("Best Ball", 0, [player("ann", 75)])).toContain("this round is scored net at 75%.");
  });
  it("players on sides at different figures are told each side has its own", () => {
    const text = band("Best Ball", 0, [player("ann", 75), player("bob", 85)]);
    expect(text).toContain("this round is scored net at each side's own allowance.");
    expect(text).not.toContain("85%");
  });
  it("CONTROLS: a committee's figure, a player on no side, and another format", () => {
    expect(band("Best Ball", 80, [player("ann", 75), player("bob", 85)])).toContain("scored net at 80%.");
    expect(band("Best Ball", 0, [player("ann", null)])).toContain("scored net at 85%.");
    expect(band("Stroke Play", 0, [player("ann", 95)])).toContain("scored net at 95%.");
  });
});
