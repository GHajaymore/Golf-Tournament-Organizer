import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";
import { overflowing, pageSidewaysPx } from "./overflow";
import { live } from "./live";

/**
 * TWO PEOPLE OF ONE NAME IN A CLUB'S MEMBER FILE (QA's ruling, 20 Dec 2026), as the secretary meets it on a phone.
 *
 * A father and son of one name, neither with an email, were stored as one member with the second one's handicap, and
 * she read "1 updated". Members, Import CSV, and what she reads after it:
 *
 *   the first file           → "3 added": both of them on the list, each with their own index, and a note names them
 *   the same file again      → "3 already up to date", nobody twice, and no note
 *   next month's file        → both indexes moved and nothing says whose is whose: neither is changed, the note names
 *                              them and says what to do, and the other member in the file is updated all the same
 *
 * The notes are sentences with names in them, so nothing may run off the side: the surname is a long one on purpose.
 *
 * Its own club for each screen size (`zz-onename-…`, invented names, no email in the file), dropped in a `finally`.
 * Walked at 320px and 393px; on a laptop the Members import is `members.spec.ts`. Memory: one context and one page,
 * about 150 MB.
 *
 * WHAT IT CANNOT SEE: every other way two people are told apart (email, member number, handicap ID, a guest), which are
 * the rows of `two-people-of-one-name-are-two-members.audit.test.ts`; and the same button on Entries and at the draw.
 */

const BOTH = "zz-Bartholomew Fennimore-Wetherstone";
const OTHER = "zz-Ann Doyle";
const file = (father: string, son: string, other: string) =>
  ["name,email,handicap", `${BOTH},,${father}`, `${BOTH},,${son}`, `${OTHER},,${other}`].join("\n");

test.describe.configure({ timeout: 150_000 });
test.use({ actionTimeout: 20_000 });

test("a father and son of one name are two members, and the import says who it could not tell apart", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "walked at 320px and 393px");
  const errors: string[] = [];
  const mark = `zz-onename-${testInfo.project.name}`;
  const club = await makeClub(mark);
  // Service workers blocked: the import is a save, and a cached page would answer for the server this walk is asking.
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  try {
    const { event } = await makeEvent(club, "Medal", { stages: [{}], players: 0 });
    await signIn(ctx, baseURL!, club, event.id);
    const stored = async () =>
      (await prisma.member.findMany({ where: { organizationId: club.orgId }, select: { name: true, handicap: true } }))
        .map((m) => `${m.name} ${m.handicap}`)
        .sort();

    const page = await ctx.newPage();
    watchPageErrors(page, errors, "secretary");
    const rows = (name: string) => page.locator("tbody tr").filter({ hasText: name });
    /** What she reads after an import: the box under the list's own buttons. */
    const told = page.getByRole("status").filter({ has: page.getByRole("button", { name: "Dismiss" }) });
    /** Presses Import CSV and picks the file, as a thumb does. */
    const bringIn = async (csv: string) => {
      const chooser = page.waitForEvent("filechooser");
      await page.locator("label", { hasText: "Import CSV" }).click();
      await (await chooser).setFiles({ name: "members.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
    };
    const fits = async (when: string) => {
      expect(await pageSidewaysPx(page), `${when}: Members scrolls sideways`).toBeLessThanOrEqual(0);
      expect(await overflowing(page), `${when}: something runs past the edge`).toEqual([]);
    };

    await test.step("the first file: both are added, and the note names them", async () => {
      await page.goto(`/roster?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(/^No members yet\./), "the fixture's club already has members").toBeVisible();
      // The button is a label round its file box: a file picked before the page is live is never read.
      await live(page.locator('label input[type="file"]'), "Import CSV");
      await bringIn(file("21.4", "8.2", "12.4"));

      await expect(told).toContainText("3 added", { timeout: 30_000 });
      await expect(told).toContainText(
        `1 name added that somebody else has too: ${BOTH} (2). If that is one person, delete one in Members and correct your file.`,
      );
      expect(await stored()).toEqual([`${OTHER} 12.4`, `${BOTH} 21.4`, `${BOTH} 8.2`]);
      await expect(rows(BOTH), "the list does not hold them both").toHaveCount(2, { timeout: 20_000 });
      await expect(rows(BOTH).filter({ hasText: "21.4" })).toHaveCount(1);
      await expect(rows(BOTH).filter({ hasText: "8.2" })).toHaveCount(1);
      await fits("after the first file");
    });

    await test.step("the same file again: nobody twice, and nothing to look at", async () => {
      await bringIn(file("21.4", "8.2", "12.4"));
      // The whole of it: a note would stand after these words.
      await expect(told).toHaveText("3 already up to date", { timeout: 30_000 });
      expect(await stored()).toEqual([`${OTHER} 12.4`, `${BOTH} 21.4`, `${BOTH} 8.2`]);
    });

    await test.step("next month's file: neither is guessed at, and she is told what to do", async () => {
      await bringIn(file("20.9", "7.7", "11.8"));
      await expect(told).toContainText("1 updated", { timeout: 30_000 });
      await expect(told).toContainText(
        `Nothing was changed for 1 name, because nothing tells the people of that name apart: ${BOTH}. ` +
          "Put the email or member number on the member in Members, and in your file, then import again.",
      );
      expect(await stored()).toEqual([`${OTHER} 11.8`, `${BOTH} 21.4`, `${BOTH} 8.2`]);
      await expect(rows(OTHER)).toContainText("11.8", { timeout: 20_000 });
      await expect(rows(BOTH)).toHaveCount(2);
      await expect(rows(BOTH).filter({ hasText: "21.4" })).toHaveCount(1);
      await expect(rows(BOTH).filter({ hasText: "8.2" })).toHaveCount(1);
      await fits("after next month's file");
    });

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(ctx);
    await dropClub(mark);
  }
});
