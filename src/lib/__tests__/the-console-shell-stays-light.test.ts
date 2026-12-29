import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { broughtBy, fileOf, type Tree } from "./late-parts";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * WHAT A PHONE ON THE LEADERBOARD MUST NOT DOWNLOAD TO READ A WORD (B180).
 *
 * `weight.spec.ts` measured the leaderboard at 378 KB against a ceiling of 378.4 KB. The growth was never the board: it was client
 * components on EVERY console screen (the menu, the tab bar, the refused-visit notice) and on the board itself importing whole
 * modules (`lib/nav.ts`, `lib/plans.ts`, the domain barrel, the state machine) for a name, a constant or three tabs. A client
 * module's imports are the browser's downloads, so each of these files may import only the leaf it names.
 *
 * Each row is a client file and the specifiers it may NOT import (a type import is erased and is fine).
 */
const LIGHT: Array<{ file: string; never: string[] }> = [
  { file: "src/components/MobileTabBar.tsx", never: ["@/lib/nav", "@/lib/nav-lifecycle"] },
  { file: "src/components/NavSections.tsx", never: ["@/lib/nav", "@/lib/nav-lifecycle", "@/lib/domain/lifecycle-track"] },
  { file: "src/components/DeniedNotice.tsx", never: ["@/lib/nav", "@/lib/roles"] },
  { file: "src/components/CommentaryPanel.tsx", never: ["@/lib/plans"] },
  { file: "src/lib/console-url.ts", never: ["@/lib/domain/lifecycle-track", "@/lib/domain/console-merges"] },
  { file: "src/lib/domain/ranked-score.ts", never: ["./index", "@/lib/domain"] },
  // The track, drawn on every event screen once its switch was deleted (#1728): two words and a one-line check from
  // `lifecycle-track` put +40 to +47 KB on the dashboard, score entry and the leaderboard (CI run 48682880814; the PE's W1/W2).
  { file: "src/components/LifecycleStepper.tsx", never: ["@/lib/domain/lifecycle-track", "@/lib/domain/event-next", "@/lib/nav"] },
  { file: "src/components/next/NowPress.tsx", never: ["@/lib/domain/lifecycle-track", "@/lib/domain/event-next", "@/lib/nav"] },
  // What the layout hands Home's Dock (K7, H2): on every console page, so React and types only.
  { file: "src/components/next/now-facts.tsx", never: ["./NowPress", "@/components/next/NowPress", "@/lib/console-url", "@/lib/domain/event-next", "@/lib/nav"] },
  // The desktop frame (RD-15): the arrangement is worked out on the server (`nav-shell.ts`) and only its answer is sent.
  { file: "src/components/shell/ConsoleFrame.tsx", never: ["@/lib/nav", "@/lib/nav-shell", "@/lib/nav-lifecycle", "@/lib/domain/console-merges"] },
  { file: "src/components/shell/EventRail.tsx", never: ["@/lib/nav", "@/lib/nav-shell", "@/lib/nav-lifecycle", "@/lib/domain/lifecycle-track", "@/lib/domain/event-next"] },
  { file: "src/components/shell/RailNow.tsx", never: ["@/lib/nav", "@/lib/nav-shell", "@/lib/domain/lifecycle-track", "@/lib/domain/event-next"] },
  { file: "src/components/shell/TopBar.tsx", never: ["@/lib/nav", "@/lib/nav-shell"] },
  { file: "src/components/shell/AccountMenu.tsx", never: ["@/lib/nav", "@/lib/nav-shell"] },
  // The phone's frame (RD-16): the same, and the arrangement is `nav-phone.ts`'s, on the server.
  { file: "src/components/shell/PhoneBar.tsx", never: ["@/lib/nav", "@/lib/nav-shell", "@/lib/nav-phone", "@/lib/nav-lifecycle", "@/lib/domain/lifecycle-track", "@/lib/domain/event-next"] },
  { file: "src/components/shell/PhoneFoot.tsx", never: ["@/lib/nav", "@/lib/nav-shell", "@/lib/nav-phone", "@/lib/nav-lifecycle", "@/lib/domain/lifecycle-track", "@/lib/domain/event-next"] },
  { file: "src/components/shell/MoreSheet.tsx", never: ["@/lib/nav", "@/lib/nav-shell", "@/lib/nav-phone"] },
  { file: "src/components/shell/AccountParts.tsx", never: ["@/lib/nav", "@/lib/nav-shell", "@/lib/nav-phone"] },
  // /play (S5): the code page waits for no card. `play-opens-on-the-code-page.test.tsx` follows the imports further down.
  { file: "src/components/PlayClient.tsx", never: ["./PlayCardStep", "./PlayMatchStep", "./PlayGroupPart", "./PlayGroupKeeping", "./HoleByHoleCard", "@/lib/domain"] },
  { file: "src/components/PlayCardStep.tsx", never: ["./PlayGroupPart", "./PlayGroupKeeping", "./GroupScoring", "./MatchKeeper", "./MatchStrokeKeeper", "./PlayMatchStep"] },
  // The player's own card (`/me/card`, 24 Dec 2026): 6 KB over its ceiling for one comparison out of the kept match card, two out of
  // score entry's kept typing and one name-reader out of the venues. It works with no signal, so nothing on it may load late instead.
  // The list above it is no part of that card: it comes as its own file, to a phone that holds something for it (`KeptRoundCards`).
  { file: "src/components/KeptRoundCards.tsx", never: ["./KeptCards", "@/lib/domain/match-card-base", "@/lib/domain/kept-copies", "@/lib/play-files"] },
  { file: "src/components/PlayerCard.tsx", never: ["./KeptCards", "@/lib/domain/match-card-base", "@/lib/domain/kept-copies", "./CurrencyProvider", "@/components/CurrencyProvider", "@/lib/domain/locale", "@/lib/domain/money-format"] },
  // The club's locale without the money writer, and the default locale without the date words of seventeen languages and places (26 Dec 2026).
  // The walk further down follows every other way to them.
  { file: "src/components/ScorecardTable.tsx", never: ["./CurrencyProvider", "@/components/CurrencyProvider", "@/lib/domain/locale", "@/lib/domain/money-format"] },
  { file: "src/components/ClubFormatting.tsx", never: ["@/lib/domain/locale", "@/lib/domain/money-format", "@/lib/domain/date-words"] },
  { file: "src/lib/domain/figure-working.ts", never: ["./locale", "@/lib/domain/locale"] },
  { file: "src/app/(player)/layout.tsx", never: ["@/components/CurrencyProvider"] },
  { file: "src/components/GroupScoring.tsx", never: ["@/lib/domain/match-card-base", "@/lib/domain/kept-copies"] },
  { file: "src/components/useClubCard.ts", never: ["@/lib/domain/match-card-base", "@/lib/domain/kept-typing"] },
  { file: "src/lib/domain/club-card.ts", never: ["@/lib/domain/match-card-base", "@/lib/domain/kept-typing"] },
  // The queue it shares with the two match pages: what only their list reads is `kept-copies.ts`, and one name from here brought the match card back.
  { file: "src/components/usePendingCard.ts", never: ["@/lib/domain/match-card-base", "@/lib/domain/kept-copies"] },
  { file: "src/lib/domain/pending-card.ts", never: ["@/lib/domain/match-card-base", "@/lib/domain/kept-copies"] },
  { file: "src/lib/domain/card-heading.ts", never: ["./venue", "@/lib/domain/venue"] },
  // In EVERY page's scripts: the error page for the frame itself, which wants three colours of each ground and not the colour system.
  { file: "src/app/global-error.tsx", never: ["@/lib/themes"] },
  // In the scripts of every PLAYER screen (the layout draws them): each wanted a few words and brought both of the guest's word lists.
  { file: "src/components/GuestWaitingCardView.tsx", never: ["@/lib/domain/guest-entry", "@/lib/domain/player-link", "@/lib/domain/locale", "@/lib/domain/money-format", "@/lib/domain/date-words"] },
  { file: "src/components/GuestLinkControls.tsx", never: ["@/lib/domain/guest-entry", "@/lib/domain/player-link"] },
];

