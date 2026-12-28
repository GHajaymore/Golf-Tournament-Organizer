import { expect, type Locator } from "@playwright/test";

/**
 * WHICH OF TWO SCREENS IS DRAWN, while a screen of the console has an old face and a new one (K-c). A spec that must prove the same
 * thing on both asks here, then reaches its control by that screen's own way in; what is stored, refused or said is asserted once,
 * for both.
 *
 * The answer is a POSITIVE wait: one of the two markers must be SEEN before either is counted. A bare count straight after a
 * navigation reads "none" of a page that has not drawn, and would send every spec down the old path. A page with neither fails here,
 * and one with both does too: two faces of one screen is a fault, never a choice.
 */
export type Face = "old" | "new";

export async function faceDrawn(what: string, faces: Record<Face, Locator>): Promise<Face> {
  const seen = (face: Face) => faces[face].filter({ visible: true });
  await expect(seen("old").or(seen("new")).first(), `${what}: neither the old screen nor the new one was drawn`).toBeVisible({ timeout: 30_000 });
  const [was, now] = [await seen("old").count(), await seen("new").count()];
  expect(was > 0 && now > 0, `${what}: the old screen and the new one are drawn together`).toBe(false);
  return now > 0 ? "new" : "old";
}
