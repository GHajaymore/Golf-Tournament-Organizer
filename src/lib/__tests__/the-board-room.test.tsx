import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));
const club = vi.hoisted(() => ({ lapsed: null as string | null }));
vi.mock("@/lib/services/club-archive", () => ({ archiveRefusalFor: async () => club.lapsed }));

import { boardDock } from "@/components/boards/BoardRoom";
import { LeaderboardTable, type StandingRow } from "@/components/LeaderboardTable";
import { ReportsClient } from "@/components/ReportsClient";

/**
 * THE BOARD ON THE CARD (page 79, the rows of its part 8). The new look may move a figure and never change one: every kind of board is
 * drawn with the card's mark off, as it is today, and on, and each place, name, note and figure is the same and in the same order.
 * What a narrow card has no column for stands under the name; that each is on the screen once is measured in a browser
 * (`leaderboard-views.spec.ts`).
 */
const row = (name: string, over: Partial<StandingRow> = {}): StandingRow => ({
  id: name, name, rank: 1, ranked: true, started: true, flight: "Flight 1", advancing: false, tiedAtCut: false, record: "2-1-0", diff: "+3", pts: "2", played: 3, wins: 2, losses: 1, ties: 0,
  gross: 82, net: 70, toPar: -2, points: 38, thru: 18, holesOwed: 18, parKnown: true, ...over,
});
const FIELD = [
  row("zz Ada", { advancing: true }),
  row("zz Ben", { rank: 2, gross: 75, net: 71, toPar: -1, points: 37, flight: "Flight 2", advancing: true, tiedWith: [{ name: "zz Cal", playoff: "won" }] as unknown as StandingRow["tiedWith"] }),
  row("zz Cal", { rank: 2, gross: 79, net: 71, toPar: -1, points: 37, advancing: true, tiedAtCut: true, cutTieBy: "playoff" }),
  row("zz Dee", { rank: 2, gross: 80, net: 71, toPar: -1, points: 37, tiedAtCut: true, cutTieBy: "playoff" }),
  row("zz Eve", { rank: 5, gross: 90, net: 74, toPar: 2, thru: 27, holesOwed: 36, roundThru: 9, roundHoles: 18, parKnown: false }),
  row("zz Fay", { rank: 0, ranked: false, thru: 14, gross: 61, net: 55 }),
  row("zz Gus", { rank: 0, ranked: false, noStrokeTotal: true }),
  row("zz Hal", { rank: 0, ranked: false, withdrew: true }),
  row("zz Ivy", { rank: 0, ranked: false, disqualified: true }),
  row("zz Jan", { rank: 0, ranked: false, started: false, thru: 0, gross: 0, net: 0, points: 0, didNotStart: true }),
  row("zz Kit", { rank: 0, ranked: false, started: false, thru: 0, gross: 0, net: 0, points: 0 }),
];
const ONE_FLIGHT = FIELD.map((r) => ({ ...r, flight: "Flight 1" }));

type Look = Parameters<typeof LeaderboardTable>[0];
/** Each row of the table, cell by cell, in words. `b-under` and the folded record are what the card adds, so they are left out. */
const cells = (look: Omit<Look, "rows">, rows: StandingRow[], keepRecord = false): string[][] =>
  renderToStaticMarkup(<LeaderboardTable {...look} rows={rows} />)
    .replace(/<div class="b-under">.*?<\/div>/g, "")
    .split("<tr")
    .slice(1)
    .map((tr) => [...tr.matchAll(/<(t[hd])([^>]*)>(.*?)<\/\1>/g)].filter(([, , marks]) => keepRecord || !marks.includes("b-record")).map(([, , , inside]) => inside.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()));

const KINDS: [string, Omit<Look, "rows" | "sheet">][] = [
  ["a net medal", { isStroke: true, rankedOn: "net" }],
  ["a gross medal", { isStroke: true, rankedOn: "gross" }],
  ["a Stableford", { isStroke: true, isStableford: true }],
  ["matches", { isStroke: false }],
  ["a casual round's short table, gross", { isStroke: true, compact: true, rankedOn: "gross" }],
  ["a casual round's short table, net", { isStroke: true, compact: true, rankedOn: "net" }],
  ["a casual match's short table", { isStroke: false, compact: true }],
];

describe("the table on the card says what today's table says", () => {
  for (const [kind, look] of KINDS)
    for (const [field, rows] of [["two flights", FIELD], ["one flight", ONE_FLIGHT]] as const)
      it(`${kind}, ${field}: every place, name, note and figure, in the same order`, () => {
        const today = cells(look, rows, true);
        expect(today.length, "CONTROL: a heading and every player").toBe(rows.length + 1);
        expect(today.flat().join(" "), "CONTROL: the figures are read").toContain(look.isStroke ? "zz Ada" : "+3");
        expect(cells({ ...look, sheet: true }, rows, look.compact)).toEqual(today);
      });

  it("CONTROL: a figure that differs is seen", () => {
    expect(cells({ isStroke: true, sheet: true }, FIELD)).not.toEqual(cells({ isStroke: true }, [{ ...FIELD[0], net: 69 }, ...FIELD.slice(1)], true));
  });
});

