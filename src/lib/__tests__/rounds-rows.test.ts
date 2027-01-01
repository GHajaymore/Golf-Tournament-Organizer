import { describe, expect, it, vi } from "vitest";

// `termsFor` sits beside the event's own reader, which holds the database: nothing here asks it anything.
vi.mock("@/lib/db", () => ({ prisma: {} }));

import { closeRoundHref } from "../domain/closing-words";
import { eventNext, type EventNext } from "../domain/event-next";
import { tournamentStatus } from "../domain/tournament-status";
import { TODAY as MACHINE_DAY, cellOf, day as dayWords } from "../domain/__tests__/event-next-fixtures";
import { FAMILY_FIXTURES, round as roundFacts } from "../domain/__tests__/tournament-facts-fixtures";
import { formatFitsRound } from "../domain/round-choices";
import { STANDINGS_OVER_WORDS } from "../domain/standings-over";
import {
  DIFFERS,
  EVERY,
  acrossRounds,
  allowanceFace,
  backAtOnce,
  ballsFace,
  cardsFace,
  carryFace,
  carryRounds,
  changedSaid,
  closingRound,
  cupFace,
  cupTieFace,
  customiseHolds,
  customiseRoundsTitle,
  cutFace,
  cutRounds,
  drawFace,
  everyFace,
  extraHolesFace,
  formatSaid,
  isChanged,
  levelMatchFace,
  playByFace,
  reachOf,
  reached,
  resultFace,
  roundFace,
  roundsBand,
  roundOwesDay,
  roundsDock,
  roundsLocks,
  roundsShown,
  rowAskedFor,
  rowForDoor,
  rowNamed,
  scoringFace,
  staysWords,
  strokeTiesFace,
  tableFace,
  termPress,
  tieDetails,
  unplayedRounds,
  type CardRound,
  type Face,
} from "../domain/rounds-rows";
import { PLAYABLE_FORMAT_NAMES, isManualFormat, needsTeams } from "../formats";
import { levelMatchLine } from "../domain/tie-words";
import { STAGE_TYPE_INFO } from "../stage-types";
import { COMPLETED, ROUNDS_LOCK, card, cardsOf, round, stagesOf } from "./rounds-card-fixture";

/**
 * ROUNDS & FORMATS, LINE BY LINE (RD-08): what each line says, where the answer comes from, what is fixed, what a press may do and which
 * rounds it reaches. Every expectation is written by hand from the spec and the Golf Product Lead's ruling 4 of 14 Dec 2026. Nothing
 * here draws a screen: that is `rounds-card.test.tsx`.
 */

/** The words as they are read: some hold together on one line. */
const read = (words: string) => words.split(String.fromCharCode(160)).join(" ");
const said = (f: Face | null) => (f ? [read(f.answer), read(f.detail)] : null);
const GB = { locale: "en-GB", weekly: false };
const r1 = card();
const ladder = "Last 9, 6 and 3 holes, then the final hole.";

describe("a standard medal", () => {
  it("is five lines, each in the spec's own words, and all standard", () => {
    expect(said(roundFace(r1, GB))).toEqual(["Stroke play, 18 holes", "Sat 19 Dec"]);
    const scoring = scoringFace(r1);
    const allowance = allowanceFace(r1);
    const ties = strokeTiesFace(r1);
    expect(said(scoring)).toEqual(["Net", "Gross is shown beside it."]);
    expect(scoring?.dflt).toEqual({ value: "net", source: "standard" });
    expect(said(allowance)).toEqual(["95% of course handicap", ""]);
    expect(allowance?.dflt?.source).toBe("the recommended allowance for individual stroke play");
    expect(said(ties)).toEqual(["Countback", ladder]);
    expect(said(cardsFace(r1, { scoreApproval: "staff", attestBy: "marker", signs: true }))).toEqual(["Signed by marker and player", "Then approved by the committee"]);
    expect(changedSaid([scoring, allowance, ties].flatMap((f) => (f ? [f] : [])))).toBe("All standard");
  });

  it("Details says the method in full, with the handicap fractions only for a net score", () => {
    const words = tieDetails(r1).join(" ");
    expect(words).toContain("the better last 9 holes wins. Then the last 6, the last 3, and the final hole.");
    expect(words).toContain("For net scores, ½, ⅓, ⅙ and 1/18 of the playing handicap come off.");
    expect(tieDetails(card({ basis: "gross" })).join(" ")).not.toContain("net scores");
  });

  it("nine holes start at the last six, and several rounds start with the last round", () => {
    const nine = card({ holes: 9 });
    expect(said(strokeTiesFace(nine))?.[1]).toBe("Last 6 and 3 holes, then the final hole.");
    expect(tieDetails(nine).join(" ")).toContain("the better last 6 holes wins. Then the last 3, and the final hole.");
    const [first] = cardsOf([round(1), round(2)]);
    expect(said(strokeTiesFace(first))?.[1]).toMatch(/^The better last round first\./);
    expect(tieDetails(first).join(" ")).toContain("the better last round wins. Then the last 9 holes,");
  });
});

