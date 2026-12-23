import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * RF-14, THE SOURCE HALF (the Golf Product Lead's ruling "The allowance refusal on Rounds & formats", 23 Dec 2026, rule 2 and "For
 * the Principal Engineer"): EVERY "You pressed X" A DOOR CAN ANSWER QUOTES TEXT THAT SCREEN DRAWS, AND "Use the standard" IS ONE
 * CONSTANT, read by the button and by the refusal. Hard case written before the build, by the Test Engineer, not the builder. The
 * screen half (each refusal, as pressed, names a button drawn at that moment) is `piece-d-rounds-formats-words.audit.test.ts`.
 *
 *   RF-14a  the button's words "Use the standard" are written ONCE in the app's code, as an exported constant: RED on 3b388da95
 *           (SetupRow draws them as its own JSX text, and no constant holds them)
 *   RF-14b  the shut line's button (`SetupRow`) and the refusal (the door that answers it, or the words' own file) both read that
 *           constant: RED on 3b388da95 (there is none)
 *   RF-14c  control: "You pressed" is said by one function (`pressedOverUnseen`), whose callers are the allowance door alone
 *           (`teams.ts`, and `seen-figure.ts` itself if it builds on it): a new caller is a new screen whose button must be checked
 *           here first (green before and after)
 *   RF-14d  control: every "Back to ..." the door says is built from `allowanceBackWords`, the function both Back buttons read
 *           (`RoundAllowance`, `RoundTeamScoring`): never a copy of its own (green before and after)
 *
 *   npx vitest run piece-d-rounds-formats-words-guard
 */

const WORDS = "Use the standard";
const SETUP_ROW = "src/components/room/SetupRow.tsx";
const THE_WORDS = "src/lib/domain/seen-figure.ts";
const DOOR = "src/app/actions/teams.ts";
const BACK_BUTTONS = ["src/components/RoundAllowance.tsx", "src/components/RoundTeamScoring.tsx"];
const ROOTS = ["src/app", "src/components", "src/lib"];

/** Every file of the app's own code: tests and their helpers out. */
function appFiles(): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== "__tests__" && entry.name !== "node_modules") walk(path);
      } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) found.push(path);
    }
  };
  for (const root of ROOTS) walk(root);
  return found;
}

/** The places the button's words stand alone in code: a whole string ("Use the standard") or a whole JSX text ("> Use the standard <"). */
const WHOLE = new RegExp(`(["'\`])${WORDS}\\1|>\\s*${WORDS}\\s*<`, "g");
/** `export const NAME = "Use the standard"`, its type or `as const` allowed. */
const DEFINED = new RegExp(`export const (\\w+)\\s*(?::\\s*[\\w.]+\\s*)?=\\s*(["'\`])${WORDS}\\2`);
const uses = (source: string, name: string) => source.match(new RegExp(`\\b${name}\\b`, "g"))?.length ?? 0;

/** Who calls `pressedOverUnseen(` (its definition, `pressedOverUnseen = (`, is no call). */
const pressedCallers = (files: readonly string[]): string[] => files.filter((f) => /\bpressedOverUnseen\(/.test(readSource(f)));

describe("RF-14 every 'You pressed X' quotes a button the screen draws, and 'Use the standard' is one constant", () => {
  it("RF-14a the button's words are written once in the app's code, as an exported constant", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const sites = appFiles().flatMap((f) => (readSource(f).match(WHOLE) ?? []).map((hit) => `${f}: ${hit.replace(/\s+/g, " ")}`));
    expect(sites, "\"Use the standard\" is written in more than one place, or nowhere: the button and the refusal could say different things").toHaveLength(1);
    const [file] = sites[0].split(": ");
    expect(readSource(file), "the one place the words are written is not an exported constant").toMatch(DEFINED);
  });

  it("RF-14b the shut line's button and the refusal both read that constant", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = appFiles();
    const home = files.find((f) => DEFINED.test(readSource(f)));
    expect(home, "no exported constant holds \"Use the standard\" (RF-14a)").toBeDefined();
    const name = DEFINED.exec(readSource(home ?? ""))?.[1] ?? "";
    /** Uses of the constant in a file, its own definition left out. */
    const read = (f: string) => uses(readSource(f), name) - (f === home ? 1 : 0);
    expect(read(SETUP_ROW), `the shut line's button does not read ${name}: it has words of its own`).toBeGreaterThan(0);
    const refusal = [...new Set([THE_WORDS, ...pressedCallers(files)])];
    expect(
      refusal.some((f) => read(f) > 0),
      `the refusal ("You pressed Use the standard") does not read ${name}: neither ${refusal.join(" nor ")} uses it`,
    ).toBe(true);
  });

  it("RF-14c control: 'You pressed' is said by one function, and the allowance door is its one caller", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = appFiles();
    expect(files, "STAGING: the sweep found no app files, so it proves nothing").toContain(DOOR);
    expect(readSource(THE_WORDS), "the words' own file no longer says \"You pressed\" in one function").toMatch(/export const pressedOverUnseen\s*=\s*\(/);
    const said = files.filter((f) => f !== THE_WORDS && /You pressed /.test(readSource(f)));
    expect(said, "\"You pressed\" is written outside its one function: a second copy can name a button no screen draws").toEqual([]);
    const callers = pressedCallers(files).filter((f) => f !== THE_WORDS);
    expect(callers, "a new door answers \"You pressed ...\": check here that its screen draws the button it names, then add it").toEqual([DOOR]);
  });

  it("RF-14d control: every 'Back to ...' the door says is built from allowanceBackWords, as both Back buttons are", () => {
    const door = readSource(DOOR);
    const backs = door.match(/(["'`])Back to [^"'`]*/g) ?? [];
    expect(backs.length, "STAGING: the door says no \"Back to ...\" at all, so this proves nothing").toBeGreaterThan(0);
    for (const back of backs) {
      const hole = /^`Back to \$\{(\w+)\}$/.exec(back)?.[1];
      expect(hole, `the door says "${back}", not the words of allowanceBackWords`).toBeDefined();
      expect(door, `the door's ${hole ?? ""} is not the answer of allowanceBackWords`).toMatch(new RegExp(`\\b${hole ?? "-"}\\s*=\\s*allowanceBackWords\\(`));
    }
    for (const screen of BACK_BUTTONS) {
      const source = readSource(screen);
      const hole = /`Back to \$\{(allowanceBackWords\(|\w+\})/.exec(source)?.[1];
      expect(hole, `${screen} draws its allowance Back button from no hole`).toBeDefined();
      if (hole && hole.endsWith("}")) {
        expect(source, `${screen}'s Back words are not the answer of allowanceBackWords`).toMatch(new RegExp(`\\b${hole.slice(0, -1)}\\s*=\\s*allowanceBackWords\\(`));
      }
    }
  });
});
