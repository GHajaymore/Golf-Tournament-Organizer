import type { Locator, Page } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { defaultClubZone } from "./club-zone";
import { CARD_PARS, NAMES, addDays, dayIn, dropClub, makeClub, makeEvent, memberSession, prisma, signIn, signInWith } from "./rounds-fixture";
import { live } from "./live";
import { expectFitsAt320 } from "./overflow";

/**
 * THE BRACKET SAYS WHEN ITS DRAW HAS NOT BEEN CHECKED AGAINST THE LATEST SCORES, AND THE COMMITTEE CHECKS IT THERE (Golf Product
 * Lead's ruling, 23 Dec 2026, part 4). Written before it is built: until then the first look at the secretary's Bracket is red, there
 * being no line and no button.
 *
 * The medal of `the-knockout-draw-stays.spec.ts`: over par, in order of entry, 5, 1, 4, 2, 3, 0, and the best four are drawn, best
 * plays worst: the 6th entered v the 5th, the 2nd v the 4th. The 5th entered is then 5 over and not 3, so the 3rd, 4 over, is in for
 * her: the 6th v the 3rd. The tournament was busy at that correction, so the draw is the old one and the round is marked as owed a
 * check (`Stage.drawOwedAt`). The rows are written as that leaves them; that the app leaves them so is
 * `a-corrected-card-meets-a-close-or-a-busy-tournament.audit.test.ts`.
 *
 *   owed a check   the secretary reads one line and one button, whole at 320 px; a player on the same Bracket and on their Board, and
 *                  anybody with the public link, read neither. Pressed while the tournament is busy: said so, and the line stays.
 *                  Pressed again: the draw has changed, the line and the button go, and the new ties are to play
 *   completed      neither is there. Live again they are; and where the cards make the same draw, the answer is that it stands, and
 *                  nothing goes on the record
 *
 * Its own clubs (`zz-draw-owed-*`), invented names, deleted in `finally`. It saves through the app, so the service worker is blocked.
 */
const MEDAL = [5, 1, 4, 2, 3, 0];
/** Places in `NAMES` (and so in the order of entry), best first. */
const QUALIFIED = [5, 1, 3, 4];
const OLD_PAIRS = [`${NAMES[5]} v ${NAMES[4]}`, `${NAMES[1]} v ${NAMES[3]}`];
const NEW_PAIRS = [`${NAMES[5]} v ${NAMES[2]}`, `${NAMES[1]} v ${NAMES[3]}`];
/** The player whose phone is looked at. */
const ME = 1;
/** The player who got in last, on 3 over; at 5 over she is out. */
const LAST_IN = 4;

/** The ruling's words, written out here and not imported. */
const LINE = "The draw has not been checked against the latest scores.";
const BUTTON = "Check the draw";
const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
const STANDS = "The draw stands.";
const BUSY = "Not saved: this tournament was busy. Nothing was changed. Try again.";

const cardOver = (strokes: number) => CARD_PARS.map((par, hole) => par + (hole < strokes ? 1 : 0));

