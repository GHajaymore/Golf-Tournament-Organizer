import { describe, it, expect } from "vitest";
import {
  tournamentStatus,
  statusRequestOf,
  playRefusalOf,
  roundCloseCheck as closeCheck,
  type RoundCloseFacts,
  type RoundFacts,
  type TournamentFacts,
  ALREADY_COMPLETED,
  ALREADY_LAUNCHED,
  NOT_LAUNCHED_TO_COMPLETE,
  NOT_COMPLETED_TO_REOPEN,
  CASUAL_IS_NEVER_COMPLETED,
} from "../tournament-status";
import { cardsNotFinal, cutBlockers } from "../cut-ready";
import { FAMILY_FIXTURES, FAMILIES, facts, round, launched, playedOut, completed } from "./tournament-facts-fixtures";
import { readSource } from "../../__tests__/source";

/**
 * WHAT THE ACTIONS ASK THE MACHINE (state machine PR 4) — worked by hand from
 * the panel's rulings (proposal 3 Nov, section 8) and the Rules of Golf, never
 * by calling the readers the machine replaces.
 *
 *   launch     `refusals.launch`, the button's own refusal
 *   a status   `statusRequestOf`: launch, complete (and its question), reopen
 *   play       `playRefusalOf`: the one "has anybody played" (`hasResult`, D2)
 *   a round    `roundCloseCheck`: refuse over a dispute, ask over an unsigned card (TD Q4)
 */

const ask = (st: ReturnType<typeof tournamentStatus>, from: string, to: string) => statusRequestOf(st, from, to);
/** A round with no match left to finish and no card with a hole missing, unless the test names some. */
const roundCloseCheck = (r: Omit<RoundCloseFacts, "unfinishedMatches" | "short" | "skinsShort" | "skinsNobodyScored" | "casual"> & Partial<RoundCloseFacts>) =>
  closeCheck({ unfinishedMatches: { left: 0, total: 0 }, short: [], skinsShort: [], skinsNobodyScored: false, casual: false, ...r });

