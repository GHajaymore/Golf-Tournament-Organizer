import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { buildBracket, flightKind } from "@/lib/domain/bracket";
import { laterTieHold, scoreEntryTies, tieItFeeds, goesThroughWords, thirdPlaceFrom, thirdPlaceCard, THIRD_PLACE_KEY, type Draws } from "@/lib/domain/knockout-ties";
import type { Player } from "@/lib/domain/types";

vi.mock("@/app/actions/tournament", () => ({ recordTieResult: vi.fn(), approveBracketReport: vi.fn(), rejectBracketReport: vi.fn(), keepMyMatchResult: vi.fn(), clearMatch: vi.fn() }));
vi.mock("@/app/actions/knockout-results", () => ({ undoTieResult: vi.fn() }));

const { KnockoutTies } = await import("@/components/KnockoutTies");

/** The refusal in words, or null. */
const laterTieRefusal = (...a: Parameters<typeof laterTieHold>) => laterTieHold(...a)?.said ?? null;

/**
 * KNOCKOUT TIES ON SCORE ENTRY (simplicity review, cut 3, 2026-11-14).
 *
 * The pure parts: which ties Score entry lists and in what order, and when a
 * result may still be taken back. The server's use of the rule is the audit
 * test's (`a-knockout-result-is-taken-back-on-the-record.audit.test.ts`); every
 * field size and order is the matrix's ("taking a knockout result back").
 */

const field = (prefix: string, n: number): Player[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, name: `${prefix.toUpperCase()} Invented ${i + 1}`, handicap: i, seed: i + 1 }));

/** Three flights, as a flighted knockout files them (`flightKind`): the third is the one a two-flight test cannot see. */
function threeFlights(winners: Record<string, string>): Draws {
  return [0, 1, 2].map((i) => ({
    label: `Flight ${i + 1}`,
    view: buildBracket(flightKind(i), field(`f${i}p`, 4), winners),
  }));
}

describe("the tie a result goes on to", () => {
  it("is the next round's tie at half the place", () => {
    const view = buildBracket("winners", field("p", 8), {});
    expect(tieItFeeds(view, view.rounds[0].matches[3])?.key).toBe("winners-1-1");
    expect(tieItFeeds(view, view.rounds[1].matches[0])?.key).toBe("winners-2-0");
    expect(tieItFeeds(view, view.rounds[2].matches[0])).toBeNull();
  });
});

