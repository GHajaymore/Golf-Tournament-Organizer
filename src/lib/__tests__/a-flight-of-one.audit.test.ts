import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A KNOCKOUT FLIGHT THAT HOLDS ONE PLAYER, ON REAL ROWS (the Golf Product Lead's ruling of 24 Dec 2026, section 6 of the third
 * sheet, rows FO-1 to FO-10, as corrected and added to by section 8 of the fourth: H18 to H22; the other harder cases, H1 to H16
 * and H23 on, are the Test Engineer's). Written before the cure, by somebody who does not build it.
 *
 * Dee is alone in her flight, so she has no match to play. The app never makes her the winner. The secretary moves her, or records
 * her as the flight's winner without a match. The other flights' places stand without hers, and hers is kept.
 *
 * PLACES ARE WORKED BY HAND: how many finished ahead of him, plus one. Every flight of four is won by its first seed over its
 * second, so in his own flight that is 1st, 2nd and two level on 3rd, and everybody in a flight above is ahead of him.
 *
 * `recordedAlready` writes the row the press is to write, so a place is asked whether or not the press is there; the presses
 * themselves are asked for by name (`press`), and a missing one is said to be missing.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-flight-of-one.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => {} }),
  useSearchParams: () => null,
}));
/** Places handed to one tournament's readers in place of its own (L1 alone); everywhere else the real ones are read. */
let placesGiven: { eventId: string; places: Array<{ playerId: string; name: string; rank: number }> } | null = null;
vi.mock("../services/finish-order", async (original) => {
  const real = await original<typeof import("../services/finish-order")>();
  const finishingPositions: typeof real.finishingPositions = (state) => (placesGiven?.eventId === state.event.id ? placesGiven.places : real.finishingPositions(state));
  return { ...real, finishingPositions };
});
vi.mock("@/lib/services/push", async (original) => ({ ...(await original<typeof import("@/lib/services/push")>()), sendPushTo: async () => {} }));

import * as knockoutResults from "@/app/actions/knockout-results";
import { confirmChampion } from "@/app/actions/roster";
import * as tournamentActions from "@/app/actions/tournament";
import { BracketFlights } from "@/components/BracketFlights";
import { BracketView } from "@/components/boards/BracketView";
import { STAND_IN_MARK } from "@/lib/domain/attendance";
import { drawMayBeChecked } from "@/lib/domain/bracket";
import { PRIZE_CONFIRM_AGAIN, takenBackFrom, TIE_TAKEN_BACK } from "@/lib/domain/confirm-again";
import { emptyFlightWords } from "@/lib/domain/flight-of-one";
import { bracketDraws, myTie, myTieLine } from "@/lib/domain/my-tie";
import * as ruleDates from "@/lib/domain/rule-dates";
import { seriesStandings } from "@/lib/domain/series";
import { bracketFlightsPropsOf } from "../services/bracket-flights-props";
import { bracketViewFor } from "../services/bracket-view";
import { eventReport } from "../services/event-report";
import { finishingPositions, flightDrawPlaces } from "../services/finish-order";
import { championSuggestions } from "../services/honours";
import { finishOrderFor } from "../services/series";
import { loadEventStateUncached } from "../services/tournament";
import { wordsOnThePage } from "./drawn-words";
import { byHand, dayFromNow, knockout, medal, over, PARS } from "./knockout-draw-club";
import { pressable } from "./pressable";
import { completeAnyway } from "./complete-anyway";

const { divideIntoFlights, moveFlightPlayer, openCorrection, recordTieResult, removeSignup, setBracketMode, setEventStatus, setPrizeWinner, setRoundClosed, setStageCut } = tournamentActions;

const prisma = new PrismaClient();
const TAG = "zz-flight-of-one";
const ONE = ["Dee"];
const FOUR = ["Eve", "Fay", "Gil", "Hal"];
const OTHER_FOUR = ["Ann", "Ben", "Cal", "Gus"];
/** Everybody, best medal first; Dee's is the worst, so a place she has can only be her flight's. */
const EVERYBODY = [...OTHER_FOUR, ...FOUR, "Ida", ...ONE];
const STROKE_INDEX = [7, 3, 15, 11, 1, 9, 17, 5, 13, 8, 4, 16, 12, 2, 10, 18, 6, 14];
/** Completed long after any day the rule may be given. */
const LONG_AFTER = new Date("2030-06-01T12:00:00.000Z");
/** The day the rule begins, off its own line and never a second copy of the date; not a number while there is none. */
const THE_DAY = Date.parse(String((ruleDates as Record<string, unknown>).FLIGHT_OF_ONE_RULE_ON));
/** The word each flight's results are filed under, in order. */
const KEY = ["winners", "consolation", "flight3"];

let organizationId = "";
let made = 0;
const members: Record<string, string> = {};

interface Club {
  eventId: string;
  medalId: string;
  id: Record<string, string>;
}

const scrub = async () => {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
};
beforeAll(async () => {
  await scrub();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club", timeZone: "Europe/London", subscription: { create: { plan: "club", planTermsApply: true } } } })).id;
  for (const w of EVERYBODY) members[w] = (await prisma.member.create({ data: { organizationId, name: `${TAG} ${w}`, email: `${TAG}-${w}@example.invalid`.toLowerCase() } })).id;
}, 60_000);
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const as = (eventId: string, role: string) => {
  session = { eventId, email: `${TAG}.${role}@example.invalid`, viewRole: role, name: `zz ${role}`, role, userId: "zz", accountId: "" };
};

/**
 * A medal, whole cards in, and the knockout after it. `flights`: the division as it is written down, a flight of fewer than two
 * marked as a cut made again leaves it, called Flight A, B and C or by `names`. Without them, `field` in the arrangement `mode`. The medal is closed unless `open`.
 */
