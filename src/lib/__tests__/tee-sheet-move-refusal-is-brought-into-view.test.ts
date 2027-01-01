import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * A refused Save on the tee sheet is said where the press was. `moveError` drew its sentence with no `bringIntoView`, so where it
 * landed depended on how the page was laid out around it: on a completed tournament, with the one-line strip above (Nav S2), CI saw
 * the refusal at viewport ratio 0 (`tee-times-on-a-completed-event.spec.ts:60`). `bringIntoView` keeps it on screen while the
 * page settles (`src/lib/bring-into-view.ts`). A refused Save sheet, Publish or Unpublish (`saveError`) is said the same way since
 * 23 Dec 2026: it had the colour of a refusal, but was not read out, and nothing kept it on the screen. In the new look a refusal is said
 * in the card's foot, over the press that was made (`DockPress.problem`), and not here as well.
 */
describe("the tee sheet's refused Save is brought into view", () => {
  const src = readSource("src/components/FoursomeMaker.tsx");

  it("draws moveError with the one keeper of a refusal's place", () => {
    expect(src).toMatch(/\{moveError && (?:!\(dock && unsavedMoves\) && )?\(\s*<p className="form-error" role="alert"[^>]*ref=\{bringIntoView\}>/);
  });

  it("draws saveError the same way: a tee sheet that must stay shown is said under the button that was pressed", () => {
    expect(src).toMatch(/\{saveError && (?:\(!dock \|\| saveState\.published(?: \|\| \(!newDraw && owed > 0\))?\) && )?\(\s*<p className="form-error" role="alert"[^>]*ref=\{bringIntoView\}>/);
  });

  it("in the card's foot, a refusal is said over the press it refused", () => {
    expect(src.match(/problem: saveError \|\| null/g), "Publish to players, Publish the tee times, and Make empty groups").toHaveLength(3);
    expect(src).toMatch(/label: "Save changes",[^}]*problem: moveError \|\| null/);
  });

  it("imports it from the one place", () => {
    expect(src).toMatch(/import \{ bringIntoView \} from "@\/lib\/bring-into-view"/);
  });
});
