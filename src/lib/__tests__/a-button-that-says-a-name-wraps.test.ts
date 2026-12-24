import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * A BUTTON WHOSE WORDS CARRY A NAME MUST BE ABLE TO WRAP.
 *
 * `.btn` sets `white-space: nowrap` (`src/app/design-system.css`), which is right for "Save" and wrong for "Yes, use
 * <course>": a label that carries a course, a player or a tournament is as long as that name, and on a phone 320 wide it
 * does not clip, it pushes the whole page sideways. The cure is written beside `.btn-block` in the same stylesheet, and
 * `VenuePrompt` spells it as a style (`WRAPS`). On 23 Dec 2026 the nightly found the answer of "The course Round 1 was
 * played on" (`ChoosePlayedCourse`) running past the edge on Firefox: a plain `.btn` holding `asked.question.yes`, which
 * is `Yes, use ${course}`. Nothing in the unit tests looked for the shape; this does.
 *
 * WHAT IT FINDS: a `<button>` in `src/components` whose className is a string holding `btn`, whose words come from a
 * question's answer (`.yes`, `.no`, `.question`) or name somebody or something (`x.name`, `memberName`), and which says
 * nothing that lets them wrap: not `btn-block`, no `whiteSpace: "normal"` / `"pre-wrap"` / `"pre-line"`, no
 * `textOverflow: "ellipsis"` (a name cut short is not past the edge), in its own style or a style constant of its file
 * spread into it. WHAT IT CANNOT SEE: a `<Link>` or `<a>` dressed as a button, a className worked out in code, a style
 * imported from another file, and a label that is long for another reason (a count, a date).
 *
 * THE OTHERS IT FOUND on its first run are listed below, by file, not fixed: each wants a look by the screen's owner (a
 * player's first name in "Yes, hand it to …" is short; "Decide between <three names>" is not). A file leaves the list,
 * or its count goes down, when its buttons wrap; one that is fixed and stays listed turns this red too.
 */

type Button = { attrs: string; children: string };

/** Every `<button …>…</button>` in a source: the opening tag, read past its `{…}` holes and strings so an `=>` is not its end, and what it holds. */
function buttonsIn(src: string): Button[] {
  const out: Button[] = [];
  let at = 0;
  for (;;) {
    const open = src.indexOf("<button", at);
    if (open < 0) return out;
    let i = open + "<button".length;
    let depth = 0;
    let quote: string | null = null;
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) {
        if (c === quote && src[i - 1] !== "\\") quote = null;
        continue;
      }
      if (c === '"' || ((c === "'" || c === "`") && depth > 0)) quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    const close = src.indexOf("</button>", i);
    out.push({ attrs: src.slice(open, i), children: close < 0 ? "" : src.slice(i + 1, close) });
    at = i;
  }
}

/** The classes of a className written as a string or a template. */
function classesOf(attrs: string): string[] {
  const m = attrs.match(/className=(?:"([^"]*)"|\{`([^`]*)`\})/);
  return (m ? (m[1] ?? m[2] ?? "") : "").split(/\s+/).filter(Boolean);
}

const LETS_IT_WRAP = /whiteSpace:\s*"(normal|pre-wrap|pre-line)"|textOverflow:\s*"ellipsis"/;

/** The button's own words or style let it wrap, or a style constant of the same file spread into it does. */
function wraps(text: string, src: string, depth = 0): boolean {
  if (LETS_IT_WRAP.test(text)) return true;
  if (depth > 3) return false;
  return [...text.matchAll(/\.\.\.([A-Za-z_]\w*)/g)].some(([, name]) => {
    const def = src.match(new RegExp(`const ${name} = ([^\\n]*)`));
    return def ? wraps(def[1], src, depth + 1) : false;
  });
}

/** Words that come from a question's answer, or that carry a name: as long as the name is. */
const CARRIES_A_NAME = [
  /\.(yes|no|question)\b/,
  /(?<![\w.])(?:[a-z]\w*\.)+name\b(?!\s*[?=])/,
  /\b(?!className\b)[a-z]\w*Name\b(?!\s*[?=])/,
];

type Finding = { file: string; says: string };

