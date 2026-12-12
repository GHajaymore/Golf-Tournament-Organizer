import "server-only";
import { headers } from "next/headers";
import { SHOWN_EVENT_HEADER } from "@/lib/domain/shown-event";

/**
 * Does the screen this request came from show `eventId` ("" is no event open, on both sides)? A request that does not say is a NO: every press a person makes goes through
 * the page's script, which says it (`instrumentation-client.ts`), so what arrives without it is a tab from before this rule or a caller
 * that is not a screen. In its own file because the unit and audit suites press actions with no browser, and answer this one for it
 * (`vitest.setup.ts`, `vitest.audit.setup.ts`).
 */
export async function screenShows(eventId: string): Promise<boolean> {
  return ((await headers()).get(SHOWN_EVENT_HEADER) ?? "") === eventId;
}
