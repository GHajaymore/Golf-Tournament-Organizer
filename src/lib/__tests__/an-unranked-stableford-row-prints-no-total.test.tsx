import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LeaderboardTable, type StandingRow } from "@/components/LeaderboardTable";
import { PlayerLeaderboard } from "@/components/PlayerLeaderboard";
import { CLONED_EVENT_FIELDS } from "@/lib/services/clone";
import { readSource } from "./source";

/**
 * A STABLEFORD ROW THE SINK UNRANKED FOR A ROUND IT HAS NO CARD FOR PRINTS NO OVERALL TOTAL (B152-c, QA ruling of 30 Nov
 * 2026). "No total and no place" means the total cell is empty, as stroke play's unranked row: printing his points there read
 * as UNSORTED beneath the ranked rows (round G726-1, rows 101 to 120), and a member would read it the same way. The words
 * stay ("Not ranked — didn't play Round 1"); a withdrawn or ranked row prints its figure.
 */
const row = (id: string, over: Partial<StandingRow> = {}): StandingRow => ({
  id, rank: 1, ranked: true, started: true, name: `zz Player ${id}`, flight: "", advancing: false, record: "", diff: "", pts: "",
  played: 0, wins: 0, ties: 0, losses: 0, gross: 80, net: 70, toPar: -2, points: 77, thru: 36, holesOwed: 18, ...over,
});
const UNRANKED = row("late", { rank: 0, ranked: false, points: 54, thru: 18, missedRound: "Round 1" });

describe("the organizer's board", () => {
  const html = renderToStaticMarkup(<LeaderboardTable isStroke isStableford rows={[row("lead"), UNRANKED]} />);
  it("prints the ranked row's points and none for the unranked row, with the existing words", () => {
    expect(html).toContain(">77<");
    expect(html).not.toContain(">54<");
    expect(html).toContain("Not ranked — didn&#x27;t play Round 1");
  });
  it("CONTROL: a ranked row of the same points prints them, and a withdrawn row keeps the figure it returned", () => {
    expect(renderToStaticMarkup(<LeaderboardTable isStroke isStableford rows={[row("a", { points: 54 })]} />)).toContain(">54<");
    const withdrawn = row("wd", { rank: 0, ranked: false, points: 54, thru: 18, missedRound: "Round 1", withdrew: true });
    expect(renderToStaticMarkup(<LeaderboardTable isStroke isStableford rows={[withdrawn]} />)).toContain(">54<");
  });
});

describe("the public board", () => {
  it("prints no total for the unranked row", () => {
    const html = renderToStaticMarkup(<PlayerLeaderboard isStroke isStableford rows={[row("lead"), UNRANKED]} holes={18} />);
    expect(html).toContain(">77<");
    expect(html).not.toContain(">54<");
  });
});

describe("what carries and what reads it", () => {
  it("a copy of a season is a season: Copy last event carries the answer", () => {
    expect(CLONED_EVENT_FIELDS).toContain("standingsOver");
  });
  it("the no-return decision reads the stored answer, never the kind word, the league table or the sign-up", () => {
    const agg = readSource("src/lib/domain/stroke-agg.ts");
    expect(agg).not.toMatch(/playKind|leaguePoints|attendanceMode|leagueOf/);
    const sink = readSource("src/lib/services/tournament.ts");
    const decision = sink.slice(sink.indexOf("const missedClosedRoundId"), sink.indexOf("const missedAClosedRound"));
    expect(decision).toContain("everyRoundCounts(event)");
    expect(decision).not.toMatch(/playKind|leaguePoints|attendanceMode|leagueOf/);
    const leagueOf = readSource("src/lib/domain/league-of.ts");
    const reader = leagueOf.slice(leagueOf.indexOf("export function everyRoundCounts"), leagueOf.indexOf("export function keepsASeason"));
    expect(reader).toContain('e.standingsOver === "competition"');
    expect(reader).not.toMatch(/playKind|leaguePoints|attendanceMode/);
  });
  it("addStage stores the answer for the rounds the form asks it of, and for no others: both ask `standingsOverAsked`", () => {
    const actions = readSource("src/app/actions/tournament.ts");
    const at = actions.indexOf("let standingsToStore");
    const gate = actions.slice(at, actions.indexOf("standingsToStore = sentStandings", at));
    expect(gate).toContain("if (standingsOverAsked(already, added)) {");
    expect(readSource("src/components/rounds/AddRoundPanel.tsx")).toContain("standingsOverAsked(already, adding)");
  });
  it("the actions check the value at the boundary and the lock scope", () => {
    const actions = readSource("src/app/actions/tournament.ts");
    const set = actions.slice(actions.indexOf("export async function setStandingsOver"));
    const body = set.slice(0, set.indexOf("\nexport async function "));
    expect(body).toContain("isStandingsOverChoice(value)");
    expect(body).toContain('refuseIfLocked(eventId, "rounds"');
    expect(body).toContain("standingsOverRefusal(value");
    expect(actions).toMatch(/isStandingsOverChoice\(sentStandings\)/);
  });
});
