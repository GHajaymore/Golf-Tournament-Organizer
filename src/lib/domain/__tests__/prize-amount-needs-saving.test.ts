import { describe, it, expect } from "vitest";
import { boxLeft, NOTHING_SENT, screenIsUp, type TypedBox } from "../typed-box";

/**
 * The prize amount's own cases (WA-4, and the nightly of 19 Dec 2026), each with its reason. Every order of events is walked in
 * `typed-box.test.ts`; these are the ones that have happened to somebody.
 */
/** A row that sent `sent`: still saving it, or saved over `over` and not shown yet. Nothing sent when undefined. */
const row = (sent: number | undefined, saving: boolean, over: number): TypedBox<number> =>
  sent === undefined ? NOTHING_SENT : saving ? { onWay: [sent] } : { onWay: [], held: { value: sent, over } };
const needsSaving = (typed: number, stored: number, sent: number | undefined, saving: boolean, over = stored) => boxLeft(row(sent, saving, over), typed, stored).send;

describe("a typed prize amount is compared with what was last sent", () => {
  it("the old value typed back while 50 is still landing is sent (else 50 is stored and the box shows the old value)", () => {
    expect(needsSaving(0, 0, 50, true)).toBe(true);
  });
  it("the same value typed again while it is still landing is not sent twice", () => {
    expect(needsSaving(50, 0, 50, true)).toBe(false);
  });
  it("nothing in flight: compared with the stored figure", () => {
    expect(needsSaving(30, 30, undefined, false)).toBe(false);
    expect(needsSaving(31, 30, undefined, false)).toBe(true);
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
    expect(needsSaving(typed, stored, sent, saving)).toBe(send);
  });
});

describe("what was sent is forgotten only when the screen shows it, or something newer", () => {
  it.each([
    { sent: 60, stored: 60, saving: false, over: 50, forget: true, why: "shown, and nothing on its way" },
    { sent: 60, stored: 50, saving: false, over: 50, forget: false, why: "saved, but the screen still shows the old amount" },
    { sent: 60, stored: 70, saving: false, over: 50, forget: true, why: "somebody else's 70 is newer than the 60" },
    { sent: 50, stored: 50, saving: true, over: 50, forget: false, why: "60 then 50: the 50 shown is the OLD one, and both are on their way" },
  ])("sent $sent, stored $stored, saving $saving: $why", ({ sent, stored, saving, over, forget }) => {
    const before = row(sent, saving, over);
    expect(screenIsUp(before, stored)).toEqual(forget ? NOTHING_SENT : before);
  });
});