function valueImports(src: string): string[] {
  return [...src.matchAll(/^\s*import\s+(?!type\s)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]);
}

describe("the console shell and the leaderboard import only the leaf they need", () => {
  for (const { file, never } of LIGHT) {
    it(`${file} imports none of ${never.join(", ")}`, () => {
      const got = valueImports(readSource(file));
      expect(got.length, "the sweep read no imports at all").toBeGreaterThan(0);
      expect(got.filter((s) => never.includes(s))).toEqual([]);
    });
  }

  /**
   * THE GUARANTEE BEHIND THE ROWS ABOVE: a leaf has no VALUE imports at all (type-only imports are erased and allowed), so nothing
   * added to one later can pull nav, the domain or a server module back into the browser through it.
   */
  for (const leaf of ["src/lib/domain/preview-params.ts", "src/lib/domain/lifecycle-words.ts", "src/lib/domain/now-press.ts", "src/lib/nav-active.ts", "src/lib/nav-tabs.ts", "src/lib/shell-here.ts", "src/lib/theme-grounds.ts", "src/lib/domain/guest-waiting-words.ts", "src/lib/domain/locale-base.ts"]) {
    it(`${leaf} is a leaf: no value imports`, () => {
      expect(valueImports(readSource(leaf))).toEqual([]);
    });
  }

  it("the platform's half of a clock time brings the one leaf and nothing else", () => {
    expect(valueImports(readSource("src/lib/domain/platform-clock.ts"))).toEqual(["./locale-base"]);
  });

  it("the control: the matcher does see a heavy import when there is one", () => {
    expect(valueImports(`import { primaryTabs } from "@/lib/nav";\nimport type { NavSection } from "@/lib/nav";`)).toEqual(["@/lib/nav"]);
  });

  it("the stepper reaches the console only through its lazy wrapper", () => {
    const layout = readSource("src/app/(app)/layout.tsx");
    expect(valueImports(layout)).not.toContain("@/components/LifecycleStepper");
    expect(valueImports(layout)).toContain("@/components/LifecycleStepperLazy");
    // And the desktop frame (RD-15) and the phone's (RD-16) the same way: no page is sent its script for a request that cannot draw it.
    // Their style sheets do come with the page, on purpose (`late-parts-bring-no-style.test.ts`).
    expect(valueImports(layout).filter((s) => s.startsWith("@/components/shell/"))).toEqual(["@/components/shell/ConsoleFrameLazy", "@/components/shell/PhoneFrameLazy"]);
  });
});

