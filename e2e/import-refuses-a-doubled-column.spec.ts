import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, type Club } from "./rounds-fixture";

/**
 * A FILE AS A CLUB REALLY HAS IT, PRESSED AS THE SECRETARY (K4-A, row N2; QA gate 1677 and draft #1678 for the doubled column; Golf
 * Product Lead rulings of 27 Dec 2026, nos. 9 and 10).
 *
 * Her file says "Phone" and "Mobile". Both imports used to store the first column's number and say nothing, so the wrong number
 * reached the tee sheet. And a file her club system saved with semicolons was told it has no Name column.
 *
 *   Entries   the file with both columns filled is chosen; "Check the list" refuses, naming both headings, and nobody is entered.
 *             The same file with Mobile empty is checked (it SAYS Phone was used), imported, and holds the number.
 *   Members   Import CSV refuses the first file the same way and adds nobody. Then a file separated by semicolons, with one handicap
 *             nobody can read, is imported: both members are added, 12,4 is read as 12.4, and the cell that was not read is named
 *             with its line and left blank.
 *
 * Fail-closed: every step waits for the sentence it is about before reading the database, never for something to be absent. Its own
 * club (`zz-dupcol-e2e`), invented names, `@example.invalid`, signed in with `signedInNow` (through `makeClub`), deleted after. One
 * project: the roster is a table at desktop width, and every rule here is the server's, the same on every screen size.
 */

const MARK = "zz-dupcol-e2e";
const OFFICE = "07700 900111";
const MOBILE = "07700 900222";
const n = (who: string) => `${MARK} ${who}`;
const mail = (who: string) => `${MARK}-${who.toLowerCase()}@example.invalid`;
const file = (who: string, office: string, mobile: string) => ["Name,Email,Phone,Mobile,Handicap", `${n(who)},${mail(who)},${office},${mobile},12`].join("\n");
const csv = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text, "utf8") });
/** The refusal, whole: both headings as the file wrote them, and what to do. */
const REFUSAL =
  'The columns "Phone" and "Mobile" both give a phone number, so nothing was imported: we will not guess which is right. Delete the column you do not want and upload the file again.';
const USED = "Mobile has nothing in it, so Phone was used.";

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

