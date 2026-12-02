/**
 * THE REWRITE THAT SENDS `/leaderboard` TO THE REDESIGNED BOARD (R11), derived from the ONE switch.
 *
 * `next.config.mjs` cannot import `CONSOLE_SCREENS` (TypeScript), so it reads the leaderboard's state and the two preview parameters
 * out of their source text with `readSwitch`, and `leaderboardRule` turns them into the rewrite: "building" asks for both parameters,
 * "preview" for the stepper's alone, "on" for nothing (every request). Flipping `CONSOLE_SCREENS.leaderboard` therefore moves this
 * rewrite with it, and `the-plain-leaderboard-carries-no-redesign.test.ts` holds the two to each other for every state.
 * `leaderboard/views/page.tsx` still asks `mergesShown`, so production and non-owners draw the plain board whatever this lets through.
 */
import { readFileSync } from "node:fs";
// The two parameter names are written once, in `preview-params.ts` (B180), and re-exported from the two files that used to hold them.

/** The leaderboard's state and the two parameter names, read from `console-merges.ts` and `preview-params.ts`. */
export function readSwitch(root = ".") {
  const merges = readFileSync(`${root}/src/lib/domain/console-merges.ts`, "utf8");
  const params = readFileSync(`${root}/src/lib/domain/preview-params.ts`, "utf8");
  const state = /CONSOLE_SCREENS[^=]*=\s*\{[^}]*?\bleaderboard:\s*"(building|preview|on)"/.exec(merges)?.[1];
  const build = /export const BUILD_PREVIEW = "([^"]+)"/.exec(params)?.[1];
  const stepper = /export const STEPPER_PREVIEW = "([^"]+)"/.exec(params)?.[1];
  if (!state || !build || !stepper) throw new Error("leaderboard-rewrite: the switch could not be read from console-merges.ts / preview-params.ts");
  return { state, build, stepper };
}

/** The Next rewrite rule for a state; no `has` when every request goes to the redesigned route. */
export function leaderboardRule({ state, build, stepper }) {
  const has = [];
  if (state !== "on") has.push({ type: "query", key: stepper, value: "1" });
  if (state === "building") has.push({ type: "query", key: build, value: "1" });
  return { source: "/leaderboard", ...(has.length > 0 ? { has } : {}), destination: "/leaderboard/views" };
}
