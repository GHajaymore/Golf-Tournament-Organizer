import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { live } from "./live";
import { overflowing } from "./overflow";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { NOT_YET_SEEN_MS } from "../src/lib/domain/page-presses";

/**
 * A MATCH IS CONFIRMED WHEN IT IS OVER, AND A CONFIRMATION IS NOT TAKEN OFF UNASKED (Golf Product Lead, 27 Dec 2026).
 *
 *   not over      Zz Ailsa v Zz Edda has never been touched, and Score entry still offers Confirm result on it. The
 *                 organizer presses it and is refused where the press was, with the way out; Zz Ailsa presses it on her
 *                 own Score entry and is refused in the first sentence. Nothing is signed either time.
 *   two desks     the match was won 2&1 (Zz Ailsa won 1 and 2, the rest halved, all eighteen marked), waiting. Desk 1 has it
 *                 open; desk 2 (Zz Cat) confirms it; desk 1 gives hole 7 to Zz Edda. Nothing is written: a box names Zz
 *                 Cat, the result and the hole. Keep the confirmed result: the club still holds the halved 7th, Confirmed.
 *                 Desk 1 now shows Confirmed, so the same tap is not asked about: it goes in, the match waits again, and
 *                 Recent changes says so. Desk 2 confirms the 1 up; desk 1, which has not seen that, gives hole 8 and
 *                 is asked again; Change it puts it in, and Recent changes has the line.
 *
 * By hand: 2 up after sixteen can still be halved; 2 up after seventeen cannot, so it is over there, 2&1; hole 7 to Edda leaves 1 up; hole 8 to Edda leaves it all square. All three are over.
 *
 * Its own club, tournament and people, deleted afterwards; saves block the service worker. Memory: two contexts, one page
 * each. The box is measured for width on every project, so on the phone and the small phone too. WHAT IT CANNOT SEE: a match
 * 2 up after 11 (Score entry draws no Confirm result for it; the action is pressed on real rows in
 * `a-match-is-confirmed-when-it-is-over.audit.test.ts`), a Final result entered over a confirmation, and a save held back
 * by the signal.
 */

test.describe.configure({ mode: "serial" });

const prisma = new PrismaClient();
const MARK = "zz-confirm-over";
const ids = { org: "", event: "", stage: "", match: "", users: [] as string[] };
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
const cookies = { organizer: "", cat: "", ailsa: "" };
/** Read from the round the fixture made, never assumed. */
let roundHoles = 0;

const NOT_FINISHED = "This match isn't finished yet, so there's no result to confirm.";
const THE_WAY_OUT = "If it ended early, record the concession or enter the final result first.";

test.beforeAll(async ({}, testInfo) => {
  const key = `${MARK}-${testInfo.project.name}-${testInfo.workerIndex}-${Date.now()}`;
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Winter Matchplay`,
      status: "live",
      format: "match",
      dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: key,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      scoreApproval: "players",
    },
  });
  ids.event = event.id;
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const [ailsa, edda] = await Promise.all(
    ["Zz Ailsa", "Zz Edda"].map((name, i) =>
      prisma.player.create({
        data: { eventId: event.id, groupId: group.id, name, email: `${key}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
      }),
    ),
  );
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 18 },
  });
  ids.stage = stage.id;
  roundHoles = stage.holes;
  // No card at all, as the draw leaves a match nobody has touched.
  ids.match = (await prisma.match.create({ data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: ailsa.id, playerBId: edda.id } })).id;
  const person = async (email: string, name: string, role: string) => {
    const user = await prisma.user.create({ data: { email, name, password: "x:unusable", emailVerifiedAt: new Date() } });
    ids.users.push(user.id);
    await prisma.account.create({ data: { eventId: event.id, email, name, role } });
    return sign(signedInNow(user.id));
  };
  cookies.organizer = await person(`${key}-organizer@example.invalid`, "Zz Organizer", "admin");
  cookies.cat = await person(`${key}-cat@example.invalid`, "Zz Cat", "admin");
  cookies.ailsa = await person(ailsa.email, "Zz Ailsa", "player");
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

async function signIn(page: Page, baseURL: string, session: string) {
  await page.context().addCookies([
    { name: "ng_session", value: session, url: baseURL },
    { name: "ng_active_event", value: sign(ids.event), url: baseURL },
  ]);
}

