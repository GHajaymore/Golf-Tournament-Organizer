import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A REFUSAL IS BROUGHT INTO VIEW ONCE, NOT ON EVERY KEYSTROKE (2026-10-21).
 *
 * Eight refusals were made to scroll themselves into view with an inline ref,
 * `ref={(el) => el?.scrollIntoView(...)}`. An inline ref is a new function on
 * every render and React calls it again each time, so while a refusal stayed
 * up, any keystroke on the screen pulled the page back to it — somebody who had
 * scrolled away to correct the field it named was dragged back as they typed.
 * `bringIntoView` (src/lib/bring-into-view.ts) is one function with one
 * identity: called when the refusal appears, and not again.
 *
 * So: no inline ref anywhere in src may call scrollIntoView.
 */
const ROOT = "src";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : files(p);
    return /\.(tsx|ts)$/.test(name) ? [p] : [];
  });
}

/** Lines where a ref is written as an inline function that scrolls. */
function inlineScrollRefs(src: string): string[] {
  return src
    .split("\n")
    .filter((line) => line.includes("ref={(") && line.includes("scrollIntoView"))
    .map((line) => line.trim());
}

/**
 * Refusals drawn by hand and left where they fall: an element given to `role="alert"`, to `.form-error` or to `{error && …}` that does
 * not carry `ref={bringIntoView}`. `<RefusalLine>` (src/components/RefusalLine.tsx) is never one: it is announced and brought into view.
 */
function refusalsLeftWhereTheyFall(src: string): string[] {
  const left: string[] = [];
  for (const m of src.matchAll(/(\{\s*error\s*&&[\s(]*)?<(?:p|div|span)\b/g)) {
    // The end of the opening tag: the first ">" outside any {…}, so an arrow function inside an attribute does not end it.
    let end = m.index + m[0].length;
    for (let depth = 0; end < src.length && !(src[end] === ">" && depth === 0); end += 1) {
      if (src[end] === "{") depth += 1;
      if (src[end] === "}") depth -= 1;
    }
    const tag = src.slice(m.index, end + 1).replace(/\s+/g, " ");
    const refusal = Boolean(m[1]) || /role="alert"|\bform-error\b/.test(tag);
    if (refusal && !tag.includes("ref={bringIntoView}")) left.push(tag);
  }
  return left;
}

describe("a refusal is brought into view by the one stable function", () => {
  const all = files(ROOT);

  it("finds the source", () => {
    expect(all.length).toBeGreaterThan(300);
  });

  it("no inline ref in src calls scrollIntoView", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const bad = all.flatMap((f) => inlineScrollRefs(readSource(f)).map((l) => `${f}: ${l}`));
    expect(bad, bad.join("\n")).toEqual([]);
  });

  it("the refusals that were fixed use it", () => {
    for (const f of [
      "src/components/BracketFlights.tsx",
      "src/components/FlightBoard.tsx",
      "src/components/LoginPanel.tsx",
      "src/components/MatchKeeper.tsx",
      "src/components/PlayCardStep.tsx",
      "src/components/RoundAllowance.tsx",
      "src/components/RoundClosedControl.tsx",
      "src/components/RoundTeamScoring.tsx",
      "src/components/SkinsPotClient.tsx",
      "src/components/TeeEditor.tsx",
      "src/components/VenuePrompt.tsx",
    ]) {
      expect(readSource(f), `${f} no longer brings its refusal into view`).toContain("ref={bringIntoView}");
    }
  });

  it("the retired hook is gone: bringIntoView itself keeps a refusal in view (B177-b)", () => {
    const bad = all.filter((f) => readSource(f).includes("useKeptInView"));
    expect(bad, bad.join("\n")).toEqual([]);
  });

  it("a role=alert element on one line with a ref carries the one function (named exceptions with reasons)", () => {
    // RemoveWarning's cost panel shares removeWarningRef with a non-refusal panel that use-round-ctx scrolls by an effect.
    const EXCEPTIONS = ["components/rounds/RemoveWarning.tsx"];
    const bad = all
      .filter((f) => !EXCEPTIONS.some((e) => f.split("\\").join("/").endsWith(e)))
      .flatMap((f) =>
        readSource(f)
          .split("\n")
          .filter((l) => l.includes('role="alert"') && /\bref=\{/.test(l) && !l.includes("ref={bringIntoView}"))
          .map((l) => `${f}: ${l.trim()}`),
      );
    expect(bad, bad.join("\n")).toEqual([]);
  });

  it("the screens that answered off the screen draw every refusal with RefusalLine (19 Dec 2026)", () => {
    for (const f of ["launch/LaunchConfirm", "SeriesClient", "RosterClient", "OrganizationAccess"]) {
      const src = readSource(`src/components/${f}.tsx`);
      expect(src, `${f} draws no RefusalLine`).toContain("<RefusalLine");
      expect(refusalsLeftWhereTheyFall(src), `${f}: use <RefusalLine>, beside what was pressed`).toEqual([]);
    }
  });

  it("no more refusals are left where they fall than there were on 19 Dec 2026", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    // A ceiling that only comes down. Over it? Draw the new one with <RefusalLine>, beside the button it answers for; do not raise this.
    const left = all.flatMap((f) => refusalsLeftWhereTheyFall(readSource(f)).map((tag) => `${f}: ${tag}`));
    expect(left.length, left.join("\n")).toBeLessThanOrEqual(155);
    // The sweep reads the tree: at nought it would be finding nothing.
    expect(left.length).toBeGreaterThan(0);
  });

  it("on a phone a refusal brought into view stops below the bar that stays put at the top (19 Dec 2026)", () => {
    const css = readSource("src/app/globals.css");
    const at = css.indexOf('html:has(.m-topbar) [role="alert"] {');
    expect(at, "nothing keeps a refusal clear of the phone's top bar").toBeGreaterThan(-1);
    expect(css.slice(at, css.indexOf("}", at))).toMatch(/scroll-margin-top: max\(0px, calc\(78px \+ env\(safe-area-inset-top, 0px\) - var\(--console-sticky-top, 0px\)\)\);/);
  });

  it("control: a refusal drawn by hand is found, and one brought into view is not", () => {
    expect(refusalsLeftWhereTheyFall('{error && <p className="form-error">{error}</p>}')).toHaveLength(1);
    expect(refusalsLeftWhereTheyFall("{error && (\n  <p style={{ margin: 0 }}>{error}</p>\n)}")).toHaveLength(1);
    expect(refusalsLeftWhereTheyFall('<p onClick={() => go()} role="alert">{words}</p>')).toHaveLength(1);
    expect(refusalsLeftWhereTheyFall('<p role="alert" ref={bringIntoView}>{words}</p>')).toHaveLength(0);
    expect(refusalsLeftWhereTheyFall("<RefusalLine words={words} />")).toHaveLength(0);
  });

  it("control: the line that shipped is caught, and the stable ref is not", () => {
    const shipped = '<p role="alert" ref={(el) => el?.scrollIntoView({ block: "nearest" })}>';
    expect(inlineScrollRefs(shipped)).toHaveLength(1);
    expect(inlineScrollRefs('<p role="alert" ref={bringIntoView}>')).toHaveLength(0);
  });
});
