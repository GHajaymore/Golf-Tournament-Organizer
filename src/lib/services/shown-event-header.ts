import "server-only";
import { headers } from "next/headers";
import { SHOWN_EVENT_HEADER } from "@/lib/domain/shown-event";

/**
 * Does the screen this request came from show `eventId` ("" is no event open, on both sides)? Every press a person makes goes through the
 * page's script, which says it (`instrumentation-client.ts`), and a page with no event on it says that too (`NO_EVENT_ON_PAGE`), which is
 * a NO. A request that does not say at all is let through: it is a tab opened before this rule, and refusing it would refuse every press
 * there until a reload, losing what was typed. In its own file because the unit and audit suites press actions with no browser, and
 * answer this one for it (`vitest.setup.ts`, `vitest.audit.setup.ts`).
 */
export async function screenShows(eventId: string): Promise<boolean> {
  const shown = (await headers()).get(SHOWN_EVENT_HEADER);
  // A tab opened before 12 Dec 2026 does not say. It is answered as it was then: this header is a comparison, never the authority.
  if (shown === null) return true;
  return shown === eventId;
}
