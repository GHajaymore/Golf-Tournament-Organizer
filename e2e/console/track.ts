import type { Locator, Page } from "@playwright/test";
import { faceDrawn, faceTold, type Face } from "./which";

/**
 * WHERE THE TOURNAMENT IS, STOP BY STOP, wherever Home draws it: the track on the page, or, at a desk in the new frame, the rail,
 * whose rows are the same stops with the same marks, words and reasons, and whose group in hand has the count for its title. On a
 * phone the page's own track is drawn in both.
 */
export interface Track {
  face: Face;
  /** "Set up · 2 of 4 done · 1 optional": the part in hand, counted. */
  head: Locator;
  /** The stops of one part, each with its `data-state`. */
  stops: (part: "setup" | "play" | "finish") => Locator;
}

/** Home is open: which of the two it draws, and where its count and its stops are read. */
export async function trackDrawn(page: Page): Promise<Track> {
  const own = page.locator("section.ls:not(.ls-folded)");
  const rail = page.locator(".sh-rail");
  // The rail is a desk's: from 821px (`shell/shell.css`). A phone keeps the page's own track in the new frame too.
  const desk = (page.viewportSize()?.width ?? 0) > 820;
  const face = await faceDrawn(page, { told: desk ? faceTold(page.url(), "frame") : "old" }, "Home's track", { old: own.locator(".ls-track"), new: rail });
  return face === "new"
    ? {
        face,
        head: rail.locator(".sh-group").filter({ hasText: / of \d+ done/ }),
        stops: (part) => rail.locator(`[data-group="${part}"] li.sh-row[data-state]`),
      }
    : { face, head: own.locator(".ls-title"), stops: (part) => own.locator(`[data-group="${part}"] li.ls-stop`) };
}
