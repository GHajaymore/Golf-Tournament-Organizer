import { expect } from "@playwright/test";
import type { Browser, Locator, Page, TestInfo } from "@playwright/test";
import { openScreen, SCREENS_BUILT } from "./index";
import { live } from "../live";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, addDays, dayIn, type Club } from "../rounds-fixture";

/**
 * THE REDESIGNED "SCORE ENTRY" SCREEN, AS A PERSON USES IT: the card under the scores that closes a round ("Check cards & close", S8).
 * Opens at its building address (`?stepper=1&build=1`) and finds each part by its role or its words, never by a position. A spec
 * asks this object, so the screen's markup changes in one place.
 *
 * The card has no fold: `openClose()` waits until it is drawn and takes a press, and returns it, and a spec finds every control INSIDE
 * what it returns, never from `page`. Its presses are in its foot (`foot`): the one that closes, or the question's two answers.
 */
export class ScoreEntryPage {
  constructor(readonly page: Page) {}

  /** The screen's path while it is built (`SCREENS_BUILT.scoreEntry`), for one round. */
  static path(round: string): string {
    return `${SCREENS_BUILT.scoreEntry ?? "/entry"}?round=${round}`;
  }

  async open(round: string): Promise<void> {
    await openScreen(this.page, ScoreEntryPage.path(round));
    await this.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
  }

  /** "More for this round", shut under the card scores are entered on: import, dictation and Clear scores. */
  async openMore(): Promise<void> {
    const more = this.page.locator("details.entry-after-card");
    if ((await more.getAttribute("open")) === null) await more.getByText("More for this round", { exact: true }).click();
  }

  /** The card, by its anchor: what Home's "Close Round 1" opens the screen at. */
  closeSection(): Locator {
    return this.page.locator("#close-round");
  }

  /** How the round stands, in the card's own sentence: "3 of 4 cards returned. 1 to come.", "Round 1 is closed. …". */
  closeLine(): Locator {
    return this.closeSection().locator(".cc-state");
  }

  /** The card, once it is drawn and takes a press. Asked again after a reload. */
  async openClose(): Promise<Locator> {
    const section = this.closeSection();
    await expect(section).toBeVisible({ timeout: 20_000 });
    await live(section.getByRole("button").first(), "the card that closes the round");
    return section;
  }

  /** The line of a player, a side or a match the round still waits for, by its name: pressed, it opens. */
  missingLine(section: Locator, name: string): Locator {
    return section.locator("[data-check-line]").filter({ hasText: name });
  }

  private foot(section: Locator): Locator {
    return section.locator("[data-dock]");
  }

  /** The press that closes the round, whatever it waits for: "Close Round 1", "… without them", "… now", "… and make the cut". */
  closePress(section: Locator): Locator {
    return this.foot(section).getByRole("button", { name: /^Close (?!.* anyway$)/ });
  }

  /** "Reopen Round 1": drawn only while the round is closed, so it is also how the card says the close is kept. */
  reopenPress(section: Locator): Locator {
    return section.getByRole("button", { name: /^Reopen / });
  }

  /** The server's one question, in the card, over its two answers. */
  question(section: Locator): Locator {
    return section.getByRole("group", { name: "Before you close it" });
  }

  /** The question's yes, "Close Round 1 anyway". */
  closeAnyway(section: Locator): Locator {
    return this.foot(section).getByRole("button", { name: /^Close .* anyway$/ });
  }

  /** The question's no: nothing is sent, and the round stays open. */
  cancel(section: Locator): Locator {
    return this.foot(section).getByRole("button", { name: "Cancel", exact: true });
  }

  /** Opens "Scoring window", the card's last line, which stands shut. */
  async openWindow(section: Locator): Promise<void> {
    await section.getByRole("button", { name: "Change Scoring window" }).click();
  }

  /** Closes a round that is asked about nothing, and waits until the card says it is kept. */
  async closeRound(section: Locator): Promise<void> {
    await this.closePress(section).click();
    await this.expectClosed(section);
  }

  /** Kept by the server: the card is drawn from the stored round. */
  async expectClosed(section: Locator): Promise<void> {
    await expect(this.reopenPress(section), "the round did not close").toBeVisible({ timeout: 20_000 });
    await expect(this.closeLine()).toContainText("is closed");
    await expect(this.question(section), "the question stayed after the round closed").toHaveCount(0);
  }

  async expectOpen(section: Locator): Promise<void> {
    await expect(this.closePress(section), "the card does not offer to close the round").toBeVisible({ timeout: 20_000 });
    await expect(this.reopenPress(section)).toHaveCount(0);
  }
}

