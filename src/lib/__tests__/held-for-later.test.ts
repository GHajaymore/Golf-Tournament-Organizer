import { describe, expect, it } from "vitest";
import * as held from "@/lib/domain/held-for-later";
import { HELD_DRAWN, HELD_FILE, HELD_OTHER_SIZE, HELD_PLAYOFF } from "./held-for-later-fixture";

/**
 * WHAT IS HELD FOR LATER, AS SHIPPED (29 Dec 2026): score files and league play-offs, one constant each, and the sentence each refusal says.
 * Opening a door again is one line there and this row with it, so it is never opened by accident. The sentences are found by their words, not
 * by the name they are kept under.
 *
 * This file cannot load until `src/lib/domain/held-for-later.ts` exists; nothing else among these rows imports it.
 */
describe("held for later", () => {
  it("score files and league play-offs are both held", () => {
    expect(held.SCORE_FILES_HELD).toBe(true);
    expect(held.LEAGUE_PLAYOFFS_HELD).toBe(true);
  });

  it.each([HELD_FILE, HELD_PLAYOFF, HELD_OTHER_SIZE, HELD_DRAWN])("says: %s", (sentence) => {
    expect(Object.values(held as Record<string, unknown>)).toContain(sentence);
  });
});
