import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * A SPEC THAT LOSES A TAB WITH NO SIGNAL CLOSES THE BROWSER, NOT THE PAGE (8 Dec 2026).
 *
 * `e2e/staff-card-offline.spec.ts:129` cut the signal, saved two holes (the save failed
 * `ERR_INTERNET_DISCONNECTED`), closed the PAGE, turned the signal back on and opened a new page to
 * be offered the kept holes back. The chooser never came, in two runs (48021983542 and 47975081525):
 * the new page's own server HTML already held the card. Nothing else in the trace had sent it — the
 * closed tab had, on its way out. `page.close()` answers once a tab is closing, not gone; a closing tab
 * is no longer one of the context's pages, so the offline switch and the trace have let go of it, and
 * its queue sends the card when the signal returns. The screen was right (the phone's copy matched the
 * club's, so there was nothing to offer); the test's "the scores were never sent" was not true.
 *
 * So, in a spec, while a context's signal is cut, a page of it is not closed: the phone is put away
 * whole (`storageState()`, then the context closed, which takes its network with it), and opened again
 * from that storage. The trap: `docs/claude/e2e-traps.md`.
 */

/** `page.close()` calls made while a context the test cut off is still offline, as "variable" names. */
function pagesClosedOffline(src: string): string[] {
  const found: string[] = [];
  // Each test (and each hook) on its own: an offline switch in one never carries into the next.
  for (const body of src.split(/\btest(?:\.\w+)?\s*\(/)) {
    const pages = new Set(Array.from(body.matchAll(/\b(\w+)\s*=\s*await\s+\w+\.newPage\s*\(/g), (m) => m[1]));
    const offline = new Set<string>();
    for (const m of body.matchAll(/\b(\w+)\s*\.\s*(setOffline\s*\(\s*(true|false)\s*\)|close\s*\()/g)) {
      const [, who, call, flag] = m;
      if (call.startsWith("setOffline")) {
        if (flag === "true") offline.add(who);
        else offline.delete(who);
      } else if (pages.has(who) && offline.size > 0) {
        found.push(who);
      } else {
        offline.delete(who);
      }
    }
  }
  return found;
}

const specs = readdirSync("e2e", { recursive: true })
  .map(String)
  .filter((f) => f.replace(/\\/g, "/").endsWith(".spec.ts"));

describe("a spec that loses a tab with no signal closes the browser, not the page", () => {
  it("CONTROL: the guard sees the specs, and sees an offending one", () => {
    expect(specs.length).toBeGreaterThan(50);
    expect(specs.filter((f) => /setOffline\s*\(\s*true/.test(readSource("e2e", f))).length, "no spec cuts the signal: the guard reads nothing").toBeGreaterThan(2);
    const closedPage = `test("x", async () => {
      const first = await context.newPage();
      await context.setOffline(true);
      await first.close();
      await context.setOffline(false);
    });`;
    expect(pagesClosedOffline(closedPage)).toEqual(["first"]);
    const putAway = `test("x", async () => {
      const first = await context.newPage();
      await context.setOffline(true);
      const kept = await context.storageState();
      await context.close();
      context = await browser.newContext({ storageState: kept });
      const second = await context.newPage();
      await second.close();
    });`;
    expect(pagesClosedOffline(putAway)).toEqual([]);
    const backOnline = `test("x", async () => {
      const page = await ctx.newPage();
      await ctx.setOffline(true);
      await ctx.setOffline(false);
      await page.close();
    });`;
    expect(pagesClosedOffline(backOnline)).toEqual([]);
  });

  it("no spec closes a page while its context has no signal", () => {
    const offenders = specs.flatMap((f) => pagesClosedOffline(readSource("e2e", f)).map((who) => `${f}: ${who}.close()`));
    expect(offenders, `close the phone whole (storageState, then context.close()), not the page: ${offenders.join("; ")}`).toEqual([]);
  });
});
