import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { oneId } from "@/lib/domain/one-id";
import { isActionFile, reader, type Door, type Files } from "./ids-a-page-sends";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * AN ID A PAGE SENDS IS READ AS ONE ID, AT EVERY SERVER ACTION (24 Dec 2026).
 *
 * An action is a public endpoint and its types are erased: `teeId: string` is a wish. So an action reads each argument as one id
 * before a query that finds or changes rows by it is given it (`oneId`, `domain/one-id.ts`), and a write names the row that was
 * read and the club or tournament it is in.
 *
 * YOU ARE HERE BECAUSE THE FIRST TEST NAMED YOUR ACTION. It is one line. Put it first in the action:
 *
 *     stageId = oneId(stageId) ?? "";
 *
 * or, where the argument may be left out and empty means "none", after you have asked who is pressing:
 *
 *     if (teeId && oneId(teeId) === null) return { ok: false, error: "Those tees aren't on that course." };
 *
 * The other shapes that are accepted, and what this cannot follow, are at the top of `ids-a-page-sends.ts`, which does the reading.
 * `a-press-writes-only-the-row-it-names.audit.test.ts` presses five doors on real rows.
 */

function sources(dir: string, out: Files = new Map()): Files {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name.startsWith(".")) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) sources(path, out);
    else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) out.set(path, readSource(path));
  }
  return out;
}

