import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { drawnWords } from "./drawn-words";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/prizes", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/actions/skins", () => ({ saveSkinsPot: vi.fn(), setSkinsEntrants: vi.fn(), removeSkinsPot: vi.fn(), confirmSkinsEntry: vi.fn() }));
vi.mock("@/app/actions/bet-name", () => ({ renameBet: vi.fn() }));

import { SkinsPotClient, type SkinsView } from "@/components/SkinsPotClient";
import { WeekClient } from "@/components/WeekClient";
import { playSkins } from "@/lib/domain/skins";
import { holesUnplayedIn, nightPurse, ownSkinsOnly, skinsPot, stakesGoBack } from "@/lib/domain/skins-pot";
import type { WeekView } from "@/lib/services/week-view";

/**
 * NOBODY HAS WON AN AMOUNT WHILE A CARD CAN STILL CHANGE IT (F-SKINS-EARLY, December 2026).
 *
 * The pot said "Provisional" and printed a Won and a Net column beside it. With one skin taken and two holes to play, the
 * leader was shown the whole pot; before the first tee shot, everybody was told they take their stake back.
 *
 * Worked by hand, not by the app. Four players in at 6.00, so the pot is 24.00. Four holes, gross:
 *
 *   hole   Ann Bea Cat Dot
 *     1     3   4   4   4    Ann alone: 1 skin
 *     2     4   4   4   4    tied, carries
 *     3     4   4   4   4    tied, carries
 *     4     4   3   4   4    Bea alone: her own and the two carried, 3 skins
 *
 * Four skins for 24.00 is 6.00 each. Ann 6.00, level on the day. Bea 18.00, up 12.00. Cat and Dot down 6.00.
 * After two holes Ann holds the only skin: paid out there she would be up 18.00, and she finishes on nought.
 */
const IDS = ["ann", "bea", "cat", "dot"];
const NAMES = { ann: "zz Ann", bea: "zz Bea", cat: "zz Cat", dot: "zz Dot" };
const DAY: Record<string, number[]> = { ann: [3, 4, 4, 4], bea: [4, 4, 4, 3], cat: [4, 4, 4, 4], dot: [4, 4, 4, 4] };
const ALL_TIED: Record<string, number[]> = { ann: [4, 4, 4, 4], bea: [4, 4, 4, 4], cat: [4, 4, 4, 4], dot: [4, 4, 4, 4] };

function pot(cards: Record<string, number[]>, holesIn: number, inDispute = false) {
  const strokes = IDS.map((id) => cards[id].map((s, h) => (h < holesIn ? s : null)));
  const outcome = playSkins(IDS.map((playerId, i) => ({ playerId, strokes: strokes[i], courseHandicap: 0 })), 4);
  return skinsPot(outcome, 600, IDS, holesUnplayedIn(strokes, 4), inDispute);
}

function viewOf(result: ReturnType<typeof pot>, over: Partial<SkinsView> = {}): SkinsView {
  return {
    buyInCents: 600, stakeNote: "", net: false, scope: "full", roundHoles: 18, entrantIds: IDS, pendingIds: [],
    field: IDS.map((id) => ({ id, name: NAMES[id as keyof typeof NAMES], playing: true })),
    result, inDispute: false, transfers: [], nameById: NAMES, holes: [], ...over,
  };
}

/** The card as Prizes and a casual round's money page draw it: its words, and its table cell by cell. */
function card(view: SkinsView) {
  const html = renderToStaticMarkup(<SkinsPotClient rounds={[{ stageId: "s1", label: "Round 1" }]} activeStageId="s1" view={view} />);
  const body = (html.split("<tbody>")[1] ?? "").split("</tbody>")[0];
  const rows = body.split("<tr>").slice(1).map((row) => row.split("<td").slice(1).map((cell) => drawnWords(`<td${cell}`).trim()));
  return { words: drawnWords(html), rows };
}

function week(view: SkinsView): string {
  const sheet = {
    weeks: [], stageId: "s1", label: "Week 1", date: "", format: "Stroke Play", holes: 18, results: [], sides: [], nightBoard: null,
    basis: "net", standings: [], standingsAfter: true, skins: [{ net: false, scope: "full", label: "Skins (Gross)", view }], skinsGames: [], purse: null,
  } as unknown as WeekView;
  return drawnWords(renderToStaticMarkup(<WeekClient view={sheet} canManageMoney={false} />));
}

const REFUND = /takes? back|stakes go back/;

describe("the pot itself, before it is final", () => {
  it.each([
    ["nobody out", pot(DAY, 0), [0, 0, 0, 0]],
    ["two holes in", pot(DAY, 2), [1, 0, 0, 0]],
    ["every hole in and a card in dispute", pot(DAY, 4, true), [1, 3, 0, 0]],
  ])("%s: the stakes and the skins so far, and no amount won", (_, r, skins) => {
    expect(r.provisional).toBe(true);
    expect(r.potCents).toBe(2400);
    expect(r.shares).toEqual([]);
    expect(r.skinsByPlayer).toEqual(IDS.map((playerId, i) => ({ playerId, skins: skins[i] })));
    expect(stakesGoBack(r)).toBe(false);
  });

  it("CONTROL: with every card in, the amounts worked by hand", () => {
    const r = pot(DAY, 4);
    expect(r.provisional).toBe(false);
    expect(r.shares.map((s) => [s.playerId, s.skins, s.wonCents, s.netCents])).toEqual([
      ["ann", 1, 600, 0],
      ["bea", 3, 1800, 1200],
      ["cat", 0, 0, -600],
      ["dot", 0, 0, -600],
    ]);
  });

  it("a night with one game still out counts only the finished game's money, and is not final", () => {
    const purse = nightPurse([pot(DAY, 4), pot(DAY, 2)]);
    expect(purse.final).toBe(false);
    expect([purse.stakeCents, purse.wonCents]).toEqual([2400, 2400]);
  });

  it("a player kept to his own line still sees the pot and his own skins while it is in play", () => {
    const own = ownSkinsOnly({ result: pot(DAY, 2), transfers: [], holes: [] }, new Set(["ann"]));
    expect(own.result?.potCents).toBe(2400);
    expect(own.result?.skinsByPlayer).toEqual([{ playerId: "ann", skins: 1 }]);
    expect(own.result?.shares).toEqual([]);
  });
});

