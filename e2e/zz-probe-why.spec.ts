import { test } from "@playwright/test";

/** Which events a tap outside an open working sends, and whether it closes: a context as the projects make it, and one with `isMobile`. */
for (const isMobile of [undefined, true] as const) {
  for (const wait of [0, 1500]) {
    for (const how of ["click", "tap", "escape"] as const) {
      test(`isMobile ${isMobile}, wait ${wait}, ${how}`, async ({ browser, baseURL }, info) => {
        const use = info.project.use;
        const ctx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, viewport: use.viewport, hasTouch: true, isMobile, serviceWorkers: "block" });
        const page = await ctx.newPage();
        await page.goto("/faq");
        await page.getByRole("heading", { level: 1 }).waitFor();
        await page.evaluate(() => {
          const w = window as unknown as { seen: string[] };
          w.seen = [];
          for (const t of ["pointerdown", "pointerup", "pointercancel", "mousedown", "touchstart", "touchend", "click", "keydown"])
            window.addEventListener(t, (e) => w.seen.push(`${t}:${(e as PointerEvent).pointerType ?? ""}:${(e.target as Element).tagName}`), { capture: true, passive: true });
          const d = document.createElement("details");
          d.className = "why why-inline";
          d.open = true;
          d.innerHTML = '<summary class="why-figure">zz</summary><span class="why-says" role="note">zz says</span>';
          document.querySelector("h1")!.after(d);
        });
        await page.waitForTimeout(wait);
        const h1 = page.getByRole("heading", { level: 1 });
        if (how === "click") await h1.click();
        else if (how === "tap") await h1.tap();
        else await page.keyboard.press("Escape");
        await page.waitForTimeout(700);
        const out = await page.evaluate(() => ({ open: document.querySelector<HTMLDetailsElement>("details.why")!.open, seen: (window as unknown as { seen: string[] }).seen, coarse: matchMedia("(pointer: coarse)").matches }));
        console.log(`PROBE ${info.project.name} isMobile=${isMobile} wait=${wait} ${how}: ${out.open ? "STILL OPEN" : "closed"} coarse=${out.coarse} ${out.seen.join(" ")}`);
        await ctx.close();
      });
    }
  }
}
