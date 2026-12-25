/**
 * HOW MANY TIMES A SCREEN MAY READ THE DATABASE TO DRAW ITSELF ONCE: the ratchet, kept as `journey-budgets.ts` keeps a
 * journey's presses. Counted by `reads-per-draw.spec.ts`, off the test server's own record (`src/lib/e2e-read-count.ts`).
 *
 * CEILING  what CI counted, TABLE BY TABLE. A screen over it in all fails ("this change reads more"), and the failure says
 *          which tables. A screen more than `SLACK` under it fails too: "lower it in this pull request", so a saving
 *          cannot be quietly spent by the next change. Raising one needs a named ruling (who, when) beside it.
 *          Every screen has one: a new screen's is pasted from the "READS PER DRAW" line its run prints.
 * HARD TOP never passed, whatever the ceiling says. `read-budgets-only-go-down.test.ts` holds each one down.
 */
export type TableReads = Readonly<Record<string, number>>;
export type ReadBudget = {
  /** The screen, in words, for the failure. */
  readonly what: string;
  readonly ceiling: TableReads;
  readonly hardTop: number;
};

/** How far under its ceiling a screen may read before the ceiling must come down with it. */
export const SLACK = 3;

// Counted from the code before this was written (14 Dec 2026): a casual round's /entry 323 and the step through /dashboard
// 150. After, all four were counted by CI (14 Dec 2026), and their hard tops are those counts.
export const READ_BUDGETS = {
  "casual-entry": {
    what: "a casual round's screen (/entry)",
    ceiling: { Event: 15, Player: 14, Course: 10, Stage: 10, Organization: 9, MatchScorecard: 6, Scorecard: 6, OrganizationMember: 5, TeamScorecard: 5, Tee: 5, Group: 4, Match: 4, SideGame: 4, Team: 4, Account: 3, AuditLog: 3, EventCourse: 3, Settlement: 3, SkinsPot: 3, BracketWinner: 2, Contest: 2, Expense: 2, Member: 2, RoundHandicap: 2, SideGameEntry: 2, Subscription: 2, User: 2, BracketReport: 1, ContestEntry: 1, ExpensePayment: 1, ExpenseShare: 1, PlatformSetting: 1, Prize: 1, SkinsEntry: 1 },
    hardTop: 139,
  },
  "casual-dashboard": {
    what: "the step through /dashboard to a casual round",
    ceiling: { Event: 10, OrganizationMember: 6, Account: 4, Organization: 4, User: 4, Member: 2 },
    hardTop: 30,
  },
  "casual-skins-entry": {
    what: "a casual skins round of four (/entry)",
    // One more than the 151 CI counted: a round with a skins pot also asks whether it was made 18 holes after the pot was, to
    // tell the people in it (ruling 10; raised by the Principal Engineer, 14 Dec 2026). One AuditLog read; a round with no pot asks nothing.
    ceiling: { Event: 16, Player: 16, Stage: 13, Course: 12, Organization: 9, Scorecard: 6, Tee: 6, Group: 5, MatchScorecard: 5, OrganizationMember: 5, TeamScorecard: 5, EventCourse: 4, Match: 4, SideGame: 4, AuditLog: 4, SkinsPot: 4, Account: 3, RoundHandicap: 3, Settlement: 3, SkinsEntry: 3, Team: 3, BracketWinner: 2, Contest: 2, Expense: 2, Member: 2, Subscription: 2, User: 2, BracketReport: 1, ContestEntry: 1, ExpensePayment: 1, ExpenseShare: 1, PlatformSetting: 1, Prize: 1, SideGameEntry: 1 },
    hardTop: 152,
  },
  "organizer-dashboard": {
    what: "the organizer's dashboard",
    ceiling: { Event: 17, Organization: 10, Player: 9, OrganizationMember: 8, Stage: 7, Account: 4, Course: 3, Group: 3, Scorecard: 3, Subscription: 3, User: 3, AuditLog: 2, BracketWinner: 2, EventCourse: 2, Match: 2, MatchScorecard: 2, Member: 2, SideGame: 2, SkinsPot: 2, Team: 2, TeamScorecard: 2, Announcement: 1, BracketReport: 1, Contest: 1, PlatformSetting: 1, Prize: 1, RoundHandicap: 1, Tee: 1 },
    hardTop: 97,
  },
  // The same size of tournament with Round 1 scored on a card typed for it: what is asked of a course only once there are scores on its
  // card. Counted by CI on its first run (20 Dec 2026). The dashboard is the one above with one AuditLog read more, 98.
  "scored-dashboard": {
    what: "the organizer's dashboard, with a round scored on a typed card",
    ceiling: { Event: 17, Organization: 10, Player: 9, OrganizationMember: 8, Stage: 7, Account: 4, AuditLog: 3, Course: 3, Group: 3, Scorecard: 3, Subscription: 3, User: 3, BracketWinner: 2, EventCourse: 2, Match: 2, MatchScorecard: 2, Member: 2, SideGame: 2, SkinsPot: 2, Team: 2, TeamScorecard: 2, Announcement: 1, BracketReport: 1, Contest: 1, PlatformSetting: 1, Prize: 1, RoundHandicap: 1, Tee: 1 },
    hardTop: 98,
  },
  // No LeaguePlayoffHole here: Clear scores looks for one only where a league's could be recorded (`playoffHolesCanBe`), and a league's
  // Score entry is one read more than this. Counted again by CI (25 Dec 2026), 126 before: Clear scores is marked from the rows already read,
  // and a round is asked for its course only where the loaded tournament says none may be chosen.
  "scored-entry": {
    what: "Score entry of a round scored on a typed card (/entry)",
    // The scores a phone sent for a player it no longer keeps score for are one AuditLog read (golf ruling, 23 Dec 2026). The cards
    // returned are counted from the rows the page already holds, one Scorecard read fewer, so the whole did not go up.
    ceiling: { Event: 16, Player: 13, Stage: 12, Organization: 8, Course: 6, Group: 6, Scorecard: 5, MatchScorecard: 4, OrganizationMember: 4, SideGame: 4, TeamScorecard: 4, Tee: 4, Account: 3, AuditLog: 4, EventCourse: 3, RoundHandicap: 3, BracketWinner: 2, Match: 2, SkinsPot: 2, Subscription: 2, Team: 2, User: 2, BracketReport: 1, Contest: 1, Member: 1, PlatformSetting: 1, Prize: 1, Settlement: 1 },
    hardTop: 126,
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
  const was = readsIn(budget.ceiling);
  if (total > budget.hardTop) out.push(`${budget.what} read the database ${total} times; it must never pass ${budget.hardTop}. By table: ${JSON.stringify(counted)}`);
  if (total > was) out.push(`${budget.what} read the database ${total} times, and its ceiling is ${was}. This change added: ${tableDifference(counted, budget.ceiling)}`);
  if (total < was - SLACK) out.push(`${budget.what} read the database ${total} times, under its ceiling of ${was}. Lower it in this pull request: ${JSON.stringify(counted)}`);
  return out;
}
