import { test, expect } from "@playwright/test";
import { clickAndExplain } from "./stalled-click";

/**
 * B112 PROBE, NOT FOR MAIN. Forces the stalled-click path so the `stall-cdp:` lines appear in one CI run.
 * (a) a JS busy loop, (b) a forced-layout loop (JS that reads offsetWidth after writing style), each started
 * from a timer so it begins right before the click. Read the `[stalled-click]` / `stall-cdp:` lines in the log.
 */
test.use({ trace: "off" });

async function spinThenClick(page: import("@playwright/test").Page, testInfo: import("@playwright/test").TestInfo, label: string, body: string) {
  await page.goto("/");
  await page.evaluate(`(() => {
    const btn = document.createElement("button");
    btn.id = "zz-probe-target";
    btn.textContent = "zz probe";
    document.body.appendChild(btn);
    setTimeout(() => { ${body} }, 50);
  })()`);
  const target = page.locator("#zz-probe-target");
  // 3 s before the look; the loop runs 40 s so the 5 s probe, then the CDP capture, all find it spinning.
  await clickAndExplain(page, target, label, testInfo, 3_000);
  await expect(target).toBeVisible();
}

test("probe (a): JS busy loop before a click", async ({ page, browserName }, testInfo) => {
  test.skip(browserName !== "chromium", "CDP capture is Chromium only");
  test.setTimeout(120_000);
  await spinThenClick(page, testInfo, "zz-probe-js-loop", `const end = Date.now() + 40000; function zzBusySpin() { while (Date.now() < end) {} } zzBusySpin();`);
});

test("probe (b): forced-layout loop before a click", async ({ page, browserName }, testInfo) => {
  test.skip(browserName !== "chromium", "CDP capture is Chromium only");
  test.setTimeout(120_000);
  await spinThenClick(
    page,
    testInfo,
    "zz-probe-layout-loop",
    `const end = Date.now() + 40000; const el = document.body; function zzLayoutThrash() { let i = 0; while (Date.now() < end) { el.style.paddingLeft = (i++ % 7) + "px"; void el.offsetWidth; } } zzLayoutThrash();`,
  );
});
