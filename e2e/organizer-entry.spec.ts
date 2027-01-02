import { savedBeforeReload } from "./save-settled";
import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { certifiedLine } from "./score-pad";
import { playScratch } from "./round-basis";
import { verifyByCode } from "./verify-by-code";
import { seedOrganizer, teardownOrganizer, medalEmail, MEDAL_PARS, MEDAL_COURSE } from "./organizer-fixture.mjs";
import { expectLaunched } from "./end-early";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";
import { PlayersPage } from "./console/players";
import { live } from "./live";

/**
 * A MEMBER ENTERS THE CLUB'S COMPETITION FROM THE LINK, AND SCORES THEIR OWN
 * CARD ON THEIR PHONE.
 *
 * Every other walk starts with the field already in. This is how a member
 * actually gets into it: the secretary publishes the sign-up link and sends it
 * round; a member who has never used the app opens it, enters with their
 * index, signs in for the first time with the address they entered with
 * (their first sign-in sets the password), and on the day keeps their own card.
 *
 *   organizer   a one-round medal, the sign-up link published
 *   member      enters on the link with NO account → "You're in!"
 *               → "Sign in to see your entry" → sets a password → types the
 *               code emailed to that address → their page
 *   organizer   launches
 *   member      scores the round hole by hole — par everywhere, a birdie on
 *               the 5th — and certifies it
 *   both        the leaderboard has them on 71, and so does their own board
 *
 * The receipt used to stop at "Use this email to sign in." with no way to do
 * it, on a page with no navigation (fixed with this spec, 2026-10-04).
 */

const MEMBER = "Fern Quayle";
const MEMBER_EMAIL = medalEmail(0);
// A test value for this app only, generated here — see CLAUDE.md on fixtures.
const MEMBER_PASSWORD = "Bunker-Rake-7th-Green!";
const TOURNAMENT = "Captain's Prize — Open Entry";
const BIRDIE_ON = 5;

test.beforeAll(async () => {
  const { session } = await seedOrganizer();
  process.env.ORGANIZER_SESSION = session;
});
test.afterAll(async () => {
  await teardownOrganizer();
});

async function open(page: Page, path: string, ready?: ReturnType<Page["locator"]>) {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  if (ready) await expect(ready, `${path} has not drawn the control the next step uses`).toBeEnabled({ timeout: 20_000 });
}

