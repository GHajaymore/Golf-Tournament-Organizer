import { describe, it, expect } from "vitest";
import { snapshotStanding } from "@/lib/domain/lifecycle-state";
import { readSource } from "./source";

/**
 * A CLOSED ROUND IS NOT STILL COMING IN (2026-10-08).
 *
 * "2 of 3 cards in — these standings will change" under a round the committee
 * had closed: the third card was not late, it was never coming, and the board
 * already showed that player without a place.
 */
const base = { status: "live", done: 2, total: 3, unit: "cards" };

describe("the standings note", () => {
  it("says the round is closed once the committee has closed it", () => {
    const s = snapshotStanding({ ...base, roundClosed: true });
    expect(s.note).toMatch(/committee has closed this round/);
    expect(s.note).not.toMatch(/will change/);
  });

  it("still counts the cards while the round is open — the control", () => {
    expect(snapshotStanding(base).note).toBe("2 of 3 cards in — these standings will change.");
  });

  it("leaves a knockout's own wording alone", () => {
    const s = snapshotStanding({ ...base, unit: "ties", roundClosed: true });
    expect(s.note).toMatch(/ties decided/);
  });

  it("is said once on Today — under the Leaders board when that is on screen", () => {
    // The position card and the Leaders board both printed it, so a player
    // with no card of their own read the same sentence twice, two inches apart.
    const src = readSource("src/app/(player)/me/page.tsx");
    expect(src).toMatch(/standing\.note && !\(leadersOnScreen && leaders\.length > 0\)/);
    expect(src).toMatch(/<ScoreboardLeaders[\s\S]{0,80}note=\{standing\?\.note/);
  });

  it("is told by both screens that print it", () => {
    expect(readSource("src/app/(app)/reports/page.tsx")).toMatch(/roundClosed: state\.boardStage\?\.closedAt != null/);
    // The phone's is said of the rounds the figure is made of: the total's, while a round that is not in it is being played.
    const me = readSource("src/lib/services/me.ts");
    // `placedOn` is the state itself, until a final is over: then the table it decided, whose rounds are the ones before it.
    expect(me).toMatch(/const placedOn = afterItsFinal\(state\);/);
    expect(me).toMatch(/const figureOf = [^;]*\? overallView\(placedOn\) : placedOn;/);
    expect(me).toMatch(/roundClosed: figureOf\.boardStage\?\.closedAt != null/);
  });
});
