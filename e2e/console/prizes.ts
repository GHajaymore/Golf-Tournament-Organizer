import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { consoleUrl } from "../../src/lib/console-url";
import { live } from "../live";
import { SCREENS_BUILT, openFold } from "./index";

/**
 * PRIZES & SIDE GAMES, THE OFFER HALF (R8a), as a person drives it: `/prizes` reached while it is only previewed
 * (`consoleUrl("/prizes", "build")`, the key is "building"). The list, its boxes and its foot are the room's (PrizesRoom);
 * the pots and the side games are the old screen's own cards, so a spec finds each of those by the name the old screen gave it.
 */
export const PRIZES_PATH = SCREENS_BUILT.prizes ?? "/prizes";

export class PrizesScreen {
  constructor(readonly page: Page) {}

  /**
   * Opens the redesigned screen (optionally on one round), waits for its marker, and opens every skins pot and the side games, each of
   * which is one line until it is pressed. `folds: "as they arrive"` leaves them as the page drew them.
   */
  async open(round?: string, { folds = "opened" }: { folds?: "opened" | "as they arrive" } = {}): Promise<void> {
    const path = round ? `${PRIZES_PATH}?round=${encodeURIComponent(round)}` : PRIZES_PATH;
    await this.page.goto(consoleUrl(path, "build"));
    await this.page.locator("[data-prizes-screen]").waitFor({ state: "visible" });
    if (folds === "opened") await this.openGames();
  }

  /** The lines of the round's games: one for each skins pot, then "Side games". A round that can hold none has none. */
  gameLines(): Locator {
    return this.room().locator("#side-games [data-section] > button[aria-expanded]");
  }

  gameLine(name: string | RegExp): Locator {
    return this.gameLines().filter({ hasText: name });
  }

  /** Every one of them opened, after the page was opened or loaded again. */
  async openGames(): Promise<void> {
    for (const line of await this.gameLines().all()) await openFold(line);
  }

  /** The whole card with its foot. */
  room(): Locator {
    return this.page.locator("[data-prizes-screen]");
  }

  /** The Dock: what is next, or Cancel and "Add the prize" while one is being added. */
  foot(): Locator {
    return this.room().locator("[data-dock]");
  }

  /** A press in the foot, once it takes one: it is quiet for a second after it becomes another act. */
  async footPress(name: string): Promise<Locator> {
    const press = this.foot().getByRole("button", { name, exact: true }).or(this.foot().getByRole("link", { name, exact: true }));
    await expect(press).toBeVisible({ timeout: 20_000 });
    await expect(press).not.toHaveAttribute("aria-disabled", "true");
    return press;
  }

  /** The prizes, a line each. */
  lines(): Locator {
    return this.room().getByRole("list", { name: "Prizes", exact: true }).getByRole("listitem");
  }

  line(category: string): Locator {
    return this.lines().filter({ hasText: category });
  }

  /** The ready lists and the three boxes: open already where there is no prize, and behind "Add a prize" where there is. */
  adding(): Locator {
    return this.room().getByRole("group", { name: "Add a prize", exact: true });
  }

  async openAdding(): Promise<Locator> {
    const press = this.room().getByRole("button", { name: "Add a prize", exact: true });
    await expect(this.adding().or(press)).toBeVisible();
    await live(this.adding().or(press), "adding a prize");
    if (await press.isVisible()) await press.click();
    await expect(this.adding()).toBeVisible();
    return this.adding();
  }

  /** A category and an amount typed, and the press at the foot. */
  async add(category: string, amount: string): Promise<void> {
    const boxes = await this.openAdding();
    await boxes.getByLabel("Category").fill(category);
    await boxes.getByLabel(/^Amount \(/).fill(amount);
    await (await this.footPress("Add the prize")).click();
  }

  /** Nothing in the room is on its way, so the page may be loaded again. */
  async settled(): Promise<void> {
    await expect(this.room().getByText(/^(Saving|Adding)(…)?$/), "the room is still saving").toHaveCount(0, { timeout: 20_000 });
  }

  /** "How money works here": one line with the answer in it, open as the page opens while nobody has answered. */
  moneySetup(): Locator {
    return this.page.locator("#money-setup");
  }

  moneyLine(): Locator {
    return this.moneySetup().getByRole("button", { name: /^How money works here/ });
  }

  /**
   * Opens it where it is folded, and returns it. It presses the fold's own line only when that says `aria-expanded="false"`,
   * then asserts it is open: a control inside is then located INSIDE it.
   */
  async openMoneySetup(): Promise<Locator> {
    const section = this.moneySetup();
    const line = this.moneyLine();
    await expect(line, "the money setup has no line to open").toBeVisible();
    await openFold(line);
    return section;
  }

  /** The skins pot's card on the screen: the one with a buy-in box. */
  skinsCard(): Locator {
    return this.page.locator(".card", { has: this.page.getByLabel(/^Buy-in \(/) }).first();
  }

  /** The prize list's amount box for a category (the row is drawn for a wide and a narrow screen; one is visible). */
  amountFor(category: string): Locator {
    return this.page.getByLabel(`Amount for ${category}`).locator("visible=true");
  }

  /** The winner picker of a prize line, the visible one. */
  winnerOf(category: string): Locator {
    return this.page.getByLabel(`Winner of ${category}`).locator("visible=true");
  }
}
