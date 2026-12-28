import { expect, type Locator, type Page } from "@playwright/test";
import { mergesShown, type ScreenKey } from "../../src/lib/domain/console-merges";

/**
 * WHICH OF TWO SCREENS IS DRAWN, while a screen of the console has an old face and a new one (K-c). A spec that must prove the same
 * thing on both asks here, then reaches its control by that screen's own way in; what is stored, refused or said is asserted once,
 * for both.
 *
 * The face is TOLD, never picked up from the page (28 Dec 2026): `faceTold` reads it where the app does, from the screen's own switch
 * (`CONSOLE_SCREENS`) and whether the address carries the preview, and `faceDrawn` fails on the other one. A spec that took whichever
 * face it met passed a new screen shown to everybody before its day, and an old one left behind on the day.
 *
 * The answer is still a POSITIVE wait: one of the two markers must be SEEN before either is counted. A bare count straight after a
 * navigation reads "none" of a page that has not drawn. A page with neither fails here, and one with both does too: two faces of one
 * screen is a fault, never a choice.
 */
export type Face = "old" | "new";

/** The face `of` must have at this address. The frame round the rooms is new as soon as any room is. */
export function faceTold(address: string, of: ScreenKey | "frame"): Face {
  const shown = mergesShown(new URL(address).search, { owner: false });
  return (of === "frame" ? shown.size > 0 : shown.has(of)) ? "new" : "old";
}

/** Waits until a face of `what` is drawn, and fails unless it is the one the switch and the address say (`told`, or a room to ask of). */
export async function faceDrawn(page: Page, of: ScreenKey | "frame" | { told: Face }, what: string, faces: Record<Face, Locator>): Promise<Face> {
  const seen = (face: Face) => faces[face].filter({ visible: true });
  await expect(seen("old").or(seen("new")).first(), `${what}: neither the old screen nor the new one was drawn`).toBeVisible({ timeout: 30_000 });
  const told = typeof of === "object" ? of.told : faceTold(page.url(), of);
  const drawn = { old: (await seen("old").count()) > 0, new: (await seen("new").count()) > 0 };
  expect(drawn, `${what}: the ${told} screen should be drawn here, and only it (${new URL(page.url()).search || "no preview"})`).toEqual({ old: told === "old", new: told === "new" });
  return told;
}
