import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { drawnWords } from "./drawn-words";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/week", useSearchParams: () => new URLSearchParams() }));

import { WeekClient } from "@/components/WeekClient";
import type { WeekView } from "@/lib/services/week-view";

/**
 * THE WEEK SHEET PRINTS "—" FOR A SIDE FIGURE THE CARD COULD NOT WORK (P44-B1b, re-gate R3).
 * The figures are distinctive (net 777, gross 91) so a printed number cannot pass for a dash. The browser fixture
 * has no league week, so this is the only place the sheet's cells are read.
 */
const side = (over: Record<string, unknown>) => ({
  teamId: "t1", name: "Zz Side", members: ["Zz Ann", "Zz Bob"], memberIds: ["a", "b"], memberPlaying: [], playingHandicap: 7,
  gross: 91, net: 777, points: 55, played: 18, toPar: 9, place: null, position: null, matches: null, ...over,
});

function sheet(basis: "net" | "stableford", sides: Record<string, unknown>[]): string {
  const view = {
    weeks: [], stageId: "s1", label: "Week 1", date: "", format: "Four-Ball", holes: 18, results: [], sides: sides.map(side), nightBoard: null,
    basis, standings: [], standingsAfter: true, skins: [], skinsGames: [], purse: null,
  } as unknown as WeekView;
  return renderToStaticMarkup(<WeekClient view={view} canManageMoney={false} />);
}

function cells(basis: "net" | "stableford", s: Record<string, unknown>): string[] {
  const html = sheet(basis, [s]);
  const row = html.split("Zz Side")[1] ?? "";
  return [...row.split("</tr>")[0].matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((m) => drawnWords(m[1]).trim());
}

describe("the week sheet's side row", () => {
  it("CONTROL: a whole card prints its gross and its net", () => {
    expect(cells("net", {}).join("|")).toContain("91|777");
  });
  it("a net the card could not work is a dash, and so is a gross that cannot be said", () => {
    const c = cells("net", { parKnown: false, grossKnown: false });
    expect(c.join("|")).not.toContain("777");
    expect(c.join("|")).not.toContain("91");
    expect(c.filter((x) => x === "—").length).toBeGreaterThanOrEqual(2);
  });
  it("Stableford points the card could not score are a dash", () => {
    expect(cells("stableford", {}).join("|")).toContain("55");
    expect(cells("stableford", { pointsKnown: false }).join("|")).not.toContain("55");
  });
});

describe("how many sides are in, on a night of matches", () => {
  it("counts a match neither pair came to, waits for one still out, and leaves out a pair with nobody to play", () => {
    const met = (teamId: string, isIn: boolean | null, played = 0) => ({ teamId, matches: { played, wins: 0, halved: played, losses: 0, points: 0, in: isIn } });
    const html = sheet("net", [met("a", true, 1), met("b", true, 1), met("c", true), met("d", true), met("e", false), met("f", false), met("g", null)]);
    expect(html).toContain("4 of 6 sides in");
  });
});
