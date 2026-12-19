import { describe, it, expect } from "vitest";
import { amountNeedsSaving, sentAmountIsShown } from "../prize-amount";

describe("a typed prize amount is compared with what was last sent", () => {
  it("the old value typed back while 50 is still landing is sent (else 50 is stored and the box shows the old value)", () => {
    expect(amountNeedsSaving(0, 0, 50, true)).toBe(true);
  });
  it("the same value typed again while it is still landing is not sent twice", () => {
    expect(amountNeedsSaving(50, 0, 50, true)).toBe(false);
  });
  it("nothing in flight: compared with the stored figure", () => {
    expect(amountNeedsSaving(30, 30, undefined, false)).toBe(false);
    expect(amountNeedsSaving(31, 30, undefined, false)).toBe(true);
  });

  /**
   * Worked from what the club holds, not from the rule. 50 was stored, 60 was typed and saved, and the screen has not been told:
   * the club holds 60. Left alone is right only for an amount the club holds AND the screen says it does.
   */
  it.each([
    { typed: 50, stored: 50, sent: 60, saving: true, send: true, why: "put back while 60 is on its way: 60 would be stored" },
    { typed: 50, stored: 50, sent: 60, saving: false, send: true, why: "put back after 60 was saved, before the screen says so" },
    { typed: 60, stored: 50, sent: 60, saving: true, send: false, why: "60 is on its way already" },
    { typed: 60, stored: 70, sent: 60, saving: false, send: true, why: "somebody else stored 70 since: the box would show 60" },
    { typed: 60, stored: 60, sent: 60, saving: false, send: false, why: "the club and the screen both have it" },
    { typed: 50, stored: 50, sent: undefined, saving: true, send: false, why: "only the line's winner is being saved" },
  ])("typed $typed, stored $stored, sent $sent, saving $saving: $why", ({ typed, stored, sent, saving, send }) => {
    expect(amountNeedsSaving(typed, stored, sent, saving)).toBe(send);
  });
});

describe("what was sent is forgotten only when the screen shows it", () => {
  it.each([
    { sent: 60, stored: 60, saving: false, forget: true, why: "shown, and nothing on its way" },
    { sent: 60, stored: 50, saving: false, forget: false, why: "saved, but the screen still shows the old amount" },
    { sent: 50, stored: 50, saving: true, forget: false, why: "60 then 50: the 50 shown is the OLD one, and both are on their way" },
    { sent: undefined, stored: 50, saving: false, forget: false, why: "nothing was sent" },
  ])("sent $sent, stored $stored, saving $saving: $why", ({ sent, stored, saving, forget }) => {
    expect(sentAmountIsShown(sent, stored, saving)).toBe(forget);
  });
});
