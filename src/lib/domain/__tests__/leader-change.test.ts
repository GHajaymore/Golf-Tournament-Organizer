import { describe, it, expect } from "vitest";
import { leaderChange, type LeaderRow } from "../leader-change";
import { placeText, sharedRanks } from "../shared-position";

const row = (id: string, rank: number, over: Partial<LeaderRow> = {}): LeaderRow => ({
  id,
  rank,
  ranked: true,
  started: true,
  ...over,
});

describe("leaderChange", () => {
  const before = [row("zz-a", 1), row("zz-b", 2), row("zz-c", 3)];

  it("says new leader when a different player is alone at the top", () => {
    const after = [row("zz-b", 1), row("zz-a", 2), row("zz-c", 3)];
    expect(leaderChange(before, after)).toEqual({ kind: "new-leader", playerId: "zz-b" });
  });

  it("says shares the lead, never alone, when a player draws level", () => {
    const after = [row("zz-a", 1), row("zz-b", 1), row("zz-c", 3)];
    expect(placeText(after[0], sharedRanks(after))).toBe("T1");
    expect(leaderChange(before, after)).toEqual({ kind: "shares-lead", playerIds: ["zz-a", "zz-b"], joined: ["zz-b"] });
  });

  it("two level, one goes clear: leads-alone, never new-leader", () => {
    const tie = [row("zz-a", 1), row("zz-b", 1), row("zz-c", 3)];
    expect(leaderChange(tie, [row("zz-a", 1), row("zz-b", 2), row("zz-c", 3)])).toEqual({ kind: "leads-alone", playerId: "zz-a" });
  });

  it("three level, one goes clear: leads-alone", () => {
    const three = [row("zz-a", 1), row("zz-b", 1), row("zz-c", 1)];
    expect(leaderChange(three, [row("zz-c", 1), row("zz-a", 2), row("zz-b", 2)])).toEqual({ kind: "leads-alone", playerId: "zz-c" });
  });

  it("alone, then level, then the other alone: shares-lead then leads-alone, no silent step", () => {
    const one = [row("zz-a", 1), row("zz-b", 2)];
    const level = [row("zz-a", 1), row("zz-b", 1)];
    const two = [row("zz-b", 1), row("zz-a", 2)];
    expect(leaderChange(one, level)).toEqual({ kind: "shares-lead", playerIds: ["zz-a", "zz-b"], joined: ["zz-b"] });
    expect(leaderChange(level, two)).toEqual({ kind: "leads-alone", playerId: "zz-b" });
  });

  it("a tie that swaps one player names only the arrival in joined", () => {
    const ab = [row("zz-a", 1), row("zz-b", 1), row("zz-c", 3)];
    const ac = [row("zz-a", 1), row("zz-c", 1), row("zz-b", 3)];
    expect(leaderChange(ab, ac)).toEqual({ kind: "shares-lead", playerIds: ["zz-a", "zz-c"], joined: ["zz-c"] });
  });

  it("says no change when the same player still leads alone", () => {
    expect(leaderChange(before, [row("zz-a", 1), row("zz-c", 2), row("zz-b", 3)])).toEqual({ kind: "no-change" });
  });

  it("says no change when the tie is unchanged or thins but stays shared", () => {
    const tie = [row("zz-a", 1), row("zz-b", 1), row("zz-c", 3)];
    expect(leaderChange(tie, tie)).toEqual({ kind: "no-change" });
    const three = [row("zz-a", 1), row("zz-b", 1), row("zz-c", 1)];
    expect(leaderChange(three, tie)).toEqual({ kind: "no-change" });
  });

  it("a shared lead that moves wholly to others is shared, not alone", () => {
    const after = [row("zz-b", 1), row("zz-c", 1), row("zz-a", 3)];
    expect(leaderChange(before, after)).toMatchObject({ kind: "shares-lead" });
  });

  it("a board with no cards in has no leader", () => {
    const empty = [row("zz-a", 1, { started: false }), row("zz-b", 1, { started: false })];
    expect(leaderChange(before, empty)).toEqual({ kind: "no-change" });
    expect(leaderChange(empty, before)).toEqual({ kind: "no-change" });
    expect(leaderChange([], [])).toEqual({ kind: "no-change" });
  });

  it("the first card in is not a change, and an unplaced row is not a leader", () => {
    const first = [row("zz-a", 1), row("zz-b", 0, { ranked: false })];
    expect(leaderChange([], first)).toEqual({ kind: "no-change" });
    const withdrawn = [row("zz-b", 1, { ranked: false }), row("zz-a", 1)];
    expect(leaderChange(before, withdrawn)).toEqual({ kind: "no-change" });
  });

  it("gross and net are separate boards, each asked on its own", () => {
    const grossBefore = [row("zz-a", 1), row("zz-b", 2)];
    const grossAfter = [row("zz-a", 1), row("zz-b", 2)];
    const netBefore = [row("zz-a", 1), row("zz-b", 2)];
    const netAfter = [row("zz-b", 1), row("zz-a", 2)];
    expect(leaderChange(grossBefore, grossAfter)).toEqual({ kind: "no-change" });
    expect(leaderChange(netBefore, netAfter)).toEqual({ kind: "new-leader", playerId: "zz-b" });
  });

  it("never answers new-leader while more than one player holds the top place", () => {
    for (const ids of [["zz-b", "zz-c"], ["zz-b", "zz-c", "zz-a"]]) {
      const after = ids.map((id) => row(id, 1));
      expect(leaderChange(before, after).kind).not.toBe("new-leader");
    }
  });
});
