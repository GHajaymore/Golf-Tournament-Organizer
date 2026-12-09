import { describe, it, expect } from "vitest";
import {
  aStakedContestIsOpen,
  casualMoneyWaitsOnSideGames,
  reportMoneyWaitsOnSideGames,
  unnamedStakedContestLabels,
  collectorWords,
  handoversShownIn,
  listState,
  mayMarkPaid,
  contestLabelForTheList,
  noWinnerYetLine,
  outingContestsOpen,
  receivedBy,
  roundFinalForTheList,
  seesEveryonesMoney,
  settleUpSentence,
  stillToComeLine,
  waitingLine,
  type ContestForTheList,
  type Handover,
} from "@/lib/domain/who-pays-whom";
import { MONEY_MODES } from "@/lib/domain/money-mode";
import { contestMoneyIsFinal } from "@/lib/domain/money-layout";

/**
 * The pure half of Who pays whom (golf money Phase 1, PR 2): who may read whose money (R9, R12), the state of the list
 * (R1) and its words (S15). Names are invented.
 */

const handover = (from: string, to: string, cents: number): Handover => ({
  fromKind: "player",
  fromPlayerId: from,
  fromName: from.toUpperCase(),
  toKind: "player",
  toPlayerId: to,
  toName: to.toUpperCase(),
  cents,
  mayMarkPaid: false,
});

describe("who reads everybody's money (R9, R12)", () => {
  it("staff always; a casual round's players and a Split group's players too; nobody else", () => {
    // Written out by hand, the ruling's table: the people in the list are the people who chose to settle from the app.
    const expected: Record<string, boolean> = {
      "none/player/event": false,
      "float/player/event": false,
      "split/player/event": true,
      "none/player/casual": true,
      "float/player/casual": true,
      "split/player/casual": true,
    };
    for (const mode of MONEY_MODES) {
      for (const casual of [false, true]) {
        expect(seesEveryonesMoney({ isStaff: true, mode, casual }), `${mode} staff`).toBe(true);
        expect(seesEveryonesMoney({ isStaff: false, mode, casual }), `${mode} player ${casual}`).toBe(
          expected[`${mode}/player/${casual ? "casual" : "event"}`],
        );
      }
    }
  });

  it("Mark paid is offered to staff and to the two people a line names, never to a stranger or to nobody", () => {
    const t = { fromPlayerId: "cat", toPlayerId: "ann" };
    expect(mayMarkPaid(t, { playerId: "cat", isStaff: false })).toBe(true);
    expect(mayMarkPaid(t, { playerId: "ann", isStaff: false })).toBe(true);
    expect(mayMarkPaid(t, { playerId: "bea", isStaff: false })).toBe(false);
    expect(mayMarkPaid(t, { playerId: "", isStaff: false })).toBe(false);
    expect(mayMarkPaid(t, { playerId: "", isStaff: true })).toBe(true);
  });
});

