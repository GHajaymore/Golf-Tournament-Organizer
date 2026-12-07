import { describe, it, expect } from "vitest";
import { amountNeedsSaving } from "../prize-amount";

describe("a typed prize amount is compared with what was last sent", () => {
  it("the old value typed back while 50 is still landing is sent (else 50 is stored and the box shows the old value)", () => {
    expect(amountNeedsSaving(0, 0, 50)).toBe(true);
  });
  it("the same value typed again while it is still landing is not sent twice", () => {
    expect(amountNeedsSaving(50, 0, 50)).toBe(false);
  });
  it("nothing in flight: compared with the stored figure", () => {
    expect(amountNeedsSaving(30, 30, undefined)).toBe(false);
    expect(amountNeedsSaving(31, 30, undefined)).toBe(true);
  });
});
