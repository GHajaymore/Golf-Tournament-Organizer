import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";

/**
 * A REFUSED PRESS ON ENTRIES NEVER SAYS "SAVED" (B137-b; the shared hook is `useSaveStatus(pending, failed)`).
 *
 * The secretary adds a player whose name is longer than the server takes. The server refuses in words, said
 * under the Add form where the press was, and the table's badge must NOT say "Saved" beside it. Then she types a
 * name that works: the stale refusal is gone with the press and the badge says Saved (a stale error must not hide
 * a true Saved).
 *
 * The box stops a person typing at the limit, so the long name is set the way a paste past it would arrive.
 * Its own club and tournament (`zz-refused1`), the fixture organizer made an admin of it for the run; all
 * deleted after.
 */

const prisma = new PrismaClient();
const MARK = "zz-refused1";
const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { organizer: { session: string } };
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;
test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });

const ids = { org: "", event: "" };

test.beforeAll(async () => {
  const admin = { userId: data.organizer.session.split("~")[0] };
  await prisma.user.findUniqueOrThrow({ where: { id: admin.userId }, select: { id: true } });
  const org = await prisma.organization.create({ data: { name: `${MARK} club ${Date.now()}`, kind: "club" } });
  ids.org = org.id;
  await prisma.subscription.create({ data: { organizationId: org.id, plan: "free" } });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: admin.userId, role: "admin" } });
  const token = `${MARK}-${Date.now()}`;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Refused Add`,
      status: "draft",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${token}-share`,
      registrationToken: token,
    },
  });
  ids.event = event.id;
});

test.afterAll(async () => {
  try {
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.org) {
      await prisma.organizationMember.deleteMany({ where: { organizationId: ids.org } });
      await prisma.subscription.deleteMany({ where: { organizationId: ids.org } });
      await prisma.organization.deleteMany({ where: { id: ids.org } });
    }
  } finally {
    await prisma.$disconnect();
  }
});

test("a refused add says why under the form and never Saved, and the next add that works says Saved", async ({ page, context, baseURL }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "organizer");
  await context.addCookies([{ name: "ng_active_event", value: sign(ids.event), url: baseURL! }]);

  await page.goto(`/registration?bust=${Date.now()}`);
  const nameBox = page.getByLabel("Player name");
  await expect(nameBox, "Entries has no Add form").toBeVisible({ timeout: 20_000 });
  const add = page.getByRole("button", { name: /Add to field/ });
  // The badge only (a live region), never other words on the page that happen to be "Saved".
  const saved = page.locator('span[aria-live="polite"]').filter({ hasText: /^\s*Saved\s*$/ });

  // A name past the limit, set as a paste past maxLength would arrive.
  await nameBox.evaluate((el: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, "Z".repeat(200));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(nameBox, "the long name did not reach the box").toHaveValue(/^Z{200}$/);
  await expect(add, "Add is not pressable with a name in the box").toBeEnabled();
  await add.click();
  // The refusal first, so the absence of Saved below is not a pass on nothing.
  await expect(
    page.locator('p[role="alert"]').filter({ hasText: /Keep the name to \d+ characters/ }),
    "the refusal is not said under the Add form",
  ).toBeVisible({ timeout: 20_000 });
  // Settled: the button is pressable again, so "no Saved" is a statement about the end of the press.
  await expect(add, "the refused press never settled").toBeEnabled({ timeout: 20_000 });
  await expect(saved, "a refused add says Saved (B137-b)").toHaveCount(0);
  expect(await prisma.player.count({ where: { eventId: ids.event } }), "CONTROL: the refused add was stored").toBe(0);

  // A press that works: the refusal goes with the press, and the table says Saved.
  await nameBox.fill(`${MARK} Pat Example`);
  await add.click();
  // The badge first: it is up for about two seconds, so nothing slow may sit between the press and this look.
  await expect(saved.first(), "an add that worked did not say Saved").toBeVisible({ timeout: 20_000 });
  expect(await prisma.player.count({ where: { eventId: ids.event } }), "the add that works was not stored").toBe(1);
  await expect(page.locator('p[role="alert"]').filter({ hasText: /Keep the name to/ }), "the stale refusal is still up").toHaveCount(0);

  expect(errors, errors.join("\n")).toEqual([]);
});
