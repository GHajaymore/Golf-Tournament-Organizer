import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * scripts/verify-lifecycle.mjs builds one event per stage and deletes its Users
 * only once, at the end. A player address with no stage label in it (random
 * bytes only) can repeat across stages, and the stage's player LOGIN is a User
 * created from players[0].email: a repeat is P2002 on User.email (#1716's CI,
 * stage match-fresh, about 1 run in 1000). Every address the script makes must
 * carry the stage label, so it is unique by construction, and must start with
 * MARK so the final startsWith(MARK) cleanup still catches it.
 */
describe("verify-lifecycle: every address it makes names its stage", () => {
  const src = readSource("scripts", "verify-lifecycle.mjs");
  const templates = [...src.matchAll(/`([^`]*@example\.invalid)`/g)].map((m) => m[1]);

  it("finds the addresses it is meant to police", () => {
    // player, staff, nobody: a control so this cannot pass on an empty sweep
    expect(templates.length).toBeGreaterThanOrEqual(3);
  });

  it("puts the stage label in every address and starts it with the run mark", () => {
    for (const t of templates) {
      expect(t, t).toContain("${label}");
      expect(t.startsWith("${MARK}"), t).toBe(true);
    }
  });

  it("the end-of-run cleanup still matches by the run mark", () => {
    expect(src).toMatch(/user\.deleteMany\(\{ where: \{ email: \{ startsWith: MARK \} \} \}\)/);
  });
});
