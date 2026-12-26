import { describe, expect, it } from "vitest";
import { matchBetNets, matchBetWinner, nassauNets, playOffMoneyWords, waitsForThePlayOff } from "../derived-games";
import { legsEndingOf, matchEndingOf, type PlayOffsOfRound } from "../match-ending";
import { legWords, nassauWithEndings } from "../nassau";
import { readResultOnly, resultOnlyColumn } from "../result-only";
import { MATCH_ENDINGS_FROM } from "../rule-dates";
import type { HoleResult } from "../types";

/**
 * THE MONEY OF A MATCH THAT DID NOT SIMPLY FINISH ON ITS CARD (the Golf Pro's rulings, 25 Dec 2026). His sixteen hard cases,
 * with the figures he worked by hand from the Rules: a concession ends a match and cannot be taken back (Rule 3.2b), a match
 * level after its last hole is carried on where the round says so (Rule 3.2a(4)), and a pair that is not there has lost before a
 * hole is played (Rule 5.3a).
 *
 * zz-Ana is side A and zz-Bo side B. $10 on the match and $10 on each leg of the Nassau, written as what each player of
 * zz-Ana's side is up or down. `null` is a leg a nine-hole round does not have.
 */
const HOLES: Record<string, HoleResult> = { A: "A", B: "B", H: "H", ".": null };
const cardOf = (s: string): HoleResult[] => [...s.replaceAll(" ", "")].map((c) => HOLES[c]);

interface Round {
  type: string;
  steps?: string[];
}
const SINGLE: Round = { type: "Single Match Stage" };
const THIRD_PLACE: Round = { type: "Bracket Stage" };
const SUDDEN_DEATH: Round = { type: "Round Robin", steps: ["last-9", "sudden-death"] };
const HALVED: Round = { type: "Round Robin" };
const COUNTBACK: Round = { type: "Round Robin", steps: ["last-9", "last-6", "last-3", "last-1"] };
const CUP: Round = { type: "Team Session", steps: ["sudden-death"] };
const PLAYS_ON = [SINGLE, THIRD_PLACE, SUDDEN_DEATH];
const STAYS_LEVEL = [HALVED, COUNTBACK, CUP];
const LEAGUE = [HALVED, COUNTBACK];

interface Case {
  is: string;
  rounds: Round[];
  card: string;
  conceded?: "A" | "B";
  absent?: true;
  /** Who lost a play-off the committee recorded. */
  beaten?: "A" | "B";
  /** The card is a Final result, with no nine given. */
  typed?: true;
  fourBall?: true;
  startHole?: number;
  match: number;
  front: number | null;
  back: number | null;
  eighteen: number;
  nassau: number;
}

