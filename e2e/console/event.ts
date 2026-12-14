import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { openScreen, openDisclosure } from "./index";

/**
 * EVENT DETAILS, THE REDESIGNED SCREEN (RD-07), as a person drives it: a page object so every spec that ports an Event job writes it
 * once. It reaches the screen at `consoleUrl("/event", "build")` (the key is "building": only a build preview shows it).
 *
 * One card: four lines, each with one Change, and the rest under the one closed Customise. A line's Save and Cancel are the dock's, and
 * what was saved is said at the top of the card. Every locator is inside the screen's own marker.
 */
export type RowId = "name" | "date" | "course" | "tees" | "kind" | "days" | "courses" | "other-tees" | "result" | "scores" | "leaderboard" | "sign-in" | "money";

/** Each line's label, as its Change names it, and the dock's word for its Save. */
const LINES: Record<RowId, { label: string; save: string }> = {
  name: { label: "Name", save: "Save name" },
  date: { label: "Date", save: "Save date" },
  course: { label: "Course", save: "Save course" },
  tees: { label: "Tees", save: "Save tees" },
  kind: { label: "Kind", save: "Save kind" },
  days: { label: "Days", save: "Save days" },
  courses: { label: "Courses", save: "Save courses" },
  "other-tees": { label: "Other tees", save: "Save choice" },
  result: { label: "Result", save: "Save choice" },
  scores: { label: "Scores", save: "Save scores" },
  leaderboard: { label: "Leaderboard", save: "Save leaderboard" },
  "sign-in": { label: "Sign-in", save: "Save sign-in" },
  money: { label: "Money", save: "Save money" },
};
const CORE: readonly RowId[] = ["name", "date", "course", "tees"];

export class EventScreen {
  constructor(readonly page: Page) {}

  root(): Locator {
    return this.page.locator("[data-event-screen]");
  }

  /** The card is drawn AND React has it: a press before that is lost (`docs/claude/e2e-traps.md`). */
  async ready(): Promise<void> {
    await this.page.locator('[data-event-screen][data-event-live="true"]').waitFor({ state: "visible", timeout: 30_000 });
  }

  /** Opens the redesigned screen and waits for it. `asked` is what another screen's link carries: "?open=tees", "#default-tee". */
  async open(asked = ""): Promise<void> {
    await openScreen(this.page, `/event${asked}`);
    await this.ready();
  }

  /** What a fresh load shows: what is stored, and nothing half chosen. */
  async reload(): Promise<void> {
    await this.page.reload();
    await this.ready();
  }

  row(id: RowId): Locator {
    return this.root().locator(`[data-setup-row="${id}"]`);
  }

  /** What a line's Change opened. */
  editor(id: RowId): Locator {
    return this.row(id).locator(".r-editor");
  }

  changePress(id: RowId): Locator {
    return this.row(id).getByRole("button", { name: new RegExp(`^(Change|Choose) ${LINES[id].label}$`) });
  }

  customise(): Locator {
    return this.root().getByRole("button", { name: /^Customi[sz]e this event/ });
  }

  /** Opens a line with its Change (Customise first, where it is under it), unless it is open already. Hands back its editor. */
  async change(id: RowId): Promise<Locator> {
    if (!CORE.includes(id)) await openDisclosure(this.customise());
    await this.row(id).waitFor({ state: "visible" });
    const press = this.changePress(id);
    if ((await this.editor(id).count()) === 0) await press.click();
    await expect(this.editor(id), `${LINES[id].label} did not open`).toBeVisible();
    return this.editor(id);
  }

  dock(): Locator {
    return this.root().locator("[data-dock]");
  }

  /** The open line's Save, in the dock. */
  save(id: RowId): Locator {
    return this.dock().getByRole("button", { name: LINES[id].save, exact: true });
  }

  /** Any line's Save: none is offered while no line is open. */
  anySave(): Locator {
    return this.dock().getByRole("button", { name: /^Save / });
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

  /** One set of tees, in the open Tees line. */
  tee(name: string): Locator {
    return this.editor("tees").getByRole("radio", { name: new RegExp(`^${name}\\b`) });
  }

  /** Presses the open line's Save, and waits until the server has answered: the line is shut and the card says it is saved. */
  async saveAndWait(id: RowId): Promise<void> {
    await this.save(id).click();
    await this.saved(id);
  }

  async saved(id: RowId): Promise<void> {
    await expect(this.said(), `${LINES[id].save} was not answered`).toContainText(/saved for this event/, { timeout: 20_000 });
    await expect(this.editor(id)).toHaveCount(0);
  }
}
