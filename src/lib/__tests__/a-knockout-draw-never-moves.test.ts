import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A DRAW THAT NEVER MOVES UNDER PLAYERS, AND NEVER NAMES A CHAMPION EARLY (group 4,
 * K1 to K6, 12 Dec 2026). The real actions and services over a database in memory.
 *
 * EVERY DRAW HERE IS WORKED BY HAND, from a club draw sheet and not from the code:
 *
 *   8 players     1 v 8, 4 v 5 in the top half; 3 v 6, 2 v 7 in the bottom
 *   7 players     the same, and the 8th place is a bye: seed 1 waits
 *   13 players    a sheet of 16: seeds 1, 2 and 3 have byes; 8 v 9, 4 v 13, 5 v 12,
 *                 7 v 10, 6 v 11 are played
 *   the plate     one place per first-round tie, in the order of the sheet. From 8:
 *                 A = the loser of 1 v 8, B of 4 v 5, C of 3 v 6, D of 2 v 7, and a
 *                 plate of four is A v D and B v C
 *   3 flights     8, 6 and 5 players: no byes, two, three
 *
 * The Rules: a match is won when the opponent concedes, or is disqualified (Rule
 * 3.2a(3)); a disqualified player has no place (Rule 1.3c); the draw, once
 * published, is the Committee's (Committee Procedures 5F).
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getSession: async () => ({ userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", eventId: "e", organizationId: "o" }),
}));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/field-notify", () => ({ notifyFieldChange: async () => {} }));

const { loadEventState } = await import("@/lib/services/tournament");
const { eventReport } = await import("@/lib/services/event-report");
const { championSuggestions } = await import("@/lib/services/honours");
const { finishOrderFor } = await import("@/lib/services/series");
const { finishingPositions } = await import("@/lib/services/finish-order");
const { tournamentFactsFor } = await import("@/lib/services/tournament-facts");
const { tournamentStatus } = await import("@/lib/domain/tournament-status");
const T = await import("@/app/actions/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");
const { disqualifyPlayer, reinstatePlayer } = await import("@/app/actions/disqualify");
const { disqualifiedInDraw } = await import("@/lib/services/knockout-result");
const { CERTIFIED_CARD_REFUSAL_STAFF } = await import("@/lib/domain/card-approval");
const { bracketDraws, myTie, myTieLine } = await import("@/lib/domain/my-tie");
const { KNOCKOUT_PLACES_FROM_THE_DRAW_FROM } = await import("@/lib/domain/rule-dates");

type Row = Record<string, unknown>;
const event = () => fake.db.Event[0] as Row;
const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4];
const gross = (g: number) => {
  const c = [...PARS];
  for (let i = 0; i < Math.abs(g - 72); i++) c[i % 18] += Math.sign(g - 72);
  return JSON.stringify(c);
};
const P = (n: number) => `p${String(n).padStart(2, "0")}`;
const MEDAL = { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" };
const KNOCKOUT = { type: "Bracket Stage", format: "Match Play" };
/** The committee corrects a certified card, on a closed round too: at the desk, with its yes to the desk's question (26 Dec 2026). */
const atTheDesk = (player: string, g: number) => T.saveScorecard("s0", player, JSON.parse(gross(g)), undefined, undefined, { certificate: "change" });

beforeEach(() => {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
});

function setUp(n: number, ev: Row = {}, stages: Row[] = [KNOCKOUT]) {
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz knockout", dates: "6 June 2026", format: "match", course: "zz course", city: "", address: "",
    regDeadline: "", shareToken: "zz", status: "live", bracketMode: "single", customPars: JSON.stringify(PARS),
    customStrokeIndex: JSON.stringify(PARS.map((_, i) => i + 1)), ...ev,
  });
  stages.forEach((s, i) => fake.add("Stage", { id: `s${i}`, eventId: "e", position: i, ...s }));
  for (let i = 1; i <= n; i++) {
    fake.add("Player", { id: P(i), eventId: "e", name: `zz ${P(i)}`, handicap: i, seed: i, email: `${P(i)}@example.invalid`, memberId: `m-${P(i)}` });
  }
}
/** Eight return a medal, p01 best and p08 worst; the first four go into the knockout. */
function medalThenFour(ev: Row = {}) {
  setUp(8, { format: "stroke", qualifyMode: "overall", qualifyOverall: 4, ...ev }, [MEDAL, KNOCKOUT]);
  for (let i = 1; i <= 8; i++) fake.add("Scorecard", { eventId: "e", stageId: "s0", playerId: P(i), strokes: gross(70 + i), status: "approved" });
}
const state = async () => (await loadEventState("e"))!;
/** Every draw's round in words: "p01 v p08 > p01". */
const round = async (r = 0, draw = 0) => {
  const view = bracketDraws((await state()).brackets)[draw].view;
  return view.rounds[r].matches.map((m) => `${m.a.playerId ?? m.a.name} v ${m.b.playerId ?? m.b.name}${m.winnerId ? ` > ${m.winnerId}` : ""}`);
};
const win = async (key: string, a: string, b: string, w: string, how = "played", margin = "3&2") => {
  const r = await T.recordTieResult({ key, players: [a, b], winnerId: w, how, margin, showed: "" });
  expect(r.ok, `${key} ${a} v ${b}: ${r.error}`).toBe(true);
};
const places = async () => finishingPositions(await state()).map((x) => `${x.playerId}:${x.rank}`);
/** The qualifying round closed, on its row and by no press. */
const s0Closed = () => void ((fake.db.Stage[0] as Row).closedAt = new Date("2026-06-06T18:00:00Z"));
/** What the press that opens Round 1 says while nothing holds the draw (ruling of 24 Dec 2026). */
const OPENED = "While Round 1 is open, no knockout result can be recorded. Close it again when the card is right.";
const EIGHT = ["p01 v p08", "p04 v p05", "p03 v p06", "p02 v p07"];
const THIRTEEN = [
  "p01 v Bye > p01", "p08 v p09", "p04 v p13", "p05 v p12",
  "p02 v Bye > p02", "p07 v p10", "p03 v Bye > p03", "p06 v p11",
];