const tournament = async (o: { flights?: string[][]; names?: string[]; field?: string[]; mode?: "split" | "plate"; open?: boolean }): Promise<Club> => {
  made += 1;
  const field = EVERYBODY.filter((w) => (o.flights?.flat() ?? o.field ?? []).includes(w));
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${made}`, status: "live", launchedAt: new Date(), shape: "series", dates: "2026", course: "", city: "", address: "", regDeadline: "",
      format: "stroke", qualifyMode: "overall", qualifyOverall: field.length, bracketMode: o.flights ? "flights" : (o.mode ?? "split"), shareToken: `${TAG}-${process.pid}-${made}`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(STROKE_INDEX),
    },
    select: { id: true },
  });
  const group = await prisma.group.create({ data: { eventId, name: "Everybody", position: 0 } });
  const medalRound = await prisma.stage.create({ data: { eventId, position: 0, holes: 18, description: "Round 1", ...medal(), closedAt: o.open ? null : new Date() } });
  await prisma.stage.create({ data: { eventId, position: 1, holes: 18, ...knockout() } });
  const id: Record<string, string> = {};
  for (const [at, w] of field.entries()) {
    id[w] = (
      await prisma.player.create({
        data: { eventId, groupId: group.id, memberId: members[w], name: `${TAG} ${w}`, email: `${TAG}.${made}.${w}@example.invalid`.toLowerCase(), handicap: at + 1, handicapSource: "manual", seed: at + 1, status: "confirmed" },
      })
    ).id;
    await prisma.scorecard.create({ data: { eventId, stageId: medalRound.id, playerId: id[w], strokes: JSON.stringify(over(at)), status: "approved" } });
  }
  if (o.flights) {
    const flights = o.flights.map((who, i) => ({ name: o.names?.[i] ?? `Flight ${"ABC"[i]}`, playerIds: who.map((w) => id[w]), ...(who.length < 2 ? { cutShort: true } : {}) }));
    await prisma.event.update({ where: { id: eventId }, data: { bracketDraw: JSON.stringify({ v: 2, criterion: "handicap", flights }) } });
  }
  as(eventId, "admin");
  return { eventId, medalId: medalRound.id, id };
};

const short = (words: string) => words.split(`${TAG} `).join("");
const stateOf = async (t: Club) => (await loadEventStateUncached(t.eventId))!;
const read = (places: ReadonlyArray<{ name: string; rank: number }>) => places.map((p) => `${p.rank} ${short(p.name)}`).sort();
const places = async (t: Club) => read(finishingPositions(await stateOf(t)));
const season = async (t: Club) => ((await finishOrderFor(t.eventId))?.finishers ?? []).map((f) => `${f.rank} ${EVERYBODY.find((w) => members[w] === f.memberId) ?? "?"}`).sort();
const honours = async (t: Club) => (await championSuggestions(organizationId)).find((p) => p.eventId === t.eventId)?.suggestion;
/** Whom the committee may name where nobody is first, in the order the honours board offers them. */
const mayBeNamed = async (t: Club) => {
  const said = await honours(t);
  return said && !said.ok ? (said.choices ?? []).map((p) => short(p.name)) : [];
};
const labels = async (t: Club) => bracketDraws((await stateOf(t)).brackets).map((d) => d.label);
const results = async (t: Club) => (await prisma.bracketWinner.findMany({ where: { eventId: t.eventId }, orderBy: { key: "asc" } })).map((r) => `${r.key} ${Object.keys(t.id).find((w) => t.id[w] === r.winnerId) ?? "?"}`);
const linesOf = async (t: Club) => (await prisma.auditLog.findMany({ where: { eventId: t.eventId }, orderBy: { createdAt: "asc" } })).map((l) => short(l.detail));
/** The lines of the record that say a player won a flight without a match. */
const withoutAMatch = async (t: Club) => (await linesOf(t)).filter((l) => /without a match/i.test(l));

const wordsOf = (html: string) => short(wordsOnThePage(html));
type DrawLock = Parameters<typeof bracketFlightsPropsOf>[1]["drawLock"];
/** The draw's lock once a result is in, as far as the panel reads it. */
const RESULTS_ARE_IN = { scope: "draw", by: "results" } as unknown as DrawLock;
const panelOf = async (t: Club, drawLock: DrawLock = null) => createElement(BracketFlights, bracketFlightsPropsOf(await stateOf(t), { isAdmin: true, drawLock }));
const panel = async (t: Club, drawLock: DrawLock = null) => wordsOf(renderToStaticMarkup(await panelOf(t, drawLock)));
/** The flights a player may be moved to, as the panel lists them: the number each is sent as, its name, and the one it opens on. */
const moveTo = async (t: Club) => {
  const listed = [...renderToStaticMarkup(await panelOf(t)).matchAll(/<option value="(\d+)"( selected="")?>([^<]*)<\/option>/g)];
  return { flights: listed.map(([, sent, , name]) => `${sent} ${name}`), opensOn: listed.find(([, , selected]) => selected)?.[1] };
};
const page = async (t: Club, isStaff: boolean) => {
  const drawn = await BracketView({ view: await bracketViewFor(await stateOf(t), { isStaff }), readOnly: !isStaff, isStaff, setupMoved: false });
  return wordsOf(renderToStaticMarkup(drawn));
};

/** THE SET-UP PRESSES. Each must be taken: a refused one would prove nothing. */
const wins = async (t: Club, key: string, winner: string, loser: string) => {
  const answer = await recordTieResult({ key, players: [t.id[winner], t.id[loser]], winnerId: t.id[winner], how: "played", margin: "3&2", showed: "" });
  expect(answer.ok, `SET-UP: ${winner} beats ${loser}: ${answer.error ?? ""}`).toBe(true);
};
/** Seeds 1 v 4 and 2 v 3, the better seed always winning; `final` false leaves the Final to be played. */
const plays = async (t: Club, at: number, [one, two, three, four]: string[], final = true) => {
  await wins(t, `${KEY[at]}-0-0`, one, four);
  await wins(t, `${KEY[at]}-0-1`, two, three);
  if (final) await wins(t, `${KEY[at]}-1-0`, one, two);
};
/** The row the press is to write: her flight's one key, her name, and she and nobody as the tie's two players. */
const recordedAlready = (t: Club, at: number, who = "Dee") =>
  prisma.bracketWinner.create({ data: { eventId: t.eventId, key: `${KEY[at]}-0-0`, winnerId: t.id[who], players: `${t.id[who]}|` } });
/** A tie played, found in the draw by its two players. */
const beats = async (t: Club, winner: string, loser: string) => {
  const pair = [t.id[winner], t.id[loser]];
  const tie = bracketDraws((await stateOf(t)).brackets)
    .flatMap((d) => d.view.rounds.flatMap((r) => r.matches))
    .find((m) => pair.includes(m.a.playerId ?? "") && pair.includes(m.b.playerId ?? ""));
  expect(tie, `SET-UP: ${winner} and ${loser} are drawn together`).toBeDefined();
  await wins(t, tie!.key, winner, loser);
};
const statusOf = (t: Club, who: string, status: "withdrawn" | "disqualified") => prisma.player.update({ where: { id: t.id[who] }, data: { status } });
const reported = async (t: Club) => (await eventReport(t.eventId))!;
const completed = (t: Club, completedAt: Date = LONG_AFTER) => prisma.event.update({ where: { id: t.eventId }, data: { status: "completed", completedAt } });

type Answer = { ok: boolean; error?: string; said?: string; draw?: string };
const PRESSES = { recordWinnerWithoutAMatch: "records a player as the winner of her flight without a match", takeBackWinnerWithoutAMatch: "takes that record back" };
/** A press by its name, wherever it is filed; one that is not there is said not to be. */
const press = (name: keyof typeof PRESSES) => {
  const all: Record<string, unknown> = { ...tournamentActions, ...knockoutResults };
  expect(typeof all[name], `there is a press that ${PRESSES[name]}`).toBe("function");
  return all[name] as (key: string, playerId: string) => Promise<Answer>;
};
const record = (t: Club, at: number, who = "Dee") => press("recordWinnerWithoutAMatch")(`${KEY[at]}-0-0`, t.id[who]);
const takeBack = (t: Club, at: number, who = "Dee") => press("takeBackWinnerWithoutAMatch")(`${KEY[at]}-0-0`, t.id[who]);
const taken = (answer: Answer, what: string) => expect(answer.ok, `${what}: ${answer.error ?? ""}`).toBe(true);

const NOW = "Flight B has one player, Dee, so there is no match to play.";
const BEFORE_A_RESULT = `${NOW} Move Dee to another flight, or record Dee as the winner of Flight B.`;
const AFTER_A_RESULT = `${NOW} Record Dee as the winner of Flight B, or leave the flight with no winner.`;
const BY_NUMBER = `${NOW} Choose one bracket for everybody, or record Dee as the winner of Flight B.`;
const PRESS = "Record Dee as the winner";

describe("the places, the season and the honours", () => {
  it("FO-4: the first flight holds one and nobody is recorded; the second flight finished: 2nd, 3rd and two level on 4th, and the honours propose nobody", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    await completed(t);
    const four = ["2 Eve", "3 Fay", "4 Gil", "4 Hal"];
    expect({ places: await places(t), season: await season(t) }).toEqual({ places: four, season: four });
    const suggestion = await honours(t);
    expect(suggestion, "the title is the committee's to give").toMatchObject({ ok: false, reason: "unsettled" });
  });

  it("FO-5: she is recorded: she is 1st, nobody else moves, and the honours propose her", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    await recordedAlready(t, 0);
    await completed(t);
    const five = ["1 Dee", "2 Eve", "3 Fay", "4 Gil", "4 Hal"];
    expect({ places: await places(t), season: await season(t) }).toEqual({ places: five, season: five });
    expect(await honours(t)).toMatchObject({ ok: true, playerId: t.id.Dee });
  });

  it("recorded and then disqualified: nobody moves up into her place, and the title is vacant", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    await recordedAlready(t, 0);
    await statusOf(t, "Dee", "disqualified");
    await completed(t);
    expect(await places(t)).toEqual(["2 Eve", "3 Fay", "4 Gil", "4 Hal"]);
    expect(await honours(t)).toMatchObject({ ok: false, reason: "vacant" });
  });

  it.each([
    { at: 0, where: "first", flights: [ONE, OTHER_FOUR, FOUR], others: ["2 Ann", "3 Ben", "4 Cal", "4 Gus", "6 Eve", "7 Fay", "8 Gil", "8 Hal"], hers: "1 Dee" },
    { at: 1, where: "in the middle", flights: [OTHER_FOUR, ONE, FOUR], others: ["1 Ann", "2 Ben", "3 Cal", "3 Gus", "6 Eve", "7 Fay", "8 Gil", "8 Hal"], hers: "5 Dee" },
    { at: 2, where: "last", flights: [OTHER_FOUR, FOUR, ONE], others: ["1 Ann", "2 Ben", "3 Cal", "3 Gus", "5 Eve", "6 Fay", "7 Gil", "7 Hal"], hers: "9 Dee" },
  ])("three flights, hers $where: the other eight have the same places before she is recorded and after", async ({ at, flights, others, hers }) => {
    const t = await tournament({ flights });
    for (const [i, who] of flights.entries()) if (i !== at) await plays(t, i, who);
    expect(await places(t), "nobody recorded").toEqual(others);
    await recordedAlready(t, at);
    expect(await places(t), "recorded").toEqual([...others, hers].sort());
  });

  it("CONTROL FO-6: a first flight of four with its Final unplayed: nobody has a place, in any flight", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, FOUR] });
    await plays(t, 0, OTHER_FOUR, false);
    await plays(t, 1, FOUR);
    expect(await places(t)).toEqual([]);
    await completed(t);
    expect({ season: await season(t), honours: await honours(t) }).toEqual({ season: [], honours: expect.objectContaining({ ok: false }) });
  });

  it("H3: a first flight all of whose players were cut has gone: it is not in the draw, and the next flight's winner is 1st, and champion", async () => {
    const t = await tournament({ flights: [[], FOUR] });
    await plays(t, 1, FOUR);
    expect({ draws: await labels(t), places: await places(t) }).toEqual({ draws: ["Flight B"], places: ["1 Eve", "2 Fay", "3 Gil", "3 Hal"] });
    await completed(t);
    expect(await honours(t), "nobody finished ahead of him").toMatchObject({ ok: true, playerId: t.id.Eve });
  });

  it("H3: the only player of the first flight moved down: whoever wins with her in the field is 1st and champion, and vacant if he is ruled out", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    taken(await moveFlightPlayer(t.id.Dee, 1), "she is moved down, the last seed of five");
    await beats(t, "Hal", "Dee");
    await beats(t, "Eve", "Hal");
    await beats(t, "Fay", "Gil");
    await beats(t, "Eve", "Fay");
    // Hal and Gil are beaten in the semi-finals, and Dee a round before them: four finished ahead of her.
    expect({ draws: await labels(t), places: await places(t) }).toEqual({ draws: ["Flight B"], places: ["1 Eve", "2 Fay", "3 Gil", "3 Hal", "5 Dee"] });
    expect(short((await stateOf(t)).brackets.winners.champion?.name ?? "nobody"), "the first draw, for every screen that reads one").toBe("Eve");
    await completed(t);
    expect(await honours(t)).toMatchObject({ ok: true, playerId: t.id.Eve });
    await statusOf(t, "Eve", "disqualified");
    expect({ places: await places(t), honours: await honours(t) }).toEqual({ places: ["2 Fay", "3 Gil", "3 Hal", "5 Dee"], honours: expect.objectContaining({ ok: false, reason: "vacant" }) });
  });

  it("the middle flight empty: the third flight keeps the results filed under its own number", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, [], FOUR] });
    await plays(t, 0, OTHER_FOUR);
    await plays(t, 2, FOUR);
    expect(await places(t)).toEqual(["1 Ann", "2 Ben", "3 Cal", "3 Gus", "5 Eve", "6 Fay", "7 Gil", "7 Hal"]);
    expect(await labels(t)).toEqual(["Flight A", "Flight C"]);
  });

  it("FO-8: she is recorded and no tie was ever played: the knockout was abandoned, so the medal decides", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await recordedAlready(t, 0);
    await completed(t);
    expect(await places(t)).toEqual(["1 Eve", "2 Fay", "3 Gil", "4 Hal", "5 Dee"]);
  });

  it("CONTROL the same with nobody recorded: the medal decides, as it always has", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await completed(t);
    expect(await places(t)).toEqual(["1 Eve", "2 Fay", "3 Gil", "4 Hal", "5 Dee"]);
  });

  it.each([
    { holds: "one player", flights: [ONE, FOUR], after: ["2 Eve", "3 Fay", "4 Gil", "4 Hal"] },
    { holds: "nobody", flights: [[], FOUR], after: ["1 Eve", "2 Fay", "3 Gil", "3 Hal"] },
  ])("H14: the first flight holds $holds: completed a minute before the rule's day it keeps what it published, a minute after it has the places", async ({ flights, after }) => {
    expect(THE_DAY, "the rule has a day, FLIGHT_OF_ONE_RULE_ON").not.toBeNaN();
    const t = await tournament({ flights });
    await plays(t, 1, FOUR);
    await completed(t, new Date(THE_DAY - 60_000));
    expect({ places: await places(t), season: await season(t), honours: await honours(t) }).toEqual({ places: [], season: [], honours: { ok: false, reason: "no-results", tied: [] } });
    expect(JSON.stringify(await reported(t)), "nor a line on its report that was not there").not.toContain("no winner recorded");
    await completed(t, new Date(THE_DAY + 60_000));
    expect({ places: await places(t), season: await season(t) }).toEqual({ places: after, season: after });
  });

  it("H19: with nobody recorded the committee may still name her: she is offered first, and naming her moves no place and no season point", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    await completed(t);
    const offered = await mayBeNamed(t);
    expect([...offered.slice(0, 3), ...offered.slice(3).sort()]).toEqual(["Dee", "Eve", "Fay", "Gil", "Hal"]);
    expect(await confirmChampion(t.eventId, t.id.Dee)).toEqual({ ok: true, championName: `${TAG} Dee` });
    const four = ["2 Eve", "3 Fay", "4 Gil", "4 Hal"];
    expect({ places: await places(t), season: await season(t) }).toEqual({ places: four, season: four });
    const { lead } = await reported(t);
    expect(short(JSON.stringify(lead[0].lines[0]))).toContain('"place":"Champion","names":["Dee"]');
  });

  it("H19: the first flight has gone and the next holds one: she is the lone player of the first flight still drawn", async () => {
    const t = await tournament({ flights: [[], ONE, FOUR] });
    await plays(t, 2, FOUR);
    await completed(t);
    expect(await honours(t)).toMatchObject({ ok: false, reason: "unsettled" });
    expect((await mayBeNamed(t))[0]).toBe("Dee");
  });

  it("CONTROL H19: hers is a lower flight: the first flight's winner is proposed, and nobody is asked", async () => {
    const t = await tournament({ flights: [FOUR, ONE] });
    await plays(t, 0, FOUR);
    await completed(t);
    expect(await honours(t)).toMatchObject({ ok: true, playerId: t.id.Eve });
  });

  it.each([{ status: "withdrawn" as const }, { status: "disqualified" as const }])(
    "H18: the only player of the first flight has left ($status): no press, the door refuses, and the others' places and the title are as if she were there",
    async ({ status }) => {
      const t = await tournament({ flights: [ONE, FOUR] });
      await statusOf(t, "Dee", status);
      const left = "Dee was the only player in Flight A and has left the tournament. Flight A has no winner.";
      const onThePanel = await panel(t);
      expect([onThePanel.includes(left), onThePanel.includes("there is no match to play"), onThePanel.includes(PRESS)]).toEqual([true, false, false]);
      expect(onThePanel, "she had no opponent to go through").not.toContain("the opponent goes through by walkover");
      const [staff, players] = [await page(t, true), await page(t, false)];
      expect([staff.includes(left), staff.includes(PRESS)], "the draw, staff").toEqual([true, false]);
      expect([players.includes("No match to play in Flight A."), players.includes("has left the tournament")], "the draw, players").toEqual([true, false]);
      expect(await record(t, 0)).toMatchObject({ ok: false, error: `${TAG} Dee has left the tournament, so ${TAG} Dee cannot be recorded as the winner of Flight A.` });
      expect({ results: await results(t), lines: await withoutAMatch(t) }).toEqual({ results: [], lines: [] });

      await plays(t, 1, FOUR);
      await completed(t);
      expect(await places(t)).toEqual(["2 Eve", "3 Fay", "4 Gil", "4 Hal"]);
      expect(await honours(t)).toMatchObject({ ok: false, reason: "unsettled" });
      expect((await mayBeNamed(t)).sort(), "never one who has left").toEqual(["Eve", "Fay", "Gil", "Hal"]);
      expect(await confirmChampion(t.eventId, t.id.Dee)).toEqual({ ok: false, error: "Choose who has the title." });
    },
  );

  it("H18: she left before the draw was published: the flight has gone, and publishing the draw does not bring it back", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE], open: true });
    expect(await removeSignup(t.id.Dee), "SET-UP: she withdraws").toMatchObject({ ok: true, outcome: "withdrawn" });
    expect(await labels(t), "the medal still open").toEqual(["Flight A"]);
    taken(await setRoundClosed(t.medalId, true, true), "SET-UP: the medal closes, and the draw is published");
    expect(await labels(t), "published").toEqual(["Flight A"]);
  });

  it("H26: a guest who stood in finished behind Flight B's winner: he is still 2nd in the season, because hers is a place and not a gap", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    await prisma.player.update({ where: { id: t.id.Fay }, data: { standing: "guest" } });
    await prisma.roundAttendance.create({ data: { eventId: t.eventId, stageId: t.medalId, playerId: t.id.Fay, status: "in", decidedBy: `zz Desk ${STAND_IN_MARK}zz Ida)` } });
    await completed(t);
    // 80 for 2nd. The guest's 3rd is taken out, so the two level on 4th are level on 3rd: 65 and 55 between them.
    const table = seriesStandings([(await finishOrderFor(t.eventId))!], { pointsTable: [100, 80, 65, 55], bestOf: 0, minEvents: 0 });
    expect(table.map((m) => `${EVERYBODY.find((w) => members[w] === m.memberId)} ${m.total}`).sort()).toEqual(["Eve 80", "Gil 60", "Hal 60"]);
  });

  // Ruling 24e, 2.1: a member moves up by the stand-ins who finished ahead of him and by nothing else, and a season already read out keeps
  // its counting. By hand: Eve 1st and disqualified, Fay 2nd, Gil 3rd and a stand-in, Hal 4th. Before the day the members left are numbered
  // again from 1: Fay 100, Hal 80. After it Fay keeps 2nd, 80, and only Gil gives his place up, so Hal is 3rd: 65.
  it("H27: 1st was disqualified and a guest who stood in came 3rd: the member who came 2nd has 1st's points when it was completed a minute before the rule's day, and 2nd's a minute after", async () => {
    expect(THE_DAY, "the rule has a day, FLIGHT_OF_ONE_RULE_ON").not.toBeNaN();
    const t = await tournament({ flights: [["Eve", "Fay"], ["Gil", "Hal"]] });
    await wins(t, `${KEY[0]}-0-0`, "Eve", "Fay");
    await wins(t, `${KEY[1]}-0-0`, "Gil", "Hal");
    await completed(t);
    expect(await places(t), "SET-UP: as they finished").toEqual(["1 Eve", "2 Fay", "3 Gil", "4 Hal"]);
    await statusOf(t, "Eve", "disqualified");
    await prisma.player.update({ where: { id: t.id.Gil }, data: { standing: "guest" } });
    await prisma.roundAttendance.create({ data: { eventId: t.eventId, stageId: t.medalId, playerId: t.id.Gil, status: "in", decidedBy: `zz Desk ${STAND_IN_MARK}zz Ida)` } });
    const points = async () =>
      seriesStandings([(await finishOrderFor(t.eventId))!], { pointsTable: [100, 80, 65, 55], bestOf: 0, minEvents: 0 })
        .map((m) => `${EVERYBODY.find((w) => members[w] === m.memberId)} ${m.total}`)
        .sort();
    await completed(t, new Date(THE_DAY - 60_000));
    expect(await points(), "a season already read out").toEqual(["Fay 100", "Hal 80"]);
    await completed(t, new Date(THE_DAY + 60_000));
    expect(await points(), "from the day").toEqual(["Fay 80", "Hal 65"]);
  });

  it("CONTROL a flight of one never stops the tournament being completed", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    expect(await completeAnyway((yes) => setEventStatus(t.eventId, "completed", true, yes))).toEqual({ ok: true });
  });
});

describe("the secretary is told, and the player is", () => {
  /** Six go through the medal and are divided 4 and 2; the medal is opened, the cut set to five, and the medal closed again. */
  it("FO-1: the cut made again leaves Dee alone in Flight B: the close is taken and says so, and so does the panel", async () => {
    made += 1;
    const field = [...OTHER_FOUR, "Dee", "Ida"];
    const { id: eventId } = await prisma.event.create({
      data: {
        organizationId, name: `${TAG} ${made}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "", format: "stroke",
        qualifyMode: "overall", qualifyOverall: 6, bracketMode: "flights", shareToken: `${TAG}-${process.pid}-${made}`, customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(STROKE_INDEX),
      },
      select: { id: true },
    });
    const flightIds = [await prisma.group.create({ data: { eventId, name: "A", position: 0 } }), await prisma.group.create({ data: { eventId, name: "B", position: 1 } })].map((g) => g.id);
    const first = await prisma.stage.create({ data: { eventId, position: 0, holes: 18, ...medal() } });
    const second = await prisma.stage.create({ data: { eventId, position: 1, holes: 18, ...byHand({ playedOn: dayFromNow(0) }), cutEnabled: true, cutMode: "count", cutCount: 6 } });
    await prisma.stage.create({ data: { eventId, position: 2, holes: 18, ...knockout() } });
    const id: Record<string, string> = {};
    for (const [at, w] of field.entries()) {
      id[w] = (await prisma.player.create({ data: { eventId, groupId: flightIds[at < 4 ? 0 : 1], name: `${TAG} ${w}`, email: `${TAG}.${made}.${w}@example.invalid`.toLowerCase(), handicap: at + 1, handicapSource: "manual", seed: at + 1, status: "confirmed" } })).id;
      await prisma.scorecard.create({ data: { eventId, stageId: first.id, playerId: id[w], strokes: JSON.stringify(over(at)), status: "approved" } });
    }
    const t: Club = { eventId, medalId: first.id, id };
    as(eventId, "admin");
    taken(await setRoundClosed(first.id, true, true), "SET-UP: the medal closes and all six go through");
    taken(await divideIntoFlights("flights", []), "SET-UP: the knockout is divided by the flights");
    taken(await setRoundClosed(first.id, false), "SET-UP: the medal opens again");
    // The cut is locked while the tournament is live: a committee correction is how a club changes it.
    taken(await openCorrection("rounds", "The cut was set at six in error"), "SET-UP: the correction opens");
    taken(await setStageCut(second.id, true, "count", 5, 50), "SET-UP: the cut is five now");
    const close: Answer = await setRoundClosed(first.id, true, true);
    taken(close, "the close is taken");
    expect(bracketDraws((await stateOf(t)).brackets)[1].view.rounds[0].matches.flatMap((m) => [m.a.name, m.b.name]).map(short), "SET-UP: Dee is alone in Flight B").toContain("Dee");
    expect(short(close.said ?? ""), "said after the close").toContain(BEFORE_A_RESULT);
    const shown = await panel(t);
    expect([shown.includes(BEFORE_A_RESULT), shown.includes(PRESS)], "said on the panel, with the press").toEqual([true, true]);
  });

  // Today her tab is empty: a bye is not drawn, so the sentence is asked for, never only that no bye is printed.
  it("FO-1: the draw says it to staff and to players, where it would otherwise show nothing", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    for (const isStaff of [true, false]) {
      const shown = await page(t, isStaff);
      expect(shown, isStaff ? "staff" : "players").toContain("Dee is the only player in Flight A. No match to play.");
    }
  });

  it("one player shown, two written down: the other left before the draw was published, so she is told of as alone and can be moved", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ["Dee", "Ida"]], open: true });
    await prisma.player.delete({ where: { id: t.id.Ida } });
    expect(await panel(t)).toContain(BEFORE_A_RESULT);
    taken(await moveFlightPlayer(t.id.Dee, 0), "the only player really there is moved");
  });

  it("at the finish the report says who won her flight without a match, or that nobody did", async () => {
    const t = await tournament({ flights: [FOUR, ONE] });
    await plays(t, 0, FOUR);
    await completed(t);
    const report = async () => short(JSON.stringify(await eventReport(t.eventId)));
    expect(await report()).toContain("Flight B: no winner recorded.");
    await recordedAlready(t, 1);
    const recorded = await report();
    expect(recorded).toContain("Dee won Flight B without a match.");
    expect(recorded).not.toContain("no winner recorded");
  });

  it("H23: nobody recorded: the report names nobody the winner. Recorded: she is, and she beat nobody in a final", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    await completed(t);
    const before = await reported(t);
    expect({ first: before.first, lead: before.lead, ribbon: before.ribbon }, "Flight B's winner is not the tournament's").toEqual({ first: null, lead: [], ribbon: "" });
    await recordedAlready(t, 0);
    const { first, lead } = await reported(t);
    expect(first?.names.map(short)).toEqual(["Dee"]);
    const said = short(JSON.stringify(lead));
    expect(said, "CONTROL: the result is led with").toContain('"place":"Champion","names":["Dee"]');
    // Eve is 2nd and Fay 3rd because of the flight they were in: neither played Dee, and Fay lost a final, not a semi-final.
    expect([said.includes("in the final"), said.includes("Semi-finalist")]).toEqual([false, false]);
  });

  it("H24: a first flight of two: the winner of the flight below is no semi-finalist of theirs", async () => {
    const t = await tournament({ flights: [["Ann", "Ben"], FOUR] });
    await wins(t, "winners-0-0", "Ann", "Ben");
    await plays(t, 1, FOUR);
    await completed(t);
    const said = short(JSON.stringify((await reported(t)).lead));
    expect(said, "CONTROL: the final of the first flight").toContain("beat Ben in the final 3&2");
    expect(said).not.toContain("Semi-finalist");
  });

  it("H25: she is recorded while every tie of the flight below is still to be played: the report is not of a finished knockout", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await recordedAlready(t, 0);
    const { completed: over, first, lead } = await reported(t);
    expect({ over, first, lead }).toEqual({ over: false, first: null, lead: [] });
  });

  it("FO-9: Two flights and three qualifiers: one bracket is offered instead of a move, with the press, and players see no press", async () => {
    const t = await tournament({ mode: "split", field: ["Ann", "Ben", "Dee"] });
    const staff = await page(t, true);
    expect([staff.includes(BY_NUMBER), staff.includes(PRESS)]).toEqual([true, true]);
    const player = await page(t, false);
    expect([player.includes(NOW), player.includes(PRESS)]).toEqual([false, false]);
    await wins(t, "winners-0-0", "Ann", "Ben");
    const after = await page(t, true);
    expect([after.includes(BY_NUMBER), after.includes(AFTER_A_RESULT)], "once the other flight's Final is in").toEqual([false, true]);
    taken(await record(t, 1), "she is recorded");
    const [done, players] = [await page(t, true), await page(t, false)];
    expect([done.includes(PRESS), done.includes("Take back Dee's win"), players.includes("Take back")]).toEqual([false, true, false]);
  });

  it("H21: the Championship flight is said with \"the\" on the panel, the draw, the record and the report", async () => {
    const t = await tournament({ flights: [ONE, FOUR], names: ["Championship flight", "First flight"] });
    expect(await panel(t)).toContain("The Championship flight has one player, Dee, so there is no match to play. Move Dee to another flight, or record Dee as the winner of the Championship flight.");
    expect(await page(t, false)).toContain("Dee is the only player in the Championship flight. No match to play.");
    taken(await record(t, 0), "she is recorded");
    expect(await withoutAMatch(t)).toEqual([expect.stringContaining("Dee won the Championship flight without a match")]);
    taken(await takeBack(t, 0), "and it is taken back");
    expect((await linesOf(t)).at(-1)).toContain("Dee's win of the Championship flight without a match was taken back.");
    await plays(t, 1, FOUR);
    await completed(t);
    const report = async () => short(JSON.stringify(await reported(t)));
    expect(await report()).toContain("Championship flight: no winner recorded.");
    await recordedAlready(t, 0);
    expect(await report()).toContain("Dee won the Championship flight without a match.");
  });

  it("CONTROL FO-7: a plate holding one player so far says nothing of the kind and has no press", async () => {
    const t = await tournament({ mode: "plate", field: [...OTHER_FOUR] });
    await wins(t, "winners-0-0", "Ann", "Gus");
    const shown = await page(t, true);
    expect(shown, "SET-UP: the page is drawn").toContain("Ann");
    expect([shown.includes("there is no match to play"), shown.includes("only player"), shown.includes("as the winner")]).toEqual([false, false, false]);
  });
});

