import { test, expect, closeAll } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";

/**
 * ONE ALARM PER SUSPENSION, SEEN FROM THE SECOND CONSOLE (B47 part 2, Rule 5.7).
 *
 * The TD suspends play in the office with "Lightning in the area". The starter's
 * console is a few seconds behind (it asks every 20 seconds), still showing
 * Suspend play, and the starter presses it with a reason of their own. Before
 * this, that stale press wiped the lightning instruction from the banner and the
 * public board, and rang every phone a second time. Now the first suspension
 * stands: its reason stays, and the starter is told on their own screen that
 * play was already suspended and nobody was alerted again. After a Resume, a new
 * Suspend is a new suspension and carries its own reason.
 *
 * WHAT IT CANNOT SEE: a push. A browser cannot observe whether a phone was
 * buzzed; `one-alarm-per-suspension.audit.test.ts` (A1 to A5) holds the push
 * count, the race and the log. This is the screens.
 *
 * Device B's `/api/console-play-status` is held until B has pressed, so its frame
 * cannot catch up first and turn the press into an ordinary one (a race that
 * would flake about one run in ten).
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string };
const ORGANIZER = join(process.cwd(), ".e2e", "organizer.json");
const REASON = "Lightning in the area";
const SECOND = "zz second reason";
const AGAIN = "zz storm is back";
const prisma = new PrismaClient();

/** The fixture is shared by every spec after this one: play is never left suspended, whatever happened above. */
async function playOn() {
  await prisma.event.update({ where: { id: data.eventId }, data: { playSuspendedAt: null, playSuspendedNote: "" } });
}

test.afterAll(async () => {
  await playOn();
  await prisma.$disconnect();
});

test("a second console that presses Suspend play after the first already did sees the first reason and is told nobody was alerted again", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  await playOn();
  const errors: string[] = [];
  const desk = { ...testInfo.project.use, baseURL, storageState: ORGANIZER, viewport: { width: 1280, height: 860 }, serviceWorkers: "block" as const };
  const a = await browser.newContext(desk);
  const b = await browser.newContext(desk);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  try {
    const office = await a.newPage();
    const starter = await b.newPage();
    watchPageErrors(office, errors, "device A");
    watchPageErrors(starter, errors, "device B");
    const banner = (p: typeof office) => p.getByRole("alert").filter({ hasText: "Play is suspended" });
    const already = (p: typeof office) => p.getByText("Play was already suspended");

    // B's frame is held until B has pressed: it must still believe play is on when it does.
    await b.route("**/api/console-play-status*", async (route) => {
      await held;
      await route.continue();
    });

    // ── A and B open the console with play on; B opens the confirm ───────────
    await office.goto(`/dashboard?bust=${Date.now()}`);
    await starter.goto(`/dashboard?bust=${Date.now()}`);
    await expect(office.getByRole("button", { name: "Suspend play", exact: true }), "device A has no Suspend play").toBeVisible({ timeout: 30_000 });
    await expect(starter.getByRole("button", { name: "Suspend play", exact: true }), "device B has no Suspend play").toBeVisible({ timeout: 30_000 });
    await expect(banner(starter), "CONTROL: B says play is suspended before anybody suspended it").toHaveCount(0);
    await starter.getByRole("button", { name: "Suspend play", exact: true }).click();
    await expect(starter.getByRole("button", { name: "Suspend play now" })).toBeVisible();

    // ── A suspends with the lightning reason ─────────────────────────────────
    await office.getByRole("button", { name: "Suspend play", exact: true }).click();
    await office.getByLabel("Reason (optional)").fill(REASON);
    await office.getByRole("button", { name: "Suspend play now" }).click();
    await expect(banner(office)).toBeVisible({ timeout: 20_000 });
    const first = await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { playSuspendedAt: true, playSuspendedNote: true } });
    expect(first.playSuspendedNote, "CONTROL: A's suspension did not stamp its reason").toBe(REASON);
    await expect(banner(starter), "CONTROL: B was told before it pressed, so the press below is not a stale one").toHaveCount(0);

    // ── B, still stale, presses Suspend play now with its own reason ─────────
    await starter.getByLabel("Reason (optional)").fill(SECOND);
    await starter.getByRole("button", { name: "Suspend play now" }).click();
    release();
    await expect(banner(starter), "B's banner never drew after its press").toBeVisible({ timeout: 20_000 });
    await expect(banner(starter), "B's banner shows B's reason, not the first suspension's").toContainText(REASON);
    await expect(banner(starter)).not.toContainText(SECOND);
    await expect(already(starter), "B was not told play was already suspended").toBeVisible();
    await expect(starter.getByText("not alerted again")).toBeVisible();
    await expect(banner(office), "A's banner lost the first reason").toContainText(REASON);
    await expect(already(office), "A, who started it, was told it was already suspended").toHaveCount(0);
    const after = await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { playSuspendedAt: true, playSuspendedNote: true } });
    expect(after.playSuspendedNote, "the repeat press overwrote the reason").toBe(REASON);
    expect(after.playSuspendedAt?.getTime(), "the repeat press moved the start of the suspension").toBe(first.playSuspendedAt?.getTime());

    // ── A resumes (both presses); B then suspends AGAIN: a new suspension ────
    await office.getByRole("button", { name: "Resume play", exact: true }).click();
    await office.getByRole("button", { name: "Resume play now" }).click();
    await expect(banner(office)).toHaveCount(0, { timeout: 20_000 });
    await expect(starter.getByRole("button", { name: "Suspend play", exact: true }), "B never caught up with the resume").toBeVisible({ timeout: 45_000 });
    await starter.getByRole("button", { name: "Suspend play", exact: true }).click();
    await starter.getByLabel("Reason (optional)").fill(AGAIN);
    await starter.getByRole("button", { name: "Suspend play now" }).click();
    await expect(banner(starter), "B's new suspension shows no banner").toBeVisible({ timeout: 20_000 });
    await expect(banner(starter), "B's new suspension does not carry B's own reason").toContainText(AGAIN);
    await expect(already(starter), "a new suspension after a resume was called a repeat").toHaveCount(0);
    expect(
      (await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { playSuspendedNote: true } })).playSuspendedNote,
    ).toBe(AGAIN);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    release();
    await playOn();
    await closeAll(a, b);
  }
});