test("a member enters from the link, signs in, and scores their own card", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(360_000);
  await page.context().addCookies([{ name: "ng_session", value: process.env.ORGANIZER_SESSION!, url: baseURL! }]);
  const errors: string[] = [];
  // With the page it came from: "a screen threw" is no use without which one.
  watchPageErrors(page, errors);

  // The member's own phone: nobody signed in.
  const memberCtx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  const member = await memberCtx.newPage();
  watchPageErrors(member, errors, "member");

  try {
    let link = "";
    await test.step("organizer: a one-round medal with the sign-up link published", async () => {
      await open(page, "/choose", page.getByLabel("Tournament name"));
      await page.getByLabel("Tournament name").fill(TOURNAMENT);
      await page.getByRole("button", { name: /^A single round/ }).click();
      await page.getByRole("button", { name: "Create tournament" }).click();
      await page.waitForURL(/\/registration/, { timeout: 60_000 }); // a new tournament opens on Entries
      await page.goto("/dashboard");

      await open(page, "/event", page.getByLabel("Tournament dates, first day"));
      const today = new Date().toISOString().slice(0, 10);
      await page.getByLabel("Tournament dates, first day").fill(today);
      await page.getByLabel("Tournament dates, last day").fill(today);
      const course = page.getByRole("combobox", { name: "Golf course" });
      await course.click();
      await course.fill("Kingsbarn Heath");
      await page.locator('#course-picker-list [role="option"]', { hasText: "Dayton" }).first().click();
      await page.locator("button.btn-primary", { hasText: /Save event|Adding the course/ }).click();
      await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(course).toHaveValue(MEDAL_COURSE);

      await open(page, "/stages", page.getByRole("button", { name: /^Stroke play round/ }));
      await page.getByRole("button", { name: /^Stroke play round/ }).click();
      await page.getByLabel("Format for every round added").selectOption("Stroke Play");
      await page.getByRole("button", { name: /^Add stroke play round/ }).click();
      await expect(page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ })).toBeVisible({ timeout: 20_000 });
      // A scratch medal, said on the round: a new round is net by default since
      // 2026-10-16, and this walk reads the board's GROSS — 71 on a par 72 is −1.
      await playScratch(page, "Round 1");

      await open(page, "/registration", page.getByRole("button", { name: /^Open entries/ }));
      // One button opens entries, and the sign-up link it publishes shows itself.
      await page.getByRole("button", { name: /^Open entries/ }).click();
      await expect(page.getByRole("button", { name: "Close entries" })).toBeVisible({ timeout: 20_000 });
      // The read-only box beside "Copy link" holds the address to send round.
      link = await page.locator("input").evaluateAll((els) =>
        (els as HTMLInputElement[]).map((e) => e.value).find((v) => v.includes("/register/")) ?? "",
      );
      expect(link, "no sign-up link is shown").toMatch(/\/register\//);

      // The noticeboard poster (2026-10-17): its QR is THIS link, and it names the tournament.
      await page.getByRole("button", { name: "Show QR code" }).click();
      const poster = page.locator("#signup-poster section.signup-poster");
      await expect(poster, "the sign-up poster was not drawn").toBeVisible({ timeout: 20_000 });
      expect(await poster.getAttribute("data-link"), "the poster's QR is not the sign-up link").toBe(link);
      await expect(poster.locator("svg[role=img] > path"), "the poster has no QR drawn").toHaveCount(1);
      // The TourneyHQ mark in its centre, and the code a link to its own address (2026-11-05).
      await expect(poster.locator("svg [data-qr-logo]"), "the poster's QR has no mark in its centre").toHaveCount(1);
      await expect(poster.getByRole("link", { name: /^Open the sign-up link of / }), "the poster's QR is not tappable").toHaveAttribute("href", link);
      await expect(poster).toContainText("Scan to sign up");
      await poster.screenshot({ path: test.info().outputPath("poster.png") });
      await expect(page.getByRole("button", { name: "Print poster" })).toBeVisible();
    });

    await test.step("member: enters on the link, with no account", async () => {
      await member.goto(new URL(link).pathname);
      await member.getByLabel("Your name").fill(MEMBER);
      await member.getByLabel("Email").fill(MEMBER_EMAIL);
      await member.getByLabel("Handicap index").fill("12");
      await member.getByLabel(/^Mobile/).fill("5550500");
      await member.getByRole("button", { name: "Register" }).click();
      // The address is proved before anybody is entered under it (2026-11-13): the
      // code is typed back, and only then does the receipt say "You're in!".
      await verifyByCode(member, MEMBER_EMAIL);
      await expect(member.getByRole("heading", { name: "You're in!" })).toBeVisible({ timeout: 20_000 });
    });

    await test.step("member: the receipt leads to the sign-in; the first one sets a password", async () => {
      await member.getByRole("link", { name: "Sign in to see your entry" }).click();
      // The home page opens its panel on sign-up and turns to log-in from the
      // link's #signin once it has loaded — typed before that, the email went
      // into the form that was then replaced. A person waits for the page.
      await expect(member.getByRole("heading", { name: "Welcome back" })).toBeVisible({ timeout: 20_000 });
      await expect(member.getByPlaceholder(/^you@/).locator("visible=true").first(), "the sign-in form has not drawn its email field").toBeEditable({ timeout: 20_000 });
      await member.getByPlaceholder("you@email.com").locator("visible=true").first().fill(MEMBER_EMAIL);
      await member.getByPlaceholder("Your password").locator("visible=true").first().fill(MEMBER_PASSWORD);
      await member.locator('button[type="submit"]', { hasText: "Log in" }).locator("visible=true").first().click();
      // An address with no password yet is refused like a wrong password
      // (2026-11-13); the refusal offers the way to a first password.
      await expect(member.getByText(/Wrong email or password/).locator("visible=true").first()).toBeVisible({ timeout: 20_000 });
      await member.getByRole("button", { name: "Invited, and never set a password?" }).locator("visible=true").first().click();
      await expect(member.getByText("Set your password")).toBeVisible({ timeout: 20_000 });
      await member.getByPlaceholder("Choose a password").fill(MEMBER_PASSWORD);
      await member.getByRole("button", { name: "Set password & continue" }).click();
      // The address the club entered them under is proved before the password
      // takes: a code is emailed to it (2026-10-21).
      await expect(member.getByText("Confirm it's you")).toBeVisible({ timeout: 20_000 });
      await verifyByCode(member, MEMBER_EMAIL);
      await member.waitForURL((u) => !u.pathname.startsWith("/choose") && u.pathname !== "/", { timeout: 30_000 });
      await expect(member.locator("body")).toContainText(TOURNAMENT);
    });

    await test.step("organizer: launch", async () => {
      await open(page, "/dashboard", page.getByRole("button", { name: "Publish to players" }));
      await live(page.getByRole("button", { name: "Publish to players" }), "Publish to players");
      await page.getByRole("button", { name: "Publish to players" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Publish to players" }).click();
      await expectLaunched(page);
    });

    await test.step("member: keeps their own card, hole by hole, and certifies it", async () => {
      await open(member, "/me/card", member.getByLabel("Strokes on hole 1"));
      for (let hole = 1; hole <= 18; hole += 1) {
        await expect(member.getByLabel(`Strokes on hole ${hole}`)).toBeVisible({ timeout: 20_000 });
        await member.getByRole("button", { name: hole === BIRDIE_ON ? /Birdie$/ : /Par$/ }).click();
      }
      await expect(member.getByText(/18 of 18 holes in/)).toBeVisible({ timeout: 30_000 });
      await member.getByRole("button", { name: /Certify my card/ }).click();
      await expect(certifiedLine(member)).toBeVisible({ timeout: 20_000 });
    });

    const PAR = MEDAL_PARS.reduce((a: number, b: number) => a + b, 0);
    await test.step("both: the boards have them on 71", async () => {
      await open(page, "/leaderboard", page.locator("main").getByText(MEMBER).first());
      const board = await page.locator("main").innerText();
      expect(board, `the organizer's board does not show the member's card:\n${board}`)
        .toMatch(new RegExp(`${MEMBER}\\s+18\\s+${PAR - 1}\\b`));

      await open(member, "/me/board", member.locator("main").getByText(MEMBER).first());
      const own = await member.locator("main").innerText();
      // The player's board reads like a tour board — place, name, F for
      // finished, score to par — so 71 on a par 72 is "−1".
      expect(own, `the member's own board does not show their round:\n${own}`)
        .toMatch(new RegExp(`1\\s+${MEMBER}\\s+F\\s+[-−]1\\b`));
    });
  } finally {
    await memberCtx.close();
  }
  expect(errors, "a screen threw").toEqual([]);
});

// R6: the same desk through the Players room (`consoleUrl("/registration", "build")`), deleted at R17 with the old screen.
test.describe("@redesign players", () => {
  test("a player added on Entries is kept after a reload", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-r6-entries-${testInfo.project.name}`;
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 2 });
      await signIn(context, baseURL!, club, event.id);
      const room = new PlayersPage(page);
      await room.open("Entries");
      await expect(room.current(), "the strip does not mark Entries as the tab you are on").toHaveText("Entries");
      await room.addBy("Somebody new");
      await page.getByRole("textbox", { name: "Player name" }).fill("Wren Ashby");
      await room.dock().getByRole("button", { name: /Add to field|Add late entry/ }).click();
      await expect
        .poll(async () => prisma.player.count({ where: { eventId: event.id, name: "Wren Ashby" } }), { message: "the player added was not stored" })
        .toBe(1);
      await savedBeforeReload(page.locator("body"));
      await page.reload();
      await expect(room.current()).toHaveText("Entries");
      await expect(room.row("Wren Ashby"), "the player did not survive a reload").toBeVisible();
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
