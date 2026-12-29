import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { openScreen, openFold } from "./index";
import { LAUNCH_LIST_HEADINGS } from "../../src/lib/domain/launch-lists";

/**
 * HOME, THE REDESIGNED SCREEN (R10a), as a person drives it: a page object so every spec that ports a Home job writes it once.
 * It reaches the screen at `consoleUrl("/dashboard", "build")` (the key is "building": only a build preview shows it). The
 * Share card is a section the phone folds, so it is opened through `openShare()` and every control is found INSIDE it, never
 * from `page`: "Save" and "Copy" are drawn more than once on the page.
 */
export class HomeScreen {
  constructor(readonly page: Page) {}

  /** Opens the redesigned screen and waits for it (the marker is drawn for staff, with the Share card). */
  async open(): Promise<void> {
    await openScreen(this.page, "/dashboard");
    await this.page.locator("[data-home-screen]").waitFor({ state: "attached" });
  }

  /** The Share section, opened (a phone folds it), and the card inside it. */
  async openShare(): Promise<Locator> {
    const section = this.page.locator('[data-section="home-share"]');
    await openFold(section.locator(":scope > button"));
    return section.locator("[data-share-card]");
  }

  /**
   * THE NOW PRESS WHILE THE JOB IS PUBLISHING (navigation slice S2; the shell's Launch, R10b, was replaced by it): drawn once, inside
   * the stepper, by `NowPress` (the strip's trailing action off the dashboard; the Now panel's button on it while Home is shown). Every
   * control is found INSIDE it (or inside the dialog it opens), never from `page`: the dashboard's card says Launch too when Home is off.
   */
  shellLaunch(): Locator {
    // The one on the screen: in the desktop frame (RD-15) the strip's is in the page for a phone and not drawn.
    return this.page.locator('[data-now-press][data-act="publish"]:visible');
  }

  /** The Now press: a button while the machine allows it, drawn refused (`aria-disabled`) while it does not (on the dashboard). */
  launchButton(): Locator {
    return this.shellLaunch().getByRole("button", { name: "Publish to players" });
  }

  /** The launch dialog the press opens (the only dialog open). */
  launchDialog(): Locator {
    return this.page.getByRole("dialog");
  }

  /** One of the dialog's three lists, by its heading. */
  launchList(dialog: Locator, which: keyof typeof LAUNCH_LIST_HEADINGS): Locator {
    return dialog.getByRole("region", { name: LAUNCH_LIST_HEADINGS[which] });
  }

  /** The one Save for who can see the board, inside the card. */
  save(card: Locator): Locator {
    return card.getByRole("button", { name: /^(Save who can see the leaderboard|Saved)$/ });
  }

  /** A choice of who can see the leaderboard, by its words. */
  visibility(card: Locator, label: RegExp | string): Locator {
    return card.getByRole("radio", { name: label });
  }

  /** A refusal beside the Save, found by its own element: the route announcer is an alert too. */
  refusal(card: Locator, text: RegExp | string): Locator {
    return card.locator("p[data-share-error]").filter({ hasText: text });
  }

  /** The Round Codes block, inside the card. */
  roundCodes(card: Locator): Locator {
    return card.locator("div", { has: this.page.locator(".card-title", { hasText: /^Round Codes$/ }) }).last();
  }

  /** The row of a round's code (the code is shown as AAAA-BBBB). */
  codeRow(card: Locator, shown: string): Locator {
    return this.roundCodes(card).locator("tr", { hasText: shown });
  }

  /** Presses Save and waits for the server's answer: the button settles on "Saved". */
  async saveAndWait(card: Locator): Promise<void> {
    await this.save(card).click();
    await expect(this.save(card)).toHaveText(/Saved/, { timeout: 20_000 });
  }
}

/**
 * WHERE THE NEW HOME SAYS WHAT THE OLD ONE SAID (K7 piece H2, the Dock; the design of 28 Dec 2026). Wherever `home` is shown
 * (`/dashboard?stepper=1&build=1`, and nowhere else while it is "building") the stepper draws no Now box and the status card no
 * kicker, chip, job line or filled press. The same things are said and pressed here, so a spec that held them there holds them here:
 *
 *   the job's line           the job card's heading (`#home-job`), under its kicker "Now · <stop>", "Needs you · <stop>" or "Waiting"
 *   a refusal                the machine's sentence under the heading (`[data-home-refusal]`)
 *   the one filled press     the Dock's (`.c-primary`), in the card: a link to the job's room, or the button that opens a box
 *   Publish beside a job     the Dock's outlined button, a live press that opens the box (refused: the reason first, and a way out)
 *   the phase word           the band's chip (`[data-home-phase]`)
 *   the club's other events  "Your other events" in the aside (it was the card named "What's next"), a folded row on a phone
 *
 * The plain `/dashboard` is still the old Home (`statusCard` in `end-early.ts`) until `home` is switched on.
 */
/** The aside's name for the list of the club's other events (`HOME_ASIDE_WORDS.others`, `HomeAside.tsx`), as a person reads it. */
export const OTHER_EVENTS = "Your other events";

export const homeJob = (page: Page): Locator => page.locator("main section.h-job");
/** The job's own line, said once: the card's heading. */
export const homeJobSays = (page: Page): Locator => page.locator("main #home-job");
/** "Now · Round 1", "Needs you · Publish", "Waiting". */
export const homeKicker = (page: Page): Locator => homeJob(page).locator("[data-home-kicker]");
/** Home's Dock, in the card. Not drawn at all where there is nothing to press and no line to say. */
export const homeDock = (page: Page): Locator => page.locator("main [data-home-dock] .r-dock");
/** The one filled press on Home. */
export const dockFilled = (page: Page): Locator => homeDock(page).locator(".c-primary");

/**
 * The club's OTHER events, opened as a person would: the aside's list is a folded row on a phone and stands open in a wide room.
 * Waits for the row first, so "not open" is read off a page that has drawn it.
 */
export async function otherEvents(page: Page): Promise<Locator> {
  const part = page.locator('main [data-home-part="others"]');
  await expect(part, "Home's aside does not list the club's other events").toBeVisible({ timeout: 30_000 });
  const list = part.getByRole("region", { name: OTHER_EVENTS });
  if (!(await list.isVisible())) await part.locator("summary").click();
  await expect(list, "the list of the club's other events did not open").toBeVisible();
  return list;
}
