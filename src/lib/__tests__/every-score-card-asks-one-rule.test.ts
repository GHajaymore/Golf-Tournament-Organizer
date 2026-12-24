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
 *   useClubCard      a player's own card and a partner's, with the questions and the words that go with them
 *
 * Going red on a new score screen? Give it one of the four doors and its line here.
 *
 * The other half is the club's answer. A save can fail once the card is in, and an action that catches that must say so
 * (`notTaken`), or the screen takes it for a refusal and a score put back is never sent. Six actions catch it (`MAY_HOLD`).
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
  // The signed-in door for a stroke card with no card on the page to send it: the list sends it as it was made.
  "src/components/KeptRoundCards.tsx": "KeptCards",
  "src/components/PlayCardStep.tsx": "useClubCard",
  // The round code's two match doors and its stroke card's, for a copy with no card on the page: `KeptCards` sends it as it was made.
  "src/components/PlayClient.tsx": "KeptCards",
  "src/components/PlayMatchStep.tsx": "MatchKeeper",
  "src/components/PlayerCard.tsx": "useClubCard",
  "src/components/ScoreEntryClient.tsx": "sideToSend",
  "src/components/StrokePlayEntry.tsx": "cardToSend",
  "src/components/TeamEntryClient.tsx": "cardToSend",
};
const KEEPERS = ["src/components/MatchKeeper.tsx", "src/components/MatchStrokeKeeper.tsx"];
/** Where a card may be compared hole by hole outside the rule: a tapped card found on the device. What is said to be unsaved asks `waitsOnTheClub`. */
const COMPARE = ["src/components/ScoreEntryClient.tsx"];

/** The saves that answer a failed write instead of throwing it. The rest throw, which a screen already reads as "it may be in". */
const MAY_HOLD = ["savePlayCard", "savePlayMatchCard", "saveScorecards", "saveTeamScorecards", "keepMyMatchHoles", "keepMyMatchCard"];
/** Three saves first ask what is named here, and nothing else, each in a `try` of its own, before any card is written: its plain no is a refusal. */
const ASKED_FIRST: Record<string, string[][]> = {
  // Whose card it is, asked of the club's record, and then whether the round is open. Neither writes a card.
  savePlayCard: [["scoresNotTaken"], ["assertRoundOpen"]],
  keepMyMatchCard: [["forThisDraw", "assertOwnMatch"]],
  saveTeamScorecard: [["assertOwnMatch"]],
};
const ACTIONS = ["src/app/actions/tournament.ts", "src/app/actions/play.ts"];

/** Every `try` of one action, in order: what it tries, and what its `catch` does. */
const tries = (code: string, name: string): { tried: string; caught: string }[] => {
  const at = code.indexOf(`export async function ${name}(`);
  const body = at < 0 ? "" : code.slice(at).split(/\r?\n\}\r?\n/)[0];
  const block = (from: number): { text: string; end: number } => {
    const open = body.indexOf("{", from);
    let deep = 0;
    for (let i = open; i >= 0 && i < body.length; i += 1) {
      if (body[i] === "{") deep += 1;
      if (body[i] === "}" && (deep -= 1) === 0) return { text: body.slice(open + 1, i), end: i + 1 };
    }
    throw new Error(`${name}: a block that never ends`);
  };
  return [...body.matchAll(/\btry \{/g)].map((m) => {
    const tried = block(m.index);
    return { tried: tried.text, caught: block(tried.end).text };
  });
};
/** Is the `try` only one of those questions: every `await` in it is a name listed for it, each once, in that order? */
const onlyAsks = (tried: string, name: string): boolean => {
  const awaited = [...tried.matchAll(/\bawait\b\s*(\w*)/g)].map((m) => m[1]);
  return awaited.length > 0 && (ASKED_FIRST[name] ?? []).some((names) => JSON.stringify(awaited) === JSON.stringify(names));
};
/** Each `catch` that answers not ok after a write may have landed: does it say the club may hold the card? */
const saysItMayHold = (code: string, name: string): boolean[] =>
  tries(code, name)
    .filter(({ caught }) => /\bok: false\b|\bnotTaken\(/.test(caught))
    .filter(({ tried }) => !onlyAsks(tried, name))
    .map(({ caught }) => /\bnotTaken\(\w+, "/.test(caught) && !/\bok: false\b/.test(caught));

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
    const actions = ACTIONS.flatMap((path) =>
      [...readSource(path).matchAll(/^export (?:async function|const) (\w+)/gm)].map((m) => m[1]),
    );
    expect(actions.length, "CONTROL: the actions were read").toBeGreaterThan(50);
    expect(actions.filter((name) => /^(save|keep)\w*(Score|Card|Holes)/.test(name)).sort()).toEqual([...SAVES].sort());
  });

  it("the screens that send one are the ones listed, each through its door", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(named(sends)).toEqual(Object.keys(DOORS).sort());
    for (const [path, door] of Object.entries(DOORS)) expect(asks(readSource(path), door), `${path}: ${door}`).toBe(true);
    for (const path of KEEPERS) expect(asks(readSource(path), "matchCardSender"), path).toBe(true);
    expect(asks(readSource("src/components/KeptCards.tsx"), "sendAsMade"), "KeptCards").toBe(true);
    expect(asks(readSource("src/lib/domain/match-card-base.ts").split("export function sendAsMade")[1] ?? "", "cardToSend"), "sendAsMade").toBe(true);
  });

  it("none keeps a comparison of its own", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(named(ownCopy)).toEqual([]);
    expect(named(compares)).toEqual([...COMPARE].sort());
  });

  it("an action that catches a failed save says the club may hold the card", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const code = ACTIONS.map((path) => readSource(path));
    const said = Object.fromEntries(SAVES.map((name) => [name, code.flatMap((c) => saysItMayHold(c, name))]));
    expect(said).toEqual(Object.fromEntries(SAVES.map((name) => [name, MAY_HOLD.includes(name) ? [true] : []])));
  });

  it("CONTROL: an action that answers a failed save with a plain no is found", () => {
    const action = (answer: string) => `export async function saveScorecard(id: string) {\n  try {\n    if (id) { await write(id); }\n  } catch (e) {\n    ${answer}\n  }\n}\n`;
    expect(saysItMayHold(action(`return { ok: false, error: "Couldn't save." };`), "saveScorecard")).toEqual([false]);
    expect(saysItMayHold(action(`return notTaken(e, "Couldn't save.");`), "saveScorecard")).toEqual([true]);
    expect(saysItMayHold(action("throw e;"), "saveScorecard")).toEqual([]);
    // The question alone, before anything is written, is let off; the same `try` with a write in it is not.
    const asked = (write: string) => `export async function keepMyMatchCard(id: string) {\n  try {\n    const drawn = await forThisDraw(id);\n    await assertOwnMatch(id);${write}\n  } catch (e) {\n    return { ok: false, error: "Couldn't save." };\n  }\n}\n`;
    expect(saysItMayHold(asked(""), "keepMyMatchCard")).toEqual([]);
    expect(saysItMayHold(asked("\n    await saveIt(id);"), "keepMyMatchCard")).toEqual([false]);
  });

  it("CONTROL: a screen that sends a card its own way is found", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const own = `import { saveScorecard } from "@/app/actions/tournament";\nconst readRef = useRef([]);\nif (notAtTheClub(card, readRef.current).length) saveScorecard(id, card);`;
    expect([sends(own), ownCopy(own), compares(own), asks(own, "cardToSend")]).toEqual([true, true, true, false]);
    expect(sends(`import { saveScorecard } from "@/app/actions/tournament";\nexport {};`), "an import alone is not a use").toBe(false);
  });
});
