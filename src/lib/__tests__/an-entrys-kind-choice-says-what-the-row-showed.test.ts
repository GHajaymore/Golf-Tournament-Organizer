import { describe, expect, it } from "vitest";
import { readSource, stripComments } from "./source";

/**
 * AN ENTRY'S INDEX, BY THE BOX OR BY ITS KIND CONTROL, SAYS WHAT THE ROW SHOWED WHEN THE CHANGE BEGAN, NEVER THE ROW AT THE PRESS
 * (D19-UNTOUCHED-BOX; the Principal Engineer's second read of the fix, 23 Dec 2026, item C2; the Golf Product Lead's ruling of
 * 22 Dec 2026, Q2: "'Saw' means the figure the box showed when they began typing"; "Two more", 2: the row shows what the club holds
 * after every refusal). Hard case written by the Test Engineer, not the builder.
 *
 * Entries hands an entry's index to `setPlayerIndex` through its own `commitIndex(p, value, kind, shown)`, and what was seen rides in
 * the FOURTH argument, out of sight of the caller sweep (`every-caller-of-a-seen-door-says-what-it-saw.test.ts` reads `saw` and
 * `expectedFrom`). The kind control (18h / 9h) hands it `{ figure: p.handicap, kind: p.handicapType … }`: the row as drawn AT THE
 * CHOICE. Entries is drawn again after any of its own saves, so a nine-hole 12.4 another organizer saved arrives in the row while
 * the list is open, and is then sent as seen and written over: a handicap wrong by half, with no word.
 *
 * So this reads every call of `commitIndex` in `RegistrationClient.tsx` and holds that its fourth argument (and, where that is a
 * name, the `const` it was made from just before) reads no field off the drawn row. What was seen is kept per control from its
 * first input event or its focus (a ref, `.current`), as the index box already keeps it (`indexShown`).
 *
 * RED on d4deaf4b6: the kind control's call gives `p.handicap` and `p.handicapType` as seen.
 */

const FILE = "src/components/RegistrationClient.tsx";

/** From the opening bracket at `from` to the one that closes it. */
const bracketed = (src: string, from: number): string => {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if ("{([".includes(src[i])) depth++;
    else if ("})]".includes(src[i]) && --depth === 0) return src.slice(from, i + 1);
  }
  return src.slice(from);
};
/** From `from` to the `,` or `;` or the bracket that ends the value. */
const valueAt = (src: string, from: number): string => {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if ("{([".includes(src[i])) depth++;
    else if ("})]".includes(src[i])) {
      if (depth === 0) return src.slice(from, i);
      depth--;
    } else if (depth === 0 && ",;".includes(src[i])) return src.slice(from, i);
  }
  return src.slice(from);
};
/** A call's arguments, split at its own commas. */
const argumentsOf = (inner: string): string[] => {
  const out: string[] = [];
  let at = 0;
  while (at < inner.length) {
    const one = valueAt(inner, at);
    out.push(one.trim());
    at += one.length + 1;
  }
  return out;
};

type Call = { args: string[]; at: number };
/** Every call of `name`: its arguments and where it starts. The definition (`const commitIndex = (`) is not a call. */
const callsOf = (src: string, name: string): Call[] =>
  [...src.matchAll(new RegExp(`(?<![\\w.$])${name}\\(`, "g"))].map((m) => ({
    args: argumentsOf(bracketed(src, m.index! + name.length).slice(1, -1)),
    at: m.index!,
  }));

/** What a call gives as seen: its fourth argument, and when that is a name, the value of the `const` of that name written just before. */
function seenText(src: string, call: Call): string {
  const shown = call.args[3] ?? "";
  const named = /^([A-Za-z_$][\w$]*)$/.exec(shown);
  if (!named) return shown;
  const before = src.slice(Math.max(0, call.at - 2000), call.at);
  const at = before.lastIndexOf(`const ${named[1]} = `);
  return at < 0 ? shown : `${shown}\n${valueAt(before, at + `const ${named[1]} = `.length)}`;
}

/** The names Entries gives a drawn row. */
const ROW = /^(p|row|entry|player)$/;
/** Each field read off a drawn row in `text`, once what a call works out (a ref's `.get(…)`, a helper) is set aside. */
function readOffTheRow(text: string): string[] {
  let plain = text;
  for (let i = 0; i < 6; i++) plain = plain.replace(/[\w$.]+\s*\([^()]*\)/g, "( )");
  return [
    ...new Set(
      [...plain.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\b(?!\s*\()/g)]
        .filter(([, who, field]) => field !== "current" && ROW.test(who))
        .map(([read]) => read),
    ),
  ];
}

describe("an entry's index, by the box or by its kind control, says what the row showed when the change began", () => {
  it("CONTROL: it finds a call, reads its fourth argument and the const it names, and tells a row's field from a ref's record", () => {
    const screen = stripComments(
      [
        "const shown = indexShown.current.get(e.target);",
        "if (shown) commitIndex(p, typed.value, \"18\", shown);",
        "commitIndex(p, p.handicap, kind, { figure: p.handicap, kind: p.handicapType === \"9\" ? \"9\" : \"18\" });",
        "const seen = indexShown.current.get(e.target) ?? { figure: p.handicap, kind: \"18\" };",
        "commitIndex(p, p.handicap, kind, seen);",
        "const commitIndex = (p: Row, value: number, kind: Kind, shown: Shown) => setPlayerIndex(p.id, {});",
      ].join("\n"),
    );
    const calls = callsOf(screen, "commitIndex");
    expect(calls.map((c) => c.args.length)).toEqual([4, 4, 4]);
    expect(calls.map((c) => readOffTheRow(seenText(screen, c)))).toEqual([[], ["p.handicap", "p.handicapType"], ["p.handicap"]]);
  });

  it("CONTROL: it reads the real calls, the index box's and the kind control's", () => {
    const src = readSource(FILE);
    const calls = callsOf(src, "commitIndex");
    expect(calls.length, "the calls of commitIndex on Entries").toBeGreaterThanOrEqual(2);
    expect(calls.every((c) => c.args.length === 4), "a call of commitIndex not read as four arguments").toBe(true);
    expect(calls.some((c) => c.args[2] === "kind"), "the kind control's call (its kind is the one chosen)").toBe(true);
  });

  it("what each call gives as seen reads nothing off the row as drawn at the press", () => {
    const src = readSource(FILE);
    const off = callsOf(src, "commitIndex").flatMap((c) =>
      readOffTheRow(seenText(src, c)).map((read) => `commitIndex(${c.args.join(", ")}) gives ${read} as seen`),
    );
    expect(
      off,
      "the row as drawn at the choice is not what it showed when the change began: a figure or a kind another screen saved arrives in it with any redraw, and is then sent as seen and written over",
    ).toEqual([]);
  });
});
