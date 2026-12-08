import { describe, it, expect } from "vitest";
import {
  collectorWords,
  handoversShownIn,
  listState,
  mayMarkPaid,
  outingContestsOpen,
  receivedBy,
  roundFinalForTheList,
  seesEveryonesMoney,
  settleUpSentence,
  stillToComeLine,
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
  const round = (label: string, final: boolean, staked = true, sharedBall = false) => ({ label, final, staked, sharedBall });
  const base = { anything: true, outingOpen: 0, costs: 0, paid: 0, handovers: 0 };

  it("nothing at all", () => {
    expect(listState({ ...base, anything: false, rounds: [round("Round 1", false)] })).toEqual({ state: "nothing", waitingFor: [] });
  });

  it("waiting while no round with a staked game has finished and no money is known", () => {
    expect(listState({ ...base, rounds: [round("Round 1", false)] })).toEqual({ state: "waiting", waitingFor: ["Round 1"] });
  });

  it("so far once one has, naming what is left", () => {
    const r = listState({ ...base, handovers: 2, rounds: [round("Round 1", true), round("Round 2", true), round("Round 3", false), round("Round 4", false)] });
    expect(r).toEqual({ state: "so-far", waitingFor: ["Round 3", "Round 4"] });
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
    });
  });

  it("a staked contest on the whole event is never named as to come, but holds the list short of complete", () => {
    expect(listState({ ...base, outingOpen: 1, rounds: [round("Round 1", true)] })).toEqual({ state: "so-far", waitingFor: [] });
    expect(listState({ ...base, outingOpen: 1, rounds: [] })).toEqual({ state: "waiting", waitingFor: [] });
    expect(outingContestsOpen(2, false)).toBe(2);
    expect(outingContestsOpen(2, true), "final at the tournament's Completed (R13)").toBe(0);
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

  it("never says bet, and never names a way to send money", () => {
    for (const s of [settleUpSentence("the club"), stillToComeLine(["Round 2"])]) {
      expect(s).not.toMatch(/\bbet\b|venmo|paypal|transfer|send money/i);
    }
  });
});
