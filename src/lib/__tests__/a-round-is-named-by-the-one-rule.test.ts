import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * NOBODY NAMES A ROUND BY ITS DESCRIPTION FIRST (23 Dec 2026).
 *
 * Every round added on Rounds & formats carries its type's own sentence as its description, so `stage.description || "Round 1"`
 * is that sentence every time, and the number after the `||` is never reached. The one rule is `roundNameInWords`
 * (`src/lib/domain/round-label.ts`): the description where it is a NAME, the caller's fallback where it is a sentence. A
 * sentence asks it, or `roundInWords` where the fallback is the round's number; a label slot asks `roundKicker`, which is the
 * same rule held to a label's length. Eight places kept the old spelling when this was written, and all were put right.
 *
 * WHAT IT FINDS, in `src` outside the tests: a `description` (or `x.description`, trimmed or not) followed by `||` or `??` and
 * something to say instead; the same choice written `x.description ? x.description : …`; and a description printed bare as
 * the answer to another question (`stage.type === TEAM_SESSION ? stage.description.trim() : ""`, as Score entry did), which
 * prints the sentence just as surely with nothing to fall back to. WHAT IT LETS THROUGH: a
 * description that falls back to nothing (`?? ""`), which names nothing; one that is only reached after a round label
 * (`roundLabel(…) || stage.description`), where the number is said first; and a condition (`!description || …`).
 *
 * WHAT IT CANNOT SEE: a description printed with no question asked at all (`{stage.description}`), which is how a screen shows
 * the sentence as a sentence, or one carried to another name first.
 */

/** Places still to be put right, by file, how many. None: the eight it found are cured, and a new one is not listed but fixed. */
const STILL_BY_DESCRIPTION: Record<string, number> = {};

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
/** `… ? x.description.trim() : …`: a bare description as the answer where another question is true. */
const BARE_YES = new RegExp(String.raw`\?(?![.?])\s*\(?${OF}${TRIMMED}\s*\)?\s*:`, "g");
/** `… ? "" : x.description.trim()`: the same answer on the other side. One that goes on to `||` or `??` is `OR`'s to find. */
const BARE_NO = new RegExp(String.raw`\?(?![.?])\s*(?:"[^"\n]*"|'[^'\n]*'|${"``"})\s*:\s*\(?${OF}${TRIMMED}(?!\s*\)?\s*(?:\|\||\?)|[!.\w(])`, "g");
/** What stands before it: a round label and its `||`, so the number has been said first. */
const LABEL_FIRST = /\bround\w*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*(?:\|\||\?\?)\s*\(?$/;
/** What stands before a bare answer when the question IS the description: `TERNARY`'s to judge, and `x.description ? x.description : ""` names nothing. */
const ASKED_OF_ITSELF = new RegExp(String.raw`${OF}${TRIMMED}\s*$`);

function descriptionFirst(src: string): string[] {
  const before = (at: number) => src.slice(Math.max(0, at - 300), at);
  const said = [...src.matchAll(OR), ...src.matchAll(TERNARY)].filter((m) => {
    const text = before(m.index ?? 0);
    return !text.endsWith("!") && !LABEL_FIRST.test(text);
  });
  const bare = [...src.matchAll(BARE_YES), ...src.matchAll(BARE_NO)].filter((m) => !ASKED_OF_ITSELF.test(before(m.index ?? 0)));
  return [...said, ...bare].map((m) => `line ${src.slice(0, m.index ?? 0).split("\n").length}: ${m[0].replace(/\s+/g, " ")}…`);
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

  it("CONTROL: finds a description printed bare as the answer to another question, on either side of it", () => {
    for (const written of [
      `activeStage.type === TEAM_SESSION ? activeStage.description.trim() : "",`,
      `const name = isCup ? stage.description : roundLabel(stages, stage.id);`,
      `const name = isCup\n    ? (stage.description?.trim())\n    : "Round 1";`,
      `activeStage.type !== TEAM_SESSION ? "" : activeStage.description.trim(),`,
      `const name = counted ? "Round 1" : stage.description;`,
    ]) {
      expect(descriptionFirst(written), written).toHaveLength(1);
    }
  });

  it("CONTROL: lets through a bare description that names nothing, and the one rule as an answer", () => {
    for (const written of [
      `activeStage.type === TEAM_SESSION ? roundKicker(activeStage.description, "") : "",`,
      `s.type === TEAM_SESSION ? roundKicker(s.description, roundLabel(rounds, s.id) || "Round") : roundLabel(rounds, s.id) || "Round";`,
      `const blurb = stage.description ? stage.description : "";`,
      `function row(o: { description?: string; name: string }) {}`,
      `description: typeof o.description === "string" ? o.description.slice(0, 80) : "",`,
      `const saved = given === undefined ? "" : input.description.trim().slice(0, 200);`,
      `data: { name: cup ? "Cup" : "Medal", description: stage.description }`,
    ]) {
      expect(descriptionFirst(written), written).toEqual([]);
    }
  });

  it("CONTROL: lets through the one rule, a number said first, a description that is not a name, and a condition", () => {
    for (const written of [
      `return roundInWords(stages, stageId);`,
      `return roundNameInWords(stage?.description, roundLabel(stages, stageId) || "a round");`,
      `const line = \`Lineup announced: \${roundNameInWords(stage.description, "a session")}\`;`,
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
        `In a sentence ask \`roundInWords(stages, stageId)\`, or \`roundNameInWords(stage.description, "…")\` where the words to fall ` +
        `back on are your own; in a label slot ask \`roundKicker(stage.description, …)\`.\n${lines.join("\n")}`,
    ).toEqual(listed);
  });
});