describe("K2: a draw published to the players never moves (ruling 14)", () => {
  it("a withdrawal before it is published draws the field again: seven, and seed 1 has the bye", async () => {
    setUp(8, { status: "draft" });
    expect(await round()).toEqual(EIGHT);
    await T.removeSignup("p05");
    expect(await round()).toEqual(["p01 v Bye > p01", "p04 v p06", "p03 v p07", "p02 v p08"]);
  });

  it("launching publishes a straight knockout, and a withdrawal then moves nobody", async () => {
    setUp(8, { status: "draft" });
    expect((await T.publishToPlayers("e")).ok).toBe(true);
    expect(event().bracketDraw).toBe(JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8].map(P)));
    const r = await T.removeSignup("p05");
    expect(r).toMatchObject({ ok: true, outcome: "withdrawn" });
    expect((r as { said: string }).said).toContain("walkover on the Bracket");
    expect(await round()).toEqual(EIGHT);
    // His tie is a walkover, and p04 goes through to the winner of 1 v 8.
    await win("winners-0-1", "p04", "p05", "p04", "walkover");
    expect(await round(1)).toEqual(["Winner of zz p01 v zz p08 v p04", "Winner of zz p03 v zz p06 v Winner of zz p02 v zz p07"]);
  });

  it("even where a player's row is gone, his place is kept by name and nobody moves up into it", async () => {
    setUp(8, { status: "draft" });
    await T.publishToPlayers("e");
    fake.db.Player = fake.db.Player.filter((p: Row) => p.id !== "p03");
    expect((await state()).brackets.winners.rounds[0].matches[2].a.name).toBe("Withdrawn player");
    expect(await round()).toEqual(EIGHT);
  });

  it("with byes in round one: thirteen launched, the fifth seed and a seed with a bye withdraw", async () => {
    setUp(13);
    await T.removeSignup("p05");
    await T.removeSignup("p02");
    expect(await round()).toEqual(THIRTEEN);
  });

  it("a tournament already under way before the rule has its draw written down by the first withdrawal", async () => {
    setUp(8);
    expect(event().bracketDraw).toBe("");
    await T.removeSignup("p01");
    expect(await round()).toEqual(EIGHT);
  });

  it("after a qualifying round it is published when that round is closed: before, at and after", async () => {
    medalThenFour();
    // By hand: 1 v 4 and 2 v 3 of the first four.
    expect(await round()).toEqual(["p01 v p04", "p02 v p03"]);
    await T.removeSignup("p02");
    expect(await round(), "before: p05 comes in").toEqual(["p01 v p05", "p03 v p04"]);
    expect(await T.setRoundClosed("s0", true)).toEqual({ ok: true });
    expect(await round(), "at: the draw as it stood").toEqual(["p01 v p05", "p03 v p04"]);
    await T.removeSignup("p03");
    expect(await round(), "after: his tie stands").toEqual(["p01 v p05", "p03 v p04"]);
    // G1: this held the fault. Re-opening the round and closing it again drew p06 in, with no card changed.
    await T.setRoundClosed("s0", false);
    expect(await round(), "open again: the draw they were told").toEqual(["p01 v p05", "p03 v p04"]);
    expect(await T.setRoundClosed("s0", true)).toEqual({ ok: true, said: "The draw stands. zz p03 withdrew, so zz p04 has a walkover." });
    expect(await round()).toEqual(["p01 v p05", "p03 v p04"]);
  });

  // It fixed the draw from here until 24 Dec 2026: held by a card still open to correction, it held the wrong players in it.
  it("no result comes before the round is closed: it is refused, and fixes nothing", async () => {
    medalThenFour();
    expect(await T.recordTieResult({ key: "winners-0-0", players: ["p01", "p04"], winnerId: "p04", how: "played", margin: "3&2", showed: "" })).toEqual({
      ok: false,
      error: "Round 1 is not closed yet, so this draw may still change. Close Round 1 first, then record the result.",
    });
    expect([fake.db.BracketWinner ?? [], event().bracketDraw]).toEqual([[], ""]);
    await T.removeSignup("p02");
    expect(await round(), "p05 comes in, as before any result").toEqual(["p01 v p05", "p03 v p04"]);
  });

  it("the first result fixes a draw nobody had written down", async () => {
    medalThenFour();
    s0Closed();
    await win("winners-0-0", "p01", "p04", "p04");
    await T.removeSignup("p02");
    expect(await round()).toEqual(["p01 v p04 > p04", "p02 v p03"]);
  });

  it("taking the last result back does not draw a published knockout again", async () => {
    setUp(8, { status: "draft" });
    await T.publishToPlayers("e");
    await T.removeSignup("p05");
    await win("winners-0-1", "p04", "p05", "p04", "walkover");
    expect((await undoTieResult({ key: "winners-0-1", players: ["p04", "p05"], showed: "p04" })).ok).toBe(true);
    expect(await round()).toEqual(EIGHT);
  });

  it("somebody the Committee lets in goes in at the foot: the place that was a bye, and no other tie moves", async () => {
    setUp(7, { status: "draft" });
    await T.publishToPlayers("e");
    const before = await round();
    expect(before).toEqual(["p01 v Bye > p01", "p04 v p05", "p03 v p06", "p02 v p07"]);
    fake.add("Player", { id: "p00", eventId: "e", name: "zz p00", handicap: 0, seed: 0 });
    expect(await round()).toEqual(["p01 v p00", "p04 v p05", "p03 v p06", "p02 v p07"]);
    // The first result keeps him there.
    await win("winners-0-1", "p04", "p05", "p04");
    expect(JSON.parse(event().bracketDraw as string)).toEqual(["p01", "p02", "p03", "p04", "p05", "p06", "p07", "p00"]);
  });

  it("flights by index count a nine-hole 6.8 as 13.6 (H13 15)", async () => {
    setUp(4, { bracketMode: "flights" });
    const held: Record<string, Row> = { p01: { handicap: 10.1 }, p02: { handicap: 12.2 }, p03: { handicap: 6.8, handicapType: "9" }, p04: { handicap: 20.4 } };
    for (const p of fake.db.Player) Object.assign(p, held[p.id as string]);
    expect((await T.divideIntoFlights("handicap", [2, 2])).ok).toBe(true);
    expect([await round(0, 0), await round(0, 1)]).toEqual([["p01 v p02"], ["p03 v p04"]]);
  });

  it("three flights of 8, 6 and 5: a withdrawal in each, and every tie in all three stands", async () => {
    setUp(19, { bracketMode: "flights" });
    expect((await T.divideIntoFlights("handicap", [8, 6, 5])).ok).toBe(true);
    const all = async () => [await round(0, 0), await round(0, 1), await round(0, 2)];
    const drawn = [
      EIGHT,
      // 9 to 14, six of them: seeds 1 and 2 have the byes.
      ["p09 v Bye > p09", "p12 v p13", "p11 v p14", "p10 v Bye > p10"],
      // 15 to 19, five: one tie, 4 v 5.
      ["p15 v Bye > p15", "p18 v p19", "p17 v Bye > p17", "p16 v Bye > p16"],
    ];
    expect(await all()).toEqual(drawn);
    for (const p of ["p03", "p12", "p15"]) await T.removeSignup(p);
    expect(await all()).toEqual(drawn);
    // Even where the row itself is gone, his place is kept, so nobody is moved up into it.
    fake.db.Player = fake.db.Player.filter((p: Row) => p.id !== "p11");
    expect((await round(0, 1))[2]).toBe("p11 v p14");
  });

  it("two level for the last place: nothing is fixed until that is settled", async () => {
    medalThenFour();
    (fake.db.Scorecard[4] as Row).strokes = gross(74); // p05 level with p04
    await T.setRoundClosed("s0", true);
    expect((await state()).strokeStandings.filter((x) => x.rank === 4).map((x) => x.player.id), "the same card").toEqual(["p04", "p05"]);
    expect(event().bracketDraw).toBe("");
    // The play-off is lost by p04, and the club takes him out: p05 is in, and the draw is published.
    await T.removeSignup("p04");
    expect(await round()).toEqual(["p01 v p05", "p02 v p03"]);
    expect(event().bracketDraw).toBe(JSON.stringify(["p01", "p02", "p03", "p05"]));
  });
});

