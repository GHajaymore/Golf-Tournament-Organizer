import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(), usePathname: () => "/dashboard",
}));
vi.mock("@/app/actions/tournament", () => ({ setRoundClosed: vi.fn(), settleCutTie: vi.fn() }));

import { CutHeldCard, CutReadyCard } from "@/components/CutReadyCard";
import { PlayerLeaderboard } from "@/components/PlayerLeaderboard";
import type { StandingRow } from "@/components/LeaderboardTable";

/**
 * A CUT'S TIE THE COMMITTEE HAS STILL TO SETTLE, AS IT IS DRAWN (2026-10-23).
 *
 * On the player's board: the tie is ON the line, so the line goes under it and
 * each row says "tied for the last place" — drawn under the last certain player
 * it put the tie below the line, which is how a player reads "out". On the cut
 * card: the tie is named with a tick per player, and the button it holds up
 * says why beside itself.
 */
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const row = (id: string, rank: number, over: Partial<StandingRow> = {}): StandingRow => ({
  id,
  rank,
  ranked: true,
  started: true,
  name: `Player ${id}`,
  flight: "",
  advancing: false,
  record: "",
  diff: "",
  pts: "",
  played: 0,
  wins: 0,
  ties: 0,
  losses: 0,
  gross: 72,
  net: 72,
  toPar: 0,
  points: 0,
  thru: 18,
  holesOwed: 18,
  ...over,
});

describe("the player's board, with a tie on the cut line", () => {
  const board = (rows: StandingRow[]) =>
    text(renderToStaticMarkup(<PlayerLeaderboard isStroke rows={rows} holes={18} cutNote="NOTE" />));

  it("draws the line under the tie, and marks each player in it", () => {
    const t = board([
      row("lead", 1, { advancing: true, toPar: -2 }),
      row("ann", 2, { tiedAtCut: true, cutTieBy: "playoff" }),
      row("bob", 3, { tiedAtCut: true, cutTieBy: "playoff" }),
      row("cy", 4, { toPar: 3 }),
    ]);
    // The line, and its note, come after Bob — not after the leader.
    expect(t.indexOf("Cut line")).toBeGreaterThan(t.indexOf("Player bob"));
    expect(t.indexOf("Cut line")).toBeLessThan(t.indexOf("Player cy"));
    expect(t.match(/tied for the last place/g)).toHaveLength(2);
  });

  it("CONTROL: with nobody in a tie, the line is under the last player through", () => {
    const t = board([row("lead", 1, { advancing: true, toPar: -2 }), row("ann", 2), row("bob", 3)]);
    expect(t.indexOf("Cut line")).toBeLessThan(t.indexOf("Player ann"));
    expect(t).not.toMatch(/tied for the last place/);
  });
});

describe("the cut card, held (H7 F2, F6)", () => {
  it("says what holds it, goes to the round it is put right on, and offers no press that would be refused", () => {
    const html = renderToStaticMarkup(
      <CutHeldCard feederName="Round 2" nextName="Round 3" owed={false} says="Round 1 is not marked finished." at={{ id: "r1", name: "Round 1" }} />,
    );
    expect(text(html)).toMatch(/The cut after Round 2 is waiting\. Round 1 is not marked finished\. Open Round 1 on Score entry/);
    expect(html).toContain('href="/entry?round=r1"');
    expect(html).not.toContain("<button");
    const owed = text(renderToStaticMarkup(<CutHeldCard feederName="Round 1" nextName="Round 2" owed says="1 card needs your approval." at={{ id: "r1", name: "Round 1" }} />));
    expect(owed).toContain("Round 1 is finished and the cut into Round 2 is not made yet, so everybody is still in Round 2.");
  });
  it("a cut set after its round was finished says so, and does not offer to finish it again; who stays in is named", () => {
    const html = text(renderToStaticMarkup(
      <CutReadyCard owed stays="zz g8 is outside the cut." ask="zz c has no full card for Round 1." feederId="r1" feederName="Round 1" nextName="Round 2" rule="Top 3" through={3} missed={5} />,
    ));
    expect(html).toContain("Round 1 was finished before this cut was set, so it is not made yet and everybody is still in Round 2.");
    expect(html).toContain("zz g8 is outside the cut.");
    expect(html, "what the cut would do that nobody has been told is on the card before the press").toContain("zz c has no full card for Round 1.");
    expect(html).toContain("Approving gives Round 2 cards to those going through.");
  });
});

describe("the cut card, with a tie to settle", () => {
  const card = (chosen: string[]) =>
    renderToStaticMarkup(
      <CutReadyCard owed={false} stays="" ask=""
        feederId="r1"
        feederName="Round 1"
        nextName="Round 2"
        rule="Top 2"
        through={1}
        missed={2}
        tieRule="A tie for the last place is decided by a play-off"
        ties={[{ tied: ["a", "b", "c"], names: ["Ann", "Bob", "Cy"], places: 1, by: "playoff", chosen }]}
      />,
    );

  it("names the tie, offers a tick for each, and holds the button saying why", () => {
    const html = card([]);
    expect(text(html)).toMatch(/Ann, Bob and Cy are level for the last place/);
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
    expect(text(html)).toMatch(/Record the play-off/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*Approve the cut/);
    expect(text(html)).toMatch(/The cut waits on the tie above/);
  });

  it("CONTROL: once recorded, the button opens and the wait is not mentioned", () => {
    const html = card(["b"]);
    expect(text(html)).toMatch(/The play-off for the last place is recorded/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>.*Approve the cut/);
    expect(text(html)).not.toMatch(/The cut waits on the tie above/);
  });
});
