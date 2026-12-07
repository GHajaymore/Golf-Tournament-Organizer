import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LifecycleStepper } from "@/components/LifecycleStepper";
import { trackOfFacts } from "@/lib/domain/__tests__/track-fixtures";
import { facts, round } from "@/lib/domain/__tests__/tournament-facts-fixtures";
import { readSource } from "./source";

/**
 * B189, KEPT AS ITS OWN TEST (it was #1362's, which navigation slice S2 replaced because S2 rewrites the stepper it patched).
 *
 * On a phone the track is a bar of one segment a stop. At 320px a segment must be at least 24px wide (WCAG 2.5.8, the floor the
 * built-screen sweep holds at 320): groups WRAP and never squeeze, and each stop is given 30px (a 24px target and its gap). The
 * stylesheet says it, and the markup hands each group its stop count (`--n`) or the basis below is the default of one.
 * Read from the stylesheet and the markup; the browser measurement is `console-sweep.spec` (X1) at 320 and 393.
 */

const SHEET = readSource("src", "components", "lifecycle-stepper.css");
const narrow = SHEET.slice(SHEET.indexOf("@container (max-width: 859px)"));

describe("B189: no stop is under 24px wide at 320", () => {
  it("groups wrap, and each stop is given 30px", () => {
    expect(narrow).toMatch(/\.ls-track \{[^}]*flex-wrap:\s*wrap/);
    expect(narrow).toMatch(/\.ls-phase \{[^}]*flex:\s*var\(--n, 1\) 1 calc\(var\(--n, 1\) \* 30px\)/);
    expect(narrow).toMatch(/\.ls-stop \{\s*min-width:\s*24px/);
    expect(narrow).toMatch(/\.ls-stop-link \{\s*min-width:\s*24px/);
  });

  it("the track hands each group its stop count, for every group of an event with rounds", () => {
    const track = trackOfFacts(facts({ startOn: "2026-11-28", endOn: "2026-11-29", confirmed: 24, rounds: [round({ id: "r1", position: 0 }), round({ id: "r2", position: 1 })] }))!;
    const html = renderToStaticMarkup(<LifecycleStepper track={track} here="/dashboard" />);
    const groups = [...html.matchAll(/class="ls-phase"[^>]*style="[^"]*--n:(\d+)/g)].map((m) => Number(m[1]));
    expect(groups).toEqual(track.groups.map((g) => Math.max(1, g.steps.length)));
    expect(groups.length).toBe(3);
  });

  it("CONTROL: the check sees a stylesheet without the wrap", () => {
    expect(/\.ls-track \{[^}]*flex-wrap:\s*wrap/.test(narrow.replace("flex-wrap: wrap;", ""))).toBe(false);
  });
});
