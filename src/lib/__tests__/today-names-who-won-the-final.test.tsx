import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { STANDINGS_HELD } from "@/lib/tournament-settings";
import { halved, NOT_PLAYED, won } from "./cut-fixture";
import { drawnWords } from "./drawn-words";
import { seed } from "./medal-fixture";

/**
 * TODAY NAMES WHO WON THE FINAL (14 Dec 2026). The line at the top of a player's Today said the winner of the final was first,
 * and the Leaders list under it had the man he beat first: the list read the rounds' own table. The page itself is drawn here.
 *
 * BY HAND. The round robin of a1 to a4 leaves a4, a3, a2, a1 on three wins, two, one and none, and a3 beats a4 in the final.
 * The medal (`medal-fixture.ts`, net) leaves b1 66, b2 and a1 68; b2 beats b1.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const at = vi.hoisted(() => ({ email: "" }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirected to ${to}`); }, useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/me", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
// `next/font/local` exists inside a Next build only.
vi.mock("@/components/scoreboard-face", () => ({}));
vi.mock("@/lib/page-helpers", () => ({ requirePlayerViewer: async () => ({ eventId: "e", email: at.email, role: "player", viewRole: "player", guest: null }), guestIsWaiting: () => false }));
// What else is on the page, none of it about who is first. The alerts button is a component that waits, which a plain drawing cannot.
vi.mock("@/components/PushToggle", () => ({ PushToggle: () => null }));
vi.mock("@/lib/services/availability", async (orig) => ({ ...(await orig<object>()), availabilityFor: async () => ({ playerId: "", next: null, future: [], past: [], captainOf: [], asksPlayer: false }) }));
vi.mock("@/lib/services/announcements", async (orig) => ({ ...(await orig<object>()), announcementsFor: async () => [] }));
vi.mock("@/lib/services/club-events", async (orig) => ({ ...(await orig<object>()), clubEventsFor: async () => [] }));
vi.mock("@/lib/services/club-calendar", async (orig) => ({ ...(await orig<object>()), clubCommitmentsFor: async () => [] }));
vi.mock("@/lib/services/pairing", async (orig) => ({ ...(await orig<object>()), playWithFor: async () => null }));
vi.mock("@/lib/services/round-card", async (orig) => ({ ...(await orig<object>()), roundCardFor: async () => ({ known: false, card: { pars: [], yards: [], strokeIndex: [] } }) }));
vi.mock("@/lib/services/organization", async (orig) => ({ ...(await orig<object>()), golfTermsForEvent: async () => ({ organizer: "organizer" }), formattingForEvent: async () => ({ locale: "en-US", currency: "USD" }) }));

const { default: Today } = await import("@/app/(player)/me/page");
const { meFor } = await import("@/lib/services/me");
const { loadEventState } = await import("@/lib/services/tournament");

const FINAL = { type: "Single Match Stage", format: "Match Play", scoringBasis: "net", singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) };
const DAY = new Date("2026-12-12T18:00:00Z");
function event(first: "singles" | "medal", winner: string, loser: string, row: object = {}) {
  seed(fake, { event: { format: "match" }, ...(first === "singles" ? { stage: { type: "Round Robin", format: "Match Play" } } : {}) });
  if (first === "singles") fake.db.Scorecard = [];
  fake.add("Stage", { id: "s1", eventId: "e", position: 1, holes: 18, handicapAllowance: 100, closedAt: DAY, ...FINAL });
  const match = (stageId: string, playerAId: string, playerBId: string, round: number, more: object = {}) =>
    fake.add("Match", { eventId: "e", stageId, groupId: "A", round, playerAId, playerBId, holes: won("A"), scoreStatus: "approved", ...more });
  if (first === "singles") ["a4", "a3", "a2", "a1"].forEach((a, i, all) => all.slice(i + 1).forEach((b, j) => match("s0", a, b, i + j + 1)));
  match("s1", winner, loser, 1, row);
}
/** The Leaders list as a screen reader says it: "1 you", "2 A4". */
async function page(who: string): Promise<string> {
  at.email = `${who}@example.invalid`;
  return renderToStaticMarkup(await Today()).split('aria-label="Leaders"')[1]?.split("</ol>")[0] ?? "";
}
async function leaders(who: string): Promise<string[]> {
  return (await page(who)).split("Position ").slice(1).map((row) => row.split(",", 2).join(""));
}

