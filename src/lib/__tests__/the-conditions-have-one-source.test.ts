import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * THE CONDITIONS OF PLAY HAVE ONE SOURCE (RD-08). The card a secretary sets them on and the sheet a player reads are the same terms:
 * `tournamentTerms` words them, `termsFor` gathers them for the card, and no component works one out or types a figure of its own. A
 * second producer is how a card and a rules page come to disagree.
 */
const SRC = join(process.cwd(), "src");
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === "__tests__" ? [] : e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
const named = (file: string) => file.slice(SRC.length + 1).split("\\").join("/");
/** A file by its path under `src`, without its comments. */
const code = (file: string) => readSource("src", file);

describe("one source for the conditions of play", () => {
  it("the terms are worded by one rule, asked by the two rules pages and the card's one reader", () => {
    const callers = files(SRC).map(named).filter((f) => /\btournamentTerms\(/.test(code(f))).sort();
    expect(callers).toEqual(["app/(app)/rules/page.tsx", "app/(player)/me/rules/page.tsx", "lib/rules.ts", "lib/services/round-terms.ts"]);
  });

  it("no component asks for them, so none can word its own", () => {
    const asks = files(join(SRC, "components")).map(named).filter((f) => /\b(tournamentTerms|termsFor)\b/.test(code(f)));
    expect(asks).toEqual([]);
  });

  it("the card's own files type no percentage but the 100% the Rules name for a small field", () => {
    const card = ["components/rounds/RoundsCard.tsx", "components/rounds/RoundsEditors.tsx", "components/rounds/RoundsMore.tsx", "lib/domain/rounds-rows.ts", "lib/domain/round-draft.ts", "lib/services/round-terms.ts"];
    const typed = card.flatMap((f) => [...code(f).matchAll(/\b(\d+) ?%/g)].map((m) => `${f}: ${m[1]}%`));
    expect(typed).toEqual(["components/rounds/RoundsCard.tsx: 100%", "lib/domain/rounds-rows.ts: 100%"]);
  });

  it("the words of a countback are the terms', never the card's", () => {
    // The ladder is written once, in the rule. The card cuts its own line out of that sentence.
    expect(code("lib/domain/rounds-rows.ts")).not.toMatch(/last 9, 6/i);
    expect(code("components/rounds/RoundsCard.tsx")).not.toMatch(/last 9, 6/i);
    // CONTROL: it is in the rule.
    expect(code("lib/rules.ts")).toMatch(/last 9, 6 and 3 holes/);
  });
});
