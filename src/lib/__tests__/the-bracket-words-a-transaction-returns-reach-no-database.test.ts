import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * `KNOWN_OFF_CLIENT` (transactions-stay-on-their-own-connection.test.ts) lets three scopes of
 * `services/knockout-result.ts` return `reportsHoldWords(…)` / `drawAskedWords(…)` without handing on their client,
 * because those calls are `domain/bracket.ts`'s words and reach no database; and two more return `parseBracketDraw(…)`, of the
 * same file, and `aTieIsPlayedIn(…)` of `domain/who-may-be-drawn.ts`. This is the proof of it: neither file
 * imports a database client or anything server-only. In a file of its own because it reads the text of a module
 * under mutation (`CANNOT_RUN_IN_THE_SANDBOX`, vitest.mutation.config.ts), as
 * `the-pots-nine-holes-question-waits-for-nothing.test.ts` does for the pots' one call.
 */
const REACHES_A_DATABASE = /from "@\/lib\/db"|from "@prisma\/client"|server-only/;

describe("the bracket words a transaction returns off its client", () => {
  it("come from a file that imports no database client", () => {
    const src = readSource("src/lib/domain/bracket.ts");
    expect(src, "CONTROL: this is the file that holds them").toContain("export function drawAskedWords");
    expect(src, "CONTROL: this is the file that holds them").toContain("export function reportsHoldWords");
    expect(src, "CONTROL: this is the file that holds them").toContain("export function parseBracketDraw");
    expect(src, "bracket.ts imports a database client: its calls are no longer pure").not.toMatch(REACHES_A_DATABASE);
  });

  it("and so does the question whether a flight has a tie played", () => {
    const src = readSource("src/lib/domain/who-may-be-drawn.ts");
    expect(src, "CONTROL: this is the file that holds it").toContain("export function aTieIsPlayedIn");
    expect(src, "who-may-be-drawn.ts imports a database client: its call is no longer pure").not.toMatch(REACHES_A_DATABASE);
  });
});