describe("what a viewer receives", () => {
  const full = {
    people: [
      { playerId: "ann", name: "ANN", netCents: 3000 },
      { playerId: "bea", name: "BEA", netCents: -1000 },
      { playerId: "cat", name: "CAT", netCents: -2000 },
    ],
    handovers: [handover("cat", "ann", 2000), handover("bea", "ann", 1000)],
    paid: [
      { id: "p1", fromPlayerId: "bea", toPlayerId: "ann", cents: 500 },
      { id: "p2", fromPlayerId: "cat", toPlayerId: "ann", cents: 700 },
    ],
    rounds: [
      { stageId: "r1", standing: [{ playerId: "ann", name: "ANN", netCents: 3000 }, { playerId: "bea", name: "BEA", netCents: -1000 }] },
    ],
    outingStanding: [{ playerId: "ann", name: "ANN", netCents: 3000 }, { playerId: "cat", name: "CAT", netCents: -2000 }],
  };

  it("a viewer who reads everybody gets the very same objects", () => {
    expect(receivedBy(full, { playerId: "bea", seesEveryone: true })).toBe(full);
  });

  it("anybody else gets their own figure, their own paid records, their own round rows, and no handover at all", () => {
    const got = receivedBy(full, { playerId: "bea", seesEveryone: false });
    expect(got.people).toEqual([{ playerId: "bea", name: "BEA", netCents: -1000 }]);
    expect(got.handovers, "not even the line naming Bea").toEqual([]);
    expect(got.paid.map((p) => p.id)).toEqual(["p1"]);
    expect(got.rounds[0].standing).toEqual([{ playerId: "bea", name: "BEA", netCents: -1000 }]);
    expect(got.rounds[0].stageId, "the round itself is kept").toBe("r1");
    expect(got.outingStanding).toEqual([]);
    expect(JSON.stringify(got), "another player's name reached Bea").not.toMatch(/CAT/);
  });

  it("somebody outside the field gets nothing of anybody", () => {
    const got = receivedBy(full, { playerId: "", seesEveryone: false });
    expect(got.people).toEqual([]);
    expect(got.paid).toEqual([]);
    expect(got.rounds[0].standing).toEqual([]);
    expect(got.outingStanding).toEqual([]);
  });
});

