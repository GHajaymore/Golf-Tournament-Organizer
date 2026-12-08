import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * EVERY SELF-SAVING NUMBER BOX IS THE ONE BOX (#1544, F2, 8 Dec 2026).
 *
 * The cut's box, the qualifiers' box and the points boxes were each a number box bound to a NUMBER, which
 * turned every key into one with a fallback: cleared to retype, the box was the fallback for a moment,
 * React wrote it back into the empty box, and the next key went beside it. "6" typed into a cleared cut
 * box was "16", saved when the box was left. `SelfSavingNumber` holds the typed TEXT and reads it once,
 * on leave (`src/lib/figure-on-leave.ts`).
 *
 * The sweep: every `<input>` in the app that acts when it is left (`onBlur`) and is a number box — a
 * `type="number"`, an `inputMode` of numeric or decimal, or one whose `onChange` turns the text into a
 * figure (`figureOr`, `readWhole`, `readDecimal`) — is refused unless it is on the list below with the
 * reason React cannot write a figure back into it. A box bound with `defaultValue` is the browser's own
 * (React never writes into it), so it is not refused: that is the guarantee, not the element's type.
 *
 * What it cannot see: a number box that saves on every KEY through a function the sweep cannot read
 * (`onChange={(e) => keep(e.target.value)}`). The old points card was one; the browser tests that clear and
 * retype the cut, the qualifiers and a points box are what hold the behaviour.
 */

const SHARED = "src/components/SelfSavingNumber.tsx";

/** `file#n` — the nth refused-shape box in the file, counted from nought, and why it may stay as it is. */
const NOT_A_FIGURE_BOUND_BOX: Record<string, string> = {
  "src/components/event/EventWhere.tsx#0":
    "a zip code held as the text typed (`setZip(e.target.value)`), never a number; leaving it looks the zip up and saves nothing",
};

const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "__tests__") walk(p, out);
    } else if (/\.tsx$/.test(name)) out.push(p.split("\\").join("/"));
  }
  return out;
};

/** Every `<input …>` element in a source text, whole: its attributes' braces are followed, so `=>` does not end it. */
function inputElements(code: string): string[] {
  const found: string[] = [];
  const open = /<input[\s/>]/g;
  let m: RegExpExecArray | null;
  while ((m = open.exec(code))) {
    let depth = 0;
    let i = m.index + 1;
    for (; i < code.length; i++) {
      const c = code[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    found.push(code.slice(m.index, i + 1));
  }
  return found;
}

/** The `{…}` an attribute is given, braces followed; "" when the element has no such attribute. */
function attribute(element: string, name: string): string {
  const at = element.indexOf(`${name}={`);
  if (at < 0) return "";
  let depth = 0;
  for (let i = at + name.length + 1; i < element.length; i++) {
    if (element[i] === "{") depth++;
    else if (element[i] === "}" && --depth === 0) return element.slice(at, i + 1);
  }
  return element.slice(at);
}

/** A box that acts when left, is a number box, and is bound by React (not `defaultValue`). */
function refusedShape(element: string): boolean {
  if (!/\bonBlur=/.test(element)) return false;
  if (/\bdefaultValue=/.test(element)) return false;
  const numeric = /type="number"|inputMode="(numeric|decimal)"/.test(element);
  const parsesEachKey = /\b(figureOr|readWhole|readDecimal)\(/.test(attribute(element, "onChange"));
  return numeric || parsesEachKey;
}

describe("the sweep", () => {
  it("CONTROL: it refuses the shape the cut's box had, and passes the shared box", () => {
    const cutOnMain = `<input
      className="input"
      type="number"
      min={1}
      value={n}
      onChange={(e) => setN(figureOr(readWhole(e.target.value), 1) || 1)}
      onKeyDown={leaveOnEnter}
      onBlur={() => commit(on, m, n, pct)}
    />`;
    expect(inputElements(cutOnMain).map(refusedShape)).toEqual([true]);
    // A text box that turns each key into a figure is the same fault without the type.
    expect(refusedShape(`<input value={v} onChange={(e) => setV(figureOr(readDecimal(e.target.value), 0))} onBlur={save} />`)).toBe(true);
    // The browser's own box: React never writes into it.
    expect(refusedShape(`<input type="number" defaultValue={p.amount} onBlur={(e) => keep(e.target.value)} />`)).toBe(false);
    // A number box with nothing on leave is a form's field, saved by its button.
    expect(refusedShape(`<input type="number" value={n} onChange={(e) => setN(e.target.value)} />`)).toBe(false);
    // A text box kept as text.
    expect(refusedShape(`<input value={name} onChange={(e) => setName(e.target.value)} onBlur={save} />`)).toBe(false);
    expect(inputElements(`<SelfSavingNumber value={n} onSave={save} onRefused={say} />`)).toEqual([]);
    // An arrow in an attribute does not end the element.
    expect(inputElements(`<input onBlur={() => a > b && go()} type="number" />`)[0]).toContain(`type="number"`);
  });

  const files = walk("src");
  const boxes = files
    .filter((f) => f !== SHARED)
    .flatMap((file) =>
      inputElements(readSource(file))
        .filter(refusedShape)
        .map((_, n) => `${file}#${n}`),
    );

  it("CONTROL: it reads the app", () => {
    expect(files.length).toBeGreaterThan(150);
    expect(files).toContain(SHARED);
    expect(inputElements(readSource(SHARED)).filter(refusedShape), "the shared box is the shape this sweep refuses elsewhere").toHaveLength(1);
  });

  it("every number box that saves when it is left is the shared one, or says why React cannot refill it", () => {
    const refused = boxes.filter((id) => !(id in NOT_A_FIGURE_BOUND_BOX));
    expect(refused, "use <SelfSavingNumber> (src/components/SelfSavingNumber.tsx), or add the box to the list with the reason").toEqual([]);
  });

  it("the list holds only what is still true", () => {
    for (const id of Object.keys(NOT_A_FIGURE_BOUND_BOX)) expect(boxes, `${id} is excused and is not there any more`).toContain(id);
  });

  it("the cut, the qualifiers and the points boxes are the shared box", () => {
    for (const file of ["src/components/CutControl.tsx", "src/components/QualControl.tsx", "src/components/ScoringClient.tsx"]) {
      const src = readSource(file);
      expect(src, `${file} does not use the shared box`).toMatch(/<SelfSavingNumber\b/);
      expect(src, `${file} has a number box of its own`).not.toMatch(/type="number"/);
    }
  });
});
