import { describe, it, expect } from "vitest";
import { NOT_PUBLISHED_DIGEST, NOT_PUBLISHED_WORDS, scoreRefusalWords } from "../score-refusal";
import { OTHER_EVENT_DIGEST, OTHER_EVENT_WORDS } from "../shown-event";
import { playRefusal } from "../phase-gate";
import { readSource } from "../../__tests__/source";

/**
 * S2 and F-1769-3: a score refused for a reason a person can fix says why at the hole. In production a thrown sentence is replaced
 * by the framework's and only the digest survives, so the words are chosen from the digest on the browser's side.
 */

const blanked = (digest?: string) =>
  Object.assign(new Error("An error occurred in the Server Components render. The specific message is omitted in production builds."), digest ? { digest } : {});

describe("why a score was not taken", () => {
  it("before publishing: the machine's own sentence, from a blanked production error", () => {
    const said = scoreRefusalWords(blanked(NOT_PUBLISHED_DIGEST));
    expect(said).toBe(playRefusal({ status: "draft", anyResult: false }));
    expect(said).toBe(NOT_PUBLISHED_WORDS);
    expect(said).toMatch(/published/i);
  });

  it("another event open: said, as for every other press (F-1769-3)", () => {
    expect(scoreRefusalWords(blanked(`${OTHER_EVENT_DIGEST}@1234`))).toBe(OTHER_EVENT_WORDS);
  });

  it("CONTROL: a blanked error with no digest still says nothing, and a sentence that survived is kept", () => {
    expect(scoreRefusalWords(blanked())).toBe("");
    expect(scoreRefusalWords(new Error("That card has been approved."))).toBe("That card has been approved.");
  });

  it("the score door throws the digest", () => {
    expect(readSource("src/app/actions/tournament.ts")).toMatch(/if \(notStarted\) throw new ScoreBeforePublish\(notStarted\);/);
  });

  // WAITING, not dropped: `usePendingCard.ts` is held by another change (13 Dec 2026, joining the screens group to main). Until that
  // change lands, the card's queue still says `refusalWords(...)`. When it has, apply `setRefusal(networkish ? "" : scoreRefusalWords(e))`
  // there (and in `PlayCardStep.tsx`'s catch) and turn this `it.skip` into `it`.
  it.skip("the card's queue says the words", () => {
    expect(readSource("src/components/usePendingCard.ts")).toMatch(/setRefusal\(networkish \? "" : scoreRefusalWords\(e\)\)/);
  });
});