describe("moving her", () => {
  it("FO-2: Dee moves to Flight A: five in it, she is the last seed, and Flight B is gone from the draw, the panel and the prizes", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    taken(await moveFlightPlayer(t.id.Dee, 0), "the last player of a flight may be moved");
    const state = await stateOf(t);
    expect(bracketDraws(state.brackets).map((d) => d.label)).toEqual(["Flight A"]);
    const seats = state.brackets.winners.rounds[0].matches.flatMap((m) => [m.a, m.b]).filter((s) => s.playerId);
    expect(seats.map((s) => `${s.seed} ${short(s.name)}`).sort()).toEqual(["1 Ann", "2 Ben", "3 Cal", "4 Gus", "5 Dee"]);
    expect(flightDrawPlaces(state).map((f) => f.label)).not.toContain("Flight B");
    expect(await panel(t)).not.toContain("Flight B");
  });

  it("out of the middle of three: the third flight is still the third, so a press from a page drawn before the move lands where it says, and its results stay its own", async () => {
    const t = await tournament({ flights: [[...OTHER_FOUR, "Ida"], ONE, FOUR] });
    taken(await moveFlightPlayer(t.id.Dee, 0), "Dee moves");
    taken(await moveFlightPlayer(t.id.Ida, 2), "Ida moves to the third flight, as an older page numbers it");
    const third = async () => bracketDraws((await stateOf(t)).brackets).find((d) => d.label === "Flight C")!.view.rounds[0].matches;
    // Five in it now, so the one first-round tie is the fourth seed's and the fifth's.
    const tie = (await third()).find((m) => m.a.playerId && m.b.playerId)!;
    expect([short(tie.a.name), short(tie.b.name)].sort()).toEqual(["Hal", "Ida"]);
    await wins(t, tie.key, "Hal", "Ida");
    expect({ draws: await labels(t), winner: (await third()).find((m) => m.key === tie.key)?.winnerId }).toEqual({ draws: ["Flight A", "Flight C"], winner: t.id.Hal });
  });

  it("H20: into a flight that has gone, from an older page: refused in the words given, nobody moved, and it is not in the list", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE, FOUR] });
    taken(await moveFlightPlayer(t.id.Dee, 0), "SET-UP: the last player of Flight B moves");
    const stored = async () => (await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } })).bracketDraw;
    const was = await stored();
    expect(await moveFlightPlayer(t.id.Hal, 1)).toEqual({ ok: false, error: "Flight B has nobody in it any more. Choose another flight, or make the flights again." });
    expect(await stored()).toBe(was);
    // Flight C is still sent as the third: the list leaves one out and numbers nobody again.
    expect(await moveTo(t)).toEqual({ flights: ["0 Flight A", "2 Flight C"], opensOn: "0" });
  });

  it("H20: the first flight has gone: the list opens on one that is there, so Move sends what is shown", async () => {
    const t = await tournament({ flights: [[], OTHER_FOUR, FOUR] });
    expect(await moveTo(t)).toEqual({ flights: ["1 Flight B", "2 Flight C"], opensOn: "1" });
  });

  it("CONTROL a flight of two is not left with one", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ["Dee", "Ida"]] });
    expect(await moveFlightPlayer(t.id.Dee, 0)).toEqual({ ok: false, error: "Flight B would be left with one player, who would have nobody to play." });
  });
});

