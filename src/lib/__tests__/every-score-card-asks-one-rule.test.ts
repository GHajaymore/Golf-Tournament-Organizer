import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * EVERY SCREEN THAT SENDS A SCORE ASKS ONE RULE WHAT THE CLUB HAS (19 Dec 2026).
 *
 * Score entry's matches were cured of "put back after a lost answer" on the 18th. The stroke card, the side card and both of a
 * player's match cards had the same fault, each in a comparison of its own. So a screen that sends strokes or holes takes what
 * it names as read from one door, and this sweep fails for a screen that is not on the list, or that keeps its own copy.
 *
 *   cardToSend       the rule itself (`domain/club-card.ts`)
 *   sideToSend       the same, inside Score entry's one state (`domain/match-save.ts`)
 *   matchCardSender  the same, for a match kept on a phone (`domain/match-card-base.ts`)
 *   useClubCard      a player's own card and a partner's: it names every REVISION the club may hold, so nothing is read as saved
 *
 * Going red on a new score screen? Give it one of the four doors and its line here.
 */
const SAVES = [
  "saveScorecard", "saveScorecards", "saveTeamScorecard", "saveTeamScorecards", "saveMatchScorecard", "saveMatchHoles",
  "savePlayCard", "savePlayMatchCard", "savePlayMatchHoles", "keepMyMatchHoles", "keepMyMatchCard",
];
/** Which door each screen goes through. One that only hands the save to a keeper names the keeper. */
const DOORS: Record<string, string> = {
  "src/app/(app)/entry/page.tsx": "MatchKeeper",
  "src/app/(player)/me/match/page.tsx": "MatchKeeper",
  "src/components/GroupScoring.tsx": "useClubCard",
  "src/components/PlayCardStep.tsx": "useClubCard",
  "src/components/PlayMatchStep.tsx": "MatchKeeper",
  "src/components/PlayerCard.tsx": "useClubCard",
  "src/components/ScoreEntryClient.tsx": "sideToSend",
  "src/components/StrokePlayEntry.tsx": "cardToSend",
  "src/components/TeamEntryClient.tsx": "cardToSend",
};
const KEEPERS = ["src/components/MatchKeeper.tsx", "src/components/MatchStrokeKeeper.tsx"];
/** Where a card may be compared hole by hole outside the rule: what is said to be unsaved, and a tapped card found on the device. */
const COMPARE = ["src/components/ScoreEntryClient.tsx", "src/components/useKeptTyping.ts"];

const files = (dir: string): string[] =>
  readdirSync(join(process.cwd(), dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (statSync(join(process.cwd(), path)).isDirectory()) return name === "actions" || name === "__tests__" ? [] : files(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
/** The code without what it imports: an import is not a use. */
const used = (code: string) => code.replace(/^import [^;]*;/gm, "");
const sends = (code: string) => SAVES.some((save) => new RegExp(`\\b${save}\\b`).test(used(code)));
const asks = (code: string, door: string) => new RegExp(`(\\b|<)${door}\\b`).test(used(code));
const ownCopy = (code: string) => /\breadInDoubt\b|\breadRef\b/.test(code);
const compares = (code: string) => /\bnotAtTheClub\b/.test(used(code));

describe("every screen that sends a score asks one rule what the club has", () => {
  const screens = [...files("src/components"), ...files("src/app")].map((path) => ({ path, code: readSource(path) }));
  const named = (is: (code: string) => boolean) => screens.filter(({ code }) => is(code)).map(({ path }) => path).sort();

  it("every save of a card is one this sweep looks for", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const actions = ["src/app/actions/tournament.ts", "src/app/actions/play.ts"].flatMap((path) =>
      [...readSource(path).matchAll(/^export (?:async function|const) (\w+)/gm)].map((m) => m[1]),
    );
    expect(actions.length, "CONTROL: the actions were read").toBeGreaterThan(50);
    expect(actions.filter((name) => /^(save|keep)\w*(Score|Card|Holes)/.test(name)).sort()).toEqual([...SAVES].sort());
  });

  it("the screens that send one are the ones listed, each through its door", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(named(sends)).toEqual(Object.keys(DOORS).sort());
    for (const [path, door] of Object.entries(DOORS)) expect(asks(readSource(path), door), `${path}: ${door}`).toBe(true);
    for (const path of KEEPERS) expect(asks(readSource(path), "matchCardSender"), path).toBe(true);
  });

  it("none keeps a comparison of its own", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(named(ownCopy)).toEqual([]);
    expect(named(compares)).toEqual([...COMPARE].sort());
  });

  it("CONTROL: a screen that sends a card its own way is found", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const own = `import { saveScorecard } from "@/app/actions/tournament";\nconst readRef = useRef([]);\nif (notAtTheClub(card, readRef.current).length) saveScorecard(id, card);`;
    expect([sends(own), ownCopy(own), compares(own), asks(own, "cardToSend")]).toEqual([true, true, true, false]);
    expect(sends(`import { saveScorecard } from "@/app/actions/tournament";\nexport {};`), "an import alone is not a use").toBe(false);
  });
});