/** The knockout's day, its draw written down, the last to get in now on `lastIn` over, and the medal owed a check. */
async function owedACheck(mark: string, o: { lastIn: number; status: "live" | "completed" }) {
  const club = await makeClub(mark);
  const today = dayIn(defaultClubZone());
  const { event, stages, players } = await makeEvent(club, "Medal and Knockout", {
    status: o.status,
    stages: [
      { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", playedOn: addDays(today, -1) },
      { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", playedOn: today },
    ],
    players: MEDAL.length,
    event: { shape: "series", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", leaderboardVisibility: "public", ...(o.status === "completed" ? { completedAt: new Date() } : {}) },
  });
  for (const [i, strokes] of MEDAL.entries()) {
    const over = i === LAST_IN ? o.lastIn : strokes;
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: stages[0].id, playerId: players[i].id, strokes: JSON.stringify(cardOver(over)), status: "approved" },
    });
  }
  await prisma.stage.update({ where: { id: stages[0].id }, data: { closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) } });
  await prisma.event.update({ where: { id: event.id }, data: { bracketDraw: JSON.stringify(QUALIFIED.map((i) => players[i].id)) } });
  // The mark, where the database has the column for it: before the build there is none, and no line on the Bracket either.
  const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'Stage' AND column_name = 'drawOwedAt'`;
  if (n > 0) await prisma.$executeRaw`UPDATE "Stage" SET "drawOwedAt" = now() WHERE id = ${stages[0].id}`;
  const member = await memberSession(event.id, players[ME].email, players[ME].name);
  await prisma.user.updateMany({ where: { email: { startsWith: mark } }, data: { emailVerifiedAt: new Date() } });
  return { club, eventId: event.id, shareToken: event.shareToken, medal: stages[0].id, member: member.session };
}
/** Read off the whole row, so it asks the same before the column is there. */
async function isMarked(stageId: string): Promise<boolean> {
  const [row] = await prisma.$queryRaw<{ owed: string | null }[]>`SELECT to_jsonb(s) ->> 'drawOwedAt' AS owed FROM "Stage" s WHERE s.id = ${stageId}`;
  return typeof row?.owed === "string";
}
/** What Recent changes holds of the draw. */
async function onTheRecord(eventId: string): Promise<string[]> {
  const lines = await prisma.auditLog.findMany({ where: { eventId }, orderBy: { createdAt: "asc" }, select: { detail: true } });
  return lines.map((l) => l.detail).filter((d) => /\bdraw\b/i.test(d));
}

/** The secretary's Bracket, drawn, and what the ruling puts at the top of it. */
async function secretarysBracket(page: Page) {
  await page.goto(`/bracket?bust=${Date.now()}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Bracket manager", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(main, "the draw is on the screen").toContainText(NAMES[5]);
  return { main, line: main.getByText(LINE, { exact: true }), button: main.getByRole("button", { name: BUTTON, exact: true }) };
}
async function theTiesToPlay(page: Page, when: string, pairs: string[]) {
  const main = page.getByRole("main");
  for (const pair of pairs) await expect(main.getByRole("form", { name: `Result, ${pair}`, exact: true }), `${when}: ${pair} is to play`).toBeVisible({ timeout: 20_000 });
  await expect(main.getByRole("form", { name: /^Result, / }), `${when}: two ties to play and no more`).toHaveCount(pairs.length);
}
/** Neither the line nor the button, on a screen whose `drawn` part names a player of the draw. */
async function saysNothingOfIt(page: Page, path: string, who: string, drawn: Locator) {
  await page.goto(`${path}?bust=${Date.now()}`);
  await expect(drawn, `${who}: the screen has drawn the tie`).toContainText(NAMES[3], { timeout: 30_000 });
  await expect(page.getByText(LINE), `${who} is told the draw has not been checked, which is the Committee's to know`).toHaveCount(0);
  await expect(page.getByRole("button", { name: BUTTON }), `${who} is offered the Committee's press`).toHaveCount(0);
}

/** Another press on this tournament, until it is let go. */
async function holdTheTournament(eventId: string): Promise<() => Promise<void>> {
  let open = () => {};
  const held = new Promise<void>((r) => (open = r));
  let locked = () => {};
  const isLocked = new Promise<void>((r) => (locked = r));
  const holder = prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
      locked();
      await held;
    },
    { maxWait: 5_000, timeout: 40_000 },
  );
  const over = holder.then(
    () => {},
    () => {},
  );
  await Promise.race([isLocked, holder]);
  return async () => {
    open();
    await over;
  };
}

