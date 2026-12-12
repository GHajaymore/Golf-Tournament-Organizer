import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";

/**
 * A MATCH SENT OFF THE 10TH IS WON WHERE ITS PLAYERS FINISH IT: THE 5TH GREEN (12 Dec 2026). Rule 3.2a(3).
 *
 * The round's saved tee sheet is a shotgun and sends Zz Ailsa v Zz Edda off the 10th. Ailsa keeps it on her own phone,
 * hole by hole in the order they walk it. By hand:
 *   10 to 14 to Ailsa, 15 to 18 and 1 to 4 halved   five up, thirteen played, five to play: dormie 5, not over
 *   5 halved                                         five up, four to play: 5&4
 * The card opens on the 10th, goes from the 18th to the 1st, and never asks for a hole they have not reached. Then the
 * secretary finds the same 5&4 waiting on Score entry and signs it off. Read from hole 1 it was still being played.
 *
 * Its own club, tournament and people, deleted afterwards; saves block the service worker. Memory: two contexts, one page
 * each. WHAT IT CANNOT SEE: the sheet being drawn (it is written as a row), and the same card by round code, whose save
 * is another action.
 */

const prisma = new PrismaClient();
const MARK = "zz-off-the-tenth";
const ids = { org: "", event: "", stage: "", match: "", users: [] as string[] };
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
const cookies = { organizer: "", ailsa: "" };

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
    data: {
      eventId: event.id,
      position: 0,
      type: "Round Robin",
      format: "Match Play",
      scoringBasis: "gross",
      holes: 18,
      teeSheetPublished: true,
      teeSheet: JSON.stringify({
        savedAt: new Date().toISOString(),
        startType: "shotgun",
        groups: [{ name: "Group 1", startHole: 10, time: "9:00 AM", playerIds: [ailsa.id, edda.id] }],
      }),
    },
  });
  ids.stage = stage.id;
  ids.match = (
    await prisma.match.create({
      data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: ailsa.id, playerBId: edda.id, holes: JSON.stringify(new Array(18).fill(null)) },
    })
  ).id;
  const person = async (email: string, name: string, role: string) => {
    const user = await prisma.user.create({ data: { email, name, password: "x:unusable" } });
    ids.users.push(user.id);
    await prisma.account.create({ data: { eventId: event.id, email, name, role } });
    return sign(signedInNow(user.id));
  };
  cookies.organizer = await person(`${key}-organizer@example.invalid`, "Zz Organizer", "admin");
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

const stored = async () => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true, scoredAt: true, scoreStatus: true } });
  return { holes: (JSON.parse(m.holes) as (string | null)[]).map((h) => h ?? ".").join(""), over: m.scoredAt !== null, status: m.scoreStatus };
};

test("a match off the 10th in a shotgun is over at 5&4 on the 5th, on the player's phone and on the secretary's screen", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const open = () => browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  const [hers, desk] = [await open(), await open()];
  try {
    await test.step("Ailsa keeps it from the 10th, in the order they play", async () => {
      const p = await hers.newPage();
      watchPageErrors(p, errors, "Ailsa");
      await signIn(p, baseURL!, cookies.ailsa);
      await p.goto(`/me/match?m=${encodeURIComponent(ids.match)}`);

      const halve = async (n: number) => {
        const hole = p.getByRole("group", { name: `Who won hole ${n}`, exact: true });
        await expect(hole, `the card is not on hole ${n}`).toBeVisible({ timeout: 20_000 });
        await hole.getByRole("button", { name: new RegExp(`^Hole ${n} halved`) }).click();
      };
      for (let n = 10; n <= 14; n += 1) {
        const hole = p.getByRole("group", { name: `Who won hole ${n}`, exact: true });
        await expect(hole, `the card is not on hole ${n}`).toBeVisible({ timeout: 20_000 });
        await hole.getByRole("button", { name: new RegExp(`^Hole ${n} to Zz Ailsa`) }).click();
      }
      for (const n of [15, 16, 17, 18, 1, 2, 3, 4]) await halve(n);

      // Five up with five to play: one hole short.
      await expect(p.getByText(/dormie 5/)).toBeVisible({ timeout: 10_000 });
      await expect(p.getByText(/No result yet on hole/), "the card asks for holes they have not reached").toHaveCount(0);
      await expect.poll(async () => (await stored()).holes, { timeout: 20_000, message: "thirteen holes did not land" }).toBe("HHHH....." + "AAAAAHHHH");
      expect((await stored()).over, "a match with five to play was stored as finished").toBe(false);

      await halve(5);
      await expect(p.getByText(/Match over: .*5&4\. Nothing more to enter\./)).toBeVisible({ timeout: 10_000 });
      await expect.poll(stored, { timeout: 20_000, message: "the won match was not stored as finished" }).toMatchObject({ holes: "HHHHH...." + "AAAAAHHHH", over: true });
    });

    await test.step("the secretary reads the same 5&4 and signs it off", async () => {
      const p = await desk.newPage();
      watchPageErrors(p, errors, "the secretary");
      await signIn(p, baseURL!, cookies.organizer);
      await p.goto(`/entry?round=${encodeURIComponent(ids.stage)}`);
      const row = p.getByRole("button", { name: /^Zz Ailsa v Zz Edda/ });
      await expect(row).toContainText("Awaiting approval", { timeout: 30_000 });
      const main = p.locator("main");
      await expect(main).toContainText(/Final\s*Zz A\.\s*5&4/);
      await expect(main).toContainText("14 played · 4 to play");
      await p.getByRole("button", { name: "Confirm result" }).click();
      await expect(row).not.toContainText("Awaiting approval", { timeout: 20_000 });
      await expect.poll(async () => (await stored()).status, { timeout: 15_000, message: "the result was not signed off" }).toBe("confirmed");
    });
    expect(errors).toEqual([]);
  } finally {
    await hers.close();
    await desk.close();
  }
});
