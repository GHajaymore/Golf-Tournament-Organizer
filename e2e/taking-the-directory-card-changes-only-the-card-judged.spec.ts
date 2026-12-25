import { test, expect, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { prisma, makeClub, dropClub, makeEvent, signIn, centre } from "./rounds-fixture";

/**
 * D22-TAKE-AS-CHECKED, AS THE SECRETARY MEETS IT (hard case E2, written before the build, 22 Dec 2026; moved here from
 * D19-IMPORT-ONLY by the Golf Product Lead's ruling of 22 Dec, section 3). The refusal's words, asserted below, are the later
 * ruling's ("Two more, 23 Dec", 1): one sentence for a club card that is not the one Check source compared.
 *
 * In one tab the secretary presses Check source on a course the club took from the directory, and reads the two holes
 * where the directory's stroke index differs from the club's. In a second tab, before they decide, the card is put right
 * by hand (hole 7 is a par 4) and saved. Back in the first tab they press "Take the directory's card". What they compared
 * is no longer the club's card: the take must say so, in words, where they pressed, and write nothing. Today it is sent
 * only the course and asks the directory again, so it would write the directory's card over the second tab's and mark
 * it checked by somebody who never saw that card.
 *
 * NOTHING HERE MAKES THE DIRECTORY ANSWER: on a test machine it cannot be made to, and the real one is never asked for
 * a card. So the CHECK's answer is stubbed at the network (a server action is a POST carrying `next-action`; the first
 * line of its reply is borrowed from the real one, as `course-lookup-refusals.spec.ts` does). The TAKE is the real one.
 * With the directory silent, the real take on main answers "The course directory didn't answer": it never compared.
 * So this asks that the take compares what was judged BEFORE it asks the directory (there is nothing to fetch for a card
 * already gone), and the control press, made before the second tab saves, shows the silent directory is said as before.
 *
 * BY HAND: the club's card 4 4 3 5 4 4 3 4 5 | 4 3 4 4 5 3 4 4 4 = 71, index 1 at hole 4 and 3 at hole 9; the directory
 * swaps those two (2 holes differ); the second tab's card has hole 7 a par 4 (72).
 *
 * Its own club (`zz-card-copies-d-…`, invented names, `@example.invalid`), dropped in a `finally`.
 */

const WALKED = ["desktop", "phone"];
const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4, 5, 3, 4, 4, 4];
const INDEX = [9, 5, 17, 1, 11, 7, 15, 13, 3, 10, 18, 6, 12, 2, 16, 8, 14, 4];
const SECOND_TAB = PARS.map((p, i) => (i === 6 ? 4 : p));
/** The ruling's words when the club's card changed after the check. */
const clubCardChanged = (name: string) => `The card of ${name} was changed on another screen. Check source again before taking the directory's card.`;
/** What the directory says, as Check source answers it: the two holes, ours then theirs, and the two cards it compared. */
const CHECKED = {
  ok: true,
  confirmed: false,
  differences: [
    { hole: 4, field: "strokeIndex", ours: 1, theirs: 3 },
    { hole: 9, field: "strokeIndex", ours: 3, theirs: 1 },
  ],
  compared: { pars: PARS, strokeIndex: INDEX },
  shown: { pars: PARS, strokeIndex: INDEX.map((s, i) => (i === 3 ? 3 : i === 8 ? 1 : s)) },
};

test.describe.configure({ timeout: 240_000 });
// WebKit: a page.route does not see a request the service worker makes (G660-1).
test.use({ actionTimeout: 20_000, serviceWorkers: "block" });

/** A server action's whole answer, before the next press. */
async function answered(page: Page, press: () => Promise<void>) {
  const done = page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), { timeout: 60_000 });
  await press();
  await (await done).finished();
}

/** The Courses list on Tournament details. */
async function courseList(page: Page): Promise<Locator> {
  await page.goto(`/event?bust=${Date.now()}`);
  const card = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Courses$/ }) }).first();
  await expect(card, "Tournament details has no list of courses").toBeVisible();
  return card;
}
const row = (card: Locator, name: RegExp) => card.locator("tr", { has: card.page().locator("td:first-child", { hasText: name }) }).locator("input");
/** A refusal by its own role, never Next's route announcer. */
const refusal = (within: Locator) => within.locator('[role="alert"]:not(#__next-route-announcer__)');

