import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { readSource, stripComments, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * Nobody counts rounds by hand any more.
 *
 * A guard that reads the source, because the failure is invisible at runtime:
 * every screen was internally consistent, and no screen showed two counts at
 * once. `stage.position + 1` counts the cut as a round; an index into a
 * filtered list does not; an index into `rrStages` counts only the round
 * robins. All three were in use, and a club championship with a cut in it was
 * told "Round 3" on the Stages and Teams screens and "Round 2" on prizes,
 * group games, score entry and the player's own dashboard.
 *
 * `roundLabel` settles it. This stops a twentieth copy appearing, which is the
 * only way a rule with this many readers stays true — CLAUDE.md's "a guard you
 * must remember to call is a guard that will be forgotten".
 */

const SRC = join(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__" || entry === "node_modules") continue;
      out.push(...sourceFiles(full));
    } else if (/\.tsx?$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * A round NUMBER built by hand: "Round " immediately followed by an
 * interpolation that is arithmetic on an index or a position.
 *
 * Deliberately narrow. "Round ${fromRound}" where the number arrived as an
 * argument is not this bug — the caller decided it — and neither is a date or
 * a number a person typed. What this catches is the act of DERIVING the number
 * from a list position at the point of display.
 */
const HAND_COUNTED = /Round \$\{[^}]*\b(?:position|index|i|idx|n)\b[^}]*\+\s*1/;
/**
 * THE SAME COUNT IN JSX, which the pattern above cannot see (2026-10-16).
 *
 * Rounds & formats wrote `Round {stage.position + 1}` in its own heading, and a
 * badge beside it holding `{stage.position + 1}` alone. Positions are not closed
 * up when a round is removed, so after deleting Round 1 the list read "Round 2,
 * Round 3, Round 4" under a banner on the same screen calling them Rounds 1 and
 * 2 — and this guard, which bans the template-string spelling, was green over
 * both. Ban the shape, not the spelling: a position or an index plus one, put
 * on the screen in braces.
 */
const JSX_COUNTED = /Round \{[^}]*\b(?:position|index|i|idx|n)\b[^}]*\+\s*1\s*\}|>\s*\{\s*[\w.]*\bposition\s*\+\s*1\s*\}\s*</;
const HAND_COUNTED_ALL = new RegExp(`${HAND_COUNTED.source}|${JSX_COUNTED.source}`, "g");

/**
 * Where a hand-built round number is still correct, each for a stated reason.
 *
 * Short by design. Anything added here needs the reason written next to it,
 * because every entry is a place the app can drift apart again.
 *
 * BY COUNT, NOT BY FILE. This used to exempt a whole file, and
 * `app/actions/tournament.ts` is five thousand lines: two audit-log labels
 * ("Closed Round 2", "Completing the tournament closed Round 2") were written
 * inside it with exactly the banned count and nothing noticed, because the
 * file's one legitimate key made every other use in it invisible. So each file
 * may hold as many as its stated keys and no more — a new one fails here.
 */
const ALLOWED: Record<string, { count: number; reason: string }> = {
  // B149-b: `app/actions/tournament.ts` is no longer here. Its two carriers (the single match and the play-off for third)
  // are named by `carrierNamesFor`, so the old spelling lives only in match-carrier.ts below.
  // B149: the ONE place the old "<format> — Round <n>" spelling lives, offered to `matchCarrierGroup` so a carrier made
  // before `Group.stageId` is still found and adopted. Every NEW league/team carrier is named by `carrierNamesFor`
  // from `roundOrWeekLabel` (league.ts and teams.ts no longer hand-count).
  "lib/services/match-carrier.ts": { count: 1, reason: "Legacy carrier name: a find-and-adopt key for rows made before Group.stageId" },
};

