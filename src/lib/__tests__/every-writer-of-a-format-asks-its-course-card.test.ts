import { readdirSync } from "node:fs";
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * EVERY WRITER OF A ROUND'S FORMAT ASKS WHETHER ITS COURSE CARD CAN SCORE IT (golf ruling, 24 Dec 2026, thirteenth sheet, 1).
 *
 * A published gross medal at a course with no stroke index was made Stableford, and nobody was told. There are several presses that do
 * it, so they are found from source: every write of a round whose data holds a format or a scoring basis, by name, through a value
 * named earlier in the function, or handed in. Each asks `cardStopsTheChange` before it writes, or is named here with the fact that
 * makes the question somebody else's. Whether the answer is right is `a-format-that-needs-a-card-its-course-lacks.audit.test.ts`.
 */
const NOT_A_CHANGE: Record<string, string> = {
  "actions/tournament.ts addStage": "a new round, never refused: it says at once where its course's card cannot score it (24o-6), Home names its course, and its first card is refused (3a)",
  "actions/setup-suggest.ts applySetupProposal": "new rounds, as addStage's: publishing stops on them, and after it their first card is refused (3a)",
  "actions/tournament.ts cloneEvent": "a copy is a draft: publishing stops on it",
  "actions/tournament.ts createTournament": "a new tournament is a draft: publishing stops on it",
  "actions/match-setup.ts createMatch": "a casual round, whose card is Score entry's own question",
  "services/demo-club.ts buildFinished": "the demo club, at a course seeded with its whole card",
  "services/demo-club.ts buildToday": "the demo club, at a course seeded with its whole card",
  "actions/tee-sheet.ts showSheet": "handed the tee sheet alone, and its parameter's type holds no other field",
};

const WRITE = /^(create|createMany|update|updateMany|upsert)$/;
const HOLDS_A_FORMAT = /(?<![.\w])(format|scoringBasis)\s*[:,}]|\b(carriedForm|roundAsFormat)\(/;

function every<T extends ts.Node>(root: ts.Node, is: (n: ts.Node) => n is T): T[] {
  const found: T[] = [];
  const walk = (n: ts.Node): void => {
    if (is(n)) found.push(n);
    ts.forEachChild(n, walk);
  };
  walk(root);
  return found;
}

/** A name standing for the data, or for part of it: `data`, `data: named`, `...named`. */
const standsForData = (n: ts.Node): n is ts.Identifier => {
  if (!ts.isIdentifier(n)) return false;
  const p = n.parent;
  if (ts.isSpreadAssignment(p)) return true;
  if (ts.isShorthandPropertyAssignment(p)) return n.text === "data";
  return ts.isPropertyAssignment(p) && p.initializer === n && p.name.getText() === "data";
};

interface Writer {
  name: string;
  asks: boolean;
}

function writersIn(file: string, text: string): Writer[] {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out: Writer[] = [];
  for (const call of every(src, ts.isCallExpression)) {
    const callee = call.expression;
    if (!ts.isPropertyAccessExpression(callee) || !WRITE.test(callee.name.text)) continue;
    if (!ts.isPropertyAccessExpression(callee.expression) || callee.expression.name.text !== "stage") continue;
    let fn: ts.FunctionDeclaration | null = null;
    for (let n: ts.Node = call.parent; n; n = n.parent) if (ts.isFunctionDeclaration(n)) fn = n;
    const inside: ts.Node = fn ?? src;
    const seen = new Set<string>();
    /** What the data says, with every name in it read back to where the function made it. One nobody made here was handed in, and may hold anything. */
    const said = (node: ts.Node): string => {
      let words = node.getText();
      for (const id of every(node, standsForData)) {
        if (seen.has(id.text)) continue;
        seen.add(id.text);
        const made = every(inside, ts.isVariableDeclaration).filter((d) => d.name.getText() === id.text);
        const from = made.flatMap((d) => (d.initializer ? [d.initializer] : []));
        words += from.length > 0 && from.length === made.length ? from.map((f) => ` ${said(f)}`).join("") : ` format: ${id.text}`;
      }
      return words;
    };
    const [arg] = call.arguments;
    if (!arg) continue;
    const data: ts.Node[] = ts.isObjectLiteralExpression(arg)
      ? arg.properties.filter((p) => ["data", "create", "update"].includes(p.name?.getText() ?? ""))
      : [arg];
    if (!HOLDS_A_FORMAT.test(data.map(said).join(" "))) continue;
    const before = text.slice(inside.getStart(), call.getStart());
    out.push({ name: `${file} ${fn?.name?.text ?? "?"}`, asks: /\bcardStopsTheChange\(/.test(before) });
  }
  return out;
}

const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return e.name === "__tests__" ? [] : filesUnder(`${dir}/${e.name}`);
    return /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [];
  });