describe("recording her as the winner without a match", () => {
  it("FO-3: a tie has a result: the move is refused as today, the record is taken, and one line says who won and how", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    await wins(t, "winners-0-0", "Ann", "Gus");
    expect((await moveFlightPlayer(t.id.Dee, 0)).ok, "CONTROL: the flights are fixed").toBe(false);
    taken(await record(t, 1), "she is recorded");
    expect({ results: await results(t), lines: await withoutAMatch(t) }).toEqual({ results: ["consolation-0-0 Dee", "winners-0-0 Ann"], lines: [expect.stringContaining("Dee won Flight B without a match")] });
  });

  it("before any result it fixes the flights; taken back, she can be moved, and both presses are on the record", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    taken(await record(t, 1), "she is recorded");
    expect((await moveFlightPlayer(t.id.Dee, 0)).ok, "the flights cannot be changed after it").toBe(false);
    const screen = await pressable(await panelOf(t, RESULTS_ARE_IN));
    try {
      expect(short(screen.text()), "recorded, so not offered again").not.toContain(PRESS);
      screen.press(screen.button(new RegExp(`Take back ${TAG} Dee's win$`)));
      expect(short(screen.text()), "asked first").toContain("Flight B has no winner again. If no other result is in, the flights can be changed.");
    } finally {
      screen.close();
    }
    const seen = (await linesOf(t)).length;
    taken(await takeBack(t, 1), "it is taken back");
    const lines = (await linesOf(t)).slice(seen);
    expect({ results: await results(t), lines }).toEqual({ results: [], lines: [expect.stringContaining("Dee's win of Flight B without a match was taken back.")] });
    taken(await moveFlightPlayer(t.id.Dee, 0), "and she is moved");
  });

  // Both are told yes (24 Dec 2026, thirteenth sheet, item 4): the second named the winner who is in already, and wrote nothing.
  it("two staff press at the same moment: she is recorded once, with one line, and both are told yes", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    const answers = await Promise.all([record(t, 1), record(t, 1)]);
    expect({ taken: answers.filter((a) => a.ok).length, results: await results(t), lines: (await withoutAMatch(t)).length }).toEqual({ taken: 2, results: ["consolation-0-0 Dee"], lines: 1 });
  });

  /**
   * The page shows Dee recorded in Flight B. Since then a colleague took that back, put Dee in Flight A, and Ida, alone in Flight B now, was
   * recorded there. The division is written as it then stands: how it came to be is the panel's, above.
   */
  it("an older page takes back Dee, and it is Ida who is recorded in that flight by now: refused, naming Ida, whose win stands", async () => {
    const t = await tournament({ flights: [[...OTHER_FOUR, "Ida"], ONE] });
    taken(await record(t, 1), "SET-UP: Dee, as the page shows");
    taken(await takeBack(t, 1), "SET-UP: a colleague takes it back");
    const now = [
      { name: "Flight A", playerIds: [...OTHER_FOUR, "Dee"].map((w) => t.id[w]) },
      { name: "Flight B", playerIds: [t.id.Ida], cutShort: true },
    ];
    await prisma.event.update({ where: { id: t.eventId }, data: { bracketDraw: JSON.stringify({ v: 2, criterion: "handicap", flights: now }) } });
    taken(await record(t, 1, "Ida"), "SET-UP: and Ida is recorded");
    const lines = await linesOf(t);
    const answer = await takeBack(t, 1);
    expect([answer.ok, short(answer.error ?? "")]).toEqual([
      false,
      "That result has changed since this page was loaded: Ida won Flight B without a match, so nothing was taken back. Reload to see the draw as it is.",
    ]);
    expect({ results: await results(t), lines: await linesOf(t) }, "Ida's win was taken back by a page that never showed it").toEqual({ results: ["consolation-0-0 Ida"], lines });
    taken(await takeBack(t, 1, "Ida"), "CONTROL: the page that shows Ida takes it back");
    expect(await results(t)).toEqual([]);
  });

  it("one records her while another moves her: one of the two is taken, never both", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    const [recorded, moved] = await Promise.all([record(t, 1), moveFlightPlayer(t.id.Dee, 0)]);
    expect([recorded.ok, moved.ok].filter(Boolean)).toHaveLength(1);
    expect(await results(t)).toEqual(recorded.ok ? ["consolation-0-0 Dee"] : []);
    expect(await labels(t)).toEqual(recorded.ok ? ["Flight A", "Flight B"] : ["Flight A"]);
  });

  it("FO-10: the medal is open again: refused in the ruling's words, and nothing is recorded", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    taken(await setRoundClosed(t.medalId, false), "SET-UP: the medal opens again");
    const answer = await record(t, 1);
    expect(answer.ok).toBe(false);
    expect(answer.error).toMatch(/^(.+) is open again, so this draw may still change\. Close \1 first, then record the result\.$/);
    expect(await results(t)).toEqual([]);
  });

  it("Two flights and two qualifiers, one each: both are recorded, 1st and 2nd", async () => {
    const t = await tournament({ mode: "split", field: ["Ann", "Dee"] });
    taken(await record(t, 1), "Dee, first");
    expect(await places(t), "1st is kept for Ann").toEqual(["2 Dee"]);
    taken(await record(t, 0, "Ann"), "then Ann");
    expect(await places(t)).toEqual(["1 Ann", "2 Dee"]);
  });

  it("refused where there is a match to play, or nobody of that name in the flight, or it is a plate, or it is over", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE, ["Eve", "Fay"]] });
    const refused = async (what: string, answer: Promise<Answer>) => expect((await answer).ok, what).toBe(false);
    await refused("a flight of four", record(t, 0, "Ann"));
    await refused("a flight of two, whose Final is to be played", record(t, 2, "Eve"));
    await refused("a player of another flight", record(t, 1, "Ann"));
    await refused("a flight there is none of", press("recordWinnerWithoutAMatch")("flight9-0-0", t.id.Dee));
    await completed(t);
    await refused("a completed tournament", record(t, 1));
    expect(await results(t)).toEqual([]);

    const plate = await tournament({ mode: "plate", field: [...OTHER_FOUR] });
    await wins(plate, "winners-0-0", "Ann", "Gus");
    await refused("FO-7: a plate with one loser in it so far", record(plate, 1, "Gus"));
    expect(await results(plate)).toEqual(["winners-0-0 Ann"]);
  });

  /**
   * A MARGIN NEEDS A MATCH (Golf Product Lead, 24 Dec 2026, seventeenth sheet, 5a). It is holes up with holes to play, against an opponent
   * (Rule 3.2a(3)); Dee had none, and neither has a bye. No screen has a box there, so each is sent as a request would send it.
   */
  const NOBODY_PLAYED = "Nobody played that tie, so there is no margin to record.";
  const marginSent = (key: string, typed: string, winnerId: string) => tournamentActions.setBracketResult(key, typed, winnerId, { saw: { result: "" } });
  const whatIsIn = async (t: Club) => ({ rows: await prisma.bracketWinner.findMany({ where: { eventId: t.eventId }, select: { key: true, winnerId: true, result: true } }), lines: await linesOf(t) });

  it.each([
    { row: "recorded as its winner", recorded: true },
    { row: "not recorded yet, so it is not said that a winner was changed", recorded: false },
  ])("a margin beside Dee, alone in her flight and $row: nobody played, whatever is typed, and nothing is written", async ({ recorded }) => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    if (recorded) taken(await record(t, 1), "SET-UP: she is recorded");
    const before = await whatIsIn(t);
    expect(before.rows, "SET-UP: with no margin").toEqual(recorded ? [{ key: "consolation-0-0", winnerId: t.id.Dee, result: "" }] : []);
    for (const typed of ["3&2", ""]) expect(await marginSent("consolation-0-0", typed, t.id.Dee), `typed "${typed}"`).toEqual({ ok: false, error: NOBODY_PLAYED });
    expect(await whatIsIn(t)).toEqual(before);
  });

  // Three in Flight A, so its first seed goes through to the Final with nobody to beat.
  it("a margin beside Gil's first-round bye: nobody played, nobody is recorded, and there is no line", async () => {
    const t = await tournament({ flights: [["Gil", "Hal", "Ida"], OTHER_FOUR] });
    const first = bracketDraws((await stateOf(t)).brackets)[0].view.rounds[0].matches[0];
    expect([first.key, short(first.a.name), short(first.b.name)], "SET-UP: his bye").toEqual(["winners-0-0", "Gil", "Bye"]);
    const before = await whatIsIn(t);
    expect(before.rows).toEqual([]);
    expect(await marginSent("winners-0-0", "3&2", t.id.Gil)).toEqual({ ok: false, error: NOBODY_PLAYED });
    expect(await whatIsIn(t)).toEqual(before);
  });

  it("CONTROL a margin beside Ann in a Final whose other player is not known yet: somebody will play it, so it is the winner's sentence", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    await wins(t, "winners-0-0", "Ann", "Gus");
    const before = await whatIsIn(t);
    expect(await marginSent("winners-1-0", "3&2", t.id.Ann)).toEqual({
      ok: false,
      error: "That tie's winner was changed or taken back after this page was drawn, so this margin was not kept. Reload the draw and type it again.",
    });
    expect(await whatIsIn(t)).toEqual(before);
  });

  it("a player cannot press it", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    const door = press("recordWinnerWithoutAMatch");
    as(t.eventId, "player");
    await expect(door("consolation-0-0", t.id.Dee)).rejects.toThrow("Only an organizer or assistant can do that");
    expect(await results(t)).toEqual([]);
  });
});