/**
 * WHAT MY CARD IS NEVER SENT, BY ANY ROAD (26 Dec 2026).
 *
 * It was sent the date words of seventeen languages and places and the whole money writer, 6 KB of a ceiling it stood 96 bytes under,
 * because three of its files asked their modules for a name or one line. The rows above name those files. This follows every import of
 * everything the page draws in the browser, so a fourth road is refused as well, and the failure prints it.
 */
const MY_CARD = ["src/app/layout.tsx", "src/app/error.tsx", "src/app/(player)/layout.tsx", "src/app/(player)/error.tsx", "src/app/(player)/me/card/page.tsx"];
const DATE_WORDS = "src/lib/domain/date-words.data.ts";
const MONEY_WRITER = "src/lib/domain/money-format.ts";

/**
 * A file whose road to the table the build closes by itself: these names of it use nothing it imports, and a page that takes only them
 * is sent only them (read in the built files, 26 Dec 2026). Any other name taken from it is followed.
 */
const FREE_NAMES: Record<string, readonly string[]> = { "src/lib/domain/card-trust.ts": ["needsStrokeIndex", "parseIndex"] };

function takesFreeNamesOnly(source: string, spec: string, file: string): boolean {
  const free = FREE_NAMES[file];
  if (!free) return false;
  const taken = [...source.matchAll(/\bimport\s*\{([^{}]*)\}\s*from\s*["']([^"']+)["']/g)]
    .filter((m) => m[2] === spec)
    .flatMap((m) => m[1].split(","))
    .map((name) => name.trim().split(/\s+as\s+/)[0])
    .filter((name) => name !== "" && !/^type\s/.test(name));
  return taken.length > 0 && taken.every((name) => free.includes(name));
}

