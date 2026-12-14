import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { navForRole } from "../nav";
import { lifecycleNav } from "../nav-lifecycle";
import { framePaths, shellNav, type ShellState } from "../nav-shell";
import { SCREEN_KEYS } from "../domain/console-merges";
import { STATE_WORD } from "../domain/lifecycle-words";
import type { LifecycleTrack } from "../domain/lifecycle-track";
import type { TournamentFacts } from "../domain/tournament-status";
import { trackOfFacts } from "../domain/__tests__/track-fixtures";
import { FAMILY_FIXTURES, completed, launched } from "../domain/__tests__/tournament-facts-fixtures";
import { DOCKED_ROOMS } from "../shell-here";
import { WHOLE_TREE_SWEEP_TIMEOUT, readSource, stripComments } from "./source";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/stages", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/actions/auth", () => ({ signOutAction: async () => undefined, setPreviewAction: async () => undefined }));
vi.mock("@/lib/push-client", () => ({ releaseThisDevicesPush: async () => null }));

const { ConsoleFrame } = await import("@/components/shell/ConsoleFrame");
const { StopMark } = await import("@/components/shell/StopMark");

/**
 * WHAT THE DESKTOP FRAME DRAWS (RD-15). Every event and club here is invented.
 *
 *   one bar, one rail, one place for notices, and on any other address the sidebar it was handed
 *   said once: the phase, the count and the Now are each on the page one time
 *   a state is a shape and a word, never a colour
 */

const medal = (o: Partial<TournamentFacts> = {}): TournamentFacts => ({ ...FAMILY_FIXTURES.stroke(), startOn: "2026-11-28", endOn: "2026-11-29", ...o });
const press = { mayPress: true, archived: null, homeShown: true, publish: null, previewMode: null };

function draw(track: LifecycleTrack, here: string, over: { canSwitch?: boolean; name?: string } = {}): string {
  const flat = navForRole("admin", undefined, { hasTeamRound: true, isPlayerToo: true });
  const nav = shellNav(lifecycleNav(flat, track, { merges: new Set(SCREEN_KEYS), role: "admin" }), track, flat);
  return renderToStaticMarkup(
    <ConsoleFrame
      here={here}
      paths={framePaths(new Set(SCREEN_KEYS))}
      old={<aside>the old sidebar</aside>}
      bar={{ brand: { name: "Quillstone Links", logoUrl: "" }, club: nav.club, help: nav.help, account: { rows: nav.menu, name: "Wren Halloway", initials: "WH", role: "admin", viewRole: "admin", organizer: "organizer" } }}
      rail={{ event: { name: over.name ?? "Quillstone Autumn Medal", dates: "28 to 29 November" }, canSwitch: over.canSwitch ?? true, nav, track, press }}
    />,
  );
}
/** A page's words, without its tags. */
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
const times = (html: string, text: string) => words(html).split(text).length - 1;

const setUp = trackOfFacts(medal())!;
const live = trackOfFacts(launched(medal()))!;
const done = trackOfFacts(completed(medal()))!;