describe("what a round is", () => {
  it("is said as it is played, with its day, its nine, its cards and what does not fit", () => {
    expect(said(roundFace(card({ day: "" }), GB))).toEqual(["Stroke play, 18 holes", "No day yet"]);
    expect(said(roundFace(card({ holes: 9, nine: "back", cards: 3 }), GB))).toEqual(["Stroke play, 9 holes", "Sat 19 Dec. Back nine. 3 cards in"]);
    expect(said(roundFace(card({ closed: true, cards: 24 }), GB))?.[1], "a finished round says so, and not its cards").toBe("Sat 19 Dec. Finished");
    expect(read(roundFace(card({ warnings: ["Points and strokes do not add up."] }), GB).detail)).toContain("Points and strokes do not add up");
    expect(said(roundFace(card({ type: "Bracket Stage", format: "Match Play", day: "", deadline: "2026-12-30" }), GB))).toEqual(["Knockout, match play, 18 holes", "Play each match by Wed 30 Dec"]);
    expect(read(roundFace(card({ type: "Round Robin", format: "Match Play" }), GB).answer)).toBe("Round robin, match play, 18 holes");
    expect(read(roundFace(card({ type: "Round Robin", format: "Match Play" }), { ...GB, weekly: true }).answer), "a league's week says the game alone").toBe("Match play, 18 holes");
  });

  it("a day it owes leaves the line unanswered, so it asks", () => {
    expect(roundFace(card({ day: "", dayOwed: true }), GB).value).toBe("");
    expect(roundFace(card({ day: "" }), GB).value).not.toBe("");
  });

  it("the round with no day is the one asked, though publishing does not wait for it; a lone round and a knockout are not", () => {
    const two = FAMILY_FIXTURES.stroke();
    const rounds = [{ ...two.rounds[0], id: "r1", scheduled: true }, { ...two.rounds[0], id: "r2", label: "Round 2", scheduled: false }];
    const st = tournamentStatus({ ...two, rounds });
    expect(st.rounds[1].needs.find((n) => n.key === "date")?.holds, "CONTROL: the machine needs the day and does not hold publishing").toBe(false);
    expect(rounds.map((r) => roundOwesDay(st, { id: r.id, type: "Stroke Play Round" }))).toEqual([false, true]);
    expect(roundOwesDay(st, { id: "r2", type: "Bracket Stage" })).toBe(false);
    const lone = tournamentStatus({ ...two, rounds: [{ ...two.rounds[0], id: "r1", scheduled: false }] });
    expect(roundOwesDay(lone, { id: "r1", type: "Stroke Play Round" })).toBe(false);
  });

  it("a league asks only its next unplayed week for a day, and a played week nothing", () => {
    const f = FAMILY_FIXTURES.league();
    const undated = f.rounds.map((r) => ({ ...r, scheduled: false }));
    const asks = (rounds: typeof undated) => {
      const st = tournamentStatus({ ...f, rounds });
      return rounds.map((r) => roundOwesDay(st, r));
    };
    expect(asks(undated)).toEqual([true, false, false]);
    expect(asks(undated.map((r, i) => (i === 0 ? { ...r, hasResult: true, closed: true } : r)))).toEqual([false, true, false]);
  });

  it("a format keeps the capitals it is known by", () => {
    expect([formatSaid("Modified Stableford"), formatSaid("Four-Ball"), formatSaid("Four-Ball", false)]).toEqual(["Modified Stableford", "Four-ball", "four-ball"]);
  });
});

