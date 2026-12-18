import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * MONEY IS WORKED OUT IN THE MONEY MODULE, AND IT IS NEVER MOVED (foundation
 * pass, layer 8, 2026-10-23).
 *
 * Two rules, each a sweep with a control:
 *
 * 1. THE ARITHMETIC OF A POT IS IN `src/lib/domain`'s money files. What a pot
 *    holds (`potCents`), how it divides (`splitExactly`) and who hands what to
 *    whom (`settle`) are each one function. The re-measure that wrote this
 *    found the pot multiplied out by hand in six places, and the tournament
 *    report multiplying by the wrong count — the players whose net was not
 *    nought — so a pot of five with three breaking even read "2 in".
 *
 * 2. TOURNEYHQ CALCULATES AND RECORDS MONEY. IT NEVER MOVES MONEY (CLAUDE.md,
 *    hard rule 7). The one payment provider the app talks to is for the club's
 *    own subscription, and it lives in `services/billing.ts` and its webhook.
 *    No other file may import it, nothing may call a transfer or a payout, and
 *    billing may not read the players' ledger — so a side game, a skins pot or
 *    a shared cost can never become a charge.
 */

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
const FILES = sources("src");

/** The money module: the files that hold a side game's or a shared cost's arithmetic. */
const MONEY_MODULE = new Set(
  [
    "money",
    "money-layout",
    "money-breakdown",
    "money-mode",
    "money-rules-version",
    "money-format",
    "derived-games",
    "skins-pot",
    "skins",
    "nassau",
    "contests",
    "expenses",
    "pot-entry",
  ].map((m) => `src/lib/domain/${m}.ts`),
);

/** Outside the module and allowed, each with its reason. May only shrink. */
const ALLOWED: Record<string, string> = {
  "src/components/MoneyClient.tsx": "the entry form's preview, printed as \"about … each\" while a bill is typed",
};