describe("a result may be changed or taken back only while its winner has not played on", () => {
  it("is free while the tie it feeds has no result", () => {
    const view = buildBracket("winners", field("p", 4), { "winners-0-0": "p1" });
    expect(laterTieHold([{ label: "", view }], "winners-0-0", { plate: false })).toBeNull();
  });

  it("is refused once the tie it feeds has a result, naming that tie, the control that takes it back, and the card to go to", () => {
    // 1 v 4 and 2 v 3; both semi-finals in, and the final.
    const view = buildBracket("winners", field("p", 4), { "winners-0-0": "p1", "winners-0-1": "p2", "winners-1-0": "p2" });
    expect(laterTieHold([{ label: "", view }], "winners-0-0", { plate: false })).toEqual({
      said: "Final: P Invented 1 v P Invented 2 already has a result, and this tie's winner played in it. Take that result back first with Change result on its card (on the Bracket, tap its winner again), then change this one.",
      heldBy: "winners-1-0",
      undoes: 1,
    });
    // The final itself feeds nothing and may be taken back.
    expect(laterTieHold([{ label: "", view }], "winners-1-0", { plate: false })).toBeNull();
  });

  it("counts every result resting on it, and leads with the latest, which is the one to take back first", () => {
    // Eight: quarter-final 1 v 8 won by 1, then 1 wins the semi and the final.
    const view = buildBracket("winners", field("p", 8), {
      "winners-0-0": "p1",
      "winners-0-1": "p4",
      "winners-0-2": "p3",
      "winners-0-3": "p2",
      "winners-1-0": "p1",
      "winners-1-1": "p2",
      "winners-2-0": "p1",
    });
    const hold = laterTieHold([{ label: "", view }], "winners-0-0", { plate: false })!;
    expect(hold.undoes).toBe(2);
    expect(hold.heldBy).toBe("winners-2-0");
    expect(hold.said).toBe(
      "2 later results rest on this one: Final: P Invented 1 v P Invented 2; then Semi-finals: P Invented 1 v P Invented 4. Take them back first, in that order, each with Change result on its card (on the Bracket, tap its winner again), then change this one.",
    );
    expect(laterTieRefusal([{ label: "", view }], "winners-0-0", { plate: false })).toBe(hold.said);
  });

  it("holds in every flight, the third included, and only in its own", () => {
    const draws = threeFlights({
      "flight3-0-0": "f2p1",
      "flight3-0-1": "f2p2",
      "flight3-1-0": "f2p1",
      "winners-0-0": "f0p1",
    });
    expect(laterTieRefusal(draws, "flight3-0-0", { plate: false })).toMatch(/^Flight 3 · Final: /);
    expect(laterTieRefusal(draws, "winners-0-0", { plate: false })).toBeNull();
    expect(laterTieRefusal(draws, "consolation-0-0", { plate: false })).toBeNull();
  });

  it("holds the main draw's first round once its plate has a result", () => {
    const main = buildBracket("winners", field("p", 8), { "winners-0-0": "p1", "winners-0-1": "p4", "winners-0-2": "p3", "winners-0-3": "p2" });
    const losers = main.rounds[0].matches.map((m) => field("p", 8).find((p) => p.id === (m.winnerId === m.a.playerId ? m.b.playerId : m.a.playerId))!);
    const plate = buildBracket("consolation", losers, { "consolation-0-0": losers[0].id }, false);
    const draws = [
      { label: "Main draw", view: main },
      { label: "Plate", view: plate },
    ];
    expect(laterTieHold(draws, "winners-0-2", { plate: true })).toEqual({
      said: "Plate is drawn from this round's losers, and 1 of its ties has a result. Take it back first, latest first, with Change result on each, then change this one.",
      heldBy: "",
      undoes: 1,
    });
    // Not a plate (two flights): the second draw has nothing to do with the first's losers.
    expect(laterTieRefusal(draws, "winners-0-2", { plate: false })).toBeNull();
  });
});