describe("the conditions are the round's own terms", () => {
  const value = (r: CardRound, label: string) => r.terms.find((t) => t.label === label)?.value ?? "";
  const cells = STAGE_TYPE_INFO.flatMap(({ key }) => PLAYABLE_FORMAT_NAMES.filter((f) => formatFitsRound(key, f)).flatMap((format) => ["net", "gross", "both"].map((basis) => card({ type: key, format, basis }))));

  it("every kind of round says what the rules pages say, and nothing they do not", () => {
    let read = 0;
    for (const r of cells) {
      const cell = `${r.type} / ${r.format} / ${r.scoringBasis}`;
      const scoring = scoringFace(r);
      if (scoring) expect(value(r, "Scoring").startsWith("Stableford") ? "Points, net" : value(r, "Scoring"), cell).toBe(scoring.answer);
      const allowance = allowanceFace(r);
      const term = value(r, "Handicap allowance");
      if (allowance) {
        expect(term, `${cell}: a share the rules pages do not say`).not.toBe("");
        expect(term.toLowerCase().startsWith(allowance.answer.toLowerCase()), `${cell}: "${allowance.answer}" against "${term}"`).toBe(true);
        read += 1;
      }
      const ties = strokeTiesFace(r);
      if (ties) expect(value(r, "Ties").toLowerCase(), cell).toContain(ties.detail.toLowerCase());
    }
    // CONTROL: the sweep read something.
    expect(cells.length).toBeGreaterThan(30);
    expect(read).toBeGreaterThan(15);
  });

  it("no round wears another shape's rule for a level score", () => {
    for (const r of cells.filter((c) => !isManualFormat(c.format))) {
      const rules = { stroke: strokeTiesFace(r), extra: extraHolesFace(r), cup: cupTieFace(r), robin: levelMatchFace(r, [], "") };
      const drawn = Object.entries(rules).flatMap(([name, f]) => (f ? [name] : []));
      const right: Record<string, string> = { "Stroke Play Round": "stroke", "Bracket Stage": "extra", "Single Match Stage": "extra", "Team Session": "cup", "Round Robin": "robin" };
      expect(drawn.filter((d) => d !== right[r.type]), `${r.type} / ${r.format}`).toEqual([]);
    }
    // CONTROL: each shape does draw its own.
    expect(strokeTiesFace(r1)).not.toBeNull();
    expect(cupTieFace(card({ type: "Team Session", format: "Four-Ball" }))?.answer).toBe("A level match is halved");
  });

  it("gross has no Allowance line; points have nothing to choose; both says which leads", () => {
    const gross = card({ basis: "gross" });
    expect(allowanceFace(gross)).toBeNull();
    // A gross round of SIDES too: its sides have a share on file, and nobody is given a stroke of it.
    expect(allowanceFace(card({ format: "Four-Ball", basis: "net" })), "CONTROL: a net round of sides says its share").not.toBeNull();
    expect(allowanceFace(card({ format: "Four-Ball", basis: "gross" }))).toBeNull();
    expect(said(scoringFace(gross))).toEqual(["Gross", "Net is shown beside it."]);
    const points = scoringFace(card({ format: "Stableford" }));
    expect(said(points)).toEqual(["Points, net", "Stableford is always played off handicap."]);
    expect(points?.dflt).toBeNull();
    expect(said(scoringFace(card({ basis: "both" })))).toEqual(["Gross and net", "Net leads, gross beside it."]);
  });

  it("a gross match says nothing of net beside it, because nothing else is shown", () => {
    const match = { type: "Round Robin", format: "Match Play" };
    expect(scoringFace(card({ ...match, basis: "gross" }))?.detail).toBe("");
    expect(scoringFace(card({ ...match }))?.detail).toBe("");
  });

  it("a committee's own percentage is its own, and the recommended figure set by hand is the standard", () => {
    const own = allowanceFace(card({ share: 100 }));
    expect(own?.answer).toBe("100% of course handicap");
    expect(own && isChanged(own)).toBe(true);
    expect(own?.standardSays).toBe("The standard is 95%, the recommended allowance for individual stroke play.");
    const same = allowanceFace(card({ share: 95 }));
    expect(same && isChanged(same)).toBe(false);
  });

  it("singles off handicap are the full difference, and say so", () => {
    const f = allowanceFace(card({ type: "Round Robin", format: "Match Play" }));
    expect(said(f)).toEqual(["100% of course handicap", "The higher handicap gets the difference."]);
    expect(f?.dflt?.source).toBe("the recommended allowance for singles match play");
  });

  it("singles off a figure the committee set say that figure, and the way back to the full difference", () => {
    const own = allowanceFace(card({ type: "Round Robin", format: "Match Play", share: 90 }));
    expect(said(own)).toEqual(["90% of course handicap", "The higher handicap gets the difference."]);
    expect(own && isChanged(own)).toBe(true);
    expect(own?.standardSays).toBe("The standard is 100% of course handicap, the recommended allowance for singles match play.");
    // CONTROL: the full handicap set by hand is the standard, so nothing is away from it.
    const full = allowanceFace(card({ type: "Round Robin", format: "Match Play", share: 100 }));
    expect(said(full)?.[0]).toBe("100% of course handicap");
    expect(full && isChanged(full)).toBe(false);
  });

  it("a knockout still stored on Stroke Play is played in matches, so it says the match's share and never a medal's 95%", () => {
    const f = allowanceFace(card({ type: "Bracket Stage", format: "Stroke Play" }));
    expect(said(f)).toEqual(["100% of course handicap", "The higher handicap gets the difference."]);
    expect(f?.dflt?.source).toBe("the recommended allowance for singles match play");
    // CONTROL: a gross match gives no strokes, and a medal is at the medal's.
    expect(allowanceFace(card({ type: "Bracket Stage", format: "Stroke Play", basis: "gross" }))).toBeNull();
    expect(allowanceFace(r1)?.answer).toBe("95% of course handicap");
  });

  it("balls are asked only where a side's balls are counted", () => {
    expect(ballsFace(r1)).toBeNull();
    expect(ballsFace(card({ format: "Foursomes" }))).toBeNull();
    expect(ballsFace(card({ format: "Four-Ball" }))?.answer).toBe("Best 1 of the side's scores on each hole");
    const two = ballsFace(card({ format: "Best Ball", countBest: 2 }));
    expect(two && isChanged(two)).toBe(true);
  });
});

