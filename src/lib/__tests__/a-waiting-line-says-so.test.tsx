import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/actions/expenses", () => {
  const done = async () => ({ ok: true });
  return { addExpense: done, updateExpense: done, removeExpense: done, recordSettlement: done, removeSettlement: done };
});
vi.mock("@/app/actions/contests", () => ({ requestContestEntry: async () => ({ ok: true }) }));
vi.mock("@/app/actions/side-games", () => ({ requestSideGameEntry: async () => ({ ok: true }) }));
vi.mock("@/app/actions/skins", () => ({ requestSkinsEntry: async () => ({ ok: true }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/money",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/use-keeping-preview", () => ({ useKeepingPreview: () => (href: string) => href }));

import { CurrencyProvider } from "@/components/CurrencyProvider";
import { MoneyClient } from "@/components/MoneyClient";
import { OrganizerLedger } from "@/components/OrganizerLedger";
import type { MoneyView } from "@/lib/services/expenses";
import { wordsOnThePage } from "./drawn-words";

/**
 * A LINE THAT WAITS SAYS SO, AND HAS NO PRESS (row M12; the words of the Golf Product Lead's ruling of 24 Dec 2026).
 *
 * zz-Bea paid zz-Ann $10 and the game they are both in went back to not final. The list still holds the line; what each of
 * them reads, and what the treasurer reads, is here. How much waits is `settle-waits.test.ts`; on real rows, and the door,
 * `a-waiting-line-is-not-marked-settled.audit.test.ts`.
 */
type Line = MoneyView["transfers"][number];
type Stands = MoneyView["standing"][number];
const viewOf = (playerId: string, netCents: number, transfers: Line[], standing: Stands[] = []): MoneyView => ({
  playerId,
  netCents,
  expensesCents: 0,
  gamesCents: 0,
  paidInCents: 0,
  settledCents: 0,
  expenses: [],
  settlements: [],
  standing,
  transfers,
  field: [
    { id: "ann", name: "zz-Ann" },
    { id: "bea", name: "zz-Bea" },
  ],
  rounds: [],
  contests: [],
  waitingContests: [],
  gamesWait: true,
  netSkinsWait: [],
  sideGames: [],
  gameLines: [],
  used: true,
  canAddExpense: true,
  runsIt: true,
});
const annToBea = (cents: number, waitsCents?: number): Line => ({
  fromPlayerId: "ann",
  toPlayerId: "bea",
  fromName: "zz-Ann",
  toName: "zz-Bea",
  cents,
  ...(waitsCents === undefined ? {} : { waitsCents }),
});
/** The page as a person reads it: its words, with one space where the markup broke them. */
const words = (html: string) => wordsOnThePage(html);
const presses = (html: string) => html.match(/Mark settled\s*<\/button>/g)?.length ?? 0;
const player = (view: MoneyView) => renderToStaticMarkup(<CurrencyProvider currency="USD" locale="en-US"><MoneyClient view={view} roundWaits={false} /></CurrencyProvider>);
const treasurer = (view: MoneyView) => renderToStaticMarkup(<CurrencyProvider currency="USD" locale="en-US"><OrganizerLedger view={view} roundWaits={false} /></CurrencyProvider>);

describe("the player's Money, where the whole line waits (P1)", () => {
  it("Ann is not told she owes $10: she is told Bea has paid her and that there is nothing to hand back, with no press on the line", () => {
    const html = player(viewOf("ann", -1000, [annToBea(1000, 1000)]));
    const said = words(html);
    expect(said).toContain("zz-Bea has paid you $10.00, and a game you are both in is not final yet. Nothing to hand back now. It is worked out when the game is final.");
    expect(said).not.toContain("You owe");
    expect(said).toContain("$10.00");
    expect(said).toContain("Waits for a game that is not final yet.");
    expect(presses(html)).toBe(0);
  });

  it("Bea is told her payment is counted when the game is final, not that she is owed $10", () => {
    const said = words(player(viewOf("bea", 1000, [annToBea(1000, 1000)])));
    expect(said).toContain("You have paid zz-Ann $10.00, and a game you are both in is not final yet. It is counted when the game is final.");
    expect(said).not.toContain("You're owed");
  });

  it("CONTROL: the same line with nothing waiting reads You owe $10.00 and has its press", () => {
    const html = player(viewOf("ann", -1000, [annToBea(1000)]));
    const said = words(html);
    expect(said).toContain("You owe");
    expect(said).not.toContain("waits for a game");
    expect(said).not.toContain("Waits for a game");
    expect(presses(html)).toBe(1);
  });
});

describe("the player's Money, where part is asked and part waits (P2)", () => {
  it("Ann owes $30.00 with its press, and $10.00 more waits", () => {
    const html = player(viewOf("ann", -4000, [annToBea(4000, 1000)]));
    const said = words(html);
    expect(said).toContain("You owe");
    expect(said).toContain("$30.00");
    expect(said).not.toContain("$40.00");
    expect(said).toContain("$10.00 more waits for a game that is not final yet.");
    expect(said, "never square: she owes for the dinner").not.toContain("You're square");
    expect(presses(html)).toBe(1);
  });
});

describe("the treasurer's ledger", () => {
  const both = (waitsCents?: number): Stands[] => [
    { playerId: "bea", name: "zz-Bea", netCents: 1000, ...(waitsCents === undefined ? {} : { waitsCents }) },
    { playerId: "ann", name: "zz-Ann", netCents: -1000, ...(waitsCents === undefined ? {} : { waitsCents }) },
  ];

  it("P1: each of them stands at what is asked now, $0.00, with $10.00 waits for a game beside it; the line stays and has no press", () => {
    const html = treasurer(viewOf("", 0, [annToBea(1000, 1000)], both(1000)));
    const said = words(html);
    expect(said.match(/\$10\.00 waits for a game(?! that)/g)).toHaveLength(2);
    expect(said).toContain("Waits for a game that is not final yet.");
    expect(said).toContain("zz-Ann");
    expect(presses(html)).toBe(0);
  });

  it("P2: $30.00 is asked with its press and $10.00 more waits", () => {
    const html = treasurer(viewOf("", 0, [annToBea(4000, 1000)], [{ playerId: "bea", name: "zz-Bea", netCents: 4000, waitsCents: 1000 }, { playerId: "ann", name: "zz-Ann", netCents: -4000, waitsCents: 1000 }]));
    const said = words(html);
    expect(said).toContain("$10.00 more waits for a game that is not final yet.");
    expect(said).toContain("$30.00");
    expect(said).not.toContain("$40.00");
    expect(presses(html)).toBe(1);
  });

  it("CONTROL: nothing waiting, the line has its press and nobody's figure says it waits", () => {
    const html = treasurer(viewOf("", 0, [annToBea(1000)], both()));
    expect(words(html)).not.toMatch(/waits for a game/i);
    expect(presses(html)).toBe(1);
  });
});