/**
 * THE REVIEW OF THE CHANGE (24 Dec 2026), M1, M2 and lesser 1, 2, 4 and 6, written before their cures by somebody who does not build
 * them. The rules are the standing ones: a draw the players have been shown is fixed, so who leaves afterwards keeps the place and
 * the tie is a walkover (ruling 14, 12 Dec 2026), and a round opened again takes nothing back; nobody else moves when she is recorded.
 */
describe("M1: the draw was shown, a player withdrew from a flight of two, and the round is opened again", () => {
  const TWO = ["Dee", "Ida"];
  /** Both of Flight B are drawn, nobody is alone, and nothing on a screen says she is. */
  const BOTH_DRAWN = { draws: ["Flight A", "Flight B", "Flight C"], flightB: ["Dee", "Ida"], onThePanel: { alone: false, press: false, walkover: true }, staff: false, players: false, herLine: "Final (Flight B) v Ida" };
  const inFlight = async (t: Club, label: string) =>
    (bracketDraws((await stateOf(t)).brackets).find((d) => d.label === label)?.view.rounds[0]?.matches ?? []).flatMap((m) => [m.a, m.b]).filter((s) => s.playerId).map((s) => short(s.name)).sort();
  const seen = async (t: Club) => {
    const shown = await panel(t);
    const hers = myTie(bracketDraws((await stateOf(t)).brackets), t.id.Dee);
    return {
      draws: await labels(t),
      flightB: await inFlight(t, "Flight B"),
      onThePanel: { alone: shown.includes(NOW), press: shown.includes(PRESS), walkover: shown.includes("the opponent goes through by walkover") },
      staff: (await page(t, true)).includes("only player"),
      players: (await page(t, false)).includes("only player"),
      herLine: short(hers ? myTieLine(hers) : ""),
    };
  };
  /** The medal is closed by its press, so the record holds that it was; then Ida withdraws, and the medal is opened again. */
  const openedAgain = async () => {
    const t = await tournament({ flights: [OTHER_FOUR, TWO, FOUR], open: true });
    taken(await setRoundClosed(t.medalId, true, true), "SET-UP: the medal closes, and the players are shown the draw");
    expect(await removeSignup(t.id.Ida), "SET-UP: Ida withdraws").toMatchObject({ ok: true, outcome: "withdrawn" });
    expect(await seen(t), "SET-UP: the draw stands, and Dee's tie is a walkover").toEqual(BOTH_DRAWN);
    taken(await setRoundClosed(t.medalId, false), "SET-UP: the medal opens again");
    return t;
  };

  it("nobody is told Dee is alone, she is neither moved nor recorded, and once the medal is closed again the walkover is hers", async () => {
    const t = await openedAgain();
    expect(await seen(t), "the medal open again").toEqual(BOTH_DRAWN);
    expect(await moveFlightPlayer(t.id.Dee, 0)).toEqual({ ok: false, error: "Flight B would be left with one player, who would have nobody to play." });
    expect((await record(t, 1)).ok, "there are two in her tie").toBe(false);
    taken(await setRoundClosed(t.medalId, true, true), "the medal closes again");
    expect(await seen(t), "closed again").toEqual(BOTH_DRAWN);
    expect((await record(t, 1)).ok, "still two in it").toBe(false);
    expect(await results(t)).toEqual([]);
    taken(await recordTieResult({ key: `${KEY[1]}-0-0`, players: [t.id.Dee, t.id.Ida], winnerId: t.id.Dee, how: "walkover", showed: "" }), "Dee goes through by walkover");
    expect(await results(t)).toEqual(["consolation-0-0 Dee"]);
  });

  it("somebody of ANOTHER flight is moved while the medal is open: the move is taken, and Ida keeps her place", async () => {
    const t = await openedAgain();
    taken(await moveFlightPlayer(t.id.Gus, 2), "Gus moves from Flight A to Flight C");
    taken(await setRoundClosed(t.medalId, true, true), "the medal closes again");
    expect({ a: await inFlight(t, "Flight A"), c: (await inFlight(t, "Flight C")).includes("Gus") }, "CONTROL: he has moved").toEqual({ a: ["Ann", "Ben", "Cal"], c: true });
    expect(await seen(t)).toEqual(BOTH_DRAWN);
  });

  it("CONTROL the medal was never closed, so nobody has been shown the draw: Ida leaves it, Dee is alone and may be moved, and closing brings nobody back", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, TWO, FOUR], open: true });
    expect(await removeSignup(t.id.Ida), "SET-UP: Ida withdraws").toMatchObject({ ok: true, outcome: "withdrawn" });
    expect([await inFlight(t, "Flight B"), (await panel(t)).includes(BEFORE_A_RESULT)]).toEqual([["Dee"], true]);
    taken(await moveFlightPlayer(t.id.Dee, 0), "she is moved");
    taken(await setRoundClosed(t.medalId, true, true), "the medal closes");
    expect({ draws: await labels(t), a: await inFlight(t, "Flight A") }).toEqual({ draws: ["Flight A", "Flight C"], a: ["Ann", "Ben", "Cal", "Dee", "Gus"] });
  });
});

describe("M2: a prize given once play is over, and then she is recorded", () => {
  /** Each line typed, and given to its winner by the press on Prizes. */
  const given = async (t: Club, lines: Record<string, string>) => {
    for (const [at, [category, who]] of Object.entries(lines).entries()) {
      const { id } = await prisma.prize.create({ data: { eventId: t.eventId, position: at, category, amount: 10 }, select: { id: true } });
      taken(await setPrizeWinner(id, t.id[who]), `SET-UP: "${category}" is given to ${who}`);
    }
  };
  const held = async (t: Club) =>
    Object.fromEntries((await prisma.prize.findMany({ where: { eventId: t.eventId }, orderBy: { position: "asc" } })).map((p) => [p.category, Object.keys(t.id).find((w) => t.id[w] === p.winnerId) ?? "nobody"]));
  const askedAgain = (t: Club) => prisma.auditLog.findMany({ where: { eventId: t.eventId, action: PRIZE_CONFIRM_AGAIN }, select: { detail: true } });

  // By hand. Before: 1st is kept for Dee and nobody has it; Eve won Flight B, 2nd; Fay 3rd; Gil and Hal level on 4th. After: Dee is 1st and
  // nobody else has moved. So the one line whose place has moved is the one for 1st: it was nobody's, and it is Dee's. 2nd in the
  // tournament, 1st in Flight B, the medal's best gross and what a tape measured are where they were.
  it("hers is the first flight: the prize for 1st is asked again, with a cause of its own, and every other prize stands", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    expect(await places(t), "before").toEqual(["2 Eve", "3 Fay", "4 Gil", "4 Hal"]);
    const others = { "Runner-up": "Eve", "Flight B — Winner": "Eve", "Best gross": "Eve", "Nearest the pin (Hole 3)": "Hal" };
    await given(t, { Winner: "Eve", ...others });
    taken(await record(t, 0), "she is recorded");
    expect(await places(t), "after").toEqual(["1 Dee", "2 Eve", "3 Fay", "4 Gil", "4 Hal"]);
    expect(await held(t)).toEqual({ Winner: "nobody", ...others });
    const lines = (await askedAgain(t)).map((l) => takenBackFrom(l.detail, "Winner"));
    expect(lines, "one line, that says who had it").toEqual([{ who: t.id.Eve, cause: expect.any(String) }]);
    expect(lines[0]?.cause, "nothing was taken back: she was recorded").not.toBe(TIE_TAKEN_BACK);
  });

  // By hand. Flight A: Eve 1st, Fay 2nd, Gil and Hal level on 3rd. Dee is recorded 5th, below them all, and nobody has moved.
  it("CONTROL hers is the lower flight: no place moves, so every prize stands, the one for 1st with them", async () => {
    const t = await tournament({ flights: [FOUR, ONE] });
    await plays(t, 0, FOUR);
    const four = ["1 Eve", "2 Fay", "3 Gil", "3 Hal"];
    expect(await places(t), "before").toEqual(four);
    const all = { Winner: "Eve", "Runner-up": "Fay", "Flight A — Winner": "Eve", "Nearest the pin (Hole 3)": "Hal" };
    await given(t, all);
    taken(await record(t, 1), "she is recorded");
    expect(await places(t), "after").toEqual([...four, "5 Dee"]);
    expect({ held: await held(t), asked: await askedAgain(t) }).toEqual({ held: all, asked: [] });
  });

  it("CONTROL the press is refused, because she has left: no prize is asked again", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    await given(t, { Winner: "Eve" });
    await statusOf(t, "Dee", "withdrawn");
    expect((await record(t, 0)).ok).toBe(false);
    expect({ held: await held(t), asked: await askedAgain(t) }).toEqual({ held: { Winner: "Eve" }, asked: [] });
  });
});

/**
 * B1 (24 Dec 2026): A DRAW THAT IS STILL WAITING FOR ITS PLAYERS IS NOT A FLIGHT OF ONE. "Two flights" by number is the arrangement every
 * tournament starts with, and its halves are cut from whoever holds a qualifying place at the moment: with three cards in out of eight it
 * is two and one, and the third of them was told she had no match, beside a press that made her the winner of a flight nobody had been
 * drawn into. A flight of one is one that will never hold anybody else: the rounds before it are closed (or, with none, it is launched),
 * and nobody is level for the last place in it.
 */