/**
 * A LAUNCHED STROKE MEDAL OF TWO ROUNDS AT A CLUB IN `ZONE`, built by the fixture (never assumed by a spec). Round 1 was
 * "played" yesterday AT THE CLUB with a play-by date of yesterday at the club, and holds approved cards from `returned`;
 * `missing` returned none. Round 2 is today and untouched. Four entries, read from the fixture.
 */
export interface ScoreEntryDay {
  club: Club;
  eventId: string;
  round1: string;
  round2: string;
  returned: { id: string; name: string }[];
  missing: { id: string; name: string };
  /** The club's zone, and its day today and yesterday AS THE CLUB WRITES THEM. */
  zone: string;
  today: string;
  yesterday: string;
}

export async function seedScoreEntryDay(mark: string, zone: string, opts: { windowShut?: boolean; cardStatus?: string } = {}): Promise<ScoreEntryDay> {
  const windowShut = opts.windowShut ?? true;
  const cardStatus = opts.cardStatus ?? "approved";
  await dropClub(mark);
  const club = await makeClub(mark, { timeZone: zone });
  const today = dayIn(zone);
  const yesterday = addDays(today, -1);
  const made = await makeEvent(club, "Monthly Medal", {
    status: "live",
    stages: [
      { playedOn: yesterday, deadline: windowShut ? yesterday : "" },
      { playedOn: today },
    ],
    players: 4,
  });
  const ps = made.players;
  // Approved by default, so closing the round does not stop to ask about a card nobody has signed off; a spec about that question says otherwise.
  for (const p of ps.slice(0, 3)) {
    await returnCard(made.event.id, made.stages[0].id, p.id);
    await prisma.scorecard.updateMany({ where: { stageId: made.stages[0].id, playerId: p.id }, data: { status: cardStatus } });
  }
  return {
    club,
    eventId: made.event.id,
    round1: made.stages[0].id,
    round2: made.stages[1].id,
    returned: ps.slice(0, 3).map((p) => ({ id: p.id, name: p.name })),
    missing: { id: ps[3].id, name: ps[3].name },
    zone,
    today,
    yesterday,
  };
}

export async function dropScoreEntryDay(mark: string): Promise<void> {
  await dropClub(mark);
}

/**
 * PLAY IS OVER: every player holds an approved card in both rounds and both rounds are closed, so the machine's step is "play
 * over" and the one press left is the last act. Set-up only (what Results then says and does is the thing under test).
 */
export async function finishPlay(day: ScoreEntryDay): Promise<void> {
  const all = [...day.returned, day.missing];
  for (const stageId of [day.round1, day.round2]) {
    for (const p of all) {
      const has = await prisma.scorecard.findFirst({ where: { stageId, playerId: p.id }, select: { id: true } });
      if (!has) await returnCard(day.eventId, stageId, p.id);
    }
    await prisma.scorecard.updateMany({ where: { stageId }, data: { status: "approved", approvedBy: "zz", approvedAt: new Date() } });
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
  }
}

/** The secretary's browser on the new screen: a context with the service worker blocked (a save spec's rule), closed after. */
export async function withScoreEntry(
  browser: Browser,
  baseURL: string,
  testInfo: TestInfo,
  day: ScoreEntryDay,
  run: (screen: ScoreEntryPage, page: Page) => Promise<void>,
  viewport?: { width: number; height: number },
): Promise<void> {
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", ...(viewport ? { viewport } : {}) });
  try {
    await signIn(context, baseURL, day.club, day.eventId);
    const page = await context.newPage();
    const screen = new ScoreEntryPage(page);
    await screen.open(day.round1);
    await run(screen, page);
  } finally {
    await context.close();
  }
}

/**
 * THE CLUB'S PLAN HAS LAPSED, so the tournament is an archive (read-only, `ArchiveReadOnly`): the paid plan ended yesterday, as
 * `a-lapsed-club-cannot-close-a-round.spec.ts` sets it. Set-up only: what the archive does to the screen is the thing under test.
 */
export async function lapseTheClub(day: ScoreEntryDay): Promise<void> {
  const lapsedAt = new Date(Math.floor((Date.now() - 86_400_000) / 1000) * 1000);
  await prisma.subscription.updateMany({
    where: { organizationId: day.club.orgId },
    data: {
      plan: "free", status: "canceled", provider: "stripe", providerCustomerId: `cus_${day.club.mark}`, providerSubscriptionId: `sub_${day.club.mark}`,
      planTermsApply: true, lapsedAt, currentPeriodEnd: lapsedAt,
    },
  });
  await prisma.event.update({ where: { id: day.eventId }, data: { archivedAt: lapsedAt } });
}
