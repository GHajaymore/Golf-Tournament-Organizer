import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * P07: the player's `/me/board` offers "Read the final report" only for a FINISHED tournament, never for a casual
 * round (a match), and only where the club has made its board PUBLIC, because the report lives at
 * `/live/<token>/report`, which answers 404 unless the board is public. A link to a page that 404s, or one that shows
 * a report a club has not published, is a fault either way. (The public side is pinned in play-board-door.test.ts.)
 *
 * The condition is inline in a server page that needs the whole event state to render, so this reads the source and
 * pins the GUARANTEE: the link's address is made only under all three conditions, and the link is drawn only from
 * that address. The behaviour in a browser is a spec's.
 */
const page = readSource("src", "app", "(player)", "me", "board", "page.tsx");

/** The expression that decides `reportHref`: from `const reportHref =` up to the `? \`/live/...\`` that follows. */
function reportCondition(src: string): string {
  const at = src.indexOf("const reportHref =");
  expect(at, "CONTROL: the page still names reportHref").toBeGreaterThan(-1);
  const q = src.indexOf("?", src.indexOf("isLeaderboardPublic", at));
  return src.slice(at, q);
}

describe("/me/board's 'Read the final report' link", () => {
  const cond = reportCondition(page);

  it("needs the tournament to be completed", () => {
    expect(cond).toMatch(/state\.event\.status === "completed"/);
  });

  it("is never offered on a casual round (a match)", () => {
    expect(cond).toMatch(/!isMatch\(state\.event\.shape\)/);
  });

  it("is offered only where the board is public (the report 404s otherwise)", () => {
    expect(cond).toMatch(/isLeaderboardPublic\(settingsOf\(state\.event\)\)/);
  });

  it("the three are ANDed in one condition, so none can be an alternative to another", () => {
    expect(cond).not.toMatch(/\|\|/);
    expect(cond.match(/&&/g)?.length).toBe(2);
  });

  it("points at the share token's report and at nothing when the condition fails", () => {
    expect(page).toMatch(/\? `\/live\/\$\{state\.event\.shareToken\}\/report`\s*:\s*""/);
  });

  it("the link is drawn only from that address, with the words the player reads", () => {
    expect(page).toMatch(/const reportLink = reportHref \? \(/);
    expect(page).toMatch(/href=\{reportHref\}[\s\S]*?Read the final report/);
    // CONTROL: the words appear once, so no second, unguarded copy of the link exists.
    expect(page.match(/Read the final report/g)?.length).toBe(1);
  });

  it("is on both of the board's screens that rank (team and player), through the one reportLink", () => {
    expect(page.match(/\{reportLink\}/g)?.length).toBe(2);
  });
});
