import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * EVERY `next/dynamic` IN THE APP GOES THROUGH LAZYPANEL. A bare `dynamic(() => import(...))` throws to the root error boundary
 * when its chunk cannot be fetched (no signal; a tab left open across a deploy) and shows nothing while a slow chunk arrives, so a
 * press is a crashed screen or a dead button. `orNeedsSignal` says in words that it needs a connection and retries; `PanelLoading`
 * fills the wait (src/components/LazyPanel.tsx; found on the shell's Launch, R10b).
 *
 * THE OTHER RIGHT WAY, for a SCREEN rather than a panel: `untilItComes` (src/lib/until-it-comes.ts, S5). A notice in a score card's
 * place would take the card off the phone, so it asks again until the file comes, and never throws. Only for a part the server
 * draws, so there is always something on screen while it does: the files named in KEEPS_ASKING (the score-entry page's rare paths, `entry/lazy.tsx`, are drawn by the server too).
 * `KeptRoundCards` is there for the same reason the other way round: its list stands ABOVE the card, which is on the screen already.
 */
function files(dir = "src", out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (e === "__tests__" || e === "node_modules") continue;
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(e)) out.push(p.split("\\").join("/"));
  }
  return out;
}

/** The faults in one source: each `dynamic(` call that does not wrap its import in `orNeedsSignal` and give `PanelLoading`. */
/** The screens the server draws, which may keep asking (`untilItComes`). A part opened by a press says it needs signal. */
const KEEPS_ASKING = ["src/components/PlayClient.tsx", "src/components/PlayCardStep.tsx", "src/components/entry/lazy.tsx", "src/components/boards/lazy.tsx", "src/components/KeptRoundCards.tsx"];

function bareDynamicCalls(src: string, file = ""): string[] {
  if (!/from\s+["']next\/dynamic["']/.test(src)) return [];
  const bad: string[] = [];
  for (const m of src.matchAll(/\bdynamic\(/g)) {
    const call = src.slice(m.index!, m.index! + 400);
    const end = call.search(/\n\}\);|\}\);\n/);
    const body = end < 0 ? call : call.slice(0, end);
    // A failed chunk must say it needs signal. A panel NOT rendered on the server (`ssr: false`) is blank while its chunk comes, so it
    // must also fill the wait; one that is server-rendered (B180's lazy stepper) has its first paint already.
    const blankWhileLoading = /ssr:\s*false/.test(body);
    const keepsAsking = /untilItComes\(/.test(body) && !blankWhileLoading && KEEPS_ASKING.includes(file);
    if (!(/orNeedsSignal\(/.test(body) || keepsAsking) || (blankWhileLoading && !/PanelLoading/.test(body))) bad.push(body.split("\n")[0]);
  }
  return bad;
}

describe("every next/dynamic goes through LazyPanel", () => {
  const all = files().filter((f) => f !== "src/components/LazyPanel.tsx");
  const users = all.filter((f) => /from\s+["']next\/dynamic["']/.test(readSource(f)));
  const entryLazyUsers = all.filter((f) => /["'][^"']*entry\/lazy["']/.test(readSource(f))).sort();

  it("entry/lazy keeps asking, so only the score-entry page and its casual screen (both drawn by the server) take parts from it", () => {
    expect(entryLazyUsers).toEqual(["src/app/(app)/entry/page.tsx", "src/components/CasualRoundScreen.tsx"]);
    for (const f of entryLazyUsers) expect(readSource(f), f).not.toMatch(/^\s*["']use client["']/);
  });

  it("boards/lazy keeps asking too: only the week's board takes from it, and the server draws that", () => {
    expect(all.filter((f) => /["'](?:\.|[^"']*boards)\/lazy["']/.test(readSource(f)))).toEqual(["src/components/boards/WeekView.tsx"]);
    expect(readSource("src/components/boards/WeekView.tsx")).not.toMatch(/^\s*["']use client["']/);
  });

  it("CONTROL: the sweep finds the dynamic users it must (Launch, score entry's panels)", () => {
    expect(users).toContain("src/components/EntryModes.tsx");
  });

  it("the shell's dialog is fetched through orNeedsSignal, whatever it is fetched with", () => {
    const src = readSource("src", "components", "next", "NowPress.tsx");
    expect(src).toMatch(/orNeedsSignal\(\(\) => import\("\.\.\/launch\/LaunchConfirm"\)/);
    expect(src).toMatch(/PanelLoading/);
  });

  it("holds no bare dynamic import", () => {
    const faults = users.flatMap((f) => bareDynamicCalls(readSource(f), f).map((c) => `${f}: ${c}`));
    expect(faults).toEqual([]);
  });

  it("CONTROL: a bare import is caught, and the LazyPanel form is not", () => {
    const bare = `import dynamic from "next/dynamic";\nconst X = dynamic(() => import("./X").then((m) => m.X), { ssr: false });\n`;
    expect(bareDynamicCalls(bare)).toHaveLength(1);
    const good = `import dynamic from "next/dynamic";\nconst X = dynamic(() => orNeedsSignal(() => import("./X").then((m) => m.X)), {\n  ssr: false,\n  loading: () => <PanelLoading />,\n});\n`;
    expect(bareDynamicCalls(good)).toEqual([]);
    // Server-rendered (no ssr: false): the signal notice is the guarantee, the loading fill is not owed (B180's lazy stepper).
    const rendered = `import dynamic from "next/dynamic";\nconst X = dynamic(() => orNeedsSignal(() => import("./X").then((m) => m.X)));\n`;
    expect(bareDynamicCalls(rendered)).toEqual([]);
    // …and a client-only one with no fill is still a fault.
    expect(bareDynamicCalls(rendered.replace("m.X)));", `m.X)), { ssr: false });`))).toHaveLength(1);
    // A screen the server draws may keep asking instead; one that is blank meanwhile may not.
    const screen = rendered.replace("orNeedsSignal(", "untilItComes(");
    expect(bareDynamicCalls(screen, "src/components/PlayClient.tsx")).toEqual([]);
    expect(bareDynamicCalls(screen, "src/components/EntryModes.tsx"), "a console part may not keep asking in silence").toHaveLength(1);
    expect(bareDynamicCalls(screen.replace("m.X)));", `m.X)), { ssr: false });`), "src/components/PlayClient.tsx")).toHaveLength(1);
  });
});
