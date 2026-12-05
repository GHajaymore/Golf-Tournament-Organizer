import type { Route } from "@playwright/test";
import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, centre, saidBeside, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";

/**
 * TAKING WHAT AN OUTSIDE SERVICE OFFERED: THE PRESS THAT ACCEPTS IT GOES TO THE SERVER, AND THE SERVER ASKS AGAIN.
 *
 * Two buttons are drawn only after an outside service has answered, so no browser test had ever pressed
 * them (round G758-1, 4 Dec 2026: 339 of 342 server actions reached, and these were two of the three):
 *
 *   Rounds & formats   Describe it instead > Work out the rounds > Create N rounds     (applySetupProposal)
 *   Event > Courses    Check source > Take the directory's card                        (applySourceCard)
 *
 * The first needs a model's proposal and the second a difference the course directory reports, and the test
 * server has neither (`playwright.config.ts`: `ANTHROPIC_API_KEY` and `GOLFCOURSE_API_KEY` empty). So the ONE
 * answer that would have come from outside is stood in for at the network, the way
 * `course-lookup-refusals.spec.ts` does it: a server action is a POST carrying `next-action`, its reply a two-line
 * flight body; the first line is taken from the REAL reply (so the build's own framing is kept, and the real reply
 * is checked to be the refusal it should be) and the second line is the service's answer. Nothing else is stood in
 * for: the proposal is drawn by the real panel, and the press that accepts it is the real one, to the real server,
 * which validates what came back from the browser and asks the directory itself.
 *
 * WHAT IS HELD:
 *   - A proposed round in a format the app cannot score is refused at Create, in words beside the button, and no
 *     round is added: the proposal went out to a browser and came back, so the server parses it again. A proposal
 *     the app can run is added AFTER the round already there, as proposed, and said.
 *   - Take the directory's card asks the directory again rather than trusting the difference the screen showed;
 *     with no answer it says so in view, and the club's card, and who confirmed it, are untouched.
 *
 * WHAT IT CANNOT SEE: a directory card actually taken (that needs the directory's real answer on the server,
 * and there is no seam for one), and the model's own reading of a sentence. The third unreached action,
 * `saveHandicapPolicy`, has no button on any screen while `federationLinkLive()` is false; see
 * `scripts/qa/reach-baseline.json`.
 *
 * One club per size, marked zz-, invented names, removed in a finally. Walked at laptop and phone size.
 */

const WALKED = ["desktop", "phone"];

test.describe.configure({ timeout: 240_000 });
// WebKit: a page.route does not see a request the service worker makes (docs/claude/e2e-traps.md).
test.use({ actionTimeout: 20_000, serviceWorkers: "block" });
test.afterAll(async () => {
  await prisma.$disconnect();
});

const markFor = (what: string, project: string) => `zz-take-${what}-${project}`;

/**
 * Stand in for ONE server action's answer: the POST on `path` whose arguments carry `carrying`. The real reply
 * is fetched (the server is asked exactly as it would be), checked to be the refusal it must be without the
 * outside service, and its first line kept; the second line is `answer`. Returns how many it answered, so a
 * stand-in that never fired fails as a CONTROL instead of passing.
 */
async function standInFor(page: Page, path: string, carrying: string, answer: () => unknown, refusal: RegExp) {
  const seen = { stood: 0, real: "" };
  await page.route(
    (url) => url.pathname === path,
    async (route: Route) => {
      const req = route.request();
      if (req.method() !== "POST" || !("next-action" in req.headers()) || !(req.postData() ?? "").includes(carrying)) {
        await route.fallback();
        return;
      }
      const reply = await route.fetch();
      const body = await reply.text();
      seen.real = body;
      const frame = body.split("\n").find((l) => l.startsWith("0:"));
      if (!frame || !refusal.test(body)) {
        // Hand the page the real reply: the step then fails on the CONTROL below, in words.
        await route.fulfill({ response: reply, body });
        return;
      }
      seen.stood += 1;
      await route.fulfill({ status: 200, headers: { "content-type": "text/x-component" }, body: `${frame}\n1:${JSON.stringify(answer())}\n` });
    },
  );
  return seen;
}

/** Press a control and wait for the server action it sends to come back: read the screen after the answer. */
async function pressAndWait(page: Page, press: () => Promise<void>) {
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), { timeout: 60_000 });
  await press();
  await answered;
}

/** The club that has "Describe it instead" by the owner's per-club exception: the panel is real, the model is not. */
async function clubWithDescribing(mark: string): Promise<Club> {
  const club = await makeClub(mark, { plan: "free", planTermsApply: true });
  await prisma.subscription.update({ where: { organizationId: club.orgId }, data: { featureOverrides: JSON.stringify({ aiAssist: true }) } });
  return club;
}

