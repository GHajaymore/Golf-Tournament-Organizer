import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { overflowing } from "./overflow";

/**
 * AN ENTRY LIST SAYS MEMBER OR GUEST, AND THE ORGANIZER CHECKS IT FIRST (the no-email player
 * identity, PR 1; Ajay's CSV default, 2026-11-07).
 *
 * The organizer imports a list of six on Entries. `previewCsvSignups` shows each row before
 * anything is entered ("Check the list"), with Ajay's default and its Check flags:
 *
 *   row                                  default   flag
 *   Ann: an email                        Member    —
 *   Ben: no email, a handicap ID         Member    "No email, but has a handicap ID"
 *   Cleo: no email, named on the roster  Member    "Same name as a member on your roster"
 *   Dev: no email, nothing else          Guest     —
 *   Eve: the file says guest             Guest     —
 *   Fay: the file says member            Member    —
 *
 * The organizer switches two rows (Ben → guest, Dev → member) and imports; `importCsvSignups`
 * stores each standing as switched, and the field shows the tags. Break `defaultStanding` and the
 * preview's first assertions go red. The file's Tee column is kept as what was asked for (E2); this
 * tournament's course is only words ("Home"), so Check the list says, before Import, that the column
 * moves nobody, and nobody is put on a set.
 *
 * THE SECOND TEST is the same desk on a tournament that HAS its course (Golf Product Lead ruling,
 * 22 Dec 2026): the secretary's file is the organizer moving players one by one. Check the list shows
 * each row's tees by the set's stored name and names a set the course doesn't have; Import (no extra
 * press) puts each player on the tees the file names, and the Tees box on Entries then reads them.
 *
 * Its own club and tournaments (`zz-guest1`); the roster member Cleo and the course are made here. Deleted after.
 */

const prisma = new PrismaClient();
const MARK = "zz-guest1";
const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { organizer: { session: string } };
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;
test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });

const ids = { org: "", event: "", withCourse: "", white: "", yellow: "" };
const n = (who: string) => `${MARK} ${who}`;
/** The ruling's words, with a straight or a curly quote either way. */
const said = (words: string) =>
  new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['\u2019]").replace(/"/g, '["\u201C\u201D]'));
const NO_COURSE_YET = "No course with tees is chosen yet, so the Tee column moves nobody. Choose the course on Event details first, then import this file.";
const OWN_LINE = "The Tee column puts each player on the tees it names. A blank leaves them on the tees they would play anyway.";
const PURPLE = `No tees called "Purple" on this tournament's course. They play the tees they would anyway; set theirs on Entries.`;
const ON_THE_FILES_TEES = /on the tees the file names/;

const CSV = [
  "name,email,handicap,handicap id,member or guest,tee",
  `${n("Ann Email")},${MARK}-ann@example.invalid,10.2,,,White`,
  `${n("Ben Id")},,12,1234567,,`,
  `${n("Cleo Roster")},,8,,,`,
  `${n("Dev Nothing")},,20,,,`,
  `${n("Eve Written")},,5,,guest,Red`,
  `${n("Fay Written")},,7,,member,`,
].join("\n");

// The second tournament's file: a set typed in lower case, a set the course doesn't have, and a blank.
const TEES_CSV = [
  "name,email,handicap,tee",
  `${n("Ann Tees")},${MARK}-ann-tees@example.invalid,12.0,white`,
  `${n("Pat Purple")},${MARK}-pat-purple@example.invalid,14,Purple`,
  `${n("Bea Blank")},${MARK}-bea-blank@example.invalid,18,`,
].join("\n");
/** An ordinary par-72 card in hole order, as a club would save it. */
const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 5];
const STROKE_INDEX = [7, 3, 15, 1, 11, 5, 17, 13, 9, 8, 4, 16, 2, 12, 6, 18, 14, 10];

test.beforeAll(async () => {
  const admin = { userId: data.organizer.session.split("~")[0] };
  await prisma.user.findUniqueOrThrow({ where: { id: admin.userId }, select: { id: true } });
  const org = await prisma.organization.create({ data: { name: `${MARK} import club ${Date.now()}`, kind: "club" } });
  ids.org = org.id;
  await prisma.subscription.create({ data: { organizationId: org.id, plan: "free" } });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: admin.userId, role: "admin" } });
  // A member on the club's roster with no email: the third row's name matches them.
  await prisma.member.create({ data: { organizationId: org.id, name: n("Cleo Roster"), handicap: 8 } });
  const token = `${MARK}-import-${Date.now()}`;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Spring Mixed`,
      status: "draft",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${token}-share`,
      registrationToken: token,
    },
  });
  ids.event = event.id;

  // The second tournament has its course, rated sets, and the organizer deciding player by player ("own").
  const links = await prisma.course.create({
    data: {
      organizationId: org.id,
      name: `${MARK} links`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(PARS.map((p) => (p === 3 ? 165 : p === 4 ? 385 : 515))),
      strokeIndex: JSON.stringify(STROKE_INDEX),
    },
  });
  ids.white = (await prisma.tee.create({ data: { courseId: links.id, name: "White", gender: "any", courseRating: 71.0, slopeRating: 131, par: 72, position: 0 } })).id;
  ids.yellow = (await prisma.tee.create({ data: { courseId: links.id, name: "Yellow", gender: "any", courseRating: 68.0, slopeRating: 118, par: 72, position: 1 } })).id;
  const withCourse = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Seniors Mixed`,
      status: "draft",
      format: "stroke",
      dates: "",
      course: `${MARK} links`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${token}-tees-share`,
      registrationToken: `${token}-tees`,
      courseId: links.id,
      // The tournament's set is Yellow, so a player the file puts on White is not on it by default.
      defaultTeeId: ids.yellow,
      teePolicy: "own",
    },
  });
  ids.withCourse = withCourse.id;
  await prisma.eventCourse.create({ data: { eventId: withCourse.id, courseId: links.id } });
});

