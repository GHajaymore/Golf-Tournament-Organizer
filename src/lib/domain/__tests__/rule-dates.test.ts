import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import * as dates from "../rule-dates";
import { GUIDE_STEPS } from "@/lib/guide-steps";
import { readSource } from "@/lib/__tests__/source";

/**
 * EVERY CORRECTED RULE BEGINS ON ONE DAY, KEPT IN ONE LINE (12 Dec 2026). Six rules were corrected together by three
 * groups of work. If each kept its own day, one tournament completed between two of them would be read half by the old
 * rules and half by the new: a board and a cut, or a league table and its match lines, that disagree.
 */
const DAY = new Date(dates.RULES_CORRECTED_ON);
/**
 * A RULE THAT SHIPS LATER HAS ITS OWN DAY (Golf, 24 Dec 2026): each named here with the one line that says it, and the words the guide says
 * it in. A day shared by two rules that ship apart is early for one of them or late for the other. The next such rule adds its own row.
 */
const OWN_DAYS: ReadonlyArray<{ rule: string; line: string; guide: (day: string) => string }> = [
  { rule: "FLIGHT_OF_ONE_FROM", line: "FLIGHT_OF_ONE_RULE_ON", guide: (day) => `A tournament completed before ${day} keeps the places it was read out with.` },
  {
    rule: "BOARDS_NEED_AN_INDEX_FROM",
    line: "BOARDS_NEED_AN_INDEX_ON",
    guide: (day) => `A tournament completed before ${day} keeps the table it published and what its net skins paid.`,
  },
  { rule: "ROUND_ROBIN_MOVES_ON_FROM", line: "ROUND_ROBIN_RULE_ON", guide: (day) => `A league completed before ${day} keeps the round its table was read out on.` },
  { rule: "MATCH_ENDINGS_FROM", line: "MATCH_ENDINGS_RULE_ON", guide: (day) => `A tournament completed before ${day} keeps what its side games paid.` },
];
const every = Object.entries(dates).filter((e): e is [string, Date] => (e[1] as unknown) instanceof Date);
const each = every.filter(([name]) => !OWN_DAYS.some((o) => o.rule === name));
const lineOf = (name: string) => String((dates as Record<string, unknown>)[name]);
const ruleDay = (name: string) => every.find(([n]) => n === name)?.[1].getTime() ?? Number.NaN;
const HOUR = 3_600_000;
/** Whether a tournament completed at this moment keeps what it was read out with, for one rule. */
const kept = (rule: string, completedAt: number) => dates.completedBefore({ status: "completed", completedAt: new Date(completedAt) }, new Date(ruleDay(rule)));
const inTheGuide = (at: Date) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(at);
/** Every day the guide names after "before", in the order it is read. */
const named = [...JSON.stringify(GUIDE_STEPS).matchAll(/(?:entered|begun|completed) before (\d{1,2} [A-Z][a-z]+ \d{4})/g)].map((m) => m[1]);