test("Check source in one tab, the card saved in another, then Take the directory's card: refused in words, the other tab's card kept", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-card-copies-d-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    const name = `${mark} Corrie Point`;
    const course = await prisma.course.create({
      data: {
        organizationId: club.orgId, name, city: "Invented Strand", pars: JSON.stringify(PARS), yards: JSON.stringify(PARS.map((p) => p * 90)),
        strokeIndex: JSON.stringify(INDEX), source: "imported",
        // An id the directory has never held, as `switched-off-services-answer-in-words.spec.ts` uses.
        sourceUrl: `https://api.opengolfapi.org/api/v1/courses/${encodeURIComponent(`zz-no-such-${mark}`)}`,
      },
    });
    const stored = async () => JSON.parse((await prisma.course.findUniqueOrThrow({ where: { id: course.id } })).pars) as number[];
    const { event } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 0 });
    await signIn(context, baseURL!, club, event.id);

    // The CHECK's answer, and only the check's: its body is the course alone.
    let frame: string | undefined;
    let stubbed = 0;
    /** What each press of Take sent as seen, as it left the screen. */
    const takes: unknown[] = [];
    await page.route("**/event**", async (route) => {
      const req = route.request();
      if (req.method() === "POST" && "next-action" in req.headers() && (req.postData() ?? "").trim() === JSON.stringify([course.id])) {
        const reply = await route.fetch();
        frame ??= (await reply.text()).split("\n").find((l) => l.startsWith("0:"));
        stubbed += 1;
        await route.fulfill({ status: 200, headers: { "content-type": "text/x-component" }, body: `${frame}\n1:${JSON.stringify(CHECKED)}\n` });
        return;
      }
      if (req.method() === "POST" && "next-action" in req.headers() && (req.postData() ?? "").startsWith(`[${JSON.stringify(course.id)},"ask"`)) {
        takes.push((JSON.parse(req.postData()!) as unknown[])[2]);
      }
      await route.continue();
    });

    const courses = await courseList(page);
    const listed = courses.locator("tbody tr").filter({ hasText: name }).first();
    await test.step("Check source: the two holes are shown", async () => {
      const check = listed.getByRole("button", { name: "Check source" });
      await expect(check, "a course taken from the directory is not offered Check source").toBeVisible({ timeout: 20_000 });
      await live(check);
      await centre(check);
      await answered(page, () => check.click());
      expect(stubbed, "CONTROL: the check's answer was not the stubbed one, so the real directory was asked").toBe(1);
      expect(frame, "CONTROL: the real reply had no first line to borrow").toBeTruthy();
      await expect(page.getByText("2 holes differ."), "the check did not show the two holes").toBeVisible({ timeout: 20_000 });
    });

    const take = page.getByRole("button", { name: /^Take the directory.s card$/ });
    await test.step("CONTROL: taken with nothing changed, the silent directory is said, and nothing is written", async () => {
      await centre(take);
      await answered(page, () => take.click());
      await expect(refusal(courses).filter({ hasText: "The course directory didn't answer" }), "the control take was not answered as before").toBeVisible({ timeout: 20_000 });
      expect(await stored(), "the control take changed the card").toEqual(PARS);
      // What it says it saw is what the check showed, each side as itself.
      expect(takes, "the take did not say both cards the check compared").toEqual([{ saw: CHECKED.compared, shown: CHECKED.shown }]);
    });

    await test.step("a second tab puts hole 7 right and saves the card", async () => {
      const other = await context.newPage();
      watchPageErrors(other, errors, "second tab");
      const there = await courseList(other);
      const line = there.locator("tbody tr").filter({ hasText: name }).first();
      await live(line.getByRole("button", { name: "Edit" }));
      await line.getByRole("button", { name: "Edit" }).click();
      const pars = row(there, /^Par$/);
      await expect(pars.nth(6), "the second tab's editor did not open on the course's card").toHaveValue("3");
      await pars.nth(6).fill("4");
      const save = there.getByRole("button", { name: "Save course" });
      await centre(save);
      await answered(other, () => save.click());
      await expect.poll(stored, { timeout: 20_000, message: "CONTROL: the second tab's card was not saved" }).toEqual(SECOND_TAB);
      await other.close();
    });

    await test.step("back in the first tab, Take the directory's card: refused because the card it compared has changed", async () => {
      await expect(take, "the comparison was put away before the take").toBeVisible();
      await centre(take);
      await answered(page, () => take.click());
      const said = refusal(courses).first();
      await expect(said, "the take was answered with no refusal").toBeVisible({ timeout: 20_000 });
      await expect(said, "the take did not say, in the ruling's words, that the card it compared has changed since").toContainText(clubCardChanged(name));
      await expect(said, "the refusal is not where the secretary pressed").toBeInViewport();
      expect(await stored(), "the take wrote over the second tab's card").toEqual(SECOND_TAB);
      const checked = (await prisma.course.findUniqueOrThrow({ where: { id: course.id } })).verifiedAt;
      expect(checked, "a card nobody compared is marked checked").toBeNull();
      // The screen then shows the course as it is now, with the check offered again.
      await expect(listed.getByRole("button", { name: /^(Check source|Check against the directory)$/ }), "the check is not offered again").toBeVisible();
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
