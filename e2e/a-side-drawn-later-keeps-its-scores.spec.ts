import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, dayIn, CARD_PARS } from "./rounds-fixture";
import { live } from "./live";

/**
 * A SIDE THAT COMES ONTO AN OPEN SCORE ENTRY WITH SCORES ON ITS CARD KEEPS THEM (Negative Tester, 19 Dec 2026, fault D).
 *
 * The secretary has Score entry open on a Best Ball round. A late pair is entered on another computer and scores nine holes on a phone.
 * The secretary saves somebody else's hole, and the screen draws the late pair's card with the answer. Nobody loses signal.
 *
 *   one hole typed    the 10th is typed on the late pair's card and Save card pressed: the nine already at the club stay
 *   a reload          nothing is typed on it at all; the screen is reloaded and the button it names is pressed: the nine stay
 *
 * The card was drawn with its nine and kept here as blank, so it read as nine holes cleared by hand: one hole typed, or Save card with
 * nothing typed, wiped them. The screen is also held to saying nothing is unsaved on a card nobody has touched.
 *
 * The late pair's side and its card are written as rows, the way they stand once another device has made them.
 * Own club `zz-teamlate-*`, invented names, `@example.invalid`, dropped in a `finally`.
 */

test.use({ serviceWorkers: "block" });

const NINE = CARD_PARS.map((par, i) => (i < 9 ? par : null));

async function fullCard(page: Page) {
  const full = page.getByRole("button", { name: "Full card" });
  await live(full);
  await full.click();
}

for (const how of ["typed", "reload"] as const) {
  test(`${how}: a side drawn later, already scored on a phone, keeps its scores`, async ({ page, context, baseURL }, info) => {
    test.skip(info.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
    test.setTimeout(150_000);
    const mark = `zz-teamlate-${how}-${info.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
    try {
      const club = await makeClub(mark, { timeZone: "UTC" });
      const { event, stages, players } = await makeEvent(club, "Best Ball Saturday", {
        status: "live",
        stages: [{ format: "Best Ball", playedOn: dayIn("UTC") }],
        players: 4,
        event: { launchedAt: new Date() },
      });
      const eventId = event.id;
      const stageId = stages[0].id;
      const [a1, a2, b1, b2] = players;
      const draw = (name: string, seed: number, pair: { id: string }[]) =>
        prisma.team.create({ data: { eventId, stageId, name, seed, members: { create: pair.map((p, position) => ({ playerId: p.id, position })) } } });
      await draw("Zz Heron", 1, [a1, a2]);
      const stored = async (playerId: string) => {
        const row = await prisma.teamScorecard.findFirst({ where: { stageId, playerId } });
        return row ? (JSON.parse(row.strokes) as (number | null)[]) : null;
      };
      const hole = (name: string, n: number) => page.getByLabel(`${name}, hole ${n}, par ${CARD_PARS[n - 1]}`, { exact: true });
      const sideOf = (name: string) => page.locator(".card", { has: page.getByRole("button", { name: "Save card" }) }).filter({ hasText: name }).first();

      await signIn(context, baseURL!, club, eventId);
      await page.goto("/entry");
      await fullCard(page);
      await expect(hole(a1.name, 1)).toBeVisible({ timeout: 20_000 });
      await expect(hole(b1.name, 1), "CONTROL: the late pair is on the screen before it was entered").toHaveCount(0);

      // On other devices: the late pair is entered, and nine holes are scored.
      const late = await draw("Zz Plover", 2, [b1, b2]);
      await prisma.teamScorecard.create({ data: { eventId, stageId, matchId: "", teamId: late.id, playerId: b1.id, strokes: JSON.stringify(NINE) } });

      // The secretary saves somebody else's hole: the answer draws the late pair.
      await hole(a1.name, 1).fill("5");
      await sideOf("Zz Heron").getByRole("button", { name: "Save card" }).first().click();
      await expect.poll(async () => (await stored(a1.id))?.[0], { timeout: 20_000, message: "CONTROL: the first pair's hole was not stored" }).toBe(5);
      await expect(hole(b1.name, 1), "CONTROL: the open screen did not draw the late pair, so nothing here was tried").toHaveValue(String(NINE[0]), { timeout: 20_000 });
      await expect.soft(page.locator("[data-not-saved]"), "a card nobody touched is said to be unsaved").toHaveCount(0);

      const want = [...NINE];
      if (how !== "typed") {
        await page.reload();
        await fullCard(page);
        await expect.soft(hole(b1.name, 1), "the late pair's scores are not on the screen").toHaveValue(String(NINE[0]));
      } else {
        want[9] = 5;
        await hole(b1.name, 10).fill("5");
      }
      const saveLate = sideOf("Zz Plover").getByRole("button", { name: "Save card" }).first();
      const answered = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/entry");
      await saveLate.click();
      await answered;
      await expect(saveLate).toBeEnabled({ timeout: 20_000 });
      expect(await stored(b1.id), "the nine holes at the club were wiped").toEqual(want);
    } finally {
      await dropClub(mark);
      await prisma.$disconnect();
    }
  });
}
