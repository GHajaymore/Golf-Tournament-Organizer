import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * A radio group's caption is a `field-caption` (the browser crawl names a group by
 * the first `legend, .card-kicker, .field-caption, label, .text-muted` in its
 * `.field`; a bare span left the group named after its first option's label).
 * The group is tied to that caption by aria-labelledby.
 */
describe("SettingsChoice's caption", () => {
  const src = readSource("src/components/SettingsChoice.tsx");

  it("carries the field-caption class", () => {
    expect(src).toMatch(/<span id=\{`\$\{fid\}-caption`\} className="field-caption">/);
  });

  it("names the radio group by it", () => {
    expect(src).toContain("aria-labelledby={label ? `${fid}-caption` : undefined}");
  });
});
