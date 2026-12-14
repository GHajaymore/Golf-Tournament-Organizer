import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE CLUB'S STYLESHEET COSTS ITS RAMPS AND NOTHING ELSE (finding P-S0c-1, 8 Dec 2026).
 *
 * Every page of the console, the player app and the live board builds `themeCss` on the server for every request. The
 * first draft of the palette tokens also built the card's roles inside it and threw them away: the same bytes at twice
 * the price (0.34 ms to 0.70 ms a call). A timing would be noisy, so this counts the WORK: every shade the module tries
 * is rounded to whole channels, so the calls to `Math.round` are the shades tried.
 *
 * Each measurement loads a fresh copy of the module, because a ramp once solved is kept.
 */

type Themes = typeof import("../themes");

const CLUB = { accentKey: "custom", accentHex: "#2c48ba", secondaryKey: "custom", secondaryHex: "#d06f23", appearance: "auto" as const };
const CARD = '#club-theme [data-look="card"]';

let spy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.resetModules();
  spy = vi.spyOn(Math, "round");
});
afterEach(() => spy.mockRestore());

/** A fresh module whose ground-only values are already worked out, so what is counted next is the club's. */
async function fresh(): Promise<Themes> {
  vi.resetModules();
  const t = await import("../themes");
  t.semanticVars(t.DARK_GROUND);
  t.semanticVars(t.LIGHT_GROUND);
  return t;
}

function work(run: () => unknown): number {
  const before = spy.mock.calls.length;
  run();
  return spy.mock.calls.length - before;
}

async function fourRamps(): Promise<number> {
  const t = await fresh();
  const main = t.resolveTheme(CLUB.accentKey, CLUB.accentHex);
  const second = t.resolveSecondary(CLUB.secondaryKey, CLUB.secondaryHex);
  return work(() => {
    for (const g of [t.DARK_GROUND, t.LIGHT_GROUND]) for (const c of [main, second]) t.themeScale(c, g);
  });
}

describe("themeCss does no work but its own", () => {
  it("costs a club exactly its two colours' ramps on the two grounds", async () => {
    const ramps = await fourRamps();
    expect(ramps, "the count sees the ramps being solved (control)").toBeGreaterThan(100);
    const t = await fresh();
    expect(work(() => t.themeCss(CLUB, "#club-theme")), "themeCss worked out something it does not draw").toBe(ramps);
  });

  it("solves nothing the second time: the next request reads the kept ramps", async () => {
    const t = await fresh();
    const first = t.themeCss(CLUB, "#club-theme");
    let again = "";
    expect(work(() => (again = t.themeCss(CLUB, "#club-theme")))).toBe(0);
    expect(again).toBe(first);
  });

  it("the card's sheet beside it solves no ramp of its own", async () => {
    const t = await fresh();
    t.themeCss(CLUB, "#club-theme");
    // What is left is the band's ring: 6 for this club. The cheapest ramp there is takes 36, so one extra fails.
    expect(work(() => t.cardCss(CLUB, CARD))).toBeLessThan(30);
  });

  it("a kept ramp cannot be spoiled by the caller it was handed to", async () => {
    const t = await fresh();
    const mine = t.themeScale(t.THEME_PRESETS[0], t.DARK_GROUND);
    const was = mine[500];
    mine[500] = "#000000";
    expect(t.themeScale(t.THEME_PRESETS[0], t.DARK_GROUND)[500]).toBe(was);
  });

  it("forgets rather than grows: a run of typed colours still draws each one right", async () => {
    const t = await fresh();
    const of = (hue: number) => t.themeScale({ hue, saturation: 0.61 }, t.LIGHT_GROUND)[300];
    const first = of(1);
    for (let h = 0; h < 700; h += 1) of(h / 2);
    expect(work(() => of(1)), "the first colour is still kept after 700 others: nothing is ever forgotten").toBeGreaterThan(0);
    expect(of(1)).toBe(first);
  });
});