const LEVEL_LATE = "AHHHHHHHH AHHHHHH BB";
const LEVEL_FAIR = "AHHHHHHHH BHHHHHHHH";
const CASES: Case[] = [
  { is: "1. conceded 2 down after 16, and 17 and 18 arrive late; a level match plays on", rounds: PLAYS_ON, card: LEVEL_LATE, conceded: "B", match: 10, front: 10, back: -10, eighteen: 0, nassau: 0 },
  { is: "2. the same card where a level match stays level", rounds: STAYS_LEVEL, card: LEVEL_LATE, conceded: "B", match: 10, front: 10, back: -10, eighteen: 10, nassau: 10 },
  { is: "3. level after 18, and conceded on the 19th", rounds: PLAYS_ON, card: LEVEL_FAIR, conceded: "B", match: 10, front: 10, back: -10, eighteen: 0, nassau: 0 },
  { is: "4. level after 18, and the play-off was played: zz-Ana won it", rounds: [SINGLE], card: LEVEL_FAIR, beaten: "B", match: 10, front: 10, back: -10, eighteen: 0, nassau: 0 },
  { is: "5. level after 18 and nothing more: a countback pays nobody", rounds: STAYS_LEVEL, card: LEVEL_FAIR, match: 0, front: 10, back: -10, eighteen: 0, nassau: 0 },
  { is: "6. conceded 1 down after 15, and the late holes win him the card 2 up", rounds: [...PLAYS_ON, ...STAYS_LEVEL], card: "AHHHHHHHH HHHHHH BBB", conceded: "B", match: 10, front: 10, back: -10, eighteen: 10, nassau: 10 },
  { is: "7. a cup four-ball: the side concedes, and late holes level it", rounds: [CUP], card: LEVEL_LATE, conceded: "B", fourBall: true, match: 10, front: 10, back: -10, eighteen: 10, nassau: 10 },
  { is: "8. nine holes: conceded 1 down after 8, the 9th arrives late; plays on", rounds: PLAYS_ON, card: "AHHHHHHH B", conceded: "B", match: 10, front: null, back: null, eighteen: 0, nassau: 0 },
  { is: "9. the same nine where a level match stays level", rounds: STAYS_LEVEL, card: "AHHHHHHH B", conceded: "B", match: 10, front: null, back: null, eighteen: 10, nassau: 10 },
  { is: "10. a pair did not turn up, and nothing was sent", rounds: LEAGUE, card: "......... .........", absent: true, fourBall: true, match: 10, front: 10, back: 10, eighteen: 10, nassau: 30 },
  { is: "11. a pair did not turn up, and five holes arrive that give them the front nine", rounds: LEAGUE, card: "BBBBB.... .........", absent: true, fourBall: true, match: 10, front: 10, back: 10, eighteen: 10, nassau: 30 },
  { is: "12. a pair did not turn up, and a level card arrives", rounds: LEAGUE, card: LEVEL_FAIR, absent: true, fourBall: true, match: 10, front: 10, back: 10, eighteen: 10, nassau: 30 },
  { is: "13. a pair did not turn up, and a card they win 5&4 arrives", rounds: LEAGUE, card: "BBBBBHHHH HHHHH....", absent: true, fourBall: true, match: 10, front: 10, back: 10, eighteen: 10, nassau: 30 },
  { is: "14. the committee scored that card after all, so the absence is gone", rounds: LEAGUE, card: "BBBBBHHHH HHHHH....", fourBall: true, match: -10, front: -10, back: 0, eighteen: -10, nassau: -20 },
  { is: "15. a cup keeps the concession beside a Final result of Halved", rounds: [CUP], card: "HHHHHHHHH HHHHHHHHH", conceded: "B", typed: true, match: 10, front: 0, back: 0, eighteen: 10, nassau: 10 },
  { is: "16. conceded 2 down after 16, and nothing more was sent", rounds: [...PLAYS_ON, ...STAYS_LEVEL], card: "AHHHHHHHH AHHHHHH ..", conceded: "B", match: 10, front: 10, back: 10, eighteen: 10, nassau: 30 },
  // Off the 10th, by hand: 10 to 18 and 1 to 7 are played, zz-Ana 2 up, and zz-Bo concedes. Then his phone sends 8 and 9 as his.
  { is: "off the 10th, conceded 2 down after sixteen, the last two arrive late; plays on", rounds: PLAYS_ON, card: "AHHHHHHBB AHHHHHHHH", conceded: "B", startHole: 10, match: 10, front: -10, back: 10, eighteen: 0, nassau: 0 },
  { is: "the same off the 10th where it stays level", rounds: STAYS_LEVEL, card: "AHHHHHHBB AHHHHHHHH", conceded: "B", startHole: 10, match: 10, front: -10, back: 10, eighteen: 10, nassau: 10 },
];

const NO_PLAY_OFFS: PlayOffsOfRound = { beatenIds: [], countedBack: new Set() };
const IN_PLAY = { status: "live", completedAt: null };
const completedOn = (at: string | Date) => ({ status: "completed", completedAt: new Date(at) });

