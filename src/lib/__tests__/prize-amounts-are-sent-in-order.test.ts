import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * THE WIRING OF WA-4 (gate of #1483, and the review of 19 Dec 2026): the rule (`domain/typed-box.ts`) is only half of it. A row must
 * remember what it SENT before the save is queued, a refused box must go back to what the row holds NOW, and nothing may be
 * remembered or forgotten while a screen is only being drawn. The box itself is left, with a screen drawn and not yet put up, in
 * `a-prize-amount-put-back-is-sent.test.tsx`, and in a browser in `e2e/prize-amounts-keep-what-was-typed.spec.ts`; this holds the
 * lines both depend on, so deleting any one is red here first.
 */
describe("a prize amount is compared with what was last sent", () => {
  const src = readSource("src", "components", "PrizesClient.tsx");
  const shared = readSource("src", "components", "useTypedBoxes.ts");
  const amountBox = src.slice(src.indexOf("const amountBox ="), src.indexOf("const amountSaid"));

  it("remembers the sent figure BEFORE it queues the save, and compares with it", () => {
    // Since D19-UNTOUCHED-BOX (22 Dec 2026) the press also says what the box showed when the typing began: the shared hook hands
    // `saw` to the send, and the amount goes with it, so one another screen changed meanwhile is refused rather than written over.
    // Since #1895 (23 Dec 2026) the screen can only MAP that `saw` into the door's record: after a lost answer the hook hands back
    // every figure the club may hold, the newest first, and the screen never reads or builds it.
    expect(amountBox).toMatch(/if \(amounts\.leave\(p\.id, typed, \(saw\) => updatePrize\(p\.id, \{ amount: typed, saw: saw\(\(amount\) => \(\{ amount \}\)\) \}\)\)\) press\(\);/);
    expect(amountBox, "the box decides for itself by the stored figure, which may be old").not.toMatch(/[=<>]=+\s*p\.amount|p\.amount\s*[=!<>]=/);
    expect(src.match(/updatePrize\(/g), "an amount is sent by another way than the shared one").toHaveLength(1);
    expect(shared).toMatch(
      /const left = boxLeft\(now\(row\), typed, shownFor\(row\)\);\s*keep\(row, left\.box, saidAfterPress\);\s*if \(left\.send\) queue\.run\(queue\.tag\(row, \(\) => save\(row, typed, send\)\)\);/,
    );
  });
  it("a refused box goes back to what the row holds now: the amount on its way, else the stored one", () => {
    expect(amountBox).toMatch(/if \(refused\) \{[\s\S]*?amounts\.putBack\(p\.id, e\.target\);\s*return;/);
    expect(src).not.toMatch(/\.value = /);
    expect(shared).toMatch(/const back = boxPutBack\(now\(row\), shownFor\(row\)\);\s*keep\(row, back\.box, saidAfterPress\);\s*el\.value = write\(back\.shows\);/);
  });
  it("is never written while the screen is being drawn: React can draw one and put it up later (19 Dec 2026)", () => {
    // One place writes what a row knows. `box` and `notSaved` are asked while drawing, and neither goes near it.
    expect(shared.match(/rows\.current(\.(set|delete|clear)\(|\s*=(?!=))/g)).toEqual(["rows.current.set("]);
    expect(shared.match(/onScreen\.current\s*=(?!=)/g)).toHaveLength(1);
    const asTheScreenGoesUp = shared.slice(shared.indexOf("useLayoutEffect(() => {"), shared.indexOf("const words ="));
    expect(asTheScreenGoesUp, "the two marks have moved").toMatch(/onScreen\.current = stored;[\s\S]*keep\(row, screenIsUp\(now\(row\), value\)\);/);
    const inAnswers = shared.slice(shared.indexOf("const save = async"), shared.indexOf("leave: (row, typed, send) =>"));
    const inPresses = shared.slice(shared.indexOf("leave: (row, typed, send) =>"), shared.indexOf("notSaved: words"));
    const calls = (text: string) => (text.match(/(?<!const )\bkeep\(/g) ?? []).length;
    expect(calls(asTheScreenGoesUp) + calls(inAnswers) + calls(inPresses), "what a row knows is written somewhere new: is it while drawing?").toBe(calls(shared));
    expect(calls(inAnswers)).toBeGreaterThan(0);
    expect(calls(inPresses)).toBeGreaterThan(0);
    // And the list asks it to send or put back only from the box's own `onBlur`: `controls` runs while drawing.
    const drawing = src.slice(src.indexOf("const controls ="), src.indexOf("onBlur={"));
    expect(drawing, "the two marks have moved").toContain("const amountBox =");
    expect(drawing).not.toMatch(/amounts\.(leave|putBack)\(/);
  });
  it("saves go through the queue, one at a time, and no box is shut by another's save", () => {
    expect(src).toMatch(/const queue = useSaveQueue\(\);/);
    expect(src).not.toMatch(/useTransition/);
    expect(amountBox).toMatch(/disabled=\{locked\}/);
    expect(amountBox).not.toMatch(/offerBusy|pending/);
  });
});
