import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TeamStandingsTable } from "@/components/TeamLeaderboard";
import type { TeamStanding } from "@/lib/services/teams";

/**
 * A SIDE WITH DASHES ON A CLOSED BOARD IS EXPLAINED (12 Dec 2026, N-TEAMSHORT). By hand: Q holed out everywhere, 72.
 * P has seventeen holes and nothing at the 18th, so no score (Rule 3.3c): no place, no gross, no net, no to-par, and
 * the line under the table says why. The sixty-four strokes P did take are printed nowhere.
 */
const side = (over: Partial<TeamStanding>): TeamStanding =>
  ({
    teamId: over.name, name: "", members: [], memberIds: [], memberPlaying: [], playingHandicap: 0,
    gross: 72, net: 72, points: 36, played: 18, toPar: 0, place: 1, ranked: true, ...over,
  }) as TeamStanding;
const Q = side({ name: "zz Q" });
const P = side({
  name: "zz P", gross: 64, net: 64, toPar: -4, played: 17, place: null, ranked: false,
  noScore: true, grossKnown: false, netKnown: false, parKnown: false,
});
const words = (rows: TeamStanding[]) =>
  renderToStaticMarkup(createElement(TeamStandingsTable, { basis: "gross", rows, roundClosed: true })).replace(/<[^>]+>/g, " ");

describe("the team board and a side with no score", () => {
  it("says one side has no score, and prints none of its figures", () => {
    const said = words([Q, P]);
    expect(said).toContain("1 side has no score: a hole is missing.");
    expect(said).not.toMatch(/\b64\b/);
    expect(said).not.toContain("-4");
    expect(said).toMatch(/\b72\b/);
  });
  it("counts them", () => {
    expect(words([Q, P, { ...P, teamId: "r", name: "zz R" }])).toContain("2 sides have no score: a hole is missing.");
  });
  it("CONTROL: nothing is said when every side has a score, or one never went out", () => {
    expect(words([Q])).not.toContain("no score");
    expect(words([Q, { ...P, played: 0 }])).not.toContain("no score");
  });
});
