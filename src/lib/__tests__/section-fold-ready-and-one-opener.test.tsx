import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { SectionFold } from "@/components/setup/SectionFold";
import { readSource } from "./source";

/**
 * B144. The fold is drawn open by the server and folds in a mount effect, so a browser test that reads or presses
 * its line first sees the server's "true" or loses the click. The line says `data-fold-ready` once the effect has
 * run, and `openFold` (e2e/console/index.ts) is the ONE opener that waits for it.
 */
describe("SectionFold says when it has settled", () => {
  it("draws no ready mark on the server, where no effect has run", () => {
    const html = renderToString(
      <SectionFold id="x" title="T" state="s" needsYou={false} openOnPhone={false}>
        <p>body</p>
      </SectionFold>,
    );
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain("data-fold-ready");
  });

  it("sets the mark only from state that the mount effect turns on", () => {
    const src = readSource("src", "components", "setup", "SectionFold.tsx");
    expect(src).toMatch(/data-fold-ready=\{ready \? "true" : undefined\}/);
    expect(src).toMatch(/useState\(false\)/);
    const effect = src.slice(src.indexOf("useEffect("));
    expect(effect.slice(0, effect.indexOf("[openOnPhone]"))).toMatch(/setReady\(true\)/);
    expect(src.match(/setReady\(/g)?.length).toBe(1);
  });
});

describe("one opener for a fold", () => {
  const files = readdirSync("e2e/console").filter((f) => f.endsWith(".ts") && f !== "index.ts");

  it("sees the console page objects (control)", () => {
    expect(files).toEqual(expect.arrayContaining(["prizes.ts", "rounds.ts", "members.ts", "clubSettings.ts"]));
  });

  it("no page object reads aria-expanded to decide a press; it goes through openFold", () => {
    const offenders = files.filter((f) => /getAttribute\(\s*["']aria-expanded["']\s*\)/.test(readSource("e2e", "console", f)));
    expect(offenders).toEqual([]);
  });

  it("the opener waits for the ready mark and retries by state", () => {
    const src = readSource("e2e", "console", "index.ts");
    expect(src).toMatch(/data-fold-ready/);
    expect(src).toMatch(/toPass\(/);
  });
});