describe("the state of the list (R1)", () => {
  /** A round with no contest on it: its cards decide. */
  const round = (label: string, final: boolean, staked = true, sharedBall = false) => ({
    label,
    staked,
    sharedBall,
    cardsFinal: final,
    stakedContests: [] as ContestForTheList[],
  });
  const base = { anything: true, outingContests: [] as ContestForTheList[], costs: 0, paid: 0, handovers: 0 };

  it("nothing at all", () => {
    expect(listState({ ...base, anything: false, rounds: [round("Round 1", false)] })).toEqual({ state: "nothing", waitingFor: [], noWinnerYet: [] });
  });

  it("waiting while no round with a staked game has finished and no money is known", () => {
    expect(listState({ ...base, rounds: [round("Round 1", false)] })).toEqual({ state: "waiting", waitingFor: ["Round 1"], noWinnerYet: [] });
  });

  it("so far once one has, naming what is left", () => {
    const r = listState({ ...base, handovers: 2, rounds: [round("Round 1", true), round("Round 2", true), round("Round 3", false), round("Round 4", false)] });
    expect(r).toEqual({ state: "so-far", waitingFor: ["Round 3", "Round 4"], noWinnerYet: [] });
  });

  it("so far, not waiting, when money known in play (a Nassau segment, a cost or a paid record) is on the round still out", () => {
    expect(listState({ ...base, handovers: 1, rounds: [round("Round 1", false)] }).state).toBe("so-far");
    expect(listState({ ...base, costs: 1, rounds: [round("Round 1", false)] }).state).toBe("so-far");
    expect(listState({ ...base, paid: 1, rounds: [round("Round 1", false)] }).state).toBe("so-far");
  });

  it("complete when every round holding a staked game is final; a round with no stake, or one ball a side, is never waited on", () => {
    expect(listState({ ...base, rounds: [round("Round 1", true), round("Round 2", false, false), round("Round 3", false, true, true)] })).toEqual({
      state: "complete",
      waitingFor: [],
      noWinnerYet: [],
    });
  });

  it("a staked contest on the whole event is never named as to come, but holds the list short of complete", () => {
    const leading = { label: "Long drive", final: false, winnerNamed: true };
    expect(listState({ ...base, outingContests: [leading], rounds: [round("Round 1", true)] })).toEqual({ state: "so-far", waitingFor: [], noWinnerYet: [] });
    expect(listState({ ...base, outingContests: [leading], rounds: [] })).toEqual({ state: "waiting", waitingFor: [], noWinnerYet: [] });
  });

  /**
   * QA FU-F1a and the Golf Pro's ruling b (HOLD, 8 Dec 2026), worked by hand. An outing: four players, A, B, C and D, each
   * stake $5 on a closest to the pin on the 3rd across the whole event (stageId ""); the pot is $20. Nobody hits the green
   * and the tournament is Completed. By the one rule (`contestMoneyIsFinal`) a contest with nobody named is never final,
   * Completed or not, so the figures pay and charge nobody, there is no handover, and the list must wait and say which
   * contest it waits on; it must never say "complete" (the committee may still name B on Tuesday, and then B is +$15 and
   * A, C and D are -$5 each: $20 to B less B's own $5, the others out their $5, sum 0). Once B is named at Completed the
   * contest is final and the list is complete. Before the fix the list read "complete" here because the old count asked
   * "is the tournament Completed" and nothing else.
   */
  describe("an outing contest nobody has won holds the list (FU-F1a, Golf Pro ruling b)", () => {
    const ctp = (completed: boolean, named: boolean, casual = false, everyCardIn = true) => ({
      label: contestLabelForTheList("Closest to the pin", 3),
      winnerNamed: named,
      final: contestMoneyIsFinal({
        stageId: "",
        roundClosed: false,
        eventCompleted: completed,
        winnerIds: named ? ["b"] : [],
        casualRound: casual,
        everyCardIn,
      }),
    });

    it("4 x $5, nobody on the green, Completed: waiting, no handovers, and the line names the contest", () => {
      const got = listState({ ...base, outingContests: [ctp(true, false)], rounds: [] });
      expect(got).toEqual({ state: "waiting", waitingFor: [], noWinnerYet: ["Closest to the pin (hole 3)"] });
      expect(handoversShownIn(got.state)).toBe(false);
      expect(waitingLine(got.state, got.waitingFor, got.noWinnerYet)).toBe("No winner named yet for Closest to the pin (hole 3).");
      expect(outingContestsOpen([ctp(true, false)]), "an unwon contest is open at Completed").toBe(1);
    });

    it("with a closed skins round beside it: so-far, its handovers shown, never 'still to come'", () => {
      const got = listState({ ...base, handovers: 3, outingContests: [ctp(true, false)], rounds: [round("Round 1", true)] });
      expect(got.state).toBe("so-far");
      expect(waitingLine(got.state, got.waitingFor, got.noWinnerYet)).toBe("No winner named yet for Closest to the pin (hole 3).");
    });

    it("CONTROL: B named at Completed: the contest is final and the list is complete", () => {
      expect(listState({ ...base, handovers: 3, outingContests: [ctp(true, true)], rounds: [] })).toEqual({
        state: "complete",
        waitingFor: [],
        noWinnerYet: [],
      });
      expect(outingContestsOpen([ctp(true, true)])).toBe(0);
    });

    it("before Completed, B named: open and unnamed in the line (only leading); before any round is over, nobody is named in it", () => {
      const named = listState({ ...base, outingContests: [ctp(false, true)], rounds: [round("Round 1", true)] });
      expect(named).toEqual({ state: "so-far", waitingFor: [], noWinnerYet: [] });
      const early = listState({ ...base, outingContests: [ctp(false, false)], rounds: [round("Round 1", false)] });
      expect(early).toEqual({ state: "waiting", waitingFor: ["Round 1"], noWinnerYet: [] });
    });

    it("a casual round's contest across the round, every card in and nobody named, waits the same way", () => {
      const got = listState({ ...base, handovers: 3, outingContests: [ctp(false, false, true)], rounds: [round("Round 1", true)] });
      expect(got).toEqual({ state: "so-far", waitingFor: [], noWinnerYet: ["Closest to the pin (hole 3)"] });
      expect(listState({ ...base, handovers: 3, outingContests: [ctp(false, true, true)], rounds: [round("Round 1", true)] }).state).toBe("complete");
    });

    /**
     * The two readers that still read `moneyFor` themselves (the casual round's money and the report's settle-up) ask
     * `aStakedContestIsOpen` of the same `final` (Fable, #1629): a staked contest nobody has named holds them, every card in
     * or not; a free contest carries no money and holds nothing; a named, final one releases them.
     */
    it("aStakedContestIsOpen: an unnamed staked contest holds, every card in; named releases; a free one never holds", () => {
      const staked = (final: boolean) => ({ buyInCents: 500, final });
      const casualUnnamed = { buyInCents: 500, final: ctp(false, false, true).final };
      expect(casualUnnamed.final, "the one rule calls an unnamed casual contest final").toBe(false);
      expect(aStakedContestIsOpen([casualUnnamed]), "an unnamed staked contest released the money").toBe(true);
      expect(aStakedContestIsOpen([staked(true), casualUnnamed])).toBe(true);
      // CONTROL: named, every card in: final, so nothing holds.
      expect(aStakedContestIsOpen([{ buyInCents: 500, final: ctp(false, true, true).final }])).toBe(false);
      expect(aStakedContestIsOpen([{ buyInCents: 0, final: false }]), "a contest with no stake held the money").toBe(false);
      expect(aStakedContestIsOpen([])).toBe(false);
    });
  });

  /**
   * THE SAME RULING ON A ROUND'S OWN CONTEST. A casual round, every card in, a staked closest to the pin on it with nobody
   * named: the contest is not final (the one rule), so the round is not final for the list; but the golf is over, so the
   * round is not "still to come" either: the line names the contest. A tournament round closed with nobody named reads
   * the same. A contest with its winner named waiting on the committee's close keeps the round "still to come".
   */
  describe("a round's contest nobody has won is named, not the round", () => {
    const roundWith = (cardsFinal: boolean, contests: ContestForTheList[]) => ({
      label: "Round 1",
      staked: true,
      sharedBall: false,
      cardsFinal,
      stakedContests: contests,
    });
    const onRound = (f: { casual: boolean; closed: boolean; named: boolean; cardsIn: boolean }): ContestForTheList => ({
      label: "Closest to the pin (hole 3)",
      winnerNamed: f.named,
      final: contestMoneyIsFinal({
        stageId: "r1",
        roundClosed: f.closed,
        eventCompleted: false,
        winnerIds: f.named ? ["b"] : [],
        casualRound: f.casual,
        everyCardIn: f.cardsIn,
      }),
    });

    it("casual, every card in, nobody named: never complete, never 'Round 1 is still to come', the contest named", () => {
      const got = listState({ ...base, handovers: 3, outingContests: [], rounds: [roundWith(true, [onRound({ casual: true, closed: false, named: false, cardsIn: true })])] });
      expect(got).toEqual({ state: "so-far", waitingFor: [], noWinnerYet: ["Closest to the pin (hole 3)"] });
      expect(waitingLine(got.state, got.waitingFor, got.noWinnerYet)).toBe("No winner named yet for Closest to the pin (hole 3).");
    });

    it("tournament, closed with nobody named: the same", () => {
      const got = listState({ ...base, outingContests: [], rounds: [roundWith(true, [onRound({ casual: false, closed: true, named: false, cardsIn: true })])] });
      expect(got).toEqual({ state: "waiting", waitingFor: [], noWinnerYet: ["Closest to the pin (hole 3)"] });
    });

    it("CONTROL: named but not closed keeps the round to come; cards still out keep it to come and name nobody", () => {
      const named = listState({ ...base, outingContests: [], rounds: [roundWith(true, [onRound({ casual: false, closed: false, named: true, cardsIn: true })])] });
      expect(named).toEqual({ state: "waiting", waitingFor: ["Round 1"], noWinnerYet: [] });
      const out = listState({ ...base, outingContests: [], rounds: [roundWith(false, [onRound({ casual: true, closed: false, named: false, cardsIn: false })])] });
      expect(out).toEqual({ state: "waiting", waitingFor: ["Round 1"], noWinnerYet: [] });
    });

    it("CONTROL: casual, every card in, B named: final, complete", () => {
      const got = listState({ ...base, handovers: 3, outingContests: [], rounds: [roundWith(true, [onRound({ casual: true, closed: false, named: true, cardsIn: true })])] });
      expect(got).toEqual({ state: "complete", waitingFor: [], noWinnerYet: [] });
    });
  });

  /**
   * A ROUND WITH ONE STAKED CONTEST, worked by hand from the rulings, not from the code: R13 (a tournament's contest on a
   * round is final once that round is closed, or the tournament Completed, AND a winner is named; the last group through
   * is not enough) and the casual close (Golf Product Lead, 8 Dec 2026: a casual round has no Close, so every card in AND a
   * winner named is final). The list asks the one rule, `contestMoneyIsFinal`, for each contest and holds none of its own
   * (QA F1, 8 Dec 2026). `everyCardIn` is the same reading as `cardsFinal` (`roundFinalitiesFor`), so a row sets both alike.
   */
  const ROWS: ReadonlyArray<[string, { casual: boolean; cardsIn: boolean; closed: boolean; completed: boolean; named: boolean }, boolean]> = [
    ["tournament: every card in, closed, winner named", { casual: false, cardsIn: true, closed: true, completed: false, named: true }, true],
    ["tournament: every card in, NOT closed (the last group through is not final)", { casual: false, cardsIn: true, closed: false, completed: false, named: true }, false],
    ["tournament: closed with no winner named", { casual: false, cardsIn: true, closed: true, completed: false, named: false }, false],
    ["tournament: closed, named, but the pools are still out", { casual: false, cardsIn: false, closed: true, completed: false, named: true }, false],
    ["tournament: not closed, but the tournament Completed, named", { casual: false, cardsIn: true, closed: false, completed: true, named: true }, true],
    ["F1 casual: every card in, winner named, nothing closed", { casual: true, cardsIn: true, closed: false, completed: false, named: true }, true],
    ["casual: every card in, nobody named", { casual: true, cardsIn: true, closed: false, completed: false, named: false }, false],
    ["casual: a card one hole short, winner named", { casual: true, cardsIn: false, closed: false, completed: false, named: true }, false],
  ];

  it.each(ROWS)("a round's contest, by the one rule (R13 and the casual close): %s", (_, f, expected) => {
    const final = contestMoneyIsFinal({
      stageId: "r1",
      roundClosed: f.closed,
      eventCompleted: f.completed,
      winnerIds: f.named ? ["eve"] : [],
      casualRound: f.casual,
      everyCardIn: f.cardsIn,
    });
    expect(roundFinalForTheList({ cardsFinal: f.cardsIn, stakedContests: [{ final }] })).toBe(expected);
  });

  it("no contest: the cards decide; two contests: the round waits on the one still not final", () => {
    expect(roundFinalForTheList({ cardsFinal: true, stakedContests: [] })).toBe(true);
    expect(roundFinalForTheList({ cardsFinal: false, stakedContests: [] })).toBe(false);
    expect(roundFinalForTheList({ cardsFinal: true, stakedContests: [{ final: true }, { final: false }] })).toBe(false);
    expect(roundFinalForTheList({ cardsFinal: true, stakedContests: [{ final: true }, { final: true }] })).toBe(true);
  });

  it("the handovers are shown only once some money is known", () => {
    expect(handoversShownIn("nothing")).toBe(false);
    expect(handoversShownIn("waiting")).toBe(false);
    expect(handoversShownIn("so-far")).toBe(true);
    expect(handoversShownIn("complete")).toBe(true);
  });
});

