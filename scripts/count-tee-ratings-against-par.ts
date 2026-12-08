/**
 * HOW MANY STORED TEES S5's RULE WOULD QUESTION OR REFUSE (the Golf Pro's ruling 4) — counts only.
 *
 *   npx tsx --env-file=.env scripts/count-tee-ratings-against-par.ts
 *
 * READ-ONLY: it selects and counts. It never writes a row, and it prints counts, never a name or id.
 * It judges every tee with the BUILT rule, `importedTee` (./imported-tee.ts) over `teeCheck` (src/lib/domain/venue.ts) —
 * never a re-typed range (the `cardRefusal` lesson, docs/claude/course-cards.md).
 *
 * Two sources:
 *   - `Tee` rows with a Course Rating above 0, split by their course's `source` (typed vs imported);
 *   - `CourseCatalog.tees` (a JSON array per row), the directory the import copies from unchecked.
 * Each is judged twice: with no card (the tee's own par), and as the import will judge it — against
 * the par the round is scored from (`scoredCardPar`: the card's sum where a usable card exists, a
 * nine-hole card judged at the par of the holes its rating is for, `parOfRatingsHoles`: 36 beside a nine's
 * 36.3, 72 beside a doubled 72.6). A tee with no usable par is NOT JUDGED (the count review), not refused.
 *
 * Its CONTROLS: two hand-made tees in memory go through the same bucketing as the rows: 35.2 / 128 /
 * par 72 must be refused as nine against eighteen, and 61.9 / 120 / par 72 must be questioned. If
 * either does not land, the script reports no figure and exits 1, so a count of zero means zero and
 * not a broken script.
 *
 * Refuses a database that is not on this machine: the development database only, never production.
 */
import { PrismaClient } from "@prisma/client";
import type { TeeFigures } from "../src/lib/domain/venue";
import { importedTee } from "./imported-tee";
import { teeCard } from "../src/lib/domain/tee-par";
import { parseHoleArray } from "../src/lib/courses";

const url = process.env.DATABASE_URL ?? "";
if (!url) {
  console.error("No DATABASE_URL — run with --env-file=.env");
  process.exit(2);
}
let host: string;
try {
  host = new URL(url).hostname.toLowerCase();
} catch {
  console.error("DATABASE_URL is not a URL this script can read the host from. Refusing.");
  process.exit(2);
}
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
  console.error(`Refusing a database at "${host}": this count is for the development database only.`);
  process.exit(2);
}

const prisma = new PrismaClient();

const BUCKETS = [
  "fits",
  "questioned",
  "refused",
  "not-judged",
  "nine-against-eighteen",
  "eighteen-against-nine",
  "rating-impossible",
  "slope-range",
  "rating-without-slope",
] as const;
type Bucket = (typeof BUCKETS)[number];
type Tally = Record<Bucket, number> & { rated: number };
type Card = { pars: readonly number[] } | null;

const emptyTally = (): Tally => ({ rated: 0, ...Object.fromEntries(BUCKETS.map((b) => [b, 0])) }) as Tally;

/** One tee into a tally, by what `importedTee` says. Returns its verdict for a caller that splits further. */
function bucket(tally: Tally, tee: TeeFigures, card: Card) {
  tally.rated += 1;
  const verdict = importedTee(tee, card);
  tally[verdict.kind] += 1;
  if (verdict.kind === "refused") {
    for (const r of new Set(verdict.reasons)) if ((BUCKETS as readonly string[]).includes(r)) tally[r as Bucket] += 1;
  }
  return verdict;
}

const pct = (n: number, of: number) => (of ? `${((100 * n) / of).toFixed(1)}%` : "-");
function print(label: string, t: Tally): void {
  console.log(
    `${label}: rated ${t.rated} | fits ${t.fits} | QUESTIONED ${t.questioned} (${pct(t.questioned, t.rated)}) | REFUSED ${t.refused} (${pct(t.refused, t.rated)})` +
      ` | not judged (no par) ${t["not-judged"]} (${pct(t["not-judged"], t.rated)})` +
      ` [refused: nine-vs-18 ${t["nine-against-eighteen"]}, 18-vs-nine ${t["eighteen-against-nine"]}, other ${t["rating-impossible"]},` +
      ` slope outside 55-155 ${t["slope-range"]}, rating with slope 0 ${t["rating-without-slope"]}]`,
  );
}

