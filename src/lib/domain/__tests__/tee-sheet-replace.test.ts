import { describe, it, expect } from "vitest";
import { STAND_IN_MARK } from "../attendance";
import { figureRefusal, newcomerPlaysNet, roundNetGamePlayers, type RoundNetGames } from "../committee-figure";
import {
  applyReplace,
  candidateWhy,
  clubTimeWords,
  handicapUsedWords,
  NO_FIGURE,
  NO_FIGURE_CARDS_IN,
  NO_FIGURE_SIDE_GAME,
  NO_FIGURE_SIDE_GAME_CARDS_IN,
  pairNameAfter,
  readReplaceReason,
  replaceAuditLine,
  replaceCandidates,
  replaceRefusal,
  replaceWillSay,
  swapPairMember,
  voidedGamesWords,
  type ReplaceCandidate,
  type ReplaceWorld,
} from "../tee-sheet-replace";
import { slotLocks } from "../tee-sheet-moves";
import type { TeeSheet } from "../tee-sheet";

/**
 * REPLACE A PLAYER IN A SLOT (B43), worked by hand.
 *
 *   Group 1  8:00 AM  hole 1   a b c d
 *   Group 2  8:10 AM  hole 1   e f
 *   Group 3  8:20 AM  hole 10  g h
 *   not on the sheet: i (in the field), j (marked out), k (missed the cut)
 */
const sheet: TeeSheet = {
  savedAt: "2026-11-12T00:00:00.000Z",
  startType: "split",
  groups: [
    { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ["a", "b", "c", "d"] },
    { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: ["e", "f"] },
    { name: "Group 3", startHole: 10, time: "8:20 AM", playerIds: ["g", "h"] },
  ],
};
const people: ReplaceCandidate[] = "abcdefghijk".split("").map((id, n) => ({ id, name: id.toUpperCase(), index: n === 7 ? "no index" : `${10 + n}.0`, handicapSource: n === 7 ? "none" : "manual" }));
const world: ReplaceWorld = {
  sheet,
  field: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "k"],
  out: ["j"],
  sides: {},
  cut: null,
  flights: {},
  sameFlight: false,
  scoringBasis: "gross",
  inNetGame: [],
  guestNetGame: [],
  figures: {},
  handicapsFixed: false,
};
const noLocks = {};
const facts = (day: string, minutes: number, cardsIn: string[] = []) => ({ roundDay: "2026-11-12", now: { day, minutes }, cardsIn: new Set(cardsIn) });

describe("the stand-in's mark", () => {
  it("is one constant the writer and the finder share; a wording change must be deliberate", () => {
    expect(STAND_IN_MARK).toBe("(stand-in for ");
  });
});

describe("until when: the absentee's group has not started", () => {
  it("before 8:00 the club's day, nothing is locked and the swap is allowed", () => {
    const locks = slotLocks(sheet, facts("2026-11-12", 7 * 60 + 59));
    expect(locks).toEqual({});
    expect(replaceRefusal(sheet, "a", locks)).toBeNull();
  });

  it("at 8:00 Group 1 has started; Group 2 (8:10) has not — only Group 1 refuses", () => {
    const locks = slotLocks(sheet, facts("2026-11-12", 8 * 60 + 5));
    expect(replaceRefusal(sheet, "a", locks)).toBe("Group 1 teed off at 8:00 AM. A group that has started can’t have a player swapped in. If somebody has gone home, that is a withdrawal.");
    expect(replaceRefusal(sheet, "e", locks)).toBeNull();
  });

  it("a card in a group starts it whatever the clock says; another group's card does not", () => {
    const locks = slotLocks(sheet, facts("2026-11-12", 6 * 60, ["g"]));
    expect(replaceRefusal(sheet, "h", locks)).toBe("Group 3 has a card in. A group that has started can’t have a player swapped in. If somebody has gone home, that is a withdrawal.");
    expect(replaceRefusal(sheet, "a", locks)).toBeNull();
  });

  it("the day before the round's day every group is still to come; the day after, all have started", () => {
    expect(slotLocks(sheet, facts("2026-11-11", 23 * 60 + 59))).toEqual({});
    expect(Object.keys(slotLocks(sheet, facts("2026-11-13", 0)))).toEqual(["0", "1", "2"]);
  });

  it("somebody not on the sheet cannot be replaced", () => {
    expect(replaceRefusal(sheet, "i", noLocks)).toBe("That player isn’t in a group on this sheet.");
  });
});

