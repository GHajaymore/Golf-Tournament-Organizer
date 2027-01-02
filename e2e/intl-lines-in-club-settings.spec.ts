import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";
import { openSettingsTab } from "./settings-tabs";
import { CLUB_SETTINGS_LOOKS, type ClubSettingsLook } from "./console/clubSettings";

/**
 * EACH NEW LINE, PICKED ON CLUB SETTINGS AS A SECRETARY PICKS IT, AND READ BACK (2026-12-11,
 * international readiness S3: Canada in English and in French, New Zealand, the UAE, Thailand, Korea's
 * won, and Spain).
 *
 * A secretary opens Club settings, then Money, chooses **Dates and numbers** and **Currency**, and
 * each saves as it is chosen. What they read back is the example under each control, drawn by the
 * SERVER from what was stored once the page is reloaded:
 *
 *   the date     "For example 14–16 May 2026 · entries close 7 May 2026", in the line's own words
 *   the amount   "Amounts appear as …": 1,234.56 in the club's own currency and its own way of
 *                writing one. A Canadian club reads "$1,234.56", not the "CA$1,234.56" it read
 *                when it had to choose "United States"; a Quebec club "1 234,56 $"
 *
 * and a page that drew itself twice (#418, the server and the browser writing a line differently) is
 * a page error here. Every expectation is typed from how that country writes a date and its money,
 * with letters of other scripts as code points.
 *
 * WHAT IT CANNOT SEE: every engine. The server-against-browser comparison over every line and every
 * currency is `formats-agree.spec.ts`; this walks the screen on the projects named below.
 *
 * Not heavy: one club, one tournament, seven picks of two controls; about 20 s a project.
 */

const WALKED = ["desktop", "phone"];
const markFor = (project: string) => `zz-intl-lines-${project}`;

const ch = (...codes: number[]) => String.fromCharCode(...codes);
const DASH = ch(0x2013);
const NBSP = ch(0xa0);
const TH_MAY = `${ch(0xe1e)}.${ch(0xe04)}.`;
const [NYEON, WOL, IL] = [ch(0xb144), ch(0xc6d4), ch(0xc77c)];

/** Each line, its money, the label it is picked by, and what the two examples read once it is stored. */
const LINES = [
  { tag: "en-CA", currency: "CAD", label: "Canada (English)", range: `May 14${DASH}16, 2026`, closes: "May 7, 2026", amount: "$1,234.56" },
  { tag: "fr-CA", currency: "CAD", label: "Canada (French)", range: `14${DASH}16 mai 2026`, closes: "7 mai 2026", amount: `1${NBSP}234,56${NBSP}$` },
  { tag: "en-NZ", currency: "NZD", label: "New Zealand", range: `14${DASH}16 May 2026`, closes: "7 May 2026", amount: "$1,234.56" },
  { tag: "en-AE", currency: "AED", label: "United Arab Emirates", range: `14${DASH}16 May 2026`, closes: "7 May 2026", amount: `AED${NBSP}1,234.56` },
  // The Gregorian year: 2026, never the Buddhist 2569.
  { tag: "th-TH", currency: "THB", label: "Thailand", range: `14${DASH}16 ${TH_MAY} 2026`, closes: `7 ${TH_MAY} 2026`, amount: `${ch(0xe3f)}1,234.56` },
  // The won has no minor unit: the 123,456 stored is 123,456 won.
  { tag: "ko-KR", currency: "KRW", label: "Korea", range: `2026${NYEON} 5${WOL} 14${IL} ~ 16${IL}`, closes: `2026${NYEON} 5${WOL} 7${IL}`, amount: `${ch(0x20a9)}123,456` },
  // Spain groups nothing under five figures.
  { tag: "es-ES", currency: "EUR", label: "Spain", range: `14${DASH}16 may 2026`, closes: "7 may 2026", amount: `1234,56${NBSP}${ch(0x20ac)}` },
];

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 15_000 });
// Each pick is a save. With the app's service worker in the page, Safari's engine sends a POST from the
// worker; blocked, the save is the page's own request on every engine (club-settings-tabs.spec.ts).
test.use({ serviceWorkers: "block" });
test.beforeAll(async () => {
  await dropClub("zz-intl-lines-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

/** Club settings, freshly drawn by the server, open on Money. */
async function openMoney(page: Page, look: ClubSettingsLook) {
  await page.goto(look.at(`/organization?bust=${Date.now()}`));
  expect(new URL(page.url()).pathname, "sent away from Club settings — not signed in?").toBe("/organization");
  await expect(page.locator("main h1")).toBeVisible();
  return openSettingsTab(page, "Money");
}

for (const look of CLUB_SETTINGS_LOOKS) test(`${look.where}each new line and currency is picked on Club settings, saved, and read back as that country writes a date and an amount`, async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor(testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event } = await makeEvent(club, "Spring Medal", { stages: [{}] });
    await signIn(context, baseURL!, club, event.id);
    const stored = () => prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { locale: true, currency: true } });
    expect(await stored(), "CONTROL: the fixture club does not start American, so the first pick proves less").toEqual({ locale: "en-US", currency: "USD" });

    for (const line of LINES) {
      const money = await openMoney(page, look);
      const dates = money.getByLabel("Dates and numbers", { exact: true });
      const currency = money.getByLabel("Currency", { exact: true });

      // The picker offers the line by the name a secretary looks for.
      await expect(dates.locator(`option[value="${line.tag}"]`), `${line.tag} is not offered`).toHaveCount(1);
      const offered = (await dates.locator(`option[value="${line.tag}"]`).textContent()) ?? "";
      expect(offered.startsWith(`${line.label} `), `${line.tag}'s label is "${offered}"`).toBe(true);
      await expect(currency.locator(`option[value="${line.currency}"]`), `${line.currency} is not offered`).toHaveCount(1);

      await live(dates);
      await dates.selectOption(line.tag);
      await expect.poll(async () => (await stored()).locale, { timeout: 20_000, message: `${line.tag} was picked and not saved` }).toBe(line.tag);
      await currency.selectOption(line.currency);
      await expect.poll(async () => (await stored()).currency, { timeout: 20_000, message: `${line.currency} was picked and not saved` }).toBe(line.currency);

      // Read back from a page the server draws from what is stored.
      const again = await openMoney(page, look);
      await expect(again.getByLabel("Dates and numbers", { exact: true }), `${line.tag}: the stored line is not the one shown`).toHaveValue(line.tag);
      await expect(again.getByLabel("Currency", { exact: true }), `${line.tag}: the stored currency is not the one shown`).toHaveValue(line.currency);
      const example = again.locator("p", { hasText: "For example" }).locator("b");
      await expect(example, `${line.tag}: the date example is not on the screen`).toHaveCount(2);
      // Exact bytes: a no-break space is part of how the line writes, and toHaveText would fold it.
      expect(await example.nth(0).textContent(), `${line.tag}: a span of days`).toBe(line.range);
      expect(await example.nth(1).textContent(), `${line.tag}: a closing day`).toBe(line.closes);
      const amount = again.locator("p", { hasText: "Amounts appear as" }).locator("b");
      await expect(amount, `${line.tag}: the amount example is not on the screen`).toHaveCount(1);
      expect(await amount.textContent(), `${line.tag} ${line.currency}: an amount`).toBe(line.amount);
    }
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
