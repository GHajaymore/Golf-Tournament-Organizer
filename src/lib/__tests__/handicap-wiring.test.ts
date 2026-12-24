import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { teeRatingFor } from "../services/handicaps";
import { courseHandicap } from "../domain/handicap";
import { teeCheck } from "../domain/venue";

const read = (p: string) => readSource(p);

describe("nine-hole rounds don't halve twice", () => {
  it("halves the rating for a nine-hole round", () => {
    // No card on the course: the typed par is all there is, and a nine halves it.
    const nine = teeRatingFor({ courseRating: 71.4, slopeRating: 125, par: 72, pars: "", course: { pars: "" } }, 9);
    expect(nine!.courseRating).toBeCloseTo(35.7, 5);
    expect(nine!.par).toBe(36);
  });

  it("leaves an eighteen-hole round alone", () => {
    const full = teeRatingFor({ courseRating: 71.4, slopeRating: 125, par: 72, pars: "", course: { pars: "" } }, 18);
    expect(full!.courseRating).toBe(71.4);
    expect(full!.par).toBe(72);
  });

  it("converts the index through the shared four-case rule", () => {
    // One rule, one place. The old inline conversion handled only stored
    // 9-hole indexes and silently doubled ordinary 18-hole indexes in
    // nine-hole rounds — see nine-hole-index.test.ts for the behaviour.
    const src = read("src/lib/services/handicaps.ts");
    expect(src).toMatch(/indexForHoles\(p\.handicap, p\.handicapType, holes\)/);
    // The second reader this pinned, `courseHandicapForPlayer`, had no callers
    // and was deleted on 2026-10-13: a rule kept in a function nobody calls is
    // a second copy waiting to be used.
    expect(src).not.toMatch(/courseHandicapForPlayer/);
    expect(src).not.toMatch(/handicapType === "9" && holes !== 9/);
  });

  it("returns null for an absent tee rather than inventing a rating", () => {
    expect(teeRatingFor(null, 18)).toBeNull();
  });

  /**
   * THE PAR IS THE CARD'S, AND A NINE HALVES IT (GP-1a; the Golf Pro's follow-up (a)). A par-71 eighteen
   * whose nines are 35 and 36, its tee typed at 72 (the old pre-fill): the eighteen is 71, and a nine is
   * 35.5 on either half, because the app holds no nine-hole rating and so halves the rating and the
   * card's par together. Not 36 (half the typed 72), and not 35 or 36 (a nine's own par with a halved
   * eighteen-hole rating is a stroke wrong for a whole field).
   */
  it("takes the card's par, and halves it for a nine", () => {
    // Front 35, back 36.
    const par71 = JSON.stringify([4, 4, 3, 4, 5, 4, 3, 4, 4, 4, 4, 3, 5, 4, 4, 4, 4, 4]);
    const tee = { courseRating: 70.2, slopeRating: 128, par: 72, pars: "", course: { pars: par71 } };
    expect(teeRatingFor(tee, 18)!.par).toBe(71);
    expect(teeRatingFor(tee, 9)!.par).toBe(35.5);
    expect(teeRatingFor(tee, 9)!.courseRating).toBeCloseTo(35.1, 5);
  });

  it("takes the set's own card before the course's, and the course's where the set's is not a card", () => {
    const par71 = JSON.stringify([4, 4, 3, 4, 5, 4, 3, 4, 4, 4, 4, 3, 5, 4, 4, 4, 4, 4]);
    // The ladies' card: the 5th a par 6, so 72.
    const ladies72 = JSON.stringify([4, 4, 3, 4, 6, 4, 3, 4, 4, 4, 4, 3, 5, 4, 4, 4, 4, 4]);
    const base = { courseRating: 73.1, slopeRating: 130, par: 70, course: { pars: par71 } };
    expect(teeRatingFor({ ...base, pars: ladies72 }, 18)!.par).toBe(72);
    expect(teeRatingFor({ ...base, pars: "" }, 18)!.par).toBe(71);
    expect(teeRatingFor({ ...base, pars: "[4,4]" }, 18)!.par).toBe(71);
  });
});