describe("who steps in", () => {
  it("is offered the field members not already playing; the rest are listed with the reason", () => {
    const rows = replaceCandidates(people, "a", world);
    expect(rows.filter((r) => !r.why).map((r) => r.id)).toEqual(["i", "k"]);
    const why = Object.fromEntries(rows.filter((r) => r.why).map((r) => [r.id, r.why]));
    expect(why).toEqual({
      b: "Already in Group 1.",
      c: "Already in Group 1.",
      d: "Already in Group 1.",
      e: "Already in Group 2.",
      f: "Already in Group 2.",
      g: "Already in Group 3.",
      h: "Already in Group 3.",
      j: "Marked out for this week. Put them back in first.",
    });
    // K is not in the sheet and in the field: eligible too when there is no cut.
    expect(rows.find((r) => r.id === "k")?.why).toBeUndefined();
    // The absentee is never offered; choosable people come first.
    expect(rows.some((r) => r.id === "a")).toBe(false);
    expect(rows.slice(0, 2).map((r) => r.id)).toEqual(["i", "k"]);
  });

  it("a player stored in a group but marked out is not 'already playing' — marked out wins and is said", () => {
    const w: ReplaceWorld = { ...world, out: ["b"] };
    expect(candidateWhy(people[1], "a", w)).toBe("Marked out for this week. Put them back in first.");
  });

  it("a player on the sheet is never offered, even one the field no longer holds (stored in a group, outside the field)", () => {
    const w: ReplaceWorld = { ...world, field: world.field.filter((id) => id !== "e") };
    expect(candidateWhy(people[4], "a", w)).toBe("Already in Group 2.");
    expect(replaceCandidates(people, "a", w).find((r) => r.id === "e")?.why).toBe("Already in Group 2.");
  });

  it("missed the cut: refused once a cut has been made", () => {
    const w: ReplaceWorld = { ...world, cut: ["a", "b", "c", "d", "e", "f", "g", "h", "i"] };
    expect(candidateWhy(people[10], "a", w)).toBe("Missed the cut.");
    expect(candidateWhy(people[8], "a", w)).toBeNull();
  });

  it("in a pair round somebody holding a place in another pair is refused, named for the pair", () => {
    const w: ReplaceWorld = { ...world, sides: { i: "Ann / Bea" } };
    expect(candidateWhy(people[8], "a", w)).toBe("Already playing in Ann / Bea.");
  });

  it("in an interclub league the substitute must play for the absentee's club", () => {
    const w: ReplaceWorld = { ...world, sameFlight: true, flights: { a: "home", i: "home", k: "away", j: "home" } };
    expect(candidateWhy(people[8], "a", w)).toBeNull();
    expect(candidateWhy(people[10], "a", w)).toBe("Plays for another club.");
    // With no flights in play, club does not matter.
    expect(candidateWhy(people[10], "a", { ...world, flights: { a: "home", k: "away" } })).toBeNull();
  });
});

/**
 * A MEMBER WITH NO INDEX, IN A ROUND SCORED NET (found 14 Nov 2026: listed, choosable, and played off nought —
 * about scratch — while the confirm and the record said "no index (gross only)").
 *
 * The Rules: a net allowance is worked from a Handicap Index (Rules of Handicapping 6.1, 6.2); a player with
 * none is given a figure by the Committee (Rules of Golf 3.3b(4)). So in a
 * net round they step in only with the committee's strokes for the round; a gross round has no allowance and
 * "gross only" is the truth.
 */
