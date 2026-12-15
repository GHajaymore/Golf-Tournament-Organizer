import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { MARK_WORDS } from "@/components/setup/SetupField";

/**
 * THE WORDS OF A SET-UP FIELD'S MARK. The `SetupField` component these tests used to draw had no caller left after RD-08
 * (the room kit's `SetupRow` draws the row); what stays is the one set of words every mark is written in.
 */
describe("the mark words", () => {
  it("says each mark in its words", () => {
    expect(MARK_WORDS["required-before-launch"]).toBe("Required before publishing");
    expect(MARK_WORDS.required).toBe("Required");
    expect(MARK_WORDS.default).toBe("Default");
  });

  it("holds no colour of its own", () => {
    const src = readSource("src/components/setup/SetupField.tsx");
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(src).not.toMatch(/\brgba?\(|\bhsla?\(/);
  });
});