const POT_BY_HAND = /\b\w*(?:buyIn|stake)Cents\s*\*|\*\s*[\w.]*(?:buyIn|stake)Cents\b/;
const DIVIDED_BY_HAND = /[cC]ents\)?\s*\/\s*[\w.]+\.length\b/;
const SPLIT_OR_SETTLE_WRITTEN = /function\s+(?:splitExactly|settle)\s*\(/;

describe("the arithmetic of a pot is in the money module", () => {
  it("CONTROL: the sweep recognises the lines it replaced, and not a stake read or formatted", () => {
    expect(POT_BY_HAND.test("potCents: c.buyInCents * m.entrants.length,")).toBe(true);
    expect(POT_BY_HAND.test("${money(g.buyInCents * nets.length)} pot.")).toBe(true);
    expect(POT_BY_HAND.test("const pot = stakeCents * players.length;")).toBe(true);
    expect(DIVIDED_BY_HAND.test("const each = Math.floor(Math.abs(cents) / shareIds.length);")).toBe(true);
    expect(POT_BY_HAND.test("const cents = Math.round(Number(buyInCents));")).toBe(false);
    expect(POT_BY_HAND.test("potCents: potCentsOf(g.buyInCents, membership.entrants.length),")).toBe(false);
    expect(SPLIT_OR_SETTLE_WRITTEN.test("export function settle(nets: Net[]): Transfer[] {")).toBe(true);
  });

  it("finds the app at all", () => {
    expect(FILES.length).toBeGreaterThan(200);
    expect(FILES.filter((f) => MONEY_MODULE.has(f)).length).toBe(MONEY_MODULE.size);
  });

  it("no pot is multiplied out, or money divided by a head count, outside it", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const strays = FILES.filter((f) => !MONEY_MODULE.has(f) && !(f in ALLOWED)).filter((f) => {
      const src = readSource(f);
      return POT_BY_HAND.test(src) || DIVIDED_BY_HAND.test(src);
    });
    expect(strays, "ask potCents(stake, entrants) or splitExactly(total, weights) in domain/money.ts").toEqual([]);
  });

  it("there is one split and one settle-up, in domain/money.ts", () => {
    const writers = FILES.filter((f) => SPLIT_OR_SETTLE_WRITTEN.test(readSource(f)));
    expect(writers).toEqual(["src/lib/domain/money.ts"]);
  });

  /**
   * AND ONE CALLER OF THE SETTLE-UP (golf money Phase 1, PR 2): the netted handovers (few, not always the fewest) are worked out by `moneyFor` and by a
   * skins pot's own view, and every screen asks `whoPaysWhom` for them. A third importer of `settle` would be a second
   * list that disagrees with the netted one (a group's own list, S14, is Phase 2 for exactly that reason).
   */
  // `domain/skins-pot.ts` re-exports it, so an import from there is the same function.
  const IMPORTS_SETTLE = /import\s*(?:type\s*)?\{[^}]*\bsettle\b[^}]*\}\s*from\s*["'][^"']*\/(?:money|skins-pot)["']/;
  // Since money finding A1 (#1586) a skins pot's own view settles through `settleWithHeldStakes`, so its importer is
  // `domain/held-stakes.ts` (the one place a held stake is folded in) and `services/skins-pot.ts` no longer imports it.
  const SETTLE_IMPORTERS = ["src/lib/domain/held-stakes.ts", "src/lib/services/expenses.ts"];

  it("CONTROL: the settle-up importer sweep sees an import of settle, on one line or several, and not of its neighbours", () => {
    expect(IMPORTS_SETTLE.test('import { potCents as potCentsOf, settle, type Transfer } from "../domain/money";')).toBe(true);
    expect(IMPORTS_SETTLE.test('import {\n  skinsPot,\n  settle,\n} from "../domain/skins-pot";')).toBe(true);
    expect(IMPORTS_SETTLE.test('import {\n  splitExactly,\n  settle,\n} from "@/lib/domain/money";')).toBe(true);
    expect(IMPORTS_SETTLE.test('import { potCents } from "@/lib/domain/money";')).toBe(false);
    expect(IMPORTS_SETTLE.test('import { settleHalfFor } from "@/lib/services/money-settle";')).toBe(false);
  });

  it("only the money services import the settle-up; every screen asks whoPaysWhom", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const importers = FILES.filter((f) => !MONEY_MODULE.has(f) && IMPORTS_SETTLE.test(readSource(f)));
    expect(importers.sort()).toEqual([...SETTLE_IMPORTERS].sort());
  });

  it("every exemption is still a real file that still does it", () => {
    for (const f of Object.keys(ALLOWED)) {
      expect(FILES, f).toContain(f);
      const src = readSource(f);
      expect(POT_BY_HAND.test(src) || DIVIDED_BY_HAND.test(src), `${f} is exempted but no longer does it`).toBe(true);
    }
  });
});

/**
 * 3. A NAMED CONTEST'S MONEY PASSES THE FINALITY GATE BEFORE IT IS COUNTED (Golf Pro R13; finding contest-live-8dec).
 *
 *    `contestNets` / `contestLedger` work out what a contest does to the money; they ask only "is a winner named". A
 *    winner ticked on a round still open is only LEADING, so every function outside the domain that works a contest's
 *    money out must first ask `contestFinalityFor` (which asks `contestMoneyIsFinal`, the one rule). A sink written
 *    later that forgets is refused here, by name. The real rows are held by `a-contest-pays-only-when-final.audit.test.ts`.
 */
