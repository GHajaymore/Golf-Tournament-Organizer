import { test, expect, closeAll, type Page, type Locator } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, memberSession, sessionOf, NAMES, type Club } from "./rounds-fixture";
import { openSettingsTab } from "./settings-tabs";

/**
 * THE SECRETARY PICKS THE CLUB'S COLOURS, AND EVERY SCREEN TAKES THEM; A VISITING EVENT ADMIN CAN ONLY LOOK
 * (Ajay: no browser test did the club's branding as the secretary — `club-branding-logo.spec.ts` is the logo,
 * this is the colour; `club-theme.spec.ts` is the Light/Dark ground on the shared club).
 *
 * Club settings → Colour, on a throwaway club (`zz-brc-…`) with its own tournament and one member:
 *
 *   a Sun-ready scheme   Light is chosen, then a ready-made pair that is not the one on and that the picker itself
 *                        grades "Good in sun" (the badge is on the thing being chosen, before the click). Saved: the
 *                        club row holds it, and the console, the public board and the member's /me all read the SAME
 *                        accent (`--color-accent` and `--color-accent-200`) and ground, and not the one they had.
 *   back to default      "Back to default (…)" and Save: the stock pair is stored again and the three screens agree
 *                        on an accent that is not the chosen scheme's.
 *   read only            a visiting event Admin with no seat at the club is offered "See the colours": the schemes
 *                        are there and cannot be pressed, and there is no Save.
 *
 * WHAT IT CANNOT SEE: whether a colour is readable in sunlight — `themes.test` grades every scheme and
 * `legible.spec` reads the rendered text; this reads which colours the screens are WEARING. A custom hex colour is
 * the hex box's own spec (`every-text-box.spec.ts`).
 */

const WALKED = ["desktop", "phone"];

test.describe.configure({ timeout: 240_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-brc-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

async function withClub(project: string, what: string, body: (club: Club, eventId: string, token: string, member: string) => Promise<void>) {
  const mark = `zz-brc-${what}-${project}`;
  try {
    const club = await makeClub(mark, { plan: "society" });
    const { event } = await makeEvent(club, "Spring Medal", { status: "live", stages: [{}], players: 4, event: { leaderboardVisibility: "public" } });
    const member = await memberSession(event.id, `${mark}-p0@example.invalid`, NAMES[0]);
    await body(club, event.id, event.shareToken, member.session);
  } finally {
    await dropClub(mark);
  }
}

/** What a screen is wearing: the ground, whether that is light, and the accent at two steps. Read where the content is. */
async function wearing(page: Page, url: string) {
  await page.goto(`${url}${url.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  await expect(page.locator("main").first(), `${url} has not drawn its content`).toBeVisible({ timeout: 20_000 });
  return page.evaluate(() => {
    const at = document.querySelector("main") ?? document.body;
    const probe = document.createElement("span");
    probe.style.cssText =
      "position:absolute;width:0;height:0;background:var(--color-bg);color:var(--color-accent);border:1px solid;border-color:var(--color-accent-200)";
    at.appendChild(probe);
    const seen = getComputedStyle(probe);
    const ground = seen.backgroundColor;
    const out = { ground, accent: seen.color, accent200: seen.borderTopColor, light: false };
    probe.remove();
    const [r, g, b] = (ground.match(/[\d.]+/g) ?? ["0", "0", "0"]).map(Number);
    out.light = (r * 299 + g * 587 + b * 114) / 1000 > 140;
    return out;
  });
}

async function openColour(page: Page): Promise<Locator> {
  await page.goto(`/organization?bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: /settings/i }), "Club settings has not drawn its heading").toBeVisible();
  expect(new URL(page.url()).pathname, "sent away from Club settings — not signed in?").toBe("/organization");
  const panel = await openSettingsTab(page, "Colour");
  const card = panel.locator(".card").filter({ has: page.locator(".card-title", { hasText: /^Colour & appearance$/ }) }).first();
  await expect(card, "Club settings has no place to choose the club's look").toBeVisible();
  return card;
}

