import { createHmac } from "node:crypto";
import { test, expect } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";

/**
 * LAUNCH REFUSES A FIELD ON TEES NOBODY CHOSE (GP-2 interim, 8 Dec 2026), as the secretary meets it.
 *
 * A dated net medal at a course with two sets (Blue first by position, then White), four men entered, and no tees
 * chosen for the tournament, a flight or a player. Until this change the board priced every man off Blue by position
 * and Launch said nothing. Now, on the dashboard:
 *
 *   - Launch tournament is disabled, and the reason says how many players have no tees, in which round, and why;
 *   - its way out is a link to Tournament details, where the tees are chosen;
 *   - the tournament stays a draft;
 *   - CONTROL: once the tournament's tees are chosen (White), the same button is enabled. It is not pressed.
 *
 * Marked zz-gp2-launch, one club per screen size, invented names, `@example.invalid`, deleted in a `finally`.
 * Service workers blocked. Memory: one browser context and one page, about 150 MB. WHAT IT CANNOT SEE: the server
 * doors and the arithmetic, held by `launch-refuses-unchosen-tees.audit.test.ts` and the matrix cell "GP-2 interim".
 */

const prisma = new PrismaClient();
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;
const PARS = JSON.stringify(new Array(18).fill(4));
const SI = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));
const YARDS = JSON.stringify(new Array(18).fill(400));
const REFUSAL =
  "4 players have no tees chosen for Round 1, so there is no Course Handicap to give them: handicaps are worked from the tees played. Choose the tees on Tournament details, then launch.";

test("launch is refused in place while nobody has chosen the tees, with the way to Tournament details", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const size = testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase();
  const mark = `zz-gp2-launch-${size}`;
  const email = `${mark}@example.invalid`;
  const ids = { user: "", org: "", event: "", white: "" };
  const errors: string[] = [];
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const status = async () => (await prisma.event.findUniqueOrThrow({ where: { id: ids.event } })).status;
  try {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.organization.deleteMany({ where: { name: `${mark} club` } });
    const user = await prisma.user.create({ data: { email, name: "Zz Tees Secretary", password: "x:unusable", emailVerifiedAt: new Date() } });
    ids.user = user.id;
    const org = await prisma.organization.create({
      data: {
        name: `${mark} club`, kind: "club", timeZone: "America/New_York", locale: "en-US",
        members: { create: { userId: user.id, role: "owner" } },
      },
    });
    ids.org = org.id;
    const course = await prisma.course.create({
      data: { organizationId: org.id, name: `${mark} Heathfield`, city: "", pars: PARS, yards: YARDS, strokeIndex: SI },
    });
    await prisma.tee.create({ data: { courseId: course.id, name: "Blue", courseRating: 73.5, slopeRating: 135, par: 72, position: 0 } });
    ids.white = (await prisma.tee.create({ data: { courseId: course.id, name: "White", courseRating: 71.0, slopeRating: 128, par: 72, position: 1 } })).id;
    const event = await prisma.event.create({
      data: {
        organizationId: org.id, name: `${mark} Monthly Medal`, dates: "Nov 14", startOn: "2026-11-14", endOn: "2026-11-14",
        course: `${mark} Heathfield`, courseId: course.id, city: "", address: "", regDeadline: "",
        status: "draft", shareToken: `${mark}-${Date.now()}`, customPars: PARS, customStrokeIndex: SI, customYards: YARDS,
      },
    });
    ids.event = event.id;
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
    await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net" } });
    for (const [i, [name, handicap]] of ([["Wendell Okafor", 2.0], ["Ruari Tamsin", 18.0], ["Pim Doucette", 9.4], ["Lorcan Abeyta", 27.3]] as const).entries()) {
      await prisma.player.create({
        data: { eventId: event.id, name, email: `${mark}-${i}@example.invalid`, handicap, gender: "M", seed: i + 1, status: "confirmed" },
      });
    }
    await prisma.account.create({ data: { eventId: event.id, email, name: "Zz Tees Secretary", role: "admin" } });
    await ctx.addCookies([
      { name: "ng_session", value: sign(signedInNow(user.id)), url: baseURL! },
      { name: "ng_active_event", value: sign(event.id), url: baseURL! },
    ]);

    const page = await ctx.newPage();
    watchPageErrors(page, errors);
    await page.goto(`/dashboard?bust=${Date.now()}`);

    // Refused in place: the button is disabled, and the reason is the gate's own sentence.
    const launch = page.getByRole("button", { name: "Launch tournament" }).first();
    await expect(launch, "Launch tournament is not offered").toBeVisible({ timeout: 30_000 });
    await expect(launch, "Launch went through over a field on tees nobody chose").toBeDisabled();
    await expect(launch).toHaveAttribute("aria-disabled", "true");
    const reason = page.locator(`#${await launch.getAttribute("aria-describedby")}`);
    await expect(reason).toContainText(REFUSAL);
    // Its way out is the screen the tees are chosen on.
    await expect(reason.getByRole("link", { name: "Choose the tees on Tournament details" })).toHaveAttribute("href", "/event");
    expect(await status(), "refusing changed the tournament").toBe("draft");

    // CONTROL: the tournament's tees chosen, and the same button is enabled (not pressed: this spec launches nothing).
    await prisma.event.update({ where: { id: event.id }, data: { defaultTeeId: ids.white } });
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(launch, "Launch stayed refused with the tees chosen").toBeEnabled({ timeout: 30_000 });
    expect(await status()).toBe("draft");
    expect(errors).toEqual([]);
  } finally {
    await ctx.close().catch(() => {});
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
    await prisma.$disconnect();
  }
});