test("Describe it instead: an invented format is refused at Create beside the button; a proposal the app can run is added after the round already there", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("describe", testInfo.project.name);
  const club = await clubWithDescribing(mark);
  try {
    // A tournament being set up, with one round the secretary built by hand already.
    const { event } = await makeEvent(club, "Summer Open", { status: "draft", stages: [{ format: "Stroke Play", scoringBasis: "gross" }] });
    await signIn(context, baseURL!, club, event.id);
    const rounds = () => prisma.stage.findMany({ where: { eventId: event.id }, orderBy: { position: "asc" }, select: { position: true, type: true, format: true, holes: true, scoringBasis: true } });

    // What the model would have answered to each sentence. The first names a format no club plays.
    const INVENTED = "A single round of zz Moonlight Scramble for the whole field, please";
    const RUNNABLE = "Two rounds: a stroke play medal then a Stableford, 24 players, 90 percent";
    /** Each step stands in for the answer to its own sentence, and only that one. */
    const answerTo = async (sentence: string, answer: unknown) => {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      return standInFor(page, "/stages", sentence.slice(0, 40), () => answer, /"ok":false/);
    };

    await page.goto(`/stages?bust=${Date.now()}`);
    const box = page.getByPlaceholder(/Two-round member-guest/);
    await expect(box, "the club has the exception and Rounds & formats offers no way to describe the tournament").toBeVisible({ timeout: 20_000 });
    const panel = page.locator(".card", { has: page.getByText("Describe it instead", { exact: true }) }).first();

    await test.step("a proposed round in a format the app cannot score: Create is refused in words beside it, and nothing is added", async () => {
      const stood = await answerTo(INVENTED, {
        ok: true,
        configured: true,
        proposal: {
          rounds: [{ type: "Stroke Play Round", format: "zz Moonlight Scramble", holes: 18, scoringBasis: "gross", description: "zz Moonlight" }],
          allowancePct: null,
          cut: null,
          fieldSize: null,
          questions: [],
          empty: false,
        },
      });
      await box.fill(INVENTED);
      const work = panel.getByRole("button", { name: "Work out the rounds" });
      await centre(work);
      await pressAndWait(page, () => work.click());
      expect(stood.stood, `CONTROL: the stand-in never answered Work out the rounds, so no proposal was drawn (the real reply: ${stood.real.slice(0, 200)})`).toBe(1);
      // Exact: the sentence still in the box holds the format's name too, and the proposal's own line is the one read.
      await expect(panel.getByText("zz Moonlight Scramble", { exact: true }), "the proposal was not drawn as a list to check").toBeVisible({ timeout: 20_000 });
      const create = panel.getByRole("button", { name: "Create 1 round" });
      await expect(create).toBeEnabled();
      await centre(create);
      await pressAndWait(page, () => create.click());
      const said = panel.locator(".form-error").filter({ hasText: "Nothing there the app can run." });
      await expect(said, "a round in a format the app cannot score was not refused at Create").toBeVisible({ timeout: 20_000 });
      await saidBeside(said, create, "Create, with a format the app cannot score");
      expect((await rounds()).length, "a format the app cannot score was added as a round").toBe(1);
    });

    await test.step("a proposal the app can run: Create adds both rounds after the one already there, and says so", async () => {
      const stood = await answerTo(RUNNABLE, {
        ok: true,
        configured: true,
        proposal: {
          rounds: [
            { type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", description: "zz Medal" },
            { type: "Stroke Play Round", format: "Stableford", holes: 18, scoringBasis: "net", description: "zz Points" },
          ],
          allowancePct: 90,
          cut: null,
          fieldSize: 24,
          questions: [],
          empty: false,
        },
      });
      await box.fill(RUNNABLE);
      const work = panel.getByRole("button", { name: "Work out the rounds" });
      await centre(work);
      await pressAndWait(page, () => work.click());
      expect(stood.stood, `CONTROL: the stand-in never answered the second sentence (the real reply: ${stood.real.slice(0, 200)})`).toBe(1);
      const create = panel.getByRole("button", { name: "Create 2 rounds" });
      await expect(create, "the runnable proposal was not drawn with its Create button").toBeVisible({ timeout: 20_000 });
      await expect(panel.locator(".form-error"), "the earlier refusal stayed beside the new proposal").toHaveCount(0);
      // Read as advice: the allowance and the field size are said, and this button only adds the rounds.
      await expect(panel.getByText(/90% handicap allowance/)).toBeVisible();
      await centre(create);
      await pressAndWait(page, () => create.click());
      const done = panel.getByText("Added 2 rounds. Everything is editable on the round cards.");
      await expect(done, "Create did not say what it added").toBeVisible({ timeout: 20_000 });
      await expect(done, "what Create added is not said where the press was").toBeInViewport();
      // Appended, never replacing: the secretary's own round keeps position 0.
      expect(await rounds(), "the proposal's rounds were not added after the one already there, as proposed").toEqual([
        { position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" },
        { position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net" },
        { position: 2, type: "Stroke Play Round", format: "Stableford", holes: 18, scoringBasis: "net" },
      ]);
    });
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("Take the directory's card: the server asks the directory again, and with no answer says so in view; the confirmed card is untouched", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("source", testInfo.project.name);
  const club = await makeClub(mark, { plan: "free", planTermsApply: true });
  try {
    const pars = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
    const strokeIndex = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
    const confirmedAt = new Date("2026-11-01T10:00:00Z");
    // A course picked from the international lookup (a `gca:` id), as `addCourseFromDirectory` stores one. The test
    // server has no key for that service, so neither press below leaves the building.
    const course = await prisma.course.create({
      data: {
        organizationId: club.orgId,
        name: `${mark} Larkspur Downs`,
        city: "Invented Bay",
        pars: JSON.stringify(pars),
        yards: JSON.stringify(pars.map((p) => p * 95)),
        strokeIndex: JSON.stringify(strokeIndex),
        source: "imported",
        sourceUrl: `https://api.opengolfapi.org/api/v1/courses/${encodeURIComponent(`gca:zz-${mark}`)}`,
        verifiedAt: confirmedAt,
        verifiedBy: "Rowan Secretary",
      },
    });
    const { event } = await makeEvent(club, "Spring Medal", { stages: [{}] });
    await signIn(context, baseURL!, club, event.id);

    // What the directory would have said: the club re-indexed holes 4 and 13 (stroke index 1 and 2 swapped).
    const seen = await standInFor(
      page,
      "/event",
      course.id,
      () => ({
        ok: true,
        confirmed: true,
        differences: [
          { hole: 4, field: "strokeIndex", ours: 1, theirs: 2 },
          { hole: 13, field: "strokeIndex", ours: 2, theirs: 1 },
        ],
      }),
      /"ok":false/,
    );

    await page.goto(`/event?bust=${Date.now()}`);
    const check = page.getByRole("button", { name: "Check source" });
    await expect(check, "a course taken from the directory is not offered Check source").toBeVisible({ timeout: 20_000 });
    await centre(check);
    await pressAndWait(page, () => check.click());
    expect(seen.stood, `CONTROL: the stand-in never answered Check source, so no difference was shown (the real reply: ${seen.real.slice(0, 200)})`).toBe(1);

    // The report is a card INSIDE the Courses card (CourseLibrary), so a `.card` that merely holds the title is the outer
    // one first, with the course table's rows as well; the report is the nearest card around its own title.
    const report = page
      .getByText(`${mark} Larkspur Downs — what the directory says now`)
      .locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' card ')][1]");
    await expect(report, "Check source drew no report of what the directory says").toBeVisible({ timeout: 20_000 });
    await expect(report.getByText(/2 holes differ\./)).toBeVisible();
    await expect(report.getByText(/Somebody here confirmed this card/), "a confirmed card was not said to be confirmed").toBeVisible();
    await expect(report.getByRole("row"), "the differences were not listed hole by hole (a header and two rows)").toHaveCount(3);
    await page.unrouteAll({ behavior: "ignoreErrors" });

    await test.step("Take the directory's card: the server asks the directory itself, is not answered, and says so in view", async () => {
      const take = report.getByRole("button", { name: /Take the directory.s card/ });
      await expect(take).toBeEnabled();
      // CONTROL: the sentence below is the real check's answer too, which the stand-in replaced; it is not on the screen yet.
      const refusal = page.locator('p[role="alert"]').filter({ hasText: "The course directory didn't answer. Try again in a moment." });
      await expect(refusal, "the directory's refusal was on the screen before Take was pressed").toHaveCount(0);
      await centre(take);
      await pressAndWait(page, () => take.click());
      await expect(refusal, "Take the directory's card did not say the directory did not answer").toBeVisible({ timeout: 45_000 });
      await expect(refusal, "the refusal is not in view where Take was pressed").toBeInViewport();
      await expect(page.getByText(/now matches the directory/), "a card nobody answered for was reported taken").toHaveCount(0);
    });

    const after = await prisma.course.findUniqueOrThrow({ where: { id: course.id } });
    expect(after.pars, "a refused Take changed the club's pars").toBe(course.pars);
    expect(after.strokeIndex, "a refused Take changed the club's stroke index").toBe(course.strokeIndex);
    expect(after.verifiedAt?.toISOString(), "a refused Take re-confirmed the card").toBe(confirmedAt.toISOString());
    expect(after.verifiedBy).toBe("Rowan Secretary");
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