/** The case as its row, its round and its tournament hold it, through the one function that says how a match ended. */
function ended(c: Case, round: Round, on: { closed?: boolean; event?: { status: string; completedAt: Date | null }; playOffs?: PlayOffsOfRound } = {}) {
  const holes = cardOf(c.card);
  const [a, b] = c.fourBall ? ["side-a", "side-b"] : ["ana", "bo"];
  const gone = c.absent ? "B" : c.conceded;
  const row = {
    id: "m",
    playerAId: c.fourBall ? "" : a,
    playerBId: c.fourBall ? "" : b,
    teamAId: c.fourBall ? a : "",
    teamBId: c.fourBall ? b : "",
    holes: JSON.stringify(holes),
    startHole: c.startHole ?? 1,
    forfeitedBy: gone === "A" ? a : gone === "B" ? b : "",
    absentSide: c.absent ? b : "",
    resultOnly: c.typed ? resultOnlyColumn(holes, { front: null, back: null }) : "",
  };
  const stage = { type: round.type, closedAt: on.closed ? new Date("2027-01-09T18:00:00Z") : null };
  const event = { ...(on.event ?? IN_PLAY), matchTiebreakers: round.steps ? JSON.stringify(round.steps) : "" };
  const playOffs = on.playOffs ?? { ...NO_PLAY_OFFS, beatenIds: c.beaten ? [c.beaten === "A" ? a : b] : [] };
  const legs = legsEndingOf(row, stage, event);
  const ending = matchEndingOf(row, stage, event, playOffs);
  const sides = c.fourBall ? { sideA: ["ana", "cy"], sideB: ["bo", "dee"] } : { sideA: ["ana"], sideB: ["bo"] };
  const bet = { matchId: "m", ...sides, holes, startHole: row.startHole, stakeCents: 1000 };
  const nassau = nassauWithEndings(holes, row.startHole, readResultOnly(row), legs);
  return { bet: { ...bet, ending }, nassauBet: { ...bet, resultOnly: readResultOnly(row), ending: legs }, nassau };
}

const each = (nets: { playerId: string; netCents: number }[], who: string) => (nets.find((n) => n.playerId === who)?.netCents ?? 0) / 100;
/** What one leg is worth to each player of zz-Ana's side: null where the round has no such leg. */
const leg = (nassau: ReturnType<typeof ended>["nassau"], key: "front" | "back" | "overall") => {
  const s = nassau.segments.find((x) => x.key === key);
  if (!s) return null;
  return !s.result?.complete || s.result.winner === "H" ? 0 : s.result.winner === "A" ? 10 : -10;
};
const paid = (e: ReturnType<typeof ended>) => ({
  match: each(matchBetNets(e.bet), "ana"),
  front: leg(e.nassau, "front"),
  back: leg(e.nassau, "back"),
  eighteen: leg(e.nassau, "overall"),
  nassau: each(nassauNets(e.nassauBet), "ana"),
});
const inTheTable = ({ match, front, back, eighteen, nassau }: Case) => ({ match, front, back, eighteen, nassau });

describe("the hard cases, by the figures worked from the Rules", () => {
  it.each(CASES)("$is", (c) => {
    for (const round of c.rounds) {
      const now = ended(c, round);
      const said = `${round.type} ${(round.steps ?? []).join(", ")}`;
      expect(paid(now), said).toEqual(inTheTable(c));
      // Every player of a side, and the other side the same with the sign turned.
      const [match, nassau] = [matchBetNets(now.bet), nassauNets(now.nassauBet)];
      if (c.fourBall) expect([each(match, "cy"), each(nassau, "cy")], said).toEqual([c.match, c.nassau]);
      for (const them of c.fourBall ? ["bo", "dee"] : ["bo"]) expect([each(match, them) + c.match, each(nassau, them) + c.nassau], said).toEqual([0, 0]);
    }
  });

  it("is the same once the round is closed, and once the tournament is completed on the day the rule begins", () => {
    for (const c of CASES) {
      for (const round of c.rounds) {
        expect(paid(ended(c, round, { closed: true })), `closed: ${c.is}`).toEqual(inTheTable(c));
        expect(paid(ended(c, round, { closed: true, event: completedOn(MATCH_ENDINGS_FROM) })), `completed: ${c.is}`).toEqual(inTheTable(c));
      }
    }
  });
});

