import { describe, it, expect } from "vitest";
import { readVerbatim } from "./source";
import { RATE_LIMITS } from "../domain/rate-limit";

/**
 * B147 (29 Nov 2026): the weekly of ab84e89e failed `front-door.spec.ts:118` on the desktop viewport with the page
 * left on "/", and the screenshot says why: "Too many failed sign-ins from this connection. Try again in 9 minutes."
 * A failed sign-in is counted against the CLIENT (`signin-client`, 20 in a fixed quarter-hour) and every browser in a
 * round reaches the server from the same loopback address, so the three viewports of one walk, nine wrong passwords
 * each (two, one, and the sixth-wrong loop of six), shared one counter of twenty: 9 + 9 + 2 and the desktop's RIGHT
 * password was the twenty-first. The limiter was right; the walk spent a budget it did not own.
 *
 * Pinned: while the walk's wrong passwords, times the viewports, overrun the client budget, the walk gives its browser
 * a client address of its own (`x-forwarded-for`, as `guest-mint-refused.spec.ts` does).
 */
const WRONG_PASSWORDS_PER_RUN = 2 + 1 + (RATE_LIMITS.signin.limit + 1);
const VIEWPORTS_IN_A_ROUND = 3;

describe("a walk that fails sign-ins has a network of its own", () => {
  it("the front door's wrong passwords, over three viewports, do not fit one client's budget", () => {
    expect(WRONG_PASSWORDS_PER_RUN * VIEWPORTS_IN_A_ROUND).toBeGreaterThan(RATE_LIMITS["signin-client"].limit);
  });

  it("so front-door.spec.ts sends a client address of its own before it presses anything", () => {
    const src = readVerbatim("e2e", "front-door.spec.ts");
    expect(src, "the walk counts its wrong passwords against the loopback client every browser shares").toMatch(/setExtraHTTPHeaders\(\{\s*"x-forwarded-for"/);
    expect(src.indexOf("setExtraHTTPHeaders"), "the address is set after the first press").toBeLessThan(src.indexOf('page.goto("/prizes")'));
  });
});
