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
const each = Object.entries(dates).filter((e): e is [string, Date] => e[1] instanceof Date);

describe("the one day", () => {
  it("is the start of a day, and the day of every corrected rule", () => {
    expect(dates.RULES_CORRECTED_ON.endsWith("T00:00:00Z")).toBe(true);
    expect(each.map(([name]) => name).sort()).toEqual([
      "BOARDS_NEED_AN_INDEX_FROM", "BOARD_RULES_FROM", "CUP_SETTLED_FROM", "KNOCKOUT_PLACES_FROM_THE_DRAW_FROM", "LEAGUE_EVERY_MEETING_FROM", "LEAGUE_GROSS_LEVEL_FROM", "LEAGUE_OWN_TEES_FROM",
      "LEAGUE_POINTS_TO_CLOSEOUT_FROM", "LEAGUE_UNOPPOSED_FROM", "LOWER_INDEX_FROM", "MATCH_PLAY_ORDER_FROM", "MATCH_PRICING_FROM", "PAIRS_TABLE_BY_THE_CHAIN_FROM", "SIDES_SCORE_IN_A_SEASON_FROM", "SIDE_GAME_RULES_FROM", "SIDE_PAR_STROKES_FROM", "TOUGHEST_HOLES_PUBLISHED_FROM",
    ]);
    for (const [name, at] of each) expect([name, at.getTime()]).toEqual([name, DAY.getTime()]);
  });

  it("is the day the organizer's guide names, wherever it says \"before\"", () => {
    const said = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(DAY);
    const named = [...JSON.stringify(GUIDE_STEPS).matchAll(/(?:entered|begun|completed) before (\d{1,2} [A-Z][a-z]+ \d{4})/g)].map((m) => m[1]);
    expect(named).toEqual([said, said, said, said, said]);
  });

  it("is kept nowhere else", () => {
    const days = (folder: string) =>
      readdirSync(`src/lib/${folder}`).filter((f) => /\.tsx?$/.test(f)).flatMap((f) =>
        [...readSource(`src/lib/${folder}/${f}`).matchAll(/(\w+) = new Date\("20\d\d-/g)].map((m) => `${f} ${m[1]}`));
    // Two older days that are not this one: the production freeze, and an earlier correction already published on.
    expect([...days("domain"), ...days("services")].sort()).toEqual(["deploy-window.ts FREEZE_RESUMES", "stroke-countback.ts NET_COUNTBACK_FRACTIONS_FROM"]);
  });
});