/** What stands under one name. */
const under = (name: string, look: Partial<Look> = {}, rows = FIELD) => {
  const html = renderToStaticMarkup(<LeaderboardTable isStroke sheet {...look} rows={rows} />);
  // The first name in a row is whose row it is: a tie names the other player too.
  const tr = html.split("<tr").find((t) => t.match(/zz \w+/)?.[0] === name) ?? "";
  return { tr, parts: Object.fromEntries([...(tr.match(/<div class="b-under">(.*?)<\/div>/)?.[1] ?? "").matchAll(/<(b|span)(?: class="b-in-(\w+)")?>([^<]*)</g)].map(([, tag, column, says]) => [column ?? tag, says])) };
};

describe("under the name", () => {
  it("stand the flight, the holes in today and both scores, each in a part of its own", () => {
    expect(under("zz Ben").parts).toEqual({ b: "Advancing", flight: "Flight 2", thru: "thru 18", gross: "gross 75", net: "net 71" });
    expect(under("zz Eve").parts, "today's round, not the tournament's holes").toEqual({ flight: "Flight 1", thru: "thru 9", gross: "gross 90", net: "net 74" });
  });

  it("nothing is said that is not known: no card, a pick-up's gross, a points game's net, one flight", () => {
    expect(under("zz Kit", {}, ONE_FLIGHT).tr).not.toContain("b-under");
    expect(under("zz Gus").parts).not.toHaveProperty("gross");
    expect(under("zz Ben", { isStableford: true }).parts).not.toHaveProperty("net");
    expect(under("zz Ben", {}, ONE_FLIGHT).parts).not.toHaveProperty("flight");
  });

  it("Advancing is the word on those who are through, never on a place still to be settled or on a leader nobody sends on", () => {
    expect(FIELD.filter((r) => under(r.name).parts.b === "Advancing").map((r) => r.name)).toEqual(["zz Ada", "zz Ben"]);
    expect(under("zz Cal").tr).toContain("play-off to decide");
    const medal = FIELD.map((r) => ({ ...r, advancing: false, tiedAtCut: false }));
    expect(renderToStaticMarkup(<LeaderboardTable isStroke sheet rows={medal} />)).not.toContain("Advancing");
  });

  it("today's table gets none of it: no word, no mark", () => {
    for (const isStroke of [true, false]) expect(renderToStaticMarkup(<LeaderboardTable isStroke={isStroke} rows={FIELD} />)).not.toMatch(/Advancing|class="[^"]*\bb-/);
  });
});

describe("the one press at the foot", () => {
  const job = { text: "4 of 6 cards in", action: "Open score entry", door: { kind: "go", href: "/entry" }, enabled: true, wayOut: null };
  const next = { phase: "live", job } as unknown as Parameters<typeof boardDock>[1];
  const who = (viewRole: string) => ({ eventId: "zz-event", viewRole }) as Parameters<typeof boardDock>[0];

  it("is the event's own job for staff, and a player has none", async () => {
    expect((await boardDock(who("admin"), next))?.press).toEqual({ label: "Open score entry", href: "/entry" });
    expect(await boardDock(who("player"), next)).toBeNull();
    expect(await boardDock(who("admin"), null)).toBeNull();
  });

  it("is not drawn for a club whose plan has lapsed: everything opens and reads", async () => {
    club.lapsed = "zz The club's plan has ended.";
    try {
      expect(await boardDock(who("admin"), next)).toBeNull();
    } finally {
      club.lapsed = null;
    }
  });
});

describe("the sheet in the Results room", () => {
  const draw = (over: Partial<Parameters<typeof ReportsClient>[0]> = {}) => renderToStaticMarkup(<ReportsClient rows={FIELD} isStroke eventName="zz Spring Medal" snapshotTitle="Standings so far" {...over} />);

  it("comes before its exports, with one Print under it that is not on the paper", () => {
    const html = draw({ sheet: true });
    const [sheet, exports] = ["Standings so far", ">Exports<"].map((w) => html.indexOf(w));
    const pressed = html.match(/<button[^>]*>(?:(?!<\/button>).)*Print<\/button>/g) ?? [];
    expect(pressed).toHaveLength(1);
    const print = pressed[0] ?? "";
    expect(print).toContain("no-print");
    expect(sheet).toBeGreaterThan(-1);
    expect(exports).toBeGreaterThan(sheet);
    expect(html.indexOf(print)).toBeGreaterThan(html.lastIndexOf("</table>"));
    expect(html.indexOf(print)).toBeLessThan(exports);
    // CONTROL: today's screen has the exports first and the button in the sheet's own heading.
    const today = draw();
    expect(today.indexOf(">Exports<")).toBeLessThan(today.indexOf("Standings so far"));
  });

  it("prints nothing for a round the app does not score", () => {
    expect(draw({ sheet: true, scored: false })).not.toMatch(/Print<\/button>|Standings so far/);
  });
});
