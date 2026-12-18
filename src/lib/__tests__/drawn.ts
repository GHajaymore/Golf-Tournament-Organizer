import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

/**
 * `renderToStaticMarkup` for a screen with files of its own (`next/dynamic`, drawn on the server).
 *
 * The app's server waits for those files. A static render does not: the first time it meets one it
 * LEAVES THAT PART OUT and says nothing, so a test would read half a page. So: draw, let the files it
 * asked for arrive, and draw again until nothing is added. From then on the parts are in hand, and a
 * plain `renderToStaticMarkup` of the same parts draws them too.
 */
export async function drawn(el: ReactElement): Promise<string> {
  let last = renderToStaticMarkup(el);
  for (let i = 0; i < 20; i++) {
    await vi.dynamicImportSettled();
    await new Promise((r) => setTimeout(r, 0));
    const html = renderToStaticMarkup(el);
    if (html && html === last) return html;
    last = html;
  }
  throw new Error("the screen never settled: a file of its own did not arrive");
}
