import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, type Locator, type Page } from "./coverage";

/**
 * PICTURES FOR THE UI/UX LEAD, on a throwaway branch only: never merged.
 * One PNG per ground of the window as the person sees it, and, where `whole` is given, that element in full.
 */
export async function shot(page: Page, name: string, whole?: Locator) {
  const info = test.info();
  const dir = join("test-results", "ui-pictures");
  mkdirSync(dir, { recursive: true });
  try {
    for (const ground of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: ground });
      const file = join(dir, `${name}-${info.project.name}-${ground}.png`);
      await page.screenshot({ path: file, animations: "disabled" });
      await info.attach(`${name}-${ground}`, { path: file, contentType: "image/png" });
      if (whole) await whole.screenshot({ path: join(dir, `${name}-whole-${info.project.name}-${ground}.png`), animations: "disabled" });
    }
  } finally {
    await page.emulateMedia({ colorScheme: "light" });
  }
}
