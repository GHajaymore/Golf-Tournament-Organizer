import { describe, expect, it } from "vitest";
import { readVerbatim } from "./source";

/**
 * A train (`round/train-<n>-1`) is ONE round for several changes, so it visits all six countries unless somebody asked for
 * something else. Without the line, `roundPlan` answered "trio" for a train that touched no core file, and the trio is
 * what a single small change gets.
 */
describe("a train round asks for all six countries when nobody said otherwise", () => {
  const flow = readVerbatim(".github", "workflows", "round.yml");
  const line = 'if [ "$COUNTRIES" = "auto" ]; then case "$REF" in round/train-*) COUNTRIES=all ;; esac; fi';

  it("the line is there, after the nightly's and before the change is read", () => {
    expect(flow).toContain(line);
    const nightly = flow.indexOf('if [ "$SCHEDULE" = "nightly" ]; then COUNTRIES=all; CRAWL=on; fi');
    const train = flow.indexOf(line);
    const read = flow.indexOf('if [ "$COUNTRIES" = "auto" ] || [ "$CRAWL" = "auto" ]');
    expect(nightly).toBeGreaterThan(0);
    expect(train).toBeGreaterThan(nightly);
    expect(read).toBeGreaterThan(train);
  });

  it("only an unasked country list is changed: the line is guarded by auto", () => {
    expect(line.startsWith('if [ "$COUNTRIES" = "auto" ]')).toBe(true);
  });
});
