import { describe, it, expect } from "vitest";
import { leavesUnsaved, registersDraw } from "../publish-draw";

/**
 * WHICH DRAW "PUBLISH TO PLAYERS" SAVES FIRST (S4): Round 1's groups on the Tee times screen, not the saved ones, before anything
 * is out. Worked from the design's conditions: all of them and it is offered; any ONE of them missing and the press leaves
 * the screen alone, because it would save a later round, re-send a sheet players hold, or save nothing at all.
 */
const ALL = { isRound1: true, eventPublished: false, sheetPublished: false, drawOnScreen: true, sameAsSaved: false, everybodyDrawn: true };

describe("the draw the press saves", () => {
  it("is offered when every condition holds", () => {
    expect(registersDraw(ALL)).toBe(true);
  });
  for (const [why, over] of [
    ["a later round: its sheet is saved on purpose, by its own button", { isRound1: false }],
    ["the tournament is already published", { eventPublished: true }],
    ["Round 1's sheet is already out to players", { sheetPublished: true }],
    ["there are no groups on the screen", { drawOnScreen: false }],
    ["what is on the screen is what is saved", { sameAsSaved: true }],
    ["somebody in the round's field is in none of its groups, so its times are not published", { everybodyDrawn: false }],
  ] as const) {
    it(`is left alone: ${why}`, () => {
      expect(registersDraw({ ...ALL, ...over })).toBe(false);
    });
  }
});

/** WHICH GROUPS ON THE SCREEN THE PRESS LEAVES UNSAVED, so the box says so first: any round's, until its times are out. */
describe("the groups the box says are not saved", () => {
  const FIRST = { ...ALL, sheetSaved: true };
  const LATER = { ...FIRST, isRound1: false };
  for (const [what, facts, says] of [
    ["Round 1, everybody in a group: the press saves them", FIRST, false],
    ["Round 1, somebody in no group", { ...FIRST, everybodyDrawn: false }, true],
    ["Round 1, somebody in no group, and no sheet saved", { ...FIRST, everybodyDrawn: false, sheetSaved: false }, true],
    ["a later round, somebody moved", LATER, true],
    ["a later round, somebody moved and somebody in no group", { ...LATER, everybodyDrawn: false }, true],
    ["a later round as it was saved", { ...LATER, sameAsSaved: true }, false],
    ["a later round with no sheet saved: the groups are the screen's own first draw", { ...LATER, sheetSaved: false }, false],
    ["a later round with no groups on the screen", { ...LATER, drawOnScreen: false }, false],
    ["a later round whose sheet is already out", { ...LATER, sheetPublished: true }, false],
    ["a tournament already published", { ...LATER, eventPublished: true }, false],
  ] as const) {
    it(`${what}: ${says ? "said" : "not said"}`, () => {
      expect(leavesUnsaved(facts)).toBe(says);
    });
  }
});
