import { test, expect, type Page } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { openSettingsTab } from "./settings-tabs";
import { CLUB_SETTINGS_LOOKS, settingsLine } from "./console/clubSettings";
import { openCorrectionFor, endCorrectionFor } from "./committee-correction";
import { isLaunched } from "../src/lib/domain/lifecycle-state";

/**
 * A CLUB'S HANDICAP BODY FOLLOWS WHERE THE CLUB IS — ON EVERY SCREEN THAT NAMES IT.
 *
 * Ajay, 2026-10-17: "we need to add international bodies too … go with what
 * the golf clubs follow … make it geographical vs US enforced … it should be
 * part of the ongoing testing effort". In every WHS country a club's members
 * hold a number with its national body; a club in England was shown "GHIN
 * (USGA) only" and asked for a "GHIN #".
 *
 * For three places — England, nowhere said yet, the United States — the club's
 * country is set (in the database: the Branding form is not what is under
 * test), and three screens are read:
 *
 *   Club settings   "Handicap body: <body>", no picker, and — while no
 *                   federation link is live (the team's rulings, 2026-10-24) —
 *                   no body choice at all, but "a live link … from <body> is
 *                   coming". Which body a choice STORES is held by
 *                   `a-club-names-its-own-handicap-body.test.tsx` until then.
 *   Members         the number box is the body's ("England Golf membership number (CDH)")
 *   Entries         the handicap-source choice is the body's, the number box too
 *
 * The CONTROL is the US club: GHIN is right there, so a screen that still said
 * GHIN everywhere would pass England's checks only if it also failed this one.
 *
 * WHAT IT CANNOT SEE: whether any body is CONNECTED — none is, and each says so
 * (`a-club-names-its-own-handicap-body.test.tsx` holds that).
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string };
const ORGANIZER = join(process.cwd(), ".e2e", "organizer.json");
const prisma = new PrismaClient();
const FIELDS = { country: true, handicapPolicy: true, handicapAuthorityId: true } as const;

let clubId = "";
let was: { country: string; handicapPolicy: string; handicapAuthorityId: string } | null = null;
test.beforeAll(async () => {
  clubId = (await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { organizationId: true } })).organizationId!;
  was = await prisma.organization.findUniqueOrThrow({ where: { id: clubId }, select: FIELDS });
});
/** The fixture's club is every later spec's: it goes back exactly as it was. */
test.afterAll(async () => {
  if (clubId && was) await prisma.organization.update({ where: { id: clubId }, data: was });
  await prisma.$disconnect();
});

async function open(page: Page, path: string, ready?: ReturnType<Page["locator"]>) {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  if (ready) await expect(ready, `${path} has not drawn the control the next step uses`).toBeEnabled({ timeout: 20_000 });
}

/** An invented visitor, marked, and removed in the test's `finally`. */
const VISITOR = "zz-hbody Visiting Golfer";
const VISITOR_EMAIL = "zz-hbody-visitor@example.invalid";

const PLACES = [
  { country: "England", id: "england-golf", name: "England Golf", short: "England Golf", prose: "England Golf", number: "England Golf membership number (CDH)" },
  { country: "", id: "national", name: "Your national association", short: "Association", prose: "your national association", number: "National association number" },
  { country: "United States", id: "ghin", name: "GHIN (USGA)", short: "GHIN", prose: "GHIN", number: "GHIN number" },
] as const;