const entryUrl = () => `/entry?round=${encodeURIComponent(ids.stage)}&bust=${Date.now()}`;
const stored = async () => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true, scoreStatus: true, confirmedBy: true } });
  return { holes: (JSON.parse(m.holes) as (string | null)[]).map((h) => h ?? ".").join(""), status: m.scoreStatus, by: m.confirmedBy };
};
const recorded = async () =>
  (await prisma.auditLog.findMany({ where: { eventId: ids.event, action: "match.confirmation-off" }, orderBy: { createdAt: "asc" } })).map((l) => l.detail);
const offLine = (what: string) => `Zz Ailsa v Zz Edda: ${what} changed by Zz Organizer. The match was confirmed by Zz Cat and has to be confirmed again.`;

/** Score entry, loaded and live, with Confirm result offered on the one match of the round. */
async function confirmButton(page: Page, who: string) {
  await page.goto(entryUrl());
  const button = page.getByRole("button", { name: "Confirm result" });
  await expect(button, `${who}'s Score entry does not offer Confirm result`).toBeVisible({ timeout: 30_000 });
  await live(button, `${who}'s Confirm result`);
  return button;
}

test("a match nobody has played cannot be confirmed, at the desk or by its player", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const open = () => browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  const [desk, hers] = [await open(), await open()];
  try {
    await test.step("the organizer presses Confirm result and is told why not, with the way out", async () => {
      const p = await desk.newPage();
      watchPageErrors(p, errors, "the organizer");
      await signIn(p, baseURL!, cookies.organizer);
      await (await confirmButton(p, "the organizer")).click();
      const main = p.locator("main");
      await expect(main, `[${testInfo.project.name}] the desk was not refused in the ruling's words`).toContainText(NOT_FINISHED, { timeout: 20_000 });
      await expect(main, `[${testInfo.project.name}] the desk was not told the way out`).toContainText(THE_WAY_OUT);
      expect((await stored()).status, "an unplayed match was signed off").toBe("pending");
    });

    await test.step("Zz Ailsa presses it on her own match and is told the same, without the desk's way out", async () => {
      const p = await hers.newPage();
      watchPageErrors(p, errors, "Zz Ailsa");
      await signIn(p, baseURL!, cookies.ailsa);
      await (await confirmButton(p, "Zz Ailsa")).click();
      const main = p.locator("main");
      await expect(main, `[${testInfo.project.name}] the player was not refused in the ruling's words`).toContainText(NOT_FINISHED, { timeout: 20_000 });
      await expect(main, "a player was told what only the desk can do").not.toContainText(THE_WAY_OUT);
      expect((await stored()).status, "an unplayed match was signed by a player").toBe("pending");
    });
    expect(errors).toEqual([]);
  } finally {
    await desk.close();
    await hers.close();
  }
});

