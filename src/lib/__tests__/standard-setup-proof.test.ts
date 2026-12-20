import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ceilingBreaches, type JourneyFigures } from "../../../e2e/journey";
import {
  JOURNEY_BUDGETS,
  STANDARD_SETUP_CLAIM_KEY,
  STANDARD_SETUP_CLAIM_PRESSES,
  STANDARD_SETUP_MEASURED,
  ceilingOf,
  standardSetupClaim,
  standardSetupClaimWhy,
} from "../../../e2e/journey-budgets";
import {
  COMPETITION_TEE,
  INDIVIDUAL_STROKE_PLAY_ALLOWANCE,
  ROSTER,
  RULES_TABLE,
  STANDARD_SETUP_KNOWN,
  TRAP_MEMBER,
  counterProblems,
  course1130,
  deadlineProblems,
  handicapProblems,
  knownListProblems,
  knownVerdict,
  playingByRule,
  playingRoundedTwice,
  readPlaysOff,
  saturdayAfter,
  sheetProblems,
  strokesOnHole,
  timeShownPattern,
  wordsOfHtml,
  type KnownFinding,
} from "../../../e2e/standard-setup-proof";
import { layersFor, partsFor } from "../../../scripts/qa/layers.mjs";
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
/** A finding of the shape the list takes: Q5 as it was listed until 18 Dec 2026. The list itself is empty. */
const Q5: KnownFinding = {
  check: "Q5",
  says: "no closing date for entries is set (Event.regDeadline is empty)",
  owner: "the builder of the create's default closing date",
  plan: "U-Q5",
  expires: "2026-12-22",
};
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
    expect(sheetProblems(untimed, field)).toEqual(["group 2 (Group 2) has no tee time (stored: “”)"]);
    // A 12-hour club's sheet stores "8:10 AM" (FoursomeMaker writes the time as drawn): that IS a tee time, and in order.
    const twelve = { groups: [{ ...good.groups[0], time: "8:00 AM" }, { ...good.groups[1], time: "8:10 AM" }] };
    expect(sheetProblems(twelve, field)).toEqual([]);
    const noon = { groups: [{ ...good.groups[0], time: "11:50 AM" }, { ...good.groups[1], time: "12:00 PM" }] };
    expect(sheetProblems(noon, field)).toEqual([]);
    const pmBackwards = { groups: [{ ...good.groups[0], time: "1:00 PM" }, { ...good.groups[1], time: "11:00 AM" }] };
    expect(sheetProblems(pmBackwards, field)).toEqual(["group 2 tees off before group 1"]);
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
    expect(timeShownPattern("8:10 PM").test("20:10")).toBe(true);
    expect(timeShownPattern("8:10 AM").test("Tees off 8:10 AM")).toBe(true);
    expect(timeShownPattern("soon").test("anything")).toBe(false);
  });

  it("reads a page's words without being fooled by what a pattern misses", () => {
    expect(wordsOfHtml("<p>Tees off <b>8:10</b>&nbsp;AM</p>")).toBe("Tees off 8:10 AM");
    expect(wordsOfHtml("a<!-- hidden <b>x</b> -->b")).toBe("a b");
    expect(wordsOfHtml("a<!--<!-- x -->-->b")).toBe("a -->b");
    expect(wordsOfHtml("a<script>var s = 1</script >b<SCRIPT >x</SCRIPT>c")).toBe("a b c");
    expect(wordsOfHtml("a<style>p{}</style\t\n>b")).toBe("a b");
    expect(wordsOfHtml("1 < 2 and 3 > 2")).toBe("1 < 2 and 3 > 2");
    expect(wordsOfHtml("Hole 1 &#183; Group 2 &middot; 8:10")).toBe("Hole 1 · Group 2 · 8:10");
    expect(wordsOfHtml("kept<script>never closed")).toBe("kept");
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

describe("per project: one press more breaches a measured ceiling; the ≤9 goal is the claim gate's", () => {
  const KEYS = ["secretary-standard-setup@redesign", "secretary-standard-setup"];
  const CI_PROJECTS = ["desktop", "phone", "small-phone"];
  const limits = { presses: 12, screens: 5, visits: 5, returns: 0, boxes: 0, chars: 0 };
  const walked = (name: string, project: string, extra: Partial<JourneyFigures> = {}): JourneyFigures => ({ name, project, ...limits, seconds: 0, route: [], ...extra });

  for (const key of KEYS) {
    it(`${key}: every CI project has its own ceiling, unmeasured until CI's first run writes it`, () => {
      const b = JOURNEY_BUDGETS[key];
      expect(b?.ceilingByProject, `${key} has no per-project ceilings`).toBeDefined();
      expect(Object.keys(b.ceilingByProject!).sort()).toEqual([...CI_PROJECTS].sort());
      for (const p of CI_PROJECTS) {
        const c = b.ceilingByProject![p];
        // Either unmeasured (null) or a full set of counts: a ceiling that misses one lets it grow unseen.
        if (c !== null) for (const k of ["presses", "screens", "visits", "returns", "boxes", "chars"] as const) expect(c[k], `${key} ${p} has no ${k}`).toEqual(expect.any(Number));
      }
      // While every project is unmeasured the claim is not measured, and once it says measured none may be null.
      const unmeasured = CI_PROJECTS.filter((p) => b.ceilingByProject![p] === null);
      if (STANDARD_SETUP_MEASURED) expect(unmeasured).toEqual([]);
      expect(b.target.presses!).toBeLessThanOrEqual(5);
    });
  }

  it("a measured project is held both ways: at its ceiling passes, one press more or one screen more fails, one fewer says lower it", () => {
    const budgets = { ...JOURNEY_BUDGETS, [STANDARD_SETUP_CLAIM_KEY]: { ...JOURNEY_BUDGETS[STANDARD_SETUP_CLAIM_KEY], ceilingByProject: { desktop: limits, phone: { ...limits, presses: 15 }, "small-phone": null } } };
    const desk = ceilingOf(STANDARD_SETUP_CLAIM_KEY, "desktop", undefined, budgets);
    const phone = ceilingOf(STANDARD_SETUP_CLAIM_KEY, "phone", undefined, budgets);
    expect(desk?.presses).toBe(12);
    expect(phone?.presses).toBe(15);
    expect(ceilingBreaches(walked(STANDARD_SETUP_CLAIM_KEY, "desktop"), desk)).toEqual([]);
    const over = ceilingBreaches(walked(STANDARD_SETUP_CLAIM_KEY, "desktop", { presses: 13 }), desk);
    expect(over).toHaveLength(1);
    expect(over[0]).toContain("presses is 13, over its ceiling of 12");
    expect(ceilingBreaches(walked(STANDARD_SETUP_CLAIM_KEY, "desktop", { screens: 6 }), desk)[0]).toContain("over its ceiling");
    expect(ceilingBreaches(walked(STANDARD_SETUP_CLAIM_KEY, "desktop", { presses: 11 }), desk)[0]).toContain("under its ceiling");
    // The phone's 15 is its own: the desk's 12 on a phone would breach under it, never pass by an average.
    expect(ceilingBreaches(walked(STANDARD_SETUP_CLAIM_KEY, "phone"), phone)[0]).toContain("presses is 12, under its ceiling of 15");
    // Unmeasured is said as such, and another engine is its own key (WebKit shares Chromium's project names).
    expect(ceilingOf(STANDARD_SETUP_CLAIM_KEY, "small-phone", undefined, budgets)).toBeNull();
    expect(ceilingOf(STANDARD_SETUP_CLAIM_KEY, "desktop", "webkit", budgets)).toBeNull();
    expect(ceilingOf(STANDARD_SETUP_CLAIM_KEY, "desktop", "chromium", budgets)?.presses).toBe(12);
    expect(ceilingBreaches(walked(STANDARD_SETUP_CLAIM_KEY, "small-phone"), null)[0]).toContain("UNMEASURED");
    // A journey without per-project ceilings is held to its one ceiling, as before.
    expect(ceilingOf("player-member", "phone")).toEqual(JOURNEY_BUDGETS["player-member"].ceiling);
  });

  it("the claim is the MOST presses of any project, and only when measured, at most 9, with no known finding open", () => {
    expect(STANDARD_SETUP_CLAIM_PRESSES).toBe(9);
    expect(STANDARD_SETUP_MEASURED).toBe(false);
    expect(standardSetupClaim()).toBeNull();
    expect(standardSetupClaimWhy().why).toContain("not measured on CI yet");
    const withCeilings = (desk: number, phone: number, small: number | null) => ({
      ...JOURNEY_BUDGETS,
      [STANDARD_SETUP_CLAIM_KEY]: { ...JOURNEY_BUDGETS[STANDARD_SETUP_CLAIM_KEY], ceilingByProject: { desktop: { ...limits, presses: desk }, phone: { ...limits, presses: phone }, "small-phone": small === null ? null : { ...limits, presses: small } } },
    });
    expect(standardSetupClaim(withCeilings(8, 9, 9), true, [])).toBe(9);
    expect(standardSetupClaim(withCeilings(7, 8, 8), true, [])).toBe(8);
    expect(standardSetupClaim(withCeilings(7, 8, 8), false, [])).toBeNull();
    expect(standardSetupClaim(withCeilings(7, 8, null), true, [])).toBeNull();
    // A desk at 8 and a phone at 10 is not "under 10".
    expect(standardSetupClaimWhy(withCeilings(8, 10, 10), true, []).why).toBe("10 > 9");
    // The desk figures before S4 (12 and 15) are no claim, whatever else holds.
    expect(standardSetupClaim(withCeilings(12, 15, 15), true, [])).toBeNull();
    // An open known finding holds the claim back even at 8.
    expect(standardSetupClaim(withCeilings(7, 8, 8), true, [Q5])).toBeNull();
  });
});

describe("a known finding passes only on its exact words, and expires", () => {
  it("lists nothing since Q5 was fixed, and what it says of an empty closing day is still exact", () => {
    expect(STANDARD_SETUP_KNOWN, "a finding is listed again: the QA Director's ruling, named beside it").toEqual([]);
    // The words are exactly what the check says on the app as it is (a mismatch would fail on CI, not pass).
    expect(deadlineProblems("", "2026-12-12")).toEqual([Q5.says]);
    // Today's day as written, yyyy-mm-dd, compared as text: the list is judged on the day the suite runs.
    const today = new Date().toISOString().slice(0, 10);
    expect(knownListProblems(STANDARD_SETUP_KNOWN, today), "the known list is unsound today: fix the app or look again with the QA Director").toEqual([]);
  });

  it("refuses a second check, an expired entry, one too far ahead, and a missing owner", () => {
    expect(knownListProblems([{ ...Q5, check: "Q1" }], "2026-12-08")[0]).toContain("Q1 may not be listed as known");
    expect(knownListProblems([Q5, Q5], "2026-12-08")).toContain("Q5 is listed twice");
    expect(knownListProblems([{ ...Q5, expires: "2026-12-07" }], "2026-12-08")[0]).toContain("expired on 2026-12-07");
    expect(knownListProblems([{ ...Q5, expires: "2026-12-23" }], "2026-12-08")[0]).toContain("more than 14 days ahead");
    expect(knownListProblems([{ ...Q5, expires: "2026-12-22" }], "2026-12-08")).toEqual([]);
    expect(knownListProblems([{ ...Q5, owner: " " }], "2026-12-08")).toEqual(["Q5 has no owner"]);
  });

  it("passes the exact words as KNOWN, fails any other problem, and fails once the check passes while still listed", () => {
    const known = [Q5];
    expect(knownVerdict("Q5", [Q5.says], known)).toEqual({ verdict: "known", problems: [] });
    expect(knownVerdict("Q5", ["entries close on 2026-12-13, after Round 1 is played on 2026-12-12"], known).verdict).toBe("fail");
    expect(knownVerdict("Q5", [Q5.says, "Entries does not show the closing date"], known).verdict).toBe("fail");
    const fixed = knownVerdict("Q5", [], known);
    expect(fixed.verdict).toBe("fail");
    expect(fixed.problems[0]).toContain("Q5 passes now: the known finding U-Q5 is fixed; remove it");
    // A check not on the list is plain: ok when clean, fail on any problem.
    expect(knownVerdict("Q1", [], known)).toEqual({ verdict: "ok", problems: [] });
    expect(knownVerdict("Q1", [Q5.says], known).verdict).toBe("fail");
    expect(knownVerdict("Q5", [])).toEqual({ verdict: "ok", problems: [] });
    expect(knownVerdict("Q5", [Q5.says]).verdict, "an event with no closing day fails the proof now").toBe("fail");
  });
});

describe("the spec is wired to judge, to be watched, and to run everywhere", () => {
  const spec = readSource(SPEC);

  it("calls every check on the event it made, and both journeys by their literal names", () => {
    for (const call of ["sheetProblems(", "handicapProblems(", "deadlineProblems(", "counterProblems(", "ceilingBreaches(", "ceilingOf(", "knownVerdict(", "standardSetupClaimWhy(", "PROOF-CLAIM", "Ninth Entrant", "INDIVIDUAL_STROKE_PLAY_ALLOWANCE"]) {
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

  it("runs on WebKit in a round's iPhone layer (never on verify's critical path), and keeps its trace and video red or green", () => {
    const ci = strip(readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8"));
    // QA gate of #1577, C5: the PR's WebKit job is on verify's critical path; its minutes stay its own.
    const door = ci.slice(ci.indexOf("\n  e2e-webkit-door:"), ci.indexOf("\n  verify:"));
    expect(door).not.toContain(SPEC);
    expect(door).toMatch(/timeout-minutes:\s*15\b/);
    // WebKit: the iPhone layer runs the whole suite on WebKit, in a change's round and every night.
    for (const schedule of ["pr", "nightly"] as const) {
      const iphone = (layersFor(1, { schedule }) as { key: string; specs: string[]; env?: Record<string, string> }[]).find((l) => l.key === "iphone");
      expect(iphone?.env?.E2E_ENGINE, `${schedule}: no WebKit iPhone layer`).toBe("webkit");
      expect(iphone?.specs, `${schedule}: the iPhone layer no longer runs the whole suite`).toEqual([]);
    }
    const shards = ci.slice(ci.indexOf("\n  e2e:"), ci.indexOf("\n  e2e-cover:"));
    expect(shards).toContain("name: standard-setup-proof-${{ matrix.project }}-${{ matrix.shard }}of${{ matrix.shards }}");
    // Uploaded on a green run too: `!cancelled()`, never `failure()`.
    const step = shards.slice(shards.indexOf("Keep the standard set-up proof's trace and video"));
    expect(step.slice(0, step.indexOf("uses:"))).toContain("if: ${{ !cancelled() }}");
  });

  it("is in the tee sheet's area, so a change there runs it, and the nightly runs it far away and in all six countries", () => {
    expect((AREAS as Record<string, { specs: string[] }>)["tee-sheet"].specs).toContain(SPEC);
    const nightly = layersFor(1, { schedule: "nightly", countries: "all" }) as { key: string; specs: string[] }[];
    const elsewhere = nightly.find((l) => l.key === "proof-elsewhere");
    expect(elsewhere?.specs).toEqual([SPEC]);
    const abroad = nightly.filter((l) => l.key.startsWith("proof-") && l.key !== "proof-elsewhere");
    expect(abroad).toHaveLength(6);
    for (const l of abroad) expect(l.specs, l.key).toEqual([SPEC]);
  });

  it("runs as parts of its own, never beside the walk, with a limit that holds three sizes (B171-b: the walk's parts stop at 25 minutes)", () => {
    const nightly = layersFor(1, { schedule: "nightly", countries: "all" }) as { key: string; specs: string[] }[];
    for (const l of nightly.filter((x) => !x.key.startsWith("proof-"))) expect(l.specs ?? [], l.key).not.toContain(SPEC);
    const parts = partsFor(1, { schedule: "nightly", countries: "all" }) as { id: string; globalMinutes: number; stepMinutes: number }[];
    const proof = parts.filter((p) => p.id.startsWith("proof-"));
    expect(proof).toHaveLength(7);
    // The existing walk parts keep their 25.
    expect(parts.find((p) => p.id === "elsewhere")?.globalMinutes).toBe(25);
    // 3 sizes x ~5 minutes (spec-durations.json: 300 s) is 15; the limit is not below that.
    for (const p of proof) expect(p.globalMinutes, p.id).toBe(20);
  });
});