describe("round numbers come from one place", () => {
  const offenders = sourceFiles(SRC)
    .map((f) => ({
      file: relative(SRC, f).split(sep).join("/"),
      // Stripped, or a comment quoting the banned `Round ${i + 1}` shape to
      // explain the rule would be reported as a violation of it.
      src: stripComments(readFileSync(f, "utf8")),
    }))
    .map(({ file, src }) => ({ file, found: (src.match(HAND_COUNTED_ALL) ?? []).length }))
    .filter(({ file, found }) => found > (ALLOWED[file]?.count ?? 0))
    .map(({ file, found }) => `${file} (${found} hand-counted, ${ALLOWED[file]?.count ?? 0} allowed)`);

  it("no screen derives a round number from a list position", () => {
    // The message names the file, because the fix is always the same: call
    // `roundLabel(stages, id)` and pass it the whole stage list.
    expect(offenders, offenders.join(", ")).toEqual([]);
  });

  it("the exemptions still look the name up rather than merely printing it", () => {
    /**
     * An allowlist nobody re-reads becomes a place to hide things. The stated
     * reason is that the string is a find-or-create KEY, so the file has to
     * contain the lookup — `matchCarrierGroup`, or the same query written out,
     * which `teams.ts` does inline. If that goes, so does the exemption.
     */
    for (const file of Object.keys(ALLOWED)) {
      const src = readSource("src", file);
      const looksItUp = /matchCarrierGroup\(/.test(src) || /group\.findFirst\(\{\s*where:\s*\{[^}]*name/.test(src);
      expect(looksItUp, `${file}: ${ALLOWED[file].reason}`).toBe(true);
    }
  });

  it("CONTROL: it sees a count written in JSX, the two lines it once missed", () => {
    const missed = [
      "<span>\n              Round {stage.position + 1}\n            </span>",
      '<div title={stage.type}>\n          {stage.position + 1}\n        </div>',
    ];
    for (const line of missed) expect(line.match(HAND_COUNTED_ALL), line).not.toBeNull();
    // …and not an honest number handed in, or a date.
    expect("Round {n}".match(HAND_COUNTED_ALL)).toBeNull();
    expect("{roundNumber(allStages, stage.id)}".match(HAND_COUNTED_ALL)).toBeNull();
  });

  it("a league week's name is `roundOrWeekLabel`'s alone: no second 'Week N' template, and the readers call the rule (B149)", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const WEEK_TEMPLATE = /`Week \$\{|(?<![A-Za-z])Week \{[^}]*\}/;
    const second = sourceFiles(SRC)
      .map((f) => ({ file: relative(SRC, f).split(sep).join("/"), src: stripComments(readFileSync(f, "utf8")) }))
      .filter(({ file, src }) => file !== "lib/domain/round-label.ts" && WEEK_TEMPLATE.test(src))
      .map(({ file }) => file);
    expect(second, second.join(", ")).toEqual([]);
    // The week view reads the rule for both the strip of weeks and the open week.
    const view = readSource("src", "lib", "services", "week-view.ts");
    expect(view.match(/roundOrWeekLabel\(weeks, [^,]+, true\)/g) ?? []).toHaveLength(2);
    // A new league or team carrier is named by the same rule.
    // A round of sides is written by `drawSideMatches`, for both presses that draw one (`services/draw-sides.ts`).
    expect(readSource("src", "app", "actions", "league.ts")).toMatch(/carrierNamesFor\(/);
    expect(readSource("src", "app", "actions", "teams.ts")).toMatch(/drawSideMatches\(/);
    expect(readSource("src", "lib", "services", "draw-sides.ts")).toMatch(/carrierNamesFor\(/);
    // B149-b: the knockout's two carriers (`createSingleMatch`, `createThirdPlaceMatch`) are named by it too, and hand
    // the legacy spelling on so an old carrier is still adopted.
    const tournament = readSource("src", "app", "actions", "tournament.ts");
    expect(tournament.match(/carrierNamesFor\(/g) ?? [], "tournament.ts: both carriers call carrierNamesFor").toHaveLength(2);
    expect(tournament.match(/matchCarrierGroup\(eventId, stage\.id, \w+\.name, \w+\.legacy\)/g) ?? []).toHaveLength(2);
    // CONTROL: the pattern sees a second template.
    expect("label: `Week ${i + 1}`").toMatch(WEEK_TEMPLATE);
    expect("label: roundOrWeekLabel(weeks, s.id, true)").not.toMatch(WEEK_TEMPLATE);
  });

  it("the helper is the one place that formats the words", () => {
    const helper = readSource("src", "lib", "domain", "round-label.ts");
    expect(helper).toMatch(/`Round \$\{n\}`/);
  });
});
