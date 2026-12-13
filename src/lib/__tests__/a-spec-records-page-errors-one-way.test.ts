import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * WebKit reports a screen's own request, dropped because the page was left, as an error on that page. `watchPageErrors`
 * (`e2e/page-errors.ts`) knows the sentence and leaves it out; a spec that listened for itself counted it as the app
 * throwing, and a money round went red on iPhone for nothing (12 Dec 2026).
 */
const LISTENS = /\.on\(\s*["']pageerror["']/;
/** Each asks for something narrower than "the page threw", so the sentence cannot reach it. */
const OWN_QUESTION = new Set([
  "page-errors.ts", // the recorder itself
  "hydration-recorder.spec.ts", // proves the recorder, with a mismatch made on purpose
  "slow-page.spec.ts", // keeps hydration errors only
  "stalled-click.ts", // says what happened beside a press that stalled
]);
// The scenario tournaments are a layer of their own, on Chromium.
const files = readdirSync("e2e").filter((f) => f.endsWith(".ts"));

describe("a spec records what a page threw through watchPageErrors", () => {
  it("CONTROL: the sweep sees the files and an offender", () => {
    expect(files.length).toBeGreaterThan(50);
    expect(LISTENS.test('page.on("pageerror", (e) => errors.push(String(e)));')).toBe(true);
    for (const f of OWN_QUESTION) expect(LISTENS.test(readSource("e2e", f)), `${f} no longer listens: take it off the list`).toBe(true);
  });

  it("no other file listens for itself", () => {
    expect(files.filter((f) => !OWN_QUESTION.has(f) && LISTENS.test(readSource("e2e", f)))).toEqual([]);
  });
});
