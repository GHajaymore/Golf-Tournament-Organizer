import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * P07: the player's `/me/board` offers the final report only for a FINISHED tournament, never for a casual round
 * (a match), and only where the club has made its board PUBLIC, because the report lives at `/live/<token>/report`,
 * which answers 404 unless the board is public. A link to a page that 404s, or one that shows a report a club has not
 * published, is a fault either way. (The public side is pinned in play-board-door.test.ts.)
 *
 * The conditions are inline in a server page that needs the whole event state to render, so this reads the source
 * and pins the GUARANTEE: every address to the report is made under the board-is-public condition, the ordinary
 * board's also under completed and not-a-match, and the link is drawn only from that address. Owed: a browser spec.
 */
const page = readSource("src", "app", "(player)", "me", "board", "page.tsx");

/** The conditional that precedes each `/live/<token>/report` address: from the previous statement or `...(` up to the `?`. */
function guardsOfReportAddresses(src: string): string[] {
  const out: string[] = [];
  const address = /`\/live\/\$\{[^}]*\}\/report`/g;
  for (let m = address.exec(src); m; m = address.exec(src)) {
    const before = src.slice(0, m.index);
    const q = before.lastIndexOf("?");
    const start = Math.max(before.lastIndexOf(";", q), before.lastIndexOf("...(", q), before.lastIndexOf("const ", q));
    out.push(before.slice(start, q));
  }
  return out;
}

describe("/me/board's report link", () => {
  const guards = guardsOfReportAddresses(page);

  it("CONTROL: finds both addresses (the ordinary board's and the cup's)", () => {
    expect(guards).toHaveLength(2);
  });

  it("every address is guarded by the public-board condition (the report 404s otherwise)", () => {
    for (const g of guards) expect(g, g).toMatch(/isLeaderboardPublic\(/);
  });

  it("the ordinary board's is also guarded by completed and by not-a-match", () => {
    const g = guards.find((x) => x.includes("reportHref"));
    expect(g, "the reportHref guard").toBeDefined();
    expect(g).toMatch(/status\s*===\s*["']completed["']/);
    expect(g).toMatch(/!\s*isMatch\(/);
  });

  it("the conditions are ANDed, never offered as alternatives", () => {
    for (const g of guards) expect(g, g).not.toMatch(/\|\|/);
    expect(guards.find((x) => x.includes("reportHref"))?.match(/&&/g)?.length).toBe(2);
  });

  it("the cup's is guarded by its verdict being decided as well as the board public", () => {
    const g = guards.find((x) => !x.includes("reportHref"));
    expect(g).toMatch(/verdict\.kind\s*!==\s*["']open["']/);
  });

  it("the link is drawn only from reportHref, once, on both of the board's non-cup screens", () => {
    expect(page).toMatch(/reportLink\s*=\s*reportHref\s*\?/);
    expect(page).toMatch(/href=\{reportHref\}/);
    expect(page.match(/Read the final report/g)?.length, "no second, unguarded copy of the link").toBe(1);
    expect(page.match(/\{reportLink\}/g)?.length).toBe(2);
  });
});
