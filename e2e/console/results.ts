import { expect, type Locator, type Page } from "@playwright/test";
import { statusCard } from "../end-early";
import { live } from "../live";
import { dockFilled, homeDock, homeJob } from "./home";
import { openScreen, SCREENS_BUILT } from "./index";
import { faceDrawn } from "./which";

/**
 * THE REDESIGNED "RESULTS" SCREEN, AS A PERSON USES IT (R12): Reports & export with the one verb for releasing drawn above
 * the exports. Opens at its building address and finds the release card by its anchor and its words, never by a position.
 * The card writes nothing itself: its verb is a link to the machine's own press, so a spec that presses the press does it on
 * the screen that asks (the Dashboard), then looks here again.
 */
export class ResultsPage {
  constructor(readonly page: Page) {}

  static path(): string {
    return SCREENS_BUILT.results ?? "/reports";
  }

  async open(): Promise<void> {
    await openScreen(this.page, ResultsPage.path());
  }

  /** The release card, whatever state it is in (`ready`, `blocked`, `released`, `later`). */
  releaseCard(): Locator {
    return this.page.locator("[data-release-results]");
  }

  /** The one verb, as a link, when the results can be released. */
  releaseVerb(): Locator {
    return this.releaseCard().getByRole("link", { name: "Make results final" });
  }

  /**
   * THE PRESS THE VERB LEADS TO, on the Home that is drawn once `releaseVerb` has been pressed: a button in the machine's own words
   * that asks first. On the new Home it is the one filled press, in the Dock of the job card; on today's Home it is the button of the
   * "Tournament status" card. Which Home it must be is told by the screen's switch and the address (`faceDrawn`), never chosen here.
   */
  async finalPressOnHome(): Promise<Locator> {
    const face = await faceDrawn(this.page, "home", "Home, opened from Results to make the results final", { old: statusCard(this.page), new: homeJob(this.page) });
    if (face === "old") return statusCard(this.page).getByRole("button", { name: "Make results final" });
    const press = homeDock(this.page).getByRole("button", { name: "Make results final", exact: true });
    await expect(press, "Home's Dock does not offer to make the results final").toBeVisible({ timeout: 30_000 });
    await expect(press, "Make results final is not Home's one filled press").toHaveClass(/c-primary/);
    await live(dockFilled(this.page), "Make results final in Home's Dock");
    return press;
  }
}
