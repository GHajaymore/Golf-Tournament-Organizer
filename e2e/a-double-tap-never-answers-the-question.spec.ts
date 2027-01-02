import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, signIn, NAMES, type Club } from "./rounds-fixture";

/**
 * A DOUBLE TAP NEVER ANSWERS THE QUESTION IT HAS JUST ASKED (the Negative Tester, 1 Jan 2027; QA 83.9).
 *
 * A press that destroys something asks first: the bin becomes "Remove" and "Keep" (`ConfirmButton`). The armed yes is drawn
 * where the bin stood, so where the yes comes up under the finger, a thumb that comes down twice (a double tap, a bounce, a
 * press repeated because nothing seemed to happen) has asked AND answered, and nobody read the question. A finger does not
 * find a button by its name: it comes down where it came down before. So both taps are `page.mouse` on ONE REMEMBERED PIXEL,
 * the middle of the bin, 250 ms apart, and the truth is read from the club's own rows, never from the screen.
 *
 * Three places, each in a throwaway club of its own, at every size the suite walks:
 *
 *   Delete club, Club settings (the name typed)          → the club, and everything in it, is still there
 *   Withdraw a player, Players, the tournament under way → the player is still in the field
 *   "… concedes" on a match, Score entry                 → the match has no concession
 *
 * Each try is written on the test: what each tap came down on, and what the club holds after. WHERE THE SECOND TAP LANDS ON
 * NO YES AT THAT SIZE (on Keep, on the note, on nothing) THE TEST PASSES AND SAYS SO: that is an answer too, and it is why
 * the annotation is the thing to read, not only the colour.
 *
 * The page's own scroll anchoring is switched off, as in `prizes-two-taps.spec.ts`: Safari has none.
 */

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

/** ms between the first tap and the second. */
const GAP_MS = 250;
/** Later than this and the second tap was no double tap: the machine was slow, and the try says nothing. */
const STILL_A_DOUBLE_TAP_MS = 450;

type Place = {
  key: string;
  /** The test's name. */
  says: string;
  /** What a yes nobody read would have done, for the failing sentence. */
  harm: string;
  /** The words of the armed yes. */
  yes: string;
  /** The club's rows for this place, and the tournament the desk is signed in to. */
  make: (club: Club) => Promise<{ event: string; stored: () => Promise<string>; unchanged: string }>;
  /** The screen opened and drawn; answers the bin, found by its name. */
  open: (page: Page, club: Club) => Promise<Locator>;
};

/** The match round of the third place. */
let stage = "";