describe("a contest's money is counted only after the finality gate (R13)", () => {
  const CONTEST_MONEY = /\bcontest(?:Nets|Ledger)\s*\(/g;
  const GATE = /\bcontest(?:FinalityFor|MoneyIsFinal)\s*\(/;
  const DECLARATION = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b/gm;

  /** Each call that works out a contest's money with no gate asked earlier in the same top-level function: "file:line". */
  function ungated(file: string, src: string): string[] {
    const out: string[] = [];
    for (const m of src.matchAll(CONTEST_MONEY)) {
      const at = m.index ?? 0;
      let from = 0;
      for (const d of src.matchAll(DECLARATION)) if ((d.index ?? 0) < at) from = d.index ?? 0;
      if (!GATE.test(src.slice(from, at))) out.push(`${file}:${src.slice(0, at).split("\n").length}`);
    }
    return out;
  }

  it("CONTROL: a function that works out a contest's money with no gate is named; one that asks first is not", () => {
    const bare = "export async function sink(id) {\n  const rows = await load(id);\n  return contestLedger(rows);\n}\n";
    const gated =
      "export async function sink(id) {\n  const isFinal = await contestFinalityFor(id);\n  return contestLedger(rows.filter(isFinal));\n}\n";
    const gateInAnotherFunction =
      "async function a(id) {\n  return contestFinalityFor(id);\n}\nfunction b(c) {\n  return contestNets(c);\n}\n";
    expect(ungated("x.ts", bare)).toEqual(["x.ts:3"]);
    expect(ungated("x.ts", gated)).toEqual([]);
    expect(ungated("x.ts", gateInAnotherFunction)).toEqual(["x.ts:5"]);
  });

  it("finds the sinks at all (the ledger and the player's own line)", () => {
    const callers = FILES.filter((f) => !f.startsWith("src/lib/domain/")).filter((f) => {
      CONTEST_MONEY.lastIndex = 0;
      return CONTEST_MONEY.test(readSource(f));
    });
    expect(callers).toContain("src/lib/services/expenses.ts");
    expect([...readSource("src/lib/services/expenses.ts").matchAll(CONTEST_MONEY)].length).toBeGreaterThanOrEqual(2);
  });

  it("every function outside the domain that works out a contest's money asks contestFinalityFor first", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const strays = FILES.filter((f) => !f.startsWith("src/lib/domain/")).flatMap((f) => ungated(f, readSource(f)));
    expect(strays, "ask contestFinalityFor(eventId) and count only the contests it says are final (R13)").toEqual([]);
  });
});

describe("TourneyHQ records money and never moves it", () => {
  const PROVIDER = /from\s+["'](?:stripe|@stripe\/[\w-]+|paypal[\w/-]*|@paypal\/[\w-]+|braintree|square|@square\/[\w-]+|plaid|@adyen\/[\w-]+)["']/;
  const MOVES_MONEY = /\.(?:transfers|payouts|paymentIntents|charges|refunds)\.create\s*\(|api\.(?:stripe|paypal)\.com|venmo:\/\/|paypal\.me\//i;
  const BILLING = ["src/lib/services/billing.ts", "src/app/api/stripe/webhook/route.ts"];
  const LEDGER = /from\s+["'][^"']*(?:services\/expenses|services\/skins-pot|domain\/derived-games|domain\/skins-pot|domain\/expenses|domain\/contests|domain\/money)["']/;

  it("CONTROL: the sweep recognises a payment provider and a call that moves money", () => {
    expect(PROVIDER.test('import Stripe from "stripe";')).toBe(true);
    expect(PROVIDER.test('import { loadStripe } from "@stripe/stripe-js";')).toBe(true);
    expect(MOVES_MONEY.test("await stripe.transfers.create({ amount, destination })")).toBe(true);
    expect(MOVES_MONEY.test("await stripe.paymentIntents.create({ amount })")).toBe(true);
    expect(MOVES_MONEY.test('href={`venmo://paycharge?amount=${x}`}')).toBe(true);
    expect(MOVES_MONEY.test("const session = await stripe.checkout.sessions.create({")).toBe(false);
    expect(LEDGER.test('import { moneyFor } from "./expenses";')).toBe(false); // a relative import is read below
    expect(LEDGER.test('import { moneyFor } from "@/lib/services/expenses";')).toBe(true);
  });

  it("only the club's own billing imports a payment provider", () => {
    const importers = FILES.filter((f) => PROVIDER.test(readSource(f)));
    expect(importers.length, "the sweep found no billing at all").toBeGreaterThan(0);
    expect(importers.filter((f) => !BILLING.includes(f))).toEqual([]);
  });

  it("nothing anywhere makes a transfer, a payout, a charge or a payment link", () => {
    expect(FILES.filter((f) => MOVES_MONEY.test(readSource(f)))).toEqual([]);
  });

  it("billing reads nothing of the players' ledger", () => {
    for (const f of BILLING) {
      const src = readSource(f);
      expect(LEDGER.test(src), f).toBe(false);
      expect(/from\s+["']\.\/(?:expenses|skins-pot)["']/.test(src), f).toBe(false);
    }
  });
});
