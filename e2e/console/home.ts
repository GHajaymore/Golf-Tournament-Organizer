import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { openScreen, openFold } from "./index";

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
