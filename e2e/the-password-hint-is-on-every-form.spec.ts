import { test, expect } from "./coverage";
import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { landingSettled } from "./landing-settled";

/**
 * THE UNDER-10 HINT, TYPED INTO EVERY FORM THAT CREATES A PASSWORD (Ajay's
 * August ask: a hint when a password is under 10 characters, on sign-up and
 * reset).
 *
 * A person types a short password and is told, beside the box, how many more
 * characters it needs; one more keystroke and the count falls; at ten it stops
 * counting. Said on the three screens that create a password: sign-up, the
 * invited person's "Set your password", and the emailed reset link. The wiring
 * is also held without a browser in `password-hint-is-on-every-form.test.tsx`;
 * this is the one that types.
 */

const prisma = new PrismaClient();
const STEM = "zz-pw-hint-e2e";
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

test("a short password is counted down on sign-up, on the invited person's first password, and on reset", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  const mark = `${STEM}-${process.pid}-${testInfo.project.name}`;
  const invited = `${mark}-invited@example.invalid`;
  const resetter = `${mark}-reset@example.invalid`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "password hint");

  try {
    const org = await prisma.organization.create({ data: { name: `${mark} Club`, kind: "club" } });
    const event = await prisma.event.create({
      data: { organizationId: org.id, name: `${mark} Open`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${mark}-tok` },
    });
    await prisma.account.create({ data: { eventId: event.id, email: invited, name: "Zz Invited", role: "admin" } });
    const user = await prisma.user.create({
      data: { email: resetter, name: "Zz Resetter", password: "x:unusable", emailVerifiedAt: new Date() },
    });
    const token = randomBytes(32).toString("hex");
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 10 * 60 * 1000) },
    });

    // The three boxes in turn: the rule first, then the count down as it is typed.
    const counts = async (box: ReturnType<typeof page.getByPlaceholder>, hint: ReturnType<typeof page.locator>) => {
      await expect(hint, "the rule is not said before anything is typed").toHaveText("At least 10 characters");
      await box.pressSequentially("abcdef", { delay: 15 });
      await expect(hint, "six typed, four to go").toHaveText("4 more characters");
      await box.pressSequentially("ghi", { delay: 15 });
      await expect(hint, "nine typed, one to go (singular)").toHaveText("1 more character");
      await box.pressSequentially("j", { delay: 15 });
      await expect(hint, "ten typed and the count is still on screen").not.toHaveText(/more character/);
    };

    // 1. Sign-up.
    await page.goto("/");
    await landingSettled(page);
    await page.getByRole("tab", { name: "Sign up", exact: true }).click();
    await expect(page.getByRole("tab", { name: "Sign up", exact: true })).toHaveAttribute("aria-selected", "true");
    await counts(page.getByPlaceholder("Choose a password"), page.locator("#login-password-hint"));

    // 2. The invited person's first password: refused as a wrong password is, then the way in is offered.
    await page.getByRole("tab", { name: "Log in", exact: true }).click();
    await page.locator("#login-email").fill(invited);
    await page.getByPlaceholder("Your password").fill("not-the-one-set-77");
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page.getByText(/Wrong email or password/)).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Invited, and never set a password?" }).click();
    await expect(page.getByText("Set your password")).toBeVisible({ timeout: 20_000 });
    await counts(page.getByPlaceholder("Choose a password"), page.locator("#claim-password-hint"));

    // 3. The emailed reset link.
    await page.goto(`/reset-password?token=${token}`);
    await counts(page.getByPlaceholder(/At least \d+ characters/), page.locator("#password-hint"));

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    const users = await prisma.user.findMany({ where: { email: { startsWith: mark } }, select: { id: true } });
    await prisma.passwordResetToken.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
    await prisma.event.deleteMany({ where: { name: { startsWith: mark } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: mark } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: mark } } });
    await prisma.$disconnect();
  }
});