/** The `.btn` buttons of a source, and those of them whose words carry a name and cannot wrap. */
function sweep(file: string, src: string): { seen: number; found: Finding[] } {
  let seen = 0;
  const found: Finding[] = [];
  for (const b of buttonsIn(src)) {
    const classes = classesOf(b.attrs);
    if (!classes.includes("btn")) continue;
    seen++;
    if (classes.includes("btn-block") || wraps(b.attrs + b.children, src)) continue;
    if (CARRIES_A_NAME.some((r) => r.test(b.children))) found.push({ file, says: b.children.replace(/\s+/g, " ").trim().slice(0, 90) });
  }
  return { seen, found };
}

function componentFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? componentFiles(join(dir, d.name)) : d.name.endsWith(".tsx") ? [join(dir, d.name).replace(/\\/g, "/")] : [],
  );
}

/** Found on the first run, 23 Dec 2026, and not yet looked at: by file, how many. */
const NOT_YET_LOOKED_AT: Record<string, number> = {
  "src/components/AccessClient.tsx": 2,
  "src/components/BracketClient.tsx": 1,
  "src/components/ClubHandicapPanel.tsx": 1,
  "src/components/DisqualifiedInDrawAdvice.tsx": 1,
  "src/components/HonoursBoard.tsx": 2,
  "src/components/KnockoutTies.tsx": 2,
  "src/components/PlayGroupKeeping.tsx": 2,
  "src/components/ReplacePlayer.tsx": 1,
  "src/components/RosterClient.tsx": 1,
  "src/components/RoundHandicaps.tsx": 1,
};

describe("a button whose words carry a name can wrap on a phone", () => {
  it("CONTROL: finds the shape, and lets each cure through", () => {
    const tag = (cls: string, style = "", words = "{asked.question.yes}") =>
      `<button type="button" className="${cls}"${style} onClick={() => press(asked.seen)}>\n  {pending ? "Saving…" : ${words.slice(1, -1)}}\n</button>`;
    expect(sweep("x.tsx", tag("btn btn-primary")).found, "the answer to a question on a plain .btn").toHaveLength(1);
    expect(sweep("x.tsx", tag("btn btn-primary", "", "{`Replace ${player.name}`}")).found, "a template naming a player").toHaveLength(1);
    expect(sweep("x.tsx", tag("btn btn-secondary", "", "{memberName}")).found, "a name held in a camel-case variable").toHaveLength(1);
    expect(sweep("x.tsx", tag("btn btn-primary btn-block")).found, ".btn-block wraps").toEqual([]);
    expect(sweep("x.tsx", tag("btn btn-primary", ' style={{ minHeight: 48, whiteSpace: "normal" }}')).found, "a style that wraps").toEqual([]);
    expect(
      sweep("x.tsx", `const WRAPS = { whiteSpace: "normal" } as const;\nconst NAME = { ...WRAPS, padding: 6 } as const;\n${tag("btn", " style={{ ...NAME }}")}`).found,
      "a style constant of the file, spread in",
    ).toEqual([]);
    expect(sweep("x.tsx", tag("btn btn-primary", "", '{"Save name"}')).found, "fixed words").toEqual([]);
    expect(sweep("x.tsx", tag("tag", "", "{player.name}")).seen, "not a .btn").toBe(0);
  });

  const files = componentFiles(join("src", "components"));
  const results = files.map((f) => sweep(f, readSource(f)));
  const found = results.flatMap((r) => r.found);

  it("CONTROL: reads the components and their buttons", () => {
    expect(files, "the sweep found no components").toContain("src/components/rounds/ChoosePlayedCourse.tsx");
    expect(results.reduce((n, r) => n + r.seen, 0), "the sweep sees too few .btn buttons to be reading them").toBeGreaterThan(400);
  });

  it("finds no button outside the list whose words carry a name and cannot wrap, and every listed one is still there", () => {
    const byFile: Record<string, number> = {};
    for (const f of found) byFile[f.file] = (byFile[f.file] ?? 0) + 1;
    const lines = found.filter((f) => byFile[f.file] !== NOT_YET_LOOKED_AT[f.file]).map((f) => `${f.file}: ${f.says}`);
    expect(
      byFile,
      `a .btn's words carry a name and \`white-space: nowrap\` keeps them on one line, so a long name pushes the page sideways on a phone. ` +
        `Give it \`btn-block\`, or whiteSpace: "normal" with overflowWrap: "anywhere"; a file fixed leaves NOT_YET_LOOKED_AT.\n${lines.join("\n")}`,
    ).toEqual(NOT_YET_LOOKED_AT);
  });
});
