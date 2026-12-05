import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { pressRadio } from "./press-radio";
import { openScreen } from "./console";
import { VISIBLE_CAP } from "../src/lib/domain/match-filter";

/**
 * A MATCH RESULT, FROM BEING TYPED TO BEING CLEARED, AS THE COMMITTEE HANDLES
 * IT (2026-10-21).
 *
 * `applyMatchResult`, `disputeMatch`, `confirmMatch`, `reopenMatch` and
 * `clearMatch` were performed by no browser test (the reach report of round
 * G209) — the five presses that decide whether a singles match is a result.
 * On Score entry, as the secretary, one match of a round robin:
 *
 *   Final result only, a winner and no margin → refused beside the box;
 *                                     Apply is not offered to be pressed
 *   Ailsa 3&2                        → stored as holes: sixteen played, Ailsa
 *                                     three up (the Rules' "3 and 2"); pending
 *   Dispute                          → disputed; the round robin's table on
 *                                     the Leaderboard reads it as NOT YET
 *                                     PLAYED for both (P 0, ½ 0, Pts 0) — never
 *                                     a halve (2026-11-08)
 *   Confirm result                   → confirmed; the table counts it once,
 *                                     Ailsa's win and Bram's loss
 *   Clear                            → REFUSED while confirmed, said in view;
 *                                     nothing stored changes
 *   Reopen                           → pending again
 *   Clear                            → every hole empty, pending
 *
 * Each step is read back from the row, not only from the screen.
 *
 * WHAT IT CANNOT SEE: players disputing their own result (`/me/match`) and
 * players confirming under "players approve" — a tournament set that way is
 * walked by `team-cup.spec` for tapped rounds only.
 */

test.describe.configure({ mode: "serial" });

const prisma = new PrismaClient();
const MARK = "zz-match-results";
const ids = { org: "", event: "", rr: "", match: "", medal: "", ailsa: "", bram: "", users: [] as string[] };
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
let organizerCookie = "";

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} society`, kind: "society" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Singles Matchplay`,
      status: "live",
      // The rounds opened by a committee correction: clearing scores refuses locked
      // rounds, which `ClearScores` says rather than offers (walked elsewhere). PR 9b:
      // the blanket unlock is not read. Stored as `openCorrection` stores it.
      correctionScope: "rounds",
      correctionReason: "zz spec: clearing a wrong result",
      correctionBy: "Zz Organizer",
      correctionUntil: new Date(Date.now() + 6 * 60 * 60 * 1000),
      shape: "single",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.event = event.id;
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", description: "Group stage", scoringBasis: "gross", holes: 18 },
  });
  ids.rr = stage.id;
  ids.medal = (
    await prisma.stage.create({
      data: { eventId: event.id, position: 1, type: "Stroke Play Round", format: "Stroke Play", description: "Medal", scoringBasis: "gross", holes: 18 },
    })
  ).id;
  const flight = await prisma.group.create({ data: { eventId: event.id, name: "Group A", position: 0 } });
  const person = (name: string, i: number) =>
    prisma.player.create({
      data: { eventId: event.id, groupId: flight.id, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
    });
  const ailsa = await person("Zz Ailsa", 0);
  const bram = await person("Zz Bram", 1);
  ids.match = (
    await prisma.match.create({
      data: {
        eventId: event.id,
        stageId: stage.id,
        groupId: flight.id,
        round: 1,
        playerAId: ailsa.id,
        playerBId: bram.id,
        teamAId: "",
        teamBId: "",
        holes: JSON.stringify(new Array(18).fill(null)),
      },
    })
  ).id;
  // Both medal cards returned and approved.
  for (const p of [ailsa, bram]) {
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: ids.medal, playerId: p.id, strokes: JSON.stringify(new Array(18).fill(4)), status: "approved" },
    });
  }
  ids.ailsa = ailsa.id;
  ids.bram = bram.id;
  const organizer = await prisma.user.create({ data: { email: `${MARK}-organizer@example.invalid`, name: "Zz Organizer", password: "x:unusable" } });
  await prisma.account.create({ data: { eventId: event.id, email: organizer.email, name: "Zz Organizer", role: "admin" } });
  ids.users = [organizer.id];
  organizerCookie = sign(signedInNow(organizer.id));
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

