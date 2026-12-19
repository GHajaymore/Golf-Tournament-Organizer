import { createHmac } from "node:crypto";
import { test, expect } from "./coverage";
import type { Locator } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { clubToday } from "../src/lib/domain/club-clock";
import { makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";
import { pressRadio } from "./press-radio";
import { openScreen } from "./console";
import { PlayersPage } from "./console/players";

/**
 * THE ENTRY TERMS ARE ONE CARD ON ENTRIES: OPEN, CLOSE, WHEN, HOW MANY.
 *
 * The entries cleanup (5 Nov 2026, setup audit items 1 and 2). The window and
 * the number were set on Tournament details while the sign-up link and approval
 * were on Entries, which showed the deadline read-only and sent the organizer
 * back; five controls answered "are entries open?". Now, as the secretary:
 *
 *   Tournament details              → no deadline, no capacity, and a line saying they are on Entries
 *   Entries                          → "Not open", with ONE button, Open entries
 *   set the window and the places    → Save entry terms stores them (the CLUB'S day, never the server's)
 *   a window that closes before it opens → refused in words, nothing stored
 *   Open entries                     → the sign-up link exists and is shown; the button is now Close entries
 *   Close entries                    → closed by the organizer; the link is kept; the button is Reopen entries
 *   Reopen entries                   → open again
 *
 * `saveEntryTerms` and `setEntriesOpen` are pressed here, by the person who would.
 * WHAT IT CANNOT SEE: a member's list (entry-needs-approval walks that side).
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string };
const MARK = "zz-terms";
const NAME = `${MARK} Spring Outing`;
const prisma = new PrismaClient();
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;

let eventId = "";

/** A day at the CLUB that owns the fixture, offset from its today. */
async function clubDayPlus(offset: number) {
  const home = await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { organization: { select: { timeZone: true } } } });
  const base = new Date(`${clubToday(home.organization?.timeZone ?? "")}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + offset);
  return base.toISOString().slice(0, 10);
}

async function sweep() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
}

test.beforeAll(async () => {
  await sweep();
  const home = await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { organizationId: true, courseId: true, course: true, city: true } });
  const event = await prisma.event.create({
    data: {
      name: NAME,
      organizationId: home.organizationId,
      status: "draft",
      shape: "single",
      format: "stroke",
      dates: "",
      course: home.course,
      city: home.city,
      address: "",
      courseId: home.courseId,
      shareToken: `${MARK}-token`,
      registrationOpen: false,
      registrationToken: "",
      regOpens: "",
      regDeadline: "",
      capacity: 0,
    },
  });
  eventId = event.id;
  const runs = await prisma.account.findFirstOrThrow({ where: { eventId: data.eventId, role: "admin" }, select: { name: true, email: true } });
  await prisma.account.create({ data: { eventId, name: runs.name, email: runs.email, role: "admin" } });
});
test.afterAll(async () => {
  await sweep();
  await prisma.$disconnect();
});

const stored = () =>
  prisma.event.findUniqueOrThrow({
    where: { id: eventId },
    select: { regOpens: true, regDeadline: true, capacity: true, registrationOpen: true, registrationOverride: true, registrationToken: true },
  });

test("the secretary sets the entry terms and opens, closes and reopens entries from one card on Entries", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const organizer = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: join(process.cwd(), ".e2e", "organizer.json") });
  await organizer.clearCookies({ name: "ng_active_event" });
  await organizer.addCookies([{ name: "ng_active_event", value: sign(eventId), url: baseURL! }]);
  try {
    const page = await organizer.newPage();
    watchPageErrors(page, errors, "organizer");
    const entries = async () => {
      await page.goto(`/registration?bust=${Date.now()}`);
      await expect(page.locator("body"), "the organizer is looking at another tournament").toContainText(NAME);
    };
    const opens = await clubDayPlus(1);
    const closes = await clubDayPlus(20);

    await test.step("Tournament details no longer asks for the entry window or the places", async () => {
      await page.goto(`/event?bust=${Date.now()}`);
      await expect(page.getByLabel("Tournament name")).toBeVisible();
      await expect(page.getByText("Registration deadline"), "the deadline is still asked on Tournament details").toHaveCount(0);
      await expect(page.getByText("Field capacity"), "the capacity is still asked on Tournament details").toHaveCount(0);
      await expect(page.getByRole("link", { name: "Entries", exact: true }).first()).toBeVisible();
    });

    await test.step("Entries says Not open and offers ONE button", async () => {
      await entries();
      const card = page.getByRole("region", { name: "Entry terms" });
      await expect(card).toContainText("Not open");
      await expect(card.getByRole("button", { name: "Open entries" })).toBeVisible();
      await expect(card.getByRole("button", { name: /Close entries|Reopen entries/ }), "a second switch is on the card").toHaveCount(0);
      await expect(page.getByRole("button", { name: /Publish the link|Close registration/ }), "an old switch is still on the screen").toHaveCount(0);
    });

    await test.step("a window that closes before it opens is refused, and nothing is stored", async () => {
      const card = page.getByRole("region", { name: "Entry terms" });
      await card.getByLabel("Entries open").fill(closes);
      await card.getByLabel("Entries close").fill(opens);
      await card.getByRole("button", { name: "Save entry terms" }).click();
      await expect(card.getByRole("alert"), "the refusal is not said beside the button").toContainText("cannot close before they open", { timeout: 20_000 });
      const row = await stored();
      expect(row.regOpens, "a refused window was stored").toBe("");
      expect(row.regDeadline, "a refused window was stored").toBe("");
    });

    await test.step("the terms are saved together, as the club's days", async () => {
      const card = page.getByRole("region", { name: "Entry terms" });
      await card.getByLabel("Entries open").fill(opens);
      await card.getByLabel("Entries close").fill(closes);
      // The option is drawn invisible: press its label, then read the radio.
      await card.locator("label.seg-opt", { hasText: "Fixed" }).click();
      await expect(card.getByRole("radio", { name: "Fixed" })).toBeChecked();
      await card.getByLabel("Places in the field (players)").fill("12");
      await card.getByRole("button", { name: "Save entry terms" }).click();
      await expect(card.getByRole("button", { name: "Saved" })).toBeVisible({ timeout: 20_000 });
      const row = await stored();
      expect([row.regOpens, row.regDeadline, row.capacity], "the terms were not stored").toEqual([opens, closes, 12]);
      // It comes back from the database, not from the page's memory.
      await entries();
      const again = page.getByRole("region", { name: "Entry terms" });
      await expect(again.getByLabel("Entries close")).toHaveValue(closes);
      await expect(again.getByLabel("Places in the field (players)")).toHaveValue("12");
    });

    await test.step("the first Open entries publishes the link and the dates still rule: Opens soon, the closing day kept", async () => {
      const card = page.getByRole("region", { name: "Entry terms" });
      // The window opens tomorrow.
      await card.getByRole("button", { name: "Open entries" }).click();
      await expect(card.getByRole("button", { name: "Open entries now" })).toBeVisible({ timeout: 20_000 });
      await expect(card).toContainText("Opens soon");
      const row = await stored();
      expect(row.registrationOpen, "the sign-up link was not published").toBe(true);
      expect(row.registrationToken.length, "the link has no address").toBeGreaterThan(10);
      expect(row.registrationOverride, "publishing must not switch the dates off").toBeNull();
      expect([row.regOpens, row.regDeadline], "publishing changed the window").toEqual([opens, closes]);
    });

    await test.step("Open entries now clears the opening day and KEEPS the closing day", async () => {
      const card = page.getByRole("region", { name: "Entry terms" });
      await card.getByRole("button", { name: "Open entries now" }).click();
      await expect(card.getByRole("button", { name: "Close entries" })).toBeVisible({ timeout: 20_000 });
      const row = await stored();
      expect(row.regOpens, "the opening day was not cleared").toBe("");
      expect(row.regDeadline, "opening early dropped the closing day").toBe(closes);
      expect(row.registrationOverride, "opening early must not set the extend-past-the-deadline override").toBeNull();
      await expect(card.getByLabel("Entries close")).toHaveValue(closes);
      // The link panel opens itself a moment after entries open; read it once it is drawn.
      const readLink = () => page.locator("input").evaluateAll((els) => (els as HTMLInputElement[]).map((e) => e.value).find((v) => v.includes("/register/")) ?? "");
      await expect.poll(readLink, { timeout: 20_000, message: "the sign-up link is not shown once entries are open" }).toContain(row.registrationToken);
    });

    await test.step("Close entries closes; the link is kept; Reopen entries opens again", async () => {
      const card = page.getByRole("region", { name: "Entry terms" });
      const token = (await stored()).registrationToken;
      await card.getByRole("button", { name: "Close entries" }).click();
      await expect(card.getByRole("button", { name: "Reopen entries" })).toBeVisible({ timeout: 20_000 });
      await expect(card).toContainText("Closed");
      const shut = await stored();
      expect(shut.registrationOverride, "closing did not close").toBe(true);
      expect(shut.registrationToken, "closing replaced the link").toBe(token);
      await card.getByRole("button", { name: "Reopen entries" }).click();
      await expect(card.getByRole("button", { name: "Close entries" })).toBeVisible({ timeout: 20_000 });
      expect((await stored()).registrationToken, "reopening replaced the link").toBe(token);
    });

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await organizer.close();
  }
});

// R6 (after R3-1): how players get in, on the Players room's Entries tab, deleted at R17 with the old screen.
test.describe("@redesign players", () => {
  test("how players sign in, changed on Entries, is kept after a reload and is not drawn on Event", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-r6-howin-${testInfo.project.name}`;
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 2 });
      await signIn(context, baseURL!, club, event.id);
      const room = new PlayersPage(page);
      await room.open("Entries");
      const signInGroup = page.getByRole("group", { name: "How players sign in" });
      await expect(signInGroup, "Entries does not draw how players sign in").toBeVisible();
      await pressRadio(signInGroup.getByRole("radio", { name: "Either email or access code" }));
      // Scoped to this card: the entry terms card on the same page has its own "Save entry terms" / "Saved" button.
      const save = page.locator("[data-entries-how-in]").getByRole("button", { name: /Save how players get in|Saved/ });
      await expect(save).toBeVisible();
      await save.click();
      await expect(save, "the save was not answered").toHaveText(/Saved/, { timeout: 20_000 });
      await page.reload();
      await expect(room.current()).toHaveText("Entries");
      await expect(
        page.getByRole("group", { name: "How players sign in" }).getByRole("radio", { name: "Either email or access code" }),
        "the choice did not survive a reload",
      ).toBeChecked();
      // Event stops drawing it while Players is shown: one home.
      await openScreen(page, "/event");
      await expect(page.getByLabel("Tournament name")).toBeVisible();
      await expect(page.getByRole("group", { name: "How players sign in" }), "Event still draws how players sign in").toHaveCount(0);
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * THE PLACES BOX: A CLEARED BOX RETYPED IS WHAT WAS TYPED, AND AN EMPTY ONE IS NEVER "OPEN" (follow-up to #1544, F2).
 *
 * The secretary of a fixed field clears the places to retype them. Until this change the box was bound to a number
 * with a fallback of 0, and 0 is the "Open" radio: clearing it flipped the field to Open and hid the box, so the
 * figure she typed went nowhere and Save entry terms stored an unlimited field. Now the box stays, reads what she
 * typed, and the figure is stored and comes back after a reload. Emptied and left, it says so under itself, the
 * field stays Fixed, and Save entry terms sends nothing (no request): the stored figure is unchanged.
 *
 * Its own zz- club (`makeClub`: `signedInNow`, `@example.invalid`), dropped in a `finally`; the opening figure is
 * read from the row. Service workers blocked (a save spec's rule on WebKit). Memory: one context and one page.
 */
test("a cleared places box retyped as 8 stores 8, and an emptied one stays Fixed and saves nothing", async ({ browser, baseURL }, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size");
  test.setTimeout(120_000);
  const errors: string[] = [];
  const mark = `zz-placesbox-${testInfo.project.name}`;
  await dropClub(mark);
  const club = await makeClub(mark);
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    const { event } = await makeEvent(club, "Places Medal", { stages: [{}], players: 2, event: { capacity: 16 } });
    const capacity = async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { capacity: true } })).capacity;
    const opening = await capacity();
    expect(opening, "the fixture's field is not a fixed one").toBeGreaterThan(0);
    expect(opening, "pick a figure the box does not already hold").not.toBe(8);
    await signIn(context, baseURL!, club, event.id);
    const page = await context.newPage();
    watchPageErrors(page, errors, "secretary");
    const open = async () => {
      await page.goto(`/registration?bust=${Date.now()}`);
      const card = page.getByRole("region", { name: "Entry terms" });
      await expect(card.getByLabel("Places in the field (players)"), "the entry terms card has not drawn its places box").toBeVisible({ timeout: 20_000 });
      return card;
    };
    const emptyWords = (card: Locator) => card.locator('p[role="alert"]').filter({ hasText: "The number of places is empty." });

    await test.step("cleared and retyped as 8: the box stays, reads 8, and 8 is stored", async () => {
      const card = await open();
      const box = card.getByLabel("Places in the field (players)");
      await expect(box).toHaveValue(String(opening));
      await expect(card.getByRole("radio", { name: "Fixed" })).toBeChecked();
      await box.fill("");
      await expect(box, "clearing the places box hid it (the field went Open)").toBeVisible();
      await expect(card.getByRole("radio", { name: "Fixed" }), "clearing the places box made the field Open").toBeChecked();
      await box.pressSequentially("8");
      await expect(box, "the cleared box was refilled beside what was typed").toHaveValue("8");
      await box.press("Tab");
      await expect(emptyWords(card)).toHaveCount(0);
      await card.getByRole("button", { name: "Save entry terms" }).click();
      await expect(card.getByRole("button", { name: "Saved" })).toBeVisible({ timeout: 20_000 });
      await expect.poll(capacity, { timeout: 20_000, message: "a cleared places box retyped as 8 did not store 8" }).toBe(8);
    });

    await test.step("after a reload the box reads 8, Fixed", async () => {
      const card = await open();
      await expect(card.getByLabel("Places in the field (players)")).toHaveValue("8");
      await expect(card.getByRole("radio", { name: "Fixed" })).toBeChecked();
    });

    await test.step("emptied and left: said under the box, still Fixed, and Save entry terms sends nothing", async () => {
      const card = page.getByRole("region", { name: "Entry terms" });
      const box = card.getByLabel("Places in the field (players)");
      await box.fill("");
      await box.press("Tab");
      await expect(emptyWords(card), "an empty places box said nothing").toHaveText("The number of places is empty. Type a whole number, 1 or more.");
      await expect(box, "the empty box was refilled").toHaveValue("");
      await expect(card.getByRole("radio", { name: "Fixed" })).toBeChecked();
      // A server action is a POST carrying `next-action` (as `coverage.ts` counts saves in flight).
      let posts = 0;
      const count = (r: { method(): string; headers(): Record<string, string> }) => {
        if (r.method() === "POST" && r.headers()["next-action"]) posts++;
      };
      page.on("request", count);
      await card.getByRole("button", { name: "Save entry terms" }).click();
      await expect(emptyWords(card)).toBeVisible();
      page.off("request", count);
      expect(posts, "Save entry terms sent a save with an empty places box").toBe(0);
      expect(await capacity(), "an empty places box changed the stored field").toBe(8);
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await context.close();
    await dropClub(mark);
  }
});
