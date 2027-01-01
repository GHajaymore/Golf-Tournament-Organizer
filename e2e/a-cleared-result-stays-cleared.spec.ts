import { createHmac } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import type { BrowserContext, Locator } from "@playwright/test";
import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { pressRadio } from "./press-radio";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { marginToHoles } from "../src/lib/domain/match";
import { NO_NINES, resultOnlyColumn } from "../src/lib/domain/result-only";

/**
 * A RESULT THE DESK CLEARED STAYS CLEARED (24 Dec 2026), with two real pages open on one match.
 *
 * "Zz Ailsa won 3&2" is on the match and drawn on her phone. The organizer clears it on Score entry. She has not reloaded: she taps
 * a hole by mistake and taps it off again, and presses nothing else. By the Golf Product Lead's ruling of 24 Dec 2026 the match has
 * no result on either page when both are opened again, her phone told her so once, and Save result pressed by her puts one on.
 *
 * The second test is the same mistake at the desk: Score entry is open twice, one page clears the match, and a hole is tapped on the other.
 * The club refuses that hole, and its answer takes the old result and the hole off the page, so there is nothing to tap off again.
 *
 * What is written at each door is `a-cleared-result-stays-cleared.audit.test.ts`; the timers are `a-cleared-result-on-the-phone.test.tsx`.
 * Here the taps, the queue, the actions and the reload are the app's own. Its own club and two invented players, deleted afterwards.
 */
test.use({ serviceWorkers: "block" });

const prisma = new PrismaClient();
const MARK = "zz-cleared-stays-on-phones";
const HOLES = 18;
const ids = { org: "", event: "", match: "", users: [] as string[] };
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
let ailsa = "";
let organizer = "";

/**
 * The Golf Product Lead's words. `getByText` finds them inside a longer line, so they are found with "Not saved." in front too: which it is
 * depends on whether the hole reached the club before it came off again, and on a real phone either may happen.
 */
const TAKEN_OFF = "The result shown here has been taken off the match since. Reload to see it. If the match has been played, enter the result again.";

const WON = marginToHoles("A", "3&2", HOLES);
/** "Zz Ailsa won 3&2", entered as a result and not signed off. */
const theResult = () => ({ holes: JSON.stringify(WON), resultOnly: resultOnlyColumn(WON, NO_NINES), scoreStatus: "pending", scoredAt: new Date() });

test.beforeAll(async ({}, info) => {
  test.skip(info.project.name !== "phone", "a player's phone, with the organizer's page beside it");
  const org = await prisma.organization.create({ data: { name: `${MARK} society`, kind: "society" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Singles`,
      status: "live",
      shape: "single",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${Date.now()}`,
      customPars: JSON.stringify(new Array(HOLES).fill(4)),
      customYards: JSON.stringify(new Array(HOLES).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: HOLES }, (_, i) => i + 1)),
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
    },
  });
  ids.event = event.id;
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", description: "Group stage", scoringBasis: "gross", holes: HOLES, lineupPublished: true },
  });
  const flight = await prisma.group.create({ data: { eventId: event.id, name: "Group A", position: 0 } });
  const person = (name: string, i: number) =>
    prisma.player.create({ data: { eventId: event.id, groupId: flight.id, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 } });
  const [a, b] = [await person("Zz Ailsa", 0), await person("Zz Bram", 1)];
  ids.match = (
    await prisma.match.create({
      data: {
        eventId: event.id, stageId: stage.id, groupId: flight.id, round: 1, playerAId: a.id, playerBId: b.id, teamAId: "", teamBId: "",
        ...theResult(), enteredBy: "Zz Ailsa", enteredById: a.id,
      },
    })
  ).id;
  const account = async (name: string, email: string, role: string) => {
    const user = await prisma.user.create({ data: { email, name, password: "x:unusable", emailVerifiedAt: new Date() } });
    ids.users.push(user.id);
    await prisma.account.create({ data: { eventId: event.id, email, name, role } });
    return sign(signedInNow(user.id));
  };
  ailsa = await account("Zz Ailsa", a.email, "player");
  organizer = await account("Zz Organizer", `${MARK}-organizer@example.invalid`, "admin");
});

test.afterAll(async () => {
  try {
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.users.length) await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
  } finally {
    await prisma.$disconnect();
  }
});

const letters = (holes: readonly (string | null)[]) => holes.map((h) => h ?? "-").join("");
/** The match as the club holds it, a letter a hole and "-" for a blank. */
const club = async () => {
  const row = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true } });
  return letters(JSON.parse(row.holes) as (string | null)[]);
};
const NOTHING = "-".repeat(HOLES);