const row = async () => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true, scoreStatus: true } });
  const holes = JSON.parse(m.holes) as (string | null)[];
  return {
    status: m.scoreStatus,
    played: holes.filter((h) => h !== null).length,
    aUp: holes.filter((h) => h === "A").length - holes.filter((h) => h === "B").length,
  };
};

async function openEntry(page: Page) {
  await page.goto(`/entry?bust=${Date.now()}`);
}

/**
 * ONE PLAYER'S LINE ON THE ROUND ROBIN'S TABLE, as the organizer's Leaderboard
 * draws it (P · W · ½ · L · Holes ± · Pts), opened in a second tab so the
 * Score entry page and its card stay exactly where the steps left them.
 * Read from the END of the row, so a Flight column before the figures cannot
 * shift them; and the tab must still be on the Leaderboard, because a refused
 * session lands on the sign-in page and reads as a table of nothing.
 */
async function tableLine(page: Page, errors: string[], name: string) {
  const board = await page.context().newPage();
  watchPageErrors(board, errors, "leaderboard");
  try {
    await board.goto(`/leaderboard?round=${ids.rr}&bust=${Date.now()}`);
    expect(new URL(board.url()).pathname, "the Leaderboard sent the organizer elsewhere").toBe("/leaderboard");
    const line = board.locator("table.table tr", { hasText: name }).first();
    await expect(line, `${name} is not on the round robin's table`).toBeVisible({ timeout: 20_000 });
    const cells = (await line.locator("td").allInnerTexts()).map((t) => t.trim());
    const [played, wins, halved, losses, , pts] = cells.slice(-6);
    return { played, wins, halved, losses, pts };
  } finally {
    await board.close();
  }
}