describe("a member with no index steps into a round scored net only with the committee's strokes", () => {
  // I is in the field, on no group; give I no index for these cases.
  const noIndexI = people.map((c) => (c.id === "i" ? { ...c, index: "no index", handicapSource: "none" } : c));
  const i = noIndexI.find((c) => c.id === "i")!;

  it("net, no figure: listed, not choosable, and told where the committee's strokes are given", () => {
    const net: ReplaceWorld = { ...world, scoringBasis: "net" };
    expect(candidateWhy(i, "a", net)).toBe(NO_FIGURE);
    expect(NO_FIGURE).toContain("Rounds & formats");
    const rows = replaceCandidates(noIndexI, "a", net);
    expect(rows.find((r) => r.id === "i")?.why).toBe(NO_FIGURE);
    expect(rows.filter((r) => !r.why).map((r) => r.id), "only K, who has an index, is choosable").toEqual(["k"]);
  });

  it("net, a card already in: the round keeps the handicaps it has, so the way on is somebody else", () => {
    expect(candidateWhy(i, "a", { ...world, scoringBasis: "net", handicapsFixed: true })).toBe(NO_FIGURE_CARDS_IN);
  });

  it("net, with the committee's strokes for this round: choosable, and the confirm and the record say the strokes", () => {
    const given: ReplaceWorld = { ...world, scoringBasis: "net", figures: { i: 14 }, handicapsFixed: true };
    expect(candidateWhy(i, "a", given)).toBeNull();
    expect(handicapUsedWords(i.index, given.figures.i)).toBe("14 strokes, given for this round");
    expect(handicapUsedWords("no index", -2)).toBe("+2 strokes, given for this round");
    expect(handicapUsedWords("no index", 0)).toBe("scratch, given for this round");
    // The committee's figure wins over an index too: it is what the round resolves first.
    expect(handicapUsedWords("12.4", 10)).toBe("10 strokes, given for this round");
    const said = replaceWillSay({ absentee: "Ann", sub: "I", group: "Group 1", time: "8:00 AM", handicap: i.index, figure: 14, inSides: false, weekly: true });
    expect(said).toContain("playing off 14 strokes, given for this round;");
    expect(said).not.toContain("gross only");
  });

  it("gross: no index is allowed, and said as gross only", () => {
    expect(candidateWhy(i, "a", world)).toBeNull();
    expect(handicapUsedWords(i.index, null)).toBe("no index (gross only)");
  });

  it("gross, but I plays a net side game in it (review of #1144, C2): asked like a net round, in words true of a gross one", () => {
    const pot: ReplaceWorld = { ...world, inNetGame: ["i"] };
    expect(candidateWhy(i, "a", pot)).toBe(NO_FIGURE_SIDE_GAME);
    expect(NO_FIGURE_SIDE_GAME).not.toContain("scored net");
    expect(candidateWhy(i, "a", { ...pot, handicapsFixed: true })).toBe(NO_FIGURE_SIDE_GAME_CARDS_IN);
    expect(candidateWhy(i, "a", { ...pot, figures: { i: 14 } }), "given strokes: choosable").toBeNull();
    // Somebody else's net pot does not hold I up.
    expect(candidateWhy(i, "a", { ...world, inNetGame: ["k"] })).toBeNull();
    // A round scored net says it is scored net, pot or not.
    expect(candidateWhy(i, "a", { ...pot, scoringBasis: "net" })).toBe(NO_FIGURE);
  });

  it("a member WITH an index is not touched by it, net or gross", () => {
    const k = noIndexI.find((c) => c.id === "k")!;
    expect(candidateWhy(k, "a", { ...world, scoringBasis: "net", handicapsFixed: true })).toBeNull();
  });
});

describe("the sheet after a swap", () => {
  it("the substitute takes the exact place: same group, same position; the others and the times are untouched", () => {
    const r = applyReplace(sheet, "c", "i", noLocks);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sheet.groups.map((g) => g.playerIds)).toEqual([["a", "b", "i", "d"], ["e", "f"], ["g", "h"]]);
    expect(r.sheet.groups.map((g) => [g.time, g.startHole])).toEqual([["8:00 AM", 1], ["8:10 AM", 1], ["8:20 AM", 10]]);
    expect(r.group).toBe(0);
    expect(r.groupName).toBe("Group 1");
    // The input sheet is not changed.
    expect(sheet.groups[0].playerIds).toEqual(["a", "b", "c", "d"]);
  });

  it("a shotgun slot keeps its hole", () => {
    const r = applyReplace(sheet, "g", "i", noLocks);
    expect(r.ok && r.sheet.groups[2]).toMatchObject({ startHole: 10, time: "8:20 AM", playerIds: ["i", "h"] });
  });

  it("a group that has started refuses on its own words; replacing oneself is refused", () => {
    const locks = slotLocks(sheet, facts("2026-11-12", 8 * 60 + 15));
    expect(applyReplace(sheet, "e", "i", locks)).toMatchObject({ ok: false });
    expect(applyReplace(sheet, "a", "a", noLocks)).toEqual({ ok: false, says: "Choose somebody other than the player being replaced." });
  });
});

