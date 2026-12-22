import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SetupNotices } from "@/components/SetupNotices";
import { readSource } from "./source";

/**
 * WHAT IS LEFT TO SORT OUT, ONE LINE EACH (2026-10-16).
 *
 * Rounds & formats stacked five notice cards above the rounds; on a ten-round
 * league at 375px the first round began 950px down. One card now — every
 * problem still NAMED on the screen, its reason a tap away. These pin the two
 * halves: nothing that was shown is hidden, and the reasons are folded.
 */
describe("the notices above the rounds", () => {
  const items = [
    { key: "cards", tone: "block" as const, title: "A course card is missing.", body: "Round 1 needs its course card." },
    { key: "dates", tone: "note" as const, title: "10 rounds have no date", body: "Date them all at once." },
  ];

  it("names every problem, and says how many stop a launch", () => {
    const html = renderToStaticMarkup(<SetupNotices items={items} />);
    expect(html).toContain("A course card is missing.");
    expect(html).toContain("10 rounds have no date");
    expect(html).toContain("1 needed before publishing");
  });

  it("folds the reasons until a tap", () => {
    const html = renderToStaticMarkup(<SetupNotices items={items} />);
    expect(html).not.toContain("Round 1 needs its course card.");
    expect(html).toContain('aria-expanded="false"');
  });

  it("puts what stops a launch first, whatever order it is handed", () => {
    const html = renderToStaticMarkup(<SetupNotices items={[...items].reverse()} />);
    expect(html.indexOf("A course card is missing.")).toBeLessThan(html.indexOf("10 rounds have no date"));
    // CONTROL: the advice is there to be put second.
    expect(html.indexOf("10 rounds have no date")).toBeGreaterThan(-1);
  });

  it("draws nothing when there is nothing to sort out", () => {
    expect(renderToStaticMarkup(<SetupNotices items={[]} />)).toBe("");
  });

  it("the Rounds screen sends its notices through it, not as cards of their own", () => {
    const page = readSource("src", "app", "(app)", "stages", "page.tsx");
    expect(page).toMatch(/<SetupNotices/);
    // The two that were cards of their own above the rounds are items now.
    expect(page).not.toMatch(/<SeasonDates undated=\{seasonUndated\} suggestedStart=\{state\.today\} \/>/);
    expect(page).not.toMatch(/handicapWarning=\{/);
  });

  /**
   * A round with no course CHOSEN is put right on this screen (19 Dec 2026). Both notices sent the organizer to the course library
   * for it, where nothing is missing. `missingCardsNotice` says which it is; both must ask it before they offer the link.
   */
  it("offers the course library for a missing card only, in the notice of either screen", () => {
    const page = readSource("src", "app", "(app)", "stages", "page.tsx");
    const notices = page.split('key: "cards"').slice(1).map((after) => after.slice(0, 420));
    expect(notices).toHaveLength(2);
    for (const notice of notices) {
      expect(notice).toContain("missingCardsNote.words");
      const link = notice.search(/Go to Courses|Open the course library/);
      const asked = notice.indexOf("missingCardsNote.library");
      expect(asked, notice).toBeGreaterThan(-1);
      expect(link, notice).toBeGreaterThan(asked);
    }
    expect(notices[1]).toContain("title: missingCardsNote.title");
  });
});