describe("one bar and one rail, on a new-look room only", () => {
  it("a room still in the old look is handed back its sidebar, untouched", () => {
    expect(draw(setUp, "/print")).toBe("<aside>the old sidebar</aside>");
    const html = draw(setUp, "/registration");
    expect(html).not.toContain("the old sidebar");
    expect(html.match(/<header/g)).toHaveLength(1);
    expect(html.match(/<aside/g)).toHaveLength(1);
    // Both are the console's sidebar to the phone and to paper, which hide it (`globals.css`).
    expect(html.match(/class="app-sidebar no-print sh-frame/g)).toHaveLength(2);
  });

  it("one room is marked as here, and it is this one", () => {
    const html = draw(setUp, "/registration");
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*>Entries<\/a>/);
    expect(draw(setUp, "/tournaments").match(/aria-current="page"/g)).toHaveLength(1);
  });

  it("a row's link is its name alone, and its state is its description", () => {
    const html = draw(setUp, "/registration");
    for (const id of [...html.matchAll(/aria-describedby="([^"]+)"/g)].map((m) => m[1])) expect(html.split(`id="${id}"`), id).toHaveLength(2);
    expect(html).toMatch(/>Event details<\/a><span id="[^"]+" class="sh-says"><span class="sh-word">/);
  });
});

describe("said once", () => {
  const rooms = ["/registration", "/entry", "/stages"];
  it("the phase, the count and the event's name are each in the frame one time", () => {
    for (const track of [setUp, live, done]) {
      for (const here of rooms) {
        const html = draw(track, here);
        expect(times(html, track.countWords), `${here}: the count`).toBe(1);
        expect(times(html, "Quillstone Autumn Medal"), `${here}: the event`).toBe(1);
        expect(html.match(/class="sh-phase"/g), `${here}: the phase`).toHaveLength(1);
        expect(html.match(/aria-label="Where this tournament is"/g), here).toHaveLength(1);
      }
    }
  });

  it("the Now's line is in the Now block and is not repeated on its row", () => {
    for (const track of [setUp, live]) {
      const html = draw(track, "/leaderboard");
      expect(track.job.text.length, "CONTROL: there is a line to say").toBeGreaterThan(0);
      expect(times(html, track.job.text), track.job.text).toBe(1);
      expect(html.match(/<li[^>]*aria-current="step"/g)).toHaveLength(1);
    }
  });

  it("Home and a room with its own foot say what is next themselves: the rail has no Now block there, and keeps the mark", () => {
    for (const here of ["/dashboard", ...DOCKED_ROOMS]) {
      const html = draw(setUp, here);
      expect(html, here).not.toContain('class="sh-now"');
      expect(html.match(/<li[^>]*aria-current="step"/g), here).toHaveLength(1);
    }
    expect(draw(setUp, "/registration"), "CONTROL").toContain('class="sh-now"');
    // On Home the page's own section holds that name, so the rail's does not.
    expect(draw(setUp, "/dashboard")).not.toContain("Where this tournament is");
  });

  it("a finished event has no Now at all", () => {
    expect(draw(done, "/reports")).not.toMatch(/class="sh-now"|aria-current="step"/);
  });

  it("the sheet takes away what the frame says: the event bar, the strip, and Home's own track", () => {
    const css = readSource("src/components/shell/shell.css");
    const rule = css.slice(0, css.indexOf("display: none"));
    for (const gone of [".event-context-bar", ".ls-folded", ".ls-head", ".ls-track", ".ls-every"]) expect(rule, gone).toContain(`#club-theme:has(> .sh-bar) ${gone}`);
    // The Home box keeps what the rail does not say.
    expect(rule).not.toMatch(/> \.sh-bar\) \.ls-(now|lock)\b/);
  });

  it("no room is sent a second Now: every console page that draws a Dock is named to the frame", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const pages = walk("src/app/(app)").filter((f) => f.endsWith("/page.tsx"));
    const docked = pages.filter((p) => [...reachedFrom(p)].some((f) => f.endsWith(".tsx") && /<Dock[\s/>]/.test(stripComments(readFileSync(join(process.cwd(), f), "utf8")))));
    expect(pages.length, "CONTROL: the pages were found").toBeGreaterThan(20);
    expect(docked.length, "CONTROL: a Dock was found").toBeGreaterThan(0);
    expect(docked.map((p) => p.slice("src/app/(app)".length, -"/page.tsx".length)).sort(), "add the room's address to DOCKED_ROOMS (src/lib/shell-here.ts)").toEqual([...DOCKED_ROOMS].sort());
  });
});

