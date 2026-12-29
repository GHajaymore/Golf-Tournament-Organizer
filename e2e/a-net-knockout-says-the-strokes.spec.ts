import { test, expect, type Page, type Browser, type TestInfo } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { openDisclosure } from "./console/index";
import { teardownOrganizer, medalEmail, memberSession, MEDAL_COURSE } from "./organizer-fixture.mjs";
import { seedOrganizerOnRatedTees } from "./net-knockout-fixture.mjs";
import { pressRadio } from "./press-radio";
import { expectLaunched } from "./end-early";
import { live } from "./live";

/**
 * A NET KNOCKOUT IN FLIGHTS: EACH PLAYER READS THE STROKES THE RULES GIVE.
 *
 * Finding F2 of the flighted-knockout launch check (28 Dec 2026): a new round
 * is net unless the organizer changes it, and every browser walk of a knockout
 * chose Gross first, so nobody had read "You receive N strokes from ..." off a
 * course, a set of tees and decimal indexes. The same sentence is held on real
 * rows, with a second allowance and a second set, in
 * `a-net-knockout-gives-the-strokes-the-rules-give.audit.test.ts`. This is the
 * part only a browser shows: an organizer who starts from nothing, leaves the
 * round as it is made, and publishes; then three players on their own phones.
 *
 *   course    found by typing; its one set is rated 71.3 / 128 over par 72
 *   field     ten, all a new club's free plan holds, with decimal indexes
 *   round     one bracket round, Match Play, and NET as it is made: not touched
 *   flights   by handicap, the organizer's own sizes: 4, 3, 3
 *   publish   through the app
 *   read      Board, "Your tie", as the higher player, the lower, and one of the third flight
 *
 * THE HAND FIGURES, from the Rules of Handicapping, on paper:
 *   Course Handicap = Index x Slope / 113 + (Course Rating - Par), not rounded (Rule 6.1a);
 *   singles match play is 100% (Appendix C), each figure rounded ONCE, a half upwards
 *   (Rule 6.2a); the lower plays off nought and the higher receives the difference
 *   of the two WHOLE figures.
 *
 *   The Championship flight of four plays 1 v 4:
 *     Alder  8.2  x 128 / 113 =  9.2885;  - 0.7 =  8.5885  -> plays  9
 *     Dune   21.3 x 128 / 113 = 24.1274;  - 0.7 = 23.4274  -> plays 23
 *     Dune receives 14 (23 v 9). The difference taken BEFORE rounding is 14.8389 -> 15;
 *     the rating left out is 24 v 9, 15; the Index as it is, 21 v 8, 13.
 *
 *   The third flight of three plays 2 v 3 (its top seed has the bye):
 *     Iris     29.5 x 128 / 113 = 33.4159;  - 0.7 = 32.7159  -> plays 33
 *     Juniper  33.6 x 128 / 113 = 38.0602;  - 0.7 = 37.3602  -> plays 37
 *     Juniper receives 4 (37 v 33). The difference first is 4.6443 -> 5; the Index as it is, 34 v 30, 4.
 *
 * WHAT IT CANNOT SEE: which holes the strokes fall on (a bracket tie has no card
 * on screen), an allowance other than 100% (no screen offers one for a singles
 * match; the real-rows file holds 90%), and a course with two sets.
 */

type Entrant = { first: string; index: string };
/** In handicap order: the flights are Alder to Dune, Elm to Gorse, Hazel to Juniper. */
const BY_HANDICAP: Entrant[] = [
  { first: "Alder", index: "8.2" },
  { first: "Briar", index: "11.6" },
  { first: "Cedar", index: "14.9" },
  { first: "Dune", index: "21.3" },
  { first: "Elm", index: "22.4" },
  { first: "Fern", index: "24.3" },
  { first: "Gorse", index: "25.7" },
  { first: "Hazel", index: "27.1" },
  { first: "Iris", index: "29.5" },
  { first: "Juniper", index: "33.6" },
];
// Entry order, deliberately not handicap order.
const ENTERED = ["Juniper", "Dune", "Hazel", "Alder", "Fern", "Briar", "Iris", "Elm", "Cedar", "Gorse"];
const nameOf = (first: string) => `Zz ${first} Fenn`;
const TOURNAMENT = "Club Match Play, Net, In Flights";
const ROUND = "Round 1 · Bracket Stage";

