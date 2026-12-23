import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MyCup } from "@/components/MyCup";
import { ranksTheBoard } from "@/lib/domain/derived-games";
import { seesPot } from "@/lib/domain/pot-audience";
import { ownSkinsOnly } from "@/lib/domain/skins-pot";
import { STANDINGS_HELD } from "@/lib/tournament-settings";
import type { CupBoard, CupBoardMatch } from "@/lib/services/cup";
import { readSource } from "./source";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/me",
  useSearchParams: () => new URLSearchParams(),
}));

/**
 * WHILE THE ORGANIZER KEEPS THE STANDINGS, A PLAYER KEEPS HIS OWN FIGURES AND NOBODY ELSE'S.
 *
 * The pure halves of the rule: which games a player is shown, what a game's card says of it, and the cup's card on Today.
 * The same rule read off real rows is `a-private-board-is-private-everywhere.audit.test.ts`.
 */

const FIELD = ["ann", "ben", "cal", "dee"];
const SHEET = JSON.stringify({
  savedAt: "",
  startType: "tee",
  groups: [
    { name: "Group 1", playerIds: ["ann", "ben"], startHole: 1, time: "8:00 AM" },
    { name: "Group 2", playerIds: ["cal", "dee"], startHole: 1, time: "8:10 AM" },
  ],
});

describe("which games a player is shown", () => {
  const sees = (who: string[], pot: Partial<Parameters<typeof seesPot>[0]>) =>
    seesPot({ groupKey: "", teeSheetJson: SHEET, fieldIds: FIELD, entryMode: "opt-in", entrantIds: [], mine: who, ...pot });

  it("shows the field's pots to everybody", () => {
    expect(sees(["ann"], {})).toBe(true);
    expect(sees([], {})).toBe(true);
  });

  it("shows a group's game to that group and to nobody in another", () => {
    expect(sees(["ann"], { groupKey: "Group 1" })).toBe(true);
    expect(sees(["cal"], { groupKey: "Group 1" })).toBe(false);
    expect(sees(["cal"], { groupKey: "Group 1", entryMode: "opt-out" })).toBe(false);
    expect(sees([], { groupKey: "Group 1" })).toBe(false);
  });

  it("shows a game to somebody who is in it or has asked into it, wherever he is drawn", () => {
    expect(sees(["cal"], { groupKey: "Group 1", entrantIds: ["ann", "cal"] })).toBe(true);
  });

  it("shows a game between friends to the friends whose names are down", () => {
    expect(sees(["ann"], { groupKey: "The Friday four", entrantIds: ["ann", "dee"] })).toBe(true);
    expect(sees(["ben"], { groupKey: "The Friday four", entrantIds: ["ann", "dee"] })).toBe(false);
  });
});

describe("which pots are first place by another name", () => {
  it("is low gross and low net over the field, and no other game", () => {
    expect(ranksTheBoard({ kind: "low-gross", groupKey: "" })).toBe(true);
    expect(ranksTheBoard({ kind: "low-net", groupKey: " " })).toBe(true);
    expect(ranksTheBoard({ kind: "low-net", groupKey: "Group 1" })).toBe(false);
    for (const kind of ["birdies", "eagles", "twos"]) expect(ranksTheBoard({ kind, groupKey: "" }), kind).toBe(false);
  });
});

