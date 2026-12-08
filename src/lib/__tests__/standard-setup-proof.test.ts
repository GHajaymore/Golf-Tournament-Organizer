import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ceilingBreaches, type JourneyFigures } from "../../../e2e/journey";
import { JOURNEY_BUDGETS, STANDARD_SETUP_CLAIM_KEY, STANDARD_SETUP_CLAIM_PRESSES, STANDARD_SETUP_MEASURED, standardSetupClaim } from "../../../e2e/journey-budgets";
import {
  COMPETITION_TEE,
  INDIVIDUAL_STROKE_PLAY_ALLOWANCE,
  ROSTER,
  RULES_TABLE,
  TRAP_MEMBER,
  counterProblems,
  course1130,
  deadlineProblems,
  handicapProblems,
  playingByRule,
  playingRoundedTwice,
  readPlaysOff,
  saturdayAfter,
  sheetProblems,
  strokesOnHole,
  timeShownPattern,
} from "../../../e2e/standard-setup-proof";
import { layersFor } from "../../../scripts/qa/layers.mjs";
import { AREAS } from "../../../scripts/qa/specs-by-area.mjs";
import { readSource } from "./source";

/**
 * THE STANDARD SET-UP PROOF CAN FAIL (U0; QA test plan "under 10", 8 Dec 2026).
 *
 * `e2e/standard-setup-under-ten.spec.ts` runs only in CI's browsers. What it judges with is held here, where it can be
 * shown to FAIL on the wrong thing: one press too many breaches the ceiling, a wrong allowance or the course handicap
 * rounded before the allowance is named, a player with no tee time is named, a missing closing date is named, and a
 * second counter that disagrees with the walk is named. Then the wiring: the spec calls each check, records a trace and
 * a video, runs on every CI browser (Chromium's three sizes in the shards, WebKit in its own job) and abroad in the
 * nightly, and is in nobody's quarantine.
 */

const SPEC = "e2e/standard-setup-under-ten.spec.ts";
const ROOT = join(__dirname, "../../..");
/** A YAML file with its comment lines blanked, so an assertion is about the workflow and not the prose describing it. */
function strip(yaml: string): string {
  return yaml
    .split("\n")
    .map((line) => (line.trimStart().startsWith("#") ? "" : line))
    .join("\n");
}

const field = ROSTER.map((p, i) => ({ id: `p${i + 1}`, name: p.name, indexTenths: p.indexTenths }));

