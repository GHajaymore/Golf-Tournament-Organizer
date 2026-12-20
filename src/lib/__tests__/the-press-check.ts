import { vi } from "vitest";

/**
 * WHAT A FAILED PRESS HEARS WHEN IT ASKS THE CLUB (`/api/press-check`, read by `inWords`).
 *
 * A test that fails a press says what the club answers, so no test reaches for a real network and none passes on whatever an
 * unstubbed `fetch` happens to do. Say it before each test and take it off after with `vi.unstubAllGlobals()`.
 *
 * Handed back: the stand-in, so a test can see whether the club was asked, and what.
 */
export function theClubAnswers(says: { signedIn: boolean; reaches: boolean } | "nothing") {
  const asked = vi.fn(async (_url: string) => {
    if (says === "nothing") throw new TypeError("Failed to fetch");
    return { ok: true, json: async () => says } as Response;
  });
  vi.stubGlobal("fetch", asked);
  return asked;
}

/** The club reached, the person signed in, the event still there. */
export const ALL_WELL = { signedIn: true, reaches: true };

/** The phone says it has no signal. Said before the press, nothing can have left it. `pressable` gives each test a phone of its own. */
export const phoneHasNoSignal = () => void Object.assign(globalThis.navigator, { onLine: false });