describe("the words", () => {
  it("the one sentence is the Golf Pro's words of record, cash first, with the outfit's own word", () => {
    expect(settleUpSentence("the club")).toBe(
      "This list shows who pays whom. If the club already collected the entry money, pay the winners from that cash and ignore the lines between players.",
    );
    expect(settleUpSentence("the society")).toContain("If the society already collected the entry money");
  });

  it("names who collected: the club, the society or league, and the organizers where there is no club", () => {
    expect(collectorWords({ casual: false, orgKind: "club", orgNoun: "club" })).toBe("the club");
    expect(collectorWords({ casual: false, orgKind: "community", orgNoun: "league" })).toBe("the league");
    expect(collectorWords({ casual: false, orgKind: "personal", orgNoun: "group" })).toBe("the organizers");
    expect(collectorWords({ casual: true, orgKind: "club", orgNoun: "club" })).toBe("the organizers");
    expect(collectorWords({ casual: false, orgKind: "community", orgNoun: "  " })).toBe("the organizers");
  });

  it("says which rounds are still to come, in one line", () => {
    expect(stillToComeLine([])).toBe("");
    expect(stillToComeLine(["Round 3"])).toBe("Round 3 is still to come.");
    expect(stillToComeLine(["Round 3", "Round 4"])).toBe("Round 3 and Round 4 are still to come.");
    expect(stillToComeLine(["Round 2", "Round 3", "Round 4"])).toBe("Round 2, Round 3 and Round 4 are still to come.");
  });

  it("names the contests waiting with nobody named, and the waiting line says each part only where it belongs", () => {
    expect(noWinnerYetLine([])).toBe("");
    expect(noWinnerYetLine(["Long drive"])).toBe("No winner named yet for Long drive.");
    expect(noWinnerYetLine(["Closest to the pin (hole 3)", "Long drive"])).toBe("No winner named yet for Closest to the pin (hole 3) and Long drive.");
    expect(contestLabelForTheList("Long drive", 0)).toBe("Long drive");
    expect(waitingLine("so-far", ["Round 2"], ["Long drive"])).toBe("Round 2 is still to come. No winner named yet for Long drive.");
    expect(waitingLine("so-far", ["Round 2"], [])).toBe("Round 2 is still to come.");
    expect(waitingLine("waiting", ["Round 2"], []), "only a so-far list says what is to come").toBe("");
    expect(waitingLine("complete", [], [])).toBe("");
    expect(waitingLine("nothing", [], [])).toBe("");
  });

  it("the money's waiting sentences name the side game still to be decided, never 'every card is in' (Fable C-words)", () => {
    const contest = (over: Partial<{ name: string; hole: number; buyInCents: number; final: boolean; winners: string[] }>) => ({
      name: "Long drive", hole: 9, buyInCents: 500, final: false, winners: [] as string[], ...over,
    });
    const unnamed = unnamedStakedContestLabels([contest({}), contest({ name: "Pin", hole: 3, winners: ["Eve"] }), contest({ name: "Free", buyInCents: 0 }), contest({ name: "Done", final: true })]);
    expect(unnamed, "only a staked contest, not final, with nobody named").toEqual(["Long drive (hole 9)"]);
    expect(casualMoneyWaitsOnSideGames(unnamed)).toBe("Who pays whom shows here once every side game has its winner. No winner named yet for Long drive (hole 9).");
    expect(reportMoneyWaitsOnSideGames(unnamed)).toBe("Side games settle once every side game has its winner. No winner named yet for Long drive (hole 9).");
    // CONTROL: every contest final or named, nothing waits and no sentence is made.
    const none = unnamedStakedContestLabels([contest({ final: true, winners: ["Eve"] })]);
    expect(none).toEqual([]);
    expect(casualMoneyWaitsOnSideGames(none)).toBe("");
    expect(reportMoneyWaitsOnSideGames(none)).toBe("");
    for (const s of [casualMoneyWaitsOnSideGames(unnamed), reportMoneyWaitsOnSideGames(unnamed)]) {
      expect(s).not.toMatch(/every card is in|last card is in|\bbet\b|\$|\d\.\d\d/i);
    }
  });

  it("never says bet, and never names a way to send money", () => {
    for (const s of [settleUpSentence("the club"), stillToComeLine(["Round 2"]), noWinnerYetLine(["Long drive"])]) {
      expect(s).not.toMatch(/\bbet\b|venmo|paypal|transfer|send money/i);
    }
  });
});
