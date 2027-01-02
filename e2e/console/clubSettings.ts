import { expect, type Locator, type Page } from "@playwright/test";
import { consoleUrl } from "../../src/lib/console-url";
import { SCREENS_BUILT, openFold } from "./index";
import { openSettingsTab } from "../settings-tabs";
import { faceDrawn, type Face } from "./which";

/**
 * CLUB SETTINGS' STAFF & ACCESS (R7), as a person uses it: `/organization#access`, reached while the redesign is
 * only previewed. Two sections sit in the tab, each a kit `SectionFold` (a phone folds the one that does not need
 * you): "On this event" is this tournament's helpers (what `/access` was), "Club staff" is the club's own list.
 */
export const CLUB_SETTINGS_PATH = SCREENS_BUILT.clubSettings ?? "/organization";

/** One of the room's seven lines, by its section's id (`identity`, `theme`, `defaults`, `handicaps`, `money`, `plan`, `access`). */
export const settingsLine = (page: Page, id: string): Locator => page.locator(`main .club-room > section[data-section="${id}"] > button`);
/** All of them, top to bottom. */
export const settingsLines = (page: Page): Locator => page.locator("main .club-room > section[data-section] > button");

/** Opens Club settings as a building screen at `hash` ("" for none) and waits until its lines have settled. Nothing is opened. */
export async function openClubSettings(page: Page, hash = ""): Promise<void> {
  await page.goto(consoleUrl(`${CLUB_SETTINGS_PATH}${hash}`, "build"));
  await expect(settingsLines(page)).toHaveCount(7);
  for (const line of await settingsLines(page).all()) await expect(line).toHaveAttribute("data-fold-ready", "true");
}

/** Opens Club settings as a building screen, on its Staff & access tab. Returns the tab's panel. */
export async function openStaffAndAccess(page: Page): Promise<Locator> {
  await page.goto(consoleUrl(`${CLUB_SETTINGS_PATH}#access`, "build"));
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("h1").first().waitFor({ state: "visible" });
  return openSettingsTab(page, "Staff & access");
}

/** One section of Staff & access, opened if a phone folded it, and the section returned (find controls INSIDE it). */
export async function openAccessSection(page: Page, which: "event" | "club"): Promise<Locator> {
  const section = page.locator(`section[data-section="access-${which}"]`);
  await openFold(section.locator("button[aria-expanded]").first());
  return section;
}

/** Opens a named tab of Club settings, as a building screen, and returns its panel. */
export async function openClubTab(page: Page, label: string): Promise<Locator> {
  await page.goto(consoleUrl(CLUB_SETTINGS_PATH, "build"));
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("h1").first().waitFor({ state: "visible" });
  return openSettingsTab(page, label);
}

/**
 * TODAY'S CLUB SETTINGS, AND THE ROOM THAT TAKES ITS PLACE, which stands behind its switch (the room's row 14). An older spec that
 * presses Club settings walks both: it goes to `look.at(path)`, asks `clubSettingsFace` which one was drawn, and opens a section by
 * `openSettingsTab`, which presses a tab in one and a line in the other. What is stored, refused or said is asserted once, for both.
 */
export type ClubSettingsLook = { where: string; at: (path: string) => string };
export const TODAYS_CLUB_SETTINGS: ClubSettingsLook = { where: "", at: (path) => path };
export const THE_CLUB_SETTINGS_ROOM: ClubSettingsLook = { where: "@redesign, in the room: ", at: (path) => consoleUrl(path, "build") };
export const CLUB_SETTINGS_LOOKS: readonly ClubSettingsLook[] = [TODAYS_CLUB_SETTINGS, THE_CLUB_SETTINGS_ROOM];

/** Which Club settings is drawn: the one the address and the room's switch say, and only it. The room's lines have settled. */
export async function clubSettingsFace(page: Page): Promise<Face> {
  const face = await faceDrawn(page, "clubSettings", "Club settings", { old: page.locator("main [role=tab]").first(), new: settingsLines(page).first() });
  if (face === "new") for (const line of await settingsLines(page).all()) await expect(line).toHaveAttribute("data-fold-ready", "true");
  return face;
}

/**
 * THE CLUB'S OWN STAFF LIST, IN WHICHEVER CLUB SETTINGS IS DRAWN: under the Staff & access tab on today's screen; in the room, inside
 * "Club staff" under the Staff & access line, opened if a phone folded it. Rows and presses are found INSIDE what is returned: the
 * room lists this tournament's helpers beside it, and the same person can stand in both.
 */
export async function openClubStaff(page: Page): Promise<Locator> {
  const panel = await openSettingsTab(page, "Staff & access");
  return (await clubSettingsFace(page)) === "new" ? openAccessSection(page, "club") : panel;
}

/**
 * Staff & access says somebody waits, before it is opened: its tab counts them to a screen reader ("(2 waiting)"), its line in the
 * room is marked Needs you and says `inTheRoom` ("2 asked to join"; for a same-name notice alone, the staff count it always says).
 */
export async function expectWaiting(page: Page, count: number, inTheRoom: string | RegExp): Promise<Face> {
  const face = await clubSettingsFace(page);
  if (face === "new") {
    await expect(settingsLine(page, "access"), "somebody waits, and the line of Staff & access is not marked").toContainText("Needs you");
    await expect(settingsLine(page, "access"), "the line of Staff & access does not say who waits").toContainText(inTheRoom);
  } else {
    await expect(page.getByRole("tab", { name: new RegExp(`^Staff & access \\(${count} waiting\\)`) }), `the tab does not say ${count} waiting`).toBeVisible();
  }
  return face;
}
