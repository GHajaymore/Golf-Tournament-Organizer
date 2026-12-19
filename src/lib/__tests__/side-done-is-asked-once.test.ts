import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * "IS THIS SIDE'S CARD IN?" IS ASKED ONCE: `sideCardState` (domain/side-card.ts), which the team board carries to every
 * screen as `TeamStanding.cardIn`. (9 Dec 2026, the review on #1695; 12 Dec 2026.)
 *
 * A best-two side through 18 with one ball at the 18th has BEGUN every hole and COMPLETED seventeen. Readers that
 * counted the holes begun for themselves said "Round complete" on the player's home, FINAL on the public board and
 * "Every side's card is in" on the dashboard, while the round line said the side was still out.
 *
 * The shapes banned: `<x>.played >= / < / === <...>holes`, and a progress count `(n) => n >= holes`.
 */
describe("whether a side's card is in", () => {
  function sources(dir: string, out: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name === "__tests__" || e.name === "node_modules") continue;
        sources(rel, out);
      } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(rel);
    }
    return out;
  }
  const COPY = [/\.played\s*(?:>=|<|===)\s*[A-Za-z_.]*[hH]oles\b/, /=>\s*\w+\s*>=\s*holes\b/];
  const copies = (src: string) => COPY.some((re) => re.test(src));

  it("CONTROL: the sweep sees the copies it replaced, and not the one answer", () => {
    expect(copies('{mySide.played >= holes ? "Round complete" : `Thru ${mySide.played}`}')).toBe(true);
    expect(copies("if (holes > 0 && side.played >= holes) return x;")).toBe(true);
    expect(copies("certified: counts.filter((n) => n >= holes).length,")).toBe(true);
    expect(copies("s.played > 0 && s.played < view.holes")).toBe(true);
    expect(copies('{mySide.cardIn ? "Round complete" : x}')).toBe(false);
    expect(copies("certified: counts.filter((side) => side.cardIn).length,")).toBe(false);
  });

  it("is asked of side-card.ts and nowhere else", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const where = sources("src").filter((f) => copies(readSource(f)));
    // Each listed file asks a different question:
    //  - figure-working.ts: a PLAYER's own figure (`fig.played`), never a side's card;
    //  - results-card.ts: prints a side that is NOT in (`cardIn === false`) as the holes it is through, never "F";
    //  - WeekClient.tsx: hides "thru" once a side has begun every hole. It claims nothing is in.
    expect(where.sort()).toEqual([
      "src/components/WeekClient.tsx",
      "src/lib/domain/figure-working.ts",
      "src/lib/domain/results-card.ts",
    ]);
  });

  it("is asked by the readers that had their own count", () => {
    expect(readSource("src", "app", "(player)", "me", "page.tsx")).toContain("mySide.cardIn");
    expect(readSource("src", "app", "(player)", "me", "card", "page.tsx")).toContain("sideCardWords(myCardedSide");
    // One place in there works it out (`cardOfSide`): the round's count and one player's part of it both ask that.
    expect(readSource("src", "lib", "services", "tournament.ts").match(/sideCardState\(/g)).toHaveLength(1);
    expect(readSource("src", "lib", "services", "tournament.ts")).toMatch(/function cardOfSide\([^]*?return sideCardState\(\s*s,/);
    expect(readSource("src", "lib", "domain", "your-card.ts")).toContain("side.cardIn");
    expect(readSource("src", "lib", "services", "tournament-result.ts")).toContain("!t.cardIn");
  });
});