describe("a pair: the member is swapped, the position kept", () => {
  const pair = [
    { playerId: "p", position: 0 },
    { playerId: "q", position: 1 },
  ];
  it("the substitute for Q is second in the pair, as Q was", () => {
    expect(swapPairMember(pair, "q", "z")).toEqual({ ok: true, members: [{ playerId: "p", position: 0 }, { playerId: "z", position: 1 }] });
    expect(swapPairMember(pair, "p", "z")).toEqual({ ok: true, members: [{ playerId: "z", position: 0 }, { playerId: "q", position: 1 }] });
  });
  it("refuses somebody not in the pair, and somebody already in it", () => {
    expect(swapPairMember(pair, "x", "z")).toEqual({ ok: false, says: "That player isn’t in this pair." });
    expect(swapPairMember(pair, "p", "q")).toEqual({ ok: false, says: "That player is already in this pair." });
  });
  it("a pair named for its players is renamed; a chosen name is left alone", () => {
    expect(pairNameAfter("Ann / Bea", ["Ann", "Bea"], ["Ann", "Cat"])).toBe("Ann / Cat");
    expect(pairNameAfter("The Reds", ["Ann", "Bea"], ["Ann", "Cat"])).toBe("The Reds");
  });
});

describe("the words", () => {
  it("reasons are the three; anything else is not one", () => {
    expect(["no-show", "cancelled", "other"].map(readReplaceReason)).toEqual(["no-show", "cancelled", "other"]);
    expect(readReplaceReason("sulking")).toBeNull();
    expect(readReplaceReason(undefined)).toBeNull();
  });

  it("the audit line: who, whom, by whom, when, where, why, the handicap, and what was voided", () => {
    expect(
      replaceAuditLine({
        absentee: "Ann Doyle",
        sub: "Bea Ford",
        staff: "Sam Desk",
        clubTime: clubTimeWords({ day: "2026-11-12", minutes: 7 * 60 + 5 }),
        round: "Round 3",
        group: "Group 2",
        reason: "no-show",
        handicap: handicapUsedWords("no index", null),
        games: voidedGamesWords({ contests: 1, sideGames: 0, kept: 1, skins: [{ cents: 500, paid: true }, { cents: 250, paid: false }] }),
      }),
    ).toBe(
      "Replaced Ann Doyle with Bea Ford by Sam Desk at 2026-11-12 07:05, Round 3, Group 2, reason no-show, handicap used no index (gross only). " +
        "Marked the absentee out of 1 contest they had not paid for. Left 1 paid stake in the pot, as a withdrawal leaves it. Left the absentee’s stake in 2 skins pots on the record (5.00 paid, 2.50 not paid), to be settled by hand.",
    );
  });

  it("a guest with no figure is refused in a round scored net, allowed in a gross one", () => {
    expect(figureRefusal(["net"], "Rob Hale", false)).toBe("Type the handicap the committee gives Rob Hale — this round is scored net.");
    expect(figureRefusal(["both"], "Rob Hale", false)).not.toBeNull();
    expect(figureRefusal(["stableford"], "Rob Hale", false)).not.toBeNull();
    expect(figureRefusal(["gross"], "Rob Hale", false)).toBeNull();
    expect(figureRefusal(["net"], "Rob Hale", true)).toBeNull();
  });

  /**
   * B59 N1, worked from the Rules and not the code's route. A net score is the gross score less the player's
   * strokes; strokes are worked from a Handicap Index (Rules of Handicapping 6.1), and with none they are the
   * Committee's to give (Rules of Golf 3.3b(4)). A low-net game prices a net score on ANY round, so a guest who
   * joins one with a blank has nothing to be priced off: the same refusal as a net round, and the reason named
   * truly — the round is gross, the GAME is net. Not joining one, a blank is gross only, and true.
   */
  it("a guest who would join a net side game in a gross round is refused a blank, in words true of a gross round", () => {
    const said = figureRefusal(["gross"], "Rob Hale", false, true);
    expect(said).toBe("Type the handicap the committee gives Rob Hale — they would join a net side game in this round.");
    expect(said).not.toContain("scored net");
    expect(figureRefusal(["gross"], "Rob Hale", true, true), "with the committee's figure: taken").toBeNull();
    expect(figureRefusal(["gross"], "Rob Hale", false, false), "no net game: gross only, allowed").toBeNull();
    // A round scored net says so, side game or not.
    expect(figureRefusal(["net"], "Rob Hale", false, true)).toBe("Type the handicap the committee gives Rob Hale — this round is scored net.");
  });

  it("nothing voided says nothing; a one-round tournament leaves the round out", () => {
    expect(voidedGamesWords({ contests: 0, sideGames: 0, kept: 0, skins: [] })).toBe("");
    expect(replaceAuditLine({ absentee: "A", sub: "B", staff: "S", clubTime: "t", round: "", group: "Group 1", reason: "other", handicap: "12.4", games: "" })).toBe(
      "Replaced A with B by S at t, Group 1, reason other, handicap used 12.4.",
    );
  });

  it("the one sentence the confirm states", () => {
    expect(replaceWillSay({ absentee: "Ann", sub: "Bea", group: "Group 2", time: "8:10 AM", handicap: "12.4", figure: null, inSides: false, weekly: true })).toBe(
      "Bea takes Ann’s place in Group 2, 8:10 AM, playing off 12.4; Ann comes off the sheet and is marked out for the week, and their side-game entries for this round are marked out (what they paid stays on the record).",
    );
    expect(replaceWillSay({ absentee: "Ann", sub: "Rob", group: "Group 1", time: "", handicap: "no index", figure: null, inSides: true, weekly: false })).toContain("playing off no index (gross only), keeping the pair and its match; Ann comes off the sheet and is withdrawn from the field (the row is kept), and their side-game entries");
  });
});

