import { expect, type Locator, type Page } from "@playwright/test";
import { statusCard } from "../end-early";
import { live } from "../live";
import { dockFilled, homeDock, homeJob } from "./home";
import { openScreen, SCREENS_BUILT } from "./index";
import { faceDrawn } from "./which";

/**
 * THE REDESIGNED "RESULTS" SCREEN, AS A PERSON USES IT (R12): where the results stand, the sheet that prints, its exports, and the
 * event's one job in the Dock. Opens at its building address and finds the release line by its anchor and its words, never by a position.
 * The room writes nothing itself: the Dock's press leads to the machine's own press, so a spec that presses it does it on
 * the screen that asks (Home), then looks here again.
 */
export class ResultsPage {
  constructor(readonly page: Page) {}

  static path(): string {
    return SCREENS_BUILT.results ?? "/reports";
  }

  async open(): Promise<void> {
    await openScreen(this.page, ResultsPage.path());
  }

  /** The release line, whatever state it is in (`ready`, `blocked`, `final`, `later`). */
  releaseCard(): Locator {
    return this.page.locator("[data-release-results]");
  }

  /** The Dock's press, when the results can be made final. */
  releaseVerb(): Locator {
    return this.page.locator("main .r-dock").getByRole("link", { name: "Go to Home to make results final" });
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