const short = (path: string) => path.replace(/^src\/(app|lib)\//, "");

describe("a published round is not made one its course card cannot score", () => {
  let texts: { path: string; text: string }[] = [];
  let writers: Writer[] = [];
  beforeAll(() => {
    texts = filesUnder("src").map((path) => ({ path, text: readSource(path) }));
    writers = texts.filter(({ text }) => /\bstage\s*\.\s*(create|update|upsert)/.test(text)).flatMap(({ path, text }) => writersIn(short(path), text));
  }, WHOLE_TREE_SWEEP_TIMEOUT);

  it("CONTROL: the sweep finds the presses that change a round already there, and each asks", () => {
    for (const name of ["actions/tournament.ts setStageFormat", "actions/tournament.ts setStageScoringBasis", "actions/rounds.ts saveRound", "services/cup-lineup.ts cupFormatOn"]) {
      expect(writers, name).toContainEqual({ name, asks: true });
    }
  });

  it("CONTROL: it sees a writer that never asks, one that asks too late, and one whose data is made or handed in out of sight", () => {
    const planted = `
      export async function never(id: string) { await prisma.stage.update({ where: { id }, data: { format: "Stableford" } }); }
      export async function tooLate(id: string) { await tx.stage.updateMany({ where: { id }, data: { scoringBasis: "net" } }); await cardStopsTheChange(tx, {}); }
      export async function madeEarlier(id: string) { const next = roundAsFormat(stage, to); const data = { ...next }; await tx.stage.update({ where: { id }, data }); }
      export async function handedIn(id: string, data: Data) { await tx.stage.update({ where: { id }, data }); }
      export async function asks(id: string) { if (await cardStopsTheChange(tx, {})) return; await tx.stage.update({ where: { id }, data: { format: "Skins" } }); }
      export async function anotherField(id: string) { const s = { format: "x" }; await tx.stage.update({ where: { id, format: s.format }, data: { playedOn: s.format } }); }
    `;
    expect(writersIn("zz.ts", planted)).toEqual([
      { name: "zz.ts never", asks: false },
      { name: "zz.ts tooLate", asks: false },
      { name: "zz.ts madeEarlier", asks: false },
      { name: "zz.ts handedIn", asks: false },
      { name: "zz.ts asks", asks: true },
    ]);
  });

  it("each asks before it writes, or is named with the reason it need not", () => {
    const silent = writers.filter((w) => !w.asks && !(w.name in NOT_A_CHANGE)).map((w) => w.name);
    expect(silent, "ask cardStopsTheChange(...) before the write, or name it above with its reason").toEqual([]);
  });

  it("a name above is still a writer, and still does not ask", () => {
    const still = writers.filter((w) => !w.asks).map((w) => w.name);
    for (const name of Object.keys(NOT_A_CHANGE)) expect(still, name).toContain(name);
  });

  it("no round is written inside another write, where the sweep would not see it", () => {
    const nested = /\bstages:\s*\{\s*(create|createMany|update|updateMany|upsert|connectOrCreate)\b/;
    expect(nested.test("data: { stages: { create: [{ format }] } }")).toBe(true);
    expect(texts.filter(({ text }) => nested.test(text)).map(({ path }) => path)).toEqual([]);
  });
});