describe("a level match", () => {
  it("a knockout plays extra holes from the hole it began on: the 10th on the back nine", () => {
    const knockout = { type: "Bracket Stage", format: "Match Play" };
    expect(said(extraHolesFace(card(knockout)))).toEqual(["Extra holes from the 1st, hole by hole", "Strokes are given as in the round"]);
    expect(extraHolesFace(card({ ...knockout, holes: 9, nine: "back" }))?.answer).toBe("Extra holes from the 10th, hole by hole");
    expect(extraHolesFace(card({ ...knockout, holes: 9, nine: "front" }))?.answer).toBe("Extra holes from the 1st, hole by hole");
    expect(said(extraHolesFace(card({ ...knockout, basis: "gross" }))), "strokes in a gross match").toEqual(["Extra holes from the 1st, hole by hole", ""]);
  });

  it("each shape's line is the rules pages' own sentence, laid out on a line and never reworded", () => {
    const level = ["last-9", "sudden-death"] as const;
    const read: string[] = [];
    for (const type of ["Bracket Stage", "Single Match Stage", "Team Session", "Round Robin"]) {
      for (const format of PLAYABLE_FORMAT_NAMES.filter((name) => formatFitsRound(type, name) && !isManualFormat(name))) {
        for (const [holes, nine] of [[18, "full"], [9, "front"], [9, "back"]] as const) {
          const r = card({ type, format, holes, nine });
          const f = extraHolesFace(r) ?? cupTieFace(r) ?? levelMatchFace(r, level, "");
          if (!f) continue;
          const letters = (words: string) => words.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
          const line = levelMatchLine({ type, holes, nine, gross: false, sides: needsTeams(format) }, level).value;
          expect(letters(`${f.answer} ${f.detail}`), `${type} / ${format} / ${nine}`).toBe(letters(line));
          read.push(type);
        }
      }
    }
    // CONTROL: every shape was read.
    expect(new Set(read).size).toBe(4);
  });

  it("a round robin's singles follow the event's order; two sides always stay halved", () => {
    const singles = card({ type: "Round Robin", format: "Match Play" });
    expect(levelMatchFace(singles, [], "")?.answer).toBe("Stays halved");
    expect(levelMatchFace(singles, ["last-9", "last-6", "last-3", "last-1"], "")?.answer).toBe("Card countback: last 9, 6, 3, then the last hole");
    const pairs = levelMatchFace(card({ type: "Round Robin", format: "Four-Ball" }), ["last-9", "last-6"], "");
    expect(pairs?.answer).toBe("Stays halved");
    expect(pairs && isChanged(pairs)).toBe(false);
  });
});

describe("who vouches for the score", () => {
  const club = { scoreApproval: "staff", attestBy: "marker", signs: true } as const;
  it("is claimed only where it is true", () => {
    expect(cardsFace(r1, { ...club, scoreApproval: "players" })?.detail).toBe("The committee does not approve each card");
    expect(cardsFace(card({ format: "Four-Ball" }), club)).toMatchObject({ label: "Cards", answer: "Signed by the marker and one of the side" });
    for (const none of [card({ format: "Scramble" }), card({ type: "Bracket Stage", format: "Match Play" })]) expect(cardsFace(none, club), none.format).toBeNull();
    expect(cardsFace(r1, { ...club, signs: false })).toBeNull();
    expect(cardsFace(card({ type: "Round Robin", format: "Match Play" }), club)).toMatchObject({ label: "Results", answer: "The committee approves each result" });
  });
});

describe("one line for several rounds", () => {
  const line = (rounds: CardRound[], of: (r: CardRound) => Face | null) => acrossRounds(rounds.flatMap((r) => { const f = of(r); return f ? [{ label: r.label, face: f }] : []; }), { total: rounds.length, unit: "Round" });

  it("says once what every round says", () => {
    expect(said(line(cardsOf([round(1), round(2)]), allowanceFace))).toEqual(["95% of course handicap", ""]);
  });

  it("names the rounds that differ and the way back", () => {
    const f = line(cardsOf([round(1), round(2, { share: 100 })]), allowanceFace);
    expect(said(f)).toEqual([DIFFERS, "Round 1: 95%. Round 2: 100%."]);
    expect(read(f.standardSays)).toBe("The standard: Round 2 95%.");
    expect(isChanged(f)).toBe(true);
  });

  it("each at its own standard has changed nothing", () => {
    const f = line(cardsOf([round(1, { type: "Round Robin", format: "Four-Ball" }), round(2, { type: "Round Robin", format: "Match Play" })]), allowanceFace);
    expect(f.answer).toBe("Standard for each round");
    expect(isChanged(f)).toBe(false);
  });

  it("a condition some rounds have says which", () => {
    expect(read(line(cardsOf([round(1), round(2, { basis: "gross" })]), allowanceFace).detail)).toBe("Round 1 only");
  });

  it("'n changed' is the number of lines marked changed", () => {
    const both = card({ basis: "gross", share: 100 });
    expect(read(changedSaid([scoringFace(both)].flatMap((f) => (f ? [f] : []))))).toBe("1 changed");
    const two = cardsOf([round(1, { share: 100 }), round(2, { basis: "gross" })]);
    expect(read(changedSaid([line(two, scoringFace), line(two, allowanceFace)]))).toBe("2 changed");
  });
});