beforeEach(() => {
  fake.db.Match = [];
});

describe("the Leaders list on a player's Today", () => {
  it("has the winner of the final first and the player he beat second", async () => {
    event("singles", "a3", "a4");
    expect((await leaders("a3")).slice(0, 3)).toEqual(["1 you", "2 A4", "3 A2"]);
    expect((await leaders("a4")).slice(0, 3)).toEqual(["1 A3", "2 you", "3 A2"]);
    event("medal", "b2", "b1");
    expect((await leaders("b2")).slice(0, 3)).toEqual(["1 you", "2 B1", "3 A1"]);
  });

  it("and where the final was given up before a hole was played", async () => {
    event("singles", "a3", "a4", { holes: NOT_PLAYED, forfeitedBy: "a4" });
    expect((await leaders("a3")).slice(0, 2)).toEqual(["1 you", "2 A4"]);
  });

  it("numbers nobody while the final is still to be won, in the order the rounds left", async () => {
    event("singles", "a4", "a3", { holes: NOT_PLAYED, scoreStatus: "pending" });
    const drawn = await page("a3");
    expect(drawn).not.toContain("Position ");
    expect(drawn.split("Not ranked, ").slice(1, 4).map((row) => row.split(",")[0])).toEqual(["A4", "you", "A2"]);
  });

  it("CONTROL: the leader of the round robin who wins his final is first", async () => {
    event("singles", "a4", "a3");
    expect((await leaders("a3")).slice(0, 2)).toEqual(["1 A4", "2 you"]);
  });
});

/**
 * A FINAL IN EACH FLIGHT (the QA Director, 14 Dec 2026). Whoever led the tournament lost the final of his flight, so nobody is
 * first in it, and the winner of a flight read a table of dashes. Today says the place he holds in his flight, and why there is
 * none overall: the Board's own sentence, and never how many cards are in, which his place no longer turns on.
 *
 * BY HAND. The medal, net: b1 66, b2 and a1 68, c1 and c2 71, b3 and b4 72 on the same card, a2 73, a3 74. A final is between two
 * players the committee chose, and it is their flight's where they stood first and second in it and not in the tournament.
 *   b2 off 12 strokes and not 14 is 70, so b1 and b2 are first and third in the tournament, and first and second in Flight B.
 *   a1 off 6 strokes and not 2 is 64, so a1 leads, then b1 66 and b2 68, who are second and third.
 * Ten holes won of the first ten is 10&8. A final given up before it starts is the other player's, by concession (Rule 3.2b).
 */
