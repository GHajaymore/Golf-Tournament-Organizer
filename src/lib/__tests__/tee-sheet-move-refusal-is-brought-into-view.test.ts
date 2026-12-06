import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * A refused Save on the tee sheet is said where the press was. `moveError` drew its sentence with no `bringIntoView`, so where it
 * landed depended on how the page was laid out around it: on a completed tournament, with the one-line strip above (Nav S2), CI saw
 * the refusal at viewport ratio 0 (`tee-times-on-a-completed-event.spec.ts:60`). `bringIntoView` keeps it on screen while the
 * page settles (`src/lib/bring-into-view.ts`).
 */
describe("the tee sheet's refused Save is brought into view", () => {
  const src = readSource("src/components/FoursomeMaker.tsx");

  it("draws moveError with the one keeper of a refusal's place", () => {
    expect(src).toMatch(/\{moveError &&\s*\(\s*<p className="form-error" role="alert"[^>]*ref=\{bringIntoView\}>/);
  });

  it("imports it from the one place", () => {
    expect(src).toMatch(/import \{ bringIntoView \} from "@\/lib\/bring-into-view"/);
  });
});
