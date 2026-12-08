import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * A HELD STAKE IS COUNTED IN ONE PLACE (money finding A1, 8 Dec 2026).
 *
 * The defect: the settle-up handed pot RESULTS (won less stake) straight to `settle()`, so a stake the organizer already
 * held was asked for a second time. Twice over, in two files: the outing ledger (`moneyFor`) and the skins pot's own card
 * (`skinsPotFor`). The fix is ONE function, `domain/held-stakes.ts`; this sweep refuses a second copy of the rule and a
 * settle-up that forgets it:
 *
 * 1. Only the files named here call `settle()` from the money module, each with the reason it is safe. A new settle-up
 *    over pot money is added here with its reason, or it reads the ledger (`moneyFor`), which already counts the stakes.
 * 2. The skins card settles through `settleWithHeldStakes`, never bare `settle()`.
 * 3. The ledger's standing folds in `held`, and `gameNets` holds the stakes at each of the three pot families' results.
 * 4. The holder's id is written in one file, and nobody else credits a stake back by hand.
 */

const SRC = join(process.cwd(), "src");
function files(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules") continue;
      out.push(...files(p));
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}
const rel = (p: string) => p.slice(process.cwd().length + 1).replace(/\\/g, "/");
const all = files(SRC).map((p) => ({ path: rel(p), text: readSource(rel(p)) }));

/** A file that takes `settle` from the money module (directly, or through skins-pot's re-export). */
const importsSettle = (text: string) =>
  /import\s*\{[^}]*\bsettle\b[^}]*\}\s*from\s*["'](?:[^"']*domain\/|\.\/)(?:money|skins-pot)["']/.test(text);

const SETTLE_CALLERS: Record<string, string> = {
  "src/lib/domain/money.ts": "defines it",
  "src/lib/domain/held-stakes.ts": "the one place a pot's held stakes are folded in before settling",
  "src/lib/domain/money-rules-version.ts": "fingerprints the expense ledger, which holds no stake",
  "src/lib/services/expenses.ts": "settles `standingNets`, which folds in `held` (asserted below)",
};

describe("a held stake is counted in one place", () => {
  it("only the named files call settle(), each for its stated reason", () => {
    const callers = all.filter((f) => importsSettle(f.text) || (f.path.endsWith("domain/money.ts") && /export function settle\(/.test(f.text)));
    expect(callers.map((f) => f.path).sort()).toEqual(Object.keys(SETTLE_CALLERS).sort());
  });

  it("the skins pot's own list settles through settleWithHeldStakes", () => {
    const text = readSource("src/lib/services/skins-pot.ts");
    expect(text).toMatch(/transfers:[\s\S]{0,80}settleWithHeldStakes\(/);
    expect(text, "a bare settle() of the pot's results asks a held stake again").not.toMatch(/\bsettle\(/);
    expect(text, "the pot card says whether it is a casual round's").toMatch(/casual: isMatch\(event\.shape\)/);
  });

  it("the ledger's standing folds in the held stakes, and gameNets holds them at every pot family", () => {
    const text = readSource("src/lib/services/expenses.ts");
    expect(text).toMatch(/const standingNets = [^;]*\bheld\b[^;]*;/);
    expect(text).toMatch(/settle\(standingNets\)/);
    const body = text.slice(text.indexOf("async function gameNets("), text.indexOf("export async function sidePotResults("));
    expect(body.length, "gameNets was not found").toBeGreaterThan(1000);
    // Skins, the derived pots and the contests: each result added has its stakes held beside it.
    // Each says whose game it is, so a group's own game is settled between its players (`stakesAreHeld`).
    expect(body).toMatch(/hold\(view\.result\.stakeCents, [^;]*, pot\.groupKey\)/);
    expect(body).toMatch(/hold\(game\.buyInCents, entrantIds, game\.groupKey\)/);
    expect(body).toMatch(/hold\(c\.buyInCents, c\.entrantIds, ""\)/);
    expect(body, "a casual round is told it is one").toMatch(/const casual = isMatch\(/);
    expect(body).toMatch(/held: \[\.\.\.heldTotals/);
  });

  it("the holder's id is written once, and only held-stakes.ts credits a stake back", () => {
    const literal = all.filter((f) => f.text.includes('"stake-holder"'));
    expect(literal.map((f) => f.path)).toEqual(["src/lib/domain/held-stakes.ts"]);
    for (const fn of ["heldStakeNets", "stakesAreHeld", "settleWithHeldStakes"]) {
      const defines = all.filter((f) => new RegExp(`function ${fn}\\(`).test(f.text));
      expect(defines.map((f) => f.path), fn).toEqual(["src/lib/domain/held-stakes.ts"]);
    }
  });
});
