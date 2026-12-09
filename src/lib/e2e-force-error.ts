import { headers } from "next/headers";

/**
 * THE ONE WAY A TEST MAKES A SCREEN THROW, so `src/app/error.tsx` can be seen in a browser.
 *
 * No spec reached the error screen because a server cannot be made to fail on cue by anything a
 * visitor can send. This is that cue, and it is closed unless BOTH halves are present:
 *
 *   - the server was started with `E2E_FORCE_ERROR_KEY` (only `playwright.config.ts` sets it, for the
 *     test server it starts; Vercel, development and every other server have none, so for them this
 *     function returns at its first line and never reads a header), and
 *   - the request carries that same value in `x-e2e-force-error`.
 *
 * It throws a bare message holding nothing about anybody. Called first in the player layout, the
 * console layout and the public board, the three roots the error screen's way back is chosen for.
 */
export const FORCE_ERROR_HEADER = "x-e2e-force-error";
/**
 * WHERE it throws. Absent (or anything but "inside"), the layouts and the public board throw, which the ROOT
 * boundary catches and draws on the default ground. "inside" makes only the segment layouts under them
 * (`dashboard`, `me`) throw, which the console's and the player side's own boundaries catch and draw on the
 * club's ground. A layout never throws for "inside", so the club's wrapper has rendered when it does.
 */
export const FORCE_ERROR_AT_HEADER = "x-e2e-force-error-at";

export async function throwWhenTheTestAsks(where: "outside" | "inside" = "outside"): Promise<void> {
  const key = process.env.E2E_FORCE_ERROR_KEY;
  if (!key) return;
  // Never on any Vercel deployment (production or preview), even if the key were set there by mistake.
  if (process.env.VERCEL) return;
  const asked = await headers();
  const sent = asked.get(FORCE_ERROR_HEADER);
  const inside = asked.get(FORCE_ERROR_AT_HEADER) === "inside";
  if ((where === "inside") !== inside) return;
  if (sent !== null && sent === key) throw new Error("zz-forced-error: a test asked this screen to fail");
}
