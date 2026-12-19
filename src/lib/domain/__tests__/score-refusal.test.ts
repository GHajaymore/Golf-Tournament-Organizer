import { describe, it, expect } from "vitest";
import {
  CANNOT_TELL_WHY, doing, failedSaveWords, NOT_IN_OPEN_EVENT_WORDS, NOT_PUBLISHED_DIGEST, NOT_PUBLISHED_WORDS, reasonsNotSaved, refusedOnPurpose, ROUND_NOT_OPEN_WORDS, ScoreRefused, scoreRefusalWords,
  SIGNED_OUT_DIGEST, SIGNED_OUT_WORDS,
} from "../score-refusal";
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
    expect(readSource("src/app/actions/tournament.ts")).toMatch(/if \(notStarted\) throw await because\(new ScoreBeforePublish\(notStarted\)\);/);
  });

  it("the card's queue says the words", () => {
    expect(readSource("src/components/usePendingCard.ts")).toMatch(/setRefusal\(networkish \? "" : scoreRefusalWords\(e\)\)/);
  });

  it("a sentence refused on purpose arrives whole through a blanked error, with and without a code of Next's own after it", () => {
    // Every character a refusal here is written with: a curly quote, a colon, a score.
    for (const words of [NOT_IN_OPEN_EVENT_WORDS.match, ROUND_NOT_OPEN_WORDS, "Hole 7: 25 isn\u2019t a score. 3&2 is."]) {
      const { digest } = new ScoreRefused(words);
      expect(refusedOnPurpose(blanked(digest))).toBe(words);
      expect(refusedOnPurpose(blanked(`${digest}@E394`)), "Next's code read out as part of the sentence").toBe(words);
      expect(scoreRefusalWords(blanked(digest))).toBe(words);
    }
  });

  it("signed out: said as that, and how a guest without an account comes back", () => {
    expect(refusedOnPurpose(blanked(SIGNED_OUT_DIGEST))).toBe(SIGNED_OUT_WORDS);
    expect(SIGNED_OUT_WORDS).toMatch(/signed out.*nothing was saved.*player link/i);
    // The same answer is given to a link that has been turned off or replaced: told to open it again, its holder went round in a circle.
    expect(SIGNED_OUT_WORDS).toMatch(/your player link has ended.*if it does not open, speak to the committee/i);
  });

  it("what to press is named where pressing the same thing again would undo it, and the rest of the sentence is untouched", () => {
    expect(doing(OTHER_EVENT_WORDS, "press Save them now")).toBe(
      "Another event is open in this browser now, so nothing was changed. Open this event again in another tab, then come back here and press Save them now. If you can no longer open it, copy anything you need from this screen, then reload it.",
    );
    expect(doing("Not saved. Press it again.", "press Try saving again")).toBe("Not saved. Press Try saving again.");
    for (const none of ["", NOT_PUBLISHED_WORDS, SIGNED_OUT_WORDS]) expect(doing(none, "press Save them now")).toBe(none);
  });

  it("a failed save on Score entry names a button only while there is one, and then says how the card stands", () => {
    const settled = "Ann v Ben shows what the club holds.";
    expect(failedSaveWords(OTHER_EVENT_WORDS, "press Save them now", settled)).toBe(doing(OTHER_EVENT_WORDS, "press Save them now"));
    const none = failedSaveWords(OTHER_EVENT_WORDS, null, settled);
    expect(none).toContain("then come back here and go on scoring.");
    expect(none.endsWith(` ${settled}`)).toBe(true);
    expect(none).not.toMatch(/press (it again|Save)/i);
    // A reason that names no press stands as it was given, and a failure nobody can explain still says it is not saved.
    expect(failedSaveWords(SIGNED_OUT_WORDS, null, settled)).toBe(SIGNED_OUT_WORDS);
    expect(failedSaveWords("", "press Save them now", settled)).toBe(doing(CANNOT_TELL_WHY, "press Save them now"));
    expect(failedSaveWords("", null, settled)).toMatch(/^Not saved.*Ann v Ben shows what the club holds\.$/);
  });

  it("CONTROL: a fault, a lost answer and a digest that is only a number are never a refusal, whatever they say", () => {
    for (const e of [new Error("Invalid prisma invocation"), new TypeError("Failed to fetch"), blanked("2837465918"), blanked(), null, "no"]) {
      expect(refusedOnPurpose(e)).toBe("");
    }
  });

  it("a match not found says nothing of any other event, only that it is not in the one open", () => {
    for (const words of Object.values(NOT_IN_OPEN_EVENT_WORDS)) {
      expect(words).toMatch(/nothing was saved/);
      expect(words).not.toMatch(/another (event|tournament)/i);
    }
  });

  it("several cards refused for one reason say it once, and two reasons stay two", () => {
    expect(reasonsNotSaved([{ who: "Zz Ann", why: "No." }, { who: "Zz Bea", why: "No." }, { who: "Zz Cal", why: "Other." }])).toEqual([
      "Zz Ann, Zz Bea: No.",
      "Zz Cal: Other.",
    ]);
    expect(reasonsNotSaved([])).toEqual([]);
  });
});
