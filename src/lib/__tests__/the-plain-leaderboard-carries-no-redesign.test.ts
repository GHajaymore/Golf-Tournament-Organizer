import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * THE PLAIN LEADERBOARD CARRIES NONE OF THE REDESIGN (R11, `weight.spec.ts`).
 *
 * A page's client chunks are those of everything it imports, a dynamic `import()` included, so folding the bracket, the week and
 * the cup's report into `/leaderboard` made the plain board 11% heavier (344 KB to 381 KB) for a player on one bar of signal while
 * the redesign is OFF. The redesigned board is its own route (`leaderboard/views`), reached at the same address by a rewrite that
 * needs BOTH preview parameters. This holds the two halves of that: the plain page and the board it draws import nothing of the
 * redesign, and the rewrite is there and asks for both parameters.
 */
const PLAIN = ["src/app/(app)/leaderboard/page.tsx", "src/app/(app)/leaderboard/default-board.tsx"];
const REDESIGN = /components\/boards\/|services\/week-view|services\/bracket-view|domain\/board-views|services\/screens-shown|console-url/;

describe("the plain leaderboard carries none of the redesign", () => {
  it.each(PLAIN)("%s imports no redesign module", (file) => {
    const imports = readSource(file).split("\n").filter((l) => /^\s*import\b/.test(l) || /\bimport\(/.test(l));
    expect(imports.filter((l) => REDESIGN.test(l))).toEqual([]);
  });

  it("CONTROL: the redesigned route does import them", () => {
    const imports = readSource("src/app/(app)/leaderboard/views/page.tsx").split("\n").filter((l) => /^\s*import\b/.test(l));
    expect(imports.filter((l) => REDESIGN.test(l)).length).toBeGreaterThanOrEqual(4);
  });

  it("the redesigned route is reached only by a request carrying both preview parameters", () => {
    const config = readSource("next.config.mjs");
    const at = config.indexOf('destination: "/leaderboard/views"');
    expect(at).toBeGreaterThan(0);
    const rule = config.slice(Math.max(0, at - 400), at);
    expect(rule).toContain('source: "/leaderboard"');
    expect(rule).toContain('key: "stepper"');
    expect(rule).toContain('key: "build"');
  });
});
