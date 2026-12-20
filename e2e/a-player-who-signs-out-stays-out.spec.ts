import { createHmac } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { test, expect, type Page } from "./coverage";
import { signedInNow } from "../scripts/session-cookie.mjs";

/**
 * A PLAYER WHO VISITS IS KEPT SIGNED IN, AND ONE WHO SIGNS OUT STAYS OUT, in a browser.
 *
 * Opening the player's app renews a sign-in that is more than a day old, with one quiet call
 * (`POST /api/keep-signed-in`). On a slow signal that call can still be out when somebody presses Sign out on the
 * clubhouse iPad, and its late answer must not sign them in again. The server cannot know; the screen has to drop the
 * call. The rules about who is renewed and for how long are held against real rows in
 * `a-player-stays-signed-in.audit.test.ts`.
 *
 * The late answer is the test's own, given with a good sign-in on it. The CONTROL gives the same answer with nobody
 * signing out and sees the browser take it, or the rest would prove nothing. One project: a rule about a session, not
 * about a width.
 */

const prisma = new PrismaClient();
const STEM = "zz-stays-out-e2e";
const DAY = 24 * 60 * 60 * 1000;
const CALL = "**/api/keep-signed-in";
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;

const sessionHeld = async (page: Page) => (await page.context().cookies()).find((c) => c.name === "ng_session")?.value ?? "";

/** Hold the call until told, then answer it with this sign-in. */
async function holdTheCall(page: Page, lateSession: string) {
  let asked = 0;
  let letGo = () => {};
  const told = new Promise<void>((done) => (letGo = done));
  let answered = () => {};
  const over = new Promise<void>((done) => (answered = done));
  await page.route(CALL, async (route) => {
    asked++;
    await told;
    // A call the screen has dropped can no longer be answered.
    await route.fulfill({ status: 204, headers: { "set-cookie": `ng_session=${lateSession}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600` } }).catch(() => {});
    answered();
  });
  return {
    isOut: () => expect.poll(() => asked, { message: "the screen never asked to keep them signed in", timeout: 20_000 }).toBe(1),
    answerNow: async () => {
      letGo();
      await over;
    },
  };
}

test("a visit keeps a player signed in, and an answer that comes after Sign out does not bring them back", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "one project: a rule about a session, not about widths");
  test.setTimeout(120_000);
  const email = `${STEM}-${process.pid}@example.invalid`;
  try {
    const person = await prisma.user.create({ data: { email, name: "Zz Somebody", password: "x:unusable", emailVerifiedAt: new Date(Date.now() - 3 * DAY) } });
    const twoDaysOld = sign(signedInNow(person.id, Date.now() - 2 * DAY));
    const late = sign(signedInNow(person.id, Date.now() - 1000));
    const phone = async () => {
      const context = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined, serviceWorkers: "block" });
      await context.addCookies([{ name: "ng_session", value: twoDaysOld, url: baseURL! }]);
      return context.newPage();
    };
    const open = async (page: Page) => {
      await page.goto("/me/events");
      await expect(page.getByRole("heading", { level: 1, name: "Events", exact: true })).toBeVisible({ timeout: 20_000 });
    };

    // The real call: a visit on the second day leaves a newer sign-in in the browser.
    const visiting = await phone();
    await open(visiting);
    await expect.poll(() => sessionHeld(visiting), { message: "the visit did not renew the sign-in", timeout: 20_000 }).not.toBe(twoDaysOld);
    await visiting.reload();
    await expect(visiting.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
    await visiting.context().close();

    // CONTROL: a late answer is taken by a browser that is still on the screen.
    const waiting = await phone();
    const heldThere = await holdTheCall(waiting, late);
    await open(waiting);
    await heldThere.isOut();
    await heldThere.answerNow();
    await expect.poll(() => sessionHeld(waiting), { message: "CONTROL: the late answer was never taken" }).toBe(late);
    await waiting.context().close();

    // The same answer, after Sign out.
    const leaving = await phone();
    const heldHere = await holdTheCall(leaving, late);
    await open(leaving);
    await heldHere.isOut();
    await leaving.getByRole("button", { name: "Sign out", exact: true }).click();
    await leaving.getByRole("dialog").getByRole("button", { name: "Sign out", exact: true }).click();
    await leaving.waitForURL((u) => u.pathname === "/", { timeout: 20_000 });
    expect(await sessionHeld(leaving), "CONTROL: Sign out did not sign them out").toBe("");
    await heldHere.answerNow();
    await leaving.goto("/me/events");
    // A signed-out visitor is sent to the front door, which has drawn when its Log in tab is there. Only then does no Sign out mean anything.
    await expect(leaving.getByRole("tab", { name: "Log in", exact: true }), "they were not sent to the front door").toBeVisible({ timeout: 20_000 });
    await expect(leaving.getByRole("button", { name: "Sign out", exact: true })).toHaveCount(0);
    expect(await sessionHeld(leaving), "somebody signed out and the late answer signed them in again").toBe("");
    await leaving.context().close();
  } finally {
    await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
    await prisma.$disconnect();
  }
});
