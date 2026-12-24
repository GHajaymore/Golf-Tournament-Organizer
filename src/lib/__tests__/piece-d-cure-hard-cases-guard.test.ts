import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * PIECE D'S CURE, FINDING 9 (the Principal Engineer's review of 50f807881, 23 Dec 2026): THE TRANSACTION GUARD PINS THE LEAGUE'S
 * GUARDED WRITE BY NAME. Hard case written before the correction, by the Test Engineer, not the builder.
 *
 * `setLeagueSettings` writes the five settings inside a transaction through `writeOver(tx)` (`src/app/actions/league.ts`), whose
 * WHERE holds the figures judged and whose count of 0 rolls the transaction back, awards taken back included. The guard
 * (`transactions-stay-on-their-own-connection.test.ts`) finds every function handed a client and holds it to its own connection;
 * it also lists, by name, the helpers it must find, "so a finder that stopped seeing them could not pass by seeing nothing". Until
 * `writeOver(tx)` is on that list, a finder that stopped seeing it (an arrow it no longer parses, a type it no longer reads as a
 * client) would sweep league.ts and pass on nothing.
 *
 *   F9     the guard's list of helpers it must find names `writeOver(tx)`: RED on 50f807881 (it is not there)
 *   F9-C   control: league.ts still holds the helper under that name, handed the client by its type, so the pin names something
 *          real (green before and after)
 *
 * Planted fault for the cure: `writeOver(tx)` taken off the guard's list.
 *
 *   npx vitest run piece-d-cure-hard-cases-guard
 */

const GUARD = "src/lib/__tests__/transactions-stay-on-their-own-connection.test.ts";
const LEAGUE = "src/app/actions/league.ts";

/** The guard's list of helpers it must find: the array handed to `arrayContaining` after `helpers.map(`, comments out. */
function pinnedHelpers(): string {
  const guard = readSource(GUARD);
  const at = guard.indexOf("expect(helpers.map(");
  expect(at, "STAGING: the guard no longer pins the helpers it must find by name, so this row has nothing to read").toBeGreaterThan(-1);
  const list = guard.indexOf("arrayContaining([", at);
  expect(list, "STAGING: the guard's pin of its helpers is no longer an arrayContaining list").toBeGreaterThan(-1);
  return guard.slice(list, guard.indexOf("])", list));
}

describe("F9 the transaction guard pins the league's guarded write", () => {
  it("F9 the guard's list of helpers it must find names writeOver(tx), the league settings' write", () => {
    expect(pinnedHelpers(), "a finder that stopped seeing league.ts's writeOver(tx) would pass on nothing: it is not on the guard's list").toContain('"writeOver(tx)"');
  });

  it("F9-C league.ts holds writeOver, handed the transaction's client by its type", () => {
    expect(readSource(LEAGUE), "the helper the pin names is gone or no longer takes a client: the pin would name nothing").toMatch(
      /const writeOver = async \(tx: Prisma\.TransactionClient\b/,
    );
  });
});