describe("tee validation guards the whole field's strokes", () => {
  const src = read("src/app/actions/courses.ts");

  // Since S5 the actions keep no validator of their own: every door asks `teeCheck` (domain/venue.ts), so the
  // guarantees are asked of IT, by behaviour. Against real rows: `one-tee-rule-at-every-door.audit.test.ts`.
  const refusals = (courseRating: number, slopeRating: number) => teeCheck({ name: "Blue", courseRating, slopeRating, par: 72 }).refusals;

  it("asks the one tee rule, and keeps no private range", () => {
    expect(src).toMatch(/teeProblems\(/);
    expect(src).not.toMatch(/function teeProblem\(|MIN_SLOPE/);
  });

  it("bounds the slope to the published range", () => {
    expect([54, 55, 155, 156].map((s) => refusals(70, s).length)).toEqual([1, 0, 0, 1]);
  });

  it("refuses a course rating with no slope", () => {
    // The rating term alone is small and misleading; the slope term is the one
    // that actually scales for difficulty.
    expect(refusals(70, 0)).toEqual(["A Course Rating without a Slope Rating can't be used. Enter both, or neither."]);
  });

  it("treats zero as unrated rather than as a slope of zero", () => {
    expect(refusals(0, 0)).toEqual([]);
    expect(courseHandicap(14.2, { slopeRating: 0 })).toBe(14);
  });

  it("scopes every tee action to the organization that owns the course", () => {
    // Without this a tee id from another club's course would be editable.
    const tail = src.slice(src.indexOf("saveTee"));
    expect(tail).toMatch(/organizationId/);
    expect(tail).toMatch(/course: \{ organizationId \}/);
  });

  it("nulls a player's tee rather than deleting the player", () => {
    const migration = read("prisma/migrations/17_tees/migration.sql");
    expect(migration).toMatch(/Player_teeId_fkey[\s\S]*ON DELETE SET NULL/);
  });
});

describe("the app tells an organizer when net scoring is approximate", () => {
  const src = read("src/lib/services/handicaps.ts");

  it("decides from the ROUNDS, so no caller can reduce them wrongly", () => {
    /**
     * THIS PINNED `if (basis === "gross") return null;` — the exact expression,
     * under a title that is still right about the behaviour.
     *
     * The expression was fine. What it required was a `basis: string` parameter,
     * which forced the one caller to reduce a tournament's rounds to a single
     * answer, and `/stages` reduced them to
     * `stages.find((s) => s.type === "Round Robin")?.scoringBasis ?? "gross"`.
     * A net MEDAL has no Round Robin, so the fallback won and the banner never
     * appeared — on the commonest kind of tournament there is.
     *
     * So the guard pinned the shape that made the defect possible. The VALUE is
     * asserted where it can be, against real tees, in `lifecycle.audit.test.ts`
     * — including the mixed case and all four bases the action accepts. This now
     * pins only the thing source can see: that the reduction happens inside the
     * function rather than at a call site.
     */
    expect(src).toMatch(/rounds: readonly \{ scoringBasis: string \}\[\]/);
    expect(src).toMatch(/rounds\.some\(\(r\) => r\.scoringBasis !== "gross"\)/);
    // And no caller hands it a single basis again.
    expect(src).not.toMatch(/unratedWarning\(\s*eventId: string,\s*basis: string/);
  });

  it("names the unrated tees rather than warning vaguely", () => {
    expect(src).toMatch(/unrated\.map\(\(t\) => t\.name\)/);
  });

  it("explains the consequence in both directions", () => {
    expect(src).toMatch(/understates strokes on a hard course and overstates them on an easy one/);
  });
});

describe("every engine receives a Course Handicap, not an Index", () => {
  // The reason this reads source: the bug has no runtime symptom on an unrated
  // course, which is every course until a club enters its ratings. A missed
  // call site would look perfectly correct in every test that doesn't happen
  // to use a rated tee.
  const service = read("src/lib/services/tournament.ts");
  const teams = read("src/lib/services/teams.ts");
  // The two functions that turn cards into a match result moved out of the
  // actions file on 2026-10-19 (the round-code card stores through them too).
  const actions = read("src/lib/services/match-from-cards.ts");

  it("resolves the field once, where players are loaded", () => {
    expect(service).toMatch(/courseHandicapMap\(withFlightTee, teeRatings, defaultTeeId/);
    // ...and the players handed to it carry their FLIGHT's tees. That is what
    // the `flight` policy reads, and what all eight call sites used to omit —
    // so a club championship off three sets scored the field off one.
    expect(service).toMatch(/flightTeeId: p\.groupId \? flightTeeOf\.get\(p\.groupId\)/);
  });

  it("gives every player on a table of match points the figure the one rule gives, and prices nothing off it", () => {
    // Ruling 9 (14 Dec 2026): what parts two players level there is the Handicap Index, and a card asks `handicapFor`.
    const inside = service.slice(service.indexOf("export async function loadEventState"));
    const calls = inside.match(/toDomainPlayer\([^;]*/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(3);
    const others = calls.filter((c) => !/^toDomainPlayer\([\w.]+, lowerIndex\(/.test(c));
    expect(others, `players built on another figure: ${others.join(" | ")}`).toEqual([]);
    expect(service.match(/\blowerIndexAfter\((?!playerId)/g), "worked out once").toHaveLength(1);
    // And the day is asked before it: a tournament already completed keeps the order it published.
    expect(service).toMatch(/completedBefore\(event, LOWER_INDEX_FROM\)[\s\S]{0,160}: lowerIndexAfter\(stages, roundHandicaps, players\);/);
  });

  it("feeds stroke standings the resolved map rather than raw handicaps", () => {
    // The pricing of a stroke card moved into strokeHandicapResolver so the
    // weekly league view could share it instead of growing a second copy.
    // Same property, one function further down: the fallback the resolver is
    // handed is the RESOLVED course-handicap map, never the raw indexes.
    expect(service).toMatch(/fallback:\s*courseHcp,/);
    expect(service).not.toMatch(/new Map\(players\.map\(\(p\) => \[p\.id, p\.handicap\]\)\)/);
  });

  it("builds team side handicaps from Course Handicaps", () => {
    // A foursomes pair off the blues is owed different strokes to the same
    // pair off the reds.
    // Allows the call to wrap, and REQUIRES the tee policy: a side handicap
    // built without it silently ignores a single-tee competition.
    // Both tee questions come from the round's own setup: WHICH set, and who
    // decided it. A side handicap built from either default would ignore the
    // tournament's choice.
    // Through `roundCourseHandicaps`, which is the tee conversion AND the
    // round's own set in one call — this used to pin the spelling of an inline
    // `courseHandicapMap(..., teeSetup.defaultTeeId, ...)`, which was the
    // event-wide answer and is the defect the sweep below exists for.
    expect(teams).toMatch(/roundCourseHandicaps\(\{/);
    expect(teams).toMatch(/courseHcp\.get\(m\.playerId\) \?\? m\.player\.handicap/);
  });

  it("scores a team match off the same handicaps the Teams screen shows", () => {
    // These were two different numbers. `recomputeTeamMatch` priced the side
    // off `Player.handicap` — the roster INDEX — while `teamsForStage` showed
    // the same side converted for its tees, so a club that rated its tees was
    // shown one side handicap and scored by another. One conversion, read the
    // same way in both places, and the round's own numbers on top of it.
    const recompute = actions.slice(actions.indexOf("async function recomputeTeamMatch"));
    // `roundCourseHandicaps`, which is the tee conversion plus the round's own
    // set plus the fixture's. This pinned a bare `courseHandicapMap(` and so
    // could not tell the conversion being present from it being right: the call
    // it was satisfied by read the TOURNAMENT's tees, and a team match that
    // named its own venue was scored off another club's slope.
    expect(recompute).toMatch(/roundCourseHandicaps\(\{/);
    expect(recompute).toMatch(/match: matchVenue/);
    // `priced` is the round's own rows and the players, as THIS MATCH reads them: where it is played at a course of its own
    // the round's frozen course figure is not its figure (13 Dec 2026, `playersInMatch`). The rows still come from the round.
    // With the course the ROUND is played at (n7, 22 Dec 2026): a match naming the round's own course is not a match elsewhere.
    expect(recompute).toMatch(
      /const priced = playersInMatch\([\s\S]{0,60}\(id\) => teamRound\.get\(id\), matchVenue, courseIdPlayed\(\{ stage: stage \?\? null, event: event \?\? null \}\)\)/,
    );
    expect(recompute).toMatch(/players: priced\.players,/);
    // The EXACT reader, with the unrounded figure handed to it: both uses below
    // take an allowance, and an allowance is taken before rounding (Rule 6.2a).
    expect(recompute).toMatch(
      /roundHandicapExactOf\(priced\.rowOf\(p\.id\), teamHcp\.get\(p\.id\) \?\? p\.handicap, teamHcp\.exact\(p\.id\)/,
    );
    // A shared ball: each member's EXACT figure, and whether they left the
    // field, through the one function that prices a side (2026-11-04: this
    // handed every member to `sidePlayingHandicap`, withdrawn or not). Since
    // FA1b (2026-12-08) the members reach it through `matchSideBalls`, the one
    // builder of a side's balls, which the league table uses too.
    expect(recompute).toMatch(
      /members\.map\(\(m\) => \(\{\s*playerId: m\.playerId,\s*exact: playsOffExact\(m\.player\),\s*withdrawn: hasLeftTheField\(m\.player\.status\),\s*parStrokes: roundParStrokesOf\(priced\.rowOf\(m\.playerId\), teamHcp\.parStrokes\(m\.playerId\)\),?\s*\}\)\)/,
    );
    expect(recompute).toMatch(/return matchSideBalls\(/);
    expect(read("src/lib/services/match-side-balls.ts")).toMatch(/sideHandicapFromPartners\(partners, round\)/);
    /**
     * THE GUARANTEE, NOT THE SHAPE. This pinned `courseHandicap:
     * playsOff(m.player)` — the field of a `TeamMemberCard`, because the match
     * used to be decided by building a `TeamCard` per side. Four-ball match
     * play now goes off the lowest handicap in the match, so a side reaches
     * the engine as BALLS and the field is `playingHandicap`. The old spelling
     * described a data structure; what must never change is where the NUMBER
     * comes from, which is `playsOff` either way.
     *
     * Both negatives kept, and they are the safe direction: any future shape
     * that reaches for the roster index fails here whatever it calls the field.
     */
    // Since 2026-10-14 through `playingHandicapInRound`, the one place a round
    // is priced (`a-round-is-priced-one-way.test.ts`), handed this round's row
    // and the same converted figures `playsOffExact` reads.
    // Since FA1b the price is `matchSideBalls`'s `playsOff`, which sets each ball's `playingHandicap`.
    expect(recompute).toMatch(/return playingHandicapInRound\(teamPricing, priced\.rowOf\(m\.player\.id\), \{/);
    expect(read("src/lib/services/match-side-balls.ts")).toMatch(/playingHandicap: playsOff\(p\.playerId\)/);
    expect(recompute).toMatch(/exact: teamHcp\.exact\(m\.player\.id\) \?\? m\.player\.handicap,/);
    expect(recompute).not.toMatch(/courseHandicap: m\.player\.handicap/);
    expect(recompute).not.toMatch(/playingHandicap: m\.player\.handicap/);
  });

  /**
   * THREE READERS OF ONE QUESTION, AND THEY MUST AGREE.
   *
   * "How many shots does this player get in this match" is answered by the
   * engine (`matchHolesOffTheLow`), by the printed card, and by the score
   * entry screen. For a long time the engine said one thing and the other two
   * said another: every player their full allowance, which is the net-MEDAL
   * answer. Ajay asked the question that found the last one — "is this also
   * reflecting in the online score entry?" — and it was not.
   *
   * Pinned as the GUARANTEE rather than a spelling: each reader subtracts the
   * lowest figure in the match before allocating. The negative is the half
   * that matters, because the wrong version is the tidier one to write.
   */
  it("the entry screen allocates a team match off the lowest handicap in it", () => {
    const entry = readSource("src/app/(app)/entry/page.tsx");
    // It knows a match from a medal at all.
    expect(entry).toMatch(/isHeadToHead\(activeStage\.type\)/);
    // And every card it builds goes through the ONE definition of what a
    // player receives in a match — the same function the engine and the
    // printed card call, which is what makes "both online and paper cards
    // should match" true by construction rather than by coincidence. Two call
    // sites: the shared ball and the four-ball.
    // `playsOffHere` asks the round's basis first: a gross match draws no dots (F1, 13 Dec 2026).
    expect(entry).toMatch(/shots: matchStrokesPerHole\(playsOffHere\(t\.playingHandicap\), low,/);
    expect(entry).toMatch(/teamMatchPlay \? playsOffInMatch\(activeStage\.scoringBasis, playing\) : playing/);
    // What a player's own ball plays off comes with the side (`TeamMemberView.playing`).
    // The screen used to work it out itself, off the rounded course handicap.
    expect(entry).toMatch(/shots: matchStrokesPerHole\(playsOffHere\(m\.playing \?\? 0\), low,/);
    expect(entry).not.toMatch(/AllowancePct\) \/ 100/);
    // The shape it used to have, which reads perfectly well and is wrong.
    expect(entry).not.toMatch(/shots: allocatedStrokes\(m\.handicap, teamAllowance,/);
  });

  it("the printed card and the entry screen share one definition of the shots", () => {
    // Not "they agree" — they agree by construction now. What this refuses is
    // a future caller re-deriving the subtraction inline, which is exactly how
    // the three readers drifted apart in the first place.
    // The printed card is built in the Print kit's service since 2026-10-23.
    // The strokes of a match on paper are dealt in `print-matches.ts` since 13 Dec 2026, match by match.
    const card = readSource("src/lib/services/print-matches.ts");
    const entry = readSource("src/app/(app)/entry/page.tsx");
    for (const src of [card, entry]) {
      expect(src).toMatch(/matchStrokesPerHole\(/);
      expect(src).not.toMatch(/allocatedStrokes\(\s*Math\.max\(0,/);
    }
  });

  it("allocates net match play off the round's Course Handicap", () => {
    // The guarantee, not a spelling: the strokes handed to deriveNetHoles pass
    // through BOTH resolutions — the tee conversion, and what this round says
    // the player plays off. Either one missing is a wrong answer with no
    // symptom, since an unrated course and a round with no override both leave
    // the number untouched.
    const save = actions.slice(actions.indexOf("deriveMatchFromItsCards"));
    // And since 2026-10-14 the PLAYING handicap the screens show, through the one
    // place a round is priced: the allowance and the strokes for the pars with it.
    // And as MATCH PLAY, whatever format the round was left on (F6, 13 Dec 2026).
    expect(save).toMatch(/const pricing = matchPricing\(stage, event\);/);
    // The round's row for the player, as this match reads it (`playersInMatch`): the same row, but where the match is at its own course.
    expect(save).toMatch(
      /const priced = playersInMatch\([\s\S]{0,400}\(id\) => netRound\.get\(id\),\s*match,\s*courseIdPlayed\(\{ stage: stage \?\? null, event: event \?\? null \}\),\s*\)/,
    );
    expect(save).toMatch(/playingHandicapInRound\(pricing, priced\.rowOf\(p\.id\), \{/);
    const state = readSource("src/lib/services/tournament.ts");
    expect(state.slice(state.indexOf("matchHandicapFor: (playerId: string, matchId: string) => {"))).toMatch(/matchPricing\(round, event\)[\s\S]{0,400}playingHandicapInRound\(pricing,/);
    // And paper asks that same figure, never one of its own.
    expect(readSource("src/lib/services/print-matches.ts")).toMatch(/off\(state\.matchHandicapFor\(id, m\.id\)\)/);
    expect(save).toMatch(/whole: netHcp\.get\(p\.id\) \?\? p\.handicap,/);
    expect(save).toMatch(/parStrokes: netHcp\.parStrokes\(p\.id\),/);
    expect(save).toMatch(/netMode \? netFor\(playerA\) : 0/);
    expect(save).toMatch(/netMode \? netFor\(playerB\) : 0/);
    expect(save).not.toMatch(/netMode \? playerA\?\.handicap/);
    // Behaviour, against a rated tee and a real override:
    // round-handicap.audit.test.ts, "a net match is priced off the round".
  });

  it("falls back to the raw index everywhere, so unrated courses are unchanged", () => {
    // Every fallback is the player's own index. That is what makes this migration
    // invisible until a club actually enters a rating.
    // Standings level on the lower handicap: the order a tournament completed before ruling 9 published was by the Course
    // Handicap, or the player's own index where there is none. One going on now goes by the index itself, above.
    expect(service).toMatch(/courseHcp\.get\(id\) \?\? players\.find\(\(p\) => p\.id === id\)\?\.handicap \?\? NO_FIGURE/);
    // And no read of it, the board's or a match's, is left without a fallback.
    const reads = service.match(/\bcourseHcp\.(?:get|exact)\([^()]*\)[^\n]{0,4}/g) ?? [];
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.filter((r) => !/\) \?\? /.test(r))).toEqual([]);
    expect(teams).toMatch(/\?\? m\.player\.handicap/);
    // Net match play resolves both players through one helper now, so the
    // fallback is written once — `p` is whichever of the two is being priced.
    expect(actions).toMatch(/netHcp\.get\(p\.id\) \?\? p\.handicap/);
  });
});

describe("individual standings play off the Playing Handicap", () => {
  it("applies the stage's allowance to each scorecard", () => {
    // The format table has carried 95% for an individual medal (WHS Appendix
    // C) since it was written, and the team engines honoured it; the
    // individual standings used the raw Course Handicap, so every medal ran
    // off 100% and nobody could see why the numbers differed from the sheet.
    const src = read("src/lib/services/tournament.ts");
    // And the round's type with it: the allowance is the ROUND's (`round-allowance.ts`),
    // taken there by `playingHandicapInRound` — or its parts, which is the same
    // call with the working kept (`playingHandicapPartsInRound`, 2026-10-24) —
    // which this resolver hands the stage.
    // The three statements of `round-allowance.ts` (`allowanceForBall` since S7) are held in
    // `round-allowance-wiring.test.ts`, which reads that module's text and so cannot run in the sandbox.
    expect(src).toMatch(/playingHandicap(Parts)?InRound\(stage, ctx\.roundHandicapFor/);
    // The per-round Course Handicap still reaches playingHandicapFrom with the
    // round's allowance. Asserted on the two facts rather than on one exact
    // expression: the round-handicap override put `resolveRoundHandicap`
    // between them, and a test pinned to the wording failed while the
    // behaviour it names was untouched. What matters is that the number going
    // in is this round's Course Handicap and the allowance is applied to it.
    expect(src).toMatch(/whole: byRound\.get\(playerId\) \?\? ctx\.fallback\.get\(playerId\) \?\? 0,/);
    // And it is the UNROUNDED figure the allowance is taken of. `resolved.handicap`
    // here was the defect: 95% of a rounded course handicap, rounded again.
    expect(src).toMatch(/exact: byRound\.exact\(playerId\)/);
    expect(src).not.toMatch(/PlayingHandicap(From)?\(resolved\.handicap/);
  });

  it("puts the confirmed field on the table, each in the flight he was in at that round", () => {
    const src = read("src/lib/services/tournament.ts");
    expect(src).toMatch(/const domainPlayers = onTheTableAfter\(tableRound, tableField\);/);
    // `tableField` is the confirmed field with the flight each player was in at that round, and nothing else of theirs changed.
    expect(src).toMatch(/const tableField = fieldAsOf\([^;]*, confirmed\);/);
    expect(src).toMatch(/field\.map\(\(p\) => \(\{ \.\.\.p, groupId: then\.get\(p\.id\) \?\? p\.groupId \}\)\) : field;/);
  });
});

describe("handicap conversion follows each round's own hole count", () => {
  it("resolves both conversions and picks per card", () => {
    // A tournament mixing an 18-hole round with a 9-hole one used a single
    // map keyed to whichever round came first, so the other round's cards
    // were converted on the wrong hole count.
    const src = read("src/lib/services/tournament.ts");
    // The tee policy is required in both, and must be the SAME one: which
    // tees a player is held to cannot depend on whether the round is nine
    // holes or eighteen.
    // And the same FIELD, for the lowest par being played (Rule 6.2b).
    expect(src).toMatch(/courseHandicapMap\(withFlightTee, teeRatings, defaultTeeId, 18, teePolicy, fieldForPar\)/);
    expect(src).toMatch(/courseHandicapMap\(withFlightTee, teeRatings, defaultTeeId, 9, teePolicy, fieldForPar\)/);
    expect(src).toMatch(/stage\?\.holes === 9 \? ctx\.courseHcp9 : ctx\.courseHcp18/);
  });

  it("gives the weekly view the same resolver rather than its own", () => {
    // The whole reason the pricing was extracted. A league night and the
    // event totals reading a player's net score differently is the worst
    // possible bug here: both look right, and only the member notices.
    const week = read("src/lib/services/week-view.ts");
    expect(week).toMatch(/state\.strokeHandicapFor/);
    // Rebuilding any of these here means it has started pricing cards itself.
    expect(week).not.toMatch(/playingHandicapFrom|effectiveAllowance|courseHandicapMap/);
  });
});
