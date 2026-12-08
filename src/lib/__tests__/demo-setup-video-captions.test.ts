import { describe, it, expect } from "vitest";
import { DEMO_CAPTIONS, captionFor, captionProblems, type DemoStepKey } from "../../../e2e/demo-video-captions";
import { GUIDE_STEPS, type GuideBlock } from "../guide-steps";
import { readSource } from "./source";

/**
 * THE WORDS ON THE SET-UP DEMO VIDEO (e2e/demo-video-captions.ts), held to the voice rules and to the guide they reuse.
 * Ajay, 8 Dec 2026: real screens only, the invented demo club only; the launch cut is captions. Never the words AI,
 * artificial intelligence, assistant or smart; no exclamation marks.
 */

const blockText = (b: GuideBlock): string => {
  switch (b.kind) {
    case "p":
    case "h":
    case "where":
    case "tip":
    case "warn":
      return b.text;
    case "steps":
    case "list":
      return b.items.join("\n");
    case "table":
      return [...b.head, ...b.rows.flat()].join("\n");
    case "recipes":
      return b.items.map((i) => `${i.title} ${i.for} ${i.steps.join(" ")}`).join("\n");
    case "faq":
      return b.items.map((i) => `${i.q} ${i.a}`).join("\n");
  }
};
const sectionText = (id: string): string => (GUIDE_STEPS.find((s) => s.id === id)?.blocks ?? []).map(blockText).join("\n");

describe("the set-up demo video's captions", () => {
  const entries = Object.entries(DEMO_CAPTIONS) as [DemoStepKey, (typeof DEMO_CAPTIONS)[DemoStepKey]][];

  it("has a caption for every step the walk announces, and says nothing else", () => {
    const spec = readSource("e2e/demo-setup-video.spec.ts");
    const said = [...spec.matchAll(/say\(page, "([a-z-]+)"\)/g)].map((m) => m[1]);
    expect(said.length, "the walk announces no step").toBeGreaterThan(8);
    for (const key of said) expect(Object.keys(DEMO_CAPTIONS), `the walk says “${key}”, which has no caption`).toContain(key);
    for (const [key] of entries) expect(said, `the caption “${key}” is never shown`).toContain(key);
  });

  it("keeps to the voice: never AI, artificial intelligence, assistant or smart, and no exclamation marks", () => {
    for (const [key, c] of entries) expect(captionProblems(c.words), `caption “${key}”`).toEqual([]);
  });

  it("CONTROL: the voice check does refuse each forbidden word, a shout and a long line", () => {
    for (const bad of ["Let the AI do it", "Our artificial intelligence sets it up", "Ask the assistant", "A smart draw", "Done!"]) {
      expect(captionProblems(bad).length, bad).toBeGreaterThan(0);
    }
    expect(captionProblems("x".repeat(120)).length).toBeGreaterThan(0);
    expect(captionProblems("Add your players: paste a list or type them")).toEqual([]);
    // A word that merely contains one of them is not refused.
    expect(captionProblems("Maintain the course and the chair")).toEqual([]);
  });

  it("reuses the guide: each caption's section exists and still names the controls the words name", () => {
    for (const [key, c] of entries) {
      if (c.guide === null) {
        expect(c.controls, `caption “${key}” names controls but no guide section`).toEqual([]);
        continue;
      }
      expect(GUIDE_STEPS.map((s) => s.id), `caption “${key}” names a guide section that is gone`).toContain(c.guide);
      const text = sectionText(c.guide);
      for (const control of c.controls) {
        expect(text, `caption “${key}” names “${control}”, which the guide's “${c.guide}” section no longer says`).toContain(control);
        expect(c.words, `caption “${key}” lists “${control}” and does not use it`).toContain(control);
      }
    }
  });

  it("captionFor refuses a step the table lacks, so a typo cannot film a blank bar", () => {
    expect(() => captionFor("not-a-step" as DemoStepKey)).toThrow(/no caption/);
    expect(captionFor("players")).toBe(DEMO_CAPTIONS.players.words);
  });
});