test("a draw owed a check: the secretary is told and checks it, and nobody else is told", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const mark = `zz-draw-owed-check-${testInfo.project.name}`;
  const errors: string[] = [];
  const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  const player = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  const anybody = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  let letGo: (() => Promise<void>) | undefined;
  try {
    const t = await owedACheck(mark, { lastIn: 5, status: "live" });
    await signIn(secretary, baseURL!, t.club, t.eventId);
    await signInWith(player, baseURL!, t.member, t.eventId);
    const desk = await secretary.newPage();
    watchPageErrors(desk, errors, "secretary");
    const phone = await player.newPage();
    watchPageErrors(phone, errors, "player");
    const visitor = await anybody.newPage();
    watchPageErrors(visitor, errors, "public board");

    const { main, line, button } = await secretarysBracket(desk);
    await test.step("the secretary reads the line and the button, once each, over the old ties", async () => {
      await theTiesToPlay(desk, "before the check", OLD_PAIRS);
      await expect(line, "nothing on the Bracket says its draw has not been checked").toHaveCount(1);
      await expect(line).toBeVisible();
      await expect(button).toHaveCount(1);
      await expectFitsAt320(desk, main, "the Bracket, its draw owed a check", [line, button]);
      // The console is dense under a mouse; under a finger the press is a full target.
      if (testInfo.project.name !== "desktop") expect((await button.boundingBox())!.height, "the press is a full target").toBeGreaterThanOrEqual(44);
    });

    await test.step("a player, on the same Bracket and on their Board, and anybody with the public link read neither", async () => {
      await saysNothingOfIt(phone, "/bracket", "a player on the Bracket", phone.getByRole("main"));
      await saysNothingOfIt(phone, "/me/board", "a player on their Board", phone.getByRole("region", { name: "Your tie" }));
      await saysNothingOfIt(visitor, `/live/${t.shareToken}`, "the public board", visitor.getByRole("region", { name: "Still to play" }));
    });

    await test.step("pressed while the tournament is busy: said so, nothing changed, and the line and the button stay", async () => {
      await live(button);
      letGo = await holdTheTournament(t.eventId);
      await button.click();
      await expect(main.getByText(BUSY, { exact: true })).toBeVisible({ timeout: 20_000 });
      await letGo();
      await expect(line).toBeVisible();
      await expect(button).toBeEnabled();
      expect(await isMarked(t.medal), "a check that could not be made took the mark off").toBe(true);
      expect(await onTheRecord(t.eventId)).toEqual([]);
    });

    await test.step("pressed again: the draw has changed, and the line and the button are gone", async () => {
      await button.click();
      await expect(main.getByText(CHANGED, { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(line, "the draw has been checked, and the Bracket still says it has not").toHaveCount(0, { timeout: 20_000 });
      await expect(button).toHaveCount(0);
      expect(await isMarked(t.medal)).toBe(false);
      expect(await onTheRecord(t.eventId), "one line on the record").toEqual([CHANGED]);
      const again = await secretarysBracket(desk);
      await theTiesToPlay(desk, "after the check", NEW_PAIRS);
      await expect(again.line).toHaveCount(0);
      await expect(again.button).toHaveCount(0);
    });
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await letGo?.();
    await closeAll(secretary, player, anybody);
    await dropClub(mark);
  }
});

test("a completed tournament says nothing of a check; live again it does, and where the cards make the same draw it stands", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = `zz-draw-owed-stands-${testInfo.project.name}`;
  const errors: string[] = [];
  const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    const t = await owedACheck(mark, { lastIn: MEDAL[LAST_IN], status: "completed" });
    await signIn(secretary, baseURL!, t.club, t.eventId);
    const desk = await secretary.newPage();
    watchPageErrors(desk, errors, "secretary");

    const completed = await secretarysBracket(desk);
    await expect(completed.line, "a completed tournament's draw is not to be checked: nothing can be recorded on it").toHaveCount(0);
    await expect(completed.button).toHaveCount(0);

    await prisma.event.update({ where: { id: t.eventId }, data: { status: "live", completedAt: null } });
    const reopened = await secretarysBracket(desk);
    await expect(reopened.line, "live again, and nothing on the Bracket says its draw has not been checked").toHaveCount(1);
    await live(reopened.button);
    await reopened.button.click();
    await expect(reopened.main.getByText(STANDS, { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(reopened.line, "the draw has been checked, and the Bracket still says it has not").toHaveCount(0, { timeout: 20_000 });
    await expect(reopened.button).toHaveCount(0);
    expect(await isMarked(t.medal)).toBe(false);
    expect(await onTheRecord(t.eventId), "a draw that stands is no news").toEqual([]);
    await theTiesToPlay(desk, "the draw stands", OLD_PAIRS);
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(secretary);
    await dropClub(mark);
  }
});
