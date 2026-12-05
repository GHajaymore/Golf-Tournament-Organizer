import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { teeTimesNotOut } from "../services/me";
import { readSource } from "./source";

/**
 * /me says "Tee times aren't out yet" through ONE predicate. A published sheet, a casual round
 * (no tee sheet), a closed round and a player the cut left out all stay silent.
 */
const base = { published: false, shape: "single", closed: false, inField: true };

describe("teeTimesNotOut", () => {
  it("is true for an open round whose sheet is not published", () => {
    expect(teeTimesNotOut(base)).toBe(true);
  });
  it("control: a published sheet shows the group, not the line", () => {
    expect(teeTimesNotOut({ ...base, published: true })).toBe(false);
  });
  it("control: a casual round has no tee sheet", () => {
    expect(teeTimesNotOut({ ...base, shape: "match" })).toBe(false);
  });
  it("is silent for a closed round and for a player left out by the cut", () => {
    expect(teeTimesNotOut({ ...base, closed: true })).toBe(false);
    expect(teeTimesNotOut({ ...base, inField: false })).toBe(false);
  });
});

describe("the /me screen", () => {
  it("shows the line from the service's field and not from a copy of the rule", () => {
    const page = readSource("src/app/(player)/me/page.tsx");
    expect(page).toContain("round?.teeTimesPending");
    expect(page).not.toContain("teeSheetPublished");
  });
  it("hides the line once the round is under way", () => {
    const page = readSource("src/app/(player)/me/page.tsx");
    // The line is gated on the round NOT being under way, in the same condition as the service's field.
    expect(page).toContain("round?.teeTimesPending && !round.group && !roundUnderWay");
  });
});