describe("the play-off for third holds the semi-finals that fed it", () => {
  // 1 v 4 and 2 v 3; 1 and 3 win, so 4 and 2 play off for third.
  const view = buildBracket("winners", field("p", 4), { "winners-0-0": "p1", "winners-0-1": "p3" });
  const draws = [{ label: "", view }];

  it("refuses either semi-final once the play-off has been played, naming it and linking its card", () => {
    const thirdPlace = { playerIds: ["p4", "p2"], played: true };
    const hold = {
      said: "Play-off for third: P Invented 4 v P Invented 2 has been played, between this tie's loser and the other semi-final's. Take its result back first with Change result on the play-off's card, then change this one.",
      heldBy: THIRD_PLACE_KEY,
      undoes: 1,
    };
    expect(laterTieHold(draws, "winners-0-0", { plate: false, thirdPlace })).toEqual(hold);
    expect(laterTieHold(draws, "winners-0-1", { plate: false, thirdPlace })).toEqual(hold);
  });

  it("counts the play-off with the final when both rest on a semi-final", () => {
    const withFinal = buildBracket("winners", field("p", 4), { "winners-0-0": "p1", "winners-0-1": "p3", "winners-1-0": "p3" });
    const hold = laterTieHold([{ label: "", view: withFinal }], "winners-0-0", { plate: false, thirdPlace: { playerIds: ["p4", "p2"], played: true } })!;
    expect(hold.undoes).toBe(2);
    expect(hold.heldBy).toBe(THIRD_PLACE_KEY);
    expect(hold.said).toMatch(/^2 later results rest on this one: Play-off for third: P Invented 4 v P Invented 2; then Final: P Invented 1 v P Invented 3\./);
  });

  it("leaves them free while the play-off is made but not played, or there is none", () => {
    expect(laterTieHold(draws, "winners-0-0", { plate: false, thirdPlace: { playerIds: ["p4", "p2"], played: false } })).toBeNull();
    expect(laterTieHold(draws, "winners-0-0", { plate: false, thirdPlace: null })).toBeNull();
  });

  it("holds only what reaches the main draw's semi-finals, never another draw", () => {
    const eight = buildBracket("winners", field("p", 8), { "winners-0-0": "p1", "winners-0-1": "p4", "winners-0-2": "p3", "winners-0-3": "p2" });
    const thirdPlace = { playerIds: ["p1", "p4"], played: true };
    // A quarter-final whose semi has no result reaches no semi-final result.
    expect(laterTieHold([{ label: "", view: eight }], "winners-0-0", { plate: false, thirdPlace })).toBeNull();
    // The same semi-final shape in a second draw (Flight B) feeds no play-off.
    const second = buildBracket("consolation", field("q", 4), { "consolation-0-0": "q1", "consolation-0-1": "q3" });
    expect(laterTieHold([{ label: "Flight A", view: eight }, { label: "Flight B", view: second }], "consolation-0-0", { plate: false, thirdPlace: { playerIds: ["q4", "q2"], played: true } })).toBeNull();
  });

  it("reads the play-off off the matches: round 0; played once a hole is in or it was conceded, decided once it is over", () => {
    const empty = JSON.stringify(new Array(18).fill(null));
    const begun = JSON.stringify(["A", ...new Array(17).fill(null)]);
    const won = JSON.stringify([...new Array(10).fill("A"), ...new Array(8).fill(null)]);
    expect(thirdPlaceFrom([{ round: 1, playerAId: "a", playerBId: "b", holes: won }])).toBeNull();
    expect(thirdPlaceFrom([{ round: 0, playerAId: "a", playerBId: "b", holes: empty }])).toEqual({ playerIds: ["a", "b"], played: false, decided: false });
    expect(thirdPlaceFrom([{ round: 0, playerAId: "a", playerBId: "b", holes: begun }])).toEqual({ playerIds: ["a", "b"], played: true, decided: false });
    expect(thirdPlaceFrom([{ round: 0, playerAId: "a", playerBId: "b", holes: won }])?.decided).toBe(true);
    expect(thirdPlaceFrom([{ round: 0, playerAId: "a", playerBId: "b", holes: empty, forfeitedBy: "b" }])).toEqual({ playerIds: ["a", "b"], played: true, decided: true });
  });

  it("is drawn as its own card: to play, under way, or decided with who is third", () => {
    const nameOf = (id: string) => `Name ${id}`;
    const empty = JSON.stringify(new Array(18).fill(null));
    const won = JSON.stringify([...new Array(10).fill("B"), ...new Array(8).fill(null)]);
    expect(thirdPlaceCard([{ id: "m", round: 0, playerAId: "a", playerBId: "b", holes: empty }], nameOf)).toEqual({
      matchId: "m",
      a: { id: "a", name: "Name a" },
      b: { id: "b", name: "Name b" },
      state: "to-play",
      winnerId: "",
      margin: "",
    });
    expect(thirdPlaceCard([{ id: "m", round: 0, playerAId: "a", playerBId: "b", holes: won }], nameOf)?.winnerId).toBe("b");
    expect(thirdPlaceCard([{ id: "m", round: 0, playerAId: "a", playerBId: "b", holes: empty, forfeitedBy: "b" }], nameOf)?.winnerId).toBe("a");
    expect(thirdPlaceCard([{ id: "m", round: 1, playerAId: "a", playerBId: "b", holes: empty }], nameOf)).toBeNull();
  });

  /**
   * B150 (the Golf Pro's D3b ruling, 29 Nov): once played, the board says "[Winner] beat [Loser] [margin]". The margin is worked
   * here from the card by hand, by holes, not by `resolveMatch`: ten holes won in a row is ten up with eight to play, over after the
   * tenth, "10&8"; three won then thirteen halved is three up with two to play after the sixteenth, "3&2"; seventeen halved then
   * the last won goes the distance, "1 up"; a concession is " by concession"; a card not over has no margin.
   */
  it("carries how the play-off was won, in the words a decided tie uses", () => {
    const nameOf = (id: string) => `Name ${id}`;
    const card = (holes: (string | null)[], forfeitedBy?: string) =>
      thirdPlaceCard([{ id: "m", round: 0, playerAId: "a", playerBId: "b", holes: JSON.stringify(holes), forfeitedBy }], nameOf);
    expect(card([...new Array(10).fill("B"), ...new Array(8).fill(null)])).toMatchObject({ state: "decided", winnerId: "b", margin: " 10&8" });
    expect(card([...new Array(3).fill("A"), ...new Array(13).fill("H"), null, null])).toMatchObject({ winnerId: "a", margin: " 3&2" });
    expect(card([...new Array(17).fill("H"), "A"])).toMatchObject({ winnerId: "a", margin: " 1 up" });
    expect(card(new Array(18).fill(null), "b")).toMatchObject({ winnerId: "a", margin: " by concession" });
    expect(card(["A", ...new Array(17).fill(null)])).toMatchObject({ state: "under-way", margin: "" });
  });

  /**
   * B150-G6: a play-off level after its last hole is not halved. It goes on a hole at a time until one player wins (Rule
   * 3.2a(4)), so eighteen halves, or nine each way, is a play-off still being played: no winner, no margin, nobody third.
   */
  it("reads a play-off level after the last hole as still being played, never as a halved result", () => {
    const nameOf = (id: string) => `Name ${id}`;
    const card = (holes: (string | null)[]) => thirdPlaceCard([{ id: "m", round: 0, playerAId: "a", playerBId: "b", holes: JSON.stringify(holes) }], nameOf);
    expect(card(new Array(18).fill("H"))).toMatchObject({ state: "under-way", winnerId: "", margin: "" });
    expect(card([...new Array(9).fill("A"), ...new Array(9).fill("B")])).toMatchObject({ state: "under-way", winnerId: "" });
    // CONTROL: one hole the better after eighteen is a result.
    expect(card([...new Array(17).fill("H"), "B"])).toMatchObject({ state: "decided", winnerId: "b", margin: " 1 up" });
  });

  it("draws a level play-off on Score entry as not finished, and never says the two share third", () => {
    const html = renderToStaticMarkup(
      <KnockoutTies
        ties={[]}
        waiting={0}
        thirdPlace={thirdPlaceCard([{ id: "m", round: 0, playerAId: "x", playerBId: "y", holes: JSON.stringify(new Array(18).fill("H")) }], (id) => (id === "x" ? "Xan Madeup" : "Yara Madeup"))}
      />,
    );
    expect(html).toContain("Scores are in; not finished yet.");
    expect(html).not.toMatch(/share third|Halved/);
  });
});

