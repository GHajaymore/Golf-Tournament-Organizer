import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlayCardStep } from "@/components/PlayCardStep";
import { PlayerCard } from "@/components/PlayerCard";
import type { PlayProps } from "@/components/PlayShell";
import { ScorecardTable } from "@/components/ScorecardTable";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { cardPickUps } from "@/lib/domain/card-points";
import { figuresOf, type KeptHole } from "@/lib/domain/phone-card";

/**
 * THE CARD SAYS WHAT THE BOARD SAYS AFTER A HOLE PICKED UP: NO GROSS (golf ruling 6, 13 Dec 2026).
 *
 * A gross total is the strokes of a ball holed out on every hole (Rule 3.3c). The board gave a card with a pick-up none, and
 * the card it was read from went on adding the figure recorded for the pick-up, a net double bogey nobody played.
 *
 * Two nines of par 4s, nobody receiving a stroke but on the 1st. Front: 5 on the 1st and 4 on the others, 37, with the 5th
 * picked up, recorded as 4 + 2 = 6. Back: level 4s, 36. All holed out, the 5th in 6: 5 + 7 x 4 + 6 = 39, and 75 in all.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/" }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/PlayShell", () => ({ Shell: (p: { children: ReactElement }) => <div>{p.children}</div> }));
vi.mock("@/app/actions/play", () => ({ leavePlay: vi.fn(), savePlayCard: vi.fn(), certifyPlayCard: vi.fn() }));

const PARS = new Array(18).fill(4);
const INDEX = Array.from({ length: 18 }, (_, i) => i + 1);
const SHOTS = [1, ...new Array(17).fill(0)];
const card = (fifth: KeptHole): KeptHole[] => Array.from({ length: 18 }, (_, i) => (i === 0 ? "H5" : i === 4 ? fifth : "H4"));
const PICKED = card("P6");
const HOLED = card("H6");

const textOf = (el: ReactElement) => renderToStaticMarkup(el).replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/g, " ").replace(/\s+/g, " ");
/** The figure said after (or, on the round code's card, before) its label. */
const after = (text: string, label: string) => new RegExp(`\\b${label} ([–—]|-?\\d+)`).exec(text)?.[1];

const table = (c: KeptHole[]) =>
  textOf(<ScorecardTable holes={18} pars={PARS} strokeIndex={INDEX} strokes={figuresOf(c)} pickedUp={cardPickUps(c, "standard")} pointsTable="standard" shotsPerHole={SHOTS} playingHandicap={1} />);
const mine = (c: KeptHole[]) =>
  textOf(
    <PlayerCard
      stageId="s1" playerId="ann" playerName="Ann Zz" roundLabel="Round 1" holes={18} pars={PARS} yards={[]} strokeIndex={INDEX}
      shotsPerHole={SHOTS} playingHandicap={1} status="entered" initialStrokes={c} pointsTable="standard"
    />,
  );
const byCode = (c: KeptHole[]) =>
  textOf(<PlayCardStep {...({ stage: "card", stageId: "s1", playerId: "ann", playerName: "Ann Zz", holes: 18, pars: PARS, strokeIndex: INDEX, shots: SHOTS, card: c, scoringBasis: "net", roundFormat: "Stableford" } as PlayProps)} />);
const desk = (c: KeptHole[]) =>
  textOf(
    <StrokePlayEntry
      players={[{ id: "ann", name: "Ann Zz", handicap: 1 }]} pars={PARS} yards={[]} strokeIndex={INDEX} holes={18} stageId="s1"
      cardsByPlayer={{ ann: c }} scoringBasis="net" format="Stableford"
    />,
  );

describe("a hole picked up", () => {
  it("the player's own card: no gross, so no net, and the points stand", () => {
    expect(after(mine(PICKED), "Gross")).toBe("–");
    expect(after(mine(PICKED), "Net")).toBe("–");
    // 5 on the 1st off a stroke is a net par, 2; sixteen pars, 32; the pick-up none.
    expect(after(mine(PICKED), "Points")).toBe("34");
    expect(after(mine(HOLED), "Gross"), "CONTROL: a 6 holed there is a score").toBe("75");
    expect(after(mine(HOLED), "Net"), "CONTROL").toBe("74");
  });

  it("the full card: none for the nine it is on nor the card, and the other nine keeps its 36", () => {
    const row = (c: KeptHole[]) => table(c).split("Tot ")[1];
    expect(after(table(PICKED), "Gross")).toBe("—");
    expect(after(table(PICKED), "Net")).toBe("—");
    expect(row(PICKED)).toMatch(/Score .*X .*— .* 36 — /);
    expect(row(HOLED), "CONTROL").toMatch(/ 39 .* 36 75 /);
    expect(after(table(HOLED), "Gross"), "CONTROL").toBe("75");
  });

  it("the round code's card", () => {
    expect(byCode(PICKED)).toContain("34 stableford — gross");
    expect(byCode(HOLED), "CONTROL").toContain("75 gross");
  });

  it("Score entry", () => {
    expect(after(desk(PICKED), "Gross")).toBe("—");
    expect(after(desk(HOLED), "Gross"), "CONTROL").toBe("75");
  });
});