test("a Sun-ready scheme is picked, worn by the console, the board and the member's phone, and put back", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked on the desktop and the phone");
  const errors: string[] = [];
  await withClub(testInfo.project.name, "pick", async (club, eventId, token, member) => {
    const device = testInfo.project.use;
    const deskContext = await browser.newContext({ ...device, baseURL });
    const memberContext = await browser.newContext({ ...device, baseURL });
    const publicContext = await browser.newContext({ ...device, baseURL, storageState: { cookies: [], origins: [] } });
    try {
      await signIn(deskContext, baseURL!, club, eventId);
      await signInWith(memberContext, baseURL!, member, eventId);
      const desk = await deskContext.newPage();
      const phone = await memberContext.newPage();
      const world = await publicContext.newPage();
      watchPageErrors(desk, errors, "secretary");
      watchPageErrors(phone, errors, "member");
      watchPageErrors(world, errors, "public");

      const everywhere = async () => ({
        console: await wearing(desk, "/dashboard"),
        board: await wearing(world, `/live/${token}`),
        player: await wearing(phone, "/me"),
      });
      const agree = (look: Awaited<ReturnType<typeof everywhere>>, what: string) => {
        for (const key of ["accent", "accent200", "ground"] as const) {
          expect(new Set([look.console[key], look.board[key], look.player[key]]).size, `${what}: the three screens do not wear one ${key}: ${JSON.stringify(look)}`).toBe(1);
        }
        expect(look.console.accent, `${what}: the accent is not a colour`).toMatch(/^(#|rgb|hsl|oklch|color)/i);
      };
      const stored = () =>
        prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { themeKey: true, themeSecondaryKey: true, themeAppearance: true } });

      const was = await stored();
      expect([was.themeKey, was.themeSecondaryKey], "CONTROL: the fixture club is not on the stock pair").toEqual(["verdigris", "optic"]);
      const before = await everywhere();
      agree(before, "before");

      let chosen = before.console;
      await test.step("Light, and a ready-made pair the picker grades Good in sun", async () => {
        const card = await openColour(desk);
        await card.locator("summary", { hasText: "Change colours" }).click();
        await card.getByRole("button", { name: /^Light\b/ }).click();
        // A pair that is not the one on (the stock pair is pressed) and that carries the Sun-ready badge.
        const ready = card.locator('button.card[aria-pressed="false"]').filter({ hasText: "Good in sun" });
        await expect(ready.first(), "the picker offers no ready-made pair marked Good in sun besides the one on").toBeVisible();
        await ready.first().click();
        await expect(card.locator('button.card[aria-pressed="true"]').filter({ hasText: "Good in sun" }), "the pair chosen is not marked Good in sun").toHaveCount(1);
        const save = card.getByRole("button", { name: "Save theme" });
        await expect(save).toBeEnabled();

        await wearing(world, `/live/${token}`).then((now) => expect(now, "CONTROL: a look that was only tried on is already on the public board").toEqual(before.board));
        await save.click();
        await expect.poll(async () => (await stored()).themeAppearance, { timeout: 20_000, message: "the look was not stored" }).toBe("light");
        const row = await stored();
        expect([row.themeKey, row.themeSecondaryKey], "the stock pair is still stored after another was chosen").not.toEqual(["verdigris", "optic"]);

        const look = await everywhere();
        agree(look, "the chosen scheme");
        expect(look.console.light && look.board.light && look.player.light, `Light was saved and a screen is still dark: ${JSON.stringify(look)}`).toBe(true);
        expect(look.console.accent, "the console did not take the club's new accent").not.toBe(before.console.accent);
        expect(look.console.accent200, "the console did not take the club's new accent at step 200").not.toBe(before.console.accent200);
        chosen = look.console;
      });

      await test.step("back to the stock pair", async () => {
        const card = await openColour(desk);
        await card.locator("summary", { hasText: "Change colours" }).click();
        await card.getByRole("button", { name: /^Back to default/ }).click();
        await card.getByRole("button", { name: "Save theme" }).click();
        await expect.poll(async () => (await stored()).themeKey, { timeout: 20_000, message: "the stock look was not stored again" }).toBe("verdigris");
        expect((await stored()).themeSecondaryKey).toBe("optic");

        const look = await everywhere();
        agree(look, "back at the default");
        expect(look.console.accent, "the screens still wear the scheme that was put back").not.toBe(chosen.accent);
      });
    } finally {
      await closeAll(deskContext, memberContext, publicContext);
    }
  });
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a visiting event Admin may look at the colours and cannot change them", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked on the desktop and the phone");
  const errors: string[] = [];
  await withClub(testInfo.project.name, "look", async (club, eventId) => {
    const device = testInfo.project.use;
    const adminContext = await browser.newContext({ ...device, baseURL });
    try {
      const adminUser = await prisma.user.create({
        data: { email: `zz-brc-look-${testInfo.project.name}-admin@example.invalid`, name: "Quinn Eventadmin", password: "x:unusable", emailVerifiedAt: new Date() },
      });
      await prisma.account.create({ data: { eventId, email: adminUser.email, name: adminUser.name, role: "admin" } });
      expect(await prisma.organizationMember.count({ where: { userId: adminUser.id } }), "CONTROL: the event Admin holds a seat at the club").toBe(0);
      await signInWith(adminContext, baseURL!, sessionOf(adminUser.id), eventId);
      const page = await adminContext.newPage();
      watchPageErrors(page, errors, "event admin");

      const card = await openColour(page);
      await card.locator("summary", { hasText: "See the colours" }).click();
      const pairs = card.locator("button.card[aria-pressed]");
      await expect(pairs.first(), "a read-only visitor was shown no schemes at all").toBeVisible();
      await expect(pairs.first(), "a scheme can be pressed by somebody who may not change the colours").toBeDisabled();
      await expect(card.getByRole("button", { name: "Save theme" }), "Save theme is offered to somebody who may not change the colours").toHaveCount(0);
      expect((await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId } })).themeKey).toBe("verdigris");
    } finally {
      await closeAll(adminContext);
      await prisma.user.deleteMany({ where: { email: `zz-brc-look-${testInfo.project.name}-admin@example.invalid` } });
    }
  });
  expect(errors, errors.join("\n")).toEqual([]);
});
