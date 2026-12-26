import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * A CACHED PUBLIC BOARD IS NEVER READ BY CODE EXPECTING A DIFFERENT SHAPE.
 *
 * `liveBoard` caches the public board with `unstable_cache`, and the data
 * cache outlives the code that filled it — on Vercel across deployments, and
 * `revalidate` serves a stale entry once while it refreshes. On 2026-09-26 the
 * seeded April Medal's public link returned a 500 ("Cannot read properties of
 * undefined (reading 'length')") because an entry built before `draws` existed
 * was read by the page that now uses it — then a clean 200 a moment later.
 *
 * Two guards. The key carries the deployment, so a new deploy never reads the
 * last one's entries. And it carries `LIVE_BOARD_SHAPE`, which this test ties
 * to the fields of `LiveBoardView`: add or remove a field and it goes red until
 * the number is bumped, which is the one step nobody would otherwise remember.
 */
const src = readSource("src/lib/services/live-board.ts");

/** The top-level field names of `LiveBoardView`, in order. */
function viewFields(): string[] {
  const start = src.indexOf("export interface LiveBoardView {");
  // The interface's own closing brace sits at column 0; CRLF on a checkout, so
  // the search is for the brace at the start of a line, not for "\n}\n".
  const body = src.slice(start, start + src.slice(start).search(/\r?\n\}/));
  return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]);
}

// The fields shape 2 was written for. When this list changes, bump
// LIVE_BOARD_SHAPE in live-board.ts AND update both numbers here.
// 3: `rounds` and `shownStageId`, the round picker (2026-09-27).
// 4: `official`, Final only once the committee closes the round (2026-10-08).
// 5: `knockoutRound`, a decided draw says it waits on the tournament (2026-10-08).
// 6: `pairTotals`, a pairs event's total over its rounds (2026-10-10).
// 7: `teamRows[].place`, a side placed by countback (2026-10-14) — a nested field, which
//    the field list below cannot see; bumped by hand.
// 8: `draws[].seeded`, seed numbers only where the draw was seeded (2026-10-23) — nested,
//    bumped by hand.
// 9: `knockoutNews`, and `draws[].playBy` (2026-10-24).
// 10: `phase`, the event's one phase, for the board's word (2026-12-11).
// 11: `pairTotals.rows[].place`, a pairs total placed by countback (2026-12-11), nested, bumped by hand.
// 11: `teamRows[].complete`, `cardIn` and `noScore`, and `pairTotals.rows[]` known flags: a side with a hole missing
//     has no score for a closed round (2026-12-12) - nested, bumped by hand.
// 12: `totalNote`, `shownStageId` may be "overall", and nested `pairTotals.none` and `pairTotals.rows[].noTotal` (2026-12-13).
// 13: `ownResult`, the heading over a round that is not in the total, and nested `rows[].cutScore` (2026-12-13).
// 14: `noResult`, rounds that make no total, and nested `pairTotals.firstPlace` (2026-12-14).
// 15: `awaitsFinal`, the table a final is played from, with nobody first on it, and nested `rows[].rankBeforeFinal` (2026-12-14).
// 16: nested `rows[].flightPlace`, and `rows[].rank` 0 on a table whose final named nobody (2026-12-14), bumped by hand.
// 17: `boardFacts` and `cupRounds`, what the board opens on beside a team cup (2026-12-14).
// 18: nested `draws[].flight`, for the line said where a flight holds one player (2026-12-24), bumped by hand.
// 19: `waits`, the words in place of a table off a card with no stroke index (2026-12-24).
// 20: nested `teamMatchRows[].notGiven`, the Nassau nines nobody gave, said once the results are final (2026-12-26), bumped by hand.
const SHAPE = 20;
const FIELDS = [
  "name", "dates", "venue", "teamFormat", "rows", "teamRows", "pairTotals", "teamMatchRows", "pointsSystem",
  "skins", "nassau", "modStableford", "skinsNet", "kind", "teamRound", "isStroke", "isStableford",
  "teamBasis", "holeCount", "waits", "cutNote", "totalNote", "noResult", "awaitsFinal", "unit", "manualFormat", "draws", "bracketResults", "knockoutNews",
  "straightKnockout", "allIn", "official", "phase", "knockoutRound", "roundLabel", "rounds", "shownStageId", "ownResult", "boardFacts", "cupRounds", "brand", "themeStyleSheet", "colorScheme",
];

describe("the public board's cache", () => {
  it("reads the view's fields (control)", () => {
    expect(viewFields().length).toBeGreaterThan(20);
    expect(viewFields()).toContain("draws");
  });

  it("is keyed on the deployment, the shape and the round on screen", () => {
    // The round too, since the public board got the round picker: two rounds
    // of one tournament are two different boards, and sharing an entry would
    // hand one viewer the other's round.
    expect(src).toMatch(
      /unstable_cache\(\s*\(\) => gather\(eventId, roundId\),\s*\["live-board", `v\$\{LIVE_BOARD_SHAPE\}`, deployment, eventId, roundId, day\]/,
    );
    // The club's day is in the key: a stale entry is served once whatever its age, so Wednesday must not read Saturday's "Live".
    expect(src).toMatch(/const day = await todayForEvent\(eventId\);/);
    expect(src).toMatch(/process\.env\.VERCEL_DEPLOYMENT_ID/);
  });

  it("has its shape number bumped whenever the view's fields change", () => {
    expect(
      viewFields(),
      "LiveBoardView changed: bump LIVE_BOARD_SHAPE in live-board.ts, then update SHAPE and FIELDS here",
    ).toEqual(FIELDS);
    expect(src).toContain(`export const LIVE_BOARD_SHAPE = ${SHAPE};`);
  });
});