describe("the cut and the carried points", () => {
  // Nobody entered unless a row says so: a cut is a rule until there is a field, and says no count of nothing.
  const faceOf = (seeds: Parameters<typeof stagesOf>[0], field = { entered: 0, flights: 1 }) => {
    const stages = stagesOf(seeds);
    const into = cutRounds(stages);
    return into.length > 0 ? cutFace(into.map((s) => ({ label: seeds.find((x) => x.id === s.id)?.label ?? "", round: s })), seeds.length, field) : null;
  };

  // The count a committee checks (UI/UX Lead, 28 Dec 2026), worked by hand. Eight entered in two flights is four a flight: the top
  // two of each is 2 + 2 = 4. Across the field the top two is 2. 40% of eight is 3.2, and a part of a player is a player: 4.
  // Sixteen places for eight players is all eight. Holds `sentences(count, …)` in `cutFace`: without it every detail here is "".
  it("says how many of those entered go through, under the answer", () => {
    const cut = (over: object, flights = 1, entered = 8) => faceOf([round(1), round(2, { cut: { cutEnabled: true, cutCount: 2, ...over } })], { entered, flights });
    expect(said(cut({ cutScope: "perFlight" }, 2))).toEqual(["Top 2 in each flight and ties play Round 2", "4 of the 8 entered"]);
    expect(said(cut({}, 2))).toEqual(["Top 2 and ties play Round 2", "2 of the 8 entered"]);
    expect(said(cut({ cutMode: "percent", cutPercent: 40 }))?.[1]).toBe("4 of the 8 entered");
    expect(said(cut({ cutCount: 16 }))?.[1]).toBe("8 of the 8 entered");
    expect(said(cut({ cutTies: "playoff" }))?.[1], "the tie's own sentence is kept after it").toBe("2 of the 8 entered. A tie for the last place: a play-off.");
    expect(said(faceOf([round(1), round(2)], { entered: 8, flights: 1 }))?.[1], "no cut, no count").toBe("");
    expect(said(cut({}, 1, 0))?.[1], "nobody entered: no count of nothing").toBe("");
  });

  it("two rounds of cards always have the line, one round never, pairs and a knockout never", () => {
    expect(faceOf([round(1), round(2)])?.answer).toBe("Everyone plays Round 2");
    expect(faceOf([round(1), round(2), round(3)])?.answer).toBe("Everyone plays every round");
    expect(faceOf([round(1)])).toBeNull();
    expect(faceOf([round(1, { format: "Four-Ball" }), round(2, { format: "Four-Ball" })])).toBeNull();
    expect(faceOf([round(1), round(2, { type: "Bracket Stage", format: "Match Play" })])).toBeNull();
  });

  it("says who goes through and how a tie for the last place is settled", () => {
    const cut = (over: object) => faceOf([round(1), round(2, { cut: { cutEnabled: true, cutCount: 16, ...over } })]);
    expect(said(cut({}))).toEqual(["Top 16 and ties play Round 2", ""]);
    expect(said(cut({ cutTies: "playoff" }))).toEqual(["Top 16 play Round 2", "A tie for the last place: a play-off."]);
    expect(cut({ cutMode: "percent", cutPercent: 40, cutScope: "perFlight" })?.answer).toBe("Top 40% in each flight and ties play Round 2");
    expect(isChanged(cut({}) as Face)).toBe(true);
  });

  it("points carry between round robins only, and an unasked question says so", () => {
    const rr = { type: "Round Robin", format: "Match Play" };
    expect(carryRounds([round(1, rr), round(2), round(3, rr)]).map((c) => [c.from.id, c.into.id])).toEqual([["r1", "r3"]]);
    expect(carryRounds([round(1), round(2)])).toEqual([]);
    expect(said(carryFace({ into: "Round 2", answered: false, enabled: false, percent: 0 }))).toEqual(["Round 2 starts fresh", "Not chosen yet"]);
    expect(carryFace({ into: "Round 2", answered: true, enabled: true, percent: 50 }).answer).toBe("50% of the points carry into Round 2");
    expect(carryFace({ into: "Round 2", answered: true, enabled: true, percent: 100 }).answer).toBe("All points carry into Round 2");
  });
});

describe("what the whole event holds", () => {
  it("the overall result is never answered for her", () => {
    expect(resultFace("").answer).toBe("Not chosen yet");
    expect(said(resultFace("season"))?.[0]).toBe(STANDINGS_OVER_WORDS.season.label);
  });

  it("the cup: more than half is the standard, and who holds it decides a tied cup", () => {
    const teams = [{ id: "a", name: "Oaks" }, { id: "b", name: "Pines" }];
    expect(said(cupFace({ teams, pointsToWin: 0, holder: "" }))).toEqual(["More than half the points", "Nobody holds the cup, so a tied cup is shared."]);
    const set = cupFace({ teams, pointsToWin: 14.5, holder: "a" });
    expect(said(set)).toEqual(["14.5 points", "Oaks hold the cup, so they keep it on a tie."]);
    expect(isChanged(set)).toBe(true);
    expect(isChanged(cupFace({ teams, pointsToWin: 0, holder: "a" })), "who holds it is not a change of rule").toBe(false);
  });

  it("play by, the draw and the table", () => {
    expect(playByFace(null, "en-GB").answer).toBe("Set after the draw");
    expect(playByFace([{ label: "Final", iso: "" }], "en-GB").answer).toBe("No days set");
    expect(read(playByFace([{ label: "Semi-finals", iso: "2026-12-19" }, { label: "Final", iso: "" }], "en-GB").answer)).toBe("Semi-finals by Sat 19 Dec");
    const one = drawFace({ mode: "single", label: "One bracket", first: false, divided: false, qualify: { mode: "perFlight", perFlight: 2, overall: 8 }, madeOn: "Seeded from qualification." });
    expect(said(one)).toEqual(["One bracket", "The top 2 of each flight go through. Seeded from qualification"]);
    // Every new event is made with one bracket (ruling of 28 Sep 2026), so that is the standard, and an older event on two flights is away from it.
    expect(isChanged(one)).toBe(false);
    expect(isChanged(drawFace({ mode: "split", label: "Two flights", first: true, divided: false, qualify: { mode: "overall", perFlight: 2, overall: 8 }, madeOn: "" }))).toBe(true);
    expect(isChanged(tableFace(["most-wins"], ["head-to-head"], { said: "most wins", standardSays: "head-to-head", note: "" }))).toBe(true);
  });
});