/**
 * WHERE A GUEST MADE NOW WOULD JOIN A NET SIDE GAME (B59 N1), on the sheet above with field a–h. Worked by hand
 * from what each game is: an OPT-OUT game holds everybody it is offered to who has not said otherwise, and a guest
 * made this minute has said nothing; an OPT-IN game holds only who asked in. A game for "Group 2" is offered to the
 * players in Group 2, and the guest stands in the absentee's exact slot.
 */
describe("a guest stepping in: would they join a net side game?", () => {
  const field = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const teeSheet = JSON.stringify(sheet);
  const round = (games: RoundNetGames["games"]): RoundNetGames => ({ field, teeSheet, games });
  const optOut = (groupKey: string, decisions: RoundNetGames["games"][number]["decisions"] = []) => ({ mode: "opt-out" as const, groupKey, decisions });

  it("an opt-out low net for the field: in any slot", () => {
    for (const id of field) expect(newcomerPlaysNet(round([optOut("")]), id), id).toBe(true);
  });

  it("an opt-out low net for Group 2 only: in E's or F's slot, not in A's or G's", () => {
    const r = round([optOut("Group 2")]);
    expect(["a", "e", "f", "g"].map((id) => newcomerPlaysNet(r, id))).toEqual([false, true, true, false]);
  });

  it("an opt-in game (every skins pot is): never, whoever else has asked in", () => {
    expect(newcomerPlaysNet(round([{ mode: "opt-in", groupKey: "", decisions: [{ playerId: "a", confirmed: true, excluded: false }] }]), "a")).toBe(false);
  });

  it("the absentee's own 'out' in an opt-out game is theirs, not the guest's", () => {
    expect(newcomerPlaysNet(round([optOut("", [{ playerId: "a", confirmed: false, excluded: true }])]), "a")).toBe(true);
  });

  it("no net game at all: never", () => {
    expect(newcomerPlaysNet(round([]), "a")).toBe(false);
  });

  it("everybody already in is answered as before: the opt-out field game holds the field less who took themselves out", () => {
    expect([...roundNetGamePlayers(round([optOut("", [{ playerId: "c", confirmed: false, excluded: true }])]))].sort()).toEqual(["a", "b", "d", "e", "f", "g", "h"]);
  });
});