describe("the playing handicaps, worked from the Rules by hand", () => {
  it("holds the QA Director's literal table to the working, at 95% of the unrounded course handicap", () => {
    for (const p of ROSTER) {
      expect(playingByRule(p.indexTenths, COMPETITION_TEE, 95), `${p.name} (${p.indexTenths / 10})`).toBe(RULES_TABLE[p.indexTenths].playing);
      expect(playingRoundedTwice(p.indexTenths, COMPETITION_TEE, 95), `${p.name} rounded twice`).toBe(RULES_TABLE[p.indexTenths].roundedTwice);
    }
    expect(INDIVIDUAL_STROKE_PLAY_ALLOWANCE).toBe(95);
  });

  it("works one row absolutely: index 10.5 on 71.3 / 128, par 72, plays off 11 (rounding twice would give 10)", () => {
    // Rule 6.1a: 10.5 x 128 / 113 + (71.3 - 72) = 11.894... - 0.7 = 11.1947. In 1,130ths: 105 x 128 - 7 x 113 = 12649.
    expect(course1130(105, COMPETITION_TEE)).toBe(12649);
    // Rule 6.2a: 95% of 11.1947 = 10.635, rounded once = 11. Rounded first (11) then 95% = 10.45 = 10.
    expect(playingByRule(105, COMPETITION_TEE, 95)).toBe(11);
    expect(playingRoundedTwice(105, COMPETITION_TEE, 95)).toBe(10);
    expect(TRAP_MEMBER.indexTenths).toBe(105);
  });

  it("finds nothing wrong with the right figures, and names a wrong allowance and the rounded-twice figure", () => {
    const right = new Map(field.map((p) => [p.name, RULES_TABLE[p.indexTenths].playing]));
    expect(handicapProblems(right, field, COMPETITION_TEE)).toEqual([]);
    // 100% (the app forgetting the allowance) is wrong for at least the higher indexes.
    const full = new Map(field.map((p) => [p.name, playingByRule(p.indexTenths, COMPETITION_TEE, 100)]));
    const at100 = handicapProblems(full, field, COMPETITION_TEE);
    expect(at100.length).toBeGreaterThan(0);
    expect(at100.join("\n")).toContain("Thaddeus Quillfeather (index 54.0): plays off 60, the Rules give 57 at 95%");
    // The trap: the course handicap rounded before the allowance.
    const twice = new Map(right);
    twice.set(TRAP_MEMBER.name, 10);
    expect(handicapProblems(twice, field, COMPETITION_TEE)).toEqual([
      "Caspian Holloway-Rees (index 10.5): plays off 10, the Rules give 11 at 95% (10 is the course handicap rounded before the allowance)",
    ]);
    // A player with no figure on the screen.
    const missing = new Map(right);
    missing.delete(ROSTER[0].name);
    expect(handicapProblems(missing, field, COMPETITION_TEE)).toEqual(["Ottoline Brackwater (index -1.2): no playing handicap is shown"]);
  });

  it("reads a plus handicap either way it is written, and gives its strokes back from stroke index 18", () => {
    expect(readPlaysOff("Ottoline Brackwater (Index +1.2 · plays off +2)")).toBe(-2);
    expect(readPlaysOff("plays off -2")).toBe(-2);
    expect(readPlaysOff("plays off scratch")).toBe(0);
    expect(readPlaysOff("Caspian Holloway-Rees (Index 10.5 · plays off 11)")).toBe(11);
    expect(readPlaysOff("no figure")).toBeNull();
    // Appendix E: 11 strokes fall on stroke index 1-11; hole 1 (SI 7) gets one, SI 12 none.
    expect(strokesOnHole(11, 7)).toBe(1);
    expect(strokesOnHole(11, 12)).toBe(0);
    expect(strokesOnHole(57, 3)).toBe(4);
    expect(strokesOnHole(57, 4)).toBe(3);
    expect(strokesOnHole(-2, 18)).toBe(-1);
    expect(strokesOnHole(-2, 17)).toBe(-1);
    expect(strokesOnHole(-2, 16)).toBe(0);
  });
});

describe("every drawn player has a tee time", () => {
  const good = {
    groups: [
      { name: "Group 1", startHole: 1, time: "08:00", playerIds: ["p1", "p2", "p3", "p4"] },
      { name: "Group 2", startHole: 1, time: "08:10", playerIds: ["p5", "p6", "p7", "p8"] },
    ],
  };

  it("finds nothing wrong with a full, timed, ordered sheet", () => {
    expect(sheetProblems(good, field)).toEqual([]);
  });

  it("names a missing player, a duplicate, an empty or untimed group, a stranger and times out of order", () => {
    const drop = { groups: [good.groups[0], { ...good.groups[1], playerIds: ["p5", "p6", "p7"] }] };
    expect(sheetProblems(drop, field)).toEqual(["Thaddeus Quillfeather is in the field and has no tee time"]);
    const twice = { groups: [good.groups[0], { ...good.groups[1], playerIds: ["p5", "p6", "p7", "p8", "p1"] }] };
    expect(sheetProblems(twice, field)).toEqual(["Ottoline Brackwater is drawn 2 times"]);
    const empty = { groups: [...good.groups, { name: "Group 3", startHole: 1, time: "08:20", playerIds: [] }] };
    expect(sheetProblems(empty, field)).toEqual(["group 3 (Group 3) is empty"]);
    const untimed = { groups: [good.groups[0], { ...good.groups[1], time: "" }] };
    expect(sheetProblems(untimed, field)).toEqual(["group 2 (Group 2) has no tee time"]);
    const stranger = { groups: [good.groups[0], { ...good.groups[1], playerIds: ["p5", "p6", "p7", "p8", "zz"] }] };
    expect(sheetProblems(stranger, field)).toEqual(["group 2 holds somebody who is not in the field (zz)"]);
    const backwards = { groups: [good.groups[1], good.groups[0]] };
    expect(sheetProblems(backwards, field)).toEqual(["group 2 tees off before group 1"]);
    expect(sheetProblems(null, field)).toEqual(["no tee sheet is stored for Round 1"]);
  });

  it("finds a tee time however a screen writes it, and not a different one", () => {
    const at = timeShownPattern("08:10");
    for (const said of ["8:10", "08:10", "8.10", "Tees off 8:10 AM"]) expect(said, said).toMatch(at);
    expect("18:10").not.toMatch(at);
    expect("8:100").not.toMatch(at);
    expect(timeShownPattern("20:10").test("8:10 PM")).toBe(true);
  });
});