test("a desk that had not seen a confirmation is asked before its hole takes it off", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const at = `[${testInfo.project.name}]`;
  // Zz Ailsa won the 1st and 2nd and the rest were halved: over on the 17th, 2&1, and the 18th marked too. Waiting to be confirmed.
  expect(roundHoles).toBe(18);
  const twoUp = "AA" + "H".repeat(roundHoles - 2);
  await prisma.match.update({
    where: { id: ids.match },
    data: { holes: JSON.stringify(twoUp.split("")), resultOnly: "", scoreStatus: "pending", scoredAt: new Date(), confirmedById: null, confirmedBy: "" },
  });
  await prisma.auditLog.deleteMany({ where: { eventId: ids.event } });

  const open = () => browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  const [one, two] = [await open(), await open()];
  try {
    const desk1 = await one.newPage();
    const desk2 = await two.newPage();
    watchPageErrors(desk1, errors, "desk 1");
    watchPageErrors(desk2, errors, "desk 2");
    await signIn(desk1, baseURL!, cookies.organizer);
    await signIn(desk2, baseURL!, cookies.cat);
    const box = desk1.getByRole("alertdialog", { name: "A confirmed match" });
    const tag = (words: string) => desk1.locator(".tag", { hasText: new RegExp(`^${words}$`) }).first();
    const give = (hole: number) => desk1.getByRole("button", { name: `Hole ${hole} to Zz Edda`, exact: true }).click();
    const cat = async () => {
      await (await confirmButton(desk2, "desk 2")).click();
      await expect.poll(stored, { timeout: 20_000, message: `${at} desk 2's confirmation did not land` }).toMatchObject({ status: "confirmed", by: "Zz Cat" });
    };

    await test.step("desk 1 opens the match while it waits; desk 2 confirms it", async () => {
      await confirmButton(desk1, "desk 1");
      await cat();
    });

    await test.step("desk 1 gives hole 7 to Zz Edda: nothing is written, and the box names who, the result and the hole", async () => {
      await give(7);
      await expect(box, `${at} desk 1 was not asked`).toBeVisible({ timeout: 20_000 });
      await expect(box).toContainText("Zz Ailsa v Zz Edda");
      await expect(box).toContainText(/This match was confirmed by Zz Cat after you opened it\. The result: Zz Ailsa won 2&1\. Nothing was saved\./i);
      await expect(box).toContainText("Hole 7. Confirmed: Halved. Entered here: Zz Edda won.");
      await expect(box).toContainText("Changing it takes the confirmation off, and the match has to be confirmed again. Change it?");
      expect(await stored(), "the hole went over a confirmation nobody at this desk had seen").toEqual({ holes: twoUp, status: "confirmed", by: "Zz Cat" });
      expect(await overflowing(desk1), `${at} the box runs off the screen`).toEqual([]);
    });

    await test.step("Keep the confirmed result: the box goes, and the club holds what it held, Confirmed", async () => {
      await box.getByRole("button", { name: "Keep the confirmed result", exact: true }).click();
      await expect(box).toHaveCount(0, { timeout: 20_000 });
      await expect(tag("Confirmed"), `${at} desk 1 does not show the match as Confirmed after keeping it`).toBeVisible({ timeout: 20_000 });
      // Asked and answered: a not-saved line after that reads as a fault still to be dealt with (Golf Product Lead, 28 Dec 2026).
      await expect(desk1.locator("main"), `${at} a not-saved line is left after Keep the confirmed result`).not.toContainText("Nothing was saved");
      expect(await stored()).toEqual({ holes: twoUp, status: "confirmed", by: "Zz Cat" });
      expect(await recorded(), "nothing changed, and something was recorded").toEqual([]);
    });

    const oneUp = "AAHHHHB" + "H".repeat(roundHoles - 7);
    await test.step("desk 1 now shows Confirmed, so the same hole is not asked about: it goes in and is on the record", async () => {
      // Keep has just drawn hole 7 halved again. A tap in its first half second is one nobody can have made having read it,
      // and is refused as such (`page-presses.ts`), so this reads it first, as the person does.
      await desk1.waitForTimeout(NOT_YET_SEEN_MS * 2);
      await give(7);
      await expect.poll(stored, { timeout: 20_000, message: `${at} the hole did not go in from a desk that shows Confirmed` }).toEqual({ holes: oneUp, status: "pending", by: "" });
      await expect(box, "a desk that had seen the confirmation was asked").toHaveCount(0);
      await expect(tag("Confirmed"), `${at} desk 1 still says Confirmed over a match that waits again`).toHaveCount(0, { timeout: 20_000 });
      // The line is written just after the hole, so it is waited for as the hole is.
      await expect.poll(recorded, { timeout: 20_000, message: `${at} hole 7 took a confirmation off and left no line` }).toEqual([offLine("hole 7")]);
    });

    const square = "AAHHHHBB" + "H".repeat(roundHoles - 8);
    await test.step("desk 2 confirms the 1 up; desk 1 gives hole 8, is asked again, and changes it", async () => {
      await cat();
      await give(8);
      await expect(box, `${at} desk 1 was not asked about the second confirmation`).toBeVisible({ timeout: 20_000 });
      await expect(box).toContainText("Hole 8. Confirmed: Halved. Entered here: Zz Edda won.");
      expect(await stored()).toEqual({ holes: oneUp, status: "confirmed", by: "Zz Cat" });
      await box.getByRole("button", { name: "Change it", exact: true }).click();
      await expect(box).toHaveCount(0, { timeout: 20_000 });
      await expect.poll(stored, { timeout: 20_000, message: `${at} Change it did not put the hole in` }).toEqual({ holes: square, status: "pending", by: "" });
      await expect.poll(recorded, { timeout: 20_000, message: `${at} hole 8 took a confirmation off and left no line` }).toEqual([offLine("hole 7"), offLine("hole 8")]);
    });

    await test.step("Recent changes has a line for each", async () => {
      await desk1.goto(`/reports?bust=${Date.now()}`);
      const main = desk1.locator("main");
      await expect(main, `${at} Recent changes does not say hole 8 took a confirmation off`).toContainText(offLine("hole 8"), { timeout: 30_000 });
      await expect(main).toContainText(offLine("hole 7"));
    });
    expect(errors).toEqual([]);
  } finally {
    await one.close();
    await two.close();
  }
});
