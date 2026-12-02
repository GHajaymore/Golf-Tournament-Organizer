import { describe, it, expect } from "vitest";
import {
  committeeKeepsEveryCard,
  eventScoring,
  isRoundException,
  keepingShown,
  playerEntryRefusal,
  roundScoring,
  roundsToMoveWith,
  scoringDefaults,
  scoringForNewRound,
} from "../round-scoring";

/**
 * `keepingShown`: who keeps the card, as a screen says it (R4b-1). The event's "Can players enter
 * scores?" decides first; otherwise the round's own answer. Worked by hand from the two settings.
 */
describe("keepingShown", () => {
  const stage = (scoreKeeping: string | null) => ({ scoreKeeping, endCheck: "on" });
  const staff = { scoreEntryBy: "staff" };
  const players = { scoreEntryBy: "players" };

  it("is the organizer on every round when players may not enter, whatever the round stored", () => {
    for (const k of ["group", "each", "organizer"]) expect(keepingShown(staff, stage(k))).toBe("organizer");
  });

  it("is the round's own answer when players may enter", () => {
    expect(keepingShown(players, stage("group"))).toBe("group");
    expect(keepingShown(players, stage("each"))).toBe("each");
    expect(keepingShown(players, stage("organizer"))).toBe("organizer");
  });

  it("reads an unknown stored value as the column's default, as the gate does", () => {
    const dflt = roundScoring(stage(null)).scoreKeeping;
    expect(keepingShown(players, stage(null))).toBe(dflt);
    expect(keepingShown(players, stage("zz-unknown"))).toBe(dflt);
  });

  it("agrees with the gate: shown 'organizer' exactly when a player is refused", () => {
    for (const entry of ["staff", "players", "zz-unknown"]) {
      for (const k of ["group", "each", "organizer"]) {
        const s = { scoreEntryBy: entry };
        expect(keepingShown(s, stage(k)) === "organizer").toBe(playerEntryRefusal(s, stage(k)) !== null);
      }
    }
  });

  it("committeeKeepsEveryCard is true for anything but 'players'", () => {
    expect(committeeKeepsEveryCard({ scoreEntryBy: "players" })).toBe(false);
    expect(committeeKeepsEveryCard({ scoreEntryBy: "staff" })).toBe(true);
    expect(committeeKeepsEveryCard({ scoreEntryBy: String(null) })).toBe(true);
  });
});

/**
 * The event's answer to "who keeps the card" (R4b-2), worked by hand.
 *
 * The event holds what a NEW round starts with. A round that exists holds its own, so the event's answer is
 * "This round only" for any round that differs, and pressing the answer moves only a round that held the previous
 * answer and has no result.
 */
describe("eventScoring and scoringForNewRound", () => {
  const ev = (scoreKeeping: string | null, shape = "single") => ({ scoreKeeping, shape });

  it("reads the stored answer, and an unsaid or unknown one as what a new round of that shape starts with", () => {
    expect(eventScoring(ev("each"))).toBe("each");
    expect(eventScoring(ev(" organizer "))).toBe("organizer");
    expect(eventScoring(ev(""))).toBe("group");
    expect(eventScoring(ev(null))).toBe("group");
    expect(eventScoring(ev("zz-unknown"))).toBe("group");
  });

  it("a new round takes the event's answer for who keeps the card, and the shape's end-of-round check", () => {
    expect(scoringForNewRound(ev("each", "single"))).toEqual({ scoreKeeping: "each", endCheck: "on" });
    expect(scoringForNewRound(ev("organizer", "match"))).toEqual({ scoreKeeping: "organizer", endCheck: "off" });
    // Never said: exactly the shape's default (what every create did before this).
    expect(scoringForNewRound(ev("", "series"))).toEqual(scoringDefaults("series"));
    expect(scoringForNewRound(ev("", "match"))).toEqual(scoringDefaults("match"));
  });
});

describe("isRoundException and roundsToMoveWith", () => {
  const event = { scoreKeeping: "group", shape: "single" };
  const round = (id: string, scoreKeeping: string, hasResult = false) => ({ id, scoreKeeping, endCheck: "on", hasResult });

  it("a round differs from the event only when its own answer does", () => {
    expect(isRoundException(event, { scoreKeeping: "group", endCheck: "on" })).toBe(false);
    expect(isRoundException(event, { scoreKeeping: "each", endCheck: "on" })).toBe(true);
    // An unknown stored value reads as the column's legacy "each", which differs from "group".
    expect(isRoundException(event, { scoreKeeping: null, endCheck: null })).toBe(true);
    expect(isRoundException({ scoreKeeping: "each", shape: "single" }, { scoreKeeping: null, endCheck: null })).toBe(false);
  });

  it("moves a round that held the previous answer and has no result, and nothing else", () => {
    // Three rounds: r1 follows the event, r2 was set apart, r3 follows it but has a card.
    const rounds = [round("r1", "group"), round("r2", "organizer"), round("r3", "group", true)];
    expect(roundsToMoveWith(event, rounds)).toEqual(["r1"]);
  });

  it("moves nothing when no round followed the event", () => {
    expect(roundsToMoveWith(event, [round("a", "each"), round("b", "organizer")])).toEqual([]);
  });
});
