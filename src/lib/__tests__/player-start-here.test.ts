import { describe, expect, it } from "vitest";
import { PLAYER_HELP_TOPICS, helpLineText } from "../player-help";
import { HELP_GROUPS, START_HERE_LINES, START_HERE_INTRO } from "../player-start-here";

const TOPIC_IDS = PLAYER_HELP_TOPICS.map((t) => t.id);

describe("the player's Start here", () => {
  it("links every line to a topic that exists", () => {
    for (const l of START_HERE_LINES) expect(TOPIC_IDS, l.id).toContain(l.topic);
  });

  it("is about six lines, each saying what a member and a guest do", () => {
    expect(START_HERE_LINES.length).toBeGreaterThanOrEqual(5);
    expect(START_HERE_LINES.length).toBeLessThanOrEqual(7);
    for (const l of START_HERE_LINES) {
      expect(l.member.length, l.id).toBeGreaterThan(0);
      expect(l.guest.length, l.id).toBeGreaterThan(0);
    }
    expect(START_HERE_INTRO).toMatch(/guest/);
    expect(START_HERE_INTRO).toMatch(/member/);
  });

  it("names no control the topic it links to does not draw or describe", () => {
    // Words typed here as controls must appear in the linked topic's own lines.
    const lines = (id: string) => PLAYER_HELP_TOPICS.find((t) => t.id === id)!.steps.map(helpLineText).join(" ");
    const tap = /Tap (?:the )?([A-Z][A-Za-z ']+?)[.,]/g;
    for (const l of START_HERE_LINES) {
      for (const text of [l.member, l.guest]) {
        for (const m of text.matchAll(tap)) {
          const label = m[1].trim();
          if (/^(a hole|your strokes)$/i.test(label)) continue;
          expect(lines(l.topic), `${l.id}: ${label}`).toContain(label);
        }
      }
    }
  });

  it("puts every topic in exactly one group, and no group is empty", () => {
    const seen = HELP_GROUPS.flatMap((g) => g.topics);
    for (const g of HELP_GROUPS) expect(g.topics.length, g.title).toBeGreaterThan(0);
    for (const id of seen) expect(TOPIC_IDS, `group names ${id}`).toContain(id);
    for (const id of TOPIC_IDS) expect(seen.filter((s) => s === id), id).toHaveLength(1);
    expect(seen).toHaveLength(TOPIC_IDS.length);
  });

  it("has the four groups, in order", () => {
    expect(HELP_GROUPS.map((g) => g.title)).toEqual(["Before play", "On the course", "After", "Account"]);
  });
});