/**
 * THE QUALIFYING ROUND RE-OPENED AND CLOSED AGAIN (G1; Golf Product Lead, 13 Dec 2026). Neither press is a reason to draw: a
 * published draw is made again only when no tie has a result AND who qualified, or their order, has changed, a player who
 * has withdrawn being ranked on the card he returned. Eight in a medal, p01 71 to p08 78, the first four through, so by
 * hand p01 v p04 and p02 v p03.
 */
describe("the qualifying round re-opened and closed again asks the draw, and only a change in who went through draws it", () => {
  const FOUR = ["p01 v p04", "p02 v p03"];
  const AS_PUBLISHED = JSON.stringify(["p01", "p02", "p03", "p04"]);
  const STANDS = "The draw stands. zz p03 withdrew, so zz p02 has a walkover.";
  const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
  /** Published, p03 gone if he is to go, his walkover given if it is to be, and the round open again. */
  async function reopened(p03Goes: boolean, p01 = 71, given = false) {
    medalThenFour();
    (fake.db.Scorecard[0] as Row).strokes = gross(p01);
    expect(await T.setRoundClosed("s0", true), "CONTROL: the first close says nothing").toEqual({ ok: true });
    expect(event().bracketDraw).toBe(AS_PUBLISHED);
    if (p03Goes) await T.removeSignup("p03");
    if (given) await win("winners-0-1", "p02", "p03", "p02", "walkover");
    expect(await T.setRoundClosed("s0", false), "it is said only while nothing holds the draw").toEqual(given ? { ok: true } : { ok: true, said: OPENED });
    expect(await round(), "while it is open the players see the draw they were told").toEqual(given ? [FOUR[0], `${FOUR[1]} > p02`] : FOUR);
    for (const c of fake.db.Scorecard as Row[]) c.status = "certified";
  }
  const correct = async (n: number, g: number) => expect(await atTheDesk(P(n), g)).toMatchObject({ ok: true });
  const close = () => T.setRoundClosed("s0", true, true);

  it("a) p03 has withdrawn and no card is changed: the draw as published, and p02 has the walkover", async () => {
    await reopened(true);
    expect(await close()).toEqual({ ok: true, said: STANDS });
    expect(event().bracketDraw).toBe(AS_PUBLISHED);
    expect(await round()).toEqual(FOUR);
  });

  it("b) nobody has withdrawn and no card is changed: nothing moves and nothing is said", async () => {
    await reopened(false);
    expect(await close()).toEqual({ ok: true });
    expect(event().bracketDraw).toBe(AS_PUBLISHED);
  });

  it("c) p03 has withdrawn and p05's corrected card beats p04's: drawn again from the field as it stands", async () => {
    await reopened(true);
    await correct(5, 73);
    expect(await close()).toEqual({ ok: true, said: CHANGED });
    // 71, 72, 73, 74: p01, p02, p05, p04.
    expect(event().bracketDraw).toBe(JSON.stringify(["p01", "p02", "p05", "p04"]));
    expect(await round()).toEqual(["p01 v p04", "p02 v p05"]);
  });

  it("d) the same with p03's walkover recorded: the draw is kept, the card is saved, and the screen says why", async () => {
    await reopened(true, 71, true);
    await correct(5, 73);
    expect(await close()).toEqual({ ok: true, said: "Who qualified has changed, but the draw is kept because a tie has a result." });
    expect(event().bracketDraw).toBe(AS_PUBLISHED);
    expect((await state()).strokeStandings.find((x) => x.player.id === "p05")!.rank, "73, third of those left").toBe(3);
  });

  it("e) p02's card corrected by a stroke, the order as it was: the draw stands", async () => {
    await reopened(true, 69);
    // 69, 71 for his 72, then 74: p01, p02, p04, with p03's 73 between.
    await correct(2, 71);
    expect(await close()).toEqual({ ok: true, said: STANDS });
    expect(await round()).toEqual(FOUR);
  });

  it("a walkover taken back while the round is open does not take the published draw down, and is not given again until it is closed", async () => {
    await reopened(true, 71, true);
    expect((await undoTieResult({ key: "winners-0-1", players: ["p02", "p03"], showed: "p02" })).ok).toBe(true);
    expect(event().bracketDraw).toBe(AS_PUBLISHED);
    expect(await T.recordTieResult({ key: "winners-0-1", players: ["p02", "p03"], winnerId: "p02", how: "walkover", showed: "" })).toEqual({
      ok: false,
      error: "Round 1 is open again, so this draw may still change. Close Round 1 first, then record the result.",
    });
    expect(await close()).toEqual({ ok: true, said: STANDS });
    await win("winners-0-1", "p02", "p03", "p02", "walkover");
  });

  it("the qualifying line moved while the round is open, and moved back: nothing is drawn until the close asks", async () => {
    await reopened(true);
    expect((await T.openCorrection("rounds", "zz the line was typed wrongly")).ok).toBe(true);
    for (const n of [5, 4]) {
      expect((await T.setQualifyMode("overall", n)).ok).toBe(true);
      expect(event().bracketDraw).toBe(AS_PUBLISHED);
    }
    expect(await close()).toEqual({ ok: true, said: STANDS });
  });

  // Not published to the players, so its draw is not theirs yet, though the round is closed.
  it("CONTROL: never published, a result taken back still opens the draw again", async () => {
    medalThenFour({ status: "draft" });
    s0Closed();
    await win("winners-0-0", "p01", "p04", "p04");
    expect((await undoTieResult({ key: "winners-0-0", players: ["p01", "p04"], showed: "p04" })).ok).toBe(true);
    expect(event().bracketDraw).toBe("");
  });
});