test.beforeAll(async () => {
  const { session } = await seedOrganizerOnRatedTees();
  process.env.ORGANIZER_SESSION = session;
});
test.afterAll(async () => {
  await teardownOrganizer();
});

async function open(page: Page, path: string, ready: ReturnType<Page["locator"]>) {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  await expect(ready, `${path} has not drawn the control the next step uses`).toBeVisible({ timeout: 20_000 });
}

/** A player's own phone, signed in as them. */
async function phoneOf(browser: Browser, testInfo: TestInfo, baseURL: string, first: string) {
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  await ctx.addCookies([{ name: "ng_session", value: await memberSession(medalEmail(ENTERED.indexOf(first)), nameOf(first)), url: baseURL }]);
  return ctx;
}

/** The flights panel's card for one flight, by the name on it. */
const flightCard = (page: Page, name: string) => page.locator("details").filter({ has: page.locator("summary", { hasText: name }) });

test("a net knockout in three flights: each player reads the strokes the Rules give, off the course's tees", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(480_000);
  await page.context().addCookies([{ name: "ng_session", value: process.env.ORGANIZER_SESSION!, url: baseURL! }]);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const phones: Array<Awaited<ReturnType<typeof phoneOf>>> = [];

  try {
    await test.step("a knockout, dated, on a rated course, with a field of ten", async () => {
      await open(page, "/choose", page.getByLabel("Tournament name"));
      await page.getByLabel("Tournament name").fill(TOURNAMENT);
      await page.getByRole("button", { name: /^A knockout/ }).click();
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
      // The catalogue's row, which carries the town, not the "use what you typed" row beside it.
      const option = page.locator('#course-picker-list [role="option"]', { hasText: "Dayton" }).first();
      await expect(option, "the course search found nothing").toBeVisible({ timeout: 20_000 });
      await option.click();
      await page.locator("button.btn-primary", { hasText: /Save event|Adding the course/ }).click();
      await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(course).toHaveValue(MEDAL_COURSE);

      await open(page, "/registration", page.getByLabel("Player name", { exact: true }));
      for (const first of ENTERED) {
        const p = BY_HANDICAP.find((e) => e.first === first)!;
        await page.getByLabel("Player name", { exact: true }).fill(nameOf(first));
        await page.getByRole("textbox", { name: /^Email · optional/ }).fill(medalEmail(ENTERED.indexOf(first)));
        await page.getByLabel("Handicap", { exact: true }).fill(p.index);
        await page.getByRole("button", { name: "Add to field" }).click();
        await expect(page.getByText(nameOf(first)).first()).toBeVisible({ timeout: 20_000 });
      }
      // Everybody is IN, which a name still in the box does not say.
      await open(page, "/registration", page.getByLabel("Player name", { exact: true }));
      for (const p of BY_HANDICAP) await expect(page.locator("main").getByText(nameOf(p.first)).first(), `${p.first} is not in the field`).toBeVisible();
    });

    await test.step("one bracket round, left as it is made: Match Play, on Net, on the course's card", async () => {
      await open(page, "/stages", page.getByRole("button", { name: /^Bracket/ }));
      await page.getByRole("button", { name: /^Bracket/ }).click();
      await live(page.getByLabel("Format for every round added"), "the format of the rounds to add");
      await page.getByLabel("Format for every round added").selectOption("Match Play");
      await page.getByRole("button", { name: /^Add bracket/ }).click();
      const head = page.getByRole("button", { name: new RegExp(`^${ROUND}`) }).first();
      await expect(head).toBeVisible({ timeout: 20_000 });
      await openDisclosure(head);
      const card = page.locator(".card", { has: head });
      // NOT PRESSED. The journey is the organizer who changes nothing: a new round is played off handicap.
      await expect(card.locator("label.seg-opt", { hasText: /^\s*Net\s*$/ }).locator("input"), "a new knockout round is not Net").toBeChecked();
      await expect(card.locator("label.seg-opt", { hasText: /^\s*Gross\s*$/ }).locator("input")).not.toBeChecked();
      // The course chosen on the event screen is the round's card.
      await expect(page.getByText(/A course card is missing/)).toHaveCount(0);
    });

    await test.step("divided by handicap into three flights of 4, 3 and 3", async () => {
      await open(page, "/bracket?view=draw", page.getByRole("button", { name: "Change", exact: true }));
      await page.getByRole("button", { name: "Change", exact: true }).click();
      await page.getByRole("button", { name: /^Several flights/ }).click();
      await expect(page.getByRole("heading", { name: "Divide the field of 10" })).toBeVisible({ timeout: 20_000 });
      await pressRadio(page.getByRole("radio", { name: "Your own sizes" }));
      await page.getByLabel("Players in each flight, top flight first, separated by commas").fill("4, 3, 3");
      await expect(page.getByText("3 flights, 10 players.")).toBeVisible();
      await page.getByRole("button", { name: "Divide the field" }).click();
      await expect(page.getByRole("heading", { name: "3 flights · by handicap" })).toBeVisible({ timeout: 20_000 });

      // In seed order, the lowest handicap first: so the flight of four plays Alder v Dune, and in the flight
      // of three Hazel has the bye and Iris plays Juniper.
      for (const [name, firsts] of [
        ["Championship flight", BY_HANDICAP.slice(0, 4)],
        ["First flight", BY_HANDICAP.slice(4, 7)],
        ["Second flight", BY_HANDICAP.slice(7, 10)],
      ] as const) {
        const flight = flightCard(page, name);
        await flight.locator("summary").click();
        await expect(flight.locator("ol > li")).toHaveText(firsts.map((p) => new RegExp(nameOf(p.first))));
      }
    });

    await test.step("published to players", async () => {
      await open(page, "/dashboard", page.getByRole("button", { name: "Publish to players" }));
      await live(page.getByRole("button", { name: "Publish to players" }), "Publish to players");
      await page.getByRole("button", { name: "Publish to players" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Publish to players" }).click();
      await expectLaunched(page);
    });

    /** One player's Board: who they play, and the strokes, in the app's own sentence. */
    const reads = async (first: string, tie: string, strokes: string) => {
      const ctx = await phoneOf(browser, testInfo, baseURL!, first);
      phones.push(ctx);
      const phone = await ctx.newPage();
      watchPageErrors(phone, errors, first.toLowerCase());
      const mine = phone.locator("main").getByRole("region", { name: "Your tie" });
      await open(phone, "/me/board", mine);
      await expect(mine, `${first} is not told who they play`).toContainText(tie);
      await expect(mine, `${first} reads other strokes than the Rules give`).toContainText(strokes);
    };

    await test.step("the higher player receives 14: 21.3 plays 23, 8.2 plays 9", async () => {
      await reads("Dune", `Semi-final (Championship flight) v ${nameOf("Alder")}`, `You receive 14 strokes from ${nameOf("Alder")} (23 v 9).`);
    });

    await test.step("the lower player gives the same 14", async () => {
      await reads("Alder", `Semi-final (Championship flight) v ${nameOf("Dune")}`, `You give ${nameOf("Dune")} 14 strokes (9 v 23).`);
    });

    await test.step("the third flight: 33.6 plays 37 and receives 4 from 29.5, who plays 33", async () => {
      await reads("Juniper", `Semi-final (Second flight) v ${nameOf("Iris")}`, `You receive 4 strokes from ${nameOf("Iris")} (37 v 33).`);
    });
  } finally {
    for (const ctx of phones) await ctx.close();
  }

  expect(errors, "a screen threw").toEqual([]);
});
