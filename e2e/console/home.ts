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