const signIn = (context: BrowserContext, cookie: string, url: string) =>
  context.addCookies([
    { name: "ng_session", value: cookie, url },
    { name: "ng_active_event", value: sign(ids.event), url },
  ]);
const strip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
const answer = (page: Page, hole: number) =>
  page.getByRole("group", { name: `Who won hole ${hole}`, exact: true }).getByRole("button", { name: new RegExp(`^Hole ${hole} to .*Zz Ailsa`) });

/** The phone has nothing waiting: its own copy of this match is gone, so nothing of its own is still to come. */
const nothingWaiting = (page: Page) =>
  expect
    .poll(() => page.evaluate((id) => Object.keys(window.localStorage).some((k) => k.startsWith("tourneyhq:pending-card:") && k.endsWith(`:match-a:${id}`)), ids.match), {
      timeout: 60_000,
      message: "the phone still has the old result waiting to go",
    })
    .toBe(false);

test("the desk clears a result, a phone still showing it taps a hole on and off: opened again, neither page has a result", async ({ page, browser, baseURL }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  let office: BrowserContext | null = null;
  try {
    await page.context().clearCookies();
    await signIn(page.context(), ailsa, baseURL!);
    watchPageErrors(page, errors, "Ailsa");
    const phone = page.getByRole("main");
    await page.goto(`/me/match?m=${encodeURIComponent(ids.match)}`);
    await expect(phone.getByText(/Match over: .*3&2\. Nothing more to enter\./), "CONTROL: her phone does not show the result").toBeVisible({ timeout: 30_000 });

    office = await browser.newContext({ ...info.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    await signIn(office, organizer, baseURL!);
    const desk = await office.newPage();
    watchPageErrors(desk, errors, "the organizer");
    await desk.goto("/entry");
    const clear = desk.getByRole("main").getByRole("button", { name: "Clear", exact: true });
    await expect(clear).toBeEnabled({ timeout: 30_000 });
    await live(clear, "Clear on Score entry");
    await clear.click();
    await desk.getByRole("button", { name: "Clear the match", exact: true }).click();
    await expect.poll(club, { timeout: 30_000, message: "CONTROL: Clear did not empty the match" }).toBe(NOTHING);

    // Hole by hole, the 3rd by mistake, and off again. Pressed twice within 400 ms the card takes it for one tap, so she waits.
    await live(phone.getByRole("radio", { name: "Hole by hole" }), "her match card");
    await pressRadio(phone.getByRole("radio", { name: "Hole by hole" }));
    await strip(page, 3).click();
    await answer(page, 3).click();
    const tapped = Date.now();
    await expect(strip(page, 3), "CONTROL: the tap on the 3rd was not taken").toHaveAccessibleName(/won by .*Zz Ailsa/);
    await expect.poll(() => Date.now() - tapped, { timeout: 5_000 }).toBeGreaterThan(600);
    await strip(page, 3).click();
    await answer(page, 3).click();
    await expect(strip(page, 3), "CONTROL: the 3rd did not come off again").toHaveAccessibleName(/not played/);
    await nothingWaiting(page);

    expect(await club(), "the result the desk cleared is on the match again, and nobody pressed Save result").toBe(NOTHING);
    await expect(phone.getByText(TAKEN_OFF), "she must be told, once, that the result was taken off the match").toHaveCount(1);
    await expect(phone.getByRole("status").filter({ hasText: /^\s*Sent\b/ }), "her card says Sent beside the sentence").toHaveCount(0);

    await page.goto(`/me/match?m=${encodeURIComponent(ids.match)}&again=1`);
    await expect(page.getByRole("button", { name: /^Hole 3, not played/ }), "opened again, her phone does not draw a blank match").toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("main").getByText(/Match over/), "opened again, her phone still shows a result").toHaveCount(0);
    await desk.goto("/entry?again=1");
    await expect(desk.getByRole("main").getByText(/Holes won — .* 0 · .* 0/), "opened again, the desk does not draw a blank match").toBeVisible({ timeout: 30_000 });
    await expect(desk.getByRole("main").getByText("Final result only. No hole-by-hole card."), "opened again, the desk still shows a result").toHaveCount(0);
    expect(await club(), "opening the pages again put the result back").toBe(NOTHING);

    // The match was played after all, and a person says so.
    await live(phone.getByRole("radio", { name: "Final result" }), "her match card, opened again");
    await pressRadio(phone.getByRole("radio", { name: "Final result" }));
    await phone.getByLabel("By how much").fill("3&2");
    await phone.getByRole("button", { name: "Save result", exact: true }).click();
    await expect(phone.getByRole("button", { name: "Result saved", exact: true }), "she entered the result again after the Clear and it was not saved").toBeVisible({ timeout: 30_000 });
    expect(await club(), "she entered the result again and it is not on the match").toBe(letters(WON));
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await office?.close().catch(() => {});
  }
});

/** A press at the desk, and the club's answer to it drawn: nothing is changed there while a save of this match is out. */
const pressedAndAnswered = async (page: Page, control: Locator) => {
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && (r.request().postData() ?? "").includes(ids.match), { timeout: 30_000 });
  await control.click();
  await answered;
  await expect(page.getByRole("main").getByText("Saving…"), "Score entry is still saving").toHaveCount(0, { timeout: 30_000 });
};