/**
 * A QUALIFIER DISQUALIFIED AFTER THE DRAW IS OUT (G1 addendum; Golf Product Lead, 13 Dec 2026). Eight in a medal, 71 to 78,
 * the first four through: p01 v p04, p02 v p03. p03 goes. By hand: for his medal card he has no score in it (Rule 1.3c), so
 * p01 71, p02 72, p04 74 and p05 75 are the four, and the sheet is 1 v 4, 2 v 3: p01 v p05, p02 v p04. For anything else he
 * qualified, and p02 has a walkover (Rule 3.2a(3)). Closing the round again is the press that says which.
 */
describe("a qualifier disqualified after the draw is published: his going moves nobody, and closing the round again brings the next in", () => {
  const FOUR = ["p01 v p04", "p02 v p03"];
  const AS_PUBLISHED = JSON.stringify(["p01", "p02", "p03", "p04"]);
  const ADVICE = (comesIn: string) =>
    "zz p03 is still in the draw, and the draw has not changed. If he was disqualified for his card in Round 1, reopen Round 1 " +
    `and close it again: ${comesIn}. If it was for anything else, leave it: zz p02 has a walkover.`;
  async function published() {
    medalThenFour();
    expect(await T.setRoundClosed("s0", true)).toEqual({ ok: true });
    expect(event().bracketDraw).toBe(AS_PUBLISHED);
  }
  const ruledOut = async (id = "p03") => {
    const r = await disqualifyPlayer(id, "zz signed for a wrong score");
    if (!r.ok) throw new Error(r.error);
    return r.inDraw;
  };
  const closeAgain = async () => {
    expect(await T.setRoundClosed("s0", false)).toMatchObject({ ok: true });
    return T.setRoundClosed("s0", true);
  };

  it("G1-f: the draw stands as published, both answers are said with the round to re-open, and an unrelated card moves nobody", async () => {
    await published();
    expect(await ruledOut()).toEqual({ playerId: "p03", said: ADVICE("zz p05 comes in and the draw is made again"), round: { stageId: "s0", name: "Round 1", open: false } });
    expect(event().bracketDraw).toBe(AS_PUBLISHED);
    for (const c of fake.db.Scorecard as Row[]) c.status = "certified";
    expect(await atTheDesk("p07", 76)).toMatchObject({ ok: true });
    expect(event().bracketDraw).toBe(AS_PUBLISHED);
    expect(await round()).toEqual(FOUR);
  });

  it("on a completed tournament nothing is offered: its round cannot be re-opened until the results are", async () => {
    await published();
    expect(await ruledOut()).toBeTruthy();
    expect(await disqualifiedInDraw("e")).toHaveLength(1);
    event().status = "completed";
    expect(await disqualifiedInDraw("e")).toEqual([]);
    expect(await T.setRoundClosed("s0", false), "CONTROL: the press it would have drawn is refused").toMatchObject({ ok: false });
  });

  it("G1-g: re-opened and closed with no card changed, p05 is in for him", async () => {
    await published();
    await ruledOut();
    expect(await T.setRoundClosed("s0", false)).toEqual({ ok: true, said: OPENED });
    expect(await round(), "while it is open the players see the draw they were told").toEqual(FOUR);
    expect(await disqualifiedInDraw("e")).toEqual([
      { playerId: "p03", said: "zz p03 is still in the draw. Round 1 is open: when you close it, zz p05 comes in and the draw is made again.", round: { stageId: "s0", name: "Round 1", open: true } },
    ]);
    expect(await T.setRoundClosed("s0", true)).toEqual({ ok: true, said: "The draw has changed: zz p05 is in for zz p03. Look at the Bracket and tell the players." });
    expect(event().bracketDraw).toBe(JSON.stringify(["p01", "p02", "p04", "p05"]));
    expect(await round()).toEqual(["p01 v p05", "p02 v p04"]);
    expect(await disqualifiedInDraw("e"), "nothing is left to say").toEqual([]);
    expect(await closeAgain(), "and closing once more moves nobody").toEqual({ ok: true });
  });

  it("G1-g, with a tie decided: the draw is kept, and the Committee has a walkover to record", async () => {
    await published();
    await win("winners-0-0", "p01", "p04", "p01");
    expect(await ruledOut()).toEqual({
      playerId: "p03", round: null,
      said: "zz p03 is still in the draw. A tie has been played, so the draw stands and zz p02 has a walkover. Record it on the Bracket.",
    });
    expect(await closeAgain()).toEqual({
      ok: true,
      said: "Who qualified has changed, but the draw is kept because a tie has a result. zz p03 was disqualified, so zz p02 has a walkover.",
    });
    expect(await round()).toEqual(["p01 v p04 > p01", "p02 v p03"]);
  });

  it("p05 and p06 level on 75 for the place: no name is given, and the close says the draw waits", async () => {
    await published();
    (fake.db.Scorecard[5] as Row).strokes = gross(75);
    expect((await ruledOut())?.said).toBe(ADVICE("the next qualifier comes in and the draw is made again"));
    expect(await closeAgain()).toEqual({ ok: true, said: "Players are level for the last qualifying place, so the draw waits until that is settled." });
    expect(event().bracketDraw).toBe("");
  });

  it("with nobody left to come in, he is out of it and the first seed has the bye", async () => {
    await published();
    for (const n of [5, 6, 7, 8]) (fake.db.Player.find((p) => p.id === P(n)) as Row).status = "withdrawn";
    expect((await ruledOut())?.said).toBe(ADVICE("the draw is made again without him"));
    expect(await closeAgain()).toEqual({ ok: true, said: "The draw has changed: zz p03 is out of it. Look at the Bracket and tell the players." });
    expect(event().bracketDraw).toBe(JSON.stringify(["p01", "p02", "p04"]));
  });

  it("p02 has withdrawn as well: their tie is nobody's walkover, and two come in for the two", async () => {
    await published();
    await T.removeSignup("p02");
    expect((await ruledOut())?.said).toBe(
      "zz p03 is still in the draw, and the draw has not changed. If he was disqualified for his card in Round 1, reopen Round 1 and close it " +
        "again: zz p05 and zz p06 come in and the draw is made again. If it was for anything else, leave it: his tie is the Committee's to decide.",
    );
    expect((await closeAgain()).said).toBe("The draw has changed: zz p05 and zz p06 are in for zz p02 and zz p03. Look at the Bracket and tell the players.");
  });

  it("CONTROL: not one of those who qualified, or reinstated, and there is nothing to say and nobody moves", async () => {
    await published();
    expect(await ruledOut("p07")).toBeUndefined();
    await ruledOut();
    expect(await reinstatePlayer("p03")).toEqual({ ok: true });
    expect(await disqualifiedInDraw("e")).toEqual([]);
    expect(await closeAgain()).toEqual({ ok: true });
    expect(await round()).toEqual(FOUR);
  });
});