describe("a status move is asked of the machine", () => {
  it("going live on a tournament setting up is Launch — refused in the button's own words", () => {
    // Golf Pro 8.2: a knockout needs two players. The old gate let one through.
    const one = { ...FAMILY_FIXTURES.knockout(), confirmed: 1 };
    const st = tournamentStatus(one);
    expect(ask(st, "draft", "live")).toEqual({ kind: "refuse", error: st.refusals.launch });
    expect(st.refusals.launch).toBe("A knockout needs at least two players, and only one is entered. Add more on Entries, then publish.");
    expect(ask(tournamentStatus(FAMILY_FIXTURES.knockout()), "draft", "live")).toEqual({ kind: "launch" });
  });

  it("completing a draft is refused: there is nothing to complete until it is launched", () => {
    const st = tournamentStatus(FAMILY_FIXTURES.stroke());
    expect(ask(st, "draft", "completed")).toEqual({ kind: "refuse", error: NOT_LAUNCHED_TO_COMPLETE });
  });

  it("completing over a disputed result is refused until the Committee rules (Rule 20.2b, 20.2e)", () => {
    const st = tournamentStatus({ ...playedOut(FAMILY_FIXTURES.stroke()), review: { pendingConfirmations: 0, disputed: 1 } });
    const r = ask(st, "live", "completed");
    expect(r.kind).toBe("refuse");
    expect(r.kind === "refuse" && r.error).toMatch(/^1 result is disputed/);
  });

  it("completing with a round nobody played is ASKED, not refused (the panel, 31 Oct)", () => {
    // Two rounds; Round 1 played, Round 2 neither played nor closed.
    const two = launched(
      facts({ rounds: [round({ id: "r1", position: 0, hasResult: true, closed: true }), round({ id: "r2", position: 1 })] }),
    );
    const st = tournamentStatus(two);
    expect(st.refusals.complete).toBeNull();
    expect(ask(st, "live", "completed")).toEqual({
      kind: "complete",
      asks: "Round 2 has no scores. Completing will close it as not played, and results will be decided on the rounds played.",
    });
    // Played out: nothing to ask.
    expect(ask(tournamentStatus(playedOut(FAMILY_FIXTURES.stroke())), "live", "completed")).toEqual({ kind: "complete", asks: null });
  });

  it("the games nobody won are named, and their stakes go back, whether or not a round was missed (M1, 12 Dec)", () => {
    const over = playedOut(FAMILY_FIXTURES.stroke());
    const asks = (f: typeof over) => tournamentStatus(f).asks.complete;
    expect(asks({ ...over, unwonContests: ["Closest to the pin (Round 1)"] })).toBe(
      "Nobody is named as the winner of Closest to the pin (Round 1), so every stake in it goes back. You can still name a winner afterwards.",
    );
    expect(asks({ ...over, unwonContests: ["Closest to the pin", "Best shirt"] })).toBe(
      "Nobody is named as the winner of Closest to the pin and Best shirt, so every stake in them goes back. You can still name a winner afterwards.",
    );
    const missed = launched(facts({ rounds: [round({ id: "r1", position: 0, hasResult: true, closed: true }), round({ id: "r2", position: 1 })], unwonContests: ["Best shirt"] }));
    expect(asks(missed)).toMatch(/^Round 2 has no scores\..* Nobody is named as the winner of Best shirt,/);
    // Nothing scored is refused, and the games are not what stops it.
    const unplayed = tournamentStatus(launched(facts({ unwonContests: ["Best shirt"] })));
    expect(unplayed.refusals.complete).not.toBeNull();
    expect(unplayed.asks.complete).toBeNull();
  });

  /**
   * P-NASSAU-ASK (Golf Product Lead, Q2 of 18 Dec 2026; words final 22 Dec, Q4): Make results final closes every open round,
   * so it halves a Nassau nine nobody finished, and asks first, in its own words, before anything else it asks.
   */
  it("a nine completing halves is said first, in the ruled words, with the round's label", () => {
    const over = playedOut(FAMILY_FIXTURES.stroke());
    const asks = (f: typeof over) => tournamentStatus(f).asks.complete;
    expect(asks({ ...over, halvedNines: [{ label: "Round 1", count: 1 }] })).toBe(
      "1 match in Round 1 has a nine unfinished: making the results final halves it, so nobody wins that nine in a Nassau. If one side gave it up, give the other side the holes left first.",
    );
    expect(asks({ ...over, halvedNines: [{ label: "Round 1", count: 1 }, { label: "Round 2", count: 2 }], unwonContests: ["Best shirt"] })).toBe(
      "3 matches in Rounds 1 and 2 have a nine unfinished: making the results final halves each one, so nobody wins those nines in a Nassau. If one side gave it up, give the other side the holes left first. Nobody is named as the winner of Best shirt, so every stake in it goes back. You can still name a winner afterwards.",
    );
    // CONTROL: none to halve, nothing asked.
    expect(asks({ ...over, halvedNines: [] })).toBeNull();
  });

  /**
   * A NASSAU NINE OF A FINAL RESULT THAT NOBODY GAVE (the Golf Pro, 25 Dec 2026). Once the results are final nobody can give it, so it is
   * asked, and never refused: the players may be gone. The sentences are the ruling's, letter for letter.
   */
  describe("a final result with a Nassau nine not given", () => {
    const over = playedOut(FAMILY_FIXTURES.stroke());
    const asks = (notGivenNines: TournamentFacts["notGivenNines"], more: Partial<TournamentFacts> = {}) => {
      const st = tournamentStatus({ ...over, leagueNassau: true, notGivenNines, ...more });
      expect(st.refusals.complete, "asked, never refused").toBeNull();
      return st.asks.complete;
    };
    const SHORT = "The side that won a match won at least one of its nines, so its points may be short.";
    const ADD = "press Keep playing and add the nines on Score entry. Enter a nine the players did not finish as Halved.";
    const ONE = `1 match in Round 2 came in as a final result with a Nassau nine not given. Making the results final leaves that nine with nobody: it scores no point and pays nobody in a Nassau. ${SHORT} To count it, ${ADD}`;

    it("one match, one nine; one match, both; several matches in two rounds", () => {
      expect(asks([{ label: "Round 2", matches: 1, nines: 1 }])).toBe(ONE);
      expect(asks([{ label: "Round 2", matches: 1, nines: 2 }])).toBe(
        `1 match in Round 2 came in as a final result with its Nassau nines not given. Making the results final leaves those nines with nobody: they score no point and pay nobody in a Nassau. ${SHORT} To count them, ${ADD}`,
      );
      expect(asks([{ label: "Round 2", matches: 2, nines: 3 }, { label: "Round 4", matches: 1, nines: 1 }])).toBe(
        `3 matches in Rounds 2 and 4 came in as final results with Nassau nines not given. Making the results final leaves those nines with nobody: they score no point and pay nobody in a Nassau. ${SHORT} To count them, ${ADD}`,
      );
    });

    it("two matches with a nine each are nines, never a nine", () => {
      expect(asks([{ label: "Round 2", matches: 1, nines: 1 }, { label: "Round 4", matches: 1, nines: 1 }])).toContain(
        "2 matches in Rounds 2 and 4 came in as final results with Nassau nines not given. Making the results final leaves those nines with nobody: they score no point",
      );
    });

    it("only a staked Nassau, no league: nothing is said of points", () => {
      expect(asks([{ label: "Round 2", matches: 1, nines: 1 }], { leagueNassau: false })).toBe(
        `1 match in Round 2 came in as a final result with a Nassau nine not given. Making the results final leaves that nine with nobody: it pays nobody in a Nassau. To count it, ${ADD}`,
      );
      expect(asks([{ label: "Round 2", matches: 2, nines: 4 }], { leagueNassau: false })).toBe(
        `2 matches in Round 2 came in as final results with Nassau nines not given. Making the results final leaves those nines with nobody: they pay nobody in a Nassau. To count them, ${ADD}`,
      );
    });

    it("after the nines the close halves, before the games nobody won; and none missing asks nothing", () => {
      const said = asks([{ label: "Round 2", matches: 1, nines: 1 }], { halvedNines: [{ label: "Round 1", count: 1 }], unwonContests: ["Best shirt"] });
      expect(said).toBe(
        `1 match in Round 1 has a nine unfinished: making the results final halves it, so nobody wins that nine in a Nassau. If one side gave it up, give the other side the holes left first. ${ONE} Nobody is named as the winner of Best shirt, so every stake in it goes back. You can still name a winner afterwards.`,
      );
      expect(asks([])).toBeNull();
    });
  });

  /**
   * ROW 66 (Golf Product Lead, 25 Dec 2026, rulings 1 to 5; the golf is the Golf Pro's). A match stopped short is the Committee's to
   * decide (Rule 5.7): no Rule halves it, and nobody has won it, for a side 2 up with 5 to play has not (Rule 3.2a(3)). While the
   * tournament is live it waits. Once the results are final nobody can decide it, so neither side is ever paid for it, a nine
   * already won included. A Committee may abandon a match, so Make results final ASKS and never refuses. Each count is worked by
   * hand: six matches in a round, less the ones that are over. The sentences are the ruling's, letter for letter.
   */
  describe("a round robin or league match not finished", () => {
    /** A round robin of six matches, every one of them over and the round closed, unless the test says otherwise. */
    const rr = (position: number, over: Partial<RoundFacts> = {}) =>
      round({ id: `r${position + 1}`, position, type: "Round Robin", format: "Match Play", drawsPairings: true, teeSheetSaved: null, matches: 6, matchesOver: 6, hasResult: true, closed: true, ...over });
    const played = (rounds: RoundFacts[], over: Partial<TournamentFacts> = {}) => tournamentStatus(launched(facts({ rounds, ...over })));
    const asks = (rounds: RoundFacts[], over: Partial<TournamentFacts> = {}) => {
      const st = played(rounds, over);
      expect(st.refusals.complete, "asked, never refused").toBeNull();
      // One answer: the button's own question, and what the action answers a press with.
      if (st.nextAction?.kind === "complete") expect(st.nextAction.asks).toBe(st.asks.complete);
      expect(ask(st, "live", "completed")).toEqual({ kind: "complete", asks: st.asks.complete });
      return st.asks.complete;
    };
    const ONE = "Making the results final leaves it out of the table, and neither side scores a point for it. To count it, finish it on Score entry before you make the results final.";
    const MANY = "Making the results final leaves them out of the table, and neither side scores a point for them. To count them, finish them on Score entry before you make the results final.";
    const GAVE_UP = "If one side gave it up, give the other side the holes left.";
    const NASSAU_NINE = "making the results final halves that nine, so nobody wins it in a Nassau. If one side gave it up, give the other side the holes left first.";
    const NASSAU_NINES = "making the results final halves each of those nines, so nobody wins them in a Nassau. If one side gave it up, give the other side the holes left first.";

    it("Make results final with 1 of 6 matches not finished asks, saying how many", () => {
      expect(asks([rr(0), rr(1, { matchesOver: 5 })])).toBe(`1 of 6 matches in Round 2 is not finished. ${ONE} ${GAVE_UP}`);
    });

    it.each([
      { name: "three of six", rounds: [rr(0), rr(1, { matchesOver: 3 })], says: `3 of 6 matches in Round 2 are not finished. ${MANY}` },
      { name: "all six, one of them begun", rounds: [rr(0, { matchesOver: 0 })], says: `6 of 6 matches in Round 1 are not finished. ${MANY}` },
      { name: "the only match there is", rounds: [rr(0, { matches: 1, matchesOver: 0 })], says: `1 of 1 match in Round 1 is not finished. ${ONE}` },
      { name: "the round still open", rounds: [rr(0, { matchesOver: 5, closed: false })], says: `1 of 6 matches in Round 1 is not finished. ${ONE}` },
      // Several rounds: every match out, added up, and no "of" a total.
      { name: "two rounds of four", rounds: [rr(0), rr(1, { matchesOver: 5 }), rr(2), rr(3, { matchesOver: 4 })], says: `3 matches in Rounds 2 and 4 are not finished. ${MANY}` },
      { name: "a closed round and an open one", rounds: [rr(0, { matchesOver: 5 }), rr(1, { matchesOver: 5, closed: false })], says: `2 matches in Rounds 1 and 2 are not finished. ${MANY}` },
    ])("how many, and where: $name", ({ rounds, says }) => {
      expect(asks(rounds)).toBe(`${says} ${GAVE_UP}`);
    });

    it("where the league's points are a Nassau, a nine already won is said to score nothing either", () => {
      const nassau = { league: true, leagueNassau: true };
      expect(asks([rr(0, { label: "Week 1", matchesOver: 5 })], nassau)).toBe(
        `1 of 6 matches in Week 1 is not finished. Making the results final leaves it out of the table, and neither side scores a point for it, not even for a nine already won. To count it, finish it on Score entry before you make the results final. ${GAVE_UP}`,
      );
      expect(asks([rr(0, { label: "Week 1", matchesOver: 5 }), rr(1, { label: "Week 2", matchesOver: 5 })], nassau)).toBe(
        `2 matches in Weeks 1 and 2 are not finished. Making the results final leaves them out of the table, and neither side scores a point for them, not even for a nine already won. To count them, finish them on Score entry before you make the results final. ${GAVE_UP}`,
      );
    });

    /** Never the same match twice: a nine is halved only where the match was won, so with a match out it is an "other" one. */
    it("beside a nine the results halve: the matches first, the nine is another match's, and giving up is said once", () => {
      expect(asks([rr(0), rr(1, { matchesOver: 5, closed: false })], { halvedNines: [{ label: "Round 2", count: 1 }] })).toBe(
        `1 of 6 matches in Round 2 is not finished. ${ONE} 1 other match in Round 2 was won with a nine unfinished: ${NASSAU_NINE}`,
      );
      expect(
        asks([rr(0, { matchesOver: 5 }), rr(1, { closed: false }), rr(2, { closed: false })], { halvedNines: [{ label: "Round 2", count: 1 }, { label: "Round 3", count: 1 }] }),
      ).toBe(`1 of 6 matches in Round 1 is not finished. ${ONE} 2 other matches in Rounds 2 and 3 were won with a nine unfinished: ${NASSAU_NINES}`);
    });

    it("the order, in one question: the matches, the nines, the round nobody played, no stroke index, the games nobody won", () => {
      const said = asks([rr(0, { matchesOver: 4 }), rr(1, { closed: false }), rr(2, { matchesOver: 0, hasResult: false, closed: false })], {
        halvedNines: [{ label: "Round 2", count: 1 }],
        notWorkedOut: { rounds: [], nobodyIsPlaced: false, netSkins: [{ round: "Round 1", course: "Zz Links", why: "no-index", itsBoardWaits: false }] },
        unwonContests: ["Best shirt"],
      });
      const at = ["2 of 6 matches in Round 1 are not finished.", "1 other match in Round 2 was won", "Round 3 has no scores.", "Zz Links", "Nobody is named as the winner of Best shirt"].map((s) => (said ?? "").indexOf(s));
      expect(at.every((i) => i >= 0), `not all said: ${said}`).toBe(true);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect((said ?? "").split("gave it up").length - 1, "giving up is said twice").toBe(1);
    });

    it("a round with no result: its matches are not counted, for its own sentence says it", () => {
      const NONE = { matchesOver: 0, hasResult: false };
      expect(asks([rr(0), rr(1, { matchesOver: 5 }), rr(2, { ...NONE, closed: false })])).toBe(
        `1 of 6 matches in Round 2 is not finished. ${ONE} ${GAVE_UP} Round 3 has no scores. Completing will close it as not played, and results will be decided on the rounds played.`,
      );
      // Closed with nothing played: asked about at its close, and no round of the competition.
      expect(asks([rr(0), rr(1, NONE)])).toBeNull();
    });

    it("another match finished while the box was open: the question is another one, so the old yes is not a yes to it", () => {
      expect(asks([rr(0, { matchesOver: 4 })])).not.toBe(asks([rr(0, { matchesOver: 5 })]));
      expect(asks([rr(0)]), "every match finished").toBeNull();
    });

    it("CONTROLS, each with a match out: a friendly round, a single match, a cup's session and a knockout's tie are not asked about here", () => {
      const out = { matches: 4, matchesOver: 3, hasResult: true, closed: true };
      // No table and no Committee: a friendly round is never completed, and its question is never put, round robin or not.
      for (const type of ["Round Robin", "Single Match Stage"]) {
        const st = tournamentStatus({ ...FAMILY_FIXTURES.casual(), rounds: [round({ id: "r1", position: 0, type, format: "Match Play", ...out })] });
        expect(st.asks.complete, type).toBeNull();
        expect(st.refusals.complete, type).toBe(CASUAL_IS_NEVER_COMPLETED);
      }
      const single = FAMILY_FIXTURES.match();
      expect(asks(single.rounds.map((r) => ({ ...r, matchesOver: 0, hasResult: true })), { confirmed: 2, groups: 1 })).toBeNull();
      // The cup names its own sessions (`settleCup`), and the knockout its own Final.
      const cup = FAMILY_FIXTURES.teamCup();
      const settles = "1 match in the Saturday foursomes was never played.";
      const { cup: teams, teams: sides } = cup;
      expect(asks(cup.rounds.map((r) => ({ ...r, ...out })), { cup: teams, teams: sides, cupSettles: { ask: settles, refuse: null } })).toBe(settles);
      const knockout = FAMILY_FIXTURES.knockout();
      const draws = (knockout.knockout?.draws ?? []).map((d) => ({ ...d, finalDecided: true }));
      expect(asks(knockout.rounds.map((r) => ({ ...r, ...out })), { groups: 0, knockout: { draws, thirdPlace: { on: false, decided: false } } })).toBeNull();
    });

    it("the count has one home: closing a round and Make results final count a round's matches in one place", () => {
      const reader = readSource("src/lib/services/tournament-facts.ts");
      expect(reader.match(/matchIsDone\(/g), "a second count of the matches that are over").toHaveLength(1);
      expect(reader, "which rounds have matches to finish is `matchesNotFinished`'s").not.toContain('"Round Robin"');
    });
  });

  it("the question is asked whatever the button of the moment — a live league's button may be a day to set", () => {
    const league = launched(FAMILY_FIXTURES.league());
    const weeks = league.rounds.map((r, i) => ({ ...r, hasResult: i === 0, closed: i === 0, matchesOver: i === 0 ? r.matches : 0, scheduled: i !== 1 }));
    const st = tournamentStatus({ ...league, rounds: weeks });
    expect(st.nextAction?.kind).toBe("schedule");
    expect(st.asks.complete).toMatch(/^Rounds 2 and 3 have no scores/);
  });

  it("a completed tournament is not completed twice, and is reopened", () => {
    const st = tournamentStatus(completed(FAMILY_FIXTURES.stroke()));
    expect(ask(st, "completed", "completed")).toEqual({ kind: "refuse", error: ALREADY_COMPLETED });
    expect(ask(st, "completed", "live")).toEqual({ kind: "reopen" });
  });

  it("a casual round is never completed — not live, not played out, not a second time (the Tournament Director, 16 Nov)", () => {
    // No Committee signs its cards and it has no result to release: it is kept, or it ends when its time
    // is up. No screen offers Complete; this is the public action's door.
    const casual = FAMILY_FIXTURES.casual();
    const holed = { ...casual, rounds: casual.rounds.map((r) => ({ ...r, hasResult: true, closed: true })) };
    for (const [from, f] of [
      ["live", casual],
      ["live", holed],
      ["completed", completed(casual)],
    ] as const) {
      const st = tournamentStatus(f);
      expect(st.refusals.complete, `${from}`).toBe(CASUAL_IS_NEVER_COMPLETED);
      expect(ask(st, from, "completed"), `${from}`).toEqual({ kind: "refuse", error: CASUAL_IS_NEVER_COMPLETED });
      expect(st.nextAction, "still no button at all").toBeNull();
      expect(st.asks.complete).toBeNull();
    }
    // CONTROL: the same moves on a stroke-play tournament played out are allowed, so the refusal is the family's.
    expect(ask(tournamentStatus(playedOut(FAMILY_FIXTURES.stroke())), "live", "completed")).toEqual({ kind: "complete", asks: null });
  });

  it("'live' on a tournament already live is not a reopen", () => {
    const st = tournamentStatus(launched(FAMILY_FIXTURES.stroke()));
    expect(ask(st, "live", "live")).toEqual({ kind: "refuse", error: NOT_COMPLETED_TO_REOPEN });
  });

  it("CONTROL: the vocabulary is still `statusMove`'s — an unknown word, and never back to setting up", () => {
    const st = tournamentStatus(launched(FAMILY_FIXTURES.stroke()));
    expect(ask(st, "live", "archived")).toEqual({ kind: "refuse", error: "That is not a tournament status." });
    const back = ask(st, "live", "draft");
    expect(back.kind === "refuse" && back.error).toMatch(/can’t go back to setting up/);
    const draft = tournamentStatus(FAMILY_FIXTURES.stroke());
    const again = ask(draft, "draft", "draft");
    expect(again.kind === "refuse" && again.error).toMatch(/one Setting up step/);
    // The old ladder's two later words are not statuses since A045 (state machine PR 8): a request
    // for one is refused as an unknown word, never written.
    for (const old of ["registration", "ready"]) {
      expect(ask(draft, "draft", old), old).toEqual({ kind: "refuse", error: "That is not a tournament status." });
    }
  });

  it("every refusal the actions now return says what to do next, and a launched tournament is not launched again", () => {
    expect(tournamentStatus(launched(FAMILY_FIXTURES.stroke())).refusals.launch).toBe(ALREADY_LAUNCHED);
    for (const words of [ALREADY_LAUNCHED, ALREADY_COMPLETED, NOT_LAUNCHED_TO_COMPLETE, NOT_COMPLETED_TO_REOPEN]) {
      expect(words.split(/\s+/).length, words).toBeLessThanOrEqual(20);
      expect(words).toMatch(/^This tournament /);
    }
  });

  it("for every family and step, an allowed move agrees with the button: the button is live exactly when the move is", () => {
    for (const family of FAMILIES.filter((x) => x !== "casual")) {
      for (const [from, f] of [
        ["draft", FAMILY_FIXTURES[family]()],
        ["live", launched(FAMILY_FIXTURES[family]())],
        ["live", playedOut(FAMILY_FIXTURES[family]())],
        ["completed", completed(FAMILY_FIXTURES[family]())],
      ] as const) {
        const st = tournamentStatus(f);
        const n = st.nextAction;
        if (!n || n.kind === "draw" || n.kind === "schedule") continue;
        const to = n.kind === "launch" ? "live" : n.kind === "complete" ? "completed" : "live";
        const r = ask(st, from, to);
        expect(r.kind !== "refuse", `${family} ${from} → ${to}: button ${n.enabled ? "live" : "refused"}, action ${r.kind}`).toBe(n.enabled);
        if (r.kind === "refuse") expect(r.error).toBe(n.disabledBecause);
      }
    }
  });
});

describe("play is refused before launch, unless play has begun — on the one definition of 'begun' (D2)", () => {
  it("a draft with nothing played is refused; any round with a result lets play go on", () => {
    expect(playRefusalOf(facts())).toMatch(/hasn’t been published to players yet/);
    // A forfeit, a match card, a knockout winner: each is a round's `hasResult`.
    expect(playRefusalOf(facts({ rounds: [round({ id: "r1", position: 0, hasResult: true })] }))).toBeNull();
  });

  it("a launched tournament is never refused, whatever its rounds — so a hot path need not read them", () => {
    for (const status of ["live", "completed"]) {
      expect(playRefusalOf({ status, rounds: [] })).toBeNull();
      expect(playRefusalOf({ status, rounds: [round({ id: "r1", position: 0 })] })).toBeNull();
    }
  });

  it("is the machine's own `refusals.play`", () => {
    for (const family of FAMILIES) {
      for (const f of [FAMILY_FIXTURES[family](), launched(FAMILY_FIXTURES[family]()), playedOut(FAMILY_FIXTURES[family]())]) {
        expect(tournamentStatus(f).refusals.play).toBe(playRefusalOf(f));
      }
    }
  });
});

describe("closing a round with cards outstanding (TD Q4, Rule 3.3b, Rule 20.2b)", () => {
  /**
   * The question says what closing does, which is nothing to the card: the
   * board does not filter a card by its status, and `approveScorecard` and
   * `certifyPlayCard` both still work once the round is closed. So it never
   * promises the card "counts once it is signed" — it already counts.
   */
  it("where the committee accepts cards: ASKED that it isn't approved, and that it can still be", () => {
    const staff = { staffApproves: true, disputed: 0, played: true, halvedNines: 0, unwonContests: [] as string[] };
    expect(roundCloseCheck({ ...staff, label: "Round 2", unsigned: ["Sam Reed"] })).toEqual({
      ask: "Sam Reed’s card isn’t approved yet and will count as it stands. You can still approve it after Round 2 is closed. Close Round 2 anyway?",
    });
    expect(roundCloseCheck({ ...staff, label: "Round 2", unsigned: ["Sam Reed", "Ida Moss"] })).toEqual({
      ask: "Sam Reed’s and Ida Moss’s cards aren’t approved yet and will count as they stand. You can still approve them after Round 2 is closed. Close Round 2 anyway?",
    });
    expect(roundCloseCheck({ ...staff, label: "Round 1", unsigned: ["A", "B", "C"] })).toEqual({
      ask: "A’s, B’s and C’s cards aren’t approved yet and will count as they stand. You can still approve them after Round 1 is closed. Close Round 1 anyway?",
    });
    // Past three names a count, so the question stays one line on a phone.
    expect(roundCloseCheck({ ...staff, label: "Round 1", unsigned: ["A", "B", "C", "D"] })).toEqual({
      ask: "4 cards aren’t approved yet and will count as they stand. You can still approve them after Round 1 is closed. Close Round 1 anyway?",
    });
  });

  it("where players sign: ASKED that it isn't signed, and that it can still be", () => {
    const players = { staffApproves: false, disputed: 0, played: true, halvedNines: 0, unwonContests: [] as string[] };
    expect(roundCloseCheck({ ...players, label: "Round 2", unsigned: ["Sam Reed"] })).toEqual({
      ask: "Sam Reed’s card isn’t signed yet and will count as it stands. It can still be signed after Round 2 is closed. Close Round 2 anyway?",
    });
    expect(roundCloseCheck({ ...players, label: "Round 2", unsigned: ["Sam Reed", "Ida Moss"] })).toEqual({
      ask: "Sam Reed’s and Ida Moss’s cards aren’t signed yet and will count as they stand. They can still be signed after Round 2 is closed. Close Round 2 anyway?",
    });
    expect(roundCloseCheck({ ...players, label: "Round 1", unsigned: ["A", "B", "C", "D"] })).toEqual({
      ask: "4 cards aren’t signed yet and will count as they stand. They can still be signed after Round 1 is closed. Close Round 1 anyway?",
    });
  });

  it("a disputed card or result is REFUSED until it is ruled on — and outranks an unsigned one", () => {
    expect(roundCloseCheck({ label: "Round 2", unsigned: ["Sam Reed"], staffApproves: true, disputed: 1, played: true, halvedNines: 0, unwonContests: [] })).toEqual({
      refuse: "1 result in Round 2 is disputed, so the round can’t be closed yet. Settle it on Score entry, then close the round.",
    });
    expect(roundCloseCheck({ label: "Round 2", unsigned: [], staffApproves: false, disputed: 2, played: true, halvedNines: 0, unwonContests: [] })).toEqual({
      refuse: "2 results in Round 2 are disputed, so the round can’t be closed yet. Settle them on Score entry, then close the round.",
    });
  });

  /**
   * B113, worked from the Rules: a round nobody has played is neither refused nor closed in silence. Abandoning a
   * round without replaying it is the Committee's decision (Committee Procedures 6E(4), whether to cancel a round), so
   * it is ASKED, like an unsigned card (Rule 3.3b(2)). A conceded match is a result (Rule 3.2b(1)), so a round
   * whose only match was conceded reads as played and is not asked.
   */
  it("nothing played: ASKED, in words that say what to do if the round was rained off", () => {
    const base = { staffApproves: true, unsigned: [] as string[], disputed: 0 };
    expect(roundCloseCheck({ ...base, label: "Round 2", played: false, halvedNines: 0, unwonContests: [] })).toEqual({
      ask: "Nobody has played a hole in Round 2 yet. Close it anyway? If play was rained off, keep it open and change its day on Rounds & formats instead.",
    });
    // CONTROL: the same round, played, closes without a word.
    expect(roundCloseCheck({ ...base, label: "Round 2", played: true, halvedNines: 0, unwonContests: [] })).toBeNull();
  });

  /**
   * A NASSAU'S UNFINISHED BACK NINES (Golf Product Lead, 12 Dec 2026, from the Golf Pro's ruling of 8 Dec): closing the
   * round halves each one, which is the Committee acting on an unfinished match, so it is told how many before it acts,
   * and that a side that walked off has conceded, so its holes go to the other side first.
   */
  it("unfinished back nines: ASKED, with how many will be halved and the forfeit first", () => {
    const base = { staffApproves: true, unsigned: [] as string[], disputed: 0, played: true, unwonContests: [] as string[] };
    expect(roundCloseCheck({ ...base, label: "Week 2", halvedNines: 1 })).toEqual({
      ask: "1 match has a nine unfinished: closing Week 2 halves it, so nobody wins that nine in a Nassau. If one side gave it up, give the other side the holes left first. Close Week 2 anyway?",
    });
    expect(roundCloseCheck({ ...base, label: "Week 2", halvedNines: 3 })).toEqual({
      ask: "3 matches have a nine unfinished: closing Week 2 halves each one, so nobody wins those nines in a Nassau. If one side gave it up, give the other side the holes left first. Close Week 2 anyway?",
    });
    // With a card outstanding too, one question says both: one press must not answer something never shown.
    expect(roundCloseCheck({ ...base, label: "Week 2", unsigned: ["Sam Reed"], halvedNines: 1 })).toEqual({
      ask: "1 match has a nine unfinished: closing Week 2 halves it, so nobody wins that nine in a Nassau. If one side gave it up, give the other side the holes left first. Sam Reed’s card isn’t approved yet and will count as it stands. You can still approve it after Week 2 is closed. Close Week 2 anyway?",
    });
    expect(roundCloseCheck({ ...base, label: "Week 2", disputed: 1, halvedNines: 1 })).toHaveProperty("refuse");
  });

  /**
   * A ROUND ROBIN WITH A MATCH OUT (the ruling of 18 Dec 2026, (c)): closing it moves the league on and leaves the match as it
   * is, which is the Committee's decision, so it is told how many before it acts. The two sentences are the ruling's, letter for letter.
   */
  it("an unfinished match: ASKED, with how many of how many", () => {
    const base = { label: "Round 1", staffApproves: true, unsigned: [] as string[], disputed: 0, played: true, halvedNines: 0, unwonContests: [] as string[] };
    expect(roundCloseCheck({ ...base, unfinishedMatches: { left: 1, total: 6 } })).toEqual({
      ask: "1 of 6 matches in Round 1 is not finished. It keeps the holes it has, and the committee decides it. Close Round 1 anyway?",
    });
    expect(roundCloseCheck({ ...base, unfinishedMatches: { left: 2, total: 6 } })).toEqual({
      ask: "2 of 6 matches in Round 1 are not finished. They keep the holes they have, and the committee decides them. Close Round 1 anyway?",
    });
    // CONTROL: all six over, and nothing is asked.
    expect(roundCloseCheck({ ...base, unfinishedMatches: { left: 0, total: 6 } })).toBeNull();
  });

  it("an unfinished match is said with a card and a contest, and a dispute still refuses", () => {
    const base = { label: "Round 1", staffApproves: true, unsigned: [] as string[], disputed: 0, played: true, halvedNines: 1, unwonContests: [] as string[], unfinishedMatches: { left: 1, total: 6 } };
    const left = "1 of 6 matches in Round 1 is not finished. It keeps the holes it has, and the committee decides it.";
    expect(roundCloseCheck({ ...base, halvedNines: 0, unsigned: ["Sam Reed"] })).toEqual({
      ask: `${left} Sam Reed’s card isn’t approved yet and will count as it stands. You can still approve it after Round 1 is closed. Close Round 1 anyway?`,
    });
    expect(roundCloseCheck({ ...base, halvedNines: 0, unwonContests: ["Long drive"] })).toEqual({
      ask: `${left} Nobody is named as the winner of Long drive, so every stake in it goes back. Close Round 1 anyway? You can still name a winner afterwards.`,
    });
    expect(roundCloseCheck({ ...base, disputed: 1 })).toHaveProperty("refuse");
  });

  /**
   * A MATCH NOT FINISHED BESIDE A NINE THE CLOSE HALVES (the Golf Pro, 25 Dec 2026), worked from Rule 3.2a(3). A 2 up with 5 to play
   * has won nothing, so the close halves nothing in that match. A nine is halved only in a match won already, which is another one. Told
   * "the committee decides it" and then "closing halves it", she read the two as one match. The words are the sheet's, letter for letter.
   */
  const GIVE_FIRST = "If one side gave it up, give the other side the holes left first. Close Round 2 anyway?";
  const ONE_LEFT = "1 of 6 matches in Round 2 is not finished. It keeps the holes it has, and the committee decides it";
  const THREE_LEFT = "3 of 6 matches in Round 2 are not finished. They keep the holes they have, and the committee decides them";
  const ONE_OTHER = "1 other match was won with a nine unfinished: closing Round 2 halves that nine, so nobody wins it in a Nassau.";
  const TWO_OTHER = "2 other matches were won with a nine unfinished: closing Round 2 halves each of those nines, so nobody wins them in a Nassau.";
  it.each([
    { left: 1, halvedNines: 1, ask: `${ONE_LEFT}: closing Round 2 halves nothing in it. ${ONE_OTHER} ${GIVE_FIRST}` },
    { left: 3, halvedNines: 2, ask: `${THREE_LEFT}: closing Round 2 halves nothing in them. ${TWO_OTHER} ${GIVE_FIRST}` },
    { left: 1, halvedNines: 2, ask: `${ONE_LEFT}: closing Round 2 halves nothing in it. ${TWO_OTHER} ${GIVE_FIRST}` },
    { left: 3, halvedNines: 1, ask: `${THREE_LEFT}: closing Round 2 halves nothing in them. ${ONE_OTHER} ${GIVE_FIRST}` },
    // CONTROLS: each alone keeps the words it had, and no match is another's "other".
    { left: 1, halvedNines: 0, ask: `${ONE_LEFT}. Close Round 2 anyway?` },
    { left: 3, halvedNines: 0, ask: `${THREE_LEFT}. Close Round 2 anyway?` },
    { left: 0, halvedNines: 1, ask: `1 match has a nine unfinished: closing Round 2 halves it, so nobody wins that nine in a Nassau. ${GIVE_FIRST}` },
    { left: 0, halvedNines: 2, ask: `2 matches have a nine unfinished: closing Round 2 halves each one, so nobody wins those nines in a Nassau. ${GIVE_FIRST}` },
  ])("matches not finished: $left, and nines to halve in matches already won: $halvedNines", ({ left, halvedNines, ask }) => {
    const round = { label: "Round 2", staffApproves: true, unsigned: [] as string[], disputed: 0, played: true, unwonContests: [] as string[] };
    expect(roundCloseCheck({ ...round, halvedNines, unfinishedMatches: { left, total: 6 } })).toEqual({ ask });
  });

  it("nothing played: a dispute still REFUSES first (the order is refusal, then this question)", () => {
    const res = roundCloseCheck({ label: "Round 2", unsigned: [], staffApproves: true, disputed: 1, played: false, halvedNines: 0, unwonContests: [] });
    expect(res).toHaveProperty("refuse");
  });

  /**
   * A closest to the pin nobody won is ordinary, and closing the round is the organizer saying so. No Rule of Golf says
   * where its stakes go (it is the Terms of the Competition's, Committee Procedures 5A), so the question says it before
   * the press: every stake goes back. It is said beside any other question, never in place of one.
   */
  it("a staked contest nobody has won: ASKED by name, saying where the stakes go and that a winner can still be named", () => {
    const base = { label: "Round 1", staffApproves: true, unsigned: [] as string[], disputed: 0, played: true, halvedNines: 0, unwonContests: [] };
    expect(roundCloseCheck({ ...base, unwonContests: ["Closest to the pin, hole 7"] })).toEqual({
      ask: "Nobody is named as the winner of Closest to the pin, hole 7, so every stake in it goes back. Close Round 1 anyway? You can still name a winner afterwards.",
    });
    expect(roundCloseCheck({ ...base, unwonContests: ["Long drive", "Nearest in two"] })).toEqual({
      ask: "Nobody is named as the winner of Long drive and Nearest in two, so every stake in them goes back. Close Round 1 anyway? You can still name a winner afterwards.",
    });
  });

  it("an unwon contest is said beside an unsigned card and beside a round nobody played, and a dispute still refuses", () => {
    const base = { label: "Round 1", staffApproves: true, unsigned: ["Sam Reed"], disputed: 0, played: true, halvedNines: 0, unwonContests: ["Long drive"] };
    // With a nine to halve too, one question says all three.
    expect(roundCloseCheck({ ...base, unsigned: [], halvedNines: 1 })).toEqual({
      ask: "1 match has a nine unfinished: closing Round 1 halves it, so nobody wins that nine in a Nassau. If one side gave it up, give the other side the holes left first. Nobody is named as the winner of Long drive, so every stake in it goes back. Close Round 1 anyway? You can still name a winner afterwards.",
    });
    const goesBack = "Nobody is named as the winner of Long drive, so every stake in it goes back.";
    expect(roundCloseCheck(base)).toEqual({
      // The contest's fact comes after the card's after-sentence, whose "it" is the card; its way out is said last (the signed words of 28 Dec 2026).
      ask: `Sam Reed’s card isn’t approved yet and will count as it stands. You can still approve it after Round 1 is closed. ${goesBack} Close Round 1 anyway? You can still name a winner afterwards.`,
    });
    const unplayed = roundCloseCheck({ ...base, unsigned: [], played: false });
    expect(unplayed).toHaveProperty("ask", expect.stringMatching(/^Nobody has played a hole in Round 1 yet\./));
    expect(unplayed).toHaveProperty("ask", expect.stringContaining(goesBack));
    expect(roundCloseCheck({ ...base, disputed: 1 })).toHaveProperty("refuse");
  });

  it("CONTROL: every card final, nothing disputed — closing is not interrupted", () => {
    expect(roundCloseCheck({ label: "Round 1", unsigned: [], staffApproves: true, disputed: 0, played: true, halvedNines: 0, unwonContests: [] })).toBeNull();
  });

  it("which card is final is the cut's own split, so the cut and the close cannot disagree", () => {
    const card = (status: string, strokes = "[4,4]") => ({ status, strokes });
    const cards = [card("entered"), card("certified"), card("approved"), card("disputed"), card("entered", "[]")];
    // Players confirm (no committee review): certified is final; an empty card is nobody's yet.
    expect(cardsNotFinal(cards, false)).toEqual({ pending: [cards[0]], disputed: [cards[3]] });
    // The committee accepts cards: only approved is final.
    expect(cardsNotFinal(cards, true)).toEqual({ pending: [cards[0], cards[1]], disputed: [cards[3]] });
    for (const staff of [false, true]) {
      const split = cardsNotFinal(cards, staff);
      const b = cutBlockers(cards, staff);
      expect(b.disputed).toBe(split.disputed.length);
      expect(b.awaitingApproval + b.notReturned).toBe(split.pending.length);
    }
  });
});
