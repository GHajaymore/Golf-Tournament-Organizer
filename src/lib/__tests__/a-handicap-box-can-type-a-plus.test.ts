import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { GUEST_WORDS } from "../domain/guest-entry";

/**
 * A BOX FOR SOMEBODY'S HANDICAP OPENS A KEYBOARD WITH A "+" ON IT.
 *
 * A plus handicap is written "+2.4", and every reader in the app takes it that way
 * (`a-typed-figure-is-read-one-way.test.ts`). The iPhone's decimal keypad has the digits and a point
 * and nothing else, so eight boxes asked for a figure their own keypad could not type. Left without
 * its plus, +2.4 is 2.4: nearly five strokes the wrong way. Two boxes had already been given the text
 * keyboard for this reason, one screen at a time (found 2026-12-18).
 *
 * So: every `<input>` on a screen whose name, label, id or value says handicap or index is refused a
 * keypad of digits. An allowance or a share is a percent, never a plus, and keeps its digits.
 *
 * WHAT IT CANNOT SEE: a handicap box whose words say neither. The band that gives strokes to a player
 * with no index (`NeedsStrokesBand`) is one, and is right as it is: it takes 0 to 54 and refuses a
 * plus in words (`bandStrokes`).
 */

/** The opening tag at `at`, whole: a `>` inside a quoted attribute or a `{...}` does not end it. */
function tagAt(src: string, at: number): string {
  let depth = 0;
  let quoted = false;
  for (let i = at; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) quoted = c !== '"';
    else if (c === '"' && depth === 0) quoted = true;
    else if (c === "{") depth += 1;
    else if (c === "}") depth -= 1;
    else if (c === ">" && depth === 0) return src.slice(at, i + 1);
  }
  return src.slice(at);
}

/** An attribute's value as written, its quotes or braces included; "" where the tag has none. */
function attr(tag: string, name: string): string {
  const m = new RegExp(`\\s${name}=`).exec(tag);
  if (!m) return "";
  const from = m.index + m[0].length;
  if (tag[from] === '"') return tag.slice(from, tag.indexOf('"', from + 1) + 1);
  let depth = 0;
  for (let i = from; i < tag.length; i += 1) {
    if (tag[i] === "{") depth += 1;
    else if (tag[i] === "}" && --depth === 0) return tag.slice(from, i + 1);
  }
  return "";
}

/** What the box's `<label>` says, tied by `htmlFor` or wrapped round it; the guest screens' words are looked up. */
function labelOf(src: string, at: number, id: string): string {
  let label = "";
  const tied = id ? src.indexOf(`htmlFor=${id}`) : -1;
  if (tied >= 0) label += src.slice(tied, src.indexOf("</label>", tied));
  const open = src.lastIndexOf("<label", at);
  if (open >= 0 && !src.slice(open, at).includes("</label>")) label += src.slice(open, at);
  if (!src.includes("W = GUEST_WORDS")) return label;
  return label.replace(/\bW\.(\w+)/g, (as, key: string) => {
    const words = (GUEST_WORDS as Record<string, unknown>)[key];
    return typeof words === "string" ? words : as;
  });
}

const NAMED_BY = ["aria-label", "placeholder", "title", "id", "name", "value", "defaultValue", "what"];
const A_HANDICAP = /handicap|hcp|index/i;
/** A share of a handicap, and a hole's stroke index: digits, and never a plus. */
const NOT_A_PERSONS = /percent|stroke ?index/i;
const NOT_TYPED = /checkbox|radio|file|range|hidden/;

interface HandicapBox {
  words: string;
  digitsOnly: boolean;
}

function handicapBoxes(src: string): HandicapBox[] {
  const out: HandicapBox[] = [];
  for (const m of src.matchAll(/<(input|SelfSavingNumber)\b/g)) {
    const tag = tagAt(src, m.index);
    const type = attr(tag, "type");
    if (NOT_TYPED.test(type)) continue;
    const words = `${NAMED_BY.map((a) => attr(tag, a)).join(" ")} ${labelOf(src, m.index, attr(tag, "id"))}`.replace(/\s+/g, " ");
    if (!A_HANDICAP.test(words) || NOT_A_PERSONS.test(words)) continue;
    // `SelfSavingNumber` is a number box whatever it is handed.
    const digitsOnly = m[1] !== "input" || /number|tel/.test(type) || /numeric|decimal|tel/.test(attr(tag, "inputMode"));
    out.push({ words: words.trim().slice(0, 120), digitsOnly });
  }
  return out;
}