describe("B1: Two flights by number, and the qualifying is not settled", () => {
  const card = (t: Club, who: string, over18: number) =>
    prisma.scorecard.create({ data: { eventId: t.eventId, stageId: t.medalId, playerId: t.id[who], strokes: JSON.stringify(over(over18)), status: "approved" } });
  const NO_MATCH = "there is no match to play";
  /** What is said of the one player shown in Flight B: to the secretary, by Flight B's own draw, on his own line, and by the door. */
  const saidOf = async (t: Club, who: string) => {
    const state = await stateOf(t);
    const staff = await page(t, true);
    const hers = myTie(bracketDraws(state.brackets), t.id[who]);
    return {
      staff: [NO_MATCH, "as the winner"].filter((words) => staff.includes(words)),
      draw: short(emptyFlightWords({ label: "Flight B", view: state.brackets.consolation }, { hasLeft: [], staff: false })),
      his: hers ? myTieLine(hers).includes("no match to play") : false,
      door: (await record(t, 1, who)).ok,
      results: await results(t),
    };
  };
  const NOTHING = { staff: [], draw: "", his: false, door: false, results: [] };
  const TOLD = { staff: [NO_MATCH, "as the winner"], draw: "Cal is the only player in Flight B. No match to play.", his: true };
  const inB = async (t: Club) => (await stateOf(t)).brackets.consolation.rounds[0].matches.flatMap((m) => [m.a, m.b]).flatMap((s) => (s.playerId ? [short(s.name)] : []));

  it("three cards of eight are in: nobody is told that Cal has no match, and nobody can record him; with every card in, there are four in each flight", async () => {
    const t = await tournament({ mode: "split", field: [...OTHER_FOUR, ...FOUR], open: true });
    const later = ["Gus", ...FOUR];
    await prisma.scorecard.deleteMany({ where: { eventId: t.eventId, playerId: { in: later.map((w) => t.id[w]) } } });
    expect(await inB(t), "SET-UP: he is the only one in Flight B so far").toEqual(["Cal"]);
    expect(await saidOf(t, "Cal")).toEqual(NOTHING);
    for (const [at, w] of later.entries()) await card(t, w, at + 3);
    const close: Answer = await setRoundClosed(t.medalId, true, true);
    taken(close, "SET-UP: the medal closes");
    expect(close.said ?? "").not.toContain(NO_MATCH);
    expect((await inB(t)).sort()).toEqual([...FOUR]);
    expect(await saidOf(t, "Hal")).toEqual(NOTHING);
  });

  it("two are level for the last place, so nobody knows which of them it is: neither is told he has no match; once it is settled, the one with the place is", async () => {
    const t = await tournament({ mode: "split", field: [...OTHER_FOUR], open: true });
    await prisma.event.update({ where: { id: t.eventId }, data: { qualifyOverall: 3 } });
    const same = async (who: string, over18: number) => {
      await prisma.player.update({ where: { id: t.id[who] }, data: { handicap: 3 } });
      await prisma.scorecard.updateMany({ where: { eventId: t.eventId, playerId: t.id[who] }, data: { strokes: JSON.stringify(over(over18)) } });
    };
    await same("Cal", 2);
    await same("Gus", 2);
    const close: Answer = await setRoundClosed(t.medalId, true, true);
    taken(close, "SET-UP: the medal closes");
    expect((await bracketViewFor(await stateOf(t), { isStaff: true })).levelAtLine.map((g) => g.map(short).sort()), "SET-UP: they are level").toEqual([["Cal", "Gus"]]);
    expect(close.said ?? "", "the close says nothing of a flight of one").not.toContain(NO_MATCH);
    const [shown] = await inB(t);
    expect(await saidOf(t, shown)).toEqual(NOTHING);
    await same("Gus", 5);
    expect(await inB(t), "SET-UP: the last place is Cal's").toEqual(["Cal"]);
    expect(await saidOf(t, "Cal")).toMatchObject({ ...TOLD, door: true });
  });

  it("CONTROL three qualify and the medal is closed by its press: the third is told, and the medal opened again takes nothing back", async () => {
    const t = await tournament({ mode: "split", field: ["Ann", "Ben", "Cal"], open: true });
    expect(await saidOf(t, "Cal"), "the medal is still open").toEqual(NOTHING);
    const close: Answer = await setRoundClosed(t.medalId, true, true);
    expect(short(close.said ?? "")).toContain("Flight B has one player, Cal, so there is no match to play.");
    taken(await setRoundClosed(t.medalId, false), "SET-UP: the medal opens again");
    expect(await saidOf(t, "Cal")).toEqual({ ...TOLD, door: false, results: [] });
  });

  /**
   * A CARD CORRECTED AFTER THE CLOSE, WHILE THE TOURNAMENT WAS BUSY: the medal is marked, and the draw made from it is still the old one.
   * Ann level par, Ben 1 over, Cal 2 over: Ann v Ben is Flight A and Cal is alone in Flight B. Each row then corrects one card, as the
   * rows hold it, and the secretary presses on the Bracket still on her screen.
   */
  const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
  const under = (n: number) => PARS.map((par, hole) => par - (hole < n ? 1 : 0));
  const correctedWhileBusy = async (who: string): Promise<Club> => {
    const t = await tournament({ mode: "split", field: ["Ann", "Ben", "Cal"], open: true });
    taken(await setRoundClosed(t.medalId, true, true), "SET-UP: the medal closes, which publishes the draw");
    expect(await inB(t), "SET-UP: he is the only one in Flight B").toEqual(["Cal"]);
    await prisma.scorecard.updateMany({ where: { eventId: t.eventId, playerId: t.id[who] }, data: { strokes: JSON.stringify(under(3)) } });
    await prisma.stage.update({ where: { id: t.medalId }, data: { drawOwedAt: new Date() } });
    return t;
  };
  const owed = async (t: Club) => (await prisma.stage.findUniqueOrThrow({ where: { id: t.medalId } })).drawOwedAt;
  const drawnNow = async (t: Club) => (JSON.parse((await prisma.event.findUniqueOrThrow({ where: { id: t.eventId } })).bracketDraw) as string[]).map((id) => Object.keys(t.id).find((w) => t.id[w] === id));

  it("Cal's card is the best of the three: he has a match with Ann now and Ben is alone, so nothing is recorded, and the new draw is there to be looked at", async () => {
    const t = await correctedWhileBusy("Cal");
    const answer = await record(t, 1, "Cal");
    expect(answer).toEqual({ ok: false, error: expect.stringMatching(/so nothing was recorded\. Reload to see the draw as it is\.$/) });
    expect(await results(t)).toEqual([]);
    expect({ drawn: await drawnNow(t), inB: await inB(t), owed: await owed(t) }).toEqual({ drawn: ["Cal", "Ann", "Ben"], inB: ["Ben"], owed: null });
    expect(await linesOf(t)).toContain(CHANGED);
    expect(await withoutAMatch(t)).toEqual([]);
    // Asked once: the press that follows on the draw as it now is records the one who is alone.
    expect(await record(t, 1, "Ben")).toEqual({ ok: true, said: expect.any(String) });
    expect(await results(t)).toEqual(["consolation-0-0 Ben"]);
  });

  it("Ben's card is the best of the three: the first two change places and Cal is still alone, so he is recorded, and the answer says that the draw has changed", async () => {
    const t = await correctedWhileBusy("Ben");
    expect(await record(t, 1, "Cal")).toEqual({ ok: true, said: expect.any(String), draw: CHANGED });
    expect({ results: await results(t), drawn: await drawnNow(t), owed: await owed(t) }).toEqual({ results: ["consolation-0-0 Cal"], drawn: ["Ben", "Ann", "Cal"], owed: null });
  });

  // The medal decided who is in each flight. Whether the players have been shown the draw has nothing to do with it.
  it("never launched: with the medal closed Cal is told of as alone, by the close too, and can be recorded; with the medal still open he is not", async () => {
    const t = await tournament({ mode: "split", field: ["Ann", "Ben", "Cal"], open: true });
    await prisma.event.update({ where: { id: t.eventId }, data: { status: "draft", launchedAt: null } });
    expect(await inB(t), "SET-UP: he is the only one in Flight B").toEqual(["Cal"]);
    expect(await saidOf(t, "Cal"), "the medal is still open").toEqual(NOTHING);
    const close: Answer = await setRoundClosed(t.medalId, true, true);
    taken(close, "SET-UP: the medal closes");
    expect(short(close.said ?? ""), "the close").toContain("Flight B has one player, Cal, so there is no match to play.");
    expect(await saidOf(t, "Cal"), "the medal is closed").toEqual({ ...TOLD, door: true, results: ["consolation-0-0 Cal"] });
  });

  // No round before it decides who is in: the entries do, and they may still come until the tournament is launched.
  it("CONTROL a straight knockout: before the launch nobody is told that Cal has no match; launched, he is told of and can be recorded", async () => {
    const t = await tournament({ mode: "split", field: ["Ann", "Ben", "Cal"], open: true });
    await prisma.stage.delete({ where: { id: t.medalId } });
    await prisma.event.update({ where: { id: t.eventId }, data: { status: "draft", launchedAt: null } });
    expect(await inB(t), "SET-UP: he is the only one in Flight B").toEqual(["Cal"]);
    expect(await saidOf(t, "Cal"), "not launched").toEqual(NOTHING);
    await prisma.event.update({ where: { id: t.eventId }, data: { status: "live", launchedAt: new Date() } });
    expect(await saidOf(t, "Cal"), "launched").toEqual({ ...TOLD, door: true, results: ["consolation-0-0 Cal"] });
  });

  it("a plate whose main draw has one card in so far: he is not told he has no match", async () => {
    const t = await tournament({ mode: "plate", field: [...OTHER_FOUR], open: true });
    await prisma.scorecard.deleteMany({ where: { eventId: t.eventId, playerId: { in: ["Ben", "Cal", "Gus"].map((w) => t.id[w]) } } });
    const hers = myTie(bracketDraws((await stateOf(t)).brackets), t.id.Ann);
    expect(hers, "SET-UP: he is in the draw").not.toBeNull();
    expect(myTieLine(hers!)).not.toContain("no match to play");
  });
});

describe("the review's lesser points", () => {
  /**
   * L1. No press brings a knockout here today without a first flight of one or a title left vacant, and each of those has its own answer;
   * so the places are given to the honours board as a later change might give them, on a real tournament with nobody of either kind.
   */
  it("L1: the best place in a knockout is 2nd: nobody is proposed, and the committee may name one of them; completed before the rule's day it keeps its proposal", async () => {
    expect(THE_DAY, "the rule has a day, FLIGHT_OF_ONE_RULE_ON").not.toBeNaN();
    const t = await tournament({ flights: [["Eve", "Fay"], ["Gil", "Hal"]] });
    await wins(t, `${KEY[0]}-0-0`, "Eve", "Fay");
    await wins(t, `${KEY[1]}-0-0`, "Gil", "Hal");
    await completed(t);
    expect(await honours(t), "CONTROL: somebody is 1st").toMatchObject({ ok: true, playerId: t.id.Eve });
    placesGiven = { eventId: t.eventId, places: ["Fay", "Gil", "Hal"].map((w, i) => ({ playerId: t.id[w], name: `${TAG} ${w}`, rank: i + 2 })) };
    try {
      expect(await honours(t), "nobody is 1st").toMatchObject({ ok: false, reason: "unsettled" });
      expect(await mayBeNamed(t)).toEqual(["Fay", "Gil", "Hal"]);
      await completed(t, new Date(THE_DAY - 60_000));
      expect(await honours(t), "read out before the day").toMatchObject({ ok: true, playerId: t.id.Fay });
    } finally {
      placesGiven = null;
    }
  });

  it("L2: she is the only player left in the whole knockout: there is no flight to move her to and the door records nobody, so the panel says neither and has no press", async () => {
    const t = await tournament({ flights: [["Ann", "Ben"], ["Dee", "Ida"]], open: true });
    for (const who of ["Ann", "Ben", "Ida"]) expect(await removeSignup(t.id[who]), `SET-UP: ${who} withdraws`).toMatchObject({ ok: true, outcome: "withdrawn" });
    taken(await setRoundClosed(t.medalId, true, true), "SET-UP: the medal closes");
    expect((await record(t, 1)).ok, "the door").toBe(false);
    const shown = await panel(t);
    expect(shown, "CONTROL: the panel is drawn, and she is on it").toContain("Dee");
    expect([shown.includes("there is no match to play"), shown.includes(PRESS)]).toEqual([false, false]);
  });

  it("L4: once she is recorded the draw says she won, to staff and to players, and no longer that she has no match; taken back, it says that again", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    const said = async () => {
      const drawn = [await page(t, true), await page(t, false)];
      return drawn.map((words) => ({ won: words.includes("Dee won Flight A without a match."), alone: words.includes("No match to play") }));
    };
    taken(await record(t, 0), "she is recorded");
    expect(await said(), "recorded: staff, players").toEqual([{ won: true, alone: false }, { won: true, alone: false }]);
    taken(await takeBack(t, 0), "and it is taken back");
    expect(await said(), "taken back: staff, players").toEqual([{ won: false, alone: true }, { won: false, alone: true }]);
  });

  it("L9: the medal has never been closed: she is not recorded, and it is not said to be open AGAIN", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE], open: true });
    const answer = await record(t, 1);
    expect(answer.ok).toBe(false);
    expect(answer.error).toMatch(/^(.+) is not closed yet, so this draw may still change\. Close \1 first, then record the result\.$/);
    expect(await results(t)).toEqual([]);
  });

  /** "The flight then goes: no draw, no prize line, no place kept." Two ways it goes. */
  it.each([
    { how: "she is moved out of it", open: false, goes: async (t: Club) => taken(await moveFlightPlayer(t.id.Dee, 0), "she is moved") },
    {
      how: "she left before the draw was published, and it is published",
      open: true,
      goes: async (t: Club) => {
        expect(await removeSignup(t.id.Dee), "she withdraws").toMatchObject({ ok: true, outcome: "withdrawn" });
        taken(await setRoundClosed(t.medalId, true, true), "the medal closes");
      },
    },
  ])("L6: Flight B has gone ($how): its prize lines go with it, and every other line stays as it was", async ({ open, goes }) => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE], open });
    const lines = async () => (await prisma.prize.findMany({ where: { eventId: t.eventId }, orderBy: { position: "asc" } })).map((p) => `${p.category} ${p.amount}`);
    const stay = ["Winner 40", "Flight A — Winner 30", "Best gross 20"];
    for (const [position, [category, amount]] of ([["Winner", 40], ["Flight A — Winner", 30], ["Best gross", 20], ["Flight B — Winner", 15], ["Flight B — Runner-up", 5]] as const).entries())
      await prisma.prize.create({ data: { eventId: t.eventId, position, category, amount } });
    await goes(t);
    expect(await labels(t), "SET-UP: it has gone").toEqual(["Flight A"]);
    expect(await lines()).toEqual(stay);
  });
});