const PLACES: Place[] = [
  {
    key: "club",
    says: "Delete club, with the club's name typed",
    harm: "deleted the club and everything in it",
    yes: "Delete the club for good",
    make: async (club) => {
      const m = await makeEvent(club, "Practice Medal", { status: "live", stages: [{}], players: 3 });
      return {
        event: m.event.id,
        stored: async () =>
          `clubs ${await prisma.organization.count({ where: { id: club.orgId } })}, tournaments ${await prisma.event.count({ where: { organizationId: club.orgId } })}, entries ${await prisma.player.count({ where: { eventId: m.event.id } })}`,
        unchanged: "clubs 1, tournaments 1, entries 3",
      };
    },
    open: async (page, club) => {
      await page.goto(`/organization?bust=${Date.now()}`);
      const section = page.locator("section", { has: page.getByRole("heading", { name: "Delete this club" }) });
      const box = section.getByLabel(/Type .* to confirm/);
      await expect(box, "CONTROL: Club settings has not drawn the confirm box").toBeEditable({ timeout: 30_000 });
      const bin = section.getByRole("button", { name: "Delete club", exact: true });
      await live(bin, "Delete club");
      // The name typed and right: the only thing left between the club and its deletion is the question.
      await box.fill(`${club.mark} Golf Society`);
      await expect(box).toHaveValue(`${club.mark} Golf Society`);
      return bin;
    },
  },
  {
    key: "withdraw",
    says: "Withdraw a player while the tournament is under way",
    harm: "withdrew a player",
    yes: "Withdraw",
    make: async (club) => {
      // As `day-of-field-changes.spec.ts` makes it: launched, drawn into flights, the draw confirmed.
      const m = await makeEvent(club, "Monthly Medal", { status: "live", stages: [{}], players: 4, flights: 2, event: { flightsConfirmed: true } });
      return {
        event: m.event.id,
        stored: async () => {
          const rows = await prisma.player.findMany({ where: { eventId: m.event.id }, select: { status: true }, orderBy: { seed: "asc" } });
          return rows.map((r) => r.status).join(", ");
        },
        unchanged: "confirmed, confirmed, confirmed, confirmed",
      };
    },
    open: async (page) => {
      await page.goto(`/registration?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { name: "Entries" }), "CONTROL: Players did not draw").toBeVisible({ timeout: 30_000 });
      const bin = page.getByRole("main").getByRole("button", { name: `Withdraw ${NAMES[0]}`, exact: true });
      await expect(bin, "CONTROL: the row's press is not Withdraw: the tournament is not under way on this screen").toBeVisible({ timeout: 20_000 });
      await expect(bin, "CONTROL: Withdraw is greyed").toBeEnabled();
      await live(bin, `Withdraw ${NAMES[0]}`);
      return bin;
    },
  },
  {
    key: "concede",
    says: "a side concedes a match on Score entry",
    harm: "recorded a concession, and the other side has the match",
    yes: "Record it",
    make: async (club) => {
      const m = await makeEvent(club, "Autumn Singles", {
        status: "live",
        stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross" }],
        players: 2,
        flights: 1,
        event: { format: "match" },
      });
      const match = await prisma.match.create({
        data: {
          eventId: m.event.id,
          stageId: m.stages[0].id,
          groupId: m.flights[0].id,
          round: 1,
          playerAId: m.players[0].id,
          playerBId: m.players[1].id,
          teamAId: "",
          teamBId: "",
          holes: JSON.stringify(new Array(18).fill(null)),
        },
      });
      stage = m.stages[0].id;
      return {
        event: m.event.id,
        stored: async () => {
          const row = await prisma.match.findUnique({ where: { id: match.id }, select: { forfeitedBy: true } });
          return row ? `conceded by ${row.forfeitedBy || "nobody"}` : "the match is gone";
        },
        unchanged: "conceded by nobody",
      };
    },
    open: async (page) => {
      await page.goto(`/entry?round=${stage}&bust=${Date.now()}`);
      const bin = page.getByRole("main").getByRole("button", { name: /concedes$/ }).first();
      await expect(bin, "CONTROL: Score entry does not offer a concession on the match").toBeVisible({ timeout: 30_000 });
      await expect(bin, "CONTROL: the concession is greyed").toBeEnabled();
      await live(bin, "the first side's concession");
      return bin;
    },
  },
];

const middleOf = async (button: Locator) => {
  const r = (await button.boundingBox())!;
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
};
const until = (at: number) => new Promise<void>((ok) => setTimeout(ok, Math.max(0, at - Date.now())));

/** The saves this page sends from now on: how many, how many are still out, and when the last answer came. */
type Saves = { sent: number; out: number; heard: number };
function savesOf(page: Page): Saves {
  const saves: Saves = { sent: 0, out: 0, heard: 0 };
  const mine = new Set<unknown>();
  page.on("request", (req) => {
    if (req.method() !== "POST" || !req.headers()["next-action"]) return;
    mine.add(req);
    saves.sent++;
    saves.out++;
  });
  const done = (req: unknown) => {
    if (!mine.delete(req)) return;
    saves.out--;
    saves.heard = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return saves;
}
/** Every save answered, and the screen given time to draw the answer. */
const settled = (saves: Saves, what: string) => expect.poll(() => saves.out === 0 && Date.now() - saves.heard > 600, { timeout: 30_000, message: `${what}: a save is still out` }).toBe(true);

/**
 * What each tap came down on, told to the test as it happens (kept here, not on the page: a club deleted takes the page away).
 * Read at the press, before the screen has answered it: the button under the finger, or the words it came down on.
 */
async function noteTaps(page: Page): Promise<string[]> {
  const taps: string[] = [];
  await page.exposeFunction("zzTapCameDownOn", (what: string) => {
    taps.push(what);
  });
  await page.evaluate(() => {
    addEventListener(
      "pointerdown",
      (e) => {
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const b = under?.closest("button");
        const words = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
        const what = b ? `the button "${words(b)}"${b.disabled ? " (greyed)" : ""}` : under && words(under) ? `no button, the words "${words(under)}"` : "no button";
        void (window as unknown as { zzTapCameDownOn: (what: string) => Promise<void> }).zzTapCameDownOn(what);
      },
      true,
    );
  });
  return taps;
}

/** The control a finger is about to tap, a little under the middle of the screen, and the page held still. */
async function stand(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const { y } = await middleOf(control);
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.55), y);
  await page.waitForTimeout(250);
}

for (const place of PLACES) {
  test(`${place.says}: the same spot tapped again 250 ms later does not answer the question the first tap asked`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const mark = `zz-double-tap-${place.key}-${testInfo.project.name}-${testInfo.workerIndex}w`;
    const club = await makeClub(mark);
    try {
      const made = await place.make(club);
      expect(await made.stored(), "CONTROL: the club's rows are not as the fixture made them").toBe(made.unchanged);
      await signIn(context, baseURL!, club, made.event);
      const saves = savesOf(page);

      const bin = await place.open(page, club);
      await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
      await stand(page, bin);
      const taps = await noteTaps(page);
      const at = await middleOf(bin);
      const wide = page.viewportSize()?.width ?? 0;

      // The pair: the bin, and the same pixel a quarter of a second later.
      const t0 = Date.now();
      await page.mouse.click(at.x, at.y);
      await until(t0 + GAP_MS);
      const gap = Date.now() - t0;
      await page.mouse.click(at.x, at.y);

      // Nothing is read until no save is out, and the screen has had time to send one.
      await page.waitForTimeout(700);
      await settled(saves, place.says);
      await page.waitForTimeout(300);
      await settled(saves, place.says);

      const held = await made.stored();
      const [first = "nothing the page saw", second = "nothing the page saw"] = taps;
      const onTheYes = second === `the button "${place.yes}"`;
      const said = `${place.says}, ${wide} px wide, ${gap} ms apart at (${at.x}, ${at.y}): the first tap came down on ${first}, the second on ${second}; saves sent ${saves.sent}; the club holds ${held}`;
      testInfo.annotations.push({ type: "tries", description: said });
      testInfo.annotations.push({
        type: "answer",
        description: onTheYes
          ? `AT ${wide} px THE YES ("${place.yes}") COMES UP UNDER THE FINGER: the second tap came down on it`
          : `at ${wide} px the second tap came down on no yes (${second}): a pass at this size, which says nothing of another`,
      });

      expect(gap, `CONTROL: the second tap left this machine ${gap} ms after the first, which says nothing about a double tap`).toBeLessThan(STILL_A_DOUBLE_TAP_MS);
      expect(taps.length, `CONTROL: the page saw ${taps.length} taps, not two: ${said}`).toBe(2);
      expect(first, `CONTROL: the first tap did not come down on the press that asks: ${said}`).toMatch(/^the button "/);
      expect(first, `CONTROL: the first tap came down on the yes itself, so the question was already open: ${said}`).not.toBe(`the button "${place.yes}"`);
      expect(held, `a double tap on the press that asks ${place.harm}, and nobody read the question: ${said}`).toBe(made.unchanged);
    } finally {
      await dropClub(mark);
    }
  });
}

test.afterAll(async () => {
  await prisma.$disconnect();
});
