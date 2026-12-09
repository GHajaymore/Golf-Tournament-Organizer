import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { E2E_FORCE_ERROR_KEY } from "../../../e2e/force-error-fixture.mjs";

/**
 * e2e/error-screen-way-back.spec.ts needs the SERVER started with E2E_FORCE_ERROR_KEY. Playwright reuses the
 * server scripts/qa/round.mjs starts, so both start sites must hand the server the key from the ONE source,
 * e2e/force-error-fixture.mjs. (G798-1: round.mjs lacked it, so every round and nightly skipped 12 tests.)
 */
const hands = (src: string) => /\bE2E_FORCE_ERROR_KEY\b(?!\s*=)/.test(src.replace(/import[^;]*;/g, ""));
const imports = (src: string) => /import\s*\{[^}]*\bE2E_FORCE_ERROR_KEY\b[^}]*\}\s*from\s*"[^"]*e2e\/force-error-fixture\.mjs"/.test(src);

describe("every server start site gives the server the one force-error key", () => {
  const sites = [
    ["playwright.config.ts", readSource("playwright.config.ts")],
    ["scripts/qa/round.mjs", readSource("scripts/qa/round.mjs")],
  ] as const;

  it.each(sites)("%s imports the key from the one source and puts it in a server env", (_n, src) => {
    expect(imports(src)).toBe(true);
    expect(hands(src)).toBe(true);
  });

  it("the key is a real, non-empty value", () => {
    expect(E2E_FORCE_ERROR_KEY.length).toBeGreaterThan(10);
  });

  it("control: a start site without the key is caught", () => {
    const without = readSource("scripts/qa/round.mjs").replace(/E2E_FORCE_ERROR_KEY/g, "X");
    expect(imports(without)).toBe(false);
    expect(hands(without)).toBe(false);
  });
});