test("one desk page clears a result, the other still shows it and taps a hole: it is told, and opened again, neither page has a result", async ({ page, browser, baseURL }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  let other: BrowserContext | null = null;
  try {
    // The first test leaves the match as it ended, or as it failed.
    await prisma.match.update({ where: { id: ids.match }, data: theResult() });
    await page.context().clearCookies();
    await signIn(page.context(), organizer, baseURL!);
    watchPageErrors(page, errors, "the desk that still shows it");
    const main = page.getByRole("main");
    const noCard = "Final result only. No hole-by-hole card.";
    await page.goto("/entry");
    await expect(main.getByText(noCard), "CONTROL: the desk does not show the result").toBeVisible({ timeout: 30_000 });

    other = await browser.newContext({ ...info.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    await signIn(other, organizer, baseURL!);
    const clearing = await other.newPage();
    watchPageErrors(clearing, errors, "the desk that clears it");
    await clearing.goto("/entry");
    const clear = clearing.getByRole("main").getByRole("button", { name: "Clear", exact: true });
    await expect(clear).toBeEnabled({ timeout: 30_000 });
    await live(clear, "Clear on Score entry");
    await clear.click();
    await pressedAndAnswered(clearing, clearing.getByRole("button", { name: "Clear the match", exact: true }));
    await expect.poll(club, { timeout: 30_000, message: "CONTROL: Clear did not empty the match" }).toBe(NOTHING);

    // The 3rd by mistake. The club refuses the hole: it went over a match this page had not seen.
    const third = main.getByRole("button", { name: "Hole 3 to Zz Ailsa", exact: true });
    await expect(main.getByText(noCard), "CONTROL: the page has drawn the match again by itself, so it no longer shows the old result").toBeVisible();
    await live(third, "the 3rd on Score entry");
    await pressedAndAnswered(page, third);
    await expect(main.getByText(/this screen had hole 3: Zz Ailsa\./), "the hole that was refused is off the page, and nothing says so").toBeVisible();
    await expect(third, "a hole the club refused is still drawn").toHaveAttribute("aria-pressed", "false");

    expect(await club(), "the result the other desk cleared is on the match again, and nobody pressed Apply result").toBe(NOTHING);
    await expect(main.getByText(TAKEN_OFF), "the desk must be told, once, that the result was taken off the match").toHaveCount(1);
    await expect(main.getByText(`Not saved. ${TAKEN_OFF}`), "the hole was refused, so the sentence starts with Not saved.").toHaveCount(1);
    await expect(main.getByText(noCard), "the page still shows the result the other desk cleared").toHaveCount(0);
    await expect(main.getByRole("status").filter({ hasText: /\bSaved\b/ }), "Score entry says Saved beside the sentence").toHaveCount(0);
    await expect(main.getByRole("button", { name: "Save them now", exact: true }), "a button offers to send the old result").toHaveCount(0);

    for (const [desk, whose] of [[page, "the desk that still showed it"], [clearing, "the desk that cleared it"]] as const) {
      await desk.goto("/entry?again=1");
      await expect(desk.getByRole("main").getByText(/Holes won — .* 0 · .* 0/), `opened again, ${whose} does not draw a blank match`).toBeVisible({ timeout: 30_000 });
      await expect(desk.getByRole("main").getByText(noCard), `opened again, ${whose} still shows a result`).toHaveCount(0);
    }
    expect(await club(), "opening the pages again put the result back").toBe(NOTHING);

    // The match was played after all, and a person says so.
    const differently = main.getByRole("button", { name: /Enter it a different way/ });
    await live(differently, "Score entry, opened again");
    await differently.click();
    await main.getByRole("button", { name: /Final result only/ }).click();
    await main.getByPlaceholder("3&2").fill("3&2");
    await pressedAndAnswered(page, main.getByRole("button", { name: /Apply result/ }));
    await expect(main.getByRole("status").filter({ hasText: /\bSaved\b/ }), "the result was entered again after the Clear and Score entry does not say it is saved").not.toHaveCount(0);
    expect(await club(), "the result was entered again and it is not on the match").toBe(letters(WON));
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await other?.close().catch(() => {});
  }
});
