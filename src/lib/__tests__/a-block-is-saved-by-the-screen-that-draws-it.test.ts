import { describe, it, expect } from "vitest";
import { BLOCK_KEYS, blockSave, playSettingsDirty, playSettingsToSave, type SettingsBlock } from "@/components/event/event-save-plan";
import { DEFAULT_SETTINGS, type TournamentSettings } from "@/lib/tournament-settings";

/**
 * A SETTING HAS ONE WRITER PER STATE (R10a, the stale-copy rule).
 *
 * `saveTournamentSettings` merges a `Partial`. A screen that sends a field it does not draw writes it back from its copy
 * taken at page load, and undoes a change made on the screen that DOES draw it since. So each lifted block's keys are sent
 * only by the screen that draws the block: the old card (`playSettingsToSave`) leaves out every block drawn elsewhere, and a
 * block's own card (`blockSave`) sends only its keys. Switched off, all three flags are true and the payload is the whole form.
 */

const form: TournamentSettings = { ...DEFAULT_SETTINGS };
const BLOCKS = Object.keys(BLOCK_KEYS) as SettingsBlock[];
const FLAG: Record<SettingsBlock, "teesHere" | "howInHere" | "shareHere"> = { tees: "teesHere", howIn: "howInHere", share: "shareHere" };

describe("the old card sends exactly the keys of the blocks it draws", () => {
  it("CONTROL: every block's keys are in the form, so a missing one proves something", () => {
    for (const b of BLOCKS) for (const k of BLOCK_KEYS[b]) expect(k in form, k).toBe(true);
  });

  for (let mask = 0; mask < 8; mask++) {
    const here = { teesHere: !!(mask & 1), howInHere: !!(mask & 2), shareHere: !!(mask & 4) };
    it(`teesHere=${here.teesHere} howInHere=${here.howInHere} shareHere=${here.shareHere}`, () => {
      const sent = playSettingsToSave(form, here);
      for (const b of BLOCKS) {
        for (const k of BLOCK_KEYS[b]) expect(k in sent, `${k} under ${FLAG[b]}=${here[FLAG[b]]}`).toBe(here[FLAG[b]]);
      }
      // What did not leave is always sent.
      expect("scoreEntryBy" in sent).toBe(true);
      // And a block drawn elsewhere never makes this card "unsaved".
      for (const b of BLOCKS) {
        const stale = { ...form, [BLOCK_KEYS[b][0]]: "somebody-else-changed-it" } as typeof form;
        expect(playSettingsDirty(stale, form, here), `${b} counted as dirty`).toBe(here[FLAG[b]]);
      }
    });
  }

  it("switched off (all three here) the payload is today's whole form, not a copy", () => {
    expect(playSettingsToSave(form, { teesHere: true, howInHere: true, shareHere: true })).toBe(form);
  });
});

describe("a block's own card sends only that block's keys", () => {
  for (const b of BLOCKS) {
    it(b, () => {
      expect(Object.keys(blockSave(form, b)).sort()).toEqual([...BLOCK_KEYS[b]].sort());
    });
  }
});
