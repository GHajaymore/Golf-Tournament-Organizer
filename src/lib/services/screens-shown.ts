import "server-only";
import { headers } from "next/headers";
import { mergesShown, type ScreenKey } from "@/lib/domain/console-merges";
import { isOwner } from "@/lib/owner";
import { keepingPreviewIn, previewModeOf, type ConsoleMode } from "@/lib/console-url";

/**
 * WHICH REDESIGNED SCREENS DOES THIS REQUEST SHOW? (R1c). One answer for a page: the request's own
 * query (`x-search`, set by the middleware) asked of `mergesShown` for this viewer, exactly as the
 * layout asks it. A page that varies by a redesigned screen calls this and never `mergesShown`
 * itself (`console-merges.test.ts` refuses a second caller). Server only: it reads the request.
 */
export async function screensShownFor(session: { email: string }): Promise<ReadonlySet<ScreenKey>> {
  const asked = await headers();
  return mergesShown(asked.get("x-search") ?? "", { owner: isOwner(session.email) });
}

/**
 * THE SAME ANSWER FOR A SERVER ACTION that changes what is stored only where a redesigned screen is shown. Read from the
 * request itself on the server (never an argument, so a caller cannot send it). Where there is NO request (a script, an audit
 * calling the action directly) the answer is "none shown", which is what every caller did before the screens existed. ONLY that
 * one condition is caught: any other error (a session or database fault) propagates, so it can never quietly turn a screen off.
 */
export async function screensShownForAction(session: { email: string }): Promise<ReadonlySet<ScreenKey>> {
  try {
    return await screensShownFor(session);
  } catch (e) {
    if (outsideARequest(e)) return new Set<ScreenKey>();
    throw e;
  }
}

/** Next's own error for `headers()` with no request, and vitest's for a `next/headers` mock that offers no `headers`. */
export function outsideARequest(e: unknown): boolean {
  const said = e instanceof Error ? e.message : "";
  return /was called outside a request scope/i.test(said) || /No ["']?headers["']? export is defined on the ["']?next[/]headers["']? mock/i.test(said);
}

/** The preview this request is in (`previewModeOf`), for a redirect or a link that must stay inside it. */
export async function previewModeNow(): Promise<ConsoleMode | null> {
  return previewModeOf((await headers()).get("x-search") ?? "");
}

/**
 * A path as this request should be sent to it: the preview kept while the screen is only previewed. A server redirect is
 * `redirect(await keepingPreview(path))` (WA-36), never `redirect(path)`: it narrows like `redirect` and keeps both preview words.
 */
export async function keepingPreview(path: string): Promise<string> {
  const mode = await previewModeNow();
  return keepingPreviewIn(path, mode);
}
