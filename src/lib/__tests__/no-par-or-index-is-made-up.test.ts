import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * NO READER MAKES UP A PAR OR A STROKE INDEX (P44-B1, 2026-12-06).
 *
 * The Golf Pro's ruling (uncarded-course ruling, 5 Dec 2026, B1): "fail CLOSED.
 * A missing par or index is not a number; the hole is not scored and the card
 * says why. Never a default." `holeOnCard` (domain/hole-on-card.ts) is the one
 * answer to "what does the card hold for this hole"; a reader that writes
 * `pars[i] ?? 0`, `pars[i] ?? 4` or `strokeIndex[i] ?? 18` is a second answer,
 * and a wrong one.
 *
 * The shape, not the spelling: an indexed read of anything named for a par or
 * an index (`pars`, `strokeIndex`, `holeDifficulty`, `netSi`, …) followed by
 * `?? <number>`.
 *
 * OWED is the ratchet, both ways. It names every file still defaulting, with
 * the count, on the day this landed: those files were held by other open pull
 * requests and could not be changed here. A file not listed must have none; a
 * listed file must have EXACTLY its count, so a fix shows up here as a red
 * asking for the line to be lowered or removed, and a new default is refused.
 */

const ROOT = path.join(process.cwd(), "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      walk(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** An indexed par or stroke-index read with a number put in for a missing one. */
export const MADE_UP = /\b\w*(?:pars?|strokeIndex|holeDifficulty|si)\[[^\]\n]+\]\s*\?\?\s*-?\d/gi;

/** Still defaulting on 6 Dec 2026, each held by an open PR: lower a count as the site is fixed. */
const OWED: Record<string, number> = {
  "src/app/(app)/entry/page.tsx": 1,
  "src/app/actions/tournament.ts": 1,
  "src/app/play/page.tsx": 2,
  "src/components/GroupScoring.tsx": 2,
  "src/components/HoleByHoleCard.tsx": 1,
  "src/components/PlayClient.tsx": 2,
  "src/components/PlayerCard.tsx": 3,
  "src/components/TeeSheetPrint.tsx": 1,
  "src/lib/domain/report-graphics.ts": 1,
  "src/lib/domain/report-highlights.ts": 3,
  "src/lib/domain/skins.ts": 1,
  "src/lib/domain/stroke-agg.ts": 3,
  "src/lib/domain/stroke.ts": 5,
  "src/lib/domain/team.ts": 5,
  "src/lib/services/points-standings.ts": 2,
};

function count(rel: string): number {
  return (readSource(rel).match(MADE_UP) ?? []).length;
}

describe("no reader makes up a par or a stroke index", () => {
  it("the shape is recognised: a control of every default this replaced", () => {
    const controls = [
      "parThru += pars[i] ?? 0;",
      "const par = pars[i] ?? 4;",
      "holeStrokesReceived(courseHandicap, strokeIndex[i] ?? 18, alloc)",
      "strokesOnHole(hcp, card.strokeIndex[i] ?? 18, holes).shots",
      "strokesOnHole(c.playingHandicap, c.strokeIndex[i] ?? 18, c.holes)",
      "stablefordPickUp(pars[i] ?? 4, holeStrokesReceived(playingHandicap, strokeIndex[i] ?? 18, alloc))",
      "holeStrokesReceived(h, netSi[i] ?? 18, n)",
      "opts.holeStrokesReceived(handicap, holeDifficulty[i] ?? 18, alloc)",
    ];
    for (const line of controls) expect(line.match(MADE_UP), line).not.toBeNull();
    // And what is NOT a card figure: the caller's allocation, a hole count, a share table.
    for (const line of ["received += shotsPerHole[i] ?? 0;", "holes={props.holes ?? 18}", "SIZE_SHARE[n] ?? 1"]) {
      expect(line.match(MADE_UP), line).toBeNull();
    }
  });

  it("no file defaults a par or an index beyond what OWED names, and every OWED count is exact", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const found: Record<string, number> = {};
    for (const file of walk(ROOT)) {
      const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
      const n = count(rel);
      if (n > 0) found[rel] = n;
    }
    expect(found).toEqual(OWED);
  });

  it("the sites this change fixed stay fixed", () => {
    for (const rel of [
      "src/lib/domain/figure-working.ts",
      "src/lib/domain/card-points.ts",
      "src/lib/domain/handicap-record.ts",
      "src/app/(player)/me/card/page.tsx",
    ]) {
      expect(count(rel), rel).toBe(0);
    }
  });
});
