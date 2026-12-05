import { test, expect } from "./coverage";
import { seed, teardown } from "../scripts/seed-club.mjs";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { createHmac } from "node:crypto";
import { SUPPORT_EMAIL } from "../src/lib/contact";

/**
 * B41 (decision A9): a signed-in person on Your account sees "Contact support", and it writes to the
 * support address in `contact.ts` (read here from the constant, not retyped).
 * One project: a link's address does not depend on width; `layout.spec` measures this screen.
 */

const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;

let club: Awaited<ReturnType<typeof seed>>;

test.beforeAll(async ({}, testInfo) => {
  if (testInfo.project.name !== "phone") return;
  club = await seed();
});
test.afterAll(async ({}, testInfo) => {
  if (testInfo.project.name !== "phone") return;
  await teardown();
});

test("Your account offers Contact support, to the shared support address", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "one project: the address does not change with the width");
  const userId = club.player.session.split("~")[0];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  await context.addCookies([{ name: "ng_session", value: sign(signedInNow(userId, Date.now() - 5_000)), url: baseURL! }]);
  try {
    const page = await context.newPage();
    await page.goto("/account");
    // CONTROL: this is her account page, or a front door would pass the link check by accident.
    await expect(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
    const link = page.getByRole("link", { name: "Contact support" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", `mailto:${SUPPORT_EMAIL}`);
  } finally {
    await context.close();
  }
});
