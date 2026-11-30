import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { CONSOLE_SCREENS, BUILD_PREVIEW, mergesShown, SCREEN_KEYS, type ScreenKey, type ScreenState } from "@/lib/domain/console-merges";
import { STEPPER_PREVIEW } from "@/lib/domain/lifecycle-track";
// A plain .mjs helper shared with next.config.mjs, which cannot import TypeScript.
import { readSwitch, leaderboardRule } from "../../../scripts/leaderboard-rewrite.mjs";

/**
 * THE PLAIN LEADERBOARD CARRIES NONE OF THE REDESIGN (R11, `weight.spec.ts`).
 *
 * A page's client chunks are those of everything it imports, a dynamic `import()` included, so folding the bracket, the week and
 * the cup's report into `/leaderboard` made the plain board 11% heavier (344 KB to 381 KB) for a player on one bar of signal while
 * the redesign is OFF. The redesigned board is its own route (`leaderboard/views`), reached at the same address by a rewrite in
 * `next.config.mjs` that is DERIVED from the one switch (`CONSOLE_SCREENS.leaderboard`, `scripts/leaderboard-rewrite.mjs`).
 * This holds: the plain page and the board it draws import nothing of the redesign; and for every state the switch can be in, the
 * rewrite lets through every request `mergesShown` shows the leaderboard redesign to, so flipping the key to "preview" reaches the
 * new board and is never answered by the old one silently.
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
});

describe("the rewrite to the redesigned leaderboard is the one switch's, not a second copy", () => {
  it("next.config.mjs asks the helper that reads the switch", () => {
    const config = readSource("next.config.mjs");
    expect(config).toContain("leaderboardRule(readSwitch())");
    expect(config).not.toContain('destination: "/leaderboard/views"');
  });

  it("the helper reads the real switch and the real parameter names", () => {
    expect(readSwitch()).toEqual({ state: CONSOLE_SCREENS.leaderboard, build: BUILD_PREVIEW, stepper: STEPPER_PREVIEW });
  });

  /** Does a Next rewrite `has` list match this query string? (every entry is a query key with value "1") */
  const matches = (rule: { has?: { key: string; value: string }[] }, search: string): boolean => {
    const q = new URLSearchParams(search);
    return (rule.has ?? []).every((h) => q.get(h.key) === h.value);
  };
  const QUERIES = ["", `?${STEPPER_PREVIEW}=1`, `?${STEPPER_PREVIEW}=1&${BUILD_PREVIEW}=1`, `?${BUILD_PREVIEW}=1`];

  it.each(["building", "preview", "on"] as ScreenState[])(
    "with the leaderboard %s, the rewrite lets through every request that shows the redesign (and the route still asks mergesShown)",
    (state) => {
      const states = { ...CONSOLE_SCREENS, leaderboard: state } as Record<ScreenKey, ScreenState>;
      const rule = leaderboardRule({ state, build: BUILD_PREVIEW, stepper: STEPPER_PREVIEW });
      for (const search of QUERIES) {
        // A non-production deployment, an owner or not: the strictest view of who is shown it.
        const shown = mergesShown(search, { owner: true }, "preview", states, false).has("leaderboard");
        if (shown) expect(matches(rule, search), `${state}: ${search || "(no query)"} shows the redesign but the rewrite misses it`).toBe(true);
      }
      expect(SCREEN_KEYS).toContain("leaderboard");
    },
  );

  it("flipping the key to preview reaches the new board on the stepper's parameter alone, and building does not", () => {
    const rule = (state: ScreenState) => leaderboardRule({ state, build: BUILD_PREVIEW, stepper: STEPPER_PREVIEW });
    expect(matches(rule("preview"), `?${STEPPER_PREVIEW}=1`)).toBe(true);
    expect(matches(rule("building"), `?${STEPPER_PREVIEW}=1`)).toBe(false);
    expect(matches(rule("building"), `?${STEPPER_PREVIEW}=1&${BUILD_PREVIEW}=1`)).toBe(true);
    expect(matches(rule("on"), "")).toBe(true);
  });
});
