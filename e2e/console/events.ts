import type { Locator, Page } from "@playwright/test";
import { consoleUrl } from "../../src/lib/console-url";
import { SCREENS_BUILT } from "./index";

/**
 * THE ONE CREATE (R5), as a person uses it, reached while the Events screen is only previewed. Create owns no route: it
 * is drawn by three doors, and each is a page object here.
 *
 *   gate     `/choose`, for a club with no event yet (and with the club-name question)
 *   events   `/tournaments`, for a club with events
 *   new      `/new`
 *
 * Every locator is scoped to the form's own marker, `[data-create-event="<door>"]`, never to the whole page: the
 * gate also draws other buttons, and the refusal is found by its own element (`[data-create-refusal]`), never by
 * `getByRole("alert")`, which Next's route announcer also answers to (`docs/claude/e2e-traps.md`).
 */
export const EVENTS_PATH = SCREENS_BUILT.events ?? "/tournaments";

export type Door = "gate" | "events" | "new";

const PATHS: Record<Door, string> = { gate: "/choose", events: EVENTS_PATH, new: "/new" };

/** The form, wherever its door draws it. */
export const form = (page: Page, door: Door): Locator => page.locator(`[data-create-event="${door}"]`);

/**
 * Opens a door as a building screen and waits for the form to be LIVE, not only visible: the form is server-drawn markup
 * until React has the page, and a press made before then is lost and a box filled before then is reset
 * (`docs/claude/e2e-traps.md`). `data-create-live` is set by the component once mounted; never `networkidle`.
 */
export async function open(page: Page, door: Door): Promise<Locator> {
  await page.goto(consoleUrl(PATHS[door], "build"));
  await form(page, door).waitFor({ state: "visible", timeout: 30_000 });
  await page.locator(`[data-create-event="${door}"][data-create-live="true"]`).waitFor({ state: "attached", timeout: 30_000 });
  return form(page, door);
}

/** A kind of event, by the word the club's country gives it. */
export const kind = (create: Locator, label: string | RegExp): Locator => create.getByRole("button", { name: label, exact: typeof label === "string" });

/** The first day's box. */
export const firstDay = (create: Locator): Locator => create.getByLabel(/^First (day|week)$/);

/** The "More than one day" box and the count it opens. */
export const moreThanOneDay = (create: Locator): Locator => create.getByLabel("More than one day");
export const howMany = (create: Locator): Locator => create.getByLabel(/^How many (days|weeks)\?$/);

/** The name box, pre-filled. */
export const name = (create: Locator): Locator => create.getByLabel("Name", { exact: true });

/** The button that makes it ("Create tournament", "Create charity day"). */
export const createButton = (create: Locator, what: string | RegExp = /^Create /): Locator =>
  create.getByRole("button", { name: what });

/** The "Set for you" list's lines, as read. */
export async function setForYou(create: Locator): Promise<string[]> {
  return create.locator("[data-set-for-you] li").allInnerTexts();
}

/** The refusal, said under the button. Found by its own marker. */
export const refusal = (create: Locator): Locator => create.locator("[data-create-refusal]");
