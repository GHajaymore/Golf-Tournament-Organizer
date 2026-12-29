import { describe, expect, it } from "vitest";
import { ALSO_SHOWN, HOME_ALSO, alsoMoreSays, homeAlso } from "../home-also";
import { needsYouNow, type NeedsYouItem } from "../needs-you-now";
import type { ReviewQueue } from "../review-queue";
import { finishRefusal } from "../phase-gate";

/**
 * WHAT ELSE WAITS ON HOME (K7 piece H4): the rows under the job. The lines are `needsYouNow`'s own, so every expectation here is
 * written from that function's answer or by hand from the design's table (27 Dec 2026, block E and section 3.5), never from the
 * rule under test.
 */
const queue = (over: Partial<ReviewQueue> = {}): ReviewQueue => ({ matches: 0, cards: 0, knockouts: 0, total: 0, disputed: 0, ...over }) as ReviewQueue;
const cards = { key: "cards", roundId: "r1" } as const;
const final = { key: "final", roundId: null } as const;

describe("the rows are the lines, word for word", () => {
  it("nothing waits: no block at all, never an empty heading", () => {
    expect(homeAlso({ items: [], job: cards, reviewing: queue(), finalHeld: false })).toBeNull();
  });

  it("each line is one row: its words, its link word, its door and its round; only a dispute is marked", () => {
    const reviewing = queue({ disputed: 1, cards: 2, total: 2, knockouts: 1 });
    const items = needsYouNow({ reviewing, knockoutRoundId: "ko1" });
    expect(items.map((i) => i.key), "CONTROL: the lines by hand").toEqual(["disputed", "review", "knockouts"]);
    const also = homeAlso({ items, job: cards, reviewing, finalHeld: false })!;
    expect(also.more).toEqual([]);
    expect(also.rows).toEqual([
      { key: "disputed", says: "1 disputed result to settle", action: "Settle it", href: "/entry", warn: true },
      { key: "review", says: "2 cards to approve", action: "Review", href: "/entry", warn: false },
      { key: "knockouts", says: "1 knockout result reported", action: "Review", href: "/bracket", roundId: "ko1", warn: false },
    ]);
  });

  it("the job itself is never said twice: a dispute that is the job, and the lineup the job names, are not rows", () => {
    const reviewing = queue({ disputed: 2, cards: 1, total: 1 });
    const items = needsYouNow({ reviewing });
    const settling = homeAlso({ items, job: { key: "settle", roundId: "r1" }, reviewing, finalHeld: false })!;
    expect(settling.rows.map((r) => r.key)).toEqual(["review"]);
    // CONTROL: while the job is something else the dispute is a row.
    expect(homeAlso({ items, job: cards, reviewing, finalHeld: false })!.rows.map((r) => r.key)).toEqual(["disputed", "review"]);
    const cup = needsYouNow({ reviewing: queue(), cup: { sessions: [{ id: "s1", name: "Session 1", published: true, matches: 4 }, { id: "s2", name: "Session 2", published: false, matches: 0 }] } });
    expect(cup.map((i) => [i.key, i.roundId]), "CONTROL").toEqual([["lineup", "s2"]]);
    expect(homeAlso({ items: cup, job: { key: "lineup", roundId: "s2" }, reviewing: queue(), finalHeld: false })).toBeNull();
    // Another session's lineup is still a row.
    expect(homeAlso({ items: cup, job: { key: "lineup", roundId: "s1" }, reviewing: queue(), finalHeld: false })!.rows).toHaveLength(1);
  });

  it("many: four rows, then the rest behind 'and n more'", () => {
    const line = (n: number): NeedsYouItem => ({ key: "course", text: `zz Round ${n} was scored with no course`, href: `/stages?round=r${n}`, action: "Choose the course", roundId: `r${n}` });
    const items = [1, 2, 3, 4, 5, 6, 7].map(line);
    const also = homeAlso({ items, job: cards, reviewing: queue(), finalHeld: false })!;
    expect(ALSO_SHOWN).toBe(4);
    expect(also.rows.map((r) => r.roundId)).toEqual(["r1", "r2", "r3", "r4"]);
    expect(also.more.map((r) => r.roundId)).toEqual(["r5", "r6", "r7"]);
    expect(alsoMoreSays(also.more.length)).toBe("and 3 more");
    expect(homeAlso({ items: items.slice(0, 4), job: cards, reviewing: queue(), finalHeld: false })!.more).toEqual([]);
    expect(HOME_ALSO).toBe("Also waiting");
  });
});

describe("results wait to be signed off (the design's 3.5)", () => {
  const reviewing = queue({ cards: 2, matches: 1, knockouts: 1, total: 4, disputed: 1 });
  const items = needsYouNow({ reviewing, knockoutRoundId: "ko1", noCourse: [{ stageId: "r2", said: "zz Round 2 was scored with no course" }] });

  it("held, the rows say WHICH: one for each kind that is not zero, in the review queue's own figures, each leading where its line led", () => {
    const also = homeAlso({ items, job: final, reviewing, finalHeld: true })!;
    expect([...also.rows, ...also.more].map((r) => [r.says, r.action, r.href, r.roundId ?? null])).toEqual([
      ["Disputed results · 1", "Settle it", "/entry", null],
      ["Cards to approve · 2", "Review", "/entry", null],
      ["Match results to approve · 1", "Review", "/entry", null],
      ["Knockout results reported · 1", "Review", "/bracket", "ko1"],
      // What is not a result waiting still follows, as its own line.
      ["zz Round 2 was scored with no course", "Choose the course", items.find((i) => i.key === "course")!.href, "r2"],
    ]);
    // The counts add up to the number the machine's sentence says (worked from the gate's own words, not from this rule).
    const waiting = reviewing.cards + reviewing.matches + reviewing.knockouts;
    expect(finishRefusal({ pendingConfirmations: waiting, disputed: 0 }), "CONTROL: the sentence's number").toContain(`${waiting} results are still waiting to be signed off`);
    const counted = [...also.rows, ...also.more].filter((r) => r.key !== "course" && r.key !== "disputed").map((r) => Number(r.says.split(" · ")[1]));
    expect(counted.reduce((a, b) => a + b, 0)).toBe(waiting);
  });

  it("a kind at zero has no row", () => {
    const only = queue({ cards: 3, total: 3 });
    const also = homeAlso({ items: needsYouNow({ reviewing: only }), job: final, reviewing: only, finalHeld: true })!;
    expect(also.rows.map((r) => r.says)).toEqual(["Cards to approve · 3"]);
  });

  it("not held, or held on a job that is not the completion: the lines stay as they are, counted once", () => {
    const asLines = ["1 disputed result to settle", "zz Round 2 was scored with no course", "2 cards and 1 match result to approve", "1 knockout result reported"];
    for (const [job, held] of [[final, false], [cards, true]] as const) {
      const also = homeAlso({ items, job, reviewing, finalHeld: held })!;
      expect([...also.rows, ...also.more].map((r) => r.says), `${job.key} ${held}`).toEqual(asLines);
    }
  });
});
