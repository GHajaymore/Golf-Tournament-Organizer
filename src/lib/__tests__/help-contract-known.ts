/**
 * THE HELP CONTRACT'S KNOWN VIOLATIONS (help-audit fix 15, 8 Dec 2026): what `help-contract.test.ts` found on the day it was written.
 *
 * A ratchet: a NEW violation fails the test, and so does a line here whose violation has been fixed, so this list only shrinks.
 * `key` is what the test reports (where | what), `line` is the first line it was said on when the list was written
 * (guide-steps.ts for `guide:`, `guide/redesign/<screen>.ts` for `variant:`; informational, it drifts), `fixedBy` is the work
 * expected to remove it. To fix one: change the guide and delete its line here, in the same pull request.
 */
export const KNOWN_HELP_VIOLATIONS: ReadonlyArray<{ key: string; line: number; fixedBy: string }> = [
  { key: "guide:create | Tournament details -> Event details", line: 136, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:create | where | the Players & scoring card", line: 209, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:day | Tournament details -> Event details", line: 585, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:draw | Prizes & payouts -> Prizes & side games", line: 482, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:draw | Tee sheet -> Tee times & draw", line: 445, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:faq | Tee sheet -> Tee times & draw", line: 781, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:faq | Tournament details -> Event details", line: 786, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:field | Tee sheet -> Tee times & draw", line: 357, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:field | Tournament details -> Event details", line: 372, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:field | where | Entries, once the tournament is launched", line: 393, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:launch | Tournament details -> Event details", line: 506, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:money | Prizes & payouts -> Prizes & side games", line: 681, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:recipes | Tee sheet -> Tee times & draw", line: 757, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:rounds | Prizes & payouts -> Prizes & side games", line: 340, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:rounds | Tournament details -> Event details", line: 254, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:special | Tee sheet -> Tee times & draw", line: 648, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "guide:start | Tee sheet -> Tee times & draw", line: 61, fixedBy: "help-audit fix 2, the guide sweep after #1587 (room tokens)" },
  { key: "variant:clubSettings/clubaccess | where | On this event", line: 20, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:clubSettings/clubaccess | where | Staff & access", line: 16, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:courses/clubcourses | where | Courses", line: 16, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:event/eventscreen | where | Event", line: 16, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:events/startevent | where | Start an event", line: 15, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:events/startevent | where | The first screen after sign-up, or Tournaments", line: 22, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:home/homelaunch | where | Any set-up screen", line: 44, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:home/homeshare | where | Home", line: 75, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:home/homeshare | where | Share", line: 77, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:home/hometrack | where | Every screen", line: 20, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:home/hometrack | where | the bar at the top · Home", line: 20, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:leaderboard | replaces nothing yet reuses Part 8 | leaderboardviews", line: 11, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:members/clubmembers | where | a member's name", line: 22, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:money | replaces nothing yet reuses Part 8 | winnersmoney", line: 11, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:players/playersroom | where | Entries, Flights, Teams, Cup teams", line: 22, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:players/playersroom | where | Players", line: 15, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:prizes | replaces nothing yet reuses Part 5 | prizesoffer", line: 11, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:results | replaces nothing yet reuses Part 10 | makefinal", line: 5, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:scoreEntry | replaces nothing yet reuses Part 7 | scoreentry", line: 5, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:scoreEntry/scoreentry | where | Close Round n", line: 18, fixedBy: "R16, when the redesign variants fold into the guide" },
  { key: "variant:teeTimes | replaces nothing yet reuses Part 5 | teetimes", line: 5, fixedBy: "R16, when the redesign variants fold into the guide" },
];
