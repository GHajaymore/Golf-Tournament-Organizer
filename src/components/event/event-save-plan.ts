/**
 * WHICH SCREEN SAVES WHICH SETTING. In a module with NO directive, so every screen and a test can read it. Event details saves one
 * line at a time (RD-07), so the one Save's plan that gave this file its name is gone; the settings' one-writer rule stays.
 */

/** The three blocks lifted out of `PlaySettings`, each written by one screen per state. */
export type SettingsBlock = "tees" | "howIn" | "share";

/**
 * THE STORED SETTINGS EACH LIFTED BLOCK WRITES (R10a, the stale-copy rule written once). `saveTournamentSettings` merges a
 * `Partial`, so a screen that sends a field it does not draw can undo, from its copy taken at page load, a change made on the
 * screen that DOES draw it. Each stored setting has one writer per state: the block's own room while it is shown, the old
 * card otherwise. In a module with NO directive, so every screen and a test can read it.
 */
export const BLOCK_KEYS: Readonly<Record<SettingsBlock, readonly string[]>> = {
  tees: ["teePolicy"],
  howIn: ["playerAccess", "attendanceMode"],
  share: ["leaderboardVisibility"],
};

/** Where each lifted block is drawn on THIS screen (`PlaySettings`'s three booleans). Switched off, all three are true. */
export interface BlocksHere {
  teesHere: boolean;
  howInHere: boolean;
  shareHere: boolean;
}

/** The keys of every block that is NOT drawn here: this screen neither sends nor counts them. */
function leftOut(here: BlocksHere): ReadonlySet<string> {
  const out = new Set<string>();
  if (!here.teesHere) for (const k of BLOCK_KEYS.tees) out.add(k);
  if (!here.howInHere) for (const k of BLOCK_KEYS.howIn) out.add(k);
  if (!here.shareHere) for (const k of BLOCK_KEYS.share) out.add(k);
  return out;
}

/**
 * WHAT "PLAYERS & SCORING" SENDS (R3). While Event draws the tees' policy (`teesHere` false on the old card), the old card
 * must not write it back from its own stale copy: the policy is left out of the payload (`saveTournamentSettings` merges a
 * `Partial`, so the stored value stands) and out of its idea of "unsaved". The same holds for each block not drawn here.
 */
export function playSettingsToSave<T extends object>(form: T, here: BlocksHere): Partial<T> {
  const out = leftOut(here);
  if (out.size === 0) return form;
  const rest = { ...form } as Record<string, unknown>;
  for (const k of out) delete rest[k];
  return rest as Partial<T>;
}

export function playSettingsDirty<T extends object>(form: T, stored: T, here: BlocksHere): boolean {
  const out = leftOut(here);
  return (Object.keys(form) as (keyof T & string)[]).some((k) => (out.has(k) ? false : form[k] !== stored[k]));
}

/** What ONE block's card saves: only that block's keys, never the whole copy it holds. */
export function blockSave<T extends object>(form: T, block: SettingsBlock): Partial<T> {
  const mine = new Set(BLOCK_KEYS[block]);
  const only: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(form)) if (mine.has(k)) only[k] = v;
  return only as Partial<T>;
}