describe("a tournament completed before the rule began keeps the money it published", () => {
  const only = (n: string) => CASES.find((c) => c.is.startsWith(`${n}. `))!;
  const theDayBefore = new Date(MATCH_ENDINGS_FROM.getTime() - 24 * 3_600_000);

  /**
   * The Golf Pro's own last column, what was paid before the correction, but for cases 6 and 13. There the card had been won by the side
   * that conceded, and a match over on its card was then the card's: those players were paid on it, and a final result never moves by
   * itself (Golf's ruling, 25 Dec 2026). His column gave the new figure for both.
   */
  it("completed after 12 December and before this rule: a level card halved the match, and an absent pair's holes were read", () => {
    const was = (n: string, round: Round) => paid(ended(only(n), round, { closed: true, event: completedOn(theDayBefore) }));
    expect(was("1", SINGLE)).toEqual({ match: 0, front: 10, back: -10, eighteen: 0, nassau: 0 });
    expect(was("2", HALVED)).toEqual({ match: 0, front: 10, back: -10, eighteen: 0, nassau: 0 });
    expect(was("3", SINGLE)).toEqual({ match: 0, front: 10, back: -10, eighteen: 0, nassau: 0 });
    expect(was("4", SINGLE)).toEqual({ match: 0, front: 10, back: -10, eighteen: 0, nassau: 0 });
    expect(was("9", HALVED)).toEqual({ match: 0, front: null, back: null, eighteen: 0, nassau: 0 });
    expect(was("11", HALVED)).toEqual({ match: 10, front: -10, back: 10, eighteen: 10, nassau: 10 });
    expect(was("12", HALVED)).toEqual({ match: 0, front: 10, back: -10, eighteen: 0, nassau: 0 });
    // zz-Bo's 5&4 is the match and the eighteen; the back nine, still open on the card, was conceded.
    expect(was("13", HALVED)).toEqual({ match: -10, front: -10, back: 10, eighteen: -10, nassau: -10 });
    expect(was("15", CUP)).toEqual({ match: 0, front: 0, back: 0, eighteen: 0, nassau: 0 });
    // The controls of the table paid then what they pay now.
    for (const [n, round] of [["5", HALVED], ["10", HALVED], ["14", HALVED], ["16", SINGLE]] as const) expect(was(n, round), n).toEqual(inTheTable(only(n)));
  });

  /**
   * THE RULING'S OWN HARD CASE (25 Dec 2026, d6): a cup completed on 20 December, conceded, and later holes give the other side the card.
   * By hand, zz-Ana 1 up after fifteen when zz-Bo concedes, and his 16, 17 and 18 arrive: his card, 2 up. As it was paid: the match and
   * the eighteen his, the front hers, the back his. Completed on the day the rule begins, or opened again, the match and the eighteen are
   * hers: two nines level, so she is up the match and one leg.
   */
  it("a cup completed on 20 December whose card the side that conceded has since won: every figure as it was, until it is opened again", () => {
    for (const round of [CUP, SINGLE, HALVED]) {
      const at = (event: { status: string; completedAt: Date | null }) => paid(ended(only("6"), round, { closed: true, event }));
      const hers = { match: 10, front: 10, back: -10, eighteen: 10, nassau: 10 };
      expect(at(completedOn("2026-12-20T18:00:00Z")), round.type).toEqual({ match: -10, front: 10, back: -10, eighteen: -10, nassau: -10 });
      expect(at(IN_PLAY), `${round.type}, opened again`).toEqual(hers);
      expect(at(completedOn(MATCH_ENDINGS_FROM)), `${round.type}, made final again`).toEqual(hers);
    }
  });

  it("and a nine still open on that card was the other side's, conceded, and never halved", () => {
    // By hand: zz-Bo takes the front and the 11th, 10 up with seven to play, so his card is over; the back nine is 1 up with seven to play.
    const gone: Case = { is: "", rounds: [CUP], card: "BBBBBBBBB HB.......", conceded: "B", match: 0, front: 0, back: 0, eighteen: 0, nassau: 0 };
    const at = (event: { status: string; completedAt: Date | null }) => paid(ended(gone, CUP, { closed: true, event }));
    expect(at(completedOn("2026-12-20T18:00:00Z"))).toEqual({ match: -10, front: -10, back: 10, eighteen: -10, nassau: -10 });
    expect(at(completedOn(MATCH_ENDINGS_FROM))).toEqual({ match: 10, front: -10, back: 10, eighteen: 10, nassau: 10 });
  });

  it("completed before 12 December: a concession decided nothing then", () => {
    const was = paid(ended(only("16"), SINGLE, { closed: true, event: completedOn("2026-12-01T12:00:00Z") }));
    expect(was).toEqual({ match: 0, front: 10, back: 0, eighteen: 0, nassau: 10 });
  });
});