/**
 * A CARD SAVED IN A ROUND ALREADY CLOSED (QA gate 1 on #1770, Q1, 12 Dec 2026). The draw is asked again, and who has
 * left the field since it was published is not a change in who qualified. Eight in a medal, 71 to 78, the first four
 * through: by hand p01 v p04 and p02 v p03.
 */
describe("a card saved after the round is closed draws again only where it changes who goes through", () => {
  const FOUR = ["p01 v p04", "p02 v p03"];
  async function closed(ev: Row = {}) {
    medalThenFour(ev);
    expect(await T.setRoundClosed("s0", true)).toEqual({ ok: true });
    // Re-opened to be corrected: an approved card takes no correction.
    for (const c of fake.db.Scorecard as Row[]) c.status = "certified";
  }
  const save = async (n: number, g: number) => expect(await atTheDesk(P(n), g)).toMatchObject({ ok: true });

  it("CONTROL: without the desk's yes a certified card is not changed, and the draw is not asked again", async () => {
    await closed();
    expect(await T.saveScorecard("s0", "p08", JSON.parse(gross(69)))).toMatchObject({ ok: false, refused: CERTIFIED_CARD_REFUSAL_STAFF });
    expect(await round()).toEqual(FOUR);
  });

  it.each([["a stroke better, still last", 77], ["the same card again", 78]])("p03 has withdrawn and p08's card is saved, %s: nobody moves", async (_, g) => {
    await closed();
    await T.removeSignup("p03");
    await save(8, g);
    expect(await round(), "p02 keeps his walkover").toEqual(FOUR);
    expect(event().bracketDraw).toBe(JSON.stringify(["p01", "p02", "p03", "p04"]));
  });

  it("p01 has been disqualified, and p02 has withdrawn as well: nobody moves", async () => {
    await closed();
    await disqualifyPlayer("p01", "zz late");
    await save(8, 77);
    expect(await round()).toEqual(FOUR);
    await T.removeSignup("p02");
    await save(8, 76);
    expect(await round()).toEqual(FOUR);
  });

  it("nobody has gone: nobody moves, and nobody moves where a walkover has been recorded", async () => {
    await closed();
    await save(8, 77);
    expect(await round()).toEqual(FOUR);
    await T.removeSignup("p03");
    await win("winners-0-1", "p02", "p03", "p02", "walkover");
    await save(8, 69);
    expect(await round()).toEqual(["p01 v p04", "p02 v p03 > p02"]);
  });

  it("p03 has withdrawn and a correction brings p08 in: drawn again from the field as it stands", async () => {
    await closed();
    await T.removeSignup("p03");
    await save(8, 69);
    // 69, 71, 72, 74: p08, p01, p02, p04.
    expect(await round()).toEqual(["p08 v p04", "p01 v p02"]);
    await save(7, 76);
    expect(await round(), "and that draw stands in its turn").toEqual(["p08 v p04", "p01 v p02"]);
  });

  it("the same four in another order is another draw, whoever has gone", async () => {
    await closed();
    await save(2, 70);
    // 70, 71, 73, 74: p02, p01, p03, p04.
    expect(await round()).toEqual(["p02 v p04", "p01 v p03"]);
    await T.removeSignup("p03");
    await save(1, 69);
    // 69, 70, 74, 75: p01, p02, p04, p05.
    expect(await round()).toEqual(["p01 v p05", "p02 v p04"]);
  });

  it("a qualifier's card made worse puts him behind p05, with p03 gone", async () => {
    await closed();
    await T.removeSignup("p03");
    await save(4, 76);
    // 71, 72, 75, 76: p01, p02, p05, p04.
    expect(await round()).toEqual(["p01 v p04", "p02 v p05"]);
  });

  it("the withdrawn player's own card: his place in the order moves nobody, and losing his place brings p05 in", async () => {
    await closed();
    await T.removeSignup("p03");
    await save(3, 70);
    expect(await round(), "he would have been first; the other three are where they were").toEqual(FOUR);
    await save(3, 80);
    // He never qualified: 71, 72, 74, 75.
    expect(await round()).toEqual(["p01 v p05", "p02 v p04"]);
  });

  it("level for the last place: nobody is drawn until it is settled, and with p03 gone there is room for both", async () => {
    await closed();
    await save(5, 74);
    expect(event().bracketDraw, "p04 and p05 level for one place").toBe("");
    await save(5, 75);
    expect(await round()).toEqual(FOUR);
    expect(event().bracketDraw).not.toBe("");
    await T.removeSignup("p03");
    await save(5, 74);
    expect(await round()).toEqual(["p01 v p05", "p02 v p04"]);
  });

  it("a score in dispute has changed nobody's: another card saved meanwhile moves nobody, nor does settling it", async () => {
    await closed();
    expect((await T.disputeScorecard("s0", "p04")).ok).toBe(true);
    await save(8, 77);
    expect(await round()).toEqual(FOUR);
    await save(4, 74);
    expect(await round()).toEqual(FOUR);
  });

  it("a plate, the same: both draws stand, and both are drawn again when p08 comes in", async () => {
    await closed({ bracketMode: "plate" });
    const plate = ["Loser of zz p01 v zz p04 v Loser of zz p02 v zz p03"];
    expect([await round(0, 0), await round(0, 1)]).toEqual([FOUR, plate]);
    await T.removeSignup("p03");
    await save(8, 77);
    expect([await round(0, 0), await round(0, 1)]).toEqual([FOUR, plate]);
    await save(8, 69);
    expect(await round(0, 1)).toEqual(["Loser of zz p08 v zz p04 v Loser of zz p01 v zz p02"]);
  });

  it("the first two of each flight: a withdrawal in one flight, and only a change in who qualified draws again", async () => {
    medalThenFour({ qualifyMode: "perFlight", qualifyPerGroup: 2 });
    for (const g of [1, 2]) fake.add("Group", { id: `g${g}`, eventId: "e", name: `${g}`, position: g });
    (fake.db.Player as Row[]).forEach((p, i) => (p.groupId = i < 4 ? "g1" : "g2"));
    expect(await T.setRoundClosed("s0", true)).toEqual({ ok: true });
    for (const c of fake.db.Scorecard as Row[]) c.status = "certified";
    // p01 and p02 from the first flight, p05 and p06 from the second.
    const drawn = ["p01 v p06", "p02 v p05"];
    expect(await round()).toEqual(drawn);
    await T.removeSignup("p02");
    await save(8, 77);
    expect(await round(), "p03, next in his flight, is not brought in").toEqual(drawn);
    await save(7, 70);
    // 70 and 75 from the second flight; 71 and, with p02 gone, 73 from the first: p07, p01, p03, p05.
    expect(await round()).toEqual(["p07 v p05", "p01 v p03"]);
  });

  it("after a round robin: a margin corrected moves nobody once p02 has withdrawn", async () => {
    setUp(4, { qualifyMode: "overall", qualifyOverall: 2 }, [{ type: "Round Robin", format: "Match Play" }, KNOCKOUT]);
    fake.add("Group", { id: "g1", eventId: "e", name: "A", position: 1 });
    for (const p of fake.db.Player as Row[]) p.groupId = "g1";
    // The better number wins each of the six, so p01 has three wins, p02 two, p03 one.
    const won = (by: number) => Array.from({ length: 18 }, (_, i) => (i < by ? "A" as const : "H" as const));
    const pairs = [["p01", "p02"], ["p01", "p03"], ["p01", "p04"], ["p02", "p03"], ["p02", "p04"], ["p03", "p04"]];
    pairs.forEach(([a, b], i) => fake.add("Match", { id: `m${i}`, eventId: "e", stageId: "s0", groupId: "g1", round: 1, playerAId: a, playerBId: b, holes: JSON.stringify(won(2)), scoreStatus: "confirmed" }));
    expect(await T.setRoundClosed("s0", true)).toEqual({ ok: true });
    expect(await round()).toEqual(["p01 v p02"]);
    await T.removeSignup("p02");
    (fake.db.Match as Row[])[5].scoreStatus = "pending";
    expect(await T.saveMatchHoles("m5", won(1)), "taken, and the draw was asked and has no words").toEqual({ ok: true, writeNo: expect.any(Number), said: "" });
    expect(await round(), "p03 is not brought in").toEqual(["p01 v p02"]);
  });
});

