/**
 * HOW MANY STORED TEES S5's RULE WOULD QUESTION OR REFUSE (the Golf Pro's ruling 4) — counts only.
 *
 *   npx tsx --env-file=.env scripts/count-tee-ratings-against-par.ts
 *
 * READ-ONLY: it selects and counts. It never writes a row, and it prints counts, never a name or id.
 * It judges every tee with the BUILT rule, `teeCheck` (src/lib/domain/venue.ts) — never a re-typed
 * range (the `cardRefusal` lesson, docs/claude/course-cards.md).
 *
 * Two sources:
 *   - `Tee` rows with a Course Rating above 0, split by their course's `source` (typed vs imported);
 *   - `CourseCatalog.tees` (a JSON array per row), the directory the import copies from unchecked.
 * Each is judged twice: against the par typed on the tee, and against the par the app PRICES it from
 * (`scoredCardPar`: the card's sum where a usable card exists, a nine-hole card counted twice).
 *
 * Its CONTROL: a hand-made tee in memory (35.2 / 128 / par 72) goes through the same bucketing as
 * the rows and must land in "nine against eighteen". If it does not, the script reports no figure
 * and exits 1, so a count of zero means zero and not a broken script.
 *
 * Refuses a database that is not on this machine: the development database only, never production.
 */
import { PrismaClient } from "@prisma/client";
import { teeCheck, type TeeFigures, type TeeReason } from "../src/lib/domain/venue";
import { scoredCardPar, teeCard } from "../src/lib/domain/tee-par";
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
  "question",
  "refused",
  "nine-against-eighteen",
  "eighteen-against-nine",
  "rating-impossible",
  "slope-range",
  "rating-without-slope",
  "par",
] as const;
type Bucket = (typeof BUCKETS)[number];
type Tally = Record<Bucket, number> & { rated: number };

const emptyTally = (): Tally => ({ rated: 0, ...Object.fromEntries(BUCKETS.map((b) => [b, 0])) }) as Tally;

/** One tee into a tally, by what `teeCheck` says. A blank NAME is not a figure, so it is not counted. */
function bucket(tally: Tally, tee: TeeFigures): void {
  tally.rated += 1;
  const check = teeCheck({ ...tee, name: tee.name || "-" });
  const refusals = check.reasons.slice(0, check.refusals.length).filter((r) => r !== "name");
  if (refusals.length) {
    tally.refused += 1;
    for (const r of new Set<TeeReason>(refusals)) if ((BUCKETS as readonly string[]).includes(r)) tally[r as Bucket] += 1;
  } else if (check.questions.length) {
    tally.question += 1;
  } else {
    tally.fits += 1;
  }
}

const pct = (n: number, of: number) => (of ? `${((100 * n) / of).toFixed(1)}%` : "-");
function print(label: string, t: Tally): void {
  console.log(
    `${label}: rated ${t.rated} | fits ${t.fits} | QUESTION ${t.question} (${pct(t.question, t.rated)}) | REFUSE ${t.refused} (${pct(t.refused, t.rated)})` +
      ` [nine-vs-18 ${t["nine-against-eighteen"]}, 18-vs-nine ${t["eighteen-against-nine"]}, other ${t["rating-impossible"]},` +
      ` slope outside 55-155 ${t["slope-range"]}, rating with slope 0 ${t["rating-without-slope"]}, par unusable ${t.par}]`,
  );
}

function control(): boolean {
  const t = emptyTally();
  bucket(t, { name: "zz-control", courseRating: 35.2, slopeRating: 128, par: 72 });
  const ok = t.rated === 1 && t.refused === 1 && t["nine-against-eighteen"] === 1 && t.question === 0;
  console.log(`control (in memory, 35.2 / 128 / par 72): ${ok ? "REFUSED, nine against eighteen" : "NOT FOUND"}`);
  return ok;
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
  const typed = new Map<string, Tally>();
  const priced = new Map<string, Tally>();
  for (const t of tees) {
    const src = t.course.source || "(blank)";
    if (!typed.has(src)) typed.set(src, emptyTally());
    if (!priced.has(src)) priced.set(src, emptyTally());
    bucket(typed.get(src)!, t);
    const cardPar = scoredCardPar(teeCard(parseHoleArray(t.pars), parseHoleArray(t.course.pars)), t);
    bucket(priced.get(src)!, { ...t, par: cardPar });
  }
  for (const [src, tally] of typed) print(`Tee (source ${src}), against the typed par`, tally);
  for (const [src, tally] of priced) print(`Tee (source ${src}), against the par it is priced from`, tally);
}

async function countCatalogue() {
  const rows = await prisma.courseCatalog.findMany({ select: { tees: true, pars: true } });
  const typed = emptyTally();
  const priced = emptyTally();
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
      bucket(typed, tee);
      const before = priced.question;
      const pricedTee = { ...tee, par: scoredCardPar(card, tee) };
      bucket(priced, pricedTee);
      // The Golf Pro's follow-up question: are the questioned tees women's rated off the long tees?
      const gender = typeof raw.gender === "string" && raw.gender ? raw.gender : "(blank)";
      const side = pricedTee.courseRating > pricedTee.par ? "over" : "under";
      const key = `${gender} ${side}`;
      questionedBy.set(key, (questionedBy.get(key) ?? 0) + (priced.question - before));
      ratedBy.set(gender, (ratedBy.get(gender) ?? 0) + 1);
    }
  }
  console.log(`CourseCatalog: ${rows.length} rows, ${catalogueTees} tees, ${unreadable} rows whose tees did not read`);
  print("CourseCatalog tees, against the tee's own par", typed);
  print("CourseCatalog tees, against the par the import would price from", priced);
  for (const [key, questioned] of [...questionedBy].sort()) {
    const gender = key.split(" ")[0];
    const of = ratedBy.get(gender) ?? 0;
    console.log(`  questioned (priced par), ${key} par: ${questioned} of ${of} rated ${gender} tees (${pct(questioned, of)})`);
  }
}

async function main() {
  try {
    if (!control()) {
      console.error("The control did not land in its bucket, so no figure is reported.");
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