describe("the closing date and the second counter", () => {
  it("names a missing closing date and one after the round, and passes one on or before it", () => {
    expect(deadlineProblems("", "2026-12-12")).toEqual(["no closing date for entries is set (Event.regDeadline is empty)"]);
    expect(deadlineProblems("2026-12-13", "2026-12-12")).toEqual(["entries close on 2026-12-13, after Round 1 is played on 2026-12-12"]);
    expect(deadlineProblems("next week", "2026-12-12")).toEqual(['the closing date for entries is not a day: "next week"']);
    expect(deadlineProblems("2026-12-10", "2026-12-12")).toEqual([]);
    expect(deadlineProblems("2026-12-12", "2026-12-12")).toEqual([]);
  });

  it("passes when the browser saw what the walk said, and names a click the walk never counted", () => {
    const walk = { press: 10, choose: 1, key: 0, type: 1, pick: 0 };
    expect(counterProblems(walk, { clicks: 11, selects: 1, enters: 0 })).toEqual([]);
    expect(counterProblems(walk, { clicks: 12, selects: 1, enters: 0 })).toEqual(["the browser saw 12 clicks; the walk made 11 (10 presses and 1 clicks into a box)"]);
    expect(counterProblems(walk, { clicks: 11, selects: 0, enters: 1 })).toHaveLength(2);
  });

  it("proposes the first Saturday after today, never today", () => {
    expect(saturdayAfter("2026-12-07")).toBe("2026-12-12"); // a Monday
    expect(saturdayAfter("2026-12-12")).toBe("2026-12-19"); // a Saturday
    expect(saturdayAfter("2026-12-31")).toBe("2027-01-02");
  });
});

describe("one press more breaches the ceiling, and the claim waits for CI", () => {
  const at = (name: string, extra: Partial<JourneyFigures> = {}): JourneyFigures => {
    const c = JOURNEY_BUDGETS[name].ceiling;
    return { name, project: "desktop", screens: c.screens!, visits: c.visits!, returns: c.returns!, presses: c.presses!, boxes: c.boxes!, chars: c.chars!, seconds: 0, route: [], ...extra };
  };

  for (const key of ["secretary-standard-setup@redesign", "secretary-standard-setup"]) {
    it(`${key}: exactly at the ceiling passes; one press more, or one screen more, fails`, () => {
      const b = JOURNEY_BUDGETS[key];
      expect(b, `${key} has no budget`).toBeDefined();
      expect(ceilingBreaches(at(key))).toEqual([]);
      const over = ceilingBreaches(at(key, { presses: b.ceiling.presses! + 1 }));
      expect(over).toHaveLength(1);
      expect(over[0]).toContain(`presses is ${b.ceiling.presses! + 1}, over its ceiling of ${b.ceiling.presses}`);
      expect(ceilingBreaches(at(key, { screens: b.ceiling.screens! + 1 }))[0]).toContain("over its ceiling");
      // And the ratchet holds downwards: a shorter walk must lower the ceiling in the same pull request.
      expect(ceilingBreaches(at(key, { presses: b.ceiling.presses! - 1 }))[0]).toContain("under its ceiling");
      expect(b.target.presses!).toBeLessThanOrEqual(b.ceiling.presses!);
    });
  }

  it("never lets the redesign's desk-counted ceiling sit above 10, nor its target above the GPL's 5", () => {
    expect(JOURNEY_BUDGETS[STANDARD_SETUP_CLAIM_KEY].ceiling.presses!).toBeLessThanOrEqual(10);
    expect(JOURNEY_BUDGETS[STANDARD_SETUP_CLAIM_KEY].target.presses!).toBeLessThanOrEqual(5);
  });

  it("makes no claim from a desk count, and none over the cap of 9", () => {
    expect(STANDARD_SETUP_CLAIM_PRESSES).toBe(9);
    expect(STANDARD_SETUP_MEASURED).toBe(false);
    expect(standardSetupClaim()).toBeNull();
    const at8 = { ...JOURNEY_BUDGETS, [STANDARD_SETUP_CLAIM_KEY]: { ...JOURNEY_BUDGETS[STANDARD_SETUP_CLAIM_KEY], ceiling: { presses: 8 } } };
    expect(standardSetupClaim(at8, true)).toBe(8);
    expect(standardSetupClaim(at8, false)).toBeNull();
    const at10 = { ...JOURNEY_BUDGETS, [STANDARD_SETUP_CLAIM_KEY]: { ...JOURNEY_BUDGETS[STANDARD_SETUP_CLAIM_KEY], ceiling: { presses: 10 } } };
    expect(standardSetupClaim(at10, true)).toBeNull();
    expect(standardSetupClaim({ ...at10, [STANDARD_SETUP_CLAIM_KEY]: { ...at10[STANDARD_SETUP_CLAIM_KEY], ceiling: { presses: 9 } } }, true)).toBe(9);
  });
});

