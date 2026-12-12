import { expect, it } from "vitest";
import { readSource } from "./source";

/**
 * The source half of `matrix-toughest-holes-on-the-card-played.test.ts`, on its own because both files it reads are
 * under mutation and the instrumented text cannot be searched (`CANNOT_RUN_IN_THE_SANDBOX`).
 */
it("ONE PLACE ranks a card's holes by its index for a tie: no second sort in the two files that decide one", () => {
  const sorts = (code: string) => code.match(/\.sort\(\(a, b\) => [^)]*(strokeIndex\[|\.si\b)/g) ?? [];
  expect(sorts("holes.sort((a, b) => a.si - b.si)"), "CONTROL: the copy standings.ts held").toHaveLength(1);
  expect(sorts(readSource("src/lib/domain/match-tiebreak.ts"))).toHaveLength(1);
  expect(sorts(readSource("src/lib/domain/standings.ts"))).toHaveLength(0);
});
