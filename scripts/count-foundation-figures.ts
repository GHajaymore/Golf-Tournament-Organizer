/**
 * READ-ONLY. Three counts the Golf Pro asked for BEFORE any fix rewrites data (6 Dec 2026). Prints counts and
 * ids only: no names, no emails, no player data (the repository is public and the output may be pasted).
 *
 *   (a) nine-hole course cards whose stroke index is NOT a permutation of 1..9
 *   (b) nine-hole handicap figures under Rule 6.1b's rounding of the half index to a tenth,
 *       `Math.floor((Math.round(i*10)+1)/2)/10`:
 *         b1  frozen nine-hole round handicaps worked off an eighteen-hole index whose half is NOT a whole
 *             tenth (the old unrounded half could have cost them a stroke)
 *         b2  stored nine-hole indexes (Player, Member) that are not a whole tenth (a half index pasted unrounded)
 *       The half index itself is NEVER stored: `indexForHoles` works it on every read. Only its consequences
 *       (`RoundHandicap.frozen`) and a typed nine-hole index are on disk, which is what b1 and b2 count.
 *   (c) Match cards (`Match.holes`) holding some holes but fewer than the round's length, not padded
 *
 *   DOTENV_CONFIG_PATH=<main checkout>/.env npx tsx scripts/count-foundation-figures.ts
 *   DOTENV_CONFIG_PATH=<main checkout>/.env npx tsx scripts/count-foundation-figures.ts --control
 *
 * `--control` seeds one zz-marked fixture per count into the LOCAL development database (it refuses any other
 * host), checks each count finds it, and deletes the fixture in a finally. It lives in
 * `count-foundation-figures-control.ts`; THIS file holds no write of any kind (a unit test greps for it).
 * Without `--control` the script only reads, and may be pointed at any database by someone who holds read
 * access to it.
 */
import "./build-database.mjs"; // FIRST: a preview build must never reach production
import "dotenv/config";
import { pathToFileURL } from "node:url";
import { PrismaClient } from "@prisma/client";

// ---------------------------------------------------------------- pure rules (exported for the unit test)

function numbers(json: string): number[] | null {
  try {
    const a = JSON.parse(json);
    return Array.isArray(a) && a.every((v) => typeof v === "number") ? (a as number[]) : null;
  } catch {
    return null;
  }
}

/** Why a nine-hole card's stroke index is not a permutation of 1..9, or "" when it is one. */
export type IndexFault = "" | "missing" | "wrong-length" | "eighteen-style" | "repeats-or-gaps";

export function nineHoleIndexFault(strokeIndex: string): IndexFault {
  const si = numbers(strokeIndex);
  if (!si || si.length === 0 || si.every((v) => v === 0)) return "missing";
  if (si.length !== 9) return "wrong-length";
  const sorted = [...si].sort((a, b) => a - b);
  if (sorted.every((v, i) => v === i + 1)) return "";
  if (si.some((v) => v > 9)) return "eighteen-style";
  return "repeats-or-gaps";
}

/** A card is a nine-hole card when its pars are exactly nine numbers. */
export function isNineHoleCard(pars: string): boolean {
  return numbers(pars)?.length === 9;
}

/** Rule 6.1b: half an eighteen-hole index, to the nearest tenth, .05 to the larger number. */
export function ruleHalfIndex(index: number): number {
  return Math.floor((Math.round(index * 10) + 1) / 2) / 10;
}

/** True when the old unrounded half (`index / 2`) is not what the Rule gives. */
export function halfDiffersFromRule(index: number): boolean {
  return Number.isFinite(index) && Math.abs(index / 2 - ruleHalfIndex(index)) > 1e-9;
}

/** True when a stored figure is not a whole number of tenths. */
export function notWholeTenths(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value * 10 - Math.round(value * 10)) > 1e-7;
}

/** The round's length: nine only when the stage says nine, capped by the course's own hole count. */
export function expectedHoles(stageHoles: number, courseHoles: number | null): number {
  const played = stageHoles === 9 ? 9 : 18;
  return courseHoles !== null && courseHoles > 0 ? Math.min(played, courseHoles) : played;
}

