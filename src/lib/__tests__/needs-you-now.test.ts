import { describe, it, expect } from "vitest";
import { needsYouNow } from "@/lib/domain/needs-you-now";

/**
 * WHAT NEEDS THE ORGANIZER, IN ONE PLACE — Ajay, 2026-10-05 ("I just want a
 * clean user experience"). On the day, the dashboard said it in three places:
 * a disputed-result paragraph, an "Awaiting review" tile and "1 disputed"
 * under the round. Each was right, and an organizer on a phone had to find all
 * three. This is the list: one line per thing to do, each with where to do it.
 *
 * Built only from a fact the dashboard already computes — `state.reviewing` —
 * so it cannot disagree with the counts beside it. A cut ready to approve is
 * its own card inside the same section (`CutReadyCard`, with its preview and
 * button), so it is not repeated here as a line.
 */

const quiet = { matches: 0, cards: 0, knockouts: 0, total: 0, disputed: 0 };

describe("the organizer's to-do list on the day", () => {
  it("is empty when nothing needs anybody — the control", () => {
    expect(needsYouNow({ reviewing: quiet })).toEqual([]);
  });

  it("puts a disputed result first, and sends it to Score entry", () => {
    const items = needsYouNow({ reviewing: { ...quiet, disputed: 1, cards: 2, total: 2 } });
    expect(items[0]).toEqual({ key: "disputed", text: "1 disputed result to settle", href: "/entry", action: "Settle it" });
  });

  it("counts cards and match results to approve as one line, worded for both", () => {
    const items = needsYouNow({ reviewing: { ...quiet, cards: 3, matches: 1, total: 4 } });
    expect(items).toEqual([{ key: "review", text: "3 cards and 1 match result to approve", href: "/entry", action: "Review" }]);
  });

  it("opens the match that waits, at its sign-off where Score entry marks one; cards alone open Score entry", () => {
    const firstMatch = { id: "m2", stageId: "s1", marked: true };
    const href = (reviewing: Partial<typeof quiet>, at: object = firstMatch) => needsYouNow({ reviewing: { ...quiet, ...reviewing }, firstMatch: { ...firstMatch, ...at } })[0].href;
    expect(href({ matches: 2, total: 2 })).toBe("/entry?round=s1&m=m2#sign-off");
    expect(href({ matches: 1, cards: 1, total: 2 })).toBe("/entry?round=s1&m=m2#sign-off");
    // No mark to open at: a link to one would open the screen with its first line under the bar.
    expect(href({ matches: 1, total: 1 }, { marked: false })).toBe("/entry?round=s1&m=m2");
    // A casual round's queue is emptied by its counts alone.
    expect(href({ cards: 3, total: 3 })).toBe("/entry");
  });

  it("singular and plural read right", () => {
    expect(needsYouNow({ reviewing: { ...quiet, cards: 1, total: 1 } })[0].text).toBe("1 card to approve");
    expect(needsYouNow({ reviewing: { ...quiet, matches: 2, total: 2 } })[0].text).toBe(
      "2 match results to approve",
    );
  });

  it("sends a reported knockout result to the draw, where it is approved", () => {
    const items = needsYouNow({ reviewing: { ...quiet, knockouts: 1, total: 1 } });
    expect(items).toEqual([{ key: "knockouts", text: "1 knockout result reported", href: "/bracket", action: "Review" }]);
  });

  it("orders them: settle disputes first, then approve", () => {
    const keys = needsYouNow({
      reviewing: { matches: 0, cards: 1, knockouts: 1, total: 2, disputed: 1 },
    }).map((i) => i.key);
    expect(keys).toEqual(["disputed", "review", "knockouts"]);
  });

  it("a round scored with no course is named with its own way there, after a dispute and before the approvals it would move", () => {
    const items = needsYouNow({
      reviewing: { ...quiet, cards: 1, total: 1, disputed: 1 },
      noCourse: [{ stageId: "s1", said: "Round 1 was scored with no course chosen." }, { stageId: "s3", said: "Round 3 too." }],
    });
    expect(items.map((i) => i.key)).toEqual(["disputed", "course", "course", "review"]);
    expect(items[1]).toEqual({
      key: "course",
      text: "Round 1 was scored with no course chosen.",
      href: "/stages#played-course-s1",
      action: "Choose the course",
      roundId: "s1",
    });
  });

  it("a round still to be scored with no course is sent to that round, where its course is chosen in the ordinary way", () => {
    expect(needsYouNow({ reviewing: quiet, noCourse: [{ stageId: "s2", said: "Round 2 has no course yet.", unscored: true }] })).toEqual([
      { key: "course", text: "Round 2 has no course yet.", href: "/stages?round=s2", action: "Choose the course", roundId: "s2" },
    ]);
  });
});

/**
 * A TEAM CUP'S NEXT JOB IS A LINEUP (2026-10-06). Walked as a new organizer,
 * the dashboard of a cup said "0 flights · Sides in 0/0" and nothing about the
 * one thing a captain and a committee do before every session: pick the pairs,
 * and announce them.
 */
describe("a team cup's lineups", () => {
  const session = (name: string, published: boolean, matches: number) => ({ name, published, matches });

  it("a drafted lineup is waiting to be announced", () => {
    const items = needsYouNow({ reviewing: quiet, cup: { sessions: [session("Saturday four-balls", false, 4)] } });
    expect(items).toEqual([
      { key: "lineup", text: "Saturday four-balls lineup is ready to announce", href: "/cup", action: "Announce" },
    ]);
  });

  it("the next session with no lineup is the next job — once, not every session after it", () => {
    const items = needsYouNow({
      reviewing: quiet,
      cup: {
        sessions: [
          session("Saturday four-balls", true, 4),
          session("Saturday foursomes", false, 0),
          session("Sunday singles", false, 0),
        ],
      },
    });
    expect(items).toEqual([
      { key: "lineup", text: "Saturday foursomes has no lineup yet", href: "/cup", action: "Set the lineup" },
    ]);
  });

  it("CONTROL: a cup with every session announced asks for nothing", () => {
    const items = needsYouNow({ reviewing: quiet, cup: { sessions: [session("Sunday singles", true, 12)] } });
    expect(items).toEqual([]);
  });

  it("comes after disputes and approvals — a result outranks a pairing", () => {
    const keys = needsYouNow({
      reviewing: { ...quiet, disputed: 1, cards: 1, total: 1 },
      cup: { sessions: [session("Sunday singles", false, 0)] },
    }).map((i) => i.key);
    expect(keys).toEqual(["disputed", "review", "lineup"]);
  });
});