describe("which rounds a change reaches", () => {
  const rounds = cardsOf([round(1, { cards: 24 }), round(2), round(3)]);

  it("every round with no score, or one; a round with scores is a correction and the organizer's", () => {
    expect(reachOf(rounds, true).map((o) => o.value)).toEqual([EVERY, "r1", "r2", "r3"]);
    expect(reachOf(rounds, false).map((o) => o.value)).toEqual([EVERY, "r2", "r3"]);
    expect(reached(rounds, EVERY, true).changes.map((r) => r.id)).toEqual(["r2", "r3"]);
    expect(reached(rounds, EVERY, true).stays.map((r) => r.id)).toEqual(["r1"]);
    expect(reached(rounds, "r1", true).changes.map((r) => r.id)).toEqual(["r1"]);
    expect(reached(rounds, "r1", false).changes, "an assistant was given a scored round").toEqual([]);
    expect(staysWords([{ label: "Round 1", short: "95%" }])).toBe("Round 1 stays at 95%. It has scores.");
  });

  it("Change before a score, Correct after, for the organizer, and nothing where the rule refuses", () => {
    expect(termPress(rounds, false)).toBe("change");
    const scored = cardsOf([round(1, { cards: 24 })]);
    expect(termPress(scored, true)).toBe("correct");
    expect(termPress(scored, false)).toBeNull();
    const shut = cardsOf([round(1, { cards: 24, shut: "Money has been settled on this round." })]);
    expect(termPress(shut, true)).toBeNull();
  });

  it("'Use the standard' saves at once, so it is never offered over scores", () => {
    const back = (cards: number) => {
      const [r] = cardsOf([round(1, { share: 100, cards })]);
      const f = allowanceFace(r);
      return f && backAtOnce([{ round: r, face: f }]);
    };
    expect(back(0)?.map((r) => r.id)).toEqual(["r1"]);
    expect(back(1)).toBeNull();
  });

  it("every round not yet played: never one with cards, nor today's once published", () => {
    const x = cardsOf([round(1, { cards: 2 }), round(2), round(3, { day: "" })]);
    expect(unplayedRounds(x, { today: "2026-12-20", published: false }).map((r) => r.id)).toEqual(["r2", "r3"]);
    expect(unplayedRounds(x, { today: "2026-12-20", published: true }).map((r) => r.id)).toEqual([]);
    expect(unplayedRounds(x, { today: "2026-12-19", published: true }).map((r) => r.id)).toEqual(["r2"]);
  });
});

describe("what is fixed, and why", () => {
  const base = { scoring: [r1], isAdmin: true, ballsFollowAllowance: false };
  const medal = [`round-${r1.id}`, "scoring", "allowance", "deadlines", "who-scores"];

  // Section 1, row 5 (UI/UX Lead, 28 Dec 2026). Holds `because: lock && !completed ? lock.because : null`.
  it("a live event says why it is locked once on the card, in the machine's words, though no line of a medal is fixed", () => {
    expect(roundsLocks({ ...base, locks: [ROUNDS_LOCK], drawn: medal }).because).toBe("Locked because the tournament is live.");
    expect(roundsLocks({ ...base, locks: [], drawn: medal }).because, "before publishing nothing is locked").toBeNull();
    const done = roundsLocks({ ...base, locks: [COMPLETED], drawn: medal });
    expect(done.because, "a completed event says its reason in the one note under the lines, not twice").toBeNull();
    expect(done.notes.map((n) => n.says)).toEqual(["Locked because the tournament is completed."]);
  });

  // L4 (28 Dec 2026). Holds `rounds.some((r) => r.id === asked.round)` in `closingRound`: without it the first row returns "zz-gone".
  it("Close opens on a round of this event only: an id that is not one falls to the round being closed, or to none", () => {
    const two = [{ id: "r1" }, { id: "r2" }];
    expect(closingRound({ open: "close", round: "zz-gone" }, two, "r2"), "another event's round").toBe("r2");
    expect(closingRound({ open: "close", round: "zz-gone" }, two, null)).toBeNull();
    expect(closingRound({ open: "close", round: "r1" }, two, "r2"), "CONTROL: the round the address names").toBe("r1");
    expect(closingRound({ round: "r1" }, two, "r2"), "a round named without Close is not being closed").toBe("r2");
    expect(closingRound({}, two, null)).toBeNull();
  });

  it("a published medal has nothing fixed and no note", () => {
    const { notes, lockOf } = roundsLocks({ ...base, locks: [ROUNDS_LOCK], drawn: medal });
    expect(notes).toEqual([]);
    expect(medal.filter((row) => lockOf(row) !== null)).toEqual([]);
  });

  it("publishing fixes the cut, in one note that names it, with a correction as the way out", () => {
    const { notes, lockOf } = roundsLocks({ ...base, locks: [ROUNDS_LOCK], drawn: [...medal, "cut"] });
    expect(lockOf("cut")).toBe("rounds");
    expect(notes).toEqual([{ id: "rounds", says: "The cut is fixed. Change it only if it is wrong. It was fixed when you published, and a correction is kept on the record.", wayOut: "correction" }]);
    const many = roundsLocks({ ...base, locks: [ROUNDS_LOCK], drawn: ["points", "table"] }).notes[0].says;
    expect(many).toMatch(/^The points and the order for ties in the table are fixed\. Change them/);
  });

  it("an assistant is told who can, and is given no press", () => {
    const [note] = roundsLocks({ ...base, isAdmin: false, locks: [ROUNDS_LOCK], drawn: ["cut"] }).notes;
    expect(note.wayOut).toBeNull();
    expect(note.says).toContain("Only the Organizer can make a committee correction.");
  });

  it("a completed event fixes every line for one reason, and Details still reads", () => {
    const { notes, lockOf } = roundsLocks({ ...base, locks: [COMPLETED], drawn: medal });
    expect(medal.map(lockOf)).toEqual(medal.map(() => "rounds"));
    expect(lockOf("ties")).toBeNull();
    expect(notes).toEqual([{ id: "rounds", says: "Locked because the tournament is completed.", wayOut: { says: "Reopen the tournament", href: "/dashboard" } }]);
  });

  it("scoring and allowance are fixed only when the rounds rule refuses every round, in its own sentence", () => {
    const why = "Money has been settled on this round.";
    const shut = card({ cards: 24, shut: why });
    const all = roundsLocks({ ...base, scoring: [shut], locks: [], drawn: medal });
    expect([all.lockOf("scoring"), all.lockOf("allowance"), all.lockOf("balls")]).toEqual(["scoring", "scoring", null]);
    expect(all.notes).toEqual([{ id: "scoring", says: why, wayOut: null }]);
    expect(roundsLocks({ ...base, scoring: [shut, r1], locks: [], drawn: medal }).notes).toEqual([]);
    expect(roundsLocks({ ...base, scoring: [shut], locks: [], drawn: medal, ballsFollowAllowance: true }).lockOf("balls")).toBe("scoring");
  });
});

