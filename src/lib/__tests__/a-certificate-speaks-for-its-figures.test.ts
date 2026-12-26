import { readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A CERTIFICATE SPEAKS FOR THE FIGURES IT WAS GIVEN FOR (Rule 3.3b(2), ruled 26 Dec 2026), held where the source is.
 *
 * A flagged card keeps its certificate, and a mark in front of the signer says that it still speaks for the card (`stillSpeaks`). So:
 * - every write of a stroke card's figures sits in a function named here, and the two that write over a card there already say what
 *   becomes of its certificate in the same statement. A third is written into one of them, or answers that and is named here;
 * - the record says who signed through `signerOf`, for the mark is no part of a name.
 *
 * What the rule does is `card-approval.test.ts`; what the rows then hold is `a-card-changed-while-flagged.audit.test.ts`. It reads the
 * model's name in the call: raw SQL, or a table handed on under another name, is not seen.
 */
const WRITER = "src/lib/services/scorecard-write.ts";
const DESK = "src/app/actions/tournament.ts";
const RULE = "src/lib/domain/card-approval.ts";

/** The two that write figures over a card that is there. */
const OVER_A_CARD = [`${DESK}: importScores`, `${WRITER}: swapCard`];
/** Those that begin a card, by an insert: a new row has no certificate. The two above begin one too, where there is none. */
const BEGIN_A_CARD = [`${DESK}: clearRoundScores`, `${DESK}: importScores`, "src/lib/services/regroup.ts: generateCutRound", `${WRITER}: swapCard`, "src/lib/services/stroke-cut.ts: applyStrokeCut"];
/** Every file that names the signer. A new one reads this first: said to a person, it goes through `signerOf`. */
const NAME_THE_SIGNER = [DESK, "src/app/play/page.tsx", RULE, "src/lib/services/me.ts", WRITER, "src/lib/services/scores-shown.ts"];

const WRITE = /\.scorecard\.(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert)\s*\(/g;
const FUNCTION = /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\(/gm;

/** From an opening bracket to the one that closes it. */
function inBrackets(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if ("({[".includes(src[i])) depth += 1;
    else if (")}]".includes(src[i]) && --depth === 0) return src.slice(open, i + 1);
  }
  return src.slice(open);
}
/** A write without its `where`: what is put in the row. */
function dataOf(call: string): string {
  const where = /\bwhere\s*:\s*\{/.exec(call);
  return where === null ? call : call.replace(inBrackets(call, where.index + where[0].length - 1), () => "{}");
}
/** Its figures by name, or a row this cannot see into: one handed over whole, or spread by its name. */
const FIGURES = /\bstrokes\s*[:,}]|\b(?:data|update|create)\s*:\s*[A-Za-z_$]|\.\.\.[A-Za-z_$][\w$.]*\s*[,}\]]/;

/** Every write of a stroke card's figures: the function it is in, and whether it can land on a card that is there. */
function figuresWrittenIn(src: string): { name: string; over: boolean; data: string }[] {
  const names = [...src.matchAll(FUNCTION)].map((m) => ({ at: m.index, name: m[1] ?? m[2] }));
  return [...src.matchAll(WRITE)].flatMap((m) => {
    const data = dataOf(inBrackets(src, m.index + m[0].length - 1));
    return FIGURES.test(data) ? [{ name: names.filter((f) => f.at < m.index).at(-1)?.name ?? "", over: !m[1].startsWith("create"), data }] : [];
  });
}

/** Where the signer is said, in the record or in any other sentence, with the mark still on. */
function saidWithTheMark(src: string): string[] {
  const read = src.replace(/\bsignerOf\([\w$.?]*\bcertifiedBy\)/g, "signer");
  const calls = [...read.matchAll(/\b(?:nameForTheRecord|logAudit)\(/g)].map((m) => inBrackets(read, m.index + m[0].length - 1));
  return [...calls.filter((call) => /\bcertifiedBy\b/.test(call)), ...(read.match(/\$\{[^}]*\bcertifiedBy\b[^}]*\}/g) ?? [])];
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}
const sources = new Map<string, string>();
beforeAll(() => {
  for (const file of sourceFiles("src")) sources.set(file, readSource(file));
}, WHOLE_TREE_SWEEP_TIMEOUT);
const written = (over: boolean) =>
  [...new Set([...sources].flatMap(([file, src]) => figuresWrittenIn(src).filter((w) => w.over === over).map((w) => `${file}: ${w.name}`)))].sort();

