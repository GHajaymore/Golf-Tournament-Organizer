import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * NO DOOR DECIDES BY ITSELF WHO IS IN WHOSE GROUP (24 Dec 2026).
 *
 * A player saves a stroke card at two doors: signed in, and at a round code. A card sent for a player who has since been moved out of the
 * scorer's group, withdrawn or had the card approved was met by whichever rule of the door came first (the cut, the closed round, the
 * group), refused as a stranger's, and the scores were lost with nobody told. `scoresNotTaken` (`services/scores-not-taken.ts`) is the one
 * verdict. It is only worth having where it is asked FIRST, and a door written later must ask it too:
 *
 *   1. every exported action that writes one player's card asks it, before any rule of whose card it is and before the write;
 *   2. no such action reads the tee sheet or compares a group itself: the two doors once gave two answers to one question;
 *   3. "were these two ever drawn together" is asked in one place, of the club's own record.
 *
 * Going red on a new door? Ask `scoresNotTaken` first, as `savePlayCard` does, and add the door to `DOORS`.
 */
const ACTIONS = join(process.cwd(), "src", "app", "actions");
const DOORS = ["play.ts savePlayCard", "tournament.ts saveScorecard"];

/** Every exported async function in a source string, with its body. */
function exported(src: string): { name: string; body: string }[] {
  return [...src.matchAll(/export async function (\w+)\s*\(/g)].map((m) => {
    const next = src.indexOf("\nexport ", m.index + 1);
    return { name: m[1], body: src.slice(m.index, next === -1 ? undefined : next) };
  });
}

const WRITES_A_CARD = /\bwriteScorecard\(/;
/** The doors' own rules, each of which answers for a player who has left the group: too late to ask who was in it when. */
const WHOSE_CARD = /\bawait (?:keeperGate|assertMayKeepCard|assertRoundOpen|assertInPublishedFoursome)\(/;
/** A group read or compared on the spot. */
const BY_ITSELF = /\b(?:parseTeeSheet|publishedFoursomes|partnersOf|mayWriteCard|onceDrawnTogether)\(|\bplayerIds\s*\.\s*(?:includes|some|every|indexOf)\(|\bteeGroupsWas\b/;

/** The actions of one file that write a player's card. */
export const cardDoors = (src: string): string[] => exported(src).filter((f) => WRITES_A_CARD.test(f.body)).map((f) => f.name);

/** Those that do not ask the one verdict first, or that answer the question of the group themselves. */
export function decideBySelf(src: string): string[] {
  return exported(src)
    .filter((f) => WRITES_A_CARD.test(f.body))
    .filter(({ body }) => {
      const asks = body.search(/\bawait scoresNotTaken\(/);
      const rules = [body.search(WHOSE_CARD), body.search(WRITES_A_CARD)].filter((at) => at !== -1);
      return asks === -1 || rules.some((at) => at < asks) || BY_ITSELF.test(body);
    })
    .map((f) => f.name);
}

const files = readdirSync(ACTIONS).filter((name) => /\.ts$/.test(name));
const source = (name: string): string => readSource("src", "app", "actions", name);

const SRC = join(process.cwd(), "src");
function sources(dir: string = SRC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.(test|spec)\./.test(name) ? [relative(process.cwd(), path).split("\\").join("/")] : [];
  });
}

describe("a door that saves a stroke card asks the club's one verdict first", () => {
  it("the two known doors are both seen, and there is no third", () => {
    expect(files.flatMap((name) => cardDoors(source(name)).map((action) => `${name} ${action}`)).sort()).toEqual(DOORS);
  });

  it("neither answers for a player out of the group by a rule of its own before it, nor reads a group itself", () => {
    expect(files.flatMap((name) => decideBySelf(source(name)).map((action) => `${name} ${action}`))).toEqual([]);
  });

  it("only the verdict asks who was ever drawn together", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const asks = sources().filter((file) => /\bonceDrawnTogether\(/.test(readSource(...file.split("/"))));
    expect(asks).toEqual(["src/lib/domain/who-was-drawn-together.ts", "src/lib/services/scores-not-taken.ts"]);
  });
});

describe("CONTROL: the sweep sees what it is for", () => {
  const door = (...lines: string[]): string => `export async function savesOne(card: Card) {\n${lines.map((l) => `  ${l}`).join("\n")}\n}\n`;
  const ASK = "const no = await scoresNotTaken({ eventId, stageId });";
  const WRITE = "return writeScorecard({ eventId, stageId });";

  it("a door that asks first is passed, and an action that writes no card is not a door", () => {
    expect(decideBySelf(door(ASK, "if (no) return no;", "await assertRoundOpen(eventId, stageId);", WRITE))).toEqual([]);
    expect(cardDoors(door("await keeperGate({ eventId });"))).toEqual([]);
  });

  it("a door that never asks, asks after a rule of its own, or asks after the write is seen", () => {
    expect(decideBySelf(door("await assertMayKeepCard(session, eventId, stageId, playerId);", WRITE))).toEqual(["savesOne"]);
    for (const rule of ["const kept = await keeperGate({ eventId });", "await assertMayKeepCard(session, eventId);", "await assertRoundOpen(eventId, stageId);"]) {
      expect(decideBySelf(door(rule, ASK, WRITE)), rule).toEqual(["savesOne"]);
    }
    expect(decideBySelf(door("const res = await writeScorecard({ eventId });", ASK, "return res;"))).toEqual(["savesOne"]);
  });

  it("a door that reads the group itself is seen, though it asks as well", () => {
    for (const own of ["const sheet = parseTeeSheet(stage.teeSheet);", "if (!group.playerIds.includes(playerId)) return refused;", "const was = stage.teeGroupsWas;"]) {
      expect(decideBySelf(door(ASK, own, WRITE)), own).toEqual(["savesOne"]);
    }
  });
});