describe("the skins card (Prizes, and a casual round's money page)", () => {
  it("nobody out: the pot, no amounts, and no word of a refund", () => {
    const { words, rows } = card(viewOf(pot(DAY, 0)));
    expect(words).toContain("24.00");
    expect(rows).toEqual([["zz Ann", "0"], ["zz Bea", "0"], ["zz Cat", "0"], ["zz Dot", "0"]]);
    expect(words).not.toMatch(REFUND);
    expect(words).not.toMatch(/Won \(|Net \(/);
  });

  it("two holes in: Ann's skin so far, and not the 24.00 it would pay her now", () => {
    const { words, rows } = card(viewOf(pot(DAY, 2)));
    expect(words).toContain("some holes have no score yet");
    expect(rows).toEqual([["zz Ann", "1"], ["zz Bea", "0"], ["zz Cat", "0"], ["zz Dot", "0"]]);
    expect(words).not.toMatch(/Won \(|Net \(/);
    expect(words, "how the money divides, while it can't yet").not.toContain("the pot divides by");
    expect(words).toContain("What each player won shows once the pot is final.");
  });

  it("every hole in and a card in dispute: most skins first, and no amount", () => {
    const { words, rows } = card(viewOf(pot(DAY, 4, true), { inDispute: true }));
    expect(words).toContain("a card in this pot is in dispute");
    expect(rows).toEqual([["zz Bea", "3"], ["zz Ann", "1"], ["zz Cat", "0"], ["zz Dot", "0"]]);
    expect(words).not.toMatch(/Won \(|Net \(/);
  });

  it("all in and no skin won: there the refund is true, and is said", () => {
    const { words, rows } = card(viewOf(pot(ALL_TIED, 4)));
    expect(words).toMatch(REFUND);
    expect(rows.map((row) => row.slice(1))).toEqual([["0", "6.00", "0.00"], ["0", "6.00", "0.00"], ["0", "6.00", "0.00"], ["0", "6.00", "0.00"]]);
  });

  it("CONTROL: all in, what each won and is up or down", () => {
    const { words, rows } = card(viewOf(pot(DAY, 4)));
    expect(words).toMatch(/Won \(.*Net \(/);
    expect(words).not.toMatch(/Provisional|once the pot is final/);
    expect(rows).toEqual([
      ["zz Bea", "3", "18.00", "+12.00"],
      ["zz Ann", "1", "6.00", "0.00"],
      ["zz Cat", "0", "0.00", "-6.00"],
      ["zz Dot", "0", "0.00", "-6.00"],
    ]);
  });
});

describe("the league's week sheet", () => {
  it("nobody out: the pot, and never that the stakes go back", () => {
    const words = week(viewOf(pot(DAY, 0)));
    expect(words).toContain("24.00 pot");
    expect(words).toContain("provisional");
    expect(words).not.toMatch(REFUND);
  });

  it("two holes in: the pot and how many skins are won so far, with nobody's amount", () => {
    const words = week(viewOf(pot(DAY, 2)));
    expect(words).toContain("1 skin won");
    expect(words).toContain("provisional");
    expect(words).not.toContain("zz Ann — ");
    expect(words.split("24.00"), "the pot is the only 24.00 on the sheet").toHaveLength(2);
  });

  // M13 (Golf Product Lead, 24 Dec 2026): a week nobody closed says why its pot waits, in the pot's own sentence.
  it("every hole in and only the close left: the pot's own sentence, on the week sheet too", () => {
    const words = week(viewOf(pot(DAY, 4, true), { finalAtTheClose: true }));
    expect(words).toContain("Provisional: every hole is in. The pot is final when the round is closed.");
    expect(words).not.toContain("zz Bea — ");
  });

  it("every hole in and a card not returned: it says the cards, or the close", () => {
    const words = week(viewOf(pot(DAY, 4, true), { cardsNotReturned: true }));
    expect(words).toContain("Provisional: every hole is in, but not every card is returned yet. The pot is final once they are, or when the round is closed.");
  });

  it("CONTROL: holes still out, a card in dispute, or a pot that is final: nothing says it waits for the close", () => {
    for (const view of [viewOf(pot(DAY, 2)), viewOf(pot(DAY, 4, true), { inDispute: true, finalAtTheClose: true }), viewOf(pot(DAY, 4))]) {
      expect(week(view)).not.toMatch(/when the round is closed/);
    }
  });

  it("CONTROL: all in, the winners' amounts, and the refund where nobody won a skin", () => {
    const words = week(viewOf(pot(DAY, 4)));
    expect(words).toMatch(/zz Bea — 3 skins, \D*18\.00/);
    expect(words).toMatch(/zz Ann — 1 skin, \D*6\.00/);
    expect(week(viewOf(pot(ALL_TIED, 4)))).toMatch(REFUND);
  });
});
