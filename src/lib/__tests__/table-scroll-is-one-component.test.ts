import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { TableScroll } from "@/components/TableScroll";
import { readSource } from "./source";

/**
 * B187: a table that scrolls sideways is a scrollable region, and axe refuses one a
 * keyboard cannot reach (`scrollable-region-focusable`, serious). ONE component,
 * `TableScroll`, is a focusable, named region; this sweep refuses the raw class
 * anywhere else, so a table written tomorrow cannot be the one nobody can scroll.
 */

const SRC = join(process.cwd(), "src");
const OWNER = "src/components/TableScroll.tsx";

/**
 * Files another open PR holds while this one is built (#1358). Each is moved to
 * `TableScroll` when that PR merges and its line leaves this list; a line that no
 * longer matches anything fails below, so the list can only shrink.
 */
const HELD_BY_OTHER_PRS = ["src/components/RegistrationClient.tsx", "src/components/RosterClient.tsx"];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "node_modules" || name === ".next") continue;
      sourceFiles(p, out);
    } else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const RAW = /["'`\s]table-scroll["'`\s]/;

function rawUsers(): string[] {
  return sourceFiles(SRC)
    .map((p) => relative(process.cwd(), p).replace(/\\/g, "/"))
    .filter((rel) => rel !== OWNER && !rel.endsWith("table-scroll-is-one-component.test.ts"))
    .filter((rel) => RAW.test(readSource(rel)));
}

describe("a sideways-scrolling table is wrapped by TableScroll only", () => {
  it("no file outside the component writes the raw class", () => {
    expect(rawUsers().filter((f) => !HELD_BY_OTHER_PRS.includes(f))).toEqual([]);
  });

  it("the held list holds only files that still need moving", () => {
    expect(HELD_BY_OTHER_PRS.filter((f) => !rawUsers().includes(f))).toEqual([]);
  });

  it("CONTROL: the pattern sees a raw use", () => {
    expect(RAW.test(`<div className="table-scroll">`)).toBe(true);
    expect(RAW.test(`<div className={\`table-scroll prize-wide\`}>`)).toBe(true);
    expect(RAW.test(`<TableScroll label="x">`)).toBe(false);
  });

  it("the component is a focusable, named region", () => {
    const html = renderToStaticMarkup(createElement(TableScroll, { label: "Tier mix", children: "x" }));
    expect(html).toContain('class="table-scroll"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Tier mix"');
  });

  it("the focus ring is drawn from a theme token, never a colour", () => {
    const css = readSource("src/app/globals.css");
    const rule = /\.table-scroll:focus-visible\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(rule).toMatch(/outline:\s*2px solid var\(--color-accent\)/);
    expect(rule).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
  });
});
