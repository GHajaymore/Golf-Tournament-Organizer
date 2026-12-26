import type { Locator, Page } from "@playwright/test";
import { consoleUrl } from "../../src/lib/console-url";
import { pressRadio } from "../press-radio";
import { SCREENS_BUILT } from "./index";

/**
 * THE ONE CREATE (R5), as a person uses it, reached while the Events screen is only previewed. Create owns no route: it
 * is drawn by four doors, and each is a page object here.
 *
 *   gate     `/choose`, for a club with no event yet (and with the club-name question)
 *   events   `/tournaments`, for a club with events
 *   home     `/dashboard`, while nothing is on at the club (Home's own next job)
 *   new      `/new`
 *
 * Every locator is scoped to the form's own marker, `[data-create-event="<door>"]`, never to the whole page: the
 * gate also draws other buttons, and the refusal is found by its own element (`[data-create-refusal]`), never by
 * `getByRole("alert")`, which Next's route announcer also answers to (`docs/claude/e2e-traps.md`).
 */
export const EVENTS_PATH = SCREENS_BUILT.events ?? "/tournaments";

export type Door = "gate" | "events" | "home" | "new";

const PATHS: Record<Door, string> = { gate: "/choose", events: EVENTS_PATH, home: "/dashboard", new: "/new" };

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

export type RowId = "what" | "when" | "where" | "tees";
const LABEL: Record<RowId, string> = { what: "What", when: "When", where: "Where", tees: "Tees" };
/** What each row's own Save says, as the dock draws it while that row is open. */
const SAVE: Record<Exclude<RowId, "tees">, string> = { what: "Save choice", when: "Save date", where: "Save course" };

/** One of the card's four lines. */
export const row = (create: Locator, id: RowId): Locator => create.locator(`[data-setup-row="${id}"]`);

/** Opens a line with its Change (or Choose), unless it is already open: one line is open at a time, the others close. */
export async function change(create: Locator, id: RowId): Promise<Locator> {
  const line = row(create, id);
  const press = line.getByRole("button", { name: new RegExp(`^(Change|Choose) ${LABEL[id]}$`) });
  if (await press.count()) await press.click();
  return line;
}

/** Saves the open line, by the dock's own button for it. */
export async function save(create: Locator, id: Exclude<RowId, "tees">): Promise<void> {
  await create.getByRole("button", { name: SAVE[id], exact: true }).click();
}

/** The event's name: the card's title. At the plan's limit the limit's own card is drawn above it, so it is the last. */
export const title = (create: Locator): Locator => create.locator('[data-look="card"] .c-title').last();

/** The name as it stands, read off the title: nothing is opened for it. */
export async function readName(create: Locator): Promise<string> {
  return (await title(create).innerText()).trim();
}

/** Changes the name by the title's own Change, and saves it. Another line holding an unsaved change must be saved first. */
export async function setName(create: Locator, text: string): Promise<void> {
  await create.getByRole("button", { name: "Change the name", exact: true }).click();
  await create.getByLabel("Name", { exact: true }).fill(text);
  await create.getByRole("button", { name: "Save name", exact: true }).click();
}

/** Chooses a kind of event on the What line (the words of `WHAT_OPTIONS`), without saving it. */
export async function chooseWhat(create: Locator, says: string | RegExp): Promise<void> {
  await change(create, "what");
  await pressRadio(create.getByRole("radio", { name: says }));
}

/** The When line's first-day box, opened. */
export async function firstDay(create: Locator): Promise<Locator> {
  await change(create, "when");
  return create.getByLabel(/^First (day|week)$/);
}

/** The When line's "More than one day" tick and the count it opens, opened. */
export async function moreThanOneDay(create: Locator): Promise<Locator> {
  await change(create, "when");
  return create.getByLabel("More than one day");
}
export const howMany = (create: Locator): Locator => create.getByLabel(/^How many (days|weeks)\?$/);

/** The button that makes it ("Create tournament", "Create charity day"): the dock's one filled press. */
export const createButton = (create: Locator, what: string | RegExp = /^Create /): Locator =>
  create.locator("[data-dock]").getByRole("button", { name: what });

/** The answers of the four lines, as read, each with the source under it. */
export async function answers(create: Locator): Promise<Record<RowId, string>> {
  const read = async (id: RowId) => (await row(create, id).innerText()).replace(/\s+/g, " ").trim();
  return { what: await read("what"), when: await read("when"), where: await read("where"), tees: await read("tees") };
}

/**
 * The refusal, said above the button where it was pressed (the dock's own, or the namesake question). Found by its own markers,
 * inside the form, never by `getByRole("alert")` across the page: Next's route announcer answers to that too.
 */
export const refusal = (create: Locator): Locator => create.locator('[data-room-state="refused"], [data-create-refusal]');