describe("the one day", () => {
  it("is the start of a day, and the day of every corrected rule", () => {
    expect(dates.RULES_CORRECTED_ON.endsWith("T00:00:00Z")).toBe(true);
    expect(each.map(([name]) => name).sort()).toEqual([
      "BOARD_RULES_FROM", "CUP_SETTLED_FROM", "KNOCKOUT_PLACES_FROM_THE_DRAW_FROM", "LEAGUE_EVERY_MEETING_FROM", "LEAGUE_GROSS_LEVEL_FROM", "LEAGUE_OWN_TEES_FROM",
      "LEAGUE_POINTS_TO_CLOSEOUT_FROM", "LEAGUE_UNOPPOSED_FROM", "LOWER_INDEX_FROM", "MATCH_PLAY_ORDER_FROM", "MATCH_PRICING_FROM", "PAIRS_TABLE_BY_THE_CHAIN_FROM", "SIDES_SCORE_IN_A_SEASON_FROM", "SIDE_GAME_RULES_FROM", "SIDE_PAR_STROKES_FROM", "TOUGHEST_HOLES_PUBLISHED_FROM",
    ]);
    for (const [name, at] of each) expect([name, at.getTime()]).toEqual([name, DAY.getTime()]);
  });

  it("is the day the organizer's guide names, wherever it says \"before\"", () => {
    const said = inTheGuide(DAY);
    const theirOwn = OWN_DAYS.map((o) => inTheGuide(new Date(ruleDay(o.rule))));
    expect(named.filter((day) => !theirOwn.includes(day))).toEqual([said, said, said, said, said]);
  });

  it.each(OWN_DAYS)("$rule begins on its own day, one line at midnight UTC, read by nothing else, and no other rule has it", ({ rule, line }) => {
    expect(lineOf(line)).toMatch(/^20\d\d-\d\d-\d\dT00:00:00Z$/);
    expect(ruleDay(rule)).toBe(Date.parse(lineOf(line)));
    const source = readSource("src/lib/domain/rule-dates.ts");
    expect(source.match(new RegExp(`new Date\\(${line}\\)`, "g")), "one rule reads the line").toHaveLength(1);
    expect(source, "and the line is a day of its own, not another line's").toContain(`export const ${line} = "${lineOf(line)}";`);
  });

  it.each(OWN_DAYS)("the guide names the day of $rule once, in its own words, and the rule begins no later than the guide says", ({ rule, guide }) => {
    const words = JSON.stringify(GUIDE_STEPS);
    expect(words.split(guide(inTheGuide(new Date(ruleDay(rule)))))).toHaveLength(2);
    const newest = Math.max(...named.map((day) => Date.parse(`${day} 00:00:00 UTC`)));
    expect(ruleDay(rule)).toBeLessThanOrEqual(newest);
  });

  it("the same day is named for a league, whose table a pair that did not turn up moves (`holesForTheTable`)", () => {
    const day = inTheGuide(new Date(ruleDay("MATCH_ENDINGS_FROM")));
    expect(JSON.stringify(GUIDE_STEPS).split(`A league completed before ${day} keeps the points it was read out with.`)).toHaveLength(2);
  });

  // By hand: a club that finished on the evening before was read the old places aloud, and keeps them. One that finishes on the day itself,
  // the first minute of it or the last, is read the new ones.
  it.each(OWN_DAYS)("$rule: completed the day before keeps what was read out; completed on the day, still in play, or reopened, the new rule", ({ rule }) => {
    const day = ruleDay(rule);
    expect([kept(rule, day - 24 * HOUR), kept(rule, day - 60_000), kept(rule, day), kept(rule, day + 60_000), kept(rule, day + 23 * HOUR)]).toEqual([true, true, false, false, false]);
    const from = new Date(day);
    expect([dates.completedBefore({ status: "live", completedAt: null }, from), dates.completedBefore({ status: "completed", completedAt: null }, from)], "in play; and one completed with no day kept, which is long before").toEqual([false, true]);
  });

  it("completed between two rules' days: the new rule for the earlier of them, the old for the later", () => {
    const inOrder = [{ rule: "BOARD_RULES_FROM" }, ...OWN_DAYS].map((o) => o.rule).sort((a, b) => ruleDay(a) - ruleDay(b));
    expect(inOrder[0], "the first corrections came first").toBe("BOARD_RULES_FROM");
    for (const later of inOrder.slice(1)) {
      // Two rules that ship on one day have nobody between them (24 Dec 2026): each is asked beside the last rule of an EARLIER day.
      const earlier = inOrder.filter((r) => ruleDay(r) < ruleDay(later)).at(-1);
      const between = ruleDay(later) - 12 * HOUR;
      expect([earlier && kept(earlier, between), kept(later, between)], `${earlier} then ${later}`).toEqual([false, true]);
    }
  });

  it("is kept nowhere else", () => {
    const days = (folder: string) =>
      readdirSync(`src/lib/${folder}`).filter((f) => /\.tsx?$/.test(f)).flatMap((f) =>
        [...readSource(`src/lib/${folder}/${f}`).matchAll(/(\w+) = new Date\("20\d\d-/g)].map((m) => `${f} ${m[1]}`));
    // Two older days that are not this one: the production freeze, and an earlier correction already published on.
    expect([...days("domain"), ...days("services")].sort()).toEqual(["deploy-window.ts FREEZE_RESUMES", "stroke-countback.ts NET_COUNTBACK_FRACTIONS_FROM"]);
  });
});
