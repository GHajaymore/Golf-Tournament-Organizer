import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * THE WIRING OF WA-4 (gate of #1483): `amountNeedsSaving` is only half of it. The component must remember what each row SENT,
 * before it queues the save, compare the typed figure with that, put a refused box back to what the row holds NOW (not the stale
 * stored figure), and let the entry go only when the screen shows it. The box itself is left, with a screen drawn and not yet put up,
 * in `a-prize-amount-put-back-is-sent.test.tsx`, and in a browser in `e2e/prize-amounts-keep-what-was-typed.spec.ts`; this holds
 * the lines both depend on, so deleting any one is red here first.
 */
describe("a prize amount is compared with what was last sent", () => {
  const src = readSource("src", "components", "PrizesClient.tsx");

  it("remembers the sent figure BEFORE it queues the save, and compares with it", () => {
    expect(src).toMatch(/amountNeedsSaving\(typed, p\.amount, amountSent\.current\.get\(p\.id\), queue\.saving\.has\(p\.id\)\)\) \{\s*amountSent\.current\.set\(p\.id, typed\);\s*press\(queue\.tag\(p\.id,/);
  });
  it("a refused box goes back to what the row holds now: the amount on its way, else the stored one", () => {
    expect(src).toMatch(/const shown = amountSent\.current\.get\(p\.id\) \?\? p\.amount;[^\n]*\n\s*box\.value = shown \? String\(shown\) : "";/);
    expect(src).not.toMatch(/box\.value = p\.amount/);
  });
  it("lets the sent figure go only once the screen shows it, and when the server refuses it", () => {
    expect(src).toMatch(/useLayoutEffect\(\(\) => \{\s*for \(const p of stored\) if \(sentAmountIsShown\(amountSent\.current\.get\(p\.id\), p\.amount, queue\.saving\.has\(p\.id\)\)\) amountSent\.current\.delete\(p\.id\);\s*\}\);/);
    expect(src).toMatch(/if \(!result\.ok\) \{\s*if \(amountSent\.current\.get\(p\.id\) === typed\) amountSent\.current\.delete\(p\.id\);/);
  });
  it("is never written while the screen is being drawn: React can draw one and put it up later (19 Dec 2026)", () => {
    // Every write, wherever it is: the press that sends, its refusal, and the layout effect. A fourth is judged here before it is let in.
    const writes = src.match(/amountSent\.current(\.(set|delete|clear)\(|\s*=(?!=))/g) ?? [];
    expect(writes).toEqual(["amountSent.current.delete(", "amountSent.current.set(", "amountSent.current.delete("]);
    // And the two in `controls`, which runs while drawing, are inside the box's own `onBlur`.
    const drawing = src.slice(src.indexOf("const controls ="), src.indexOf("onBlur={"));
    expect(drawing, "the two marks have moved").toContain("const amountBox =");
    expect(drawing).not.toMatch(/amountSent/);
  });
  it("saves go through the queue, one at a time, and no box is shut by another's save", () => {
    expect(src).toMatch(/const queue = useSaveQueue\(\);/);
    expect(src).not.toMatch(/useTransition/);
    const amountBox = src.slice(src.indexOf("const amountBox ="), src.indexOf("const amountSaid"));
    expect(amountBox).toMatch(/disabled=\{locked\}/);
    expect(amountBox).not.toMatch(/offerBusy|pending/);
  });
});