describe("K3: a plate's places are fixed by the draw sheet", () => {
  it("a place waits by name, its tie cannot be played, and recording results fills places without moving anybody", async () => {
    setUp(8, { bracketMode: "plate" });
    const A = "Loser of zz p01 v zz p08", B = "Loser of zz p04 v zz p05", C = "Loser of zz p03 v zz p06", D = "Loser of zz p02 v zz p07";
    expect(await round(0, 1)).toEqual([`${A} v ${D}`, `${B} v ${C}`]);
    await win("winners-0-2", "p03", "p06", "p03");
    await win("winners-0-3", "p02", "p07", "p02");
    expect(await round(0, 1)).toEqual([`${A} v p07`, `${B} v p06`]);
    const early = await T.recordTieResult({ key: "consolation-0-0", players: ["p07", "p06"], winnerId: "p07", how: "played", margin: "6&5", showed: "" });
    expect(early.ok, "nobody's tie: p06 and p07 are in different halves").toBe(false);
    await win("winners-0-0", "p01", "p08", "p01");
    expect(await round(0, 1)).toEqual(["p08 v p07", `${B} v p06`]);
    await win("consolation-0-0", "p08", "p07", "p07", "played", "6&5");
    await win("winners-0-1", "p04", "p05", "p04");
    expect(await round(0, 1), "the result stands").toEqual(["p08 v p07 > p07", "p05 v p06"]);
  });

  it("a plate bye reads as a bye: thirteen send five, three of them past the first round", async () => {
    setUp(13, { bracketMode: "plate" });
    const losers = [["winners-0-1", "p08", "p09"], ["winners-0-2", "p04", "p13"], ["winners-0-3", "p05", "p12"], ["winners-0-5", "p07", "p10"], ["winners-0-7", "p06", "p11"]] as const;
    expect((await round(0, 1)).map((t) => t.endsWith("v Bye"))).toEqual([true, false, true, true]);
    expect((await round(1, 1))[0]).toBe("Loser of zz p08 v zz p09 v TBD");
    for (const [k, a, b] of losers) await win(k, a, b, a);
    // Seeds in the sheet's order: 9, 13, 12, 10, 11. A sheet of eight: 1 v bye, 4 v 5, 3 v bye, 2 v bye.
    expect(await round(0, 1)).toEqual(["p09 v Bye > p09", "p10 v p11", "p12 v Bye > p12", "p13 v Bye > p13"]);
  });
});

