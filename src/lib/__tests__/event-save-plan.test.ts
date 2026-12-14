import { describe, it, expect } from "vitest";
import { blockSave, playSettingsDirty, playSettingsToSave } from "@/components/event/event-save-plan";

/** Switched off: every block is drawn on the old card. */
const ALL_HERE = { teesHere: true, howInHere: true, shareHere: true };

describe("Players & scoring does not write back the policy Event keeps", () => {
  const form = { teePolicy: "one", scoreEntryBy: "players" };
  const stored = { teePolicy: "flight", scoreEntryBy: "players" };
  it("with the tees on Event the payload leaves the policy out and the card is not 'unsaved' for it", () => {
    expect(playSettingsToSave(form, { ...ALL_HERE, teesHere: false })).toEqual({ scoreEntryBy: "players" });
    expect(playSettingsDirty(form, stored, { ...ALL_HERE, teesHere: false })).toBe(false);
  });
  it("CONTROL: with the tees drawn here the policy is sent and counts", () => {
    expect(playSettingsToSave(form, ALL_HERE)).toEqual(form);
    expect(playSettingsDirty(form, stored, ALL_HERE)).toBe(true);
    expect(playSettingsDirty({ ...form, scoreEntryBy: "staff" }, stored, { ...ALL_HERE, teesHere: false })).toBe(true);
  });
});

describe("one line of Event details sends its own setting and no other", () => {
  const form = { teePolicy: "own", playerAccess: "both", attendanceMode: "everyone", leaderboardVisibility: "public", scoreEntryBy: "players" };
  it("by the block that owns it", () => {
    expect(blockSave(form, "tees")).toEqual({ teePolicy: "own" });
    expect(blockSave(form, "share")).toEqual({ leaderboardVisibility: "public" });
    expect(blockSave(form, "howIn")).toEqual({ playerAccess: "both", attendanceMode: "everyone" });
  });
});