describe("every write of a stroke card's figures says what becomes of its certificate", () => {
  it("over a card that is there, only the two named here write", () => {
    expect(written(true), "write it through `writeScorecard`, or say in the same statement what the certificate is then, and name it here").toEqual(OVER_A_CARD);
  });

  it("and a card is begun only by an insert, in a function named here", () => {
    expect(written(false)).toEqual(BEGIN_A_CARD);
  });

  it("each of the two says it in the statement that writes the figures", () => {
    const [desk] = figuresWrittenIn(sources.get(WRITER)!).filter((w) => w.over);
    expect(desk.data).toMatch(/\.\.\.\(underFlag \? \{ certifiedBy: signerOf\(existing\.certifiedBy\) \} : \{\}\)/);
    const [file] = figuresWrittenIn(sources.get(DESK)!).filter((w) => w.over);
    expect(file.data).toMatch(/\bstrokes: json, pickUpMarks, \.\.\.returning \}/);
    expect(sources.get(DESK)).toMatch(/const returning = status \? \{ status, \.\.\.returnedBy \} : underFlag \? \{ certifiedBy: underAFlag\(returnedBy\.certifiedBy\), certifiedAt: returnedBy\.certifiedAt \} : \{\};/);
  });

  it("CONTROL: a third writer is seen however it is written, and a status alone or a `where` that names the figures is not one", () => {
    const seen = (call: string) => figuresWrittenIn(`export async function zz() {\n  await prisma.${call};\n}`).map((w) => [w.name, w.over]);
    for (const call of ["scorecard.update({ where: { id }, data: { strokes: json } })", "scorecard.updateMany({ where, data: { strokes } })", "scorecard.update({ where: { id }, data: row })", "scorecard.update({ where: { id }, data: { ...row } })", "scorecard.upsert({ where: { id }, update: { strokes }, create: { strokes } })"]) {
      expect(seen(call), call).toEqual([["zz", true]]);
    }
    expect(seen("scorecard.createMany({ data: ids.map((id) => ({ playerId: id, strokes: blank })) })")).toEqual([["zz", false]]);
    for (const call of ["scorecard.updateMany({ where: { id, strokes: was }, data: { status: \"approved\" } })", "teamScorecard.update({ where: { id }, data: { strokes } })"]) expect(seen(call), call).toEqual([]);
  });
});

describe("who signed is read through `signerOf` wherever it is said", () => {
  it("in the record, and in any sentence", () => {
    expect([...sources].flatMap(([file, src]) => saidWithTheMark(src).map((said) => `${file}: ${said}`))).toEqual([]);
  });

  it("the files that name the signer are these, and Certify writes the presser through it", () => {
    expect([...sources].filter(([, src]) => /\bcertifiedBy\b/.test(src)).map(([file]) => file).sort()).toEqual([...NAME_THE_SIGNER].sort());
    expect(sources.get(WRITER)).toMatch(/\{ certifiedBy: signerOf\(input\.by\), certifiedAt: new Date\(\) \}/);
    expect(sources.get(WRITER)!.match(/\bnameForTheRecord\(signerOf\(/g), "opened, and a flag taken back").toHaveLength(2);
  });

  it("CONTROL: said with the mark still on is seen, in the record and in a sentence, and said without it is not", () => {
    for (const said of ["nameForTheRecord(existing.certifiedBy)", "await logAudit(eventId, \"card.open\", card.certifiedBy)", "`${row.certifiedBy} had certified it.`"]) expect(saidWithTheMark(said), said).not.toEqual([]);
    for (const said of ["nameForTheRecord(signerOf(existing.certifiedBy))", "`${signerOf(row.certifiedBy)} had certified it.`", "stillSpeaks(now.certifiedBy)"]) expect(saidWithTheMark(said), said).toEqual([]);
  });
});
