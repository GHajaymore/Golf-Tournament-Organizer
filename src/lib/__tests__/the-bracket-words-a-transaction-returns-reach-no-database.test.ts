import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * `KNOWN_OFF_CLIENT` (transactions-stay-on-their-own-connection.test.ts) lets three scopes of
 * `services/knockout-result.ts` return `reportsHoldWords(…)` / `drawAskedWords(…)` without handing on their client,
 * because those calls are `domain/bracket.ts`'s words and reach no database. This is the proof of it: the file
 * imports no database client and nothing server-only. In a file of its own because it reads the text of a module
 * under mutation (`CANNOT_RUN_IN_THE_SANDBOX`, vitest.mutation.config.ts), as
 * `the-pots-nine-holes-question-waits-for-nothing.test.ts` does for the pots' one call.
 */
describe("the bracket words a transaction returns off its client", () => {
  it("come from a file that imports no database client", () => {
    const src = readSource("src/lib/domain/bracket.ts");
    expect(src, "CONTROL: this is the file that holds them").toContain("export function drawAskedWords");
    expect(src, "CONTROL: this is the file that holds them").toContain("export function reportsHoldWords");
    expect(src, "bracket.ts imports a database client: its calls are no longer pure").not.toMatch(/from "@\/lib\/db"|from "@prisma\/client"|server-only/);
  });
});
