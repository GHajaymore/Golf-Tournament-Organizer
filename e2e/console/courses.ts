import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { consoleUrl } from "../../src/lib/console-url";
import { live } from "../live";
import { SCREENS_BUILT, openDisclosure } from "./index";

/**
 * THE CLUB'S COURSES ROOM (R2; page 84), as a person uses it: `/courses`, reached while it is only previewed. One card: a line for
 * each course, its presses inside the one that is open, and one press at the foot (the Dock). Tournament details keeps the list in
 * today's look, and the specs that walk it there find it by its own card.
 */
export const COURSES_PATH = SCREENS_BUILT.courses ?? "/courses";

/** Opens the screen as a building screen, optionally sent from another screen (`?from=`) or for one course (`?course=`), and returns its room. */
export async function openCourses(page: Page, from?: string, course?: string): Promise<Locator> {
  const asks = [from ? `from=${encodeURIComponent(from)}` : "", course ? `course=${encodeURIComponent(course)}` : ""].filter(Boolean).join("&");
  await page.goto(consoleUrl(asks ? `${COURSES_PATH}?${asks}` : COURSES_PATH, "build"));
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("h1").first().waitFor({ state: "visible" });
  return library(page);
}

/** The room on the page: the card, its list and its foot. */
export function library(page: Page): Locator {
  return page.locator("[data-courses-screen]");
}

/** The one press of the room, and the line beside it. */
export const coursesDock = (page: Page): Locator => page.locator("[data-courses-screen] [data-dock]");

/** A course's line in the list, by its name. */
export const courseLine = (page: Page, name: string): Locator => library(page).locator("tr[data-course-line]").filter({ hasText: name }).first();

/**
 * Opens a course's line (Change; Open for somebody who only reads) where it is shut, and returns what it holds. One is open at a time.
 * No Change is taken within a second of the last, so the one opener presses until the line says it is open, as a person does.
 */
export async function openCourse(page: Page, name: string): Promise<Locator> {
  const press = courseLine(page, name).getByRole("button");
  await live(press, `the press on ${name}'s line`);
  await openDisclosure(press);
  const open = library(page).locator("td.r-course-open");
  await expect(open, `${name} did not open`).toBeVisible();
  return open;
}

/**
 * Confirms the removal Remove has just asked for in the open course. "Remove the course" comes up where Remove stood, so for a second
 * it takes nothing; a person reads it first, and so does this.
 */
export async function confirmRemove(page: Page): Promise<void> {
  const sure = library(page).getByRole("button", { name: "Remove the course", exact: true });
  await expect(sure, "Remove did not ask before removing").toBeVisible();
  await page.waitForTimeout(1_200);
  await sure.click();
}

/** Presses the foot's press by its words, once it takes a press: for a second after it becomes another act it takes nothing. */
export async function pressTheFoot(page: Page, name: string): Promise<void> {
  const press = coursesDock(page).getByRole("button", { name, exact: true });
  await live(press, `the foot's ${name}`);
  await expect(press, `the foot's ${name} takes no press`).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  await press.click();
}

/** The "Back to …" link a screen offers when a person was sent here. */
export function backLink(page: Page, name: string | RegExp): Locator {
  return page.getByRole("link", { name: typeof name === "string" ? `Back to ${name}` : name });
}