test("the committee types a result, has it disputed, confirms it, reopens it and clears it — refused to clear it while confirmed", async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "organizer");
  await page.context().addCookies([
    { name: "ng_session", value: organizerCookie, url: baseURL! },
    { name: "ng_active_event", value: sign(ids.event), url: baseURL! },
  ]);
  // The card's own status tag — the match list beside it carries one too.
  const tag = (label: string) => page.locator(".tag", { hasText: label }).last();

  await test.step("a winner with no margin is refused beside the box", async () => {
    await openEntry(page);
    await page.getByRole("button", { name: /Enter it a different way/ }).click();
    await page.getByRole("button", { name: /Final result only/ }).click();
    await pressRadio(page.getByRole("radio", { name: "Zz Ailsa" }));
    await expect(page.getByRole("button", { name: /Apply result/ })).toBeDisabled();
    expect((await row()).played, "a refused result stored holes").toBe(0);
  });

  await test.step("3&2 is stored as the holes it means, and waits for approval", async () => {
    await page.getByPlaceholder("3&2").fill("3&2");
    await page.getByRole("button", { name: /Apply result/ }).click();
    await expect.poll(async () => (await row()).played, { message: "the result was not stored" }).toBe(16);
    expect(await row()).toEqual({ status: "pending", played: 16, aUp: 3 });
    await expect(tag("Pending confirmation")).toBeVisible({ timeout: 20_000 });
  });

  await test.step("disputed", async () => {
    await page.getByRole("button", { name: "Dispute", exact: true }).click();
    await expect(tag("Disputed")).toBeVisible({ timeout: 20_000 });
    expect((await row()).status).toBe("disputed");
  });

  /**
   * A DISPUTED RESULT IS NOT A HALVED MATCH (2026-11-08, found by J49). The
   * table holds a disputed result off by reading it as not yet played
   * (`onBoard` blanks its holes), and an empty card is complete AND halved to
   * `resolveMatch` — so until this fix both players were on P 1, ½ 1 and the
   * halve's point while the Committee had not ruled. Rule 3.2a(3): with no
   * hole played, nothing has been decided.
   */
  await test.step("while it is disputed, the table reads the match as not yet played — not as a halve", async () => {
    for (const name of ["Zz Ailsa", "Zz Bram"]) {
      expect(await tableLine(page, errors, name), `${name}'s line counts a disputed result`).toEqual({
        played: "0",
        wins: "0",
        halved: "0",
        losses: "0",
        pts: "0",
      });
    }
  });

  await test.step("confirmed", async () => {
    // B182 (#1397): Confirm's "Confirmed" tag and "Saved" bring the "Signed off by" line in the SAME render.
    // Before, the tag and "Saved" came with the action's answer and the line only with the refreshed page
    // after it, so for a moment the card said Confirmed and named nobody. The card is the one holding
    // Confirm result (the match list beside it holds none), found before the press and watched by its element.
    const card = page.locator(".card.elev-sm", { has: page.getByRole("button", { name: "Confirm result" }) }).last();
    await expect(card, "CONTROL: the open card offers Confirm result").toBeVisible({ timeout: 20_000 });
    expect(await card.innerText(), "CONTROL: the card names no signer before the press").not.toContain("Signed off by");
    const cardHandle = await card.elementHandle();
    expect(cardHandle, "CONTROL: the open card's element was found").not.toBeNull();
    await cardHandle!.evaluate((el) => {
      const w = window as unknown as { __confirm: { alone: number; sawTag: boolean; sawSaving: boolean; sawSaved: boolean } };
      w.__confirm = { alone: 0, sawTag: false, sawSaving: false, sawSaved: false };
      new MutationObserver(() => {
        const card = el as HTMLElement;
        const status = Array.from(card.querySelectorAll('[role="status"]')).map((s) => (s as HTMLElement).innerText).join(" ");
        // "Saved" from the Dispute before is still up: it counts only once this press has said "Saving…".
        if (/Saving/.test(status)) w.__confirm.sawSaving = true;
        const saved = w.__confirm.sawSaving && /(^|\s)Saved(\s|$)/.test(status);
        const confirmed = Array.from(card.querySelectorAll(".tag")).some((t) => (t as HTMLElement).innerText.trim() === "Confirmed");
        if (saved) w.__confirm.sawSaved = true;
        if (confirmed) w.__confirm.sawTag = true;
        if ((saved || confirmed) && !card.innerText.includes("Signed off by")) w.__confirm.alone += 1;
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await page.getByRole("button", { name: "Confirm result" }).click();
    await expect(tag("Confirmed")).toBeVisible({ timeout: 20_000 });
    expect((await row()).status).toBe("confirmed");
    // The line does arrive, before and after the fix: what is judged is WHEN.
    await expect
      .poll(() => cardHandle!.evaluate((el) => el.isConnected && (el as HTMLElement).innerText.includes("Signed off by")), {
        timeout: 20_000,
        message: "CONTROL: the watched card never named who signed it off (or was replaced)",
      })
      .toBe(true);
    const seen = await page.evaluate(() => (window as unknown as { __confirm: { alone: number; sawTag: boolean; sawSaved: boolean } }).__confirm);
    expect(seen.sawTag, "CONTROL: the watched card never showed the Confirmed tag").toBe(true);
    expect(seen.sawSaved, 'CONTROL: the watched card never said "Saved" after Confirm').toBe(true);
    expect(seen.alone, 'the card said Confirmed or "Saved" with no "Signed off by" line (they must arrive in one render)').toBe(0);
  });

  await test.step("confirmed, it counts once: Zz Ailsa's win, Zz Bram's loss", async () => {
    // The points are the tournament's own, read from its row, not assumed.
    const scoring = await prisma.event.findUniqueOrThrow({ where: { id: ids.event }, select: { winPts: true, lossPts: true } });
    const pts = (n: number) => (Math.round(n * 100) / 100).toString();
    expect(await tableLine(page, errors, "Zz Ailsa")).toEqual({ played: "1", wins: "1", halved: "0", losses: "0", pts: pts(scoring.winPts) });
    expect(await tableLine(page, errors, "Zz Bram")).toEqual({ played: "1", wins: "0", halved: "0", losses: "1", pts: pts(scoring.lossPts) });
  });

  await test.step("a confirmed result cannot be cleared, and the screen says so where the press was", async () => {
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    const refused = page.getByText("That result has been confirmed. An organizer has to reopen it before it can be cleared.");
    await expect(refused).toBeVisible({ timeout: 20_000 });
    await expect(refused, "the refusal is not on screen where Clear was pressed").toBeInViewport();
    expect(await row()).toEqual({ status: "confirmed", played: 16, aUp: 3 });
  });

  await test.step("reopened, then cleared", async () => {
    // B182: Reopen takes "Signed off by" away in the SAME render as its "Saved". Watch every change
    // and note any moment "Saved" shows while THIS card still carries the line (it used to linger
    // ~300 ms, then the card jumped under a finger). Scoped to the active card, not the body.
    const card = page.locator(".card.elev-sm", { hasText: "Signed off by" }).first();
    await expect(card, "CONTROL: the active card carries the sign-off line before Reopen").toBeVisible({ timeout: 20_000 });
    const cardHandle = await card.elementHandle();
    expect(cardHandle, "CONTROL: the active card's element was found").not.toBeNull();
    await cardHandle!.evaluate((el) => {
      const w = window as unknown as { __staleSaved: number; __sawSaved: boolean };
      w.__staleSaved = 0;
      w.__sawSaved = false;
      new MutationObserver(() => {
        const saved = Array.from(document.querySelectorAll('[role="status"]')).some((s) => /(^|\s)Saved(\s|$)/.test((s as HTMLElement).innerText));
        if (!saved) return;
        w.__sawSaved = true;
        if ((el as HTMLElement).innerText.includes("Signed off by")) w.__staleSaved += 1;
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await page.getByRole("button", { name: "Reopen" }).click();
    await expect(tag("Pending confirmation")).toBeVisible({ timeout: 20_000 });
    expect((await row()).status).toBe("pending");
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __sawSaved: boolean }).__sawSaved), { timeout: 10_000, message: 'CONTROL: the card never said "Saved" after Reopen' })
      .toBe(true);
    expect(
      await page.evaluate(() => (window as unknown as { __staleSaved: number }).__staleSaved),
      'the card said "Saved" while a stale "Signed off by" line was still on it (they must go in one render)',
    ).toBe(0);
    // Dispute, Confirm result and Reopen together ran off a phone's right edge, Reopen cut in half
    // (2026-10-21). The page clips what overflows, so its width says nothing: the buttons are measured.
    const screen = page.viewportSize()!.width;
    for (const name of ["Dispute", "Confirm result", "Reopen"]) {
      const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
      expect(box.x + box.width, `${name} runs off the right edge of a ${screen}px screen`).toBeLessThanOrEqual(screen);
    }
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await expect.poll(async () => (await row()).played, { message: "Clear did not empty the card" }).toBe(0);
    expect((await row()).status).toBe("pending");
  });

  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * AND A MEDAL ROUND'S CARDS: an approved card reopened for correction
 * (`reopenScorecard`), and one player's scores cleared without touching the
 * other's (`clearRoundScores`) — both never pressed by a test before.
 */
test("the organizer reopens an approved card and clears one player's scores, and nobody else's", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "organizer");
  await page.context().addCookies([
    { name: "ng_session", value: organizerCookie, url: baseURL! },
    { name: "ng_active_event", value: sign(ids.event), url: baseURL! },
  ]);
  const card = (playerId: string) =>
    prisma.scorecard.findFirst({ where: { stageId: ids.medal, playerId }, select: { status: true, strokes: true } });
  const scored = async (playerId: string) => ((JSON.parse((await card(playerId))?.strokes ?? "[]") as unknown[]).filter((s) => typeof s === "number")).length;

  await page.goto(`/entry?round=${ids.medal}&bust=${Date.now()}`);

  await test.step("an approved card is reopened, and only that one", async () => {
    await page.getByText(/^Approved \(2\)$/).click();
    const ailsaRow = page.locator("details div", { hasText: "Zz Ailsa" }).last();
    await ailsaRow.getByRole("button", { name: "Reopen" }).click();
    await expect(page.getByText("Reopened Zz Ailsa's card.")).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await card(ids.ailsa))?.status, { message: "the card was not reopened" }).toBe("entered");
    expect((await card(ids.bram))?.status, "the other card was reopened too").toBe("approved");
  });

  await test.step("an approved card is not cleared — reopen it first, said beside the button", async () => {
    await page.getByRole("button", { name: /Clear scores/ }).click();
    await page.getByRole("checkbox", { name: "Zz Bram" }).check();
    await page.getByRole("button", { name: "Clear 1 selected" }).click();
    await page.getByRole("button", { name: "Yes — clear 1 player" }).click();
    const refused = page.getByText(/One card here has been approved by the committee\. Reopen it first/);
    await expect(refused).toBeVisible({ timeout: 20_000 });
    await expect(refused, "the refusal is not on screen where the press was").toBeInViewport();
    expect(await scored(ids.bram), "an approved card was cleared").toBe(18);
  });

  await test.step("reopened, one player's scores are cleared, and the other's are kept", async () => {
    await page.goto(`/entry?round=${ids.medal}&bust=${Date.now()}`);
    await page.getByText(/^Approved \(1\)$/).click();
    await page.locator("details div", { hasText: "Zz Bram" }).last().getByRole("button", { name: "Reopen" }).click();
    await expect.poll(async () => (await card(ids.bram))?.status, { message: "Zz Bram's card was not reopened" }).toBe("entered");
    await page.getByRole("button", { name: /Clear scores/ }).click();
    await page.getByRole("checkbox", { name: "Zz Bram" }).check();
    await page.getByRole("button", { name: "Clear 1 selected" }).click();
    await page.getByRole("button", { name: "Yes — clear 1 player" }).click();
    await expect(page.getByText("Cleared 1 card.")).toBeVisible({ timeout: 20_000 });
    expect(await scored(ids.bram), "Zz Bram's scores are still stored").toBe(0);
    expect(await scored(ids.ailsa), "clearing one player took Zz Ailsa's card too").toBe(18);
  });

  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * @redesign: A MATCH RESULT TYPED ON THE REDESIGNED SCORE ENTRY IS KEPT, AND "PLAYED AT" IS NOT ASKED FOR A FIXED COURSE (R12).
 * The same Final-result-only press as above, `3&2`, on the building address; after a RELOAD the match still reads Pending
 * confirmation. The event has one course with a card (a fixed course) and the club has one other course in its library, so the OLD screen offers "Played at" for the match (the control:
 * opened without the preview it is there), and the redesigned one, for a fixed-course event, does not. Its own club, event and
 * match, marked `zz-match-results-rd` and removed after. Memory: one signed-in page, about 150 MB.
 */
test.describe("@redesign a match result on Score entry, and Played at only for an open course", () => {
  const RD = "zz-match-results-rd";
  const rd = { org: "", event: "", match: "", user: "", cookie: "" };
  test.beforeAll(async () => {
    const org = await prisma.organization.create({ data: { name: `${RD} society`, kind: "society" } });
    rd.org = org.id;
    // One other course in the club's library: the old screen asks where a match was played whenever there is somewhere else.
    await prisma.course.create({
      data: { organizationId: org.id, name: `${RD} Other Links`, city: "", pars: JSON.stringify(new Array(18).fill(4)), yards: JSON.stringify(new Array(18).fill(380)), strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)) },
    });
    const event = await prisma.event.create({
      data: {
        organizationId: org.id, name: `${RD} Singles Matchplay`, status: "live", shape: "single", format: "match", dates: "", course: "Home", city: "", address: "", regDeadline: "",
        shareToken: `${RD}-${Date.now()}`,
        customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(380)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    });
    rd.event = event.id;
    // The event's one course, with a card: a FIXED course. (With no course at all the round is told it has nowhere to score
    // against, and asks where on every screen: that is a different case, kept on purpose.)
    const home = await prisma.course.create({
      data: { organizationId: org.id, name: `${RD} Home Links`, city: "", pars: JSON.stringify(new Array(18).fill(4)), yards: JSON.stringify(new Array(18).fill(380)), strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)) },
    });
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: home.id } });
    const stage = await prisma.stage.create({
      data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", description: "Group stage", scoringBasis: "gross", holes: 18 },
    });
    const flight = await prisma.group.create({ data: { eventId: event.id, name: "Group A", position: 0 } });
    const [a, b] = await Promise.all(
      ["Zz Rd Ailsa", "Zz Rd Bram"].map((name, i) =>
        prisma.player.create({ data: { eventId: event.id, groupId: flight.id, name, email: `${RD}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 } }),
      ),
    );
    rd.match = (
      await prisma.match.create({
        data: { eventId: event.id, stageId: stage.id, groupId: flight.id, round: 1, playerAId: a.id, playerBId: b.id, teamAId: "", teamBId: "", holes: JSON.stringify(new Array(18).fill(null)) },
      })
    ).id;
    const organizer = await prisma.user.create({ data: { email: `${RD}-organizer@example.invalid`, name: "Zz Rd Organizer", password: "x:unusable" } });
    await prisma.account.create({ data: { eventId: event.id, email: organizer.email, name: "Zz Rd Organizer", role: "admin" } });
    rd.user = organizer.id;
    rd.cookie = sign(signedInNow(organizer.id));
  });
  test.afterAll(async () => {
    if (rd.event) await prisma.event.deleteMany({ where: { id: rd.event } });
    if (rd.org) await prisma.course.deleteMany({ where: { organizationId: rd.org } });
    if (rd.org) await prisma.organization.deleteMany({ where: { id: rd.org } });
    if (rd.user) await prisma.user.deleteMany({ where: { id: rd.user } });
  });

  test("3&2 is typed and kept after a reload; Played at is on the old screen and not on the new one", async ({ page, baseURL }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "organizer, redesigned Score entry");
    await page.context().addCookies([
      { name: "ng_session", value: rd.cookie, url: baseURL! },
      { name: "ng_active_event", value: sign(rd.event), url: baseURL! },
    ]);
    const stored = async () => {
      const m = await prisma.match.findUniqueOrThrow({ where: { id: rd.match }, select: { scoreStatus: true, holes: true } });
      return { status: m.scoreStatus, played: (JSON.parse(m.holes) as unknown[]).filter((h) => h !== null).length };
    };

    // The control: the old screen asks where the match was played, because the club has somewhere else to play.
    await page.goto(`/entry?bust=${Date.now()}`);
    await expect(page.getByText("Played at").first(), "the old screen no longer asks where the match was played").toBeVisible({ timeout: 30_000 });

    // The redesigned screen, for a fixed course, does not.
    await openScreen(page, "/entry");
    await expect(page.getByRole("heading", { level: 1, name: "Score entry" })).toBeVisible();
    await expect(page.getByText("Played at"), "a fixed course is asked where it was played").toHaveCount(0);

    await page.getByRole("button", { name: /Enter it a different way/ }).click();
    await page.getByRole("button", { name: /Final result only/ }).click();
    await pressRadio(page.getByRole("radio", { name: "Zz Rd Ailsa" }));
    await page.getByPlaceholder("3&2").fill("3&2");
    await page.getByRole("button", { name: /Apply result/ }).click();
    await expect.poll(async () => (await stored()).played, { message: "the result was not stored" }).toBe(16);
    // The screen says the answer came back (the card's own tag) before it is loaded again, not only the row.
    await expect(page.locator(".tag", { hasText: "Pending confirmation" }).last()).toBeVisible({ timeout: 30_000 });
    await page.reload();
    await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
    await expect(page.locator(".tag", { hasText: "Pending confirmation" }).last(), "the result is not kept after a reload").toBeVisible({ timeout: 30_000 });
    expect((await stored()).played).toBe(16);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * BULK APPROVE NAMES THE SIGNER ON THE OPEN CARD WITH ITS NOTICE (B182, #1398). "Approve N shown results"
 * is offered only under the "Awaiting approval" chip, and the chips only once a round has more matches than
 * the list shows (`VISIBLE_CAP`), so this round has one more finished, pending match than that. With one
 * card open, the press used to paint "Approved N results." and the card's Confirmed tag with the action's
 * answer, and the card's "Signed off by" line only with the refreshed page after it. Watched by the card's
 * element: red if the notice or the tag is ever on screen without the line. Its own club, event, players
 * and matches, marked `zz-match-results-bulk` and removed after. Light: one signed-in page, about 150 MB.
 */
test.describe("bulk Approve on Score entry", () => {
  const BULK = "zz-match-results-bulk";
  const bulk = { org: "", event: "", stage: "", user: "", cookie: "" };
  test.beforeAll(async () => {
    const org = await prisma.organization.create({ data: { name: `${BULK} society`, kind: "society" } });
    bulk.org = org.id;
    const event = await prisma.event.create({
      data: {
        organizationId: org.id, name: `${BULK} Singles Matchplay`, status: "live", shape: "single", format: "match", dates: "", course: "Home", city: "", address: "", regDeadline: "",
        shareToken: `${BULK}-${Date.now()}`,
        customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(380)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    });
    bulk.event = event.id;
    const stage = await prisma.stage.create({
      data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", description: "Group stage", scoringBasis: "gross", holes: 18 },
    });
    bulk.stage = stage.id;
    const flight = await prisma.group.create({ data: { eventId: event.id, name: "Group A", position: 0 } });
    const person = (name: string, i: number) =>
      prisma.player.create({ data: { eventId: event.id, groupId: flight.id, name, email: `${BULK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 } });
    const host = await person("Zz Bulk Ailsa", 0);
    // Ten holes up with eight to play: over, and waiting for the committee.
    const finished = JSON.stringify([...new Array(10).fill("A"), ...new Array(8).fill(null)]);
    for (let i = 1; i <= VISIBLE_CAP + 1; i++) {
      const opp = await person(`Zz Bulk Opp ${String(i).padStart(2, "0")}`, i);
      await prisma.match.create({
        data: { eventId: event.id, stageId: stage.id, groupId: flight.id, round: i, playerAId: host.id, playerBId: opp.id, teamAId: "", teamBId: "", holes: finished },
      });
    }
    const organizer = await prisma.user.create({ data: { email: `${BULK}-organizer@example.invalid`, name: "Zz Bulk Organizer", password: "x:unusable" } });
    await prisma.account.create({ data: { eventId: event.id, email: organizer.email, name: "Zz Bulk Organizer", role: "admin" } });
    bulk.user = organizer.id;
    bulk.cookie = sign(signedInNow(organizer.id));
  });
  test.afterAll(async () => {
    if (bulk.event) await prisma.event.deleteMany({ where: { id: bulk.event } });
    if (bulk.org) await prisma.organization.deleteMany({ where: { id: bulk.org } });
    if (bulk.user) await prisma.user.deleteMany({ where: { id: bulk.user } });
  });

  test("bulk Approve shows the open card's Signed off by line with its Approved notice", async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "organizer, bulk Approve");
    await page.context().addCookies([
      { name: "ng_session", value: bulk.cookie, url: baseURL! },
      { name: "ng_active_event", value: sign(bulk.event), url: baseURL! },
    ]);
    // Read from the fixture, not assumed: every match of the round is waiting.
    const waiting = await prisma.match.count({ where: { stageId: bulk.stage, scoreStatus: "pending" } });
    expect(waiting, "CONTROL: the round has more waiting matches than the list shows").toBeGreaterThan(VISIBLE_CAP);

    await page.goto(`/entry?round=${encodeURIComponent(bulk.stage)}&bust=${Date.now()}`);
    // A toggle: pressed again it clears the filter, so it is pressed only while it reads not pressed (the
    // `openDisclosure` shape: a press made before the page is live is lost, and this one is made again).
    const chip = page.getByRole("button", { name: new RegExp(`^Awaiting approval ${waiting}$`) });
    await expect(async () => {
      if ((await chip.getAttribute("aria-pressed")) !== "true") await chip.click();
      await expect(chip).toHaveAttribute("aria-pressed", "true", { timeout: 1_500 });
    }).toPass({ timeout: 20_000 });
    const approve = page.getByRole("button", { name: new RegExp(`Approve ${waiting} shown results`) });
    await expect(approve, "CONTROL: bulk Approve is offered for every waiting match").toBeVisible({ timeout: 20_000 });

    // Open a card that is not the one drawn first, and see that it is the one open and that it waits.
    const pick = page.locator(".match-row").nth(1);
    const pickedName = ((await pick.locator(".match-row-name").innerText()).split(" v ").pop() ?? "").trim();
    expect(pickedName, "CONTROL: the second row names its match").toMatch(/^Zz Bulk Opp \d+$/);
    await pick.click();
    const card = page.locator(".card.elev-sm", { has: page.getByRole("button", { name: "Confirm result" }) }).last();
    await expect(card, "CONTROL: the open card is the match picked").toContainText(pickedName, { timeout: 20_000 });
    await expect(card.locator(".tag", { hasText: /^Pending confirmation$/ }), "CONTROL: the open card is pending before Approve").toBeVisible();
    expect(await card.innerText(), "CONTROL: the open card names no signer before Approve").not.toContain("Signed off by");
    const cardHandle = await card.elementHandle();
    expect(cardHandle, "CONTROL: the open card's element was found").not.toBeNull();
    await cardHandle!.evaluate((el) => {
      const w = window as unknown as { __bulk: { alone: number; sawNotice: boolean; sawTag: boolean } };
      w.__bulk = { alone: 0, sawNotice: false, sawTag: false };
      new MutationObserver(() => {
        const card = el as HTMLElement;
        const list = document.querySelector(".entry-matchlist") as HTMLElement | null;
        const notice = /Approved \d+ results?\./.test(list?.innerText ?? "");
        const confirmed = Array.from(card.querySelectorAll(".tag")).some((t) => (t as HTMLElement).innerText.trim() === "Confirmed");
        if (notice) w.__bulk.sawNotice = true;
        if (confirmed) w.__bulk.sawTag = true;
        if ((notice || confirmed) && !card.innerText.includes("Signed off by")) w.__bulk.alone += 1;
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });

    await approve.click();
    await expect(page.getByText(`Approved ${waiting} results.`, { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(() => prisma.match.count({ where: { stageId: bulk.stage, scoreStatus: "confirmed" } }), { timeout: 15_000, message: "CONTROL: the round's results were not signed off" })
      .toBe(waiting);
    // The line does arrive, before and after the fix: what is judged is WHEN.
    await expect
      .poll(() => cardHandle!.evaluate((el) => el.isConnected && (el as HTMLElement).innerText.includes("Signed off by")), {
        timeout: 20_000,
        message: "CONTROL: the watched card never named who signed it off (or was replaced)",
      })
      .toBe(true);
    const seen = await page.evaluate(() => (window as unknown as { __bulk: { alone: number; sawNotice: boolean; sawTag: boolean } }).__bulk);
    expect(seen.sawNotice, "CONTROL: the watcher never saw the Approved notice").toBe(true);
    expect(seen.sawTag, "CONTROL: the watched card never showed the Confirmed tag").toBe(true);
    expect(seen.alone, 'bulk Approve showed "Approved" or Confirmed with no "Signed off by" line on the open card (one render)').toBe(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