/** A stored match card that has some holes and fewer than the round has. */
export function isShortMatchCard(holesJson: string, expected: number): boolean {
  try {
    const a = JSON.parse(holesJson);
    return Array.isArray(a) && a.length > 0 && a.length < expected;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- the counts

export interface Counts {
  a: {
    sources: Record<string, { nineHoleCards: number; notPermutation: number; byFault: Record<string, number>; ids: string[] }>;
    totalNotPermutation: number;
  };
  b: {
    nineHoleStagesFrozen: number;
    frozenOnAnEighteenIndexWithAnOddTenthHalf: { count: number; ids: string[] };
    storedNineIndexNotWholeTenths: { player: { count: number; ids: string[] }; member: { count: number; ids: string[] } };
  };
  c: { matchesExamined: number; shortWithSomeHoles: { count: number; ids: string[] }; noCourseToJudgeBy: number };
}

function bucket() {
  return { nineHoleCards: 0, notPermutation: 0, byFault: {} as Record<string, number>, ids: [] as string[] };
}

export async function countFoundationFigures(prisma: PrismaClient): Promise<Counts> {
  // (a) ---------------------------------------------------------------
  const sources: Counts["a"]["sources"] = { course: bucket(), courseCatalog: bucket(), tee: bucket(), eventCustomCard: bucket() };
  const judge = (src: keyof typeof sources, id: string, pars: string, strokeIndex: string) => {
    if (!isNineHoleCard(pars)) return;
    const s = sources[src];
    s.nineHoleCards++;
    const fault = nineHoleIndexFault(strokeIndex);
    if (!fault) return;
    s.notPermutation++;
    s.byFault[fault] = (s.byFault[fault] ?? 0) + 1;
    s.ids.push(id);
  };
  for (const r of await prisma.course.findMany({ select: { id: true, pars: true, strokeIndex: true } })) judge("course", r.id, r.pars, r.strokeIndex);
  for (const r of await prisma.courseCatalog.findMany({ select: { id: true, pars: true, strokeIndex: true } })) judge("courseCatalog", r.id, r.pars, r.strokeIndex);
  // A tee with no pars of its own inherits the course's: only a tee that states nine is judged.
  for (const r of await prisma.tee.findMany({ select: { id: true, pars: true, strokeIndex: true } })) judge("tee", r.id, r.pars, r.strokeIndex);
  for (const r of await prisma.event.findMany({ select: { id: true, customPars: true, customStrokeIndex: true } })) {
    judge("eventCustomCard", r.id, r.customPars, r.customStrokeIndex);
  }
  const totalNotPermutation = Object.values(sources).reduce((n, s) => n + s.notPermutation, 0);

  // (b) ---------------------------------------------------------------
  const nineStages = await prisma.stage.findMany({ where: { holes: 9 }, select: { id: true } });
  const nineStageIds = new Set(nineStages.map((s) => s.id));
  const frozen = await prisma.roundHandicap.findMany({
    where: { stageId: { in: [...nineStageIds] }, frozen: { not: null } },
    select: { id: true, playerId: true, frozenExact: true },
  });
  const players = new Map(
    (await prisma.player.findMany({ where: { id: { in: [...new Set(frozen.map((f) => f.playerId))] } }, select: { id: true, handicap: true, handicapType: true } })).map(
      (p) => [p.id, p],
    ),
  );
  const exposed: string[] = [];
  for (const f of frozen) {
    // frozenExact null: a committee's own figure or an old round; no half index was taken, so nothing to differ.
    if (f.frozenExact === null) continue;
    const p = players.get(f.playerId);
    if (!p || p.handicapType === "9") continue;
    if (halfDiffersFromRule(p.handicap)) exposed.push(f.id);
  }
  const nineTypePlayers = (await prisma.player.findMany({ where: { handicapType: "9" }, select: { id: true, handicap: true } })).filter((r) => notWholeTenths(r.handicap));
  const nineTypeMembers = (await prisma.member.findMany({ where: { handicapType: "9" }, select: { id: true, handicap: true } })).filter((r) => notWholeTenths(r.handicap));

  // (c) ---------------------------------------------------------------
  const stages = new Map((await prisma.stage.findMany({ select: { id: true, holes: true, courseId: true, eventId: true } })).map((s) => [s.id, s]));
  const events = new Map((await prisma.event.findMany({ select: { id: true, courseId: true } })).map((e) => [e.id, e]));
  const courseHoles = new Map<string, number | null>();
  for (const c of await prisma.course.findMany({ select: { id: true, pars: true } })) courseHoles.set(c.id, numbers(c.pars)?.length ?? null);
  const shortIds: string[] = [];
  let examined = 0;
  let noCourse = 0;
  for (const m of await prisma.match.findMany({ select: { id: true, holes: true, courseId: true, stageId: true } })) {
    examined++;
    const stage = stages.get(m.stageId);
    if (!stage) continue;
    const courseId = m.courseId ?? stage.courseId ?? events.get(stage.eventId)?.courseId ?? null;
    const ch = courseId ? (courseHoles.get(courseId) ?? null) : null;
    if (ch === null) noCourse++;
    if (isShortMatchCard(m.holes, expectedHoles(stage.holes, ch))) shortIds.push(m.id);
  }

  return {
    a: { sources, totalNotPermutation },
    b: {
      nineHoleStagesFrozen: frozen.length,
      frozenOnAnEighteenIndexWithAnOddTenthHalf: { count: exposed.length, ids: exposed },
      storedNineIndexNotWholeTenths: {
        player: { count: nineTypePlayers.length, ids: nineTypePlayers.map((r) => r.id) },
        member: { count: nineTypeMembers.length, ids: nineTypeMembers.map((r) => r.id) },
      },
    },
    c: { matchesExamined: examined, shortWithSomeHoles: { count: shortIds.length, ids: shortIds }, noCourseToJudgeBy: noCourse },
  };
}

const SHOW = 40;
const cap = (ids: string[]) => (ids.length > SHOW ? `${ids.slice(0, SHOW).join(", ")} ... (+${ids.length - SHOW} more)` : ids.join(", ") || "none");

export function printCounts(c: Counts, log: (s: string) => void = console.log): void {
  log("(a) nine-hole course cards whose stroke index is not a permutation of 1..9");
  for (const [name, s] of Object.entries(c.a.sources)) {
    log(`    ${name}: ${s.notPermutation} of ${s.nineHoleCards} nine-hole cards ${JSON.stringify(s.byFault)}  ids: ${cap(s.ids)}`);
  }
  log(`    TOTAL not a permutation: ${c.a.totalNotPermutation}`);
  log("(b) nine-hole half index (Rule 6.1b to a tenth). The half index is never stored; it is worked on every read.");
  log(`    b1 frozen nine-hole round handicaps: ${c.b.nineHoleStagesFrozen}; on an 18-hole index whose half is not a whole tenth: ${c.b.frozenOnAnEighteenIndexWithAnOddTenthHalf.count}  ids: ${cap(c.b.frozenOnAnEighteenIndexWithAnOddTenthHalf.ids)}`);
  log(`    b2 stored nine-hole indexes not in whole tenths: players ${c.b.storedNineIndexNotWholeTenths.player.count} (ids: ${cap(c.b.storedNineIndexNotWholeTenths.player.ids)}), members ${c.b.storedNineIndexNotWholeTenths.member.count} (ids: ${cap(c.b.storedNineIndexNotWholeTenths.member.ids)})`);
  log(`(c) Match cards with some holes but fewer than the round: ${c.c.shortWithSomeHoles.count} of ${c.c.matchesExamined} matches (${c.c.noCourseToJudgeBy} had no course, judged by the stage's length)  ids: ${cap(c.c.shortWithSomeHoles.ids)}`);
}

async function main() {
  const control = process.argv.includes("--control");
  const urlName = ["PRISMA_DATABASE_URL", "DATABASE_URL"].find((n) => process.env[n]);
  const host = urlName ? new URL(process.env[urlName]!).hostname.replace(/^\[|\]$/g, "") : "";
  const local = ["localhost", "127.0.0.1", "::1"].includes(host);
  if (control && !local) throw new Error("Refusing --control: the database is not this machine. The control writes a fixture.");
  console.log(`database: ${local ? "this machine (development)" : "REMOTE (read only; counts of that database)"}`);
  const prisma = new PrismaClient();
  try {
    if (control) {
      const { runControl } = await import("./count-foundation-figures-control");
      const ok = await runControl(prisma, countFoundationFigures, printCounts);
      if (!ok) process.exitCode = 1;
    } else {
      printCounts(await countFoundationFigures(prisma));
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