describe("K1: nobody is champion, placed or in the season while the knockout is being played", () => {
  const notYet = async () => {
    expect(await places()).toEqual([]);
    expect((await finishOrderFor("e"))!.finishers).toEqual([]);
  };
  it("after a medal: the report, the places and the season name nobody until the Final is in", async () => {
    medalThenFour();
    s0Closed();
    await notYet();
    await win("winners-0-0", "p01", "p04", "p04");
    await notYet();
    const r = (await eventReport("e")) as unknown as Row;
    expect([r.first, r.story, r.lead]).toEqual([null, [], []]);
    await win("winners-0-1", "p02", "p03", "p03");
    await win("winners-1-0", "p04", "p03", "p03");
    expect(await places()).toEqual(["p03:1", "p04:2", "p01:3", "p02:3"]);
  });

  it("after a round robin, the same", async () => {
    setUp(4, { qualifyMode: "overall", qualifyOverall: 4 }, [{ type: "Round Robin", format: "Match Play" }, KNOCKOUT]);
    fake.add("Group", { id: "g1", eventId: "e", name: "A", position: 1 });
    fake.add("Match", { eventId: "e", stageId: "s0", groupId: "g1", round: 1, playerAId: "p01", playerBId: "p02", holes: JSON.stringify(Array.from({ length: 18 }, (_, i) => (i < 2 ? "A" : "H"))), scoreStatus: "confirmed" });
    await notYet();
  });

  it("Complete asks, and says what completing gives", async () => {
    medalThenFour();
    await T.setRoundClosed("s0", true);
    await win("winners-0-0", "p01", "p04", "p04");
    const asks = tournamentStatus((await tournamentFactsFor("e", "2026-06-07"))!).refusals;
    expect(asks.complete, "asked, not refused").toBeNull();
    const r = await T.setEventStatus("e", "completed");
    expect(r).toMatchObject({
      ok: false,
      needsUnplayedConfirm: true,
      error: "The knockout is not finished: its Final has no result. Completing now names no champion and gives nobody a place.",
    });
    expect((await T.setEventStatus("e", "completed", true, r.error)).ok).toBe(true);
    // Completed on the day this runs; read as completed once the rule had begun, whatever day that is.
    event().completedAt = KNOCKOUT_PLACES_FROM_THE_DRAW_FROM;
    await notYet();
    expect((await championSuggestions("o"))[0].suggestion).toMatchObject({ ok: false, reason: "no-results" });
  });

  it("a knockout abandoned with no tie played is decided on the rounds before it", async () => {
    medalThenFour({ status: "completed", completedAt: new Date("2026-12-20T00:00:00Z") });
    expect((await places()).slice(0, 2)).toEqual(["p01:1", "p02:2"]);
  });

  it("the day it changed: completed before it keeps what was published, completed on it reads the draw", async () => {
    medalThenFour();
    s0Closed();
    await win("winners-0-0", "p01", "p04", "p04");
    event().status = "completed";
    event().completedAt = new Date(KNOCKOUT_PLACES_FROM_THE_DRAW_FROM.getTime() - 1);
    expect((await places()).slice(0, 2), "published on the medal").toEqual(["p01:1", "p02:2"]);
    event().completedAt = KNOCKOUT_PLACES_FROM_THE_DRAW_FROM;
    expect(await places()).toEqual([]);
  });
});

