import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * A SENTENCE A PLAYER READS IS NEVER BELOW 14px; A LABEL MAY BE 13px
 * (docs/claude/design.md; console-type-floor.test.ts holds the 13px floor for
 * every component). This pins the sentences by an explicit list: each entry
 * names the file and the expression the sentence is drawn from, and the
 * font size set on the element that draws it (the last `fontSize` written
 * before the LAST occurrence of the expression, so a `key={l.label}` does not stand in for it) must be 14 or more. A new sentence on a player
 * component goes on this list; a label stays off it and keeps 13px.
 */
const FLOOR = 14;

const SENTENCES: { file: string; expression: string; what: string }[] = [
  { file: "src/components/ResultLines.tsx", expression: "resultSummary(lines)", what: "the result summary line" },
  { file: "src/components/ResultLines.tsx", expression: "{l.label}", what: "the round's name beside its result" },
  { file: "src/components/ResultLines.tsx", expression: "{l.result}", what: "the round's result sentence" },
];

/** The size set on the element that draws `expression`, or null if none is found before it. */
function sizeAt(src: string, expression: string): number | null {
  const at = src.lastIndexOf(expression);
  if (at < 0) return null;
  const before = [...src.slice(0, at).matchAll(/fontSize:\s*(\d+(?:\.\d+)?)/g)];
  return before.length ? Number(before[before.length - 1][1]) : null;
}

describe("a player's sentence is never below 14px", () => {
  it("tells a 13px sentence from a 14px one, and lets a 13px label pass - the control", () => {
    const planted13 = `<span style={{ fontSize: 13 }}>{l.result}</span>`;
    const planted14 = `<span style={{ fontSize: 14 }}>{l.result}</span>`;
    expect(sizeAt(planted13, "{l.result}")).toBeLessThan(FLOOR);
    expect(sizeAt(planted14, "{l.result}")).toBeGreaterThanOrEqual(FLOOR);
    // A label is not on the list, so 13px is not looked at: the list is the guarantee.
    const label = `<span style={{ fontSize: 13 }}>{l.kicker}</span><span style={{ fontSize: 14 }}>{l.result}</span>`;
    expect(SENTENCES.some((s) => s.expression === "{l.kicker}")).toBe(false);
    expect(sizeAt(label, "{l.result}")).toBe(14);
  });

  it.each(SENTENCES)("$what ($file $expression)", ({ file, expression }) => {
    const size = sizeAt(readSource(file), expression);
    expect(size, `${expression} not found in ${file}, or no font size before it`).not.toBeNull();
    expect(size, `${file} draws ${expression} at ${size}px`).toBeGreaterThanOrEqual(FLOOR);
  });
});