const tree = sources("src");
const actionFiles = [...tree].filter(([, source]) => isActionFile(source)).map(([path]) => path);
const doorsOf = (files: Files, paths: readonly string[] = actionFiles): Door[] => {
  const read = reader(files);
  return paths.flatMap((path) => read.doorsIn(path));
};
const named = (doors: readonly Door[]) => [...new Set(doors.map((d) => `${d.door} (${d.sent})`))].sort();
const inWords = (d: Door) =>
  `${d.door} hands \`${d.sent}\` to a query (${d.reaches}) without reading it as one id. First in the action: ` +
  `${d.sent.includes(".") ? `check \`oneId(${d.sent})\`` : `\`${d.sent} = oneId(${d.sent}) ?? "";\``} (@/lib/domain/one-id), or refuse it where empty means "none".`;

/** Doors another piece of work is changing: each takes its line when the two are joined. The entry goes in the same change. */
const JOINS_LATER = ["tournament.ts:clearRoundScores (stageId)"];

describe("an id a page sends", () => {
  it(
    "is read as one id at every action, before a query is given it",
    () => {
      const doors = doorsOf(tree).filter((d) => !JOINS_LATER.includes(`${d.door} (${d.sent})`));
      expect(doors.map(inWords)).toEqual([]);
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );

  it(
    "and the list of doors that take their line later names only doors that still need it",
    () => {
      const now = named(doorsOf(tree));
      expect(JOINS_LATER.filter((d) => !now.includes(d)), "it reads its id now: take it off JOINS_LATER").toEqual([]);
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );

  it("`oneId` is the string itself, or null", () => {
    expect(oneId("cm4x")).toBe("cm4x");
    expect(oneId("")).toBe("");
    for (const other of [undefined, null, 7, true, ["cm4x"], { id: "cm4x" }]) expect(oneId(other)).toBeNull();
  });
});

describe("CONTROL: the reader sees a door", () => {
  it("finds the action files, and their actions", () => {
    expect(actionFiles.length).toBeGreaterThanOrEqual(50);
    const read = reader(tree);
    expect(actionFiles.flatMap((path) => read.actionsIn(path)).length).toBeGreaterThanOrEqual(300);
    expect(read.actionsIn("src/app/actions/courses.ts")).toEqual(expect.arrayContaining(["saveTee", "deleteTee"]));
  });

  /** The real door with its line taken out again, everything else as it is: named, and nothing else is. */
  it.each([
    ["courses.ts", `  courseId = oneId(courseId) ?? "";\n  if (teeId && oneId(teeId) === null) return { ok: false, error: "Tees not found." };\n`, ["courses.ts:saveTee (courseId)", "courses.ts:saveTee (teeId)"]],
    ["courses.ts", `  teeId = oneId(teeId) ?? "";\n`, ["courses.ts:deleteTee (teeId)"]],
    ["contests.ts", `  contestId = contest.id;\n`, ["contests.ts:setContestEntrants (contestId)"]],
    ["contests.ts", `  contestId = (await contestInEvent(eventId, contestId)).id;\n`, ["contests.ts:setContestWinners (contestId)"]],
    ["expenses.ts", `  expenseId = oneId(expenseId) ?? "";\n  const { session, isStaff, eventId } = await requireEventSession();\n\n  const existing = await prisma.expense.findFirst({\n    where: { id: expenseId, eventId },\n    select: { id: true, createdBy: true, ...EXPENSE_HELD },`, ["expenses.ts:updateExpense (expenseId)"]],
  ])("a door of %s put back as it was is named", (file, line, doors) => {
    const path = `src/app/actions/${file}`;
    const source = (tree.get(path) ?? "").replace(/\r\n/g, "\n");
    expect(source.split(line), "STAGING: the line this takes out is not there once").toHaveLength(2);
    const without = line.includes("prisma.expense") ? line.slice(line.indexOf("\n") + 1) : "";
    expect(named(doorsOf(new Map([...tree, [path, source.replace(line, () => without)]]), [path]))).toEqual(doors);
  });

  const action = (body: string, args = "teeId: string") => `"use server";\nimport { putAway, isOne } from "@/lib/zz-shelf";\nexport async function zzDoor(${args}) {\n${body}\n}\n`;
  const shelf = [
    `export async function putAway(eventId: string, tee: string) {\n  await prisma.tee.deleteMany({ where: { id: tee, eventId } });\n}`,
    `export async function readTee(tee: string) {\n  return prisma.tee.findUnique({ where: { id: tee } });\n}`,
    `export const isOne = (v: unknown): v is string => typeof v === "string" && v !== "";`,
  ].join("\n");
  const said = (source: string) =>
    named(doorsOf(new Map([["src/app/actions/zz.ts", source], ["src/lib/zz-shelf.ts", shelf]]), ["src/app/actions/zz.ts"]));

  it.each([
    ["given straight to a query", `  await prisma.tee.updateMany({ where: { id: teeId }, data: { name: "" } });`],
    ["given by its own name", `  await prisma.tee.deleteMany({ where: { teeId } });`],
    ["given under another name", `  const chosen = teeId ?? "";\n  await prisma.tee.findFirst({ where: { id: chosen } });`],
    ["given in a filter made first", `  const where = { id: teeId, eventId: "e" };\n  await prisma.tee.findMany({ where });`],
    ["given inside a transaction", `  await prisma.$transaction(async (tx) => {\n    await tx.tee.deleteMany({ where: { AND: [{ id: teeId }] } });\n  });`],
    ["given to a function in another file", `  await putAway("e", teeId);`],
    ["given to a relation's own filter", `  await prisma.course.findUnique({ where: { id: "c" }, include: { tees: { where: { id: teeId } } } });`],
    ["found by one query and then given to another", `  const tee = await prisma.tee.findFirst({ where: { id: String(teeId) } });\n  if (!tee) return;\n  await prisma.tee.deleteMany({ where: { id: teeId } });`],
    ["checked, and the answer not acted on", `  if (typeof teeId !== "string") console.log("odd");\n  await prisma.tee.deleteMany({ where: { id: teeId } });`],
    ["checked only after", `  await prisma.tee.deleteMany({ where: { id: teeId } });\n  if (typeof teeId !== "string") return;`],
  ])("an id %s is named", (_how, body) => {
    expect(said(action(body))).toEqual(["zz.ts:zzDoor (teeId)"]);
  });

  it("and one inside the object a form posts, by its own name", () => {
    expect(said(action(`  await prisma.tee.findFirst({ where: { id: input.teeId, courseId: String(input.courseId) } });`, "input: { teeId: string; courseId: string }"))).toEqual(["zz.ts:zzDoor (input.teeId)"]);
    expect(said(action(`  await prisma.tee.findFirst({ where: { id: teeId } });`, "{ teeId }: { teeId: string }"))).toEqual(["zz.ts:zzDoor (teeId)"]);
  });

  it.each([
    ["`oneId`", `  teeId = oneId(teeId) ?? "";\n  await prisma.tee.deleteMany({ where: { id: teeId } });`],
    ["`String`", `  await prisma.tee.deleteMany({ where: { id: String(teeId) } });`],
    ["a refusal of what may be left out", `  if (teeId && oneId(teeId) === null) return;\n  await prisma.tee.deleteMany({ where: { id: teeId } });`],
    ["a refusal by its type", `  if (typeof teeId !== "string" || !teeId) return;\n  await prisma.tee.deleteMany({ where: { id: teeId } });`],
    ["a refusal by a function that asks its type", `  if (!isOne(teeId)) return;\n  await prisma.tee.deleteMany({ where: { id: teeId } });`],
    ["a branch that asked its type", `  await prisma.tee.deleteMany({ where: { id: typeof teeId === "string" ? teeId : "" } });`],
    ["a read of one row by it", `  const tee = await prisma.tee.findUnique({ where: { id: teeId } });\n  if (!tee) return;\n  await prisma.tee.deleteMany({ where: { id: teeId } });`],
    ["the id of the row that was read", `  const tee = await prisma.tee.findUnique({ where: { id: teeId } });\n  await prisma.tee.deleteMany({ where: { id: tee.id } });`],
  ])("an id settled by %s is accepted", (_how, body) => {
    expect(said(action(body))).toEqual([]);
  });

  it("a read of one row by it in a function waited for is accepted, and in one nobody waits for is not", () => {
    const after = `  await prisma.tee.deleteMany({ where: { id: teeId } });`;
    const of = (call: string) => said(action(`  ${call};\n${after}`).replace("putAway, isOne", "readTee"));
    expect(of("await readTee(teeId)")).toEqual([]);
    expect(of("void readTee(teeId)")).toEqual(["zz.ts:zzDoor (teeId)"]);
  });
});