test("a club's handicap body follows its country on Club settings, Members and Entries — never assumed American", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: ORGANIZER });
  const page = await ctx.newPage();
  watchPageErrors(page, errors);
  /** The tournament's setup lock as it was, when the visitor step had to open it. */
  let fieldOpened = false;
  try {
    for (const place of PLACES) {
      await test.step(`${place.country || "no country yet"} → ${place.name}`, async () => {
        await prisma.organization.update({ where: { id: clubId }, data: { country: place.country, handicapPolicy: "club", handicapAuthorityId: "ghin" } });

        // Today's Club settings, then the room that takes its place: the same panel, under a tab in one and a line in the other.
        for (const look of CLUB_SETTINGS_LOOKS) {
          await open(page, look.at("/organization"), page.locator("main").getByRole("tab", { name: /^Handicaps\b/ }).or(settingsLine(page, "handicaps")));
          await openSettingsTab(page, "Handicaps");
          const panel = page.locator("section.card", { has: page.locator(".card-title", { hasText: /^Handicaps$/ }) }).first();
          await expect(panel, "Club settings has no Handicaps panel").toBeVisible();
          await expect(panel).toContainText(`Handicap body: ${place.name}`);
          // Geographical, not picked.
          await expect(panel.locator("select")).toHaveCount(0);
          if (!place.country) await expect(panel).toContainText("add your club's country under Branding");
          // Neither body choice — "<body> only" nor "<body> where a member has
          // one" — is offered until a federation link fetches indexes (the team's
          // rulings, 2026-10-24 — `federationLinkLive`). With the club's own
          // record the only choice there is no button at all, and the panel
          // says the link is coming, naming the body.
          await expect(panel.getByRole("button", { name: `${place.short} only` }), "the service-only choice is offered").toHaveCount(0);
          await expect(panel.getByRole("button", { name: `${place.short} where a member has one` }), "the where-a-member-has-one choice is offered").toHaveCount(0);
          await expect(panel.locator("button[aria-pressed]"), "a lone choice button is drawn").toHaveCount(0);
          await expect(panel).toContainText(`A live link that fetches indexes from ${place.prose} is coming.`);
          if (place.id !== "ghin") await expect(panel).not.toContainText("GHIN");
        }

        await open(page, "/roster", page.getByRole("button", { name: /Add member/ }).first());
        await page.getByRole("button", { name: /Add member/ }).first().click();
        await expect(page.getByLabel(new RegExp(`^${place.number.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i"))).toBeVisible();

        await open(page, "/registration");
        const add = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Add someone new$/ }) }).first();
        await expect(add.locator("label.seg-opt", { hasText: new RegExp(`^\\s*${place.short}\\s*$`) })).toBeVisible();
        await expect(add.getByText(new RegExp(`^${place.number.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"))).toBeVisible();
        if (place.id !== "ghin") expect(await add.innerText(), "the Entries form still says GHIN").not.toMatch(/GHIN/);
      });
    }
    /**
     * THE VISITOR (Ajay: "do not change the scenarios where person from another
     * country visit to play an outing"). A US club on GHIN ONLY enters an
     * England Golf member: under WHS their index is valid here, so it is kept
     * — on their entry and on the club's list, with their own body.
     *
     * While no federation link is live a STORED "ghin" reads as the club's own
     * record (`handicapPolicyOf`), so this step now walks a club whose typing
     * is open anyway; the visitor rule under a live service-only policy is held
     * by `a-club-names-its-own-handicap-body.test.tsx`.
     */
    await test.step("a US club on GHIN only keeps an England Golf visitor's own index", async () => {
      await prisma.organization.update({ where: { id: clubId }, data: { country: "United States", handicapPolicy: "ghin", handicapAuthorityId: "ghin" } });
      // The fixture's tournament is live with setup locked, and a locked field
      // takes nobody new — so the FIELD is opened for this step with a committee
      // correction, as an organizer would (state machine PR 9b: the blanket
      // unlock is not read), and closed in `finally`.
      await openCorrectionFor(prisma, data.eventId, "field");
      fieldOpened = true;
      // Read from the fixture, not assumed: the premise above is that it is launched.
      const { status } = await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { status: true } });
      expect(isLaunched(status), `the fixture's tournament is "${status}", not published: this step's premise is gone`).toBe(true);
      await open(page, "/registration");
      // A correction OPENS the field; it does not un-launch the tournament. So the screen
      // says what the field rule says (`fieldBanner`): the field is open for a correction,
      // and an entry made now is a LATE entry — the press is "Add late entry", never the
      // before-launch "Add to field" the retired blanket flag used to bring back.
      await expect(page.getByText("The field is open for a correction", { exact: false }).first()).toBeVisible();
      const add = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Add someone new$/ }) }).first();
      await add.getByRole("button", { name: "Visitor from another country?" }).click();
      // The label is typeset ("Visitor’s", a curly apostrophe), so either is accepted.
      await add.getByLabel(/^Visitor['’]s handicap body$/).selectOption("england-golf");
      // The number box speaks the visitor's body now, not the club's.
      await expect(add.getByText(/^England Golf membership number \(CDH\)$/)).toBeVisible();
      await add.getByLabel("Player name", { exact: true }).fill(VISITOR);
      const email = add.getByRole("textbox", { name: /^Email/ });
      if (await email.isVisible()) await email.fill(VISITOR_EMAIL);
      const mobile = add.getByRole("textbox", { name: /^Mobile/ });
      if (await mobile.isVisible()) await mobile.fill("5550199");
      await add.getByLabel(/^Handicap( index)?$/).fill("12.4");
      await expect(add.getByRole("button", { name: /Add to field/ }), "a launched tournament's add is a late entry").toHaveCount(0);
      await add.getByRole("button", { name: /Add late entry/ }).click();
      await expect
        .poll(async () => prisma.member.findFirst({ where: { organizationId: clubId, name: VISITOR }, select: { handicap: true, handicapBodyId: true, handicapSource: true } }), {
          timeout: 20_000,
          message: "the visitor's own index was not kept on the club's list",
        })
        .toMatchObject({ handicap: 12.4, handicapBodyId: "england-golf", handicapSource: "manual" });
      // The club's list and the entry are two writes: the entry is waited for too, not read once the
      // instant the list has it (read once, it was not there yet, on one phone run of 2026-10-21).
      await expect
        .poll(async () => (await prisma.player.findFirst({ where: { eventId: data.eventId, name: VISITOR }, select: { handicap: true } }))?.handicap, {
          timeout: 20_000,
          message: "the visitor does not play off their own index",
        })
        .toBe(12.4);
    });
  } finally {
    await prisma.player.deleteMany({ where: { eventId: data.eventId, name: VISITOR } });
    await prisma.member.deleteMany({ where: { organizationId: clubId, name: VISITOR } });
    if (fieldOpened) await endCorrectionFor(prisma, data.eventId);
    await ctx.close();
  }
  expect(errors, "a screen threw").toEqual([]);
});
