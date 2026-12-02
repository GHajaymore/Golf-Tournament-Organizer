import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * B155: the announcement composer draws a refusal under the box it is about. There is no DOM in this suite, so the
 * wiring is pinned in the source and the rule (`postRefusalFor`, `refusalAfterEdit`) in `announcement-post.test.ts`.
 */
describe("the announcement composer's refusals", () => {
  const src = readSource("src/components/AnnouncementsClient.tsx");

  it("draws a message refusal under the message box, with aria-invalid, describedby and focus there", () => {
    expect(src).toContain("{bodyRefusal.error}");
    expect(src).toMatch(/aria-invalid=\{bodyRefusal \? true : undefined\}/);
    expect(src).toMatch(/aria-describedby=\{bodyRefusal \? "announcement-body-refusal"/);
    expect(src).toContain('(r.field === "body" ? bodyRef : titleRef).current?.focus()');
  });

  it("keeps a title refusal on the title and clears each box's own only", () => {
    expect(src).toMatch(/aria-invalid=\{titleRefusal \? true : undefined\}/);
    expect(src).toContain('refusalAfterEdit(r, "body")');
    expect(src).toContain('refusalAfterEdit(r, "title")');
    // One copy of the clear rule: the component never writes its own comparison inside a setRefusal updater.
    expect(src).not.toMatch(/setRefusal\(\(r\) => \(?r &&/);
  });
});