/** Three answers given while the eighth sheet of 24 Dec 2026 was built. The sheet's own rows are `a-flight-of-one-her-prizes-and-the-news.audit.test.ts`'s. */
describe("prizes: a skill prize, a line won already, and a flight said to be the tournament's own", () => {
  const offered = async (t: Club, lines: string[]) => {
    for (const [position, category] of lines.entries()) await prisma.prize.create({ data: { eventId: t.eventId, position, category, amount: 10 } });
  };
  const give = async (t: Club, category: string, who: string) => {
    const { id } = await prisma.prize.findFirstOrThrow({ where: { eventId: t.eventId, category }, select: { id: true } });
    taken(await setPrizeWinner(id, t.id[who]), `SET-UP: "${category}" is given to ${who}`);
  };
  const held = async (t: Club) =>
    Object.fromEntries((await prisma.prize.findMany({ where: { eventId: t.eventId }, orderBy: { position: "asc" } })).map((p) => [p.category, Object.keys(t.id).find((w) => t.id[w] === p.winnerId) ?? "nobody"]));
  /** The tournament's own flights, as the Flights screen stores them: the first takes the place of the one that held everybody. */
  const itsOwnFlights = async (t: Club, [first, second]: [string, string]) => {
    await prisma.group.updateMany({ where: { eventId: t.eventId }, data: { name: first } });
    const { id: groupId } = await prisma.group.create({ data: { eventId: t.eventId, name: second, position: 1 } });
    await prisma.player.update({ where: { id: t.id.Dee }, data: { groupId } });
  };

  // The tape, or the hole, decided each of these. That its name says "winner" makes it no prize for 1st place.
  it("she is recorded in the first flight: a skill prize whose name says winner is not asked again, and the prize for 1st is", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    const skill = ["Longest drive winner", "Nearest the pin champion", "Twos winner", "Flight A — Longest drive winner"];
    await offered(t, ["Winner", ...skill]);
    for (const category of ["Winner", ...skill]) await give(t, category, "Hal");
    taken(await record(t, 0), "she is recorded");
    expect(await held(t)).toEqual({ Winner: "nobody", ...Object.fromEntries(skill.map((category) => [category, "Hal"])) });
  });

  // By hand. Dee is recorded in Flight B, the first flight still drawn, so two places move from nobody to her: 1st in the tournament and
  // 1st in Flight B. A Ladies winner, a Seniors champion and the nearest to a line are neither; and Flight C went when the field was divided again.
  it("she is recorded, and Eve holds eight prizes: the four for 1st are asked again, and a line with a word that says something else stands", async () => {
    const t = await tournament({ flights: [[], ONE, FOUR], names: ["Flight A", "Flight B", "Flight D"] });
    await plays(t, 2, FOUR);
    const asked = ["Winner", "1st place", "Overall champion", "Flight B — Winner"];
    const stand = ["Ladies winner", "Seniors champion", "Nearest the line winner", "Flight C — Winner"];
    await offered(t, [...asked, ...stand]);
    for (const category of [...asked, ...stand]) await give(t, category, "Eve");
    taken(await record(t, 1), "she is recorded");
    expect(await held(t)).toEqual({ ...Object.fromEntries(asked.map((category) => [category, "nobody"])), ...Object.fromEntries(stand.map((category) => [category, "Eve"])) });
  });

  // The flight that has gone is called by one of the very words. Its line is still no prize for 1st in the tournament.
  it("the First flight has gone, and its Winner line has a winner: that line stands, and the tournament's is asked again", async () => {
    const t = await tournament({ flights: [[], ONE, FOUR], names: ["First flight", "Second flight", "Third flight"] });
    await plays(t, 2, FOUR);
    const lines = ["Winner", "First flight — Winner"];
    await offered(t, lines);
    for (const category of lines) await give(t, category, "Eve");
    taken(await record(t, 1), "she is recorded");
    expect(await held(t)).toEqual({ Winner: "nobody", "First flight — Winner": "Eve" });
  });

  // Called by a word that says 1st and nothing that says flight: only the division, which still names it, tells its line from the tournament's.
  it("the flight that has gone was called Champions, and its Winner line has a winner: that line stands, and the tournament's is asked again", async () => {
    const t = await tournament({ flights: [[], ONE, FOUR], names: ["Champions", "Flight B", "Flight C"] });
    await plays(t, 2, FOUR);
    const lines = ["Winner", "Champions — Winner"];
    await offered(t, lines);
    for (const category of lines) await give(t, category, "Eve");
    taken(await record(t, 1), "she is recorded");
    expect(await held(t)).toEqual({ Winner: "nobody", "Champions — Winner": "Eve" });
  });

  // "First" is the flight's name here and no place in it: only the line that says winner is for 1st.
  it("she is recorded in a flight called First flight: a line of it whose words do not say the place stands", async () => {
    const t = await tournament({ flights: [ONE, FOUR], names: ["First flight", "Second flight"] });
    await plays(t, 1, FOUR);
    const lines = ["First flight — Winner", "First flight — The committee's choice"];
    await offered(t, lines);
    for (const category of lines) await give(t, category, "Hal");
    taken(await record(t, 0), "she is recorded");
    expect(await held(t)).toEqual({ [lines[0]]: "nobody", [lines[1]]: "Hal" });
  });

  // The measured prize is given once the one Final is in, and that result is then taken back, so the flights may be changed again.
  it("her flight goes, and the tournament has its own of that name: a line with a winner is said once, as won, and only the other as the tournament's own", async () => {
    const t = await tournament({ flights: [["Ann", "Ben"], ONE] });
    await itsOwnFlights(t, ["A", "B"]);
    await offered(t, ["Flight B — Nearest the pin", "Flight B — Winner"]);
    await wins(t, `${KEY[0]}-0-0`, "Ann", "Ben");
    await give(t, "Flight B — Nearest the pin", "Ann");
    taken(await knockoutResults.undoTieResult({ key: `${KEY[0]}-0-0`, players: [t.id.Ann, t.id.Ben], showed: t.id.Ann }), "SET-UP: the Final is taken back");
    const answer: Answer = await moveFlightPlayer(t.id.Dee, 0);
    taken(answer, "she is moved");
    expect(answer.said).toBe("The prize “Flight B — Nearest the pin” already has a winner, so it stays on Prizes. The prize “Flight B — Winner” stays: the tournament has its own Flight B. Check it on Prizes.");
    expect(await held(t)).toEqual({ "Flight B — Nearest the pin": "Ann", "Flight B — Winner": "nobody" });
  });

  it.each([
    { how: "one line", lines: ["Championship flight — Winner"], said: "The prize “Championship flight — Winner” stays: the tournament has its own Championship flight. Check it on Prizes." },
    {
      how: "two",
      lines: ["Championship flight — Winner", "Championship flight — Runner-up"],
      said: "2 prize lines named for the Championship flight stay: the tournament has its own Championship flight. Check them on Prizes.",
    },
  ])("the Championship flight goes ($how), and the tournament has its own: \"its own\" is never followed by \"the\"", async ({ lines, said }) => {
    const names: [string, string] = ["Championship flight", "First flight"];
    const t = await tournament({ flights: [ONE, FOUR], names });
    await itsOwnFlights(t, names);
    await offered(t, lines);
    const answer: Answer = await moveFlightPlayer(t.id.Dee, 1);
    taken(answer, "she is moved");
    expect(answer.said).toBe(said);
    expect(Object.keys(await held(t))).toEqual(lines);
  });
});

/**
 * COMPLETE, THEN REOPEN, WITH A PLAYER WHO HAS LEFT STILL IN A FLIGHT (the Golf Product Lead's ruling of 24 Dec 2026, tenth sheet, item 4,
 * rows FL-1 to FL-6). Written before the cure. Complete closes the open medal and moves nobody; reopened, the draw is checked before the
 * next result is recorded, and the check takes out whoever had left exactly as closing the medal would have.
 *
 * Ann, Ben, Cal and Gus are Flight A. Ida and Dee are Flight B, and Ida withdraws while the medal is open. Closing it would have left Dee
 * alone, so that is what the check leaves.
 */