describe("the rounds on the card", () => {
  it("more than four fold to the next one and every one that differs or needs something", () => {
    const ten = cardsOf(Array.from({ length: 10 }, (_, i) => round(i + 1, { day: "2026-12-19", cards: i < 2 ? 4 : 0, ...(i === 6 ? { holes: 9 } : {}), ...(i === 8 ? { day: "", dayOwed: true } : {}) })));
    const ids = (x: Partial<Parameters<typeof roundsShown>[1]>) => roundsShown(ten, { inHand: null, asked: null, all: false, ...x }).map((r) => r.id);
    expect(ids({})).toEqual(["r3", "r7", "r9"]);
    expect(ids({ asked: "r5" })).toEqual(["r3", "r5", "r7", "r9"]);
    expect(ids({ all: true })).toHaveLength(10);
    expect(roundsShown(ten.slice(0, 4), { inHand: null, asked: null, all: false })).toHaveLength(4);
    expect(read(everyFace(ten, { weekly: true }).detail)).toBe("Some weeks differ");
    expect(read(everyFace(ten.slice(0, 5), { weekly: false }).detail)).toBe("5 rounds");
  });

  const stop = (key: string, over: Record<string, unknown> = {}) => ({ key, group: "setup", state: "todo", required: true, ...over });
  const job = (over: Record<string, unknown>) => ({ text: "add a round.", action: "Go to Rounds & formats", enabled: true, door: { kind: "go", href: "/stages" }, wayOut: null, key: "setup", ...over });
  const next = (over: Record<string, unknown> = {}) => ({ phase: "setting-up", stops: [stop("setup-details", { state: "done" }), stop("setup-rounds", { state: "now" })], job: job({}), ...over }) as unknown as EventNext;
  const x = { isAdmin: true, shut: [], finalSays: "Results are final", drawHref: {} };

  it("the dock is the machine's one job: one of this card's opens its line, another's is a link there", () => {
    expect(roundsDock(next(), x)).toEqual({ line: { lead: "Next:", says: "add a round." }, press: { label: "Add a round", row: "add-round" } });
    expect(roundsDock(next({ job: job({ key: "day", text: "Round 2 has no day.", action: "Set the day", door: { kind: "go", href: "/stages?round=r2" } }) }), x).press).toEqual({ label: "Set the day", row: "round-r2" });
    expect(roundsDock(next({ job: job({ key: "entries", text: "take entries.", action: "Go to Entries", door: { kind: "go", href: "/registration" } }) }), x).press).toEqual({ label: "Go to Entries", href: "/registration" });
    expect(roundsDock(next({ phase: "complete", job: job({ action: null }) }), x)).toEqual({ line: { says: "Results are final" }, press: null });
    expect(roundsDock(null, x)).toEqual({ line: null, press: null });
  });

  it("a round owed its course has its own press, in the machine's words, and it opens that round: never 'Add a round' beside it (29 Dec 2026)", () => {
    const at = (owed: boolean) => {
      const c = cellOf("stroke", "ready", (f) => ({ ...f, rounds: [roundFacts({ id: "r1", position: 0 }), roundFacts({ id: "r2", position: 1 })], courseOwed: owed ? { rounds: [{ id: "r2", label: "Round 2" }] } : null }))!;
      return eventNext({ status: c.status, facts: c.next, today: MACHINE_DAY, day: dayWords })!;
    };
    expect(at(true).job, "CONTROL: the machine's job is the course").toMatchObject({ key: "setup", text: "Round 2 has no course chosen.", door: { kind: "go", href: "/stages?round=r2" } });
    expect(at(false).job.text, "CONTROL: with none owed it is not").not.toContain("course");
    expect(roundsDock(at(true), x)).toEqual({ line: { lead: "Next:", says: "Round 2 has no course chosen." }, press: { label: "Choose Round 2’s course on Rounds & formats", row: "round-r2" } });
  });

  it("the press that names a round's pairings opens the line that draws them, and goes where they are drawn once that is another room", () => {
    const draw = next({ phase: "live", job: job({ key: "draw", text: "The next round is not drawn yet", action: "Generate Round 2 pairings", roundId: "r2" }) });
    expect(roundsDock(draw, x)).toEqual({ line: { lead: "Next:", says: "The next round is not drawn yet" }, press: { label: "Generate Round 2 pairings", row: "next-draw" } });
    expect(roundsDock(draw, { ...x, drawHref: { r2: "/stages" } }).press).toEqual({ label: "Generate Round 2 pairings", row: "next-draw" });
    expect(roundsDock(draw, { ...x, drawHref: { r1: "/stages", r2: "/foursomes?round=r2" } }).press).toEqual({ label: "Generate Round 2 pairings", href: "/foursomes?round=r2" });
  });

  it("a week with no day opens that week's line, never the form that adds one", () => {
    const week = next({ phase: "live", job: job({ key: "schedule", text: "The next week has no day or deadline yet", action: "Set Week 3's day", roundId: "r3" }) });
    expect(roundsDock(week, x).press).toEqual({ label: "Set Week 3's day", row: "round-r3" });
  });

  it("the press that names a round to close opens the line it is closed on", () => {
    const close = next({ phase: "live", job: job({ key: "close", text: "Round 1 · all 24 cards in", action: "Close Round 1", roundId: "r1", door: { kind: "go", href: closeRoundHref("r1") } }) });
    expect(closeRoundHref("r1")).toBe("/stages?round=r1&open=close");
    expect(roundsDock(close, x).press).toEqual({ label: "Close Round 1", row: "on-the-day" });
  });

  it("a job in a room this person may not open is said, and never offered", () => {
    const go = next({ job: job({ key: "setup", text: "choose the tees.", action: "Open Event details", door: { kind: "go", href: "/event" } }) });
    expect(roundsDock(go, { ...x, isAdmin: false, shut: ["/event"] })).toEqual({ line: { lead: "Next:", says: "choose the tees." }, press: null });
    expect(roundsDock(go, x).press, "CONTROL: the same press for the organizer").toEqual({ label: "Open Event details", href: "/event" });
  });

  it("the band says the step, then the round being played, then that it is over", () => {
    const band = { kicker: "Set up · step 2 of 5", state: "Now" };
    expect(roundsBand(next(), band, [])).toEqual({ kicker: band.kicker, state: "To do" });
    expect(roundsBand(next(), band, [r1])).toEqual(band);
    expect(read(roundsBand(next(), band, cardsOf([round(1, { cards: 3 })])).kicker)).toBe("Round 1 · cards in");
    expect(roundsBand(next({ phase: "complete" }), band, [r1])).toEqual({ kicker: "Rounds · completed", state: null });
    // Done over a round that says it needs a day would be two answers.
    const done = { kicker: "Set up · published", state: "Done" };
    expect(roundsBand(next(), done, [{ ...r1, dayOwed: true }])).toEqual({ kicker: "Set up · published", state: null });
    expect(roundsBand(next(), done, [r1]), "CONTROL").toEqual(done);
  });

  it("every address that named a round or a setting here opens its line", () => {
    expect(rowForDoor("/stages")).toBe("add-round");
    expect(rowForDoor("/stages?round=r2")).toBe("round-r2");
    expect(rowForDoor("/stages?round=r2&open=close")).toBe("on-the-day");
    expect(rowForDoor("/stages?round=r2&open=cut")).toBe("cut");
    expect(rowForDoor("/stages#needs-strokes")).toBe("strokes");
    expect(rowForDoor("/foursomes?round=r2")).toBeNull();
    expect(rowForDoor("/stages-old")).toBeNull();
    expect(rowAskedFor("close")).toBe("on-the-day");
    for (const row of ["allowance", "cut", "ties", "result"]) expect(rowAskedFor(row), row).toBe(row);
    for (const none of [null, undefined, "", "toString", "constructor"]) expect(rowAskedFor(none), String(none)).toBeNull();
    expect(rowNamed({ pathname: "/stages", search: "", hash: "" }), "a bare link to the room is not a wish to add a round").toBeNull();
    expect(rowNamed({ pathname: "/stages", search: "?open=allowance", hash: "" })).toBe("allowance");
  });

  it("Customise names only what is inside it, in the country's own spelling", () => {
    expect(customiseHolds(["who-scores", "deadlines"])).toBe("Who keeps score, deadlines");
    expect(customiseRoundsTitle("us")).toBe("Customize these rounds");
    expect(customiseRoundsTitle("uk")).toBe("Customise these rounds");
  });
});