test("both imports refuse a file with a phone and a mobile column filled, read one whose second is empty, and name a handicap they could not read", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one project: the roster is a table at desktop width");
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  await signIn(context, baseURL!, club, eventId);
  // The fixture's facts, read: an empty field and an empty roster.
  expect(await prisma.player.count({ where: { eventId } })).toBe(0);
  expect(await prisma.member.count({ where: { organizationId: club.orgId } })).toBe(0);
  const main = page.getByRole("main");

  await test.step("Entries: Check the list refuses, naming both headings; nobody is entered", async () => {
    await page.goto(`/registration?bust=${Date.now()}`);
    await expect(page.getByRole("button", { name: "Download template" })).toBeVisible({ timeout: 20_000 });
    await page.locator('input[type="file"][accept*="csv"]').setInputFiles(csv(`${MARK}-entries.csv`, file("Ann", OFFICE, MOBILE)));
    await expect(main.getByText(REFUSAL, { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("csv-preview")).toHaveCount(0);
    expect(await prisma.player.count({ where: { eventId } })).toBe(0);
  });

  await test.step("Entries: the same file with Mobile empty is checked, says which column was used, and is imported", async () => {
    await page.locator('input[type="file"][accept*="csv"]').setInputFiles(csv(`${MARK}-entries.csv`, file("Ann", OFFICE, "")));
    const preview = page.getByTestId("csv-preview");
    await expect(preview.getByText("Check the list")).toBeVisible({ timeout: 20_000 });
    await expect(preview.getByText(USED, { exact: true })).toBeVisible();
    // Nothing is entered by looking.
    expect(await prisma.player.count({ where: { eventId } })).toBe(0);
    await preview.getByRole("button", { name: "Import 1 player" }).click();
    const answer = main.getByRole("status").filter({ hasText: /Imported 1/ });
    await expect(answer).toBeVisible({ timeout: 20_000 });
    await expect(answer).toContainText(USED);
    const entered = await prisma.player.findFirstOrThrow({ where: { eventId, name: n("Ann") } });
    expect(entered.phone).toBe(OFFICE);
  });

  await test.step("Entries: Check the list names the handicap it cannot read and the line it will leave out, and the import says the same", async () => {
    // Line 1 is the heading. Eve is line 2; Fay is line 3, 12..4 is not a number; Gil is line 4, his 12,4 is not in quotes, so four values under three headings.
    const commas = ["Name,Email,Handicap", `${n("Eve")},${mail("Eve")},8.1`, `${n("Fay")},${mail("Fay")},12..4`, `${n("Gil")},${mail("Gil")},12,4`].join("\n");
    await page.locator('input[type="file"][accept*="csv"]').setInputFiles(csv(`${MARK}-commas.csv`, commas));
    const preview = page.getByTestId("csv-preview");
    await expect(preview.getByTestId("csv-unread")).toHaveText(
      `1 handicap cannot be read and will be left blank: line 3, ${n("Fay")} ("12..4"). Correct it in the file, or type it on Entries after the import.`,
      { timeout: 20_000 },
    );
    const advice = (then: string) => `If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, ${then}. If a line has a tick or a note to the right of the table, give that column a heading or clear it.`;
    await expect(preview.getByTestId("csv-too-many-values")).toHaveText(
      `1 line will be left out because it has more values than headings: line 4 (${n("Gil")}). ${advice("then choose the file again")}`,
    );
    await expect(preview.getByRole("status")).toContainText("1 row skipped.");
    await expect(preview.locator("tbody tr").filter({ hasText: n("Gil") })).toContainText("Left out: too many values on this line");
    await preview.getByRole("button", { name: "Import 2 players" }).click();
    const answer = main.getByRole("status").filter({ hasText: /Imported 2/ });
    await expect(answer).toBeVisible({ timeout: 20_000 });
    await expect(answer).toContainText(`1 handicap could not be read and was left blank: line 3, ${n("Fay")} ("12..4"). Type it on Entries.`);
    await expect(answer).toContainText(`1 line was left out because it has more values than headings: line 4 (${n("Gil")}). ${advice("then import that line again")}`);
    // Ann from the step before, and the two of this file: Gil is not in the field with 12 for his 12.4.
    const field = await prisma.player.findMany({ where: { eventId }, orderBy: { name: "asc" }, select: { name: true, handicap: true, handicapSource: true } });
    expect(field.map((p) => [p.name, p.handicapSource === "none" ? "no index" : p.handicap])).toEqual([[n("Ann"), 12], [n("Eve"), 8.1], [n("Fay"), "no index"]]);
  });

  await test.step("Members: Import CSV refuses the doubled file the same way and adds nobody", async () => {
    await page.goto(`/roster?bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible({ timeout: 20_000 });
    // The entry import put Ann on Members: read, not assumed.
    const before = await prisma.member.count({ where: { organizationId: club.orgId } });
    await page.locator('input[type="file"][accept*="csv"]').setInputFiles(csv(`${MARK}-members.csv`, file("Bo", OFFICE, MOBILE)));
    const refusal = main.getByRole("status").filter({ hasText: REFUSAL });
    await expect(refusal).toBeVisible({ timeout: 20_000 });
    expect(await prisma.member.count({ where: { organizationId: club.orgId } })).toBe(before);
    expect(await prisma.member.count({ where: { organizationId: club.orgId, name: n("Bo") } })).toBe(0);
  });

  await test.step("Members: a file separated by semicolons is read, and the handicap nobody could read is named and left blank", async () => {
    // Line 1 is the heading, so Cy is line 2 and Di is line 3. 12,4 is twelve and four tenths; 12..4 is not a number.
    const semicolons = ["Name;Email;Handicap", `${n("Cy")};${mail("Cy")};12,4`, `${n("Di")};${mail("Di")};12..4`].join("\n");
    await page.locator('input[type="file"][accept*="csv"]').setInputFiles(csv(`${MARK}-semicolons.csv`, semicolons));
    const summary = main.getByRole("status").filter({ hasText: /2 added/ });
    await expect(summary).toBeVisible({ timeout: 20_000 });
    await expect(summary).toContainText(`1 handicap could not be read and was left blank: line 3, ${n("Di")} ("12..4"). Type it on Members.`);
    const added = await prisma.member.findMany({
      where: { organizationId: club.orgId, name: { in: [n("Cy"), n("Di")] } },
      orderBy: { name: "asc" },
      select: { name: true, handicap: true, handicapSource: true },
    });
    expect(added).toEqual([
      { name: n("Cy"), handicap: 12.4, handicapSource: "manual" },
      { name: n("Di"), handicap: 0, handicapSource: "none" },
    ]);
  });

  expect(errors).toEqual([]);
});

test("a total at the foot of an entry list is nobody: Check the list says so, and only the players are entered", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one project: every rule here is the server's");
  test.setTimeout(90_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const { event } = await makeEvent(club, "Autumn Medal", { stages: [{}], players: 0 });
  await signIn(context, baseURL!, club, event.id);
  await page.goto(`/registration?bust=${Date.now()}`);
  await expect(page.getByRole("button", { name: "Download template" })).toBeVisible({ timeout: 20_000 });
  // Line 1 is the heading, Hal and Ida are 2 and 3, line 4 is empty, and the total is line 5: "1" is under Handicap.
  const list = ["Name,Email,Handicap", `${n("Hal")},${mail("Hal")},8.1`, `${n("Ida")},${mail("Ida")},14`, "", "Total,,1"].join("\n");
  await page.locator('input[type="file"][accept*="csv"]').setInputFiles(csv(`${MARK}-total.csv`, list));
  const preview = page.getByTestId("csv-preview");
  const said = (was: string) => `1 line ${was} left out because it is a total and not a person: line 5 ("Total"). If it is a person, add them by hand.`;
  await expect(preview.getByTestId("csv-totals")).toHaveText(said("will be"), { timeout: 20_000 });
  await expect(preview.locator("tbody tr").filter({ hasText: "Total" })).toContainText("Left out: a total, not a person");
  await preview.getByRole("button", { name: "Import 2 players" }).click();
  const answer = page.getByRole("main").getByRole("status").filter({ hasText: /Imported 2/ });
  await expect(answer).toBeVisible({ timeout: 20_000 });
  await expect(answer).toContainText(said("was"));
  const field = await prisma.player.findMany({ where: { eventId: event.id }, orderBy: { name: "asc" }, select: { name: true, handicap: true } });
  expect(field).toEqual([{ name: n("Hal"), handicap: 8.1 }, { name: n("Ida"), handicap: 14 }]);
  expect(errors).toEqual([]);
});