describe("FL: a player leaves a flight, the tournament is completed with the medal open, and it is reopened", () => {
  const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
  const ALONE = "Flight B has one player, Dee, so there is no match to play. Move Dee to another flight, or record Dee as the winner of Flight B.";
  const HERS = ["Dee", "Ida"];
  const started = async (leaves: string[], a: string[] = OTHER_FOUR) => {
    const t = await tournament({ flights: [a, ["Ida", "Dee"]], open: true });
    for (const w of leaves) await statusOf(t, w, "withdrawn");
    return t;
  };
  const completes = async (t: Club) => expect(await completeAnyway((yes) => setEventStatus(t.eventId, "completed", true, yes)), "SET-UP: completed").toEqual({ ok: true });
  const reopens = async (t: Club) => expect(await setEventStatus(t.eventId, "live"), "SET-UP: reopened").toMatchObject({ ok: true });
  const reopened = async (leaves: string[], a: string[] = OTHER_FOUR) => {
    const t = await started(leaves, a);
    await completes(t);
    await reopens(t);
    return t;
  };
  /** Each flight as it is written down. */
  const division = async (t: Club) => {
    const { bracketDraw } = await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } });
    const { flights } = JSON.parse(bracketDraw) as { flights: { playerIds: string[] }[] };
    return flights.map((f) => f.playerIds.map((p) => Object.keys(t.id).find((w) => t.id[w] === p) ?? p).sort());
  };
  /** Whether the staff Bracket shows the line, and Check the draw with it: the page's own two questions. */
  const notChecked = async (t: Club) => {
    const s = await stateOf(t);
    return s.event.status !== "completed" && s.stages.some((r) => r.drawOwedAt) && drawMayBeChecked(s.event, s.stages);
  };
  const changedLines = async (t: Club) => (await linesOf(t)).filter((l) => l.startsWith(CHANGED));
  const beatsGus = (t: Club) => recordTieResult({ key: `${KEY[0]}-0-0`, players: [t.id.Ann, t.id.Gus], winnerId: t.id.Ann, how: "played", margin: "3&2", showed: "" });

  it("FL-1 and FL-4: Check the draw takes Ida out, Flight A is as it was, and the answer says that Dee has nobody to play", async () => {
    const t = await started(["Ida"]);
    await completes(t);
    expect(await division(t), "completing moved nobody").toEqual([OTHER_FOUR, HERS]);
    expect({ line: await notChecked(t), press: (await knockoutResults.checkTheDraw()).ok }, "never while it is completed").toEqual({ line: false, press: false });
    await reopens(t);
    expect({ line: await notChecked(t), flights: await division(t) }, "reopened, and not checked yet").toEqual({ line: true, flights: [OTHER_FOUR, HERS] });
    const answer: Answer = await knockoutResults.checkTheDraw();
    taken(answer, "Check the draw");
    expect(short(answer.said ?? "")).toBe(`${CHANGED} ${ALONE}`);
    expect({ line: await notChecked(t), flights: await division(t) }).toEqual({ line: false, flights: [OTHER_FOUR, ["Dee"]] });
    expect(await changedLines(t), "once on the record").toHaveLength(1);
    taken(await record(t, 1), "and she can be recorded, as after a close");
  });

  it("FL-2: a winner is pressed in Flight A before any check: the draw is asked first, the result is recorded on it, and the answer says the draw changed", async () => {
    const t = await reopened(["Ida"]);
    expect(await beatsGus(t)).toMatchObject({ ok: true, draw: CHANGED });
    expect({ results: await results(t), flights: await division(t), line: await notChecked(t) }).toEqual({ results: ["winners-0-0 Ann"], flights: [OTHER_FOUR, ["Dee"]], line: false });
    expect(await changedLines(t)).toEqual([CHANGED]);
  });

  it("the press that records Dee as the winner of her flight asks first as well, and she is recorded", async () => {
    const t = await reopened(["Ida"]);
    expect(await record(t, 1)).toEqual({ ok: true, said: expect.any(String), draw: CHANGED });
    expect({ results: await results(t), flights: await division(t) }).toEqual({ results: ["consolation-0-0 Dee"], flights: [OTHER_FOUR, ["Dee"]] });
  });

  it("FL-3: a result was in before Complete: nothing is owed, nothing moves, and Dee's tie is settled as a walkover", async () => {
    const t = await started([]);
    taken(await setRoundClosed(t.medalId, true, true), "SET-UP: the medal closes");
    taken(await beatsGus(t), "SET-UP: a result in Flight A");
    taken(await setRoundClosed(t.medalId, false), "SET-UP: the medal opens again");
    await statusOf(t, "Ida", "withdrawn");
    await completes(t);
    await reopens(t);
    expect({ line: await notChecked(t), flights: await division(t) }).toEqual({ line: false, flights: [OTHER_FOUR, HERS] });
    taken(await recordTieResult({ key: `${KEY[1]}-0-0`, players: [t.id.Dee, t.id.Ida], winnerId: t.id.Dee, how: "walkover", showed: "" }), "Dee goes through by walkover");
    expect({ flights: await division(t), changed: await changedLines(t) }).toEqual({ flights: [OTHER_FOUR, HERS], changed: [] });
  });

  /**
   * STROKES GIVEN FOR THE KNOCKOUT, once Complete has closed its round and the tournament is reopened (24 Dec 2026). The same press asks the
   * draw, as any change to a closed round does, and that asks who qualified: never who has left a flight the players have been shown.
   */
  const knockoutRound = (t: Club) => prisma.stage.findFirstOrThrow({ where: { eventId: t.eventId, type: "Bracket Stage" } });
  const strokesForDee = async (t: Club) => {
    const round = await knockoutRound(t);
    expect(round.closedAt, "SET-UP: Complete closed the knockout's round, and Reopen opens none").not.toBeNull();
    expect(await tournamentActions.setRoundHandicapOverride(round.id, t.id.Dee, 5), "five strokes for Dee").toEqual({ ok: true });
    expect(await prisma.roundHandicap.count({ where: { stageId: round.id, playerId: t.id.Dee, override: 5 } }), "and they are given").toBe(1);
  };
  const asItWas = async (t: Club) => ({ owed: (await knockoutRound(t)).drawOwedAt, line: await notChecked(t), flights: await division(t), changed: await changedLines(t) });
  const STANDS = { owed: null, line: false, flights: [OTHER_FOUR, HERS], changed: [] };

  it("FL-3 and strokes are then given for the knockout: the flights a result has fixed stand, and Ida keeps her place", async () => {
    const t = await started([]);
    taken(await setRoundClosed(t.medalId, true, true), "SET-UP: the medal closes");
    taken(await beatsGus(t), "SET-UP: a result in Flight A");
    taken(await setRoundClosed(t.medalId, false), "SET-UP: the medal opens again");
    await statusOf(t, "Ida", "withdrawn");
    await completes(t);
    await reopens(t);
    await strokesForDee(t);
    expect(await asItWas(t)).toEqual(STANDS);
  });

  it("no result is in, and the medal was closed by its own press before Ida left: strokes given for the knockout move nobody either", async () => {
    const t = await started([]);
    taken(await setRoundClosed(t.medalId, true, true), "SET-UP: the medal closes, and the players see the draw");
    await statusOf(t, "Ida", "withdrawn");
    await completes(t);
    await reopens(t);
    expect(await asItWas(t), "SET-UP: nothing is owed").toEqual(STANDS);
    await strokesForDee(t);
    expect(await asItWas(t)).toEqual(STANDS);
  });

  // No press leaves this mark now, so it is written by hand: the check does not trust it over the result.
  it("the knockout's round is marked though a result has fixed the flights: the check takes the mark off and moves nobody", async () => {
    const t = await started([]);
    taken(await setRoundClosed(t.medalId, true, true), "SET-UP: the medal closes");
    taken(await beatsGus(t), "SET-UP: a result in Flight A");
    await statusOf(t, "Ida", "withdrawn");
    await prisma.stage.update({ where: { id: (await knockoutRound(t)).id }, data: { drawOwedAt: new Date() } });
    expect(await notChecked(t), "SET-UP: the Bracket offers the check").toBe(true);
    expect(await knockoutResults.checkTheDraw()).toEqual({ ok: true, said: "The draw stands." });
    expect(await asItWas(t)).toEqual(STANDS);
  });

  // The low point of the second review: Complete's mark was of the division before this one, and the next result would have asked it.
  it("reopened, and the field is divided again: nothing is owed on the new flights, so Ida, who leaves after that, keeps her place", async () => {
    const t = await reopened([]);
    expect(await notChecked(t), "SET-UP: the old flights are owed a check").toBe(true);
    taken(await divideIntoFlights("handicap", [4, 2]), "the field is divided again");
    expect(await asItWas(t), "the same six in the same two flights, and no check owed").toEqual(STANDS);
    await statusOf(t, "Ida", "withdrawn");
    const answer: Answer = await beatsGus(t);
    taken(answer, "a winner is pressed in the first flight");
    expect(answer.draw, "and nothing is said of the draw").toBeUndefined();
    expect(await asItWas(t)).toEqual(STANDS);
  });

  it("CONTROL reopened, and one player is moved: it is the same division, so it is still owed the check Complete left", async () => {
    const t = await reopened([]);
    taken(await moveFlightPlayer(t.id.Gus, 1), "Gus is moved to Flight B");
    expect(await division(t)).toEqual([["Ann", "Ben", "Cal"], ["Dee", "Gus", "Ida"]]);
    expect({ owed: (await knockoutRound(t)).drawOwedAt, line: await notChecked(t) }).toEqual({ owed: expect.any(Date), line: true });
  });

  /**
   * One bracket of six, its own round closed, and a score for it that came in while the tournament was busy: that marks the round
   * (`markTheDrawOwed`), written by hand here because no press can be made busy at will. The Committee then turns the knockout to flights
   * and divides it, before anybody checks the draw. Ida leaves after the players have seen the flights, so she keeps her place.
   */
  it("the knockout's round was marked while it was one bracket, and it is then divided into flights: the division owes no check, and a result moves nobody", async () => {
    const t = await tournament({ mode: "split", field: [...OTHER_FOUR, ...HERS] });
    await prisma.stage.update({ where: { id: (await knockoutRound(t)).id }, data: { closedAt: new Date(), drawOwedAt: new Date() } });
    expect(await notChecked(t), "SET-UP: the Bracket offers the check").toBe(true);
    taken(await openCorrection("rounds", "The knockout was to be in flights"), "SET-UP: the correction opens");
    taken(await setBracketMode("flights"), "the knockout is turned to flights");
    taken(await divideIntoFlights("handicap", [4, 2]), "and divided");
    expect(await asItWas(t), "a division just made is owed nothing").toEqual(STANDS);
    await statusOf(t, "Ida", "withdrawn");
    expect(await beatsGus(t), "Flight A plays, and is told nothing of the draw").toEqual({ ok: true, said: expect.any(String) });
    expect(await asItWas(t), "Ida was taken out of a draw the players had seen, where Dee has a walkover").toEqual(STANDS);
  });

  it("FL-5: completed and reopened twice: one check, and the same flights; completed and reopened once more, there is nothing to check", async () => {
    const t = await reopened(["Ida"]);
    await completes(t);
    await reopens(t);
    expect(await notChecked(t), "still to be checked").toBe(true);
    expect(short((await knockoutResults.checkTheDraw()).said ?? "")).toBe(`${CHANGED} ${ALONE}`);
    await completes(t);
    await reopens(t);
    expect({ line: await notChecked(t), flights: await division(t), changed: (await changedLines(t)).length }).toEqual({ line: false, flights: [OTHER_FOUR, ["Dee"]], changed: 1 });
  });

  it("FL-6 CONTROL nobody has left: the check finds the draw as it was, and nothing goes on the record of it", async () => {
    const t = await reopened([]);
    const lines = (await linesOf(t)).length;
    expect(await knockoutResults.checkTheDraw()).toEqual({ ok: true, said: "The draw stands." });
    expect({ line: await notChecked(t), flights: await division(t), added: (await linesOf(t)).length - lines }).toEqual({ line: false, flights: [OTHER_FOUR, HERS], added: 0 });
  });

  // `planWithoutLeavers`: a flight with two or more still to play is left as it stands, and the tie is a walkover. A close does the same.
  it("he leaves a flight of four: the check leaves him where a close would, in his tie, for his opponent to go through", async () => {
    const t = await reopened(["Gus"]);
    expect(await knockoutResults.checkTheDraw()).toEqual({ ok: true, said: "The draw stands." });
    expect(await division(t)).toEqual([OTHER_FOUR, HERS]);
  });

  it("the medal is opened again before anybody checks: there is nothing to check until it is closed, and closing it is the check", async () => {
    const t = await reopened(["Ida"]);
    taken(await setRoundClosed(t.medalId, false), "the medal opens");
    expect(await notChecked(t), "its close will ask").toBe(false);
    const close: Answer = await setRoundClosed(t.medalId, true, true);
    taken(close, "the medal closes");
    expect(short(close.said ?? "")).toContain(ALONE);
    expect({ line: await notChecked(t), flights: await division(t) }).toEqual({ line: false, flights: [OTHER_FOUR, ["Dee"]] });
  });

  // A score moves nobody in a division, so a round marked for one shows no line and is no check of the flights.
  it("CONTROL a card came in while the tournament was busy: the medal is marked, and there is no line on a division", async () => {
    const t = await started([]);
    taken(await setRoundClosed(t.medalId, true, true), "SET-UP: the medal closes");
    await statusOf(t, "Ida", "withdrawn");
    await prisma.stage.update({ where: { id: t.medalId }, data: { drawOwedAt: new Date() } });
    expect(await notChecked(t)).toBe(false);
    expect(await beatsGus(t)).toEqual({ ok: true, said: expect.any(String) });
    expect(await division(t), "Ida left after the draw was shown, so she keeps her place").toEqual([OTHER_FOUR, HERS]);
  });

  // Two flights BY NUMBER, never shown to the players: there is no division written down for anybody to be left in.
  it("two flights by number: reopened, whoever left is out of the draw already, and there is nothing to check", async () => {
    const t = await tournament({ mode: "split", field: [...OTHER_FOUR, ...FOUR], open: true });
    await statusOf(t, "Hal", "withdrawn");
    await completes(t);
    await reopens(t);
    const drawn = bracketDraws((await stateOf(t)).brackets).flatMap((d) => (d.view.rounds[0]?.matches ?? []).flatMap((m) => [m.a, m.b])).filter((s) => s.playerId).map((s) => short(s.name));
    expect({ line: await notChecked(t), drawn: drawn.sort() }).toEqual({ line: false, drawn: ["Ann", "Ben", "Cal", "Eve", "Fay", "Gil", "Gus"] });
  });
});
