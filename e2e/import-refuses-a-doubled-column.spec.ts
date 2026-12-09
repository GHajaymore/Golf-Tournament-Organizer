import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, type Club } from "./rounds-fixture";

/**
 * TWO PHONE COLUMNS THAT DISAGREE: BOTH IMPORTS REFUSE, IN WORDS, AND STORE NOTHING (QA gate 1677,
 * PR 1678; `doubledColumnRefusal` in src/lib/csv.ts).
 *
 * A secretary's file says "phone" and "mobile", both filled, with a different number in each. The
 * imports used to store the first column's number and say nothing, so the wrong number reached the
 * tee sheet. Pressed here as the secretary would:
 *
 *   Entries   the file is chosen; "Check the list" refuses, naming both columns and the row, and
 *             nobody is entered. The same file with the unwanted cell cleared is checked and
 *             imported, with the number it holds.
 *   Members   the club roster's Import CSV refuses the same file the same way, and adds nobody;
 *             the cleared file adds the member.
 *
 * Fail-closed: every step waits for the refusal's own words before reading the database, never for
 * something to be absent. Its own club (`zz-dupcol-e2e`), invented names, `@example.invalid`, signed
 * in with `signedInNow` (through `makeClub`), deleted after. One project: the roster is a table at
 * desktop width, and the rule is the server's, the same on every screen size.
 */

const MARK = "zz-dupcol-e2e";
const OFFICE = "07700 900111";
const MOBILE = "07700 900222";
const n = (who: string) => `${MARK} ${who}`;
const file = (who: string, office: string, mobile: string) =>
  ["name,email,phone,mobile,handicap", `${n(who)},${MARK}-${who.split(" ")[0].toLowerCase()}@example.invalid,${office},${mobile},12`].join("\n");
const csv = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text, "utf8") });
/** The refusal's own words, and the row it names. */
const REFUSAL = /The columns "phone" and "mobile" both give a phone number/;

let club: Club;
let eventId = "";

test.beforeAll(async ({}, testInfo) => {
  if (testInfo.project.name !== "desktop") return;
  club = await makeClub(MARK);
  const { event } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 0 });
  eventId = event.id;
});

test.afterAll(async ({}, testInfo) => {
  if (testInfo.project.name !== "desktop") return;
  try {
    await dropClub(MARK);
  } finally {
    await prisma.$disconnect();
  }
});

test("both imports refuse a file whose phone and mobile columns disagree, and store nothing", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one project: the roster is a table at desktop width");
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  await signIn(context, baseURL!, club, eventId);
  // The fixture's facts, read: an empty field and an empty roster.
  expect(await prisma.player.count({ where: { eventId } })).toBe(0);
  expect(await prisma.member.count({ where: { organizationId: club.orgId } })).toBe(0);

  await test.step("Entries: Check the list refuses, naming both columns and the row; nobody is entered", async () => {
    await page.goto(`/registration?bust=${Date.now()}`);
    await expect(page.getByRole("button", { name: "Download template" })).toBeVisible({ timeout: 20_000 });
    await page.locator('input[type="file"][accept*="csv"]').setInputFiles(csv(`${MARK}-entries.csv`, file("Ann Example", OFFICE, MOBILE)));
    const refusal = page.getByText(REFUSAL);
    await expect(refusal).toBeVisible({ timeout: 20_000 });
    await expect(refusal).toContainText(`row 2 (${n("Ann Example")}) has a different one in each`);
    await expect(refusal).toContainText("upload the file again");
    await expect(page.getByTestId("csv-preview")).toHaveCount(0);
    expect(await prisma.player.count({ where: { eventId } })).toBe(0);
  });

  await test.step("Entries: the same file with the unwanted cell cleared is checked and imported", async () => {
    await page.locator('input[type="file"][accept*="csv"]').setInputFiles(csv(`${MARK}-entries.csv`, file("Ann Example", "", MOBILE)));
    const preview = page.getByTestId("csv-preview");
    await expect(preview.getByText("Check the list")).toBeVisible({ timeout: 20_000 });
    await preview.getByRole("button", { name: "Import 1 player" }).click();
    await expect(page.getByText(/Imported 1/)).toBeVisible({ timeout: 20_000 });
    const entered = await prisma.player.findFirstOrThrow({ where: { eventId, name: n("Ann Example") } });
    expect(entered.phone).toBe(MOBILE);
  });

  await test.step("Members: the roster's Import CSV refuses the same way and adds nobody", async () => {
    await page.goto(`/roster?bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible({ timeout: 20_000 });
    const before = await prisma.member.count({ where: { organizationId: club.orgId } });
    await page.locator('input[type="file"][accept*="csv"]').setInputFiles(csv(`${MARK}-members.csv`, file("Bo Example", OFFICE, MOBILE)));
    const refusal = page.getByRole("status").filter({ hasText: REFUSAL });
    await expect(refusal).toBeVisible({ timeout: 20_000 });
    await expect(refusal).toContainText(`row 2 (${n("Bo Example")}) has a different one in each`);
    await expect(refusal).toContainText("nothing was imported");
    expect(await prisma.member.count({ where: { organizationId: club.orgId } })).toBe(before);
    expect(await prisma.member.count({ where: { organizationId: club.orgId, name: n("Bo Example") } })).toBe(0);
  });

  await test.step("Members: the cleared file adds the member, with the number it holds", async () => {
    await page.locator('input[type="file"][accept*="csv"]').setInputFiles(csv(`${MARK}-members.csv`, file("Bo Example", OFFICE, "")));
    const summary = page.getByRole("status").filter({ hasText: /1 added/ });
    await expect(summary).toBeVisible({ timeout: 20_000 });
    const member = await prisma.member.findFirstOrThrow({ where: { organizationId: club.orgId, name: n("Bo Example") } });
    expect(member.phone).toBe(OFFICE);
  });

  expect(errors).toEqual([]);
});
