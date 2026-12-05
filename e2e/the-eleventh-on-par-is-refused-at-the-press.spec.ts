import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { PLANS } from "../src/lib/plans";

/**
 * THE PLAN'S LAST PLACE IS REFUSED AT THE PRESS, NOT QUEUED (B178; Ajay, 2 Dec 2026).
 *
 * A club on Par terms has a field of the plan's limit in a tournament. The secretary adds one more on Entries,
 * as she would at the desk: the refusal is said under the Add form, where the press was, in the plan's words
 * (the limit, and that a higher plan lifts it), and nobody is written. Before, the add "worked" and the person
 * sat on the waiting list, on Entries and on no card.
 *
 * The limit is read from the plan, never typed here. The field is filled one short first: the press that takes
 * the last place works (the control), and the next is the refusal.
 *
 * Its own club and tournament (`zz-onecap1`), the fixture organizer made an admin of it for the run; all
 * deleted after. Not run locally: CI is where this spec first runs.
 */

const prisma = new PrismaClient();
const MARK = "zz-onecap1";
const CAP = PLANS.free.limits.playersPerEvent as number;
const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { organizer: { session: string } };
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;
test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });

const ids = { org: "", event: "" };

test.beforeAll(async () => {
  const admin = { userId: data.organizer.session.split("~")[0] };
  await prisma.user.findUniqueOrThrow({ where: { id: admin.userId }, select: { id: true } });
  const org = await prisma.organization.create({ data: { name: `${MARK} club ${Date.now()}`, kind: "club" } });
  ids.org = org.id;
  // Created on the published terms: the cap is enforced for this club.
  await prisma.subscription.create({ data: { organizationId: org.id, plan: "free", planTermsApply: true } });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: admin.userId, role: "admin" } });
  const token = `${MARK}-${Date.now()}`;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Full Field`,
      status: "draft",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      shareToken: `${token}-share`,
      registrationToken: token,
    },
  });
  ids.event = event.id;
  // One short of the limit.
  for (let i = 1; i < CAP; i += 1) {
    await prisma.player.create({ data: { eventId: event.id, name: `${MARK} Entrant ${i}`, status: "confirmed", seed: i, handicap: 10 } });
  }
});

test.afterAll(async () => {
  try {
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.org) {
      await prisma.organizationMember.deleteMany({ where: { organizationId: ids.org } });
      await prisma.member.deleteMany({ where: { organizationId: ids.org } });
      await prisma.subscription.deleteMany({ where: { organizationId: ids.org } });
      await prisma.organization.deleteMany({ where: { id: ids.org } });
    }
  } finally {
    await prisma.$disconnect();
  }
});

test("the last place on the plan is added, the next is refused beside the press and nothing is written", async ({ page, context, baseURL }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "organizer");
  await context.addCookies([{ name: "ng_active_event", value: sign(ids.event), url: baseURL! }]);

  await page.goto(`/registration?bust=${Date.now()}`);
  const nameBox = page.getByLabel("Player name");
  await expect(nameBox, "Entries has no Add form").toBeVisible({ timeout: 20_000 });
  const add = page.getByRole("button", { name: /Add to field/ });
  const inField = () => prisma.player.count({ where: { eventId: ids.event, status: "confirmed" } });
  const everyone = () => prisma.player.count({ where: { eventId: ids.event } });

  // CONTROL: the press that takes the last place works, so the refusal below is about the cap and not the form.
  await nameBox.fill(`${MARK} Last Place`);
  await add.click();
  await expect.poll(inField, { timeout: 20_000, message: "the add that fits was not made" }).toBe(CAP);

  // The press SETTLES before the next name is typed: a success clears the name box (`setName("")`) when the action
  // returns, and a name typed while it was still under way was wiped, leaving Add rightly disabled for an empty name.
  await expect(nameBox, "the add form did not settle after the press").toHaveValue("", { timeout: 20_000 });
  // The next press: refused where it was made, in the plan's words.
  await nameBox.fill(`${MARK} One Too Many`);
  await expect(add, "Add is not pressable with a name in the box").toBeEnabled();
  await add.click();
  await expect(
    page.locator('p[role="alert"]').filter({ hasText: new RegExp(`holds up to ${CAP} players`) }),
    "the refusal is not said under the Add form",
  ).toBeVisible({ timeout: 20_000 });
  await expect(
    page.locator('p[role="alert"]').filter({ hasText: /higher plan lifts the limit/ }),
    "the refusal does not say the way out",
  ).toBeVisible();
  await expect(add, "the refused press never settled").toBeEnabled({ timeout: 20_000 });
  expect(await everyone(), "the refused add wrote a row").toBe(CAP);
  expect(await prisma.player.count({ where: { eventId: ids.event, name: `${MARK} One Too Many` } }), "the refused name is on the list").toBe(0);

  // Self-entries past the limit queue; Entries says the PLAN is why, beside the waiting list, with the way out.
  await prisma.player.create({ data: { eventId: ids.event, name: `${MARK} Queued`, status: "waitlisted", seed: 99, handicap: 10 } });
  await page.goto(`/registration?bust=${Date.now()}`);
  await expect(
    page.getByTestId("plan-full-note"),
    "Entries does not say the plan is why they wait",
  ).toContainText(new RegExp(`Field full: the Par plan holds ${CAP} players in a tournament; 1 waiting. A higher plan lets them in`), { timeout: 20_000 });

  expect(errors, errors.join("\n")).toEqual([]);
});