describe("the spec is wired to judge, to be watched, and to run everywhere", () => {
  const spec = readSource(SPEC);

  it("calls every check on the event it made, and both journeys by their literal names", () => {
    for (const call of ["sheetProblems(", "handicapProblems(", "deadlineProblems(", "counterProblems(", "ceilingBreaches(", "INDIVIDUAL_STROKE_PLAY_ALLOWANCE"]) {
      expect(spec, `the spec no longer calls ${call}`).toContain(call);
    }
    expect(spec).toContain('journey(page, "secretary-standard-setup")');
    expect(spec).toContain('journey(page, "secretary-standard-setup@redesign")');
  });

  it("records a trace and a video on every run, and never retries", () => {
    expect(spec).toMatch(/trace:\s*"on"/);
    expect(spec).toMatch(/video:\s*"on"/);
    expect(spec).not.toMatch(/retries\s*:/);
    const quarantine = JSON.parse(readFileSync(join(ROOT, "e2e/quarantine.json"), "utf8")) as { entries: { spec: string }[] };
    expect(quarantine.entries.map((e) => e.spec)).not.toContain(SPEC);
  });

  it("runs on WebKit (desktop and iPhone) in its own step, and keeps its trace and video red or green", () => {
    const ci = strip(readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8"));
    const door = ci.slice(ci.indexOf("\n  e2e-webkit-door:"), ci.indexOf("\n  verify:"));
    expect(door).toContain(`npx playwright test --project=desktop --project=phone ${SPEC}`);
    expect(door).toMatch(/name: standard-setup-proof-webkit\s+path: test-results\/standard-setup-under-ten-\*/);
    const shards = ci.slice(ci.indexOf("\n  e2e:"), ci.indexOf("\n  e2e-cover:"));
    expect(shards).toContain("name: standard-setup-proof-${{ matrix.project }}-${{ matrix.shard }}of${{ matrix.shards }}");
    // Uploaded on a green run too: `!cancelled()`, never `failure()`.
    const step = shards.slice(shards.indexOf("Keep the standard set-up proof's trace and video"));
    expect(step.slice(0, step.indexOf("uses:"))).toContain("if: ${{ !cancelled() }}");
  });

  it("is in the tee sheet's area, so a change there runs it, and the nightly runs it far away and in all six countries", () => {
    expect((AREAS as Record<string, { specs: string[] }>)["tee-sheet"].specs).toContain(SPEC);
    const nightly = layersFor(1, { schedule: "nightly", countries: "all" }) as { key: string; specs: string[] }[];
    const elsewhere = nightly.find((l) => l.key === "elsewhere");
    expect(elsewhere?.specs).toContain(SPEC);
    const abroad = nightly.filter((l) => l.key.startsWith("abroad-"));
    expect(abroad).toHaveLength(6);
    for (const l of abroad) expect(l.specs, l.key).toContain(SPEC);
  });
});
