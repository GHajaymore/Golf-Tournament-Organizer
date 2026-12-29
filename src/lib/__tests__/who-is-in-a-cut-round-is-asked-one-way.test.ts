import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * WHO IS IN A ROUND A CUT WAS MADE INTO IS ASKED ONE WAY (hunt H7, F4, 13 Dec 2026).
 *
 * `cutFieldOf` (domain/cut-field.ts) is the answer, and `strokeCutField`, `toldCutField`, `sheetFieldFor`, `roundFieldFor` and
 * the loaded event's `cutField` are it, asked on the database's rows or on rows already in hand. It had been worked out again at
 * nine places, each from "has the cut been made" and the round's cards, and three readers of the tee sheet asked nobody: that is
 * how five players who missed a cut were sent a tee time.
 */
const ROOT = join(process.cwd(), "src");
const files = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap((n) => {
    const p = `${dir}/${n}`;
    if (n === "__tests__") return [];
    return statSync(join(ROOT, p)).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
const TREE = ["app", "components", "lib"].flatMap(files).map((path) => ({ path, text: readSource("src", path) }));
const naming = (re: RegExp) => TREE.filter((f) => re.test(f.text)).map((f) => f.path).sort();

describe("who is in a round a cut was made into", () => {
  it("only these ask whether a cut was made, and none of them says who is in the round", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(naming(/\bcut(HasBeenMade|IsRecorded)\(/)).toEqual([
      "lib/domain/cut-field.ts", //           the answer itself
      "lib/domain/cut-ready.ts", //           where the question is defined
      "lib/services/club-events.ts", //       which rounds to read cards for; who is in them is `cutFieldOf`, below
      "lib/services/cut-now.ts", //           which cut to work out again and hold against its cards
      "lib/services/tournament-facts.ts", //  the name of the round it was made on
    ]);
  });

  it("a recorded cut's date is read only where it is written, or to say the cut was made", () => {
    // Not a column in a `select` (`cutMadeAt: true`): a value read from a row.
    expect(naming(/\.cutMadeAt\b/)).toEqual([
      "app/actions/tournament.ts", //    a tie already settled is not settled again
      "lib/domain/cut-ready.ts",
      "lib/services/cut-record.ts", //   writes it
      "lib/services/stroke-cut.ts", //   writes it
    ]);
  });

  /** Every file that opens a stored tee sheet, and what it does about players the cut left out. */
  const ASKS = /\b(cutFieldOf|strokeCutField|toldCutField|sheetFieldFor|sheetCutRefusal|cutField)\(/;
  const EXCUSED: Record<string, string> = {
    "app/(app)/stages/page.tsx": "how many groups and the first time, from the sheet, no name",
    "components/money/GroupGames.tsx": "a group's game goes by the group's name on the sheet",
    "app/actions/side-games.ts": "whether a game's name is a group's",
    "app/actions/skins.ts": "whether a game's name is a group's, and who is in it",
    "lib/domain/pot-audience.ts": "whose money a group's game is",
    "lib/services/expenses.ts": "whose money a group's game is",
    "lib/services/skins-pot.ts": "whose money a group's game is",
    "lib/services/game-access.ts": "who may run a group's game",
    "lib/services/game-people.ts": "whether a game's name is a group's, for who a start may name",
    "lib/domain/match-start.ts": "the hole a match went off",
    "lib/services/teams.ts": "the hole a match went off",
    "lib/domain/tee-sheet.ts": "the parser",
    "lib/domain/tee-sheet-moves.ts": "whether a stored sheet may be shown, told the round's field by both doors that ask (`sheetFieldFor`)",
    "lib/registration.ts": "whether a player is drawn, for a withdrawal",
    "lib/services/field-change.ts": "the last time on a sheet, for a late entry",
    "lib/services/messaging.ts": "who is in a group's conversation",
    "app/(player)/me/card/page.tsx": "whose scores kept on this phone are for a player the reader is not drawn with now",
    "lib/domain/who-was-drawn-together.ts": "who was drawn together, then and now, whatever became of them",
    "lib/services/publish-lines.ts": "the first round's first time and its interval, for the new Publish box's line: no name is read, and no cut is made into a first round",
    "lib/services/scores-not-taken.ts": "why scores a phone sent are not written: the club is told them, a missed cut or not",
  };

  it("every reader of a tee sheet asks it, or is excused here by name", () => {
    const readers = TREE.filter((f) => /\bparseTeeSheet\(/.test(f.text));
    expect(readers.filter((f) => !ASKS.test(f.text)).map((f) => f.path).sort()).toEqual(Object.keys(EXCUSED).sort());
    // Control: the sheet's own screens, the paper and the phone are among those that ask.
    const asking = readers.filter((f) => ASKS.test(f.text)).map((f) => f.path);
    expect(asking).toEqual(expect.arrayContaining(["app/(app)/foursomes/page.tsx", "app/actions/tee-sheet.ts", "lib/services/publish-to-players.ts", "lib/services/print-kit.ts", "lib/services/me.ts", "lib/services/group-keeping.ts"]));
  });

  it("the board, the pots, the notices and the single match ask it too", () => {
    for (const path of ["lib/services/tournament.ts", "lib/services/round-field.ts", "lib/services/single-match.ts", "lib/services/tee-time-notify.ts", "lib/services/club-events.ts", "app/actions/play.ts"]) {
      expect(ASKS.test(readSource("src", path)), path).toBe(true);
    }
  });
});