describe("while a play-off is still to come (R4)", () => {
  const level = CASES.find((c) => c.is.startsWith("4. "))!;
  const undecided: Case = { ...level, beaten: undefined };
  const names = { a: "zz-Ana", b: "zz-Bo" };

  it("the side game on the match waits, whether or not its round is closed: its amount can still change", () => {
    for (const round of PLAYS_ON) {
      for (const closed of [false, true]) {
        const { bet } = ended(undecided, round, { closed });
        expect([matchBetWinner(bet), waitsForThePlayOff(bet), matchBetNets(bet)], `${round.type}, closed ${closed}`).toEqual([null, true, []]);
        expect(playOffMoneyWords(bet, names)).toBe("zz-Ana v zz-Bo is level after 18. The side game on the match waits for the play-off.");
      }
    }
  });

  it("the tournament is completed and nobody recorded one: it pays nobody, and waits for nothing", () => {
    const { bet } = ended(undecided, SINGLE, { closed: true, event: completedOn(MATCH_ENDINGS_FROM) });
    expect([matchBetWinner(bet), waitsForThePlayOff(bet)]).toEqual(["H", false]);
    expect(playOffMoneyWords(bet, names)).toBe("zz-Ana v zz-Bo finished level and no play-off was recorded, so the side game on the match pays nobody.");
  });

  it("a round of nine holes says so", () => {
    const { bet } = ended({ ...undecided, card: "AHHHHHHH B" }, SINGLE);
    expect(playOffMoneyWords(bet, names)).toBe("zz-Ana v zz-Bo is level after 9. The side game on the match waits for the play-off.");
  });

  it("CONTROL: nothing waits and nothing is said where it was won, conceded, played off, still being played, or stays level", () => {
    const quiet = [
      ended(level, SINGLE),
      ended({ ...undecided, conceded: "B" }, SINGLE),
      ended({ ...undecided, card: "AHHHHHHHH HHHHHHHHH" }, SINGLE),
      ended({ ...undecided, card: "AHHHHHHHH BHHHHHHH." }, SINGLE),
      ...STAYS_LEVEL.map((round) => ended(undecided, round)),
      // A step before the sudden death has parted them, so nobody plays off; and a countback pays nobody.
      ended(undecided, SUDDEN_DEATH, { playOffs: { ...NO_PLAY_OFFS, countedBack: new Set(["m"]) } }),
    ];
    for (const { bet } of quiet) expect([waitsForThePlayOff(bet), playOffMoneyWords(bet, names)]).toEqual([false, ""]);
    expect(matchBetWinner(quiet[quiet.length - 1].bet), "halved, so it pays nobody").toBe("H");
  });

  it("the Nassau says beside the eighteen that no play-off changes it, and only where one is played", () => {
    const said = (round: Round) => legWords(ended(undecided, round).nassau.segments[2], "zz-Ana", "zz-Bo", false);
    expect([said(SINGLE), said(HALVED), said(CUP)]).toEqual(["Halved. A play-off does not change a Nassau.", "Halved", "Halved"]);
    const nines = ended(undecided, SINGLE).nassau.segments.slice(0, 2).map((s) => legWords(s, "zz-Ana", "zz-Bo", false));
    expect(nines, "a nine is never played off").toEqual(["zz-Ana 1 UP", "zz-Bo 1 UP"]);
  });
});
