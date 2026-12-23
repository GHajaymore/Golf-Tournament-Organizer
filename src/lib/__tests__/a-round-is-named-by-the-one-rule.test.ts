import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * NOBODY NAMES A ROUND BY ITS DESCRIPTION FIRST (23 Dec 2026).
 *
 * Every round added on Rounds & formats carries its type's own sentence as its description, so `stage.description || "Round 1"`
 * is that sentence every time, and the number after the `||` is never reached. The one rule is `roundKicker`
 * (`src/lib/domain/round-label.ts`): the description where it is a NAME, the caller's fallback where it is a sentence. It was
 * written for one screen and then asked by more than a dozen, while `roundWordsFor` and the places below kept the old spelling.
 *
 * WHAT IT FINDS, in `src` outside the tests: a `description` (or `x.description`, trimmed or not) followed by `||` or `??` and
 * something to say instead, and the same choice written `x.description ? x.description : …`. WHAT IT LETS THROUGH: a
 * description that falls back to nothing (`?? ""`), which names nothing; one that is only reached after a round label
 * (`roundLabel(…) || stage.description`), where the number is said first; and a condition (`!description || …`).
 *
 * WHAT IT CANNOT SEE: a description printed with no fallback at all (`stage.type === TEAM_SESSION ? stage.description : ""`,
 * as the Score entry screen does), or one carried to another name first.
 */

/** The places it found on its first run, by file, how many. Not fixed here: each prints an added round's sentence as its name. */
const STILL_BY_DESCRIPTION: Record<string, number> = {
  // The name in the lineup notice sent to the players, and the two lines Recent changes keeps of a lineup announced and taken back.
  "src/app/actions/cup.ts": 3,
  // The lines Recent changes keeps when a round is closed or re-opened (and why a prize is confirmed again), and when completing closes them.
  "src/app/actions/tournament.ts": 2,
  // The session's name on everything printed for it.
  "src/lib/services/print-kit.ts": 1,
};

/** A description that is not a round's. */
const NOT_A_ROUND: Record<string, number> = {
  // A line of the tournament's funds, by what was typed for it.
  "src/lib/services/event-report-sections.ts": 1,
};

const OF = String.raw`(?:[\w$]+!?\??\.)*description\b`;
const TRIMMED = String.raw`(?:!?\??\.trim\(\))?`;
const SOMETHING = String.raw`(?!""|''|${"``"})\S`;
/** `x.description || …`, `(x.description ?? "").trim() || …`. */
const OR = new RegExp(String.raw`${OF}\s*(?:\?\?\s*(?:""|'')\s*\))?${TRIMMED}\s*\)*\s*(?:\|\||\?\?)\s*${SOMETHING}`, "g");
/** `x.description ? x.description : …`. */
const TERNARY = new RegExp(String.raw`${OF}${TRIMMED}\s*\?(?![.?])\s*\(?${OF}${TRIMMED}\s*\)?\s*:\s*${SOMETHING}`, "g");
/** What stands before it: a round label and its `||`, so the number has been said first. */
const LABEL_FIRST = /\bround\w*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*(?:\|\||\?\?)\s*\(?$/;

function descriptionFirst(src: string): string[] {
  return [...src.matchAll(OR), ...src.matchAll(TERNARY)].flatMap((m) => {
    const at = m.index ?? 0;
    const before = src.slice(Math.max(0, at - 300), at);
    if (before.endsWith("!") || LABEL_FIRST.test(before)) return [];
    return [`line ${src.slice(0, at).split("\n").length}: ${m[0].replace(/\s+/g, " ")}…`];
  });
}

const sources = () =>
  (readdirSync("src", { recursive: true }) as string[])
    .map((f) => join("src", f).replace(/\\/g, "/"))
    .filter((f) => /\.tsx?$/.test(f) && !f.includes("/__tests__/"));

describe("a round is named by the one rule", () => {
  it("CONTROL: finds each spelling of description first", () => {
    for (const written of [
      `return stage?.description || roundLabel(stages, stageId) || "a round";`,
      `const which =\n    stage.description ||\n    roundLabel(await stagesOf(eventId), stage.id);`,
      `const name = stage.description ?? roundLabel(stages, stage.id);`,
      `name: stage.description.trim() || "Your session",`,
      `const name = (stage.description ?? "").trim() || roundLabel(stages, stage.id);`,
      `const { description } = stage; return description || "Round 1";`,
      `s.description?.trim() ? s.description.trim() : roundLabel(rounds, s.id)`,
      `say(roundLabel(stages, a.id), b.description || "Round 2")`,
    ]) {
      expect(descriptionFirst(written), written).toHaveLength(1);
    }
  });

  it("CONTROL: lets through the one rule, a number said first, a description that is not a name, and a condition", () => {
    for (const written of [
      `return roundKicker(stage?.description, roundLabel(stages, stageId) || "a round");`,
      `label: roundLabel(stages.filter((x) => isPlayingRound(x.type)), s.id) || s.description || "Round",`,
      `const blurb = currentStage?.description ?? "";`,
      `const description = (input.description ?? "").trim().slice(0, 200);`,
      `disabled={pending || !description.trim() || !amount}`,
      `data: { description: STAGE_DESCRIPTIONS[type] ?? "", type }`,
      `{r.description ? \`\${r.description}: \` : ""}`,
    ]) {
      expect(descriptionFirst(written), written).toEqual([]);
    }
  });

  it("no place outside the lists names a round by its description first, and every listed one is still there", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = sources();
    expect(files, "CONTROL: the sweep reads the file that holds the rule").toContain("src/lib/domain/round-label.ts");
    expect(files.length, "CONTROL: the sweep reads the app").toBeGreaterThan(1000);
    const listed: Record<string, number> = { ...STILL_BY_DESCRIPTION, ...NOT_A_ROUND };
    const byFile: Record<string, number> = {};
    const lines: string[] = [];
    for (const file of files) {
      const found = descriptionFirst(readSource(file));
      if (found.length > 0) byFile[file] = found.length;
      if (found.length !== (listed[file] ?? 0)) lines.push(...found.map((f) => `${file}, ${f}`));
    }
    expect(
      byFile,
      `an added round's description is its type's sentence, so naming it by the description first prints that sentence. ` +
        `Ask \`roundKicker(stage.description, roundLabel(…))\`; a place put right leaves STILL_BY_DESCRIPTION.\n${lines.join("\n")}`,
    ).toEqual(listed);
  });
});
