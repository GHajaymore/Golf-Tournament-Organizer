import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments, readSource, readVerbatim } from "./source";

/**
 * The reader every source-searching guard is built on.
 *
 * It has to be right about two things in opposite directions: remove enough
 * that a comment can never satisfy an assertion, and remove nothing that a
 * guard might legitimately be asserting on. The second is what the naive
 * version got wrong — it ate the back half of every URL in the file.
 */
describe("comments come out", () => {
  it("removes a line comment, including one that names the guard below it", () => {
    // The exact shape that made this necessary: the prose above a call names
    // the call, so a positive assertion passes off the prose after the call
    // has gone.
    const src = ["// calls checkRateLimit() before anything else", "const x = 1;"].join("\n");
    expect(stripComments(src)).not.toMatch(/checkRateLimit\(/);
    expect(stripComments(src)).toMatch(/const x = 1;/);
  });

  it("removes a doc block whose body lines are plain prose, not starred", () => {
    // draft-facts.ts has one of these. A stripper that only recognises lines
    // beginning with a marker leaves the body behind as bare text.
    const src = ["/**", "   describes freezeRoundHandicaps at length", "*" + "/", "const y = 2;"].join(
      "\n",
    );
    expect(stripComments(src)).not.toMatch(/freezeRoundHandicaps/);
    expect(stripComments(src)).toMatch(/const y = 2;/);
  });

  it("keeps line numbers, so a failure still points at the right line", () => {
    const src = ["const a = 1;", "/*", " x", " y", "*" + "/", "const b = 2;"].join("\n");
    expect(stripComments(src).split("\n").length).toBe(src.split("\n").length);
  });
});

describe("code comes through untouched", () => {
  it("does not eat a URL, which is the whole reason this is not a regex", () => {
    /**
     * The naive stripper is `.replace(/\/\/.*$/gm, "")`, and a URL contains
     * `//`. So `"https://tourneyhq.club"` became `"https:` and any guard
     * asserting on a link failed for a reason unrelated to the link — which
     * would have excused exactly the files most worth guarding.
     */
    const src = 'const site = "https://tourneyhq.club/privacy";';
    expect(stripComments(src)).toContain("https://tourneyhq.club/privacy");
  });

  it("leaves a comment marker alone inside every kind of quote", () => {
    const src = [
      "const a = 'a // b';",
      'const b = "c /* d */ e";',
      "const c = `f // g`;",
    ].join("\n");
    const out = stripComments(src);
    expect(out).toContain("a // b");
    expect(out).toContain("c /* d */ e");
    expect(out).toContain("f // g");
  });

  it("survives an escaped quote inside a string", () => {
    // Getting this wrong ends the string early and the rest of the file is
    // then parsed as if it were inside one - everything after would survive
    // uncut, and the stripper would silently stop working from there on.
    const src = ['const a = "he said \\"go\\" // not a comment";', "const b = 2;"].join("\n");
    const out = stripComments(src);
    expect(out).toContain("// not a comment");
    expect(out).toContain("const b = 2;");
  });

  it("keeps code that follows a block comment on the same line", () => {
    expect(stripComments("/* note */ const z = 3;")).toMatch(/const z = 3;/);
  });
});

/**
 * B196: a quote inside a REGEX literal is not the start of a string. Before the
 * reader knew regex literals, the apostrophe in `/You're signing in/` (an e2e
 * spec's) opened a "string" that ran on to the next quote in the file, so every
 * comment after it survived and could hide or impersonate a statement.
 */
describe("a regex literal is read as one", () => {
  const HIDDEN = "checkRateLimit";

  it("an apostrophe in a regex does not stop a later line comment coming out", () => {
    const src = ["const r = /You're signing in/;", "// calls checkRateLimit() first", "const x = 1;"].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain("/You're signing in/;");
    expect(out).toContain("const x = 1;");
  });

  it("a double quote in a regex does not stop a later block comment coming out", () => {
    const src = ['const r = /say "hi/i;', "/* calls checkRateLimit() first */", "const y = 2;"].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain('/say "hi/i;');
    expect(out).toContain("const y = 2;");
  });

  it("division is division and a regex is a regex, on the same line", () => {
    const src = [
      "const half = total / 2 / scale; const ok = /it's/.test(s); // checkRateLimit",
      "const ratio = (a + b) / c[0] / d; // checkRateLimit",
      "const z = 3;",
    ].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain("total / 2 / scale;");
    expect(out).toContain("(a + b) / c[0] / d;");
    expect(out).toContain("/it's/.test(s);");
  });

  it("a slash inside a character class does not end the regex", () => {
    const src = [`const q = /[/'"]+/g; // checkRateLimit`, "const z = 3;"].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain(`/[/'"]+/g;`);
  });

  it("an escaped slash inside a regex does not end it", () => {
    const src = ["const p = /it\\/'s/; // checkRateLimit", "const z = 3;"].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain("/it\\/'s/;");
  });

  it("after `return`, `=>` and `(` a slash opens a regex", () => {
    const src = [
      "function f(s) { return /'/.test(s); } // checkRateLimit",
      "const g = (l) => /'/.test(l); // checkRateLimit",
      "if (/'/.test(t)) go(); // checkRateLimit",
      "const z = 3;",
    ].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain("return /'/.test(s);");
    expect(out).toContain("=> /'/.test(l);");
    expect(out).toContain("if (/'/.test(t)) go();");
  });

  it("a regex inside a template's ${} hole is read as one, and the template resumes after it", () => {
    const src = [
      "const t = `${s.replace(/`/g, \"\")} // inside the template`; // checkRateLimit",
      "const z = 3;",
    ].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain("// inside the template`;");
    expect(out).toContain("const z = 3;");
  });

  it("a hole is code (its comments come out), braces in it are counted, and a nested template leaves the outer intact", () => {
    const src = [
      "const t = `a ${b ? `c ${ {k: 1}.k /* checkRateLimit */ }` : \"d\" /* checkRateLimit */} e // kept`; // checkRateLimit",
      "const z = 3;",
    ].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain("e // kept`;");
  });

  it("a JSX closing tag is not a regex", () => {
    const src = ['const el = <a>x</a>; const s = "/"; // checkRateLimit', "const z = 3;"].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain('const s = "/";');
  });

  it("a JSX tag closing itself after a `}` is not a regex", () => {
    // render.test.tsx and unranked-says-why.test.tsx have this shape: `/>)).toContain("up /`
    // read as a regex ended inside the string, and the rest of the file was out of step.
    const src = [
      'expect(render(<Row {...p} rows={[a]} />)).toContain("up / down"); // checkRateLimit',
      "const z = 3;",
    ].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain('.toContain("up / down");');
  });
});

/**
 * JSX TEXT is neither code nor a string: an apostrophe in it ("this course's
 * details", CourseSetupPrompt.tsx) opened a "string" that ran to the next quote,
 * and a `//` in it is words on the screen, not a comment.
 */
describe("JSX text is read as text", () => {
  const HIDDEN = "checkRateLimit";

  it("an apostrophe in JSX text does not stop a later comment coming out", () => {
    const src = ["const el = <p>this course's details</p>; // checkRateLimit", "const z = 3;"].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain("<p>this course's details</p>;");
    expect(out).toContain("const z = 3;");
  });

  it("a `//` in JSX text is text, as the parser reads it", () => {
    const src = "const el = <p>a // b</p>;";
    expect(stripComments(src)).toContain("<p>a // b</p>;");
  });

  it("nested elements, attribute expressions, a {/* */} child and a fragment", () => {
    const src = [
      "const el = (",
      "  <div title={a ? \"x\" : 'y'} // checkRateLimit",
      '    className="c">',
      "    <span>it's</span>{/* checkRateLimit */}<b>don't</b>",
      "    <>we're</>",
      "    <Row {...p} />",
      "  </div>",
      "); // checkRateLimit",
      "const z = 3;",
    ].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain("<span>it's</span>{}<b>don't</b>");
    expect(out).toContain("<>we're</>");
    expect(out).toContain("const z = 3;");
  });

  it("a generic arrow and an old-style cast are not JSX", () => {
    const src = [
      "const f = <T,>(x: T) => x; // checkRateLimit",
      "const v = <string>raw; // checkRateLimit",
      "const w = 'it'; // checkRateLimit",
      "const z = 3;",
    ].join("\n");
    const out = stripComments(src);
    expect(out).not.toContain(HIDDEN);
    expect(out).toContain("const w = 'it';");
  });
});

describe("the two readers differ, and visibly", () => {
  it("readSource hides comments; readVerbatim shows them", () => {
    /**
     * Asserted against source.ts rather than against this file, and the
     * reason is the trap itself.
     *
     * The first version of this test read THIS file and looked for a phrase
     * from one of its comments. It failed, correctly: the phrase was also the
     * name of a test two blocks up, and a test name is a string literal, which
     * survives stripping exactly as it should. A file cannot be used to prove
     * its own comments were removed while the search term is written into it.
     */
    const target = ["src", "lib", "__tests__", "source.ts"];
    expect(readVerbatim(...target)).toContain("Comments out, strings intact");
    expect(readSource(...target)).not.toContain("Comments out, strings intact");
    // And the code is still all there.
    expect(readSource(...target)).toContain("export function stripComments");
  });
});

/**
 * B111: the strip is remembered so a sweep that walks src many times is cheap. The memory is keyed by
 * the file's own text, so a file rewritten to the SAME size at once (inside any clock's resolution)
 * is still read as it now is.
 */
describe("a rewritten file is read as it now is", () => {
  it("the same size, different text, straight away: the new text comes back", () => {
    const dir = mkdtempSync(join(process.cwd(), "node_modules", ".zz-source-reader-"));
    const rel = ["node_modules", dir.split(/[\\/]/).pop()!, "zz-file.ts"];
    const file = join(process.cwd(), ...rel);
    try {
      writeFileSync(file, "const aaa = 1; // note\n");
      expect(readSource(...rel)).toContain("const aaa = 1;");
      writeFileSync(file, "const bbb = 2; // note\n");
      expect(readSource(...rel)).toContain("const bbb = 2;");
      expect(readSource(...rel)).not.toContain("aaa");
      expect(readSource(...rel)).not.toContain("note");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