describe("a state is a shape and a word", () => {
  it("every state's mark differs from every other with the colour left out", () => {
    const states: ShellState[] = ["done", "now", "held", "todo", "optional", "not-used", "locked"];
    expect(Object.keys(STATE_WORD).sort()).toEqual([...states].sort());
    const css = readSource("src/components/shell/shell.css");
    /** What draws the mark besides its colour: the symbol in it, and the shape rules of its state. */
    const shape = (s: ShellState) => {
      const html = renderToStaticMarkup(<StopMark state={s} required />).replace(`data-state="${s}"`, "");
      const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].includes(`.sh-mark[data-state="${s}"]`));
      const own = rules.map((m) => `${m[1].includes("::after") ? "after " : ""}${m[2].split(";").map((d) => d.trim()).filter((d) => /^(content|width|height|border-style|outline|border-radius)/.test(d)).join(";")}`);
      const fill = rules.some((m) => !m[1].includes("::after") && /background: var\(--color-text\)/.test(m[2])) ? "filled" : "";
      return `${html}|${own.sort().join("|")}|${fill}`;
    };
    const shapes = states.map(shape);
    expect(new Set(shapes).size, shapes.join("\n")).toBe(states.length);
    expect(new Set(states.map((s) => STATE_WORD[s])).size).toBe(states.length);
  });

  it("required and optional are two shapes", () => {
    expect(renderToStaticMarkup(<StopMark state="todo" required />)).not.toBe(renderToStaticMarkup(<StopMark state="todo" required={false} />));
    expect(readSource("src/components/shell/shell.css")).toMatch(/\.sh-mark\[data-required\] \{\s*border-radius: 4px;/);
  });

  it("the sheet dims nothing, and names no colour of its own", () => {
    const css = readSource("src/components/shell/shell.css");
    expect(css).not.toMatch(/:\s*[^;{}]*#[0-9a-f]{3,8}\b/i);
    expect([...css.matchAll(/opacity:\s*([\d.]+)/g)].map((m) => m[1])).toEqual(["1"]);
  });
});

describe("one place for notices", () => {
  it("every notice is at the top of the page, in one run, and the strip that stood among them is gone with the frame", () => {
    const layout = readSource("src/app/(app)/layout.tsx");
    const main = layout.slice(layout.indexOf("<main"), layout.indexOf("{children}</ArchiveReadOnly>"));
    const order = ["<DeniedNotice", "<ArchiveBanner", "{paymentDue && (", "<ConsolePlayStatus", "<BackToTheRound", "<LifecycleStepperLazy", "<PublishedLine", "<ClubClockAdopter", "<ArchiveReadOnly"];
    const at = order.map((o) => main.indexOf(o));
    expect(at.every((i) => i >= 0), order.filter((_, i) => at[i] < 0).join()).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // Nothing but these stands between the frame and the room, and none of them is drawn anywhere else in the shell.
    for (const o of order) expect(layout.split(o), o).toHaveLength(2);
  });
});

describe("with every room still building, nothing changes for anybody", () => {
  const layout = readSource("src/app/(app)/layout.tsx");
  it("the frame is asked of the rooms' own switch, and without it the layout draws the sidebar alone", () => {
    expect(layout).toMatch(/const frame = merges\.size > 0 && trackDrawn \? shellNav\(sections, trackDrawn, flatSections\) : null;/);
    expect(layout).toMatch(/\(frame && trackDrawn && event \? \(\s*<ConsoleFrameLazy[\s\S]*?\) : \(\s*sidebar\s*\)\)/);
    expect(layout).toContain(`(frame ? cardCss(theme, "#club-theme .sh-frame") : "")`);
  });
  it("every rule of its sheet is for a screen wider than a phone and belongs to the frame", () => {
    const css = readSource("src/components/shell/shell.css");
    const outside = css.replace(/@media screen and \(min-width: \d+px\)(?: and \(max-width: \d+px\))? \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "").trim();
    expect(outside, "a rule outside the desktop question").toBe("");
    const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => m[1].split(/,(?![^(]*\))/)).map((s) => s.trim()).filter((s) => s && !s.startsWith("@"));
    expect(selectors.length, "CONTROL").toBeGreaterThan(40);
    expect(selectors.filter((s) => !/\.sh-/.test(s))).toEqual([]);
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(join(process.cwd(), dir))) {
    const p = `${dir}/${n}`;
    if (statSync(join(process.cwd(), p)).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** Every file a page reaches through its own imports, lazy ones included. */
function reachedFrom(entry: string): Set<string> {
  const seen = new Set<string>();
  const go = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (file.endsWith(".css")) return;
    for (const m of stripComments(readFileSync(join(process.cwd(), file), "utf8")).matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      const at = m[1].startsWith("@/") ? `src/${m[1].slice(2)}` : m[1].startsWith(".") ? posix.join(posix.dirname(file), m[1]) : null;
      const found = at && [at, `${at}.tsx`, `${at}.ts`, `${at}/index.ts`, `${at}/index.tsx`].find((p) => /\.(tsx?|css)$/.test(p) && existsSync(join(process.cwd(), p)));
      if (found) go(found);
    }
  };
  go(entry);
  return seen;
}
