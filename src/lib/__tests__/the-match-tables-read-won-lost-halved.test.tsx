import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { drawnWords } from "./drawn-words";
import { LeaderboardTable, type StandingRow } from "@/components/LeaderboardTable";
import { TeamMatchLeaderboard } from "@/components/TeamMatchLeaderboard";
import { LEAGUE_POINTS_LABEL, type LeaguePointsSystem } from "@/lib/domain/league-meeting";
import type { TeamMatchRow } from "@/lib/services/teams";

/**
 * THE MATCH TABLES' COLUMNS ARE P, W, L, ½ — in that order, header and cell.
 *
 * A player reads "won, lost, halved" down the table and the same three in a
 * sentence on Today ("Won 3, lost 2, halved 1."), so the order is the same
 * everywhere. A row that won 3, lost 2 and halved 1 has three different
 * figures, so a cell under the wrong heading cannot pass: the header at each
 * position is read against the figure at that position.
 */
const texts = (html: string, tag: "th" | "td") =>
  [...html.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => drawnWords(m[1]).trim());

function columns(html: string) {
  const head = texts(html.slice(0, html.indexOf("<tbody")), "th");
  const body = texts(html.slice(html.indexOf("<tbody")), "td");
  const at = (h: string) => body[head.indexOf(h)];
  return { head, played: at("P"), won: at("W"), lost: at("L"), halved: at("½") };
}

describe("a match table's columns, header against cell", () => {
  it("the singles table: won 3, lost 2, halved 1", () => {
    const row = {
      id: "p1", rank: 1, started: true, ranked: true, name: "Zz Bea", record: "3-2-1", diff: "+4", pts: "3.5",
      played: 6, wins: 3, ties: 1, losses: 2,
    } as unknown as StandingRow;
    const html = renderToStaticMarkup(<LeaderboardTable isStroke={false} rows={[row]} />);
    const c = columns(html);
    expect(c.head.join("|"), "the headings run P, W, L, ½").toContain("P|W|L|½");
    expect([c.played, c.won, c.lost, c.halved], "P, W, L, ½ read at their own headings").toEqual(["6", "3", "2", "1"]);
  });

  it("the sides table: won 3, lost 2, halved 1", () => {
    const system = Object.keys(LEAGUE_POINTS_LABEL)[0] as LeaguePointsSystem;
    const row = {
      teamId: "t1", name: "Zz Reds", members: [], memberIds: [], played: 6, wins: 3, halved: 1, losses: 2,
      holesDiff: 4, points: 3.5, waiting: [], notGiven: [], rank: 1,
    } as unknown as TeamMatchRow;
    const html = renderToStaticMarkup(<TeamMatchLeaderboard format="Four-Ball" rows={[row]} system={system} />);
    const c = columns(html);
    expect([c.played, c.won, c.lost, c.halved], "P, W, L, ½ read at their own headings").toEqual(["6", "3", "2", "1"]);
    expect(html, "the footnote names them in the same order").toContain("P played, W won, L lost, ½ halved");
  });

  it("the sides table says a Nassau nine nobody gave: not complete while it waits, and complete without it once the results are final", () => {
    const drawn = (waiting: string[], notGiven: string[]) => {
      const row = {
        teamId: "t1", name: "Zz Reds", members: [], memberIds: [], played: 1, wins: 1, halved: 0, losses: 0,
        holesDiff: 3, points: 1, waiting, notGiven, rank: 1,
      } as unknown as TeamMatchRow;
      return drawnWords(renderToStaticMarkup(<TeamMatchLeaderboard format="Four-Ball" rows={[row]} system="nassau" />));
    };
    const waits = drawn(["Overall counted. Waiting on the back nine."], []);
    expect(waits).toContain("Overall counted. Waiting on the back nine.");
    expect(waits).toContain("(not complete)");
    const final = drawn([], ["Overall only. The back nine was not given."]);
    expect(final).toContain("Overall only. The back nine was not given.");
    expect(final).not.toContain("(not complete)");
  });
});
