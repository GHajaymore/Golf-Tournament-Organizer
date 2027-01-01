import { createHmac } from "node:crypto";
import type { BrowserContext } from "@playwright/test";

/**
 * THE EVENT THIS BROWSER HAD OPEN IS NOT THERE ANY MORE (deleted on another device): its cookie names an event nobody can open. The
 * app shows the club's own screens then, and no event's rail.
 */
export async function eventNoLongerThere(ctx: BrowserContext, baseURL: string): Promise<void> {
  const gone = "zz-an-event-that-is-gone";
  const value = `${gone}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(gone).digest("base64url")}`;
  await ctx.clearCookies({ name: "ng_active_event" });
  await ctx.addCookies([{ name: "ng_active_event", value, url: baseURL }]);
}
