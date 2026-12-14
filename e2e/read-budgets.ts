/**
 * HOW MANY TIMES A SCREEN MAY READ THE DATABASE TO DRAW ITSELF ONCE: the ratchet, kept as `journey-budgets.ts` keeps a
 * journey's presses. Counted by `reads-per-draw.spec.ts`, off the test server's own record (`src/lib/e2e-read-count.ts`).
 *
 * CEILING  what CI counted, TABLE BY TABLE. A screen over it in all fails ("this change reads more"), and the failure says
 *          which tables. A screen more than `SLACK` under it fails too: "lower it in this pull request", so a saving
 *          cannot be quietly spent by the next change. Raising one needs a named ruling (who, when) beside it.
 *          `null` is NOT YET COUNTED: the run prints the line to paste here, and only the hard top is held.
 * HARD TOP never passed, whatever the ceiling says. `read-budgets-only-go-down.test.ts` holds each one down.
 */
export type TableReads = Readonly<Record<string, number>>;
export type ReadBudget = {
  /** The screen, in words, for the failure. */
  readonly what: string;
  readonly ceiling: TableReads | null;
  /** Null: measured and printed, held where it is counted, with no top promised. */
  readonly hardTop: number | null;
};

/** How far under its ceiling a screen may read before the ceiling must come down with it. */
export const SLACK = 3;

// Counted from the code before this was written (14 Dec 2026): a casual round's /entry 323 and the step through /dashboard
// 150. After: 136 and about 30. The skins round and the organizer's dashboard were counted by CI (14 Dec 2026), and their
// hard tops are those counts.
export const READ_BUDGETS = {
  // NOT YET COUNTED by CI, these two: paste each `ceiling` from its own "READS PER DRAW" line in the next run.
  "casual-entry": { what: "a casual round's screen (/entry)", ceiling: null, hardTop: 150 },
  "casual-dashboard": { what: "the step through /dashboard to a casual round", ceiling: null, hardTop: 80 },
  "casual-skins-entry": {
    what: "a casual skins round of four (/entry)",
    ceiling: { Event: 16, Player: 16, Stage: 13, Course: 12, Organization: 9, Scorecard: 6, Tee: 6, Group: 5, MatchScorecard: 5, OrganizationMember: 5, TeamScorecard: 5, EventCourse: 4, Match: 4, SideGame: 4, SkinsPot: 4, Account: 3, AuditLog: 3, RoundHandicap: 3, Settlement: 3, SkinsEntry: 3, Team: 3, BracketWinner: 2, Contest: 2, Expense: 2, Member: 2, Subscription: 2, User: 2, BracketReport: 1, ContestEntry: 1, ExpensePayment: 1, ExpenseShare: 1, PlatformSetting: 1, Prize: 1, SideGameEntry: 1 },
    hardTop: 151,
  },
  "organizer-dashboard": {
    what: "the organizer's dashboard",
    ceiling: { Event: 17, Organization: 10, Player: 9, OrganizationMember: 8, Stage: 7, Account: 4, Course: 3, Group: 3, Scorecard: 3, Subscription: 3, User: 3, AuditLog: 2, BracketWinner: 2, EventCourse: 2, Match: 2, MatchScorecard: 2, Member: 2, SideGame: 2, SkinsPot: 2, Team: 2, TeamScorecard: 2, Announcement: 1, BracketReport: 1, Contest: 1, PlatformSetting: 1, Prize: 1, RoundHandicap: 1, Tee: 1 },
    hardTop: 97,
  },
} as const satisfies Record<string, ReadBudget>;

export type CountedScreen = keyof typeof READ_BUDGETS;

/** The lines a server wrote, one table a line, added up: most read first. */
export function tablesOf(log: string): TableReads {
  const counts = new Map<string, number>();
  for (const line of log.split("\n")) if (line) counts.set(line, (counts.get(line) ?? 0) + 1);
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
}

export const readsIn = (tables: TableReads): number => Object.values(tables).reduce((n, k) => n + k, 0);

/** The one line CI prints for a screen, ready to paste as its `ceiling`. */
export const readsLine = (screen: string, tables: TableReads): string => `READS PER DRAW ${screen}: ${readsIn(tables)} reads. ceiling: ${JSON.stringify(tables)}`;

/** What changed, table by table: "Player 12 (was 9)". */
export function tableDifference(counted: TableReads, ceiling: TableReads): string {
  const names = [...new Set([...Object.keys(ceiling), ...Object.keys(counted)])];
  return names
    .filter((t) => (counted[t] ?? 0) !== (ceiling[t] ?? 0))
    .map((t) => `${t} ${counted[t] ?? 0} (was ${ceiling[t] ?? 0})`)
    .join(", ");
}

/** Everything wrong with a count, in words; empty when it is where it should be. */
export function readBreaches(budget: ReadBudget, counted: TableReads): string[] {
  const total = readsIn(counted);
  const out: string[] = [];
  if (budget.hardTop !== null && total > budget.hardTop) out.push(`${budget.what} read the database ${total} times; it must never pass ${budget.hardTop}. By table: ${JSON.stringify(counted)}`);
  if (budget.ceiling) {
    const was = readsIn(budget.ceiling);
    if (total > was) out.push(`${budget.what} read the database ${total} times, and its ceiling is ${was}. This change added: ${tableDifference(counted, budget.ceiling)}`);
    if (total < was - SLACK) out.push(`${budget.what} read the database ${total} times, under its ceiling of ${was}. Lower it in this pull request: ${JSON.stringify(counted)}`);
  }
  return out;
}