describe("a skins card before the standings are published", () => {
  const share = (playerId: string, netCents: number) => ({ playerId, skins: 1, wonCents: netCents + 500, stakeCents: 500, netCents });
  const view = {
    result: {
      potCents: 2000,
      stakeCents: 500,
      playerCount: 4,
      claimedSkins: 2,
      unclaimedSkins: 0,
      carryCents: 0,
      provisional: false,
      shares: [share("ann", 500), share("ben", 500), share("cal", -500), share("dee", -500)],
      skinsByPlayer: ["ann", "ben", "cal", "dee"].map((playerId) => ({ playerId, skins: 1 })),
    },
    transfers: [{ from: "cal", to: "ann", cents: 500 }],
    holes: [{ playerId: "ann" }, { playerId: "ben" }, { playerId: null }],
  };

  it("keeps the pot and the reader's own line, and names nobody else's skins", () => {
    const anns = ownSkinsOnly(view, new Set(["ann"]));
    expect(anns.result?.potCents).toBe(2000);
    expect(anns.result?.shares.map((s) => s.playerId)).toEqual(["ann"]);
    expect(anns.result?.skinsByPlayer.map((s) => s.playerId)).toEqual(["ann"]);
    expect(anns.transfers).toEqual([]);
    expect(anns.holes.map((h) => h.playerId)).toEqual(["ann", null, null]);
  });

  it("shows no working to somebody with no line in it", () => {
    expect(ownSkinsOnly(view, new Set(["eve"])).result).toBeNull();
  });

  it("shows the pot and nobody's skins where nothing is worked out yet", () => {
    const before = ownSkinsOnly({ ...view, result: null, transfers: [] }, new Set(["ann"]));
    expect(before.result).toBeNull();
    expect(before.holes.map((h) => h.playerId)).toEqual(["ann", null, null]);
  });
});

describe("the cup's card on Today", () => {
  const match: CupBoardMatch = {
    id: "m1",
    a: ["Ann Ash"],
    b: ["Cal Birch"],
    playerIds: ["ann", "cal"],
    aIds: ["ann"],
    bIds: ["cal"],
    aSideId: "ann",
    bSideId: "cal",
    sides: ["ann", "cal"],
    conceded: null,
    state: { points: [1, 0], status: "final", label: "3&2", leader: "A" },
    cards: null,
  };
  const board = {
    teams: [
      { id: "ga", name: "zz Oaks", captain: "" },
      { id: "gb", name: "zz Pines", captain: "" },
    ],
    sessions: [{ id: "s1", name: "Day one", kind: "Singles", sideSize: 1, published: true, matches: [match], holes: 18, nine: "", basis: "net" }],
    tally: { a: 7.5, b: 4.5, decided: 12, total: 12, inPlay: 0 },
    outside: [],
    target: 6.5,
    verdict: { kind: "won", by: "A" },
    keeps: null,
    settled: true,
    settlement: { nothing: false, decidedOn: "" },
  } as unknown as CupBoard;
  const draw = (held: boolean) => renderToStaticMarkup(<MyCup board={board} meId="ann" canScore={false} held={held} />);

  it("keeps the player's own match and holds back the cup's score and winner", () => {
    const html = draw(true);
    expect(html).toContain(STANDINGS_HELD.replaceAll("'", "&#x27;"));
    expect(html).toContain("Won 3&amp;2");
    expect(html).not.toContain("win the cup");
    expect(html).not.toContain("7½");
  });

  it("says who won once the standings are published (control)", () => {
    const html = draw(false);
    expect(html).toContain("zz Oaks win the cup.");
    expect(html).toContain("7½");
  });
});

/** A report the club keeps for its players: the event's own page and the board it links ask the rule the report's page asks. */
describe("a report kept for its players is not on a public page", () => {
  it("is asked before the report is read for the event page, and before the board links it", () => {
    const page = readSource("src/app/live/[token]/event/page.tsx");
    expect(page).toMatch(/const reportPublic = reportOpenToPublic\(isLeaderboardPublic\(settingsOf\(event\)\), event\.reportVisibility\)/);
    expect(page).toMatch(/reportReady && reportPublic \? await reportFor\(event\.id, \{ kind: "public" \}\) : null/);
    expect(page.match(/\breportFor\(/g)).toHaveLength(1);
    expect(page).toContain("eventSections({ phase, entriesOpen: !!entries, reportReady: !!report })");
    expect(readSource("src/components/PublicBoard.tsx")).toMatch(
      /const reportReady =\s*reportOpenToPublic\(event\.leaderboardVisibility === "public", event\.reportVisibility\) &&\s*finalReportReady\(/,
    );
  });
});
