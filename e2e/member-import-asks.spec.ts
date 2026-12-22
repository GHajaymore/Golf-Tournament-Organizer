import { test, expect, closeAll, type Page, type Locator } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";
import { overflowing, pageSidewaysPx } from "./overflow";

/**
 * THE MEMBER IMPORT ASKS, AND A SECOND FILE DOES NOT WIPE THE QUESTION UNSAID (22 Dec 2026).
 *
 * Written before the build, from the design of the import that asks (its section 3.4) and QA's section 4. A row the import
 * cannot place is asked about on the same screen, and nothing about that person changes until she answers. The app keeps
 * nothing: the file and her choices live on the screen. So when she chooses ANOTHER file while a question is open, the
 * closing sentence with the names comes first, and the person she was asked about is exactly as he was.
 *
 * At each of the three doors the import has, as the secretary meets it:
 *
 *   Members            → Import CSV: one member with a new number, "1 member has a different number in this file";
 *                        then a second file: "Nothing was changed for 1 row: <him>"; he still has number 101 and 8.2
 *   Entries            → the club roster card's Import members: the same
 *   the draw           → the Tee sheet's "Your members" card: the same
 *
 * The question's words are the product ruling's. Desktop and 320px (the phone floor); nothing may run off the side.
 * A `zz-` club and invented names, dropped in a `finally`. Memory: one context and one page, about 150 MB.
 *
 * WHAT IT CANNOT SEE: the answers themselves (they are `member-import-asks.audit.test.ts`), and the one-row question's
 * cards, which may follow by 19 Jan.
 */

const MARK = "zz-import-asks-e2e";
const HEAD = "name,member number,handicap";
const DOORS = [
  { door: "Members", who: "zz-Asks Bartholomew Fennimore" },
  { door: "Entries", who: "zz-Asks Wilhelmina Strachey" },
  { door: "the draw", who: "zz-Asks Ambrose Kettleby" },
] as const;

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000 });

test("a second file chosen with a question open says first what was not changed, at all three doors", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "walked on a laptop and at 320px");
  const errors: string[] = [];
  const mark = `${MARK}-${testInfo.project.name}`;
  const club = await makeClub(mark);
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  try {
    // Nobody entered, so the Tee sheet keeps its "Your members" card with the import on it.
    const { event } = await makeEvent(club, "Medal", { stages: [{}], players: 0 });
    for (const { who } of DOORS) {
      await prisma.member.create({ data: { organizationId: club.orgId, name: who, memberNumber: "101", handicap: 8.2, handicapSource: "manual" } });
    }
    await signIn(ctx, baseURL!, club, event.id);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "secretary");

    const asHeld = async (who: string) =>
      (await prisma.member.findMany({ where: { organizationId: club.orgId, name: who }, select: { memberNumber: true, handicap: true } })).map(
        (m) => `${m.memberNumber} ${m.handicap}`,
      );

    /** Presses the door's import and picks the file, as she picks one from her computer. */
    const choose = async (door: (typeof DOORS)[number]["door"], csv: string) => {
      const chooser = page.waitForEvent("filechooser");
      await pressImport(page, door);
      await (await chooser).setFiles({ name: "members.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
    };

    for (const [k, { door, who }] of DOORS.entries()) {
      await test.step(`${door}: a new number is asked, and a second file first says he was not changed`, async () => {
        await openDoor(page, door);
        await choose(door, [HEAD, `${who},205,8.5`].join("\n"));
        const main = page.locator("main");
        await expect(main.getByText("1 member has a different number in this file")).toBeVisible({ timeout: 30_000 });
        await expect(main).toContainText(who);
        expect(await asHeld(who), "STORED: changed before she answered").toEqual(["101 8.2"]);
        expect(await pageSidewaysPx(page), `${door}: the question scrolls sideways`).toBeLessThanOrEqual(0);
        expect(await overflowing(page), `${door}: something in the question runs past the edge`).toEqual([]);

        // Another file, with the question still open.
        await choose(door, [HEAD, `zz-Asks Odile Farquharson ${k + 1},,10.0`].join("\n"));
        const closing = main.getByText(/Nothing was changed for 1 row/);
        await expect(closing).toBeVisible({ timeout: 30_000 });
        await expect(closing).toContainText(who);
        expect(await asHeld(who), "STORED: the second file changed him").toEqual(["101 8.2"]);
      });
    }
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(ctx);
    await dropClub(mark);
  }
});

async function openDoor(page: Page, door: (typeof DOORS)[number]["door"]) {
  if (door === "Members") {
    await page.goto(`/roster?bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible({ timeout: 30_000 });
  } else if (door === "Entries") {
    await page.goto(`/registration?bust=${Date.now()}`);
    await expect(rosterCard(page)).toBeVisible({ timeout: 30_000 });
  } else {
    await page.goto(`/foursomes?bust=${Date.now()}`);
    await expect(page.getByRole("region", { name: "Your members" })).toBeVisible({ timeout: 30_000 });
  }
}

/** The Entries card the club's list is picked from, by its own title. */
function rosterCard(page: Page): Locator {
  return page
    .getByText("Add from the club roster", { exact: true })
    .locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' card ')][1]");
}

async function pressImport(page: Page, door: (typeof DOORS)[number]["door"]) {
  if (door === "Members") await page.locator("label", { hasText: "Import CSV" }).click();
  else if (door === "Entries") await rosterCard(page).getByRole("button", { name: "Import members" }).click();
  else await page.getByRole("region", { name: "Your members" }).getByRole("button", { name: "Import members" }).click();
}
