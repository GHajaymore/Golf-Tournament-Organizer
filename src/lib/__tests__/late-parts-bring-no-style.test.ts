import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { askedLaterBy, broughtBy, fileOf, lateCalls, lateStyles, type Tree } from "./late-parts";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A PART LOADED LATE BRINGS NO STYLE SHEET OF ITS OWN (26 Dec 2026).
 *
 * A screen whose server render failed is drawn in the browser. A style sheet that comes only with a part loaded by `dynamic()` or
 * `lazy()` makes React wait for that sheet before it shows anything, and if the sheet's link is swept away meanwhile the wait lasts a
 * minute: the page is white, with no message and no way back. Measured: 50 of 1,200 failed dashboards with the files coming out of
 * step, all 50 waiting on the lifecycle stepper's sheet. So the module that LOADS the part imports the sheet, and it comes with the
 * page. Why, at length: `docs/claude/design.md`, "A part loaded late brings no style sheet".
 *
 * Held to source, through everything the part imports. What it cannot see: a sheet inside a package.
 */
const SRC: Tree = (() => {
  const files = new Map<string, string>();
  const walk = (dir: string) => {
    for (const e of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
      const at = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== "__tests__") walk(at);
      } else if (/\.tsx?$/.test(e.name)) files.set(at, readSource(at));
    }
  };
  walk("src");
  return files;
})();

/** The three sheets that came late, and the module that brings each now. */
const COMES_WITH_THE_PAGE = [
  { sheet: "src/components/lifecycle-stepper.css", loader: "src/components/LifecycleStepperLazy.tsx", part: "src/components/LifecycleStepper.tsx" },
  { sheet: "src/components/shell/shell.css", loader: "src/components/shell/ConsoleFrameLazy.tsx", part: "src/components/shell/ConsoleFrame.tsx" },
  { sheet: "src/components/shell/phone.css", loader: "src/components/shell/PhoneFrameLazy.tsx", part: "src/components/shell/PhoneBar.tsx" },
];

const importersOf = (target: string) => [...SRC].filter(([file, text]) => broughtBy(text).some((spec) => fileOf(file, spec, SRC) === target)).map(([file]) => file);

