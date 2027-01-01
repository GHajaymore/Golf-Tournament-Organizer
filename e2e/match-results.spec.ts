import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { pressRadio } from "./press-radio";
import { openScreen } from "./console";
import { gotoStages, openRound, pick } from "./rounds-fixture";

/**
 * A MATCH RESULT, FROM BEING TYPED TO BEING CLEARED, AS THE COMMITTEE HANDLES
 * IT (2026-10-21).
 *
 * `applyMatchResult`, `disputeMatch`, `confirmMatch`, `reopenMatch` and
 * `clearMatch` were performed by no browser test (the reach report of round
 * G209) — the five presses that decide whether a singles match is a result.
 * On Score entry, as the secretary, one match of a round robin:
 *
 *   Rounds & formats, 9 holes         → the drawn match is nine holes long;
 *                                     7&6 is refused over nine holes and
 *                                     nothing stored; 18 holes puts it back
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
 * draws it (P · W · L · ½ · Holes ± · Pts), opened in a second tab so the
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
    const [played, wins, losses, halved, , pts] = cells.slice(-6);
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

  // The drawn match follows the round's holes, both ways (the round has no card yet, so the length may change).
  await test.step("the round made nine holes: 7&6 is refused over nine, and eighteen puts the match back", async () => {
    const matchLength = async () => (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true } })).holes) as unknown[]).length;
    await gotoStages(page);
    const card = await openRound(page, ids.rr);
    const group = card.getByRole("radiogroup", { name: /^Holes for / });
    await pick(group, "9");
    await expect.poll(matchLength, { message: "the drawn match did not follow the round to nine holes" }).toBe(9);

    await openEntry(page);
    await page.getByRole("button", { name: /Enter it a different way/ }).click();
    await page.getByRole("button", { name: /Final result only/ }).click();
    await pressRadio(page.getByRole("radio", { name: "Zz Ailsa" }));
    await page.getByPlaceholder("3&2").fill("7&6");
    await expect(page.getByText(/"7&6" can't happen over 9 holes\./), "7&6 was not refused over nine holes").toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: /Apply result/ })).toBeDisabled();
    expect((await row()).played, "a refused result stored holes").toBe(0);

    await gotoStages(page);
    await pick((await openRound(page, ids.rr)).getByRole("radiogroup", { name: /^Holes for / }), "18");
    await expect.poll(matchLength, { message: "the drawn match did not follow the round back to eighteen holes" }).toBe(18);
  });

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
    // The card's "Entered by" line is the server's, so it arrives with the refreshed page, after the row
    // and the tag above: the next press waits for it, as Clear's does below (B182).
    await expect(page.getByText(/Entered by Zz Organizer/), "the card never said who entered the result").toBeVisible({ timeout: 20_000 });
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
    await page.getByRole("button", { name: "Confirm result" }).click();
    await expect(tag("Confirmed")).toBeVisible({ timeout: 20_000 });
    expect((await row()).status).toBe("confirmed");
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
    await page.getByRole("button", { name: "Clear the match", exact: true }).click();
    const refused = page.getByText("That result has been confirmed. An organizer has to reopen it before it can be cleared.");
    await expect(refused).toBeVisible({ timeout: 20_000 });
    await expect(refused, "the refusal is not on screen where Clear was pressed").toBeInViewport();
    expect(await row()).toEqual({ status: "confirmed", played: 16, aUp: 3 });
  });

  await test.step("reopened, then cleared", async () => {
    // The confirmed card names who signed it off: the line Reopen takes away (below).
    const signedOff = page.getByText(/Signed off by Zz Organizer/);
    await expect(signedOff, "the confirmed card does not say who signed it off").toBeVisible();
    await page.getByRole("button", { name: "Reopen" }).click();
    await expect(tag("Pending confirmation")).toBeVisible({ timeout: 20_000 });
    expect((await row()).status).toBe("pending");
    // Dispute, Confirm result and Reopen together ran off a phone's right edge, Reopen cut in half
    // (2026-10-21). The page clips what overflows, so its width says nothing: the buttons are measured.
    const screen = page.viewportSize()!.width;
    for (const name of ["Dispute", "Confirm result", "Reopen"]) {
      const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
      expect(box.x + box.width, `${name} runs off the right edge of a ${screen}px screen`).toBeLessThanOrEqual(screen);
    }
    // B182, measured from the trace of run 46939593607 (iPhone, WebKit): Reopen's answer reaches the screen
    // in two parts. The tag and "Saved" come with the action's reply; the refreshed page streams in ~300 ms
    // later and only then drops "Signed off by …", which on a phone is a line of its own above Clear. Clear
    // was pressed in that gap: the line went between the press and the release, the release landed below
    // the button, and no clearMatch request was ever sent. "Saved" is no wait (it is drawn with the tag);
    // a person waits for the card to stop saying it is signed off, and so does this.
    await expect(signedOff, "after Reopen the card still says it is signed off").toHaveCount(0, { timeout: 20_000 });
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await page.getByRole("button", { name: "Clear the match", exact: true }).click();
    // Clear is not optimistic: the holes-won line reads 0 · 0 only once clearMatch has returned ok. A press
    // that never reached its handler, a refusal and a thrown action all leave the card as it was, so this
    // claims no cause: it quotes what the status line said and leaves the cause to that and the trace.
    try {
      await expect(page.getByText(/Holes won — .* 0 · .* 0/)).toBeVisible({ timeout: 20_000 });
    } catch (err) {
      const said = (await page.getByRole("status").allInnerTexts()).map((t) => t.trim()).filter(Boolean);
      throw new Error(
        `After Clear was pressed the card never showed 0 holes won. The status line(s) said: ${JSON.stringify(said)}. ` +
          `This does not tell a press that was not received from clearMatch refusing or failing; read the status line and the trace.`,
        { cause: err },
      );
    }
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
    await live(ailsaRow.getByRole("button", { name: "Reopen", exact: true }), "Reopen");
    await ailsaRow.getByRole("button", { name: "Reopen", exact: true }).click();
    await ailsaRow.getByRole("button", { name: "Reopen the card", exact: true }).click();
    // Offered again in her own row, which stays where it is: nothing opens above Clear scores any more.
    await expect(ailsaRow.getByRole("button", { name: "Approve again", exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/^Approved \(1\)$/), "the reopened card is still counted as approved").toBeVisible({ timeout: 20_000 });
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
    const bramRow = page.locator("details div", { hasText: "Zz Bram" }).last();
    await live(bramRow.getByRole("button", { name: "Reopen", exact: true }), "Reopen");
    await bramRow.getByRole("button", { name: "Reopen", exact: true }).click();
    await bramRow.getByRole("button", { name: "Reopen the card", exact: true }).click();
    await expect.poll(async () => (await card(ids.bram))?.status, { message: "Zz Bram's card was not reopened" }).toBe("entered");
    await expect(bramRow.getByRole("button", { name: "Approve again", exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/^Approved \(0\)$/), "the reopened card is still counted as approved").toBeVisible({ timeout: 20_000 });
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
