import type { Route } from "@playwright/test";
import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, centre, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { innerTextsOf } from "./firefox-two-worlds";

/**
 * A PROPOSED ROUND IS READ WITH THE BASIS IT WILL BE CREATED WITH (B197, 5 Dec 2026).
 *
 *   Rounds & formats   Describe it instead > Work out the rounds > (the list) > Create N rounds
 *
 * The list printed the basis the model proposed while Create stored `basisFor(format, basis)`: a Stableford
 * proposed "gross" was read by the secretary as gross and created net (a Stableford round is always net, the
 * club's own way of playing it). Now the list asks `basisAsCreated`, which asks the same rule, and says why when
 * the two differ.
 *
 * WHAT IS HELD: each line of the list names a basis, and after Create the round in that position was stored
 * with exactly that basis; the Stableford line says it is scored on net, and the stroke line (the CONTROL) keeps
 * the gross it was proposed with and says nothing more.
 *
 * The model's one answer is stood in for at the network, as `taking-what-an-outside-service-offered.spec.ts`
 * does it (the test server has no model key): the real reply is fetched, checked to be the refusal it must be,
 * and its first line kept. Nothing else is stood in for: the list is the real panel's, Create is the real press
 * to the real server, which parses the rounds again before it writes them.
 *
 * One club per size, marked zz-, invented names, removed in a finally. Walked at laptop and phone size.
 */

const WALKED = ["desktop", "phone"];

test.describe.configure({ timeout: 180_000 });
// WebKit: a page.route does not see a request the service worker makes (docs/claude/e2e-traps.md).
test.use({ actionTimeout: 20_000, serviceWorkers: "block" });
test.afterAll(async () => {
  await prisma.$disconnect();
});

/** Stand in for the model's answer to `suggestSetup` only; returns how many it answered (a CONTROL). */
async function standInForTheModel(page: Page, carrying: string, answer: unknown) {
  const seen = { stood: 0, real: "" };
  await page.route(
    (url) => url.pathname === "/stages",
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
      if (!frame || !/"ok":false/.test(body)) {
        await route.fulfill({ response: reply, body });
        return;
      }
      seen.stood += 1;
      await route.fulfill({ status: 200, headers: { "content-type": "text/x-component" }, body: `${frame}\n1:${JSON.stringify(answer)}\n` });
    },
  );
  return seen;
}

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

test("Describe it instead: each proposed round is read with the basis Create stores, and a Stableford proposed gross says it is scored on net", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-basis-shown-${testInfo.project.name}`;
  const club = await clubWithDescribing(mark);
  try {
    // A tournament being set up, with one round the secretary built by hand already (the screen #1376's spec walks).
    const { event } = await makeEvent(club, "Autumn Points", { status: "draft", stages: [{ format: "Stroke Play", scoringBasis: "net" }] });
    await signIn(context, baseURL!, club, event.id);

    const SENTENCE = "A Stableford off scratch, then a gross stroke play medal, 20 players";
    const stood = await standInForTheModel(page, SENTENCE.slice(0, 40), {
      ok: true,
      configured: true,
      proposal: {
        rounds: [
          { type: "Stroke Play Round", format: "Stableford", holes: 18, scoringBasis: "gross", description: "zz Points" },
          { type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", description: "zz Medal" },
        ],
        allowancePct: null,
        cut: null,
        fieldSize: 20,
        questions: [],
        empty: false,
      },
    });

    await page.goto(`/stages?bust=${Date.now()}`);
    const box = page.getByPlaceholder(/Two-round member-guest/);
    await expect(box, "the club has the exception and Rounds & formats offers no way to describe the tournament").toBeVisible({ timeout: 20_000 });
    const panel = page.locator(".card", { has: page.getByText("Describe it instead", { exact: true }) }).first();

    await box.fill(SENTENCE);
    const work = panel.getByRole("button", { name: "Work out the rounds" });
    await centre(work);
    await pressAndWait(page, () => work.click());
    expect(stood.stood, `CONTROL: the stand-in never answered Work out the rounds (the real reply: ${stood.real.slice(0, 200)})`).toBe(1);

    const create = panel.getByRole("button", { name: "Create 2 rounds" });
    await expect(create, "the proposal was not drawn with its Create button").toBeVisible({ timeout: 20_000 });
    const lines = panel.locator("ol > li");
    await expect(lines).toHaveCount(2);
    const read = await innerTextsOf(lines);

    // What the secretary reads, before the press. The basis is the third part of a line: format · holes · basis.
    const basisRead = read.map((l) => l.split(" · ")[2]?.trim().split(/\s/)[0]);
    expect(read[0], "the Stableford proposed gross does not say why it is net").toContain("(Stableford is scored on net)");
    expect(basisRead, `the list reads ${JSON.stringify(read)}`).toEqual(["net", "gross"]);
    expect(read[1], "CONTROL: the stroke round proposed gross carries a reason it does not need").not.toContain("(");

    await centre(create);
    await pressAndWait(page, () => create.click());
    await expect(panel.getByText("Added 2 rounds. Everything is editable on the round cards."), "Create did not say what it added").toBeVisible({ timeout: 20_000 });

    // And what the press made: each round stored with the basis its line said.
    const made = await prisma.stage.findMany({ where: { eventId: event.id, position: { gte: 1 } }, orderBy: { position: "asc" }, select: { format: true, scoringBasis: true } });
    expect(made.map((s) => s.format)).toEqual(["Stableford", "Stroke Play"]);
    expect(made.map((s) => s.scoringBasis), "a round was created with a basis other than the one its line said").toEqual(basisRead);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
