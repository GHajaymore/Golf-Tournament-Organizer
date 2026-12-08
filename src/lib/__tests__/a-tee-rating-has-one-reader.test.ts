import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { readSource } from "./source";

/**
 * A TEE'S RATING HAS ONE READER FOR A HANDICAP (8 Dec 2026).
 *
 * A set may hold an eighteen-hole rating (71.3 / par 72) or a nine-hole course's own nine (35.8 / par 36),
 * and nothing on the row says which. `services/handicaps.ts` reads it (`eighteenHoleRatingOf`,
 * `teeRatingsOf`, `teeRatingFor`): rating and par on one basis, a nine played twice for an eighteen
 * (Rule 6.1). A builder that copies `courseRating: t.courseRating` out of the row beside a par works a
 * second Course Handicap for the same player: `regroup.ts` did, and balanced a 20.6 into a flight off -15
 * while his card said 21 (`regroup-reads-the-eighteen-hole-rating.audit.test.ts`).
 *
 * So every place outside `handicaps.ts` that copies a row's `courseRating` into an object is in the
 * ledger below, by file and count, with what it is for:
 *
 *   display  shown to a person as the set's figures (the tee editor's table, a picker's label)
 *   write    saved to a Tee row, the figures as typed or imported
 *   check    asks whether a set is rated, never works a handicap from it
 *   owed     works a handicap from the raw row and is WRONG for a nine-hole set; held by another PR
 *
 * A new site fails (move the rating through `handicaps.ts`, or say here what it is); a site that is gone
 * fails too, so the ledger never outlives what it describes. The walk is controlled: it must find files,
 * and it must find the one `owed` site the ledger names, or a broken walk would pass on nothing.
 */

const ROOT = path.join(process.cwd(), "src");
/** The one reader. */
const OWNER = "src/lib/services/handicaps.ts";

type Kind = "display" | "write" | "check" | "owed";

/** File -> how many raw `courseRating:` copies it holds, and what they are for. */
const LEDGER: Record<string, { count: number; kind: Kind; why: string }> = {
  "src/lib/services/tournament.ts": {
    count: 1,
    kind: "owed",
    why: "the board's `loadEventState` builds its ratings map from the row: OWED before launch, `eighteenHoleRatingOf` (tournament.ts is held by #1605 and #1436)",
  },
  "src/components/TeeEditor.tsx": { count: 2, kind: "display", why: "the editor's form values, and the table's what-a-14-gets preview of the set as typed" },
  "src/app/(app)/event/page.tsx": { count: 2, kind: "display", why: "the tee pickers' labels: the set's figures as printed" },
  "src/lib/services/courses.ts": { count: 2, kind: "display", why: "a club course's sets as the venue screens show them" },
  "src/app/new/page.tsx": { count: 1, kind: "display", why: "the new-event venue picker's sets" },
  "src/app/actions/courses.ts": { count: 2, kind: "write", why: "a directory import and a scorer-named set, written to Tee rows" },
  "src/lib/domain/launch-check.ts": { count: 1, kind: "check", why: "whether a set is rated, for launch's no-tees refusal" },
};

/** Every .ts/.tsx under src outside the tests, so a file added tomorrow is swept tomorrow. */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      walk(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(path.relative(process.cwd(), full).split(path.sep).join("/"));
    }
  }
  return out;
}

/**
 * A row's rating copied into an object: `courseRating: t.courseRating`, `courseRating: row.tee?.courseRating`.
 * The KEY is a bare word, never a member (`tee.courseRating : tee.courseRating` is a ternary's two arms).
 */
const RAW_COPY = /(?<![\w$.?])courseRating\s*:\s*[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*\??\.courseRating\b/g;

function rawCopies(code: string): number {
  return (code.match(RAW_COPY) ?? []).length;
}

const FILES = walk(ROOT);
const FOUND = new Map(
  FILES.filter((f) => f !== OWNER)
    .map((f) => [f, rawCopies(readSource(f))] as const)
    .filter(([, n]) => n > 0),
);

describe("a tee's rating has one reader for a handicap", () => {
  it("the pattern sees a raw copy and nothing else (control)", () => {
    // The line regroup.ts held until 8 Dec 2026.
    expect(rawCopies("new Map(tees.map((t) => [t.id, { courseRating: t.courseRating, slopeRating: t.slopeRating, par: cardParOf(t) }]))")).toBe(1);
    expect(rawCopies("{ courseRating: row.tee?.courseRating, slopeRating: 113 }")).toBe(1);
    // The one reader's answers are not raw copies.
    expect(rawCopies("const teeRatings = teeRatingsOf(tees);")).toBe(0);
    expect(rawCopies("{ ...eighteenHoleRatingOf(t), courseId: t.courseId }")).toBe(0);
    expect(rawCopies("courseRating: front.courseRating + back.courseRating")).toBe(1);
    // A ternary's arms are not a key: the domain's `nineHoleTee` is handed a rating, not a row.
    expect(rawCopies("courseRating: ratingIsForNine(tee.courseRating, tee.par) ? tee.courseRating : tee.courseRating / 2")).toBe(0);
  });

  it("walks the tree and finds what the ledger names (an empty walk fails)", () => {
    expect(FILES.length, "the walk found no source files").toBeGreaterThan(200);
    expect(FILES).toContain(OWNER);
    // The owed site is a real raw copy today: a walk that sees nothing cannot pass.
    expect(FOUND.get("src/lib/services/tournament.ts"), "the board's owed site").toBeGreaterThan(0);
  });

  it("no file outside services/handicaps.ts copies a row's rating unless the ledger says what for", () => {
    const unexplained = [...FOUND]
      .filter(([f, n]) => LEDGER[f]?.count !== n)
      .map(([f, n]) => `${f}: ${n} raw courseRating cop${n === 1 ? "y" : "ies"} (ledger: ${LEDGER[f]?.count ?? "none"}). Read the rating through services/handicaps.ts (teeRatingsOf / eighteenHoleRatingOf), or say here what the copy is for.`);
    expect(unexplained).toEqual([]);
  });

  it("the ledger names nothing that is gone (ratchet)", () => {
    const stale = Object.keys(LEDGER).filter((f) => !FOUND.has(f));
    expect(stale, "a ledger line outlived its site: remove it").toEqual([]);
  });

  it("regroup.ts reads the ratings through the one reader", () => {
    const src = readSource("src/lib/services/regroup.ts");
    expect(rawCopies(src)).toBe(0);
    expect(src).toMatch(/teeRatingsOf\(tees\)/);
  });

  it("only the board's line is owed, and it says why", () => {
    const owed = Object.entries(LEDGER).filter(([, l]) => l.kind === "owed").map(([f]) => f);
    expect(owed).toEqual(["src/lib/services/tournament.ts"]);
    expect(LEDGER["src/lib/services/tournament.ts"].why).toMatch(/loadEventState/);
  });
});