describe("the place in his flight on a player's Today", () => {
  type FlightFinal = [playerA: string, playerB: string, row?: object];
  const GIVEN_UP = { holes: NOT_PLAYED };
  const TO_PLAY = { holes: NOT_PLAYED, scoreStatus: "pending" };
  const A_PLACE_IN_A_FLIGHT = /(?:\d(?:st|nd|rd|th)|T\d+) in Flight/;
  const set = (model: string, id: string, more: object) => Object.assign(fake.db[model].find((r) => r.id === id)!, more);

  /** The medal, then a round for each final. `strokes`: a handicap that is not the fixture's own. */
  function flights(finals: FlightFinal[], strokes: Record<string, number> = {}) {
    seed(fake);
    thenFinals(finals);
    for (const [id, handicap] of Object.entries(strokes)) set("Player", id, { handicap });
  }
  function thenFinals(finals: FlightFinal[]) {
    finals.forEach(([a, b, row], i) => {
      const stageId = `s${i + 1}`;
      fake.add("Stage", { id: stageId, eventId: "e", position: i + 1, holes: 18, handicapAllowance: 100, closedAt: DAY, ...FINAL, singleMatchRule: JSON.stringify({ kind: "named", a, b }) });
      fake.add("Match", { eventId: "e", stageId, groupId: "A", round: 1, playerAId: a, playerBId: b, holes: won("A"), scoreStatus: "approved", ...row });
    });
  }
  const resultsFinal = () => set("Event", "e", { status: "completed", completedAt: new Date("2026-12-14T19:00:00Z") });
  /** No round closed yet, and c4's card still to come in. */
  const stillInPlay = () => {
    for (const stage of fake.db.Stage) Object.assign(stage, { closedAt: null });
    fake.db.Scorecard = fake.db.Scorecard.filter((c) => c.playerId !== "c4");
  };
  const today = async (who: string): Promise<string> => {
    at.email = `${who}@example.invalid`;
    return renderToStaticMarkup(await Today()).replaceAll("&amp;", "&");
  };
  /** The words of the line that opens his Board; "" where Today does not draw it. */
  const lineOn = (html: string): string => {
    const line = html
      .split("<a ")
      .map((link) => link.split("</a>")[0])
      .find((link) => link.includes('href="/me/board"') && link.includes('class="card elev-sm"'));
    return line ? drawnWords(`<a ${line}`) : "";
  };
  const ledAndLost = (who: string, flight: string) =>
    `zz ${who} led after the rounds and then lost the final of Flight ${flight}, so nobody is first in the tournament. The committee decides who has the title.`;

  it("the results are final and nobody is first: the winner of a flight, and the leader who lost his, read their place in it and why", async () => {
    flights([["a2", "a1"], ["b2", "b1"]], { b2: 12 });
    resultsFinal();
    const why = `${ledAndLost("b1", "B")} Flight A: zz a2 won the final 10&8, beating zz a1. Flight B: zz b2 won the final 10&8, beating zz b1.`;
    expect(lineOn(await today("b2"))).toBe(`1st in Flight B${why}`);
    expect(lineOn(await today("b1"))).toBe(`2nd in Flight B${why}`);
    expect(lineOn(await today("a2"))).toBe(`1st in Flight A${why}`);
  });

  it("one flight's final is won and another's is not: its winner's place will not change, and the two still to play have none", async () => {
    flights([["a2", "a1", { ...GIVEN_UP, forfeitedBy: "a1" }], ["b2", "b1", TO_PLAY]], { a1: 6 });
    stillInPlay();
    const winner = await today("a2");
    expect(lineOn(winner)).toBe(
      `1st in Flight A${ledAndLost("a1", "A")} Flight A: zz a2 won the final by concession, beating zz a1. Flight B: The final, zz b2 v zz b1, is still to be won. Nobody is first until it is over.`,
    );
    expect(winner, "CONTROL: a card is still to come in, and the Leaders under it say so").toContain("these standings will change");
    for (const who of ["b1", "b2"]) {
      const html = await today(who);
      expect(lineOn(html), `${who}: CONTROL, his line is drawn`).toContain("Not ranked yet");
      expect(html, who).not.toMatch(A_PLACE_IN_A_FLIGHT);
    }
  });

  it("CONTROL: the organizer keeps the standings, so no place in a flight and no reason is drawn", async () => {
    flights([["a2", "a1"], ["b2", "b1"]], { b2: 12 });
    resultsFinal();
    set("Event", "e", { leaderboardVisibility: "staff" });
    const html = await today("b2");
    expect(html, "his Today is drawn, and says who keeps them").toContain(STANDINGS_HELD.replaceAll("'", "&#x27;"));
    expect(lineOn(html)).toBe("");
    expect(html).not.toMatch(A_PLACE_IN_A_FLIGHT);
    expect(html).not.toContain("led after the rounds");
  });

  it("CONTROL: a player who has withdrawn is in no flight's table", async () => {
    flights([["a2", "a1"], ["b2", "b1"]], { b2: 12 });
    resultsFinal();
    expect(lineOn(await today("b3")), "level with b4 on 72, behind the two of the final").toMatch(/^T3 in Flight B/);
    set("Player", "b3", { status: "withdrawn" });
    const html = await today("b3");
    expect(html, "his Today is drawn, with the Leaders on it").toContain('aria-label="Leaders"');
    expect(lineOn(html)).toBe("");
    expect(html).not.toMatch(A_PLACE_IN_A_FLIGHT);
  });

  it("CONTROL: with a first place overall each keeps his number, and the line says how many cards are in as it did", async () => {
    // a1 is behind b1 in the tournament, so losing the final of Flight A takes nothing from b1. Seven are ahead of a2's 73.
    flights([["a2", "a1", { ...GIVEN_UP, forfeitedBy: "a1" }]]);
    stillInPlay();
    expect(lineOn(await today("b1"))).toMatch(/^1Your position overall1st in Flight B.*these standings will change\.$/);
    expect(lineOn(await today("a2"))).toMatch(/^8Your position overall1st in Flight A.*these standings will change\.$/);
  });

  it("CONTROL: nobody has played, so nobody has a place", async () => {
    flights([["a2", "a1", TO_PLAY], ["b2", "b1", TO_PLAY]]);
    stillInPlay();
    fake.db.Scorecard = [];
    const html = await today("b1");
    expect(html, "his Today is drawn, with an empty card").toContain("Nothing returned yet.");
    expect(lineOn(html)).toBe("");
    expect(html).not.toMatch(A_PLACE_IN_A_FLIGHT);
  });

  /**
   * A PLACE WITH NO HOLE ON A CARD (the QA Director's third gate, 14 Dec 2026). On a round of matches his standing holds no
   * place overall and no hole, so Today drew no line, and told the man who had won his flight "Not started".
   *
   * BY HAND. (a) The medal above with a1 off 6 strokes: he leads on 64 and loses the final of Flight A to a2, while Flight B's is
   * drawn and not begun. c1 and c2 are level on 71 and c1 has the better last nine, so he is first in Flight C, which has no final.
   * (b) No medal. Everybody in a flight meets once, a win two points and a halved match one to each.
   *   Flight A: a4 beats three, a3 two, a2 one and a1 none: 6, 4, 2 and 0.
   *   Flight B: b1 halves with b2 and beats b3 and b4; b2 beats b3 and loses to b4; b3 beats b4: 5, 3, 2 and 2.
   * So a4 leads on 6, then b1 on 5 and a3 on 4. Each final is between the first two of a flight who are not the first two of the
   * tournament: a3 beats a4, the leader, and b2 beats b1. Today shows the last round played, b1 and b2's, and a3 and a4 are not in it.
   */
  const ROUND_ROBINS: [winner: string, loser: string, holes?: string][] = [
    ["a4", "a3"], ["a4", "a2"], ["a4", "a1"], ["a3", "a2"], ["a3", "a1"], ["a2", "a1"],
    ["b1", "b2", halved], ["b1", "b3"], ["b1", "b4"], ["b2", "b3"], ["b4", "b2"], ["b3", "b4"],
  ];
  /** A round robin in Flights A and B, nobody in Flight C drawn, and then a final in each of the two. */
  function roundRobins() {
    seed(fake, { event: { format: "match" }, stage: { type: "Round Robin", format: "Match Play" } });
    fake.db.Scorecard = [];
    ROUND_ROBINS.forEach(([a, b, holes], i) =>
      fake.add("Match", { eventId: "e", stageId: "s0", groupId: a[0].toUpperCase(), round: i + 1, playerAId: a, playerBId: b, holes: holes ?? won("A"), scoreStatus: "approved" }),
    );
    thenFinals([["a3", "a4"], ["b2", "b1"]]);
  }
  /** What the page is given for him: his standing, and how many matches he has in the round it shows. */
  const given = async (who: string) => {
    const { standing, round } = await meFor((await loadEventState("e"))!, `${who}@example.invalid`);
    return { position: standing?.position, thru: standing?.thru, flightPlace: standing?.flightPlace, matches: round?.matches.length };
  };

  it("the board is on a round of matches: the winner of a flight, and the first in a flight without a final, read their place and why", async () => {
    flights([["a2", "a1"], ["b2", "b1", TO_PLAY]], { a1: 6 });
    for (const final of ["s1", "s2"]) set("Stage", final, { closedAt: null });
    expect(await given("a2")).toEqual({ position: "", thru: 0, flightPlace: "1st in Flight A", matches: 1 });
    expect(await given("c1")).toEqual({ position: "", thru: 0, flightPlace: "1st in Flight C", matches: 0 });
    const why = `${ledAndLost("a1", "A")} Flight A: zz a2 won the final 10&8, beating zz a1. Flight B: The final, zz b2 v zz b1, is still to be won. Nobody is first until it is over.`;
    for (const [who, flight] of [["a2", "A"], ["c1", "C"]]) {
      const html = await today(who);
      expect(lineOn(html), who).toBe(`1st in Flight ${flight}${why}`);
      for (const untrue of ["Not started", "0-0-0", "will change"]) expect(html, who).not.toContain(untrue);
    }
    for (const who of ["b1", "b2"]) {
      const html = await today(who);
      expect(html, `${who}: CONTROL, his Today is drawn, with the Leaders on it`).toContain('aria-label="Leaders"');
      expect(lineOn(html), who).toBe("");
      expect(html, who).not.toMatch(A_PLACE_IN_A_FLIGHT);
    }
  });

  it.each(["live", "final"])("flights decided by matches, the results %s: both winners, and the leader who lost his final, read their place in it and why", async (results) => {
    roundRobins();
    if (results === "final") resultsFinal();
    expect(await given("a3"), "no match of his is in the round shown").toEqual({ position: "", thru: 0, flightPlace: "1st in Flight A", matches: 0 });
    expect(await given("a4")).toEqual({ position: "", thru: 0, flightPlace: "2nd in Flight A", matches: 0 });
    expect(await given("b2")).toEqual({ position: "", thru: 0, flightPlace: "1st in Flight B", matches: 1 });
    const why = `${ledAndLost("a4", "A")} Flight A: zz a3 won the final 10&8, beating zz a4. Flight B: zz b2 won the final 10&8, beating zz b1.`;
    for (const [who, place] of [["a3", "1st in Flight A"], ["a4", "2nd in Flight A"], ["b2", "1st in Flight B"]]) {
      const html = await today(who);
      expect(lineOn(html), who).toBe(`${place}${why}`);
      expect(html, who).not.toContain("Not started");
    }
  });

  it("CONTROL: flights decided by matches and nobody has played, so nobody has a place, and one with no match is told he has not started", async () => {
    roundRobins();
    for (const stage of fake.db.Stage) Object.assign(stage, { closedAt: null });
    for (const match of fake.db.Match) Object.assign(match, TO_PLAY);
    expect(await given("c1")).toEqual({ position: "", thru: 0, flightPlace: "", matches: 0 });
    for (const who of ["a4", "b1", "c1"]) {
      const html = await today(who);
      expect(lineOn(html), who).toBe("");
      expect(html, who).not.toMatch(A_PLACE_IN_A_FLIGHT);
    }
    expect(await today("c1")).toContain("Your score appears once the first hole goes in.");
    expect(await today("c1")).toContain("Not started");
  });

  it("CONTROL: flights decided by matches and the organizer keeps the standings, so no place in a flight and no reason is drawn", async () => {
    roundRobins();
    expect(lineOn(await today("b2")), "before he keeps them").toMatch(/^1st in Flight B/);
    set("Event", "e", { leaderboardVisibility: "staff" });
    expect(await given("b2")).toEqual({ position: "", thru: 0, flightPlace: "", matches: 1 });
    for (const who of ["a3", "a4", "b2"]) {
      const html = await today(who);
      expect(html, `${who}: his Today is drawn`).toContain("Your card</span>");
      expect(lineOn(html), who).toBe("");
      expect(html, who).not.toMatch(A_PLACE_IN_A_FLIGHT);
      expect(html, who).not.toContain("led after the rounds");
    }
  });
});