describe("K4: a disqualified player holds no place in a knockout", () => {
  const playAll = async () => {
    await win("winners-0-0", "p01", "p04", "p01");
    await win("winners-0-1", "p02", "p03", "p02");
  };
  it("his open tie is a walkover, said and not given, and he has no place at the end", async () => {
    setUp(4);
    await playAll();
    expect(await disqualifyPlayer("p02", "zz late")).toEqual({
      ok: true,
      said: "zz p02's tie with zz p01 is a walkover. Record it on the Bracket: zz p01 goes through.",
    });
    expect((await state()).brackets.winners.champion, "the app gives nobody a tie").toBeNull();
    await win("winners-1-0", "p01", "p02", "p01", "walkover");
    expect(await places(), "second is nobody's, and nobody moves up into it").toEqual(["p01:1", "p04:3", "p03:3"]);
  });

  it("the published draw stands when he goes before a ball is struck", async () => {
    setUp(8);
    await disqualifyPlayer("p05", "zz late");
    expect(await round()).toEqual(EIGHT);
  });

  it("a title he won is the Committee's to give: no champion anywhere, and the runner-up is second", async () => {
    setUp(4);
    await playAll();
    await win("winners-1-0", "p01", "p02", "p01");
    expect(await disqualifyPlayer("p01", "zz handicap")).toEqual({ ok: true, said: "zz p01 had won the Final. The title is the Committee's to give." });
    const s = await state();
    expect([s.brackets.winners.champion, s.brackets.winners.titleVacant]).toEqual([null, true]);
    expect(await places()).toEqual(["p02:2", "p04:3", "p03:3"]);
    expect(myTie(bracketDraws(s.brackets), "p01")).toBeNull();
    const r = (await eventReport("e")) as unknown as Row;
    expect([r.first, r.story]).toEqual([null, []]);
    // The Final has been played, so the knockout is over all the same.
    expect(tournamentStatus((await tournamentFactsFor("e", "2026-06-07"))!).step).toBe("play-over");
    event().status = "completed";
    event().completedAt = new Date("2026-12-20T00:00:00Z");
    // The honours board has the press for it: whoever holds a place, the runner-up first.
    expect((await championSuggestions("o"))[0].suggestion).toMatchObject({ ok: false, reason: "vacant", choices: [{ playerId: "p02" }, { playerId: "p04" }, { playerId: "p03" }] });
    fake.add("HonoursEntry", { organizationId: "o", eventId: "e", eventName: "zz", playerId: "p02", championName: "zz p02", note: "Named by the committee", confirmedAt: new Date("2026-12-20T01:00:00Z"), confirmedBy: "zz", year: 2026, dates: "" });
    const given = (await eventReport("e"))!;
    expect([given.first?.names, given.story]).toEqual([["zz p02"], ["zz p02 won."]]);
    expect(given.lead[0].lines.map((l) => [l.place, l.names.join(), l.figure, l.how])).toEqual([["Champion", "zz p02", "", "Named by the committee"], ["Semi-finalists", "zz p04,zz p03", "", ""]]);
    fake.db.HonoursEntry = [];
    // Published before the day it changed, it stays published.
    event().completedAt = new Date("2026-12-11T00:00:00Z");
    expect((await places())[0]).toBe("p01:1");
    expect((await state()).brackets.winners.champion?.playerId).toBe("p01");
  });
});

describe("K5: the arrangement is not changed once a result is in", () => {
  it.each(["split", "plate", "flights"])("one bracket to %s: refused with a result, done without", async (mode) => {
    setUp(8, { status: "draft" });
    await win("winners-0-0", "p01", "p08", "p01", "played", "7&6");
    expect(await T.setBracketMode(mode)).toEqual({ ok: false, error: "This knockout has results. Clear them before changing how the field is divided." });
    expect(event().bracketMode).toBe("single");
    await undoTieResult({ key: "winners-0-0", players: ["p01", "p08"], showed: "p01" });
    expect((await T.setBracketMode(mode)).ok).toBe(true);
  });

  it("refused under an open correction too", async () => {
    setUp(8);
    await win("winners-0-0", "p01", "p08", "p01");
    await T.openCorrection("rounds", "zz wrong arrangement");
    expect((await T.setBracketMode("split")).ok).toBe(false);
  });
});

describe("K6: a player knocked into the plate is told his plate tie", () => {
  it("whom he plays next first, and how he came to be there", async () => {
    setUp(8, { bracketMode: "plate" });
    await win("winners-0-0", "p01", "p08", "p01");
    const own = async (id: string) =>
      myTie(bracketDraws((await state()).brackets), id, Object.fromEntries(fake.db.BracketWinner.map((w: Row) => [w.key, w.result])) as Record<string, string>)!;
    const waiting = await own("p08");
    expect([waiting.state, myTieLine(waiting)]).toEqual(["to-play", "Semi-final (Plate) v the loser of zz p02 v zz p07"]);
    await win("winners-0-3", "p02", "p07", "p02");
    const t = await own("p08");
    expect([t.state, t.opponentId, myTieLine(t)]).toEqual(["to-play", "p07", "Semi-final (Plate) v zz p07"]);
    expect(t.intoThePlate).toBe("You lost to zz p01 3&2 in the quarter-final of the main draw, so you play in the plate.");
    expect((await own("p01")).intoThePlate).toBeUndefined();
    // Knocked out later than the first round, he is out, and no plate is spoken of.
    await win("winners-0-1", "p04", "p05", "p04");
    await win("winners-1-0", "p01", "p04", "p04");
    expect(myTieLine(await own("p01"))).toBe("Out in the semi-final (Main draw) · lost to zz p04 3&2");
  });
});
