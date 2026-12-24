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
 * THE SECOND DAY, for the corrections that came after that one: one constant, `RULES_CORRECTED_AGAIN_ON`, read by every rule
 * named here (24 Dec 2026). A flight of one player and the round a league is on are two changes; whichever is merged first brings
 * the constant, the other uses it, and this list holds either of them or both.
 */
const OF_THE_SECOND_DAY = ["FLIGHT_OF_ONE_FROM", "ROUND_ROBIN_MOVES_ON_FROM"];
const every = Object.entries(dates).filter((e): e is [string, Date] => (e[1] as unknown) instanceof Date);
const each = every.filter(([name]) => !OF_THE_SECOND_DAY.includes(name));
const later = every.filter(([name]) => OF_THE_SECOND_DAY.includes(name));
const secondDay = String((dates as Record<string, unknown>).RULES_CORRECTED_AGAIN_ON);
const inTheGuide = (at: Date) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(at);
/** Every day the guide names after "before", in the order it is read. */
const named = [...JSON.stringify(GUIDE_STEPS).matchAll(/(?:entered|begun|completed) before (\d{1,2} [A-Z][a-z]+ \d{4})/g)].map((m) => m[1]);
/** The day the Golf Product Lead gave, and no other (24 Dec 2026, section 5): moved here only with the release, the guide with it. */
const GIVEN = "2027-01-25T00:00:00Z";
const givenInWords = inTheGuide(new Date(GIVEN));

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
    expect(named.filter((day) => day !== givenInWords)).toEqual([said, said, said, said, said]);
  });

  it("a flight of one player begins on the second day, one constant for every rule of it, at midnight UTC", () => {
    expect(later.map(([name]) => name)).toContain("FLIGHT_OF_ONE_FROM");
    expect(secondDay).toBe(GIVEN);
    for (const [name, at] of later) expect([name, at.getTime()]).toEqual([name, Date.parse(secondDay)]);
  });

  it("and the guide names the second day once for each rule of it, the flights' in the words given", () => {
    expect(named.filter((day) => day === givenInWords)).toHaveLength(later.length);
    expect(JSON.stringify(GUIDE_STEPS)).toContain(`A tournament completed before ${givenInWords} keeps the places it was read out with.`);
  });

  it("one minute before a rule's day keeps what was read out; from the day itself, still in play, or reopened, the new rule", () => {
    const from = new Date(GIVEN);
    const minutes = (n: number) => new Date(from.getTime() + n * 60_000);
    const kept = (status: string, completedAt: Date | null) => dates.completedBefore({ status, completedAt }, from);
    expect([kept("completed", minutes(-1)), kept("completed", minutes(0)), kept("completed", minutes(1))]).toEqual([true, false, false]);
    expect([kept("live", null), kept("completed", null)], "in play; and one completed with no day kept, which is long before").toEqual([false, true]);
  });

  it("is kept nowhere else", () => {
    const days = (folder: string) =>
      readdirSync(`src/lib/${folder}`).filter((f) => /\.tsx?$/.test(f)).flatMap((f) =>
        [...readSource(`src/lib/${folder}/${f}`).matchAll(/(\w+) = new Date\("20\d\d-/g)].map((m) => `${f} ${m[1]}`));
    // Two older days that are not this one: the production freeze, and an earlier correction already published on.
    expect([...days("domain"), ...days("services")].sort()).toEqual(["deploy-window.ts FREEZE_RESUMES", "stroke-countback.ts NET_COUNTBACK_FRACTIONS_FROM"]);
  });
});
