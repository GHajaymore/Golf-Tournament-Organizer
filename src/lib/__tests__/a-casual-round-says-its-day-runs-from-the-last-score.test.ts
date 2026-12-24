import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expiryNotice } from "@/lib/domain/round-expiry";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * P2-W1, HARD CASE WRITTEN BEFORE THE CURE (the Golf Product Lead's ruling, 22 Dec 2026, question 2). Expected RED on
 * main (ba8eab5c9).
 *
 * Once a casual round's day runs from the last score that reached the club, a sentence that says it is deleted "about
 * a day after it was set up" is untrue the moment somebody scores. The ruling's words, true before the first score and
 * after it: "This round is temporary — it's deleted once nobody has scored on it for about a day." followed by the
 * remedy each reader already has. The "passed its day" sentences are unchanged and not asserted here.
 *
 * Two halves: every branch of `expiryNotice` with time left says it; and no string a screen shows still says the day
 * runs from set-up (comments are left out by `readSource`; the ruling has the builder correct those too).
 */

const RULE = "nobody has scored on it for about a day";
const SENTENCE = "This round is temporary — it's deleted once nobody has scored on it for about a day.";

describe("P2-W1: a casual round says its day runs from the last score (expected red on main)", () => {
  it("every branch of expiryNotice with hours left says it, then its own remedy", () => {
    const branches: Array<{ who: string; canKeep: boolean; refusal: string | null; remedy: string }> = [
      { who: "whoever can keep it", canKeep: true, refusal: null, remedy: "Keep it to hold on to the scores." },
      { who: "a player who cannot", canKeep: false, refusal: null, remedy: "Ask whoever set it up if you want the scores kept." },
      { who: "the free plan's host", canKeep: true, refusal: "ZZ the plan's refusal.", remedy: "ZZ the plan's refusal." },
    ];
    for (const hours of [1, 23]) {
      for (const b of branches) {
        const said = expiryNotice(hours, b.canKeep, b.refusal);
        expect(said, `${b.who}, ${hours} h left: does not say the day runs from the last score`).toContain(RULE);
        expect(said, `${b.who}, ${hours} h left`).toBe(`${SENTENCE} ${b.remedy}`);
      }
    }
  });

  it("no string a screen shows says a casual round is deleted a day after it is set up", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    // "a day after it was set up", "…after they’re set up" (and its HTML entity), "…after\n you set it up" (JSX wraps).
    const SET_UP = /day after\s+(?:it\s+was|it\s+is|it(?:['’]|&rsquo;)s|they(?:['’]|&rsquo;)re|they\s+are|you)\s+set\s+(?:it\s+)?up/;
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) return name === "__tests__" ? [] : walk(p);
        return /\.(ts|tsx)$/.test(p) ? [p.replace(/\\/g, "/")] : [];
      });
    const files = ["src/app", "src/components", "src/lib"].flatMap(walk);
    // CONTROLS: the walk reached the screens, and the pattern catches each way the old words are written.
    expect(files, "the walk did not reach the casual round's screens").toEqual(expect.arrayContaining(["src/components/EventSwitcher.tsx", "src/components/NewMatchForm.tsx", "src/lib/domain/round-expiry.ts"]));
    for (const old of [
      "deleted about a day after it was set up",
      "about a day after it is set up",
      "deleted about a day after they&rsquo;re set up",
      "a day after they’re set up",
      "deleted about a day after\n        you set it up, unless you keep it",
    ]) {
      expect(SET_UP.test(old), `the pattern misses "${old}"`).toBe(true);
    }
    const saying = files.filter((f) => SET_UP.test(readSource(f)));
    expect(saying, "these still tell somebody a casual round is deleted a day after it is set up").toEqual([]);
  });
});
