import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * WHO PAYS WHOM HAS ONE READER (golf money Phase 1, PR 2; `docs/one-rule-one-place.md`, section 8 Money).
 *
 * Whether the settle-up may be shown, and to whom, was decided by each caller in its own spelling: the organizer's settle
 * half, the player's Money screen, the report and the casual round. That is how a player of a club's default event came
 * to be handed every other player's net per round. `whoPaysWhom` (`services/who-pays-whom.ts`) is now the one function
 * that gates it; these sweeps refuse a caller that reads around it. Each has a control, so a sweep that matches nothing
 * cannot pass by matching nothing. The exemptions may only shrink, and each must still do what it is exempted for.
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

const READS_TRANSFERS = /\.transfers\b/;
const CALLS_MONEY_FOR = /(?<![\w.])moneyFor\s*\(/;
const CALLS_ROUND_MONEY_FOR = /(?<![\w.])roundMoneyFor\s*\(/;
const IMPORTS_IT = /from\s+["'][^"']*who-pays-whom["']/;
const CALLS_IT = /(?<![\w.])whoPaysWhom\s*\(\s*\{[\s\S]*?\}\s*\)/g;

/** Who may read a `MoneyView`'s handovers directly, and why. May only shrink. */
const TRANSFERS_READERS: Record<string, string> = {
  "src/lib/services/who-pays-whom.ts": "the one function",
  "src/app/actions/expenses.ts": "recordSettlement's owedCents; it moves onto whoPaysWhom with Mark paid",
  "src/components/MoneyClient.tsx": "draws the ledger whoPaysWhom hands it (only to a viewer who reads everybody); reads handovers once its open change lands",
  "src/components/OrganizerLedger.tsx": "draws the ledger whoPaysWhom hands staff",
  "src/components/SkinsPotClient.tsx": "a skins pot's own view (SkinsPotView.transfers), not the event's MoneyView",
  "src/lib/services/casual-round.ts": "casualMoney, until the report and casual round read the function",
  "src/lib/services/event-report-sections.ts": "the report, until the report and casual round read the function",
};

/** Who may call `moneyFor`, and why. May only shrink. */
const MONEY_FOR_CALLERS: Record<string, string> = {
  "src/lib/services/expenses.ts": "where it is defined",
  "src/lib/services/who-pays-whom.ts": "the one function, once",
  "src/app/actions/expenses.ts": "recordSettlement's re-read; it moves onto whoPaysWhom with Mark paid",
  "src/lib/services/event-report-sections.ts": "the report, until it reads the function",
  "src/lib/services/casual-round.ts": "casualMoney, until it reads the function",
};

/** Who may call `roundMoneyFor`, and why. May only shrink. */
const ROUND_MONEY_FOR_CALLERS: Record<string, string> = {
  "src/lib/services/expenses.ts": "where it is defined",
  "src/lib/services/who-pays-whom.ts": "the one function, once",
  "src/lib/services/casual-round.ts": "casualMoney, until it reads the function",
};

/** The one hand-built viewer: its two pages pass the parts and are another open change's files. May only shrink. */
const HAND_BUILT_VIEWER: Record<string, string> = {
  "src/lib/services/money-settle.ts": "settleHalfFor takes email and isStaff from Prizes and Winners & money",
};

/** Routes a person reaches with no session: they have no viewer to pass, so they may not ask at all (S1.6). */
const PUBLIC_ROUTES = ["src/app/live/", "src/app/demo/", "src/app/play/", "src/app/api/"];

describe("who pays whom has one reader", () => {
  it("CONTROL: each sweep recognises what it refuses, and not its neighbours", () => {
    expect(READS_TRANSFERS.test("const pays = view.transfers.filter((t) => t.fromPlayerId === me);")).toBe(true);
    expect(READS_TRANSFERS.test("transfers: settle(nets),")).toBe(false);
    expect(CALLS_MONEY_FOR.test("const view = await moneyFor(eventId, email);")).toBe(true);
    expect(CALLS_MONEY_FOR.test("const rounds = await roundMoneyFor(eventId, email);")).toBe(false);
    expect(CALLS_ROUND_MONEY_FOR.test("const rounds = await roundMoneyFor(eventId, email);")).toBe(true);
    expect(IMPORTS_IT.test('import { whoPaysWhom } from "@/lib/services/who-pays-whom";')).toBe(true);
    const handBuilt = "await whoPaysWhom({ eventId, viewer: { email, isStaff: true } })";
    const built = "await whoPaysWhom({ eventId: session.eventId, viewer: moneyViewerOf(session, \"screen\") })";
    expect(handBuilt.match(CALLS_IT)?.[0]).not.toContain("viewer: moneyViewerOf(");
    expect(built.match(CALLS_IT)?.[0]).toContain("viewer: moneyViewerOf(");
  });

  it("finds the app and the function at all", () => {
    expect(FILES.length).toBeGreaterThan(200);
    expect(FILES).toContain("src/lib/services/who-pays-whom.ts");
    expect(FILES.filter((f) => PUBLIC_ROUTES.some((r) => f.startsWith(r))).length, "no public route was found").toBeGreaterThan(0);
  });

  it("only the one function (and its named exemptions) reads a MoneyView's handovers", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const readers = FILES.filter((f) => READS_TRANSFERS.test(readSource(f)));
    expect(readers.filter((f) => !(f in TRANSFERS_READERS)), "read the handovers from whoPaysWhom").toEqual([]);
  });

  it("only the one function (and its named exemptions) calls moneyFor or roundMoneyFor", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const money = FILES.filter((f) => CALLS_MONEY_FOR.test(readSource(f)));
    expect(money.filter((f) => !(f in MONEY_FOR_CALLERS)), "ask whoPaysWhom").toEqual([]);
    const rounds = FILES.filter((f) => CALLS_ROUND_MONEY_FOR.test(readSource(f)));
    expect(rounds.filter((f) => !(f in ROUND_MONEY_FOR_CALLERS)), "ask whoPaysWhom").toEqual([]);
  });

  it("no public route imports it", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const importers = FILES.filter((f) => PUBLIC_ROUTES.some((r) => f.startsWith(r))).filter((f) => IMPORTS_IT.test(readSource(f)));
    expect(importers).toEqual([]);
  });

  it("every caller builds its viewer with moneyViewerOf (F9)", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const callers = FILES.filter((f) => f !== "src/lib/services/who-pays-whom.ts" && /(?<![\w.])whoPaysWhom\s*\(/.test(readSource(f)));
    expect(callers.length, "nobody calls whoPaysWhom, so this sweep proves nothing").toBeGreaterThan(1);
    const handBuilt = callers.filter(
      (f) => !(f in HAND_BUILT_VIEWER) && (readSource(f).match(CALLS_IT) ?? []).some((call) => !call.includes("viewer: moneyViewerOf(")),
    );
    expect(handBuilt, "build the viewer with moneyViewerOf(session, \"screen\" | \"action\")").toEqual([]);
  });

  it("every exemption is still a real file that still does it", () => {
    for (const [list, rule] of [
      [TRANSFERS_READERS, READS_TRANSFERS],
      [MONEY_FOR_CALLERS, CALLS_MONEY_FOR],
      [ROUND_MONEY_FOR_CALLERS, CALLS_ROUND_MONEY_FOR],
    ] as const) {
      for (const f of Object.keys(list)) {
        expect(FILES, f).toContain(f);
        expect(rule.test(readSource(f)), `${f} is exempted but no longer does it`).toBe(true);
      }
    }
    for (const f of Object.keys(HAND_BUILT_VIEWER)) {
      const calls = readSource(f).match(CALLS_IT) ?? [];
      expect(calls.some((c) => !c.includes("viewer: moneyViewerOf(")), `${f} is exempted but builds its viewer properly now`).toBe(true);
    }
  });
});