describe("the ties as Score entry lists them", () => {
  it("lists reported ties first, then ties to play, then decided ones, every flight included; byes and TBD seats get no row", () => {
    // Flight 1 of 4: one semi decided. Flight 3 of 4: a report on its first semi.
    const draws = threeFlights({ "winners-0-0": "f0p1" });
    const { ties, waiting } = scoreEntryTies(
      draws,
      [{ key: "flight3-0-0", winnerId: "f2p4", result: "2&1", reportedBy: "F2P Invented 4" }],
      { "winners-0-0": "3 and 2" },
    );
    expect(ties.map((t) => `${t.state}:${t.key}`)).toEqual([
      "reported:flight3-0-0",
      "to-play:winners-0-1",
      "to-play:consolation-0-0",
      "to-play:consolation-0-1",
      "to-play:flight3-0-1",
      "decided:winners-0-0",
    ]);
    // Three finals, each with a TBD seat.
    expect(waiting).toBe(3);
    expect(ties[0].round).toBe("Flight 3 · Semi-finals");
    expect(ties[0].report).toEqual({ winnerId: "f2p4", winner: "F2P Invented 4", margin: " 2&1", reportedBy: "F2P Invented 4" });
    expect(ties.at(-1)?.margin).toBe(" 3&2");
  });

  it("leaves out a first-round bye, which nobody plays", () => {
    // Five in a draw of eight: seeds 1, 3 and 2 have byes, so 4 v 5 is the one
    // first-round tie, 3 v 2 is ready in the semi-finals, and 1 waits on 4 v 5.
    const { ties, waiting } = scoreEntryTies([{ label: "", view: buildBracket("winners", field("p", 5), {}) }], [], {});
    expect(ties.map((t) => t.key)).toEqual(["winners-0-1", "winners-1-1"]);
    expect(waiting).toBe(2);
  });

  it("sets aside a report whose winner is no longer in the tie", () => {
    const { ties } = scoreEntryTies([{ label: "", view: buildBracket("winners", field("p", 4), {}) }], [{ key: "winners-0-0", winnerId: "p2", result: "", reportedBy: "x" }], {});
    expect(ties.find((t) => t.key === "winners-0-0")?.state).toBe("to-play");
  });

  it("says who goes through", () => {
    expect(goesThroughWords({ round: "Final", a: { id: "a", name: "Ann Ash" }, b: { id: "b", name: "Bob Birch" } }, "b")).toBe("Final: Bob Birch goes through.");
  });
});