function control(): boolean {
  const refused = emptyTally();
  bucket(refused, { name: "zz-control", courseRating: 35.2, slopeRating: 128, par: 72 }, null);
  const one = refused.refused === 1 && refused["nine-against-eighteen"] === 1;
  const questioned = emptyTally();
  bucket(questioned, { name: "zz-control-2", courseRating: 61.9, slopeRating: 120, par: 72 }, null);
  const two = questioned.questioned === 1;
  console.log(`control 1 (in memory, 35.2 / 128 / par 72): ${one ? "REFUSED, nine against eighteen" : "NOT FOUND"}`);
  console.log(`control 2 (in memory, 61.9 / 120 / par 72): ${two ? "QUESTIONED" : "NOT FOUND"}`);
  return one && two;
}

async function countTees() {
  const tees = await prisma.tee.findMany({
    where: { courseRating: { gt: 0 } },
    select: {
      name: true,
      courseRating: true,
      slopeRating: true,
      par: true,
      pars: true,
      course: { select: { source: true, pars: true } },
    },
  });
  const own = new Map<string, Tally>();
  const scored = new Map<string, Tally>();
  for (const t of tees) {
    const src = t.course.source || "(blank)";
    if (!own.has(src)) own.set(src, emptyTally());
    if (!scored.has(src)) scored.set(src, emptyTally());
    bucket(own.get(src)!, t, null);
    bucket(scored.get(src)!, t, teeCard(parseHoleArray(t.pars), parseHoleArray(t.course.pars)));
  }
  for (const [src, tally] of own) print(`Tee (source ${src}), no card (own par)`, tally);
  for (const [src, tally] of scored) print(`Tee (source ${src}), against the par it is scored from`, tally);
}

async function countCatalogue() {
  const rows = await prisma.courseCatalog.findMany({ select: { tees: true, pars: true } });
  const own = emptyTally();
  const scored = emptyTally();
  let unreadable = 0;
  let catalogueTees = 0;
  const questionedBy = new Map<string, number>();
  const ratedBy = new Map<string, number>();
  for (const row of rows) {
    let tees: unknown;
    try {
      tees = JSON.parse(row.tees);
    } catch {
      unreadable += 1;
      continue;
    }
    if (!Array.isArray(tees)) {
      unreadable += 1;
      continue;
    }
    const card = teeCard(null, parseHoleArray(row.pars));
    for (const raw of tees as Array<Record<string, unknown>>) {
      catalogueTees += 1;
      const tee: TeeFigures = {
        name: typeof raw.name === "string" ? raw.name : "",
        courseRating: Number(raw.courseRating ?? 0),
        slopeRating: Number(raw.slopeRating ?? 0),
        par: Number(raw.par ?? 0),
      };
      if (!(tee.courseRating > 0)) continue;
      bucket(own, tee, null);
      const verdict = bucket(scored, tee, card);
      // By gender and side, as the count review read it.
      const gender = typeof raw.gender === "string" && raw.gender ? raw.gender : "(blank)";
      ratedBy.set(gender, (ratedBy.get(gender) ?? 0) + 1);
      if (verdict.kind === "questioned") {
        const key = `${gender} ${tee.courseRating > verdict.judgedPar ? "over" : "under"}`;
        questionedBy.set(key, (questionedBy.get(key) ?? 0) + 1);
      }
    }
  }
  console.log(`CourseCatalog: ${rows.length} rows, ${catalogueTees} tees, ${unreadable} rows whose tees did not read`);
  print("CourseCatalog tees, no card (own par)", own);
  print("CourseCatalog tees, against the par the round is scored from (what the import will do)", scored);
  for (const [key, questioned] of [...questionedBy].sort()) {
    const gender = key.split(" ")[0];
    const of = ratedBy.get(gender) ?? 0;
    console.log(`  questioned (scored par), ${key} par: ${questioned} of ${of} rated ${gender} tees (${pct(questioned, of)})`);
  }
}

async function main() {
  try {
    if (!control()) {
      console.error("A control did not land in its bucket, so no figure is reported.");
      process.exitCode = 1;
      return;
    }
    console.log(`database host: ${host} (local)`);
    await countTees();
    await countCatalogue();
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
