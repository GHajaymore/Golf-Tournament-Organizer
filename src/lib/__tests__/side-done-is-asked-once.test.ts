import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * "IS THIS SIDE DONE?" IS ASKED ONCE: `sideCardIsIn` / `sidesStillOut` (domain/round-unit.ts). (9 Dec 2026, the PE
 * review on #1695.)
 *
 * A best-two stroke side through 18 with one ball at the 18th has BEGUN every hole and COMPLETED seventeen. The round
 * line was taught that and said "1 side still on the course", while three readers kept counting for themselves on the
 * holes begun: the player's home said "Round complete" (`me/page.tsx`), and `roundProgress` (services/tournament.ts)
 * counted the side returned, which put FINAL on the public board (`live-board.ts`) and "Every side's card is in" on the
 * dashboard (`round-ready.ts`). They ask the one predicate now; a reader comparing a side's begun holes with the
 * round's holes for itself is refused here.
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

  it("CONTROL: the sweep sees the copies it replaced, and not the one predicate", () => {
    // me/page.tsx, before:
    expect(copies('{mySide.played >= holes ? "Round complete" : `Thru ${mySide.played}`}')).toBe(true);
    // your-card.ts, before:
    expect(copies("if (holes > 0 && side.played >= holes) return x;")).toBe(true);
    // roundProgress, before:
    expect(copies("certified: counts.filter((n) => n >= holes).length,")).toBe(true);
    // WeekClient's spelling:
    expect(copies("s.played > 0 && s.played < view.holes")).toBe(true);
    // after:
    expect(copies("roundStage && sideCardIsIn(roundStage, mySide)")).toBe(false);
    expect(copies("certified: counts.filter((n) => sideCardIsIn(s, n)).length,")).toBe(false);
  });

  it("is asked of round-unit.ts and nowhere else", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const where = sources("src")
      .filter((f) => copies(readSource(f)))
      .map((f) => f.replace(/\\/g, "/"));
    // The listed exemptions, each a different question or a line owed:
    //  - figure-working.ts: a PLAYER's own figure (`fig.played`), never a side's card.
    //  - WeekClient.tsx: hides "thru" once a side has begun every hole. It claims nothing is in, but a side a ball
    //    short shows no "thru 18" there; owed (SHOULD-4 of the review on #1695), needs the week view to carry the verdict.
    expect(where).toEqual(["src/components/WeekClient.tsx", "src/lib/domain/figure-working.ts"]);
  });

  it("is asked by the readers that had their own count", () => {
    expect(readSource("src", "app", "(player)", "me", "page.tsx")).toContain("sideCardIsIn(roundStage, mySide)");
    expect(readSource("src", "lib", "services", "tournament.ts")).toContain("sideCardIsIn(s, n)");
    expect(readSource("src", "lib", "domain", "your-card.ts")).toContain("sideCardIsIn(");
    expect(readSource("src", "lib", "services", "tournament-result.ts")).toContain("sidesStillOut(stage, begun)");
  });
});