describe("the list on the screen", () => {
  const { ties, waiting } = scoreEntryTies(
    threeFlights({ "winners-0-0": "f0p1" }),
    [{ key: "flight3-0-0", winnerId: "f2p4", result: "2&1", reportedBy: "F2P Invented 4" }],
    {},
  );
  const html = renderToStaticMarkup(<KnockoutTies ties={ties} waiting={waiting} />);
  const rows = html.split("<li ").slice(1);

  it("names both players on a tie's two buttons, and offers no Halved (Rule 3.2a(4))", () => {
    const toPlay = rows.find((r) => r.includes('data-tie="winners-0-1"'))!;
    expect(toPlay).toContain(">F0P Invented 2 won</button>");
    expect(toPlay).toContain(">F0P Invented 3 won</button>");
    expect(html).not.toMatch(/halve/i);
    expect(html).toContain("Level? Play on; record the winner when it is decided.");
  });

  it("puts Approve on the reported tie and a Needs approval chip at the top that jumps to it", () => {
    expect(html).toContain('href="#tie-flight3-0-0"');
    expect(html).toContain("Needs approval (1)");
    const reported = rows.find((r) => r.includes('data-tie="flight3-0-0"'))!;
    expect(reported).toContain("Reported by F2P Invented 4");
    expect(reported).toContain(">Approve</button>");
  });

  it("keeps Change result on a decided tie, with no name buttons to tap again", () => {
    const decided = rows.find((r) => r.includes('data-tie="winners-0-0"'))!;
    expect(decided).toContain(">Change result</button>");
    expect(decided).not.toContain(" won</button>");
  });

  it("reads in sunlight: no muted or 13 px text, and no ghost button anywhere in the list (SUNLIGHT_RATIO)", () => {
    expect(html).not.toContain("text-muted");
    expect(html).not.toMatch(/font-size:1[0-4](\.\d+)?px/);
    expect(html).not.toContain("btn-ghost");
  });

  it("folds How it ended and the margin away, under the two names", () => {
    const toPlay = rows.find((r) => r.includes('data-tie="winners-0-1"'))!;
    const fold = toPlay.slice(toPlay.indexOf("<details>"));
    expect(toPlay.indexOf("<details>")).toBeGreaterThan(toPlay.indexOf(" won</button>"));
    expect(fold).toContain('aria-label="How it ended, F0P Invented 2 v F0P Invented 3"');
    expect(fold).toContain('aria-label="Margin, F0P Invented 2 v F0P Invented 3 (optional)"');
  });

  it("gives the play-off for third its own card, which a refusal can link to", () => {
    const withPlayoff = renderToStaticMarkup(
      <KnockoutTies
        ties={ties}
        waiting={waiting}
        thirdPlace={{ matchId: "m", a: { id: "x", name: "Xan Madeup" }, b: { id: "y", name: "Yara Madeup" }, state: "decided", winnerId: "y", margin: " 2&1" }}
      />,
    );
    const card = withPlayoff.slice(withPlayoff.indexOf(`id="tie-${THIRD_PLACE_KEY}"`));
    expect(card).toContain("Play-off for third");
    expect(card).toContain("<strong>Yara Madeup</strong> won: third place.");
    expect(card).toContain(">Change result</button>");
    expect(card).not.toContain("Halved</button>");
  });

  it("draws no Needs approval chip when nothing is reported", () => {
    const quiet = renderToStaticMarkup(<KnockoutTies ties={ties.filter((t) => t.state !== "reported")} waiting={0} />);
    expect(quiet).not.toContain("Needs approval");
  });
});
