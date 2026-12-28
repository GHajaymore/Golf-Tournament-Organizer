import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { openDisclosure, openScreen } from "./index";
import { faceDrawn } from "./which";

/**
 * ROUNDS & FORMATS, THE REDESIGNED SCREEN (RD-08), as a person drives it: a page object so every spec that ports a Rounds job writes
 * the job once. It reaches the screen at `consoleUrl("/stages", "build")` (the key is "building": only a build preview shows it).
 *
 * One card: a line for each round, then the conditions of play, each with one Change, and the rest under the one closed Customize. A
 * line's Save and Cancel are the dock's, and what was saved is said at the top of the card. Every locator is inside the screen's marker.
 */

/** The lines under Customize. */
const MORE = ["who-scores", "records", "kept-by", "single-match", "deadlines", "sign-up", "third", "next-draw", "handicaps", "on-the-day"] as const;
export type MoreRow = (typeof MORE)[number];
/** The card's other lines, by their own names. A round's is found by its label (`round("Round 1")`). */
export type RoundsRow = MoreRow | "add-round" | "every" | "dates" | "strokes" | "scoring" | "allowance" | "balls" | "cut" | "points" | "level" | "table" | "ties" | "carry" | "result" | "to-win" | "draw" | "play-by" | "flights" | "cards" | "results";

export class RoundsScreen {
  constructor(readonly page: Page) {}

  root(): Locator {
    return this.page.locator("[data-rounds-screen]");
  }

  /** The card is drawn AND React has it: a press before that is lost (`docs/claude/e2e-traps.md`). */
  async ready(): Promise<void> {
    await this.page.locator('[data-rounds-screen][data-rounds-live="true"]').waitFor({ state: "visible", timeout: 30_000 });
  }

  /** Opens the redesigned screen and waits for it. `asked` is what another screen's link carries: "?round=…", "?open=cut". */
  async open(asked = ""): Promise<void> {
    await openScreen(this.page, `/stages${asked}`);
    await this.ready();
  }

  /** What a fresh load shows: what is stored, and nothing half chosen. */
  async reload(): Promise<void> {
    await this.page.reload();
    await this.ready();
  }

  row(id: RoundsRow): Locator {
    return this.root().locator(`[data-setup-row="${id}"]`);
  }

  /** One round's own line, by its name ("Round 1", "Week 2"). */
  round(label: string): Locator {
    // The label is held on one line by a space that does not break, so it is matched as any space.
    const said = new RegExp(`^${label.replace(/ /g, "\\s")}$`);
    return this.root()
      .locator('[data-setup-row^="round-"]')
      .filter({ has: this.page.locator(".c-lab", { hasText: said }) });
  }

  customise(): Locator {
    return this.root().getByRole("button", { name: /^Customi[sz]e these rounds/ });
  }

  /** A line's one press: Change, Choose while it is asked for, Correct once it has scores, or Details. */
  press(line: Locator): Locator {
    return line.locator(".r-row").getByRole("button", { name: /^(Change|Choose|Correct|Details)\b/ });
  }

  editorOf(line: Locator): Locator {
    return line.locator(".r-editor");
  }

  /** Opens a line (Customize first, where it is under it), unless it is open already. Hands back its editor. */
  async change(which: RoundsRow | Locator): Promise<Locator> {
    if (typeof which === "string" && (MORE as readonly string[]).includes(which)) await openDisclosure(this.customise());
    const line = typeof which === "string" ? this.row(which) : which;
    await line.waitFor({ state: "visible" });
    if ((await this.editorOf(line).count()) === 0) await this.press(line).click();
    await expect(this.editorOf(line), "the line did not open").toBeVisible();
    return this.editorOf(line);
  }

  /** The quiet press that opens the line for a new round. */
  addPress(): Locator {
    return this.root().locator(".r-rows").getByRole("button", { name: "Add a round", exact: true });
  }

  async add(): Promise<Locator> {
    if ((await this.editorOf(this.row("add-round")).count()) === 0) await this.addPress().click();
    await expect(this.editorOf(this.row("add-round")), "the line for a new round did not open").toBeVisible();
    return this.editorOf(this.row("add-round"));
  }

  dock(): Locator {
    return this.root().locator("[data-dock]");
  }

  /** The open line's Save, in the dock, by its whole name ("Save the cut"). */
  save(name: string): Locator {
    return this.dock().getByRole("button", { name, exact: true });
  }

  /** The room's filled buttons: there is never more than one. */
  filled(): Locator {
    return this.root().locator(".c-primary");
  }

  /** What the card says once something was saved, or a line was fixed under the person who had it open. */
  said(): Locator {
    return this.root().locator('[role="status"].r-status');
  }

  /** A refusal, over the dock, by its own marker: the route announcer is an alert too. */
  refusal(): Locator {
    return this.root().locator('[data-room-state="refused"]');
  }

  /** The card's notes under the lines: each reason something is fixed, once. */
  lockNotes(): Locator {
    return this.root().locator('[data-room-state="locked"]');
  }

  /** Presses the open line's Save, and waits until the server has answered: the card says so and the line is shut. */
  async saveAndWait(button: string, words: string): Promise<void> {
    await this.save(button).click();
    await expect(this.said(), `${button} was not answered`).toContainText(words, { timeout: 20_000 });
    await expect(this.root().locator(".r-editor"), `${button}: the line stayed open`).toHaveCount(0);
  }

  /** The event's scoring and who keeps the card: today's own tile, in the "Who scores" line. Opens the line first. */
  async scoringTile(): Promise<Locator> {
    return (await this.change("who-scores")).locator("[data-scoring-tile]");
  }
}

/**
 * Rounds & formats is open, at the address everybody has: the new card, live, where it is drawn; null where it is still the old screen,
 * known by its rounds' cards, or by `old` where the event has no round yet.
 */
export async function newRoundsDrawn(page: Page, old: Locator = page.locator('main [id^="round-"]')): Promise<RoundsScreen | null> {
  const card = new RoundsScreen(page);
  if ((await faceDrawn(page, "rounds", "Rounds & formats", { old, new: card.root() })) === "old") return null;
  await card.ready();
  return card;
}