test.afterAll(async () => {
  try {
    if (ids.withCourse) await prisma.event.deleteMany({ where: { id: ids.withCourse } });
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.org) {
      await prisma.organizationMember.deleteMany({ where: { organizationId: ids.org } });
      await prisma.subscription.deleteMany({ where: { organizationId: ids.org } });
      // The roster rows (Cleo, and those the import made) go with the club.
      await prisma.organization.deleteMany({ where: { id: ids.org } });
    }
  } finally {
    await prisma.$disconnect();
  }
});

test("a mixed list is checked, two rows are switched, and the import stores each standing", async ({ page, context, baseURL }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "organizer");
  await context.addCookies([{ name: "ng_active_event", value: sign(ids.event), url: baseURL! }]);
  // The fixture's facts, read: an empty field and Cleo on the roster with no email.
  expect(await prisma.player.count({ where: { eventId: ids.event } })).toBe(0);
  expect((await prisma.member.findFirstOrThrow({ where: { organizationId: ids.org, name: n("Cleo Roster") } })).email).toBe("");

  await page.goto(`/registration?bust=${Date.now()}`);
  await expect(page.getByRole("button", { name: "Download template" })).toBeVisible({ timeout: 20_000 });
  // The hint beside the import, and on Add above it.
  await expect(page.getByTestId("standing-hint")).toHaveCount(2);

  await page.locator('input[type="file"][accept*="csv"]').setInputFiles({
    name: `${MARK}-list.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(CSV, "utf8"),
  });
  const preview = page.getByTestId("csv-preview");
  await expect(preview.getByText("Check the list")).toBeVisible({ timeout: 20_000 });
  // Nothing is entered by looking.
  expect(await prisma.player.count({ where: { eventId: ids.event } })).toBe(0);
  // The file has a Tee column and this tournament has no course with tees yet: said before Import, not after.
  await expect(preview).toContainText(said(NO_COURSE_YET));

  const row = (who: string) => preview.locator("tr", { hasText: n(who) });
  const standingOf = (who: string) => row(who).locator("[data-standing]");
  // Ajay's default, row by row.
  await expect(standingOf("Ann Email")).toHaveAttribute("data-standing", "member");
  await expect(standingOf("Ben Id")).toHaveAttribute("data-standing", "member");
  await expect(row("Ben Id")).toContainText("Check: No email, but has a handicap ID");
  await expect(standingOf("Cleo Roster")).toHaveAttribute("data-standing", "member");
  await expect(row("Cleo Roster")).toContainText("Check: Same name as a member on your roster");
  await expect(standingOf("Dev Nothing")).toHaveAttribute("data-standing", "guest");
  await expect(standingOf("Eve Written")).toHaveAttribute("data-standing", "guest");
  await expect(standingOf("Fay Written")).toHaveAttribute("data-standing", "member");
  await expect(preview.getByRole("status")).toHaveText("4 members (2 to check), 2 guests.");
  // The handicap ID is shown masked: enough to recognise.
  await expect(row("Ben Id")).toContainText("•••4567");

  // The organizer switches two rows.
  await row("Ben Id").getByRole("button", { name: /^Make guest/ }).click();
  await row("Dev Nothing").getByRole("button", { name: /^Make member/ }).click();
  await expect(standingOf("Ben Id")).toHaveAttribute("data-standing", "guest");
  await expect(standingOf("Dev Nothing")).toHaveAttribute("data-standing", "member");
  await expect(preview.getByRole("status")).toHaveText("4 members (1 to check), 2 guests.");

  await preview.getByRole("button", { name: "Import 6 players" }).click();
  const stored = async () =>
    Object.fromEntries(
      (await prisma.player.findMany({ where: { eventId: ids.event }, select: { name: true, standing: true } })).map((p) => [p.name, p.standing]),
    );
  await expect.poll(stored, { timeout: 20_000, message: "the import did not store the standings as checked" }).toEqual({
    [n("Ann Email")]: "member",
    [n("Ben Id")]: "guest",
    [n("Cleo Roster")]: "member",
    [n("Dev Nothing")]: "member",
    [n("Eve Written")]: "guest",
    [n("Fay Written")]: "member",
  });
  // The handicap ID column, under its new heading, is kept on the entry.
  expect((await prisma.player.findFirstOrThrow({ where: { eventId: ids.event, name: n("Ben Id") } })).ghin).toBe("1234567");
  // The tee each row asked for, and no set of tees given to anybody.
  const tees = await prisma.player.findMany({ where: { eventId: ids.event }, select: { name: true, preferredTee: true, teeId: true } });
  expect(Object.fromEntries(tees.map((p) => [p.name, p.preferredTee]))).toEqual({
    [n("Ann Email")]: "White",
    [n("Ben Id")]: "",
    [n("Cleo Roster")]: "",
    [n("Dev Nothing")]: "",
    [n("Eve Written")]: "Red",
    [n("Fay Written")]: "",
  });
  expect(tees.filter((p) => p.teeId !== null)).toEqual([]);
  // A guest's entry holds no email; a member's keeps theirs.
  expect((await prisma.player.findFirstOrThrow({ where: { eventId: ids.event, name: n("Ann Email") } })).email).toBe(`${MARK}-ann@example.invalid`);

  await expect(preview).toHaveCount(0);
  await expect(page.getByText(/Imported 6 \(4 members, 2 guests\)/)).toBeVisible({ timeout: 15_000 });
  // Nobody was put on tees, so the result's line says nothing of the file's tees.
  await expect(page.getByRole("status").filter({ hasText: /Imported 6 \(4 members, 2 guests\)/ })).not.toContainText(ON_THE_FILES_TEES);
  const fieldRow = (who: string) => page.getByRole("row", { name: new RegExp(n(who)) });
  await expect(fieldRow("Eve Written").locator('[data-standing="guest"]')).toHaveText("Guest", { timeout: 15_000 });
  await expect(fieldRow("Fay Written").locator('[data-standing="member"]')).toHaveText("Member");
  await expect(fieldRow("Fay Written").getByText("No email yet")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the secretary's Tee column is shown on Check the list, and Import puts each player on the tees it names", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "organizer");
  await context.addCookies([{ name: "ng_active_event", value: sign(ids.withCourse), url: baseURL! }]);
  // The fixture's facts, read: an empty field, on a course with White and Yellow, the tournament's set Yellow.
  expect(await prisma.player.count({ where: { eventId: ids.withCourse } })).toBe(0);
  expect((await prisma.event.findUniqueOrThrow({ where: { id: ids.withCourse }, select: { teePolicy: true, defaultTeeId: true } }))).toEqual({
    teePolicy: "own",
    defaultTeeId: ids.yellow,
  });

  await page.goto(`/registration?bust=${Date.now()}`);
  await expect(page.getByRole("button", { name: "Download template" })).toBeVisible({ timeout: 20_000 });
  await page.locator('input[type="file"][accept*="csv"]').setInputFiles({
    name: `${MARK}-tees.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(TEES_CSV, "utf8"),
  });
  const preview = page.getByTestId("csv-preview");
  await expect(preview.getByText("Check the list")).toBeVisible({ timeout: 20_000 });
  expect(await prisma.player.count({ where: { eventId: ids.withCourse } }), "looking entered somebody").toBe(0);

  // Before Import: the line above the rows, each row's tees by the set's stored name, and the set the course doesn't have.
  await expect(preview).toContainText(said(OWN_LINE));
  const row = (who: string) => preview.locator("tr", { hasText: n(who) });
  // "white" in the file; "White" on the row (case-sensitive): the set it will be, not the cell as typed.
  await expect(row("Ann Tees")).toContainText("White");
  await expect(row("Pat Purple")).toContainText(said(PURPLE));
  await expect(row("Bea Blank")).toBeVisible();
  await expect(row("Bea Blank")).not.toContainText(/tees called/);
  await expect(preview).not.toContainText(said(NO_COURSE_YET));
  if (testInfo.project.name === "small-phone") {
    // The tees shown on Check the list fit at 320px: nothing runs past the edge outside the table's own scroll.
    expect(await overflowing(page), "Check the list runs past the edge at 320px").toEqual([]);
  }

  // Import is the one press: no extra step for the tees.
  await preview.getByRole("button", { name: "Import 3 players" }).click();
  const stored = async () =>
    Object.fromEntries(
      (await prisma.player.findMany({ where: { eventId: ids.withCourse }, select: { name: true, teeId: true } })).map((p) => [p.name, p.teeId]),
    );
  await expect.poll(stored, { timeout: 20_000, message: "the import did not put each player on the tees the file names" }).toEqual({
    [n("Ann Tees")]: ids.white,
    [n("Pat Purple")]: null,
    [n("Bea Blank")]: null,
  });
  // Pat is entered, with what the file asked kept on the entry.
  expect((await prisma.player.findFirstOrThrow({ where: { eventId: ids.withCourse, name: n("Pat Purple") } })).preferredTee).toBe("Purple");

  await expect(preview).toHaveCount(0);
  const main = page.getByRole("main");
  const result = main.getByRole("status").filter({ hasText: /Imported 3 \(3 members, 0 guests\)/ });
  await expect(result).toBeVisible({ timeout: 15_000 });
  await expect(result).toContainText(/\b1 (are|is) on the tees the file names\./);

  // One answer: the Tees box on Entries reads the set Check the list showed.
  const box = main.getByRole("combobox", { name: `Tees for ${n("Ann Tees")}`, exact: true });
  await expect(box).toHaveValue(ids.white, { timeout: 15_000 });
  await expect(box.locator("option:checked")).toHaveText("White");
  // Pat and Bea have no tees of their own: they play the tournament's.
  await expect(main.getByRole("combobox", { name: `Tees for ${n("Pat Purple")}`, exact: true })).toHaveValue("");
  await expect(main.getByRole("combobox", { name: `Tees for ${n("Bea Blank")}`, exact: true })).toHaveValue("");
  expect(errors).toEqual([]);
});