function screens(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== "__tests__") screens(rel, out);
    } else if (/\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name)) out.push(rel);
  }
  return out;
}

/** Where a handicap is typed, and how many such boxes the screen's source holds. */
const KNOWN: [string, number][] = [
  ["src/components/CasualRoundPanel.tsx", 1],
  ["src/components/GuestEntryForm.tsx", 1],
  ["src/components/GuestEntryStaff.tsx", 1],
  ["src/components/NewMatchForm.tsx", 1],
  ["src/components/RegisterClient.tsx", 1],
  ["src/components/RegistrationClient.tsx", 2],
  ["src/components/ReplacePlayer.tsx", 1],
  ["src/components/RosterClient.tsx", 1],
  // The figure, and the reason beside it, whose id says "hcp" too.
  ["src/components/RoundHandicaps.tsx", 2],
];

describe("a handicap box can type a plus", () => {
  it("CONTROL: the sweep finds every box a handicap is typed in today", () => {
    for (const [file, boxes] of KNOWN) {
      expect(handicapBoxes(readSource(file)).length, `${file}: the sweep no longer sees its handicap box`).toBeGreaterThanOrEqual(boxes);
    }
  });

  it("CONTROL: it refuses a digits-only keypad, however the box is named and however it is written", () => {
    const REFUSED = [
      '<input inputMode="decimal" aria-label={`Handicap for ${p.name}`} />',
      '<input\n  onChange={(e) => set(e.target.value)}\n  aria-label={`${p.name}\'s handicap`}\n  inputMode="numeric"\n/>',
      '<label htmlFor={`${id}-a`}>Handicap index</label><input id={`${id}-a`} inputMode="decimal" value={typed} />',
      '<label style={{ gap: 4 }}>\n  Index\n  <input onChange={(e) => set(e.target.value)} inputMode="decimal" />\n</label>',
      '<input inputMode="decimal" value={guestIndex} />',
      '<input type="number" id="zz-hcp" />',
      '<input inputMode={plus ? "text" : "decimal"} aria-label="Handicap" />',
      '<SelfSavingNumber what="Handicap" value={h} />',
      'const W = GUEST_WORDS; <label htmlFor={`f-${r}`}>{W.figureBoxLabel}</label><input id={`f-${r}`} inputMode="decimal" />',
    ];
    for (const src of REFUSED) expect(handicapBoxes(src).map((b) => b.digitsOnly), src).toEqual([true]);
  });

  it("CONTROL: and leaves the rest alone", () => {
    expect(handicapBoxes('<input inputMode="text" aria-label="Handicap" />').map((b) => b.digitsOnly)).toEqual([false]);
    for (const src of [
      '<input inputMode="numeric" aria-label="Handicap allowance percent" />',
      '<input inputMode="numeric" aria-label="Stroke index, hole 7" />',
      '<input inputMode="decimal" aria-label="Stake per player" />',
      '<input type="radio" aria-label="Handicap divisions" />',
      // A label that closed before this box began is another box's.
      '<label>Handicap <select /></label><input inputMode="decimal" id="stake" />',
    ]) {
      expect(handicapBoxes(src), src).toEqual([]);
    }
  });

  it("no screen asks for a handicap on a keypad with no plus", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = [...screens("src/components"), ...screens("src/app")];
    for (const [file] of KNOWN) expect(files).toContain(file);
    const refused = files.flatMap((f) => handicapBoxes(readSource(f)).filter((b) => b.digitsOnly).map((b) => `${f}: ${b.words}`));
    expect(refused, 'give it inputMode="text": the decimal keypad has no "+"').toEqual([]);
  });
});