describe("a part loaded late brings no style sheet of its own", () => {
  it("no late part leads to a style sheet, through anything it imports", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const faults = lateStyles(SRC).map(({ loader, asks, way }) => `${loader} loads "${asks}" late, and its style comes late with it (${way.join(" → ")}): import the sheet in ${loader} and not in the part`);
    expect(faults).toEqual([]);
  });

  it("every dynamic() and lazy() names its part inside the call, so none is passed over", () => {
    const calls = [...SRC].flatMap(([file, text]) => lateCalls(text).map((call) => ({ file, call })));
    expect(calls.length, "CONTROL: the late parts were found").toBeGreaterThanOrEqual(20);
    expect(calls.map((c) => c.file), "CONTROL").toContain("src/components/entry/lazy.tsx");
    expect(calls.filter(({ call }) => askedLaterBy(call).length === 0).map(({ file, call }) => `${file}: ${call.slice(0, 120)}`)).toEqual([]);
    // Under another name the calls above would not be found.
    const renamed = [...SRC].filter(([, text]) => /\blazy\s+as\b/.test(text) || (/from\s*["']next\/dynamic["']/.test(text) && !/import\s+dynamic\s+from\s*["']next\/dynamic["']/.test(text)));
    expect(renamed.map(([file]) => file)).toEqual([]);
  });

  it("CONTROL: the walk is the whole of src, and a late part leads somewhere", () => {
    expect(SRC.size).toBeGreaterThan(900);
    const asked = [...SRC].flatMap(([file, text]) => askedLaterBy(text).map((spec) => fileOf(file, spec, SRC)));
    for (const { part } of COMES_WITH_THE_PAGE) expect(asked, `${part} is no longer loaded late`).toContain(part);
    // Every specifier inside the app is a file: one that resolved to nothing would end the walk without a word.
    const lost = [...SRC].flatMap(([file, text]) => [...broughtBy(text), ...askedLaterBy(text)].filter((s) => /^(?:@\/|\.)/.test(s) && !/\.(?:json|mjs)$/.test(s) && fileOf(file, s, SRC) === null).map((s) => `${file}: ${s}`));
    expect(lost).toEqual([]);
    // And the sheets of parts that are NOT late are there to be found.
    expect(importersOf("src/components/room/room.css")).toContain("src/components/event/EventDetails.tsx");
  });

  it("CONTROL: a planted late sheet is found, near and far, and an honest part is let by", () => {
    const loader = (part: string) => `"use client";\nimport dynamic from "next/dynamic";\nconst P = dynamic(() => orNeedsSignal(() => import("${part}").then((m) => m.P)));`;
    const planted = (files: Record<string, string>) => lateStyles(new Map(Object.entries(files))).map((f) => f.way);
    expect(planted({ "src/a.tsx": loader("./p"), "src/p.tsx": 'import "./p.css";\nexport const P = 1;' }), "near").toEqual([["src/p.tsx", "src/p.css"]]);
    // Far: two files on, one of them only handing a name on, one by the short path.
    expect(
      planted({
        "src/a.tsx": loader("@/kit/p"),
        "src/kit/p.tsx": 'import { useState } from "react";\nimport { type A, R } from "./room";\nexport const P = R;',
        "src/kit/room/index.ts": 'export { R } from "@/kit/card";',
        "src/kit/card.tsx": 'import styles from "./card.module.css";\nexport const R = styles;',
      }),
      "far",
    ).toEqual([["src/kit/p.tsx", "src/kit/room/index.ts", "src/kit/card.tsx", "src/kit/card.module.css"]]);
    expect(planted({ "src/a.tsx": 'const P = lazy(() => import("./p"));', "src/p.tsx": 'import "./p.css";' }), "React's own lazy").toHaveLength(1);
    // The cure: the loader brings the sheet. A type is no import, and a server's file is sent to nobody.
    expect(planted({ "src/a.tsx": `import "./p.css";\n${loader("./p")}`, "src/p.tsx": "export const P = 1;" })).toEqual([]);
    expect(planted({ "src/a.tsx": loader("./p"), "src/p.tsx": 'import type { T } from "./t";\nimport { type U } from "./t";\nexport type { T } from "./t";', "src/t.tsx": 'import "./t.css";' })).toEqual([]);
    expect(planted({ "src/a.tsx": loader("./p"), "src/p.tsx": 'import { go } from "./go";', "src/go.ts": '"use server";\nimport "./t";', "src/t.tsx": 'import "./t.css";' })).toEqual([]);
    // A call that names no part is a call nobody has followed.
    expect(lateCalls("const load = () => import('./p');\nconst P = dynamic(load, { ssr: false });")).toEqual(["dynamic(load, { ssr: false })"]);
  });
});

/**
 * A ROOM IS NEVER DRAWN WITHOUT ITS SHEETS. Home loads the create form late, and the form is a room, so the room's sheets are imported
 * by whatever draws a room for a page and not by `RoomCard` (26 Dec 2026, when the late create met the rule above). What that gives up is
 * a sheet nobody can forget, so it is held here: every page that leads to one of these parts, at once or late, has the sheets at once.
 */
const DRAWN_WITH = [
  { part: "src/components/room/RoomCard.tsx", sheets: ["src/components/card/card.css", "src/components/room/room.css"] },
  // Home's card is the kit's band, facts and totals, and its Dock is the room's (27 Dec 2026). Its own rules it sends itself (`home-sheet.ts`).
  { part: "src/components/home/HomeCard.tsx", sheets: ["src/components/card/card.css", "src/components/room/room.css"] },
  { part: "src/components/create/CreateEvent.tsx", sheets: ["src/components/create/create.css"] },
];

/** All a file leads to, by its imports; with `late`, by what it asks for while it runs as well. */
function reached(tree: Tree, entry: string, late: boolean): Set<string> {
  const seen = new Set([entry]);
  for (const file of seen) {
    const source = tree.get(file) ?? "";
    for (const spec of [...broughtBy(source), ...(late ? askedLaterBy(source) : [])]) {
      const to = fileOf(file, spec, tree);
      if (to !== null) seen.add(to);
    }
  }
  return seen;
}

const undressed = (tree: Tree, page: string) => {
  const [ever, atOnce] = [reached(tree, page, true), reached(tree, page, false)];
  return DRAWN_WITH.filter(({ part }) => ever.has(part)).flatMap(({ part, sheets }) => sheets.filter((s) => !atOnce.has(s)).map((s) => `${page} draws ${part} without ${s}`));
};

describe("a page that draws a room has the room's sheets with it", () => {
  const PAGES = [...SRC.keys()].filter((f) => /^src\/app\/.*\/page\.tsx$/.test(f));

  it("every page that leads to a room or to the create, at once or late, imports their sheets at once", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const rooms = PAGES.filter((p) => reached(SRC, p, true).has("src/components/room/RoomCard.tsx"));
    for (const p of ["src/app/(app)/dashboard/page.tsx", "src/app/(app)/event/page.tsx", "src/app/(app)/stages/page.tsx", "src/app/choose/page.tsx"]) expect(rooms, "CONTROL: the walk finds the rooms").toContain(p);
    expect(rooms.flatMap((p) => undressed(SRC, p))).toEqual([]);
  });

  it("CONTROL: a page that forgets a sheet is named", () => {
    const [room, ...sheets] = ["src/components/room/RoomCard.tsx", ...DRAWN_WITH[0].sheets];
    const tree = (lines: string[]): Tree => new Map([[room, "export const RoomCard = 1;"], ["src/app/x/page.tsx", ['import { RoomCard } from "@/components/room/RoomCard";', ...lines].join("\n")]]);
    expect(undressed(tree(sheets.map((s) => `import "@/${s.slice(4)}";`)), "src/app/x/page.tsx")).toEqual([]);
    expect(undressed(tree(['import "@/components/card/card.css";']), "src/app/x/page.tsx")).toEqual([`src/app/x/page.tsx draws ${room} without src/components/room/room.css`]);
  });
});

describe("the console's three sheets come with every console page", () => {
  it.each(COMES_WITH_THE_PAGE)("$sheet is imported by the module that loads its part, and by nothing else", ({ sheet, loader }) => {
    // Without this a part whose sheet nobody imports would pass everything above, and be drawn with no style at all.
    expect(importersOf(sheet)).toEqual([loader]);
  });

  it("only the console's layout brings them, so no player's page and no public one is sent them", () => {
    for (const { loader } of COMES_WITH_THE_PAGE) expect(importersOf(loader)).toEqual(["src/app/(app)/layout.tsx"]);
  });

  /**
   * They are on screens that draw no frame now, so a name of theirs used by another component would dress it. The sign-up poster had
   * three of the phone frame's: on a phone its link would have spread over whatever it stands in.
   */
  it("their class names are nobody else's", () => {
    const OWN = /^src\/components\/(?:LifecycleStepper\.tsx|next\/NowPress\.tsx|shell\/)/;
    const names = new Set(COMES_WITH_THE_PAGE.flatMap(({ sheet }) => [...readSource(sheet).matchAll(/\.((?:ls|sh|sp)-[a-z-]+)/g)].map((m) => m[1])));
    expect(names.size, "CONTROL: the sheets were read").toBeGreaterThan(80);
    // A name after a dot is a question about the frame (`:has(.sp-foot)`), not a thing dressed in it.
    const used = (text: string) => [...text.matchAll(/(?<![\w.-])(?:ls|sh|sp)-[a-z-]+/g)].map((m) => m[0]).filter((n) => names.has(n));
    expect(used(SRC.get("src/components/shell/PhoneFoot.tsx") ?? ""), "CONTROL: the foot uses its own").toContain("sp-foot");
    expect(used('<a className="btn sp-link">')).toEqual(["sp-link"]);
    expect([...SRC].filter(([file]) => !OWN.test(file)).flatMap(([file, text]) => [...new Set(used(text))].map((n) => `${file}: ${n}`))).toEqual([]);
  });
});
