import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signInWith, sessionOf, dayIn } from "./rounds-fixture";
import { clubZoneFor } from "./club-zone";
import { watchPageErrors } from "./page-errors";

/**
 * AN ENTERED PLAYER'S /me SAYS SO WHEN THE ROUND'S TEE SHEET IS NOT OUT.
 *
 * One stroke round today, the player entered, nothing on their card. While the sheet is a draft the
 * screen carries one calm line, "Tee times aren't out yet." The controls: the same round once the sheet
 * is published shows the group and not the line; and a casual round (no tee sheet at all) never shows it.
 *
 * Fixtures: `zz-teenot` club, invented names, `@example.invalid`, dropped in a `finally`.
 */

const MARK = "zz-teenot";
// Each test makes its OWN club under its own mark, `zz-teenot-<project>-<tag>`: projects run side by side
// against one database, and `dropClub` deletes by prefix, so a shared mark would wipe a neighbour's club
// (and collide on the secretary's address). No tag is the start of another, so no drop reaches a neighbour.
const markFor = (project: string, tag: string) => `${MARK}-${project.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${tag}`;
const ZONE = clubZoneFor(undefined);
const LINE = "Tee times aren\u2019t out yet.";
const GROUP = "Group 1";
const TIME = "9:30 AM";

const marks: string[] = [];

async function build(mark: string, name: string, opts: { publish: boolean; casual?: boolean }) {
  marks.push(mark);
  await dropClub(mark);
  const club = await makeClub(mark);
  const made = await makeEvent(club, name, {
    status: "live",
    stages: [{ playedOn: dayIn(ZONE) }],
    players: 3,
    event: opts.casual ? { shape: "match" } : undefined,
  });
  const [round] = made.stages;
  const [me, other] = made.players;
  await prisma.stage.update({
    where: { id: round.id },
    data: {
      teeSheetPublished: opts.publish,
      teeSheet: JSON.stringify({
        savedAt: new Date().toISOString(),
        startType: "tee",
        groups: [{ name: GROUP, startHole: 1, time: TIME, playerIds: [me.id, other.id] }],
      }),
    },
  });
  const email = me.email!;
  const user = await prisma.user.create({
    data: { email, name: me.name, password: "x:unusable", emailVerifiedAt: new Date() },
  });
  await prisma.account.create({ data: { eventId: made.event.id, name: me.name, email, role: "player" } });
  return { eventId: made.event.id, session: sessionOf(user.id) };
}

test.afterEach(async () => {
  for (const mark of marks.splice(0)) await dropClub(mark);
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

async function open(browser: import("@playwright/test").Browser, baseURL: string, project: object, f: { eventId: string; session: string }, errors: string[]) {
  const context = await browser.newContext({ ...project, baseURL, serviceWorkers: "block" });
  await signInWith(context, baseURL, f.session, f.eventId);
  const page = await context.newPage();
  watchPageErrors(page, errors, "player");
  await page.goto(`/me?bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1 }), "the page has not drawn").toBeVisible({ timeout: 30_000 });
  return { context, page };
}

test("an entered player with no published sheet is told tee times are not out", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const f = await build(markFor(testInfo.project.name, "draft"), "Draft Sheet", { publish: false });
  const errors: string[] = [];
  const { context, page } = await open(browser, baseURL!, testInfo.project.use, f, errors);
  try {
    const row = await prisma.stage.findFirst({ where: { eventId: f.eventId }, select: { teeSheetPublished: true } });
    expect(row?.teeSheetPublished, "the sheet was published, so the line proves nothing").toBe(false);
    await expect(page.getByText(LINE, { exact: true }), "the calm line is not on /me").toBeVisible();
    await expect(page.getByText(`${GROUP} \u00b7 ${TIME}`, { exact: true })).toHaveCount(0);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await context.close();
  }
});

test("control: a published sheet shows the group and not the line", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const f = await build(markFor(testInfo.project.name, "published"), "Published Sheet", { publish: true });
  const errors: string[] = [];
  const { context, page } = await open(browser, baseURL!, testInfo.project.use, f, errors);
  try {
    await expect(page.getByText(`${GROUP} \u00b7 ${TIME}`, { exact: true }), "the group is not shown").toBeVisible();
    await expect(page.getByText(LINE, { exact: true })).toHaveCount(0);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await context.close();
  }
});

test("control: a casual round has no tee sheet and so no line", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const f = await build(markFor(testInfo.project.name, "casual"), "Casual Round", { publish: false, casual: true });
  const errors: string[] = [];
  const { context, page } = await open(browser, baseURL!, testInfo.project.use, f, errors);
  try {
    const ev = await prisma.event.findUnique({ where: { id: f.eventId }, select: { shape: true } });
    expect(ev?.shape, "the control is not a casual round").toBe("match");
    await expect(page.getByText(LINE, { exact: true })).toHaveCount(0);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await context.close();
  }
});
