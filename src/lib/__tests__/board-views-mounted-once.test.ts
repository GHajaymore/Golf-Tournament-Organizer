import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { relocate, SCREEN_KEYS, type ScreenKey } from "@/lib/domain/console-merges";
import type { Role } from "@/lib/roles";
import { readSource } from "./source";

/**
 * THE BRACKET, THE CUP AND THE WEEK ARE READ IN EXACTLY ONE PLACE (R11; CLAUDE.md, the old screen obeys the same boolean).
 *
 * While the redesign shows the leaderboard, the menu's Bracket, a player's Team cup and This week lead to a view of it
 * (`/leaderboard?view=`); otherwise they lead to their own pages. Both pages stay reachable (an old bookmark answers 200), but
 * a door leads to ONE of them, for every role and every state of the three keys the moves ask for. And the draw's winner
 * buttons are drawn read-only on the board and nowhere but the Bracket page's own `readOnly={!isStaff}`: a second read-only
 * mount somewhere else would be a second copy of the board.
 */

const ROLES: Role[] = ["admin", "assistant", "player"];
const DOORS = ["/bracket", "/week", "/cup"];

/** Every combination of the keys a move asks for: the leaderboard, Tee times & draw and Score entry on or off. */
function states(): ReadonlySet<ScreenKey>[] {
  const keys: ScreenKey[] = ["leaderboard", "teeTimes", "scoreEntry"];
  const out: ReadonlySet<ScreenKey>[] = [];
  for (let mask = 0; mask < 1 << keys.length; mask++) out.push(new Set(keys.filter((_, i) => mask & (1 << i))));
  return out;
}

describe("a door the menu offers leads to exactly one of its old page and the board's view", () => {
  it("for every role, door and combination of the three keys", () => {
    expect(SCREEN_KEYS).toContain("leaderboard");
    let leadToBoard = 0;
    let stayed = 0;
    for (const shown of states()) {
      for (const role of ROLES) {
        for (const door of DOORS) {
          if (door === "/cup" && role !== "player") continue; // staff's /cup is Players' Cup teams tab: it stays
          const to = relocate({ href: door, role }, shown);
          const where = `${door} / ${role} / ${[...shown].join("+") || "nothing shown"}`;
          const oldPage = to === door;
          const view = to === `/leaderboard?view=${door.slice(1)}`;
          expect(Number(oldPage) + Number(view), `${where} led to ${to}`).toBe(1);
          // Without the leaderboard shown nothing moves.
          if (!shown.has("leaderboard")) expect(oldPage, where).toBe(true);
          if (view) leadToBoard += 1;
          else stayed += 1;
        }
      }
    }
    // A control: the sweep saw doors that move and doors that stay.
    expect(leadToBoard, "no door ever led to the board").toBeGreaterThan(0);
    expect(stayed, "every door moved").toBeGreaterThan(0);
  });

  it("a player on a blind event, who has no Leaderboard, keeps the cup's door where it is", () => {
    const all = new Set<ScreenKey>(SCREEN_KEYS);
    expect(relocate({ href: "/cup", role: "player", screens: new Set(["me", "cup", "entry"]) }, all)).toBe("/cup");
    expect(relocate({ href: "/bracket", role: "player", screens: new Set(["me", "bracket"]) }, all)).toBe("/bracket");
    expect(relocate({ href: "/week", role: "player", screens: new Set(["me", "week"]) }, all)).toBe("/week");
    expect(relocate({ href: "/cup", role: "player", screens: new Set(["me", "cup", "leaderboard"]) }, all)).toBe("/leaderboard?view=cup");
  });
});

function sourcesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourcesUnder(full));
    else if (/\.tsx?$/.test(name) && !full.includes("__tests__")) out.push(full);
  }
  return out;
}

describe("the bracket's draw is mounted read-only in one place", () => {
  const relative = (f: string) => f.slice(process.cwd().length + 1).split(/[\\/]/);
  const files = [...sourcesUnder(join(process.cwd(), "src", "app")), ...sourcesUnder(join(process.cwd(), "src", "components"))];
  const mounting = files.filter((f) => /<BracketView[\s>]/.test(readSource(...relative(f))));

  it("is mounted by the Bracket page and the leaderboard, and nowhere else", () => {
    expect(mounting.map((f) => relative(f).join("/")).sort()).toEqual(["src/app/(app)/bracket/page.tsx", "src/app/(app)/leaderboard/views/page.tsx"]);
  });

  it("only the leaderboard mounts it with `readOnly` true; the Bracket page asks `!isStaff`", () => {
    const readOnlyTrue = mounting.filter((f) => /<BracketView[^>]*\sreadOnly(\s|\/|>)/.test(readSource(...relative(f))));
    expect(readOnlyTrue.map((f) => relative(f).join("/"))).toEqual(["src/app/(app)/leaderboard/views/page.tsx"]);
    expect(readSource("src", "app", "(app)", "bracket", "page.tsx")).toMatch(/readOnly=\{!isStaff\}/);
  });

  it("the leaderboard reads `?view=` only while it is shown, and the bracket view loads no staff-only audit", () => {
    const page = readSource("src", "app", "(app)", "leaderboard", "views", "page.tsx");
    // Switched off, the page is the default board alone: `defaultBoard` is returned before `view` is looked at.
    expect(page.indexOf('if (!shown.has("leaderboard")) return defaultBoard(')).toBeGreaterThan(-1);
    expect(page.indexOf('if (!shown.has("leaderboard")) return defaultBoard(')).toBeLessThan(page.indexOf("params.view"));
    // The audit is the staff's: the board asks the loader for the viewer's OWN staff-ness (never a literal true), the loader builds the
    // audit only `who.isStaff`, and staff-ness is the role being admin or assistant, so a player's view carries no `qualification`.
    expect(page).toMatch(/async function bracketBoard[\s\S]*?const isStaff = session\.viewRole === "admin" \|\| session\.viewRole === "assistant";[\s\S]*?bracketViewFor\(loaded, \{ isStaff \}\)/);
    expect(page).not.toMatch(/bracketViewFor\([^)]*isStaff: true/);
    expect(readSource("src", "lib", "services", "bracket-view.ts")).toMatch(/who\.isStaff && !straight/);
    // A straight knockout's default board and the Bracket view are ONE body.
    expect(page.match(/(?<!function )bracketBoard\(session, loaded\)/g)?.length).toBe(2);
  });
});