const says = (word: "client" | "server", source: string) => new RegExp(`^\\s*["']use ${word}["']`).test(source);

/** Everything `from` brings with it, each file with the one that asked for it. With `toTheBrowser` it stops at the files drawn there and names them. */
function follow(from: readonly string[], src: Tree, toTheBrowser: boolean): { askedBy: Map<string, string | null>; drawnThere: string[] } {
  const askedBy = new Map<string, string | null>(from.map((file): [string, string | null] => [file, null]));
  const drawnThere: string[] = [];
  const waiting = [...from];
  for (let file = waiting.shift(); file !== undefined; file = waiting.shift()) {
    const source = src.get(file) ?? "";
    // A server action is a name in the browser: neither its file nor what it imports is sent.
    if (says("server", source)) continue;
    if (toTheBrowser && says("client", source)) {
      drawnThere.push(file);
      continue;
    }
    for (const spec of broughtBy(source)) {
      const to = fileOf(file, spec, src);
      if (to === null || askedBy.has(to) || takesFreeNamesOnly(source, spec, to)) continue;
      askedBy.set(to, file);
      waiting.push(to);
    }
  }
  return { askedBy, drawnThere };
}

/** The files on the way to `file`, first to last. Empty when it is not reached. */
function wayTo(file: string, askedBy: ReadonlyMap<string, string | null>): string[] {
  const way: string[] = [];
  if (!askedBy.has(file)) return way;
  for (let at: string | null = file; at !== null; at = askedBy.get(at) ?? null) way.unshift(at);
  return way;
}

describe("My card is sent neither the date words of every language nor the money writer", () => {
  it("no file it draws in the browser leads to either", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = new Map<string, string>();
    const read = (dir: string) => {
      for (const e of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
        const at = `${dir}/${e.name}`;
        if (e.isDirectory()) {
          if (e.name !== "__tests__") read(at);
        } else if (/\.tsx?$/.test(e.name)) files.set(at, readSource(at));
      }
    };
    read("src");
    for (const file of [...MY_CARD, DATE_WORDS, MONEY_WRITER, ...Object.keys(FREE_NAMES)]) expect(files.has(file), `CONTROL: ${file} is not there`).toBe(true);

    const { drawnThere } = follow(MY_CARD, files, true);
    for (const file of ["src/components/PlayerCard.tsx", "src/components/ClubFormatting.tsx", "src/components/GuestWaitingCardView.tsx"]) expect(drawnThere, `CONTROL: the page draws ${file}`).toContain(file);
    const { askedBy } = follow(drawnThere, files, false);
    expect([...askedBy.keys()], "CONTROL: the walk goes on past the first file").toContain("src/lib/domain/figure-working.ts");

    // The same walk finds each of them where it is wanted: the list of kept cards writes a date, a screen with `useMoney` an amount, and
    // the note on a course card takes a name of `card-trust.ts` that is not one of the free ones.
    const reaches = (from: string, file: string) => wayTo(file, follow([from], files, false).askedBy).length > 0;
    expect(reaches("src/components/KeptCards.tsx", DATE_WORDS), "CONTROL").toBe(true);
    expect(reaches("src/components/CardTrustNote.tsx", DATE_WORDS), "CONTROL").toBe(true);
    expect(reaches("src/components/CurrencyProvider.tsx", MONEY_WRITER), "CONTROL").toBe(true);

    expect(wayTo(DATE_WORDS, askedBy), "the date words of every language are on My card again, by this road").toEqual([]);
    expect(wayTo(MONEY_WRITER, askedBy), "the money writer is on My card again, by this road").toEqual([]);
  });
});
