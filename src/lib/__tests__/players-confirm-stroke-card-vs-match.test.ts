import { describe, it, expect, afterEach, vi } from "vitest";
import { cardStanding } from "@/lib/domain/card-approval";
import { cardIsFinal } from "@/lib/domain/cut-ready";
import { effectiveScoreStatus } from "@/lib/services/tournament";
import { allowsAutoConfirm, cleanSettings, SCORE_APPROVAL_HELP } from "@/lib/tournament-settings";

/**
 * WHAT "PLAYERS CONFIRM BETWEEN THEMSELVES" DOES (backlog H11, ruling b6).
 *
 * The golf pro's ruling, in the words of the setting's own help: "A match is
 * confirmed by the other side, and locks itself after 24 hours if nobody
 * answers. A stroke-play card is final once its own player has signed it."
 *
 * So the two kinds of card part company:
 *   - a MATCH keeps the opponent's attestation and the 24-hour window — it is
 *     "pending" until the other side answers, and after the window it counts;
 *   - a STROKE card has no other side and no pending state: when its own player
 *     signs, it is that player's card, however long ago, and under "staff"
 *     approval the same signed card waits with the committee instead.
 *
 * The earlier tests (`card-standing.test.ts`) only read the call sites. These
 * run the rule. The hour counts below are worked from the sentence — a day is
 * 24 hours — and not from the constant in the code.
 */

const HOUR = 60 * 60 * 1000;
const players = cleanSettings({ scoreApproval: "players" });
const staff = cleanSettings({ scoreApproval: "staff" });

/** A match scored `hoursAgo` hours before the frozen "now". */
function matchScored(hoursAgo: number, scoreStatus = "pending") {
  return { scoreStatus, scoredAt: new Date(Date.now() - hoursAgo * HOUR) };
}

afterEach(() => vi.useRealTimers());

describe("a MATCH under player confirmation: the opponent's word, or the 24-hour window", () => {
  it("is still pending inside 24 hours, and counts after them", () => {
    vi.useFakeTimers({ now: new Date("2026-06-13T12:00:00Z") });
    const auto = allowsAutoConfirm(players);
    expect(effectiveScoreStatus(matchScored(1), auto)).toBe("pending");
    expect(effectiveScoreStatus(matchScored(23), auto)).toBe("pending");
    expect(effectiveScoreStatus(matchScored(25), auto)).toBe("auto-confirmed");
    expect(effectiveScoreStatus(matchScored(24 * 7), auto)).toBe("auto-confirmed");
  });

  it("an opponent's answer is kept whatever the clock says: confirmed stays confirmed, a dispute is never timed out", () => {
    vi.useFakeTimers({ now: new Date("2026-06-13T12:00:00Z") });
    const auto = allowsAutoConfirm(players);
    expect(effectiveScoreStatus(matchScored(1, "confirmed"), auto)).toBe("confirmed");
    expect(effectiveScoreStatus(matchScored(48, "disputed"), auto)).toBe("disputed");
  });

  it("CONTROL: under staff approval nothing locks itself, however long it waits", () => {
    vi.useFakeTimers({ now: new Date("2026-06-13T12:00:00Z") });
    expect(allowsAutoConfirm(staff)).toBe(false);
    expect(effectiveScoreStatus(matchScored(24 * 30), allowsAutoConfirm(staff))).toBe("pending");
  });
});

describe("a STROKE card under player confirmation: final once its own player has signed", () => {
  it("is that player's card — done, nobody else accepts it, nothing to wait for", () => {
    const s = cardStanding("certified", !allowsAutoConfirm(players));
    expect(s.tone).toBe("done");
    expect(s.label).toBe("Certified — that's your card");
    expect(s.label).not.toContain("committee");
  });

  it("is the same a minute and a month after signing: no clock enters into it", () => {
    vi.useFakeTimers({ now: new Date("2026-06-13T12:00:00Z") });
    const soon = cardStanding("certified", !allowsAutoConfirm(players));
    vi.setSystemTime(new Date("2026-07-13T12:00:00Z"));
    const later = cardStanding("certified", !allowsAutoConfirm(players));
    expect(later).toEqual(soon);
  });

  it("CONTROL: the same signed card under staff approval is NOT final — it waits with the committee", () => {
    const s = cardStanding("certified", !allowsAutoConfirm(staff));
    expect(s.tone).toBe("waiting");
    expect(s.label).toContain("committee");
  });

  it("an unsigned card is not final under player confirmation either", () => {
    expect(cardStanding("pending", !allowsAutoConfirm(players), true).tone).toBe("waiting");
  });
});

describe("what the cut and the results count as final (cardIsFinal)", () => {
  it("a stroke card is final once its own player has signed it, under player confirmation", () => {
    expect(cardIsFinal("certified", !allowsAutoConfirm(players))).toBe(true);
  });

  it("a match card is not final inside 24 hours: it is still pending, and so is no result", () => {
    vi.useFakeTimers({ now: new Date("2026-06-13T12:00:00Z") });
    const inside = effectiveScoreStatus(matchScored(23), allowsAutoConfirm(players));
    expect(inside).toBe("pending");
    expect(cardIsFinal(inside, !allowsAutoConfirm(players))).toBe(false);
  });

  it("CONTROL: the same signed stroke card under staff approval is not final until approved", () => {
    expect(cardIsFinal("certified", !allowsAutoConfirm(staff))).toBe(false);
    expect(cardIsFinal("approved", !allowsAutoConfirm(staff))).toBe(true);
  });
});

describe("the help sentence says what the two tests above prove", () => {
  const help = SCORE_APPROVAL_HELP.players;

  it("names both halves: the match's other side and window, and the stroke card's own player", () => {
    expect(help).toMatch(/A match is confirmed by the other side/);
    expect(help).toMatch(/locks itself after 24 hours if nobody answers/);
    expect(help).toMatch(/A stroke-play card is final once its own player has signed it/);
  });

  it("the hours it promises are the window the code applies: just inside is pending, just past is locked", () => {
    vi.useFakeTimers({ now: new Date("2026-06-13T12:00:00Z") });
    const promised = Number(/after (\d+) hours/.exec(help)?.[1]);
    expect(promised).toBe(24);
    const auto = allowsAutoConfirm(players);
    expect(effectiveScoreStatus(matchScored(promised - 1), auto)).toBe("pending");
    expect(effectiveScoreStatus(matchScored(promised + 1), auto)).toBe("auto-confirmed");
  });

  it("says nothing of a 24-hour lock for the stroke card (the old, false wording)", () => {
    const strokeHalf = help.split("A stroke-play card")[1] ?? "";
    expect(strokeHalf).not.toMatch(/24|hours|pending/);
  });

  it("CONTROL: the staff sentence promises no self-locking", () => {
    expect(SCORE_APPROVAL_HELP.staff).not.toMatch(/24|locks itself/);
  });
});
