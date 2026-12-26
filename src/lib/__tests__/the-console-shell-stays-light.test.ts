import { describe, it, expect } from "vitest";
import { readSource } from "./source";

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
  { file: "src/components/PlayerCard.tsx", never: ["./KeptCards", "@/lib/domain/match-card-base", "@/lib/domain/kept-copies"] },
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
  { file: "src/components/GuestWaitingCardView.tsx", never: ["@/lib/domain/guest-entry", "@/lib/domain/player-link"] },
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
  for (const leaf of ["src/lib/domain/preview-params.ts", "src/lib/domain/lifecycle-words.ts", "src/lib/domain/now-press.ts", "src/lib/nav-active.ts", "src/lib/nav-tabs.ts", "src/lib/shell-here.ts", "src/lib/theme-grounds.ts", "src/lib/domain/guest-waiting-words.ts"]) {
    it(`${leaf} is a leaf: no value imports`, () => {
      expect(valueImports(readSource(leaf))).toEqual([]);
    });
  }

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
