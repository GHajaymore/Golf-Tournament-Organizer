import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * A BOX NEVER DECIDES BY ITSELF THAT NOTHING CHANGED (19 Dec 2026).
 *
 * Four screens left a box with "what is in it is what the screen was drawn with, so send nothing". The screen's figure is the club's only
 * while nothing has been sent since it was drawn: 12 over 10, stored, its answer lost, 10 put back, and the box said 10 while the round
 * was played on 12. `useTypedBoxes` (`domain/typed-box.ts`) is the one place that decides it. This reads every `onBlur` on every
 * screen, and the function it calls in its own file, and refuses any other comparison of two values there.
 */
const DIR = "src";
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" ? [] : walk(p);
    return p.endsWith(".tsx") ? [p.replace(/\\/g, "/")] : [];
  });

/** From the opening bracket at `from` to the one that closes it. */
const bracketed = (src: string, from: number): string => {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if ("{(".includes(src[i])) depth++;
    else if ("})".includes(src[i]) && --depth === 0) return src.slice(from, i + 1);
  }
  return src.slice(from);
};

/** The body of a function declared in this file, or "" when it is not one of this file's. */
const declared = (src: string, name: string): string => {
  const at = src.search(new RegExp(`\\b(const ${name} = (async )?\\(|function ${name}\\()`));
  if (at < 0) return "";
  const args = bracketed(src, src.indexOf("(", at));
  const after = src.indexOf(args, at) + args.length;
  const open = src.indexOf("{", after);
  // `const f = (a) => g(a)` has no body in braces: its one line is the body.
  const line = src.slice(after, src.indexOf("\n", after));
  return open >= 0 && open < after + line.length ? bracketed(src, open) : line;
};

/** Each `onBlur={...}` with the functions of its own file that it calls or is. */
const handlers = (src: string): string[] =>
  [...src.matchAll(/onBlur=\{/g)].map((m) => {
    const own = bracketed(src, m.index! + "onBlur=".length);
    const names = new Set([...own.matchAll(/(?<![.\w])([a-z]\w*)(?=\(|\})/g)].map((n) => n[1]));
    return [own, ...[...names].map((n) => declared(src, n))].join("\n");
  });

const LITERAL = /(^|[^\w.])(\d+|null|undefined|true|false)$/;
/** Every comparison of two values: not with a word, a number or nothing written in the code. */
const comparisons = (text: string): string[] =>
  [...text.matchAll(/[!=]==/g)].flatMap((m) => {
    const before = text.slice(0, m.index!).trimEnd();
    const after = text.slice(m.index! + 3).trimStart();
    if (/["'`]$/.test(before) || LITERAL.test(before) || /^["'`\d]/.test(after) || /^(null|undefined|true|false)\b/.test(after)) return [];
    const left = /([\w.?]+(?:\([^()]*\))?)$/.exec(before)?.[1] ?? "(...)";
    const right = /^\(?([\w.?]+)/.exec(after)?.[1] ?? "(...)";
    return [`${left} ${m[0]} ${right}`];
  });

/** Judged one at a time, and why each is not the hole. A new one is answered by `useTypedBoxes`, not by a line here. */
const SHUT = "the box is shut while its save is on its way, the answer brings the new screen with it, and no signal takes the screen away, so the figure compared with is the club's";
const JUDGED: Record<string, Record<string, string>> = {
  "src/components/CasualRoundPanel.tsx": { "now === p.handicap": "chooses the words of a refusal: the box uses useTypedBoxes" },
  "src/components/ContestsClient.tsx": { "cents === game.buyInCents": SHUT },
  "src/components/TeamsClient.tsx": { "next === t.name": SHUT },
  "src/components/RegistrationClient.tsx": {
    "handicapRefused?.at === p.id": "which row's words are on the screen: nothing is decided about sending",
    "typed.value !== p.handicap": SHUT,
    "v !== p.email": SHUT,
    "invite === savedInvite.current": "compared with what was last sent, not with the screen; no signal takes the screen away",
  },
};

const found = walk(DIR).flatMap((file) => {
  const src = readSource(file);
  return [...new Set(handlers(src).flatMap(comparisons))].map((what) => ({ file, what }));
});

describe("no box decides for itself that nothing changed", () => {
  it("CONTROL: the sweep reads the handler written in place, the function it calls, and the comparisons in either", () => {
    const old = `<input onBlur={(e) => { if (decimalPoint(e.target.value) === p.handicap) return; send(e); }} />`;
    expect(handlers(old).flatMap(comparisons)).toEqual(["decimalPoint(e.target.value) === p.handicap"]);
    const called = `const leave = (v: string) => {\n  if (v !== stored) save(v);\n};\n<input onBlur={(e) => leave(e.target.value)} /><input onBlur={leave} />`;
    expect(handlers(called).map(comparisons)).toEqual([["v !== stored"], ["v !== stored"]]);
    expect(comparisons(`if (read.kind === "blank" || n === 0 || null !== x || x === undefined) return;`), "a word of the code is not a stored value").toEqual([]);
    expect(walk(DIR).filter((f) => handlers(readSource(f)).length > 0).length, "the screens with a box that is left").toBeGreaterThan(10);
  });

  it("every comparison in one is judged: a new one uses useTypedBoxes", () => {
    const loose = found.filter(({ file, what }) => !JUDGED[file]?.[what]).map(({ file, what }) => `${file}: ${what}`);
    expect(loose, "the screen's figure is the club's only while nothing has been sent since it was drawn: hand the box to useTypedBoxes").toEqual([]);
  });

  it("the judged list holds only what is still there", () => {
    const listed = Object.entries(JUDGED).flatMap(([file, whats]) => Object.keys(whats).map((what) => `${file}: ${what}`));
    expect(listed.filter((l) => !found.some(({ file, what }) => l === `${file}: ${what}`))).toEqual([]);
  });

  it("the one shared number box compares too, and only the points form uses it", () => {
    // `figureOnLeave` compares with the figure the box had; the points form keeps that figure itself and says when it was not saved.
    expect(readSource("src/lib/figure-on-leave.ts")).toContain("value === saved");
    expect(walk(DIR).filter((f) => /<SelfSavingNumber\b/.test(readSource(f)))).toEqual(["src/components/ScoringClient.tsx"]);
  });
});

describe("a screen that uses the shared piece uses all of it", () => {
  const users = walk(DIR).filter((f) => /\buseTypedBoxes\(/.test(readSource(f)));

  it("CONTROL: the three screens that had the hole use it", () => {
    for (const name of ["BracketClient", "CasualRoundPanel", "PrizesClient"]) expect(users).toContain(`src/components/${name}.tsx`);
  });

  it("its saves wait in the screen's one queue, and its words are drawn", () => {
    for (const file of users) {
      const src = readSource(file);
      expect(src, `${file}: the queue`).toContain("const queue = useSaveQueue();");
      expect(bracketed(src, src.indexOf("useTypedBoxes(", src.indexOf("} from")) + "useTypedBoxes".length), `${file}: its boxes are not sent in that queue`).toMatch(/[,{]\s*queue\b/);
      expect(src, `${file}: a row that is not saved is said nowhere`).toMatch(/\.notSaved\(/);
    }
  });
});
