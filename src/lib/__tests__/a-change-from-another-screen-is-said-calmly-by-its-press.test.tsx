import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RefusalLine } from "@/components/RefusalLine";
import { changedLookAgain, indexChangedMeanwhile } from "@/lib/domain/seen-figure";

/**
 * A FIGURE ANOTHER SCREEN CHANGED IS INFORMATION, WHEREVER THE PRESS IS ANSWERED (28 Dec 2026; the Golf Product Lead's ruling of
 * 22 Dec 2026, rule 6: never red, never an alert, read out politely).
 *
 * Members moved its refusals beside the press with `RefusalLine`, which announced every one as an alert, this one among them: the
 * browser's `a-box-nobody-typed-in-sends-nothing.spec.ts` caught it on the pull request. The shared line now asks
 * `saysChangedElsewhere`, so every screen that draws one keeps the rule.
 */
const drawn = (words: string) => renderToStaticMarkup(<RefusalLine words={words} style={{ flexBasis: "100%" }} />);

describe("a refusal beside its press", () => {
  it.each([
    ["an index another organizer set", indexChangedMeanwhile("Zed Larch", "10.1")],
    ["a figure changed on another screen", changedLookAgain("The amount")],
  ])("%s is read out politely, in the same place, and is never an alert", (_what, words) => {
    const html = drawn(words);
    expect(html).toContain('role="status"');
    expect(html).not.toContain('role="alert"');
    expect(html, "drawn in the red of a mistake").not.toContain("form-error");
    expect(html).toContain("flex-basis:100%");
  });

  it("CONTROL: a refusal that is theirs to put right is still an alert, and no words draw nothing", () => {
    const html = drawn("Zed Larch is already on the roster.");
    expect(html).toContain('role="alert"');
    expect(html).toContain("form-error");
    expect(html).not.toContain('role="status"');
    expect(drawn("")).toBe("");
  });
});
