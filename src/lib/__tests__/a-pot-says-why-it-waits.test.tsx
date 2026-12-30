import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CurrencyProvider } from "@/components/CurrencyProvider";
import { SkinsSeason } from "@/components/SkinsSeason";
import { notCountedYet, potWaitsWords, waitsForTheClose } from "@/lib/domain/pot-waits";
import { wordsOnThePage } from "./drawn-words";

/**
 * WHY A POT WAITS, AND WHICH WEEKS THE SEASON HAS NOT COUNTED (row M13; Golf Product Lead, 24 and 27 Dec 2026).
 *
 * A league week nobody closed waits, and that is right. The words are the ruling's, to the letter. The week sheet's own
 * rows are in `skins-amounts-wait-for-final.test.tsx`; the season on real rows is R11 of
 * `team-round-money-waits-for-the-close.audit.test.ts`.
 */
const NO = { inDispute: false, cardsNotReturned: false, finalAtTheClose: false };

describe("what a provisional pot says it waits for", () => {
  it("is one sentence for each reason, a dispute first", () => {
    expect(potWaitsWords({ ...NO, finalAtTheClose: true })).toBe("Provisional: every hole is in. The pot is final when the round is closed.");
    expect(potWaitsWords({ ...NO, cardsNotReturned: true })).toBe(
      "Provisional: every hole is in, but not every card is returned yet. The pot is final once they are, or when the round is closed.",
    );
    expect(potWaitsWords({ inDispute: true, cardsNotReturned: true, finalAtTheClose: true })).toBe("Provisional: a card in this pot is in dispute.");
    expect(potWaitsWords(NO)).toBe("Provisional — some holes have no score yet.");
  });

  it("waits for the close only where every hole is in and no card is in dispute", () => {
    expect([
      waitsForTheClose({ ...NO, finalAtTheClose: true }),
      waitsForTheClose({ ...NO, cardsNotReturned: true }),
      waitsForTheClose(NO),
      waitsForTheClose({ inDispute: true, cardsNotReturned: false, finalAtTheClose: true }),
    ]).toEqual([true, true, false, false]);
  });
});

describe("the season's line for weeks left out", () => {
  it("one week, two, and three or more, in the order they are played", () => {
    expect(notCountedYet("Week", [3])).toBe("Not counted yet: Week 3. It is not closed.");
    expect(notCountedYet("Week", [5, 3])).toBe("Not counted yet: Week 3 and Week 5. They are not closed.");
    expect(notCountedYet("Week", [6, 3, 5])).toBe("Not counted yet: Weeks 3, 5 and 6. They are not closed.");
    expect(notCountedYet("Round", [2, 4, 7, 9])).toBe("Not counted yet: Rounds 2, 4, 7 and 9. They are not closed.");
  });

  it("a night of four pots is one week, and no week left out is no line", () => {
    expect(notCountedYet("Week", [3, 3, 3, 3])).toBe("Not counted yet: Week 3. It is not closed.");
    expect(notCountedYet("Week", [])).toBe("");
  });
});

describe("the season's skins on the money screens", () => {
  const ROWS = [{ playerId: "ann", name: "zz Ann", netCents: 3000, weeksPlayed: 1 }];
  const drawn = (rows: typeof ROWS, notCounted: string) =>
    wordsOnThePage(renderToStaticMarkup(<CurrencyProvider currency="USD" locale="en-US"><SkinsSeason rows={rows} notCounted={notCounted} /></CurrencyProvider>));

  it("says the line beside the table", () => {
    const words = drawn(ROWS, "Not counted yet: Week 3 and Week 5. They are not closed.");
    expect(words).toContain("Not counted yet: Week 3 and Week 5. They are not closed.");
    expect(words).toContain("zz Ann");
  });

  it("says it where no week is settled yet, so the only weeks played are not left out without a word", () => {
    expect(drawn([], "Not counted yet: Week 1. It is not closed.")).toContain("Not counted yet: Week 1. It is not closed.");
  });

  it("EMPTY: every week closed, the table and no line; and nothing at all where there is neither", () => {
    expect(drawn(ROWS, "")).not.toContain("Not counted yet");
    expect(drawn([], "").trim()).toBe("");
  });
});
