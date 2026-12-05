import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signInWith, sessionOf, dayIn, type Club } from "./rounds-fixture";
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
// The club's players share one address across its events and a user is unique on it, so every test
// makes its own address (per test AND per Playwright project) and drops its own user.
const madeUsers: string[] = [];
const ZONE = clubZoneFor(undefined);
const LINE = "Tee times aren\u2019t out yet.";
const GROUP = "Group 1";
const TIME = "9:30 AM";

let club: Club;

async function build(name: string, tag: string, project: string, opts: { publish: boolean; casual?: boolean }) {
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
  const slug = project.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  const email = `${MARK}-${slug}-${tag}-${Date.now()}@example.invalid`;
  await prisma.player.update({ where: { id: me.id }, data: { email } });
  const user = await prisma.user.create({
    data: { email, name: me.name, password: "x:unusable", emailVerifiedAt: new Date() },
  });
  madeUsers.push(user.id);
  await prisma.account.create({ data: { eventId: made.event.id, name: me.name, email, role: "player" } });
  return { eventId: made.event.id, session: sessionOf(user.id) };
}

test.beforeAll(async () => {
  await dropClub(MARK);
  club = await makeClub(MARK);
});

test.afterEach(async () => {
  const ids = madeUsers.splice(0);
  if (ids.length) await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

test.afterAll(async () => {
  try {
    await dropClub(MARK);
  } finally {
    await prisma.$disconnect();
  }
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
  const f = await build("Draft Sheet", "draft", testInfo.project.name, { publish: false });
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
  const f = await build("Published Sheet", "published", testInfo.project.name, { publish: true });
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
  const f = await build("Casual Round", "casual", testInfo.project.name, { publish: false, casual: true });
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
