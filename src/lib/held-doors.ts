import { headers } from "next/headers";
import { LEAGUE_PLAYOFFS_HELD, SCORE_FILES_HELD } from "@/lib/domain/held-for-later";

/**
 * WHETHER A DOOR HELD FOR LATER IS SHUT FOR THIS REQUEST (`domain/held-for-later.ts`). Asked on the server only: a screen of the browser's
 * is handed the answer.
 *
 * A browser test opens both doors for its own requests, as `e2e-force-error.ts` makes a screen throw: the server was started with
 * `E2E_FORCE_ERROR_KEY`, and the request carries that same value in `x-e2e-open-held-doors`. No key, and no header is read; never on Vercel.
 */
export const OPEN_HELD_DOORS_HEADER = "x-e2e-open-held-doors";

async function openedByTheTest(): Promise<boolean> {
  const key = process.env.E2E_FORCE_ERROR_KEY;
  if (!key) return false;
  // Never on any Vercel deployment (production or preview), even if the key were set there by mistake.
  if (process.env.VERCEL) return false;
  return (await headers()).get(OPEN_HELD_DOORS_HEADER) === key;
}

export async function scoreFilesHeld(): Promise<boolean> {
  return SCORE_FILES_HELD && !(await openedByTheTest());
}

export async function leaguePlayoffsHeld(): Promise<boolean> {
  return LEAGUE_PLAYOFFS_HELD && !(await openedByTheTest());
}
