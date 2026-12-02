/**
 * THE TWO QUERY NAMES OF THE CONSOLE'S PREVIEW, in a file with no imports (B180).
 *
 * They lived in `lifecycle-track.ts` and `console-merges.ts`, and `console-url.ts` (which the menu and the stepper, both client
 * components on every console screen, import) reached for them there, so a phone downloaded both of those files, and everything THEY
 * import, to read two short strings. Each is still exported from where it was (`STEPPER_PREVIEW` from `lifecycle-track`,
 * `BUILD_PREVIEW` from `console-merges`), so no other caller changed; this is the one place the words are written.
 */

/** The preview's query: its own name, so it never collides with Rounds & formats' `?view=timeline`. */
export const STEPPER_PREVIEW = "stepper";

/** The engineer's query, beside the preview's own (`STEPPER_PREVIEW`). */
export const BUILD_PREVIEW = "build";
