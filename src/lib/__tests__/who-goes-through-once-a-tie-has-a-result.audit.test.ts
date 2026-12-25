import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * CHANGING WHO GOES THROUGH, ONCE THE KNOCKOUT IS DRAWN (the Golf Product Lead's three rulings of 20 Dec 2026), on real rows, pressed
 * at the two doors: Top N overall and Per flight or Overall (`setQualifyMode`), and Top N of each flight (`setQualifyPerGroup`).
 *
 *   r  a tie has a result: refused in the ruled words, asked BEFORE the committee correction, asked again under the lock where it is
 *      saved, and nothing at all is written. A completed tournament answers first, in its own words;
 *   w  a player has REPORTED a tie and the club has not answered: that tie counts as played, so it is refused, saying that who goes
 *      through was not changed (D1, 23 Dec 2026) and naming every tie reported; asked again under the lock where it is saved. Turned
 *      down, the same press is taken;
 *   s  the same number again, or the number that is not in use, is never refused, and never draws again;
 *   d  no tie has a result: drawn again, said at the press, and one line of Recent changes, `knockout.arrangement`: the number, then
 *      what the press said without what to do about it. Flights already divided stay, and it says so;
 *   n  nothing the players hold has moved: nothing is said. And by hand, the setting a draw was made with is written down with it,
 *      at the press and at the close, for the next close to ask;
 *   c  two landing together: two presses, a press and a tie's first result, and a close and a press.
 *
 * Every draw expected is worked by hand from the ruling's order, and no order expected is the order of entry.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/who-goes-through-once-a-tie-has-a-result.audit.test.ts
 */
/** What the test lands as the app writes who goes through, or as it writes the draw (`at`). Asked once; `ran` says it was. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), landing: null as null | Promise<unknown>, ran: 0, at: "number" as "number" | "draw" }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  /**
   * The other write lands before this one where nothing holds it back. Where this save holds the tournament's row, the other waits for
   * it, as it would from another phone: then this one goes on after a second, and the other lands when it has finished. Both writes
   * hold it, a close's draw with them: whatever is awaited on `landing` afterwards has had its turn.
   */
  const land = async (data: object) => {
    const run = meanwhile.run;
    const here = meanwhile.at === "draw" ? "bracketDraw" in data : "qualifyOverall" in data || "qualifyPerGroup" in data;
    if (!run || !here) return;
    meanwhile.run = null;
    meanwhile.ran += 1;
    const landing = run();
    meanwhile.landing = landing;
    landing.catch(() => {});
    await Promise.race([landing, new Promise((r) => setTimeout(r, 1_000))]);
  };
  return {
    prisma: new Client().$extends({
      query: {
        event: {
          async update({ args, query }) {
            await land(args.data);
            return query(args);
          },
          async updateMany({ args, query }) {
            await land(args.data);
            return query(args);
          },
        },
      },
    }),
  };
});
/** The address the press came from, where a row needs the redesigned screens shown; none is a press with no request, as everywhere else. */
const asked = vi.hoisted(() => ({ search: null as null | string }));
vi.mock("next/headers", async (original) => {
  const own = await original<typeof import("next/headers")>();
  return { ...own, headers: async () => (asked.search === null ? own.headers() : new Headers({ "x-search": asked.search })) };
});
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/services/push", async (original) => ({ ...(await original<typeof import("@/lib/services/push")>()), sendPushTo: async () => {} }));

import { clearFlights, divideIntoFlights, openCorrection, rejectBracketReport, setBracketWinner, setQualifyMode, setQualifyPerGroup, setRoundClosed } from "@/app/actions/tournament";
import { drawMadeWith, parseBracketDraw } from "@/lib/domain/bracket";
import { parseFlightPlan } from "@/lib/domain/bracket-flights";
import { loadEventStateUncached } from "../services/tournament";
import { saveWhoGoesThrough } from "../services/who-goes-through";
import { byHand, dayFromNow, knockout, knockoutDrawClub, medal, type Club, type Figure, type SetUp } from "./knockout-draw-club";
import { reportOnThePage } from "./report-on-the-page";

const TAG = "zz-who-goes-through";
const rows = new PrismaClient();
const club = knockoutDrawClub(rows, TAG);

type Role = "admin" | "assistant";
const signedIn = (t: Club, role: Role = "admin") => {
  session = { eventId: t.eventId, email: `${TAG}.${role}@example.invalid`, viewRole: role, name: `zz ${role}`, role, userId: "zz", accountId: "" };
};
const correction = async () => expect(await openCorrection("rounds", "The committee set it up wrongly"), "the correction opens").toEqual({ ok: true });
const close = async (t: Club, round = 0): Promise<string> => {
  const answer = await setRoundClosed(t.stages[round], true, true);
  expect(answer.ok, `the round closes: ${answer.error ?? ""}`).toBe(true);
  return answer.said ?? "";
};
/** A press's whole answer. What the draw answered is not in it today, so it is read as any key of it. */
const told = (answer: object) => {
  const { ok, error = "", said = "", lock } = answer as { ok: boolean; error?: string; said?: string; lock?: unknown };
  return { ok, error, said, lock };
};
const taken = (said = "") => ({ ok: true, error: "", said, lock: undefined });

const REFUSAL = "This knockout has results, so who goes through was not changed. Clear the results on the Bracket first.";
const HAND = "The draw has changed. Round 1 was scored by hand, so it takes the players by handicap, lowest first. Check on the Bracket that the right ones are in it, then tell the players.";
const HAND_RECORD = "The draw has changed. Round 1 was scored by hand, so it takes the players by handicap, lowest first.";
const DRAWN = "The draw has changed. Look at the Bracket and tell the players.";
const DRAWN_RECORD = "The draw has changed.";
const LEVEL = "Players are level for the last qualifying place, so the draw waits until that is settled.";
const KEPT = "Fewer than two players hold a qualifying place on the scores as they stand, so the draw is kept as it was. It is checked again as scores go in.";
const FLIGHTS_STAY = "The flights stay as they were divided, so the new number is not used yet. To use it, the Organizer presses Start again on the Bracket and divides the field again.";
const FLIGHTS_STAY_TEE_TIMES = "The flights stay as they were divided, so the new number is not used yet. To use it, the Organizer presses Start again on Tee times & draw and divides the field again.";
/** The two sentences of a card with no stroke index, said wherever its round cannot be worked out (`boardWaitsWords`). */
const CARD = "Round 1's net scores can't be worked out yet: zz Links has no stroke index on its card. The scores entered are kept.";
const CARD_AND_THE_DRAW = `${CARD} The draw already made stays as it is until the stroke index is added.`;
const COMPLETED = "Locked because the tournament is completed. Reopen it on the dashboard to change who qualifies.";

/**
 * EIGHT, TWO WAYS. Scored by hand, the handicaps decide: Fay -1.3, Bea 0.8, Hal 9.9, Eve 12.6, Gus 12.6 (entered after Eve), Cal 18.1,
 * Ann 18.4, Dot none. By the medal, the strokes over par do: Fay 0, Bea 2, Eve 4, Hal 6, Cal 8, Ann 10, Dot 12, Gus 14.
 *
 * Two flights of the tournament: A is Ann, Cal, Eve, Gus and B is Bea, Dot, Fay, Hal.
 */
const EIGHT: Record<string, Figure> = { Ann: 18.4, Bea: 0.8, Cal: 18.1, Dot: null, Eve: 12.6, Fay: -1.3, Gus: 12.6, Hal: 9.9 };
const MEDAL = { Ann: 10, Bea: 2, Cal: 8, Dot: 12, Eve: 4, Fay: 0, Gus: 14, Hal: 6 };
const FLIGHTS = { A: ["Ann", "Cal", "Eve", "Gus"], B: ["Bea", "Dot", "Fay", "Hal"] };
const HOW = ["scored by hand", "a medal"] as const;
type How = (typeof HOW)[number];

/** Everybody off nought, so that a net medal is in the order of its strokes, worked in the head. */
const offNought = (field: Record<string, Figure>): Record<string, Figure> => Object.fromEntries(Object.keys(field).map((w) => [w, 0]));
/** The card loses its stroke index, after the draw or the flights were made on it. Answers how to put it back. */
const takeTheIndexOff = async (t: Club) => {
  const where = { id: t.eventId };
  const { customStrokeIndex } = await rows.event.findUniqueOrThrow({ where, select: { customStrokeIndex: true } });
  await rows.event.update({ where, data: { course: "zz Links", customStrokeIndex: JSON.stringify(new Array<number>(18).fill(0)) } });
  return () => rows.event.update({ where, data: { customStrokeIndex } });
};

/** Its qualifying round closed and its draw out, the Organizer signed in. */
const published = async (how: How, more: Partial<SetUp> = {}, scores: Record<string, number> = MEDAL) => {
  const t = await club.tournament({ format: "stroke", rounds: [how === "a medal" ? medal() : byHand(), knockout()], field: EIGHT, ...more });
  signedIn(t);
  if (how === "a medal") await club.cards(t, 0, scores);
  await close(t);
  return t;
};
/** The first tie with two players in it is won by whoever is first in it, pressed on a page that shows nobody as its winner. */
const aResult = async (t: Club, takenBack = false) => {
  const tie = (await loadEventStateUncached(t.eventId))!.brackets.winners.rounds[0].matches.find((m) => m.a.playerId && m.b.playerId)!;
  // The same press on a page that shows him as the winner takes it back; on one that shows nobody it is the result that is in already.
  const showed = takenBack ? tie.a.playerId! : "";
  expect(await setBracketWinner(tie.key, tie.a.playerId!, [tie.a.playerId!, tie.b.playerId!], showed), "the press on the tie is taken").toEqual({ ok: true });
};
const number = async (t: Club) => {
  const { qualifyMode, qualifyOverall, qualifyPerGroup } = await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { qualifyMode: true, qualifyOverall: true, qualifyPerGroup: true } });
  return qualifyMode === "overall" ? `top ${qualifyOverall}` : `top ${qualifyPerGroup} of each flight`;
};

beforeAll(club.open);
afterAll(club.close);

/** Each door changes who goes through: from the top 4 to the top 2, and from the top 2 of each flight to the top 1. */
const DOORS = [
  { door: "Top N overall", more: { flights: FLIGHTS, top: 4 }, press: () => setQualifyMode("overall", 2) },
  { door: "Overall, to Per flight", more: { flights: FLIGHTS, top: 4 }, press: () => setQualifyMode("perFlight", 4) },
  { door: "Per flight, to Overall", more: { flights: FLIGHTS, each: 2, top: 2 }, press: () => setQualifyMode("overall", 2) },
  { door: "Top N of each flight", more: { flights: FLIGHTS, each: 2 }, press: () => setQualifyPerGroup(1) },
];
const ASKED_BY = (["admin", "assistant"] as Role[]).flatMap((role) => [true, false].map((open) => ({ role, open })));

describe.each(HOW)("r: the qualifying round is %s, and a tie has a result", (how) => {
  describe.each(DOORS)("$door", ({ more, press }) => {
    it.each(ASKED_BY)("pressed by the $role, a correction open: $open. Refused in the ruled words, and not a row is written", async ({ role, open }) => {
      const t = await published(how, more);
      await aResult(t);
      if (open) await correction();
      signedIn(t, role);
      const before = await club.everything(t);
      expect(before.results.length, "CONTROL: one tie has a result").toBe(1);
      expect(told(await press())).toEqual({ ok: false, error: REFUSAL, said: "", lock: undefined });
      expect(await club.everything(t)).toEqual(before);
    });
  });

  it("the result is taken back, and the same press is then taken, drawn and said", async () => {
    const t = await published(how);
    await aResult(t);
    await correction();
    const refused = told(await setQualifyMode("overall", 2));
    await aResult(t, true); // the same winner pressed again, on the page that shows him, takes it back
    expect(await rows.bracketWinner.count({ where: { eventId: t.eventId } }), "no tie has a result").toBe(0);
    expect({ refused, taken: told(await setQualifyMode("overall", 2)), ...(await club.draw(t)) }).toEqual({
      refused: { ok: false, error: REFUSAL, said: "", lock: undefined },
      taken: taken(how === "a medal" ? DRAWN : HAND),
      ties: ["Fay v Bea"], byes: [], stored: ["Fay", "Bea"],
    });
  });
});

/** The first tie with two players in it (or the one after it, `nth` 1), reported by whoever is first in it as his win, and waiting. Answers how a sentence names it. */
const aReport = async (t: Club, nth = 0) => {
  const tie = (await loadEventStateUncached(t.eventId))!.brackets.winners.rounds[0].matches.filter((m) => m.a.playerId && m.b.playerId)[nth];
  const reported = { winnerId: tie.a.playerId!, result: "3&2", reportedById: tie.a.playerId!, reportedBy: tie.a.name, players: `${tie.a.playerId}|${tie.b.playerId}` };
  await rows.bracketReport.create({ data: { eventId: t.eventId, key: tie.key, ...reported } });
  return { key: tie.key, named: `${tie.a.name} v ${tie.b.name}` };
};
/** Ruling D1, word for word: what she changed is the number, and an approved report would be a result, refused the next time. */
const REPORTED = (tie: string) => `A result has been reported for ${tie}, so who goes through was not changed. To change it, turn down the report on the Bracket first.`;
const TWO_REPORTED = (first: string, second: string) =>
  `Results have been reported for ${first} and ${second}, so who goes through was not changed. To change it, turn down the reports on the Bracket first.`;

describe.each(HOW)("w: the qualifying round is %s, and a tie is reported and not answered", (how) => {
  it.each(DOORS.flatMap((d) => [true, false].map((open) => ({ ...d, open }))))("$door, a correction open: $open. Refused, the tie named, and not a row is written", async ({ more, press, open }) => {
    const t = await published(how, more);
    const { named } = await aReport(t);
    if (open) await correction();
    const before = await club.everything(t);
    expect({ results: before.results.length, reports: before.reports.length }, "CONTROL: one tie is reported, and none has a result").toEqual({ results: 0, reports: 1 });
    expect(told(await press())).toEqual({ ok: false, error: REPORTED(named), said: "", lock: undefined });
    expect(await club.everything(t)).toEqual(before);
  });

  it("both ties of a draw of four are reported: refused, the two named, and not a row is written", async () => {
    const t = await published(how);
    const [first, second] = [await aReport(t), await aReport(t, 1)];
    await correction();
    const before = await club.everything(t);
    expect({ results: before.results.length, reports: before.reports.length }, "CONTROL: two ties are reported, and none has a result").toEqual({ results: 0, reports: 2 });
    expect(told(await setQualifyMode("overall", 2))).toEqual({ ok: false, error: TWO_REPORTED(first.named, second.named), said: "", lock: undefined });
    expect(await club.everything(t)).toEqual(before);
  });

  /** As for a result below: a report filed between the door's question and the lock is seen by the save alone, so the save is called past the door. */
  it.each([1, 2])("reports in by the time the save holds the tournament: %i. Refused there too, in the same words, and not a row is written", async (count) => {
    const t = await published(how);
    const first = await aReport(t);
    const said = count === 1 ? REPORTED(first.named) : TWO_REPORTED(first.named, (await aReport(t, 1)).named);
    const before = await club.everything(t);
    expect({ results: before.results.length, reports: before.reports.length }, "CONTROL: only reports are waiting").toEqual({ results: 0, reports: count });
    const answer = await saveWhoGoesThrough(t.eventId, { qualifyMode: "overall", qualifyOverall: 2 }, { actor: "zz", flightsOn: "bracket" });
    expect(told(answer)).toEqual({ ok: false, error: said, said: "", lock: undefined });
    expect(await club.everything(t)).toEqual(before);
  });

  it("the report is turned down, and the same press is then taken, drawn and said", async () => {
    const t = await published(how);
    const { key, named } = await aReport(t);
    await correction();
    const refused = told(await setQualifyMode("overall", 2));
    expect(told(await rejectBracketReport(key, await reportOnThePage(rows, t.eventId, key)))).toEqual(taken("Report set aside. The draw stands."));
    expect({ refused, taken: told(await setQualifyMode("overall", 2)), ...(await club.draw(t)) }).toEqual({
      refused: { ok: false, error: REPORTED(named), said: "", lock: undefined },
      taken: taken(how === "a medal" ? DRAWN : HAND),
      ties: ["Fay v Bea"], byes: [], stored: ["Fay", "Bea"],
    });
  });
});

/** One test and no forecasting: the number in use has changed, so it is refused, though all eight are in it either way. */
it.each(HOW)("r: a tie has a result, and Top 8 to Top 9 of a field of eight: refused, and not a row is written (%s)", async (how) => {
  const t = await published(how, { top: 8 });
  await aResult(t);
  await correction();
  const before = await club.everything(t);
  expect(told(await setQualifyMode("overall", 9))).toEqual({ ok: false, error: REFUSAL, said: "", lock: undefined });
  expect(await club.everything(t)).toEqual(before);
});

/**
 * The door asks before the correction, and the save asks again, holding the tournament's row: a first result saved between the two is
 * seen by the second alone. So the save is called here with the result in, past the door.
 */
it.each(HOW)("r: the result is in by the time the save holds the tournament: refused there too, and not a row is written (%s)", async (how) => {
  const t = await published(how);
  await aResult(t);
  const before = await club.everything(t);
  expect(before.results.length, "CONTROL: one tie has a result").toBe(1);
  const answer = await saveWhoGoesThrough(t.eventId, { qualifyMode: "overall", qualifyOverall: 2 }, { actor: "zz", flightsOn: "bracket" });
  expect(told(answer)).toEqual({ ok: false, error: REFUSAL, said: "", lock: undefined });
  expect(await club.everything(t)).toEqual(before);
});

/** "Clear the results on the Bracket first" would send her to another locked door. */
it.each([
  { door: "Top N overall", more: { flights: FLIGHTS, top: 4 }, press: () => setQualifyMode("overall", 2) },
  { door: "Top N of each flight", more: { flights: FLIGHTS, each: 2 }, press: () => setQualifyPerGroup(1) },
])("r: the tournament is completed, a result in it: its own words win, and not a row is written ($door)", async ({ more, press }) => {
  const t = await published("a medal", more);
  await aResult(t);
  await rows.event.update({ where: { id: t.eventId }, data: { status: "completed", completedAt: new Date() } });
  const before = await club.everything(t);
  expect(before.results.length, "CONTROL: one tie has a result").toBe(1);
  const { lock, ...answer } = told(await press());
  expect({ ...answer, by: (lock as { by?: string } | undefined)?.by }).toEqual({ ok: false, error: COMPLETED, said: "", by: "completed" });
  expect(await club.everything(t)).toEqual(before);
});

/** Nine in three flights, by handicap Gil, Ben, Fin, Dan, Ann, Cat, Eve, Ida, Hap. */
const NINE: Record<string, Figure> = { Ann: 14, Ben: 3, Cat: 14, Dan: 8, Eve: 22, Fin: 6, Gil: 1.5, Hap: null, Ida: 30 };
const THREES = { A: ["Ann", "Ben", "Cat"], B: ["Dan", "Eve", "Fin"], C: ["Gil", "Hap", "Ida"] };

/**
 * THE KIND CHANGED WHILE THE ROUND IS OPEN AGAIN. In three flights of the tournament, Top 6 overall and the top 2 of each both take
 * six: Gil, Ben, Fin, Dan, Ann and then Cat overall, or Ida of the third flight. The people drawn cannot say which it was made with.
 */
const SIX = { ties: ["Dan v Ann", "Fin v Cat"], byes: ["Ben", "Gil"], stored: ["Gil", "Ben", "Fin", "Dan", "Ann", "Cat"] };
const TWO_OF_EACH = { ties: ["Dan v Ann", "Fin v Ida"], byes: ["Ben", "Gil"], stored: ["Gil", "Ben", "Fin", "Dan", "Ann", "Ida"] };
const reopen = async (t: Club) => expect((await setRoundClosed(t.stages[0], false)).ok, "the round re-opens").toBe(true);

it("r: Dan has beaten Ann, the round is open again, and Top 6 becomes the top 2 of each flight: refused, and closing it moves nobody", async () => {
  const t = await published("scored by hand", { field: NINE, flights: THREES, top: 6 });
  const matches = (await loadEventStateUncached(t.eventId))!.brackets.winners.rounds[0].matches;
  const tie = matches.find((m) => m.a.playerId === t.id.Dan && m.b.playerId === t.id.Ann)!;
  expect(await setBracketWinner(tie.key, t.id.Dan, [t.id.Dan, t.id.Ann], ""), "the result is taken").toEqual({ ok: true });
  await reopen(t);
  await correction();
  const before = await club.everything(t);
  expect(told(await setQualifyMode("perFlight", 6))).toEqual({ ok: false, error: REFUSAL, said: "", lock: undefined });
  expect(await club.everything(t)).toEqual(before);
  const said = await close(t);
  const after = await club.everything(t);
  expect({ said, draw: after.event.bracketDraw, results: after.results, stored: await club.stored(t) }).toEqual({ said: "", draw: before.event.bracketDraw, results: before.results, stored: SIX.stored });
});

describe("r: a knockout of three flights, and only the second has a result", () => {
  it.each([
    { door: "Top N overall", more: { top: 8 }, sizes: [4, 2, 2], press: () => setQualifyMode("overall", 4) },
    { door: "Top N of each flight", more: { each: 2 }, sizes: [2, 2, 2], press: () => setQualifyPerGroup(1) },
  ])("$door: refused in the ruled words, and not a row is written", async ({ more, sizes, press }) => {
    const t = await published("scored by hand", { field: NINE, flights: THREES, inFlights: true, ...more });
    expect(await divideIntoFlights("qualifying", sizes), "the field is divided").toEqual({ ok: true });
    const tie = (await loadEventStateUncached(t.eventId))!.brackets.draws![1].view.rounds[0].matches[0];
    expect(await setBracketWinner(tie.key, tie.a.playerId!, [tie.a.playerId!, tie.b.playerId!], ""), "the result is taken").toEqual({ ok: true });
    await correction();
    const before = await club.everything(t);
    expect(told(await press())).toEqual({ ok: false, error: REFUSAL, said: "", lock: undefined });
    expect(await club.everything(t)).toEqual(before);
  });
});

/** The box sends its number each time it is left, and a number is stored whole and within its bounds: 4.2 is the 4 that is there. */
describe.each(HOW)("s: the same number again (%s)", (how) => {
  const SAME = [
    { called: "Top 4 again", more: { top: 4 }, press: () => setQualifyMode("overall", 4) },
    { called: "4.2, which is stored as 4", more: { top: 4 }, press: () => setQualifyMode("overall", 4.2) },
    { called: "Top 2 of each flight again", more: { flights: FLIGHTS, each: 2 }, press: () => setQualifyPerGroup(2) },
    { called: "9 of each flight, which is stored as the 3 that is there", more: { flights: FLIGHTS, each: 3 }, press: () => setQualifyPerGroup(9) },
  ];
  it.each(SAME.flatMap((s) => [true, false].map((result) => ({ ...s, result }))))("$called, a tie having a result: $result. Taken, nothing is said or recorded, and nobody moves", async ({ more, press, result }) => {
    const t = await published(how, more);
    if (result) await aResult(t);
    await correction();
    const before = { number: await number(t), ...(await club.draw(t)) };
    const seen = await club.linesNow(t);
    expect(told(await press())).toEqual(taken());
    expect({ number: await number(t), ...(await club.draw(t)), record: await club.recorded(t, seen) }).toEqual({ ...before, record: [] });
  });
});

/** The setting IN USE has not changed: the number of the other kind is kept for the day it is chosen, and that is all. */
describe.each(HOW)("s: the number that is not in use (%s)", (how) => {
  const OTHER = [
    { called: "the top 1 of each flight, while Top 4 overall is chosen", more: { flights: FLIGHTS, top: 4 }, press: () => setQualifyPerGroup(1), in: "top 4", kept: { qualifyOverall: 4, qualifyPerGroup: 1 } },
    { called: "Top 8 overall, while the top 2 of each flight is chosen", more: { flights: FLIGHTS, each: 2 }, press: () => setQualifyMode("perFlight", 8), in: "top 2 of each flight", kept: { qualifyOverall: 8, qualifyPerGroup: 2 } },
  ];
  it.each(OTHER.flatMap((s) => [true, false].map((result) => ({ ...s, result }))))("$called, a tie having a result: $result. Stored, nothing is said or recorded, and nobody moves", async ({ more, press, result, in: inUse, kept }) => {
    const t = await published(how, more);
    if (result) await aResult(t);
    await correction();
    const before = await club.draw(t);
    const seen = await club.linesNow(t);
    expect(told(await press())).toEqual(taken());
    const now = await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { qualifyOverall: true, qualifyPerGroup: true } });
    expect({ number: await number(t), now, ...(await club.draw(t)), record: await club.recorded(t, seen) }).toEqual({ number: inUse, now: kept, ...before, record: [] });
  });
});

/** What a press leaves: its answer, the number, the draw, and its line of Recent changes. */
const pressed = async (t: Club, press: () => Promise<object>) => {
  const seen = await club.linesNow(t);
  const answer = told(await press());
  return { answer, number: await number(t), ...(await club.draw(t)), record: await club.recorded(t, seen) };
};

describe("d: drawn again, scored by hand", () => {
  it.each([
    { from: 4, to: 2, want: { ties: ["Fay v Bea"], byes: [], stored: ["Fay", "Bea"] } },
    // First against last of eight: Fay v Dot, Bea v Ann, Hal v Cal, Eve v Gus.
    { from: 4, to: 8, want: { ties: ["Bea v Ann", "Eve v Gus", "Fay v Dot", "Hal v Cal"], byes: [], stored: ["Fay", "Bea", "Hal", "Eve", "Gus", "Cal", "Ann", "Dot"] } },
    { from: 8, to: 4, want: { ties: ["Bea v Hal", "Fay v Eve"], byes: [], stored: ["Fay", "Bea", "Hal", "Eve"] } },
  ])("Top $from to Top $to", async ({ from, to, want }) => {
    const t = await published("scored by hand", { top: from });
    await correction();
    expect(await pressed(t, () => setQualifyMode("overall", to))).toEqual({
      answer: taken(HAND), number: `top ${to}`, ...want,
      record: [`knockout.arrangement: The knockout now takes the top ${to} overall. It was the top ${from}. ${HAND_RECORD}`],
    });
  });

  it("pressed by an assistant, the Organizer's correction open: the same", async () => {
    const t = await published("scored by hand");
    await correction();
    signedIn(t, "assistant");
    expect(await pressed(t, () => setQualifyMode("overall", 2))).toEqual({
      answer: taken(HAND), number: "top 2", ties: ["Fay v Bea"], byes: [], stored: ["Fay", "Bea"],
      record: [`knockout.arrangement: The knockout now takes the top 2 overall. It was the top 4. ${HAND_RECORD}`],
    });
  });

  /**
   * Top 1 of each: Eve of A (12.6, entered before Gus) and Fay of B. Top 3: Eve, Gus, Cal and Fay, Bea, Hal, so Fay and Bea have byes.
   */
  it.each([
    { to: 1, want: { ties: ["Fay v Eve"], byes: [], stored: ["Fay", "Eve"] } },
    { to: 3, want: { ties: ["Eve v Gus", "Hal v Cal"], byes: ["Bea", "Fay"], stored: ["Fay", "Bea", "Hal", "Eve", "Gus", "Cal"] } },
  ])("the top 2 of each flight to the top $to", async ({ to, want }) => {
    const t = await published("scored by hand", { flights: FLIGHTS, each: 2 });
    expect(await club.draw(t), "CONTROL: the top 2 of each").toEqual({ ties: ["Bea v Eve", "Fay v Gus"], byes: [], stored: ["Fay", "Bea", "Eve", "Gus"] });
    await correction();
    expect(await pressed(t, () => setQualifyPerGroup(to))).toEqual({
      answer: taken(HAND), number: `top ${to} of each flight`, ...want,
      record: [`knockout.arrangement: The knockout now takes the top ${to} of each flight. It was the top 2. ${HAND_RECORD}`],
    });
  });

  it("a round with a name of its own is called by it", async () => {
    const t = await published("scored by hand", { rounds: [byHand({ description: "zz Founders Day" }), knockout()] });
    await correction();
    const { answer, record } = await pressed(t, () => setQualifyMode("overall", 2));
    expect({ answer, record }).toEqual({
      answer: taken(HAND.replace("Round 1", "zz Founders Day")),
      record: [`knockout.arrangement: The knockout now takes the top 2 overall. It was the top 4. ${HAND_RECORD.replace("Round 1", "zz Founders Day")}`],
    });
  });
});

describe("d: drawn again, scored in the app", () => {
  it("Top 4 to Top 2: the sentence without a word of by hand", async () => {
    const t = await published("a medal");
    await correction();
    expect(await pressed(t, () => setQualifyMode("overall", 2))).toEqual({
      answer: taken(DRAWN), number: "top 2", ties: ["Fay v Bea"], byes: [], stored: ["Fay", "Bea"],
      record: ["knockout.arrangement: The knockout now takes the top 2 overall. It was the top 4. The draw has changed."],
    });
  });

  it("the top 2 of each flight to the top 1", async () => {
    const t = await published("a medal", { flights: FLIGHTS, each: 2 });
    await correction();
    expect(await pressed(t, () => setQualifyPerGroup(1))).toEqual({
      answer: taken(DRAWN), number: "top 1 of each flight", ties: ["Fay v Eve"], byes: [], stored: ["Fay", "Eve"],
      record: [`knockout.arrangement: The knockout now takes the top 1 of each flight. It was the top 2. ${DRAWN_RECORD}`],
    });
  });

  it("two level at the new line: the number is saved, the draw waits, and it is said", async () => {
    // Bea and Eve have the same card, so nothing parts them for second place. For fourth, nobody was level.
    const t = await published("a medal", {}, { ...MEDAL, Eve: 2 });
    expect([...(await club.stored(t))].sort(), "CONTROL: Top 4 is published").toEqual(["Bea", "Eve", "Fay", "Hal"]);
    await correction();
    const { answer, number: now, stored, record } = await pressed(t, () => setQualifyMode("overall", 2));
    expect({ answer, now, stored, record }).toEqual({
      answer: taken(LEVEL), now: "top 2", stored: [],
      record: [`knockout.arrangement: The knockout now takes the top 2 overall. It was the top 4. ${LEVEL}`],
    });
  });

  /** Bea and Eve level for second, so Top 2 waits. At Top 4 both are in: Fay 0, Bea and Eve 2, Hal 6. */
  it("it waited on two level, and the new number settles it: the draw is made, and it is said", async () => {
    const t = await published("a medal", { top: 2 }, { ...MEDAL, Eve: 2 });
    expect(await club.stored(t), "CONTROL: Top 2 waits").toEqual([]);
    await correction();
    const { answer, number: now, stored, record } = await pressed(t, () => setQualifyMode("overall", 4));
    expect({ answer, now, stored: [...stored].sort(), record }).toEqual({
      answer: taken("The draw is made. Look at the Bracket and tell the players."), now: "top 4", stored: ["Bea", "Eve", "Fay", "Hal"],
      record: ["knockout.arrangement: The knockout now takes the top 4 overall. It was the top 2. The draw is made."],
    });
  });

  /** Bea, Eve and Hal level for second: at Top 3 there are two places for the three of them. */
  it("it waited on players level, and the new number does not settle it: it is said again", async () => {
    const t = await published("a medal", { top: 2 }, { ...MEDAL, Eve: 2, Hal: 2 });
    expect(await club.stored(t), "CONTROL: Top 2 waits").toEqual([]);
    await correction();
    const { answer, number: now, stored, record } = await pressed(t, () => setQualifyMode("overall", 3));
    expect({ answer, now, stored, record }).toEqual({
      answer: taken(LEVEL), now: "top 3", stored: [],
      record: [`knockout.arrangement: The knockout now takes the top 3 overall. It was the top 2. ${LEVEL}`],
    });
  });

  it("its scores cleared since: the number is saved, the draw is kept, and it is said", async () => {
    const t = await published("a medal");
    await rows.scorecard.deleteMany({ where: { eventId: t.eventId } });
    await correction();
    const { answer, number: now, stored, record } = await pressed(t, () => setQualifyMode("overall", 2));
    expect({ answer, now, stored, record }).toEqual({
      answer: taken(KEPT), now: "top 2", stored: ["Fay", "Bea", "Eve", "Hal"],
      record: [`knockout.arrangement: The knockout now takes the top 2 overall. It was the top 4. ${KEPT}`],
    });
  });

  /**
   * The scores are all in, and the card has lost its stroke index, so nobody can be ranked on them (the Golf Product Lead, 25 Dec 2026,
   * ruling 5). KEPT is for the row above, where the card is fine: here it named the wrong cause and sent her to wait for scores.
   */
  it("its card has no stroke index: the number is saved, the draw is kept, and the card alone is said", async () => {
    const t = await published("a medal", { rounds: [medal({ scoringBasis: "net" }), knockout()], field: offNought(EIGHT) });
    await takeTheIndexOff(t);
    await correction();
    const { answer, number: now, stored, record } = await pressed(t, () => setQualifyMode("overall", 2));
    expect({ answer, now, stored, record }).toEqual({
      answer: taken(CARD_AND_THE_DRAW), now: "top 2", stored: ["Fay", "Bea", "Eve", "Hal"],
      record: [`knockout.arrangement: The knockout now takes the top 2 overall. It was the top 4. ${CARD_AND_THE_DRAW}`],
    });
  });

  /**
   * THE DRAW STANDS, SO A WALKOVER IN IT IS TRUE WHATEVER THE CARD SAYS (the Golf Product Lead, 25 Dec 2026, sheet b, 7b), and this press is
   * where she is told of it. Of the top 4 the first plays the last: Fay v Hal, and Hal has gone.
   */
  it("its card has no stroke index, and Hal has withdrawn: the card is said, then that Fay has a walkover, there and on the record", async () => {
    const t = await published("a medal", { rounds: [medal({ scoringBasis: "net" }), knockout()], field: offNought(EIGHT) });
    expect((await club.draw(t)).ties, "FIXTURE: who plays whom").toEqual(["Bea v Eve", "Fay v Hal"]);
    await rows.player.update({ where: { id: t.id.Hal }, data: { status: "withdrawn" } });
    await takeTheIndexOff(t);
    await correction();
    const { answer, stored, record } = await pressed(t, () => setQualifyMode("overall", 2));
    const walkover = `${TAG} Hal withdrew, so ${TAG} Fay has a walkover.`;
    expect({ answer, stored, record }).toEqual({
      answer: taken(`${CARD_AND_THE_DRAW} ${walkover}`), stored: ["Fay", "Bea", "Eve", "Hal"],
      record: [`knockout.arrangement: The knockout now takes the top 2 overall. It was the top 4. ${CARD_AND_THE_DRAW} ${walkover}`],
    });
    expect([answer.said, ...record].join(" "), "the scores are in, and she is not sent to wait for them").not.toMatch(/Fewer than two players|as scores go in/);
  });

  it("CONTROL: its scores cleared since, the card fine, and Hal has withdrawn: the scores are said, then the same walkover", async () => {
    const t = await published("a medal");
    await rows.player.update({ where: { id: t.id.Hal }, data: { status: "withdrawn" } });
    await rows.scorecard.deleteMany({ where: { eventId: t.eventId } });
    await correction();
    const { answer, record } = await pressed(t, () => setQualifyMode("overall", 2));
    const words = `${KEPT} ${TAG} Hal withdrew, so ${TAG} Fay has a walkover.`;
    expect({ answer, record }).toEqual({
      answer: taken(words),
      record: [`knockout.arrangement: The knockout now takes the top 2 overall. It was the top 4. ${words}`],
    });
  });

  /** The medal decides, and it is not the handicaps' order: by handicap the four are Fay, Bea, Hal, Eve. Nothing is said of by hand. */
  it("a medal and then a round scored by hand: Top 4 to Top 2, drawn on the medal, in a medal's words", async () => {
    const t = await club.tournament({
      format: "stroke",
      rounds: [medal({ playedOn: dayFromNow(-2), closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) }), byHand(), knockout()],
      field: EIGHT,
    });
    signedIn(t);
    await club.cards(t, 0, { Gus: 0, Dot: 2, Ann: 4, Cal: 6, Hal: 8, Eve: 10, Bea: 12, Fay: 14 });
    await close(t, 1);
    const first = await club.stored(t);
    await correction();
    const { answer, stored, record } = await pressed(t, () => setQualifyMode("overall", 2));
    expect({ first, answer, stored, record }).toEqual({
      first: ["Gus", "Dot", "Ann", "Cal"], answer: taken(DRAWN), stored: ["Gus", "Dot"],
      record: [`knockout.arrangement: The knockout now takes the top 2 overall. It was the top 4. ${DRAWN_RECORD}`],
    });
  });
});

/**
 * d. FROM ONE KIND TO THE OTHER, four places either way. The top 2 of each flight by handicap: Eve and Gus of A, Fay and Bea of B; by
 * the medal, Eve and Cal of A, Fay and Bea of B. The top 4 overall by handicap: Fay, Bea, Hal, Eve; by the medal, Fay, Bea, Eve, Hal.
 */
describe("d: drawn again, from one kind to the other", () => {
  const TO_FLIGHTS = { start: { flights: FLIGHTS, top: 4 }, press: () => setQualifyMode("perFlight", 4), number: "top 2 of each flight", words: "The knockout now takes the top 2 of each flight. It was the top 4 overall." };
  const TO_OVERALL = { start: { flights: FLIGHTS, each: 2, top: 4 }, press: () => setQualifyMode("overall", 4), number: "top 4", words: "The knockout now takes the top 4 overall. It was the top 2 of each flight." };
  const SWITCHES: { how: How; to: typeof TO_FLIGHTS; said: string; then: string; want: { ties: string[]; stored: string[] } }[] = [
    { how: "scored by hand", to: TO_FLIGHTS, said: HAND, then: HAND_RECORD, want: { ties: ["Bea v Eve", "Fay v Gus"], stored: ["Fay", "Bea", "Eve", "Gus"] } },
    { how: "a medal", to: TO_FLIGHTS, said: DRAWN, then: DRAWN_RECORD, want: { ties: ["Bea v Eve", "Fay v Cal"], stored: ["Fay", "Bea", "Eve", "Cal"] } },
    { how: "scored by hand", to: TO_OVERALL, said: HAND, then: HAND_RECORD, want: { ties: ["Bea v Hal", "Fay v Eve"], stored: ["Fay", "Bea", "Hal", "Eve"] } },
    { how: "a medal", to: TO_OVERALL, said: DRAWN, then: DRAWN_RECORD, want: { ties: ["Bea v Eve", "Fay v Hal"], stored: ["Fay", "Bea", "Eve", "Hal"] } },
  ];
  it.each(SWITCHES)("$how, to the $to.number", async ({ how, to, said, then, want }) => {
    const t = await published(how, to.start);
    await correction();
    expect(await pressed(t, to.press)).toEqual({ answer: taken(said), number: to.number, ...want, byes: [], record: [`knockout.arrangement: ${to.words} ${then}`] });
  });
});

/**
 * d. FLIGHTS ALREADY DIVIDED STAY AS THEY ARE. The Organizer divided them and may have moved somebody since, so a number never throws
 * them away, and it says so. By handicap Gil, Ben, Fin, Dan, Ann, Cat, Eve, Ida; the top 2 of each flight are Ben and Ann, Fin and Dan,
 * Gil and Ida, so by handicap Gil, Ben, Fin, Dan, Ann, Ida.
 */
describe("d: a knockout of three flights, and no result yet", () => {
  const plan = async (t: Club) =>
    (parseFlightPlan((await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } })).bracketDraw)?.brackets ?? []).map((b) => b.playerIds.map((id) => club.nameOf(t, id)));
  const inFlights = (more: Partial<SetUp>) => published("scored by hand", { field: NINE, flights: THREES, inFlights: true, ...more });
  const kept = async (t: Club) => (await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } })).bracketDraw;
  const pressedInFlights = async (t: Club, press: () => Promise<object>) => {
    const seen = await club.linesNow(t);
    const before = await kept(t);
    const answer = told(await press());
    return { answer, number: await number(t), same: (await kept(t)) === before, record: await club.recorded(t, seen) };
  };

  it("divided, then Top 8 to Top 4: the flights stay, and it says how to use the new number; started again and divided, it is used", async () => {
    const t = await inFlights({ top: 8 });
    expect(await divideIntoFlights("qualifying", [4, 2, 2]), "the field is divided").toEqual({ ok: true });
    await correction();
    const change = await pressedInFlights(t, () => setQualifyMode("overall", 4));
    expect(await clearFlights(), "Start again is taken").toEqual({ ok: true });
    expect(await divideIntoFlights("qualifying", [2, 2]), "the four are divided").toEqual({ ok: true });
    expect({ change, then: await plan(t) }).toEqual({
      change: {
        answer: taken(FLIGHTS_STAY), number: "top 4", same: true,
        record: ["knockout.arrangement: The knockout now takes the top 4 overall. It was the top 8. The flights stay as they were divided."],
      },
      then: [["Gil", "Ben"], ["Fin", "Dan"]],
    });
  });

  it("divided, and the set-up is on Tee times & draw: the sentence names that screen, and the record is the same", async () => {
    const t = await inFlights({ top: 8 });
    expect(await divideIntoFlights("qualifying", [4, 2, 2]), "the field is divided").toEqual({ ok: true });
    await correction();
    asked.search = "?stepper=1&build=1";
    try {
      expect(await pressedInFlights(t, () => setQualifyMode("overall", 4))).toEqual({
        answer: taken(FLIGHTS_STAY_TEE_TIMES), number: "top 4", same: true,
        record: ["knockout.arrangement: The knockout now takes the top 4 overall. It was the top 8. The flights stay as they were divided."],
      });
    } finally {
      asked.search = null;
    }
  });

  it("divided, then the top 2 of each flight of the tournament to the top 1: the same words", async () => {
    const t = await inFlights({ each: 2 });
    expect(await divideIntoFlights("qualifying", [2, 2, 2]), "the field is divided").toEqual({ ok: true });
    expect(await plan(t), "CONTROL: the six, by handicap").toEqual([["Gil", "Ben"], ["Fin", "Dan"], ["Ann", "Ida"]]);
    await correction();
    expect(await pressedInFlights(t, () => setQualifyPerGroup(1))).toEqual({
      answer: taken(FLIGHTS_STAY), number: "top 1 of each flight", same: true,
      record: ["knockout.arrangement: The knockout now takes the top 1 of each flight. It was the top 2. The flights stay as they were divided."],
    });
  });

  /**
   * THE FIELD IS PICKED BY A MEDAL, AND ITS CARD HAS NO STROKE INDEX (the Golf Product Lead, 25 Dec 2026, sheet b, 7a). Adding the index
   * brings the flights no change, so nothing promises one; and nobody can be divided until it is there, so it comes before Start again.
   * By the medal, off nought: Gil 0, Ben 2, Fin 4, Dan 6, Ann 8, Cat 10, Eve 12, Ida 14, Hap 16.
   */
  describe("divided on a net medal", () => {
    const dividedOnTheMedal = async () => {
      const net = { rounds: [medal({ scoringBasis: "net" }), knockout()], field: offNought(NINE), flights: THREES, inFlights: true, top: 8 };
      const t = await published("a medal", net, { Gil: 0, Ben: 2, Fin: 4, Dan: 6, Ann: 8, Cat: 10, Eve: 12, Ida: 14, Hap: 16 });
      expect(await divideIntoFlights("qualifying", [4, 2, 2]), "the field is divided").toEqual({ ok: true });
      expect(await plan(t), "FIXTURE: in the medal's order").toEqual([["Gil", "Ben", "Fin", "Dan"], ["Ann", "Cat"], ["Eve", "Ida"]]);
      return t;
    };
    const NUMBER = "knockout.arrangement: The knockout now takes the top 4 overall. It was the top 8.";

    it.each([
      { on: "the Bracket", search: null },
      { on: "Tee times & draw", search: "?stepper=1&build=1" },
    ])("its card has no stroke index: the card first, and the index before Start again on $on; the record has no instruction", async ({ on, search }) => {
      const t = await dividedOnTheMedal();
      await takeTheIndexOff(t);
      await correction();
      asked.search = search;
      try {
        const change = await pressedInFlights(t, () => setQualifyMode("overall", 4));
        expect(change).toEqual({
          answer: taken(
            `${CARD} The flights stay as they were divided, so the new number is not used yet. To use it, add the stroke index, then the Organizer presses Start again on ${on} and divides the field again.`,
          ),
          number: "top 4", same: true, record: [`${NUMBER} ${CARD} The flights stay as they were divided.`],
        });
        expect([change.answer.said, ...change.record].join(" "), "the index brings the flights no change").not.toContain("until the stroke index is added");
      } finally {
        asked.search = null;
      }
    });

    it("CONTROL: its card is fine: the flights' words as they were, and not one of the card", async () => {
      const t = await dividedOnTheMedal();
      await correction();
      expect(await pressedInFlights(t, () => setQualifyMode("overall", 4))).toEqual({
        answer: taken(FLIGHTS_STAY), number: "top 4", same: true, record: [`${NUMBER} The flights stay as they were divided.`],
      });
    });

    /** What the words send her to do, in their order: the field is who the medal places, whichever way it is divided (`flightEntrants`). */
    it("CONTROL: Start again before the index is added divides nobody, by any way; once it is there, the four the new number takes", async () => {
      const t = await dividedOnTheMedal();
      const putItBack = await takeTheIndexOff(t);
      await correction();
      expect((await setQualifyMode("overall", 4)).ok, "the number is taken").toBe(true);
      expect(await clearFlights(), "Start again is taken").toEqual({ ok: true });
      for (const way of ["qualifying", "handicap", "random"]) {
        expect(await divideIntoFlights(way, [2, 2]), way).toEqual({ ok: false, error: "A knockout needs at least two players." });
      }
      await putItBack();
      expect(await divideIntoFlights("qualifying", [2, 2]), "with the index the four are divided").toEqual({ ok: true });
      expect(await plan(t)).toEqual([["Gil", "Ben"], ["Fin", "Dan"]]);
    });
  });

  it("CONTROL: not divided yet: saved, and nothing is said or recorded", async () => {
    const t = await inFlights({ top: 8 });
    await correction();
    expect(await pressedInFlights(t, () => setQualifyMode("overall", 4))).toEqual({ answer: taken(), number: "top 4", same: true, record: [] });
  });
});

describe.each(HOW)("n: nothing the players hold has moved (%s)", (how) => {
  it("the qualifying round is not closed: saved, the Bracket follows, and nothing is said or recorded", async () => {
    const t = await club.tournament({ format: "stroke", rounds: [how === "a medal" ? medal() : byHand(), knockout()], field: EIGHT });
    signedIn(t);
    if (how === "a medal") await club.cards(t, 0, MEDAL);
    await correction();
    expect(await pressed(t, () => setQualifyMode("overall", 2))).toEqual({ answer: taken(), number: "top 2", ties: ["Fay v Bea"], byes: [], stored: [], record: [] });
  });

  it("the round opened again: the draw stays and nothing is said; closing it draws again, and says so", async () => {
    const t = await published(how);
    const out = await club.stored(t);
    expect((await setRoundClosed(t.stages[0], false)).ok, "the round re-opens").toBe(true);
    await correction();
    const { answer, stored, record } = await pressed(t, () => setQualifyMode("overall", 2));
    const closing = await close(t);
    expect({ answer, stored, record, changed: closing.startsWith("The draw has changed."), then: await club.stored(t) }).toEqual({ answer: taken(), stored: out, record: [], changed: true, then: ["Fay", "Bea"] });
  });

  /** The number is kept, so it is recorded, and alone: nobody's opponent has changed. It is not for this press to say he has gone. */
  it.each([{ gone: "nobody" }, { gone: "Hal" }])("Top 8 to Top 9 of a field of eight, $gone having withdrawn: nothing is said, and the record has the number alone", async ({ gone }) => {
    const t = await published(how, { top: 8 });
    const all = how === "a medal" ? ["Fay", "Bea", "Eve", "Hal", "Cal", "Ann", "Dot", "Gus"] : ["Fay", "Bea", "Hal", "Eve", "Gus", "Cal", "Ann", "Dot"];
    expect(await club.stored(t), "CONTROL: all eight are in it").toEqual(all);
    if (gone !== "nobody") await rows.player.update({ where: { id: t.id[gone] }, data: { status: "withdrawn" } });
    await correction();
    const before = await club.draw(t);
    expect(await pressed(t, () => setQualifyMode("overall", 9))).toEqual({
      answer: taken(), number: "top 9", ...before, stored: all,
      record: ["knockout.arrangement: The knockout now takes the top 9 overall. It was the top 8."],
    });
  });
});

describe("n: scored by hand, and the kind changed while the round is open again: silent at the press, drawn and said at the close", () => {
  it.each([
    { called: "Top 6 overall, to the top 2 of each flight", start: { top: 6 }, was: SIX, press: () => setQualifyMode("perFlight", 6), number: "top 2 of each flight", then: TWO_OF_EACH },
    { called: "the top 2 of each flight, to Top 6 overall", start: { each: 2, top: 6 }, was: TWO_OF_EACH, press: () => setQualifyMode("overall", 6), number: "top 6", then: SIX },
  ])("$called", async ({ start, was, press, number: now, then }) => {
    const t = await published("scored by hand", { field: NINE, flights: THREES, ...start });
    expect(await club.draw(t), "CONTROL: the draw that is out").toEqual(was);
    await reopen(t);
    await correction();
    const change = await pressed(t, press);
    const seen = await club.linesNow(t);
    const said = await close(t);
    expect({ change, said, then: await club.draw(t), record: (await club.recorded(t, seen)).filter((l) => l.includes("The draw")) }).toEqual({
      change: { answer: taken(), number: now, ...was, record: [] }, said: HAND, then, record: [`round-closed: ${HAND_RECORD}`],
    });
  });

  it("CONTROL: an index changed, the number changed and changed back, and the round closed: nobody moves, and nothing is said", async () => {
    const t = await published("scored by hand");
    const out = await club.draw(t);
    await reopen(t);
    await rows.player.update({ where: { id: t.id.Hal }, data: { handicap: 14 } });
    await correction();
    const presses = [told(await setQualifyMode("overall", 2)), told(await setQualifyMode("overall", 4))];
    const said = await close(t);
    expect({ presses, said, ...(await club.draw(t)) }).toEqual({ presses: [taken(), taken()], said: "", ...out });
    expect(out.stored).toEqual(["Fay", "Bea", "Hal", "Eve"]);
  });
});

/**
 * n. BY HAND, THE SETTING IS WRITTEN DOWN WITH THE DRAW, for the next close to ask whether it is still the one in use. Handicaps go on
 * changing, and at 14 Hal is past Eve and Gus (12.6): a close that took the setting for a new one would move him, and somebody's tie.
 */
describe("n: scored by hand, the setting the draw was made with is written down, and a close asks it", () => {
  const FOUR = ["Fay", "Bea", "Hal", "Eve"];
  const setting = async (t: Club) => drawMadeWith((await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } })).bracketDraw);
  const halTo14 = (t: Club) => rows.player.update({ where: { id: t.id.Hal }, data: { handicap: 14 } });
  /** The draw as the app stored it before it wrote the setting down: the players, and nothing after them. */
  const storedTheOldWay = async (t: Club) => {
    expect(await club.stored(t), "CONTROL: the top 4, by handicap").toEqual(FOUR);
    await rows.event.update({ where: { id: t.eventId }, data: { bracketDraw: JSON.stringify(FOUR.map((w) => t.id[w])) } });
    expect(await setting(t), "CONTROL: it does not say what it was made with").toBeNull();
  };

  it("Top 8 to Top 9 of a field of eight moved nobody, then an index changed: the round closed again moves nobody either", async () => {
    const all = ["Fay", "Bea", "Hal", "Eve", "Gus", "Cal", "Ann", "Dot"];
    const t = await published("scored by hand", { top: 8 });
    expect({ stored: await club.stored(t), setting: await setting(t) }, "CONTROL: all eight, by handicap").toEqual({ stored: all, setting: { by: "overall", top: 8 } });
    await correction();
    const press = told(await setQualifyMode("overall", 9));
    const atThePress = await setting(t);
    await halTo14(t);
    await reopen(t);
    const said = await close(t);
    expect({ press, atThePress, said, stored: await club.stored(t), setting: await setting(t) }).toEqual({
      press: taken(), atThePress: { by: "overall", top: 9 }, said: "", stored: all, setting: { by: "overall", top: 9 },
    });
  });

  it("a tie's first result writes the draw down again: the setting it was made with stays with it", async () => {
    const t = await published("scored by hand");
    await aResult(t);
    expect({ stored: await club.stored(t), setting: await setting(t) }).toEqual({ stored: FOUR, setting: { by: "overall", top: 4 } });
  });

  /** `bracketDrawWas` is the tie a late report from an old page is read against: the last draw of OTHER players, and never this one again. */
  it("Top 4 to Top 8, then to Top 9 of a field of eight: the draw kept as the one before is the four, through both", async () => {
    const t = await published("scored by hand");
    const before = async () => {
      const { bracketDrawWas } = await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDrawWas: true } });
      return (parseBracketDraw(bracketDrawWas) ?? []).map((id) => club.nameOf(t, id));
    };
    expect(await before(), "CONTROL: no draw has been replaced yet").toEqual([]);
    await correction();
    expect((await setQualifyMode("overall", 8)).ok, "Top 8 is taken").toBe(true);
    const eight = { before: await before(), drawn: (await club.stored(t)).length };
    expect((await setQualifyMode("overall", 9)).ok, "Top 9 is taken").toBe(true);
    expect({ eight, nine: { before: await before(), drawn: (await club.stored(t)).length }, setting: await setting(t) }).toEqual({
      eight: { before: FOUR, drawn: 8 }, nine: { before: FOUR, drawn: 8 }, setting: { by: "overall", top: 9 },
    });
  });

  it("a draw stored before the app wrote the setting down, and an index changed: closed again, nobody moves, and the setting is written down", async () => {
    const t = await published("scored by hand");
    await storedTheOldWay(t);
    await halTo14(t);
    await reopen(t);
    const said = await close(t);
    expect({ said, stored: await club.stored(t), setting: await setting(t) }).toEqual({ said: "", stored: FOUR, setting: { by: "overall", top: 4 } });
  });

  it("a draw stored before the app wrote the setting down, and Top 2 saved while the round is open: closed again, it is drawn again and said", async () => {
    const t = await published("scored by hand");
    await storedTheOldWay(t);
    await reopen(t);
    await correction();
    const press = told(await setQualifyMode("overall", 2));
    const open = await club.stored(t);
    const said = await close(t);
    expect({ press, open, said, stored: await club.stored(t), setting: await setting(t) }).toEqual({
      press: taken(), open: FOUR, said: HAND, stored: ["Fay", "Bea"], setting: { by: "overall", top: 2 },
    });
  });
});

/**
 * c. TWO PRESSES LANDING TOGETHER. Whichever is first is a right answer. What is never right is a number and a draw that do not agree,
 * or a line of Recent changes that says what did not happen.
 *
 * The tie's first result is put in as a row, with the two it was played by, and not pressed at the Bracket. So these say what a press
 * on who goes through does with a result that lands beside it. What the Bracket's own press does with a draw that has changed under
 * it is asked in `a-first-result-and-a-new-draw-meet.audit.test.ts`.
 */
describe.each(HOW)("c: two presses landing together (%s)", (how) => {
  it.each([
    { door: "Top N overall", more: { flights: FLIGHTS, top: 4 }, press: () => setQualifyMode("overall", 2), before: "top 4", after: "top 2", two: ["Fay", "Bea"] },
    { door: "Top N of each flight", more: { flights: FLIGHTS, each: 2 }, press: () => setQualifyPerGroup(1), before: "top 2 of each flight", after: "top 1 of each flight", two: ["Fay", "Eve"] },
  ])("$door, and a tie's first result lands as the number is written: refused with the draw as it was, or taken and drawn again", async ({ more, press, before, after, two }) => {
    const t = await published(how, more);
    await correction();
    const four = await club.stored(t);
    meanwhile.ran = 0;
    // The first plays the last of four.
    const players = `${t.id[four[0]]}|${t.id[four[3]]}`;
    meanwhile.run = () => rows.bracketWinner.create({ data: { eventId: t.eventId, key: "winners-0-0", winnerId: t.id.Fay, players } });
    const answer = told(await press());
    await meanwhile.landing;
    expect(meanwhile.ran, "CONTROL: the result landed inside the press").toBe(1);
    const left = { ok: answer.ok, error: answer.error, number: await number(t), stored: await club.stored(t) };
    expect([
      { ok: false, error: REFUSAL, number: before, stored: four },
      { ok: true, error: "", number: after, stored: two },
    ]).toContainEqual(left);
  });

  it("Top 2 and Top 8 pressed together: the draw is of the number stored, and the record tells it as it happened", async () => {
    const t = await published(how);
    await correction();
    const seen = await club.linesNow(t);
    const answers = await Promise.all([setQualifyMode("overall", 2), setQualifyMode("overall", 8)]);
    const went = answers.filter((a) => a.ok).length;
    expect(went, "one of them at least is taken").toBeGreaterThan(0);
    const now = await number(t);
    expect(`top ${(await club.stored(t)).length}`, "the draw is of the number stored").toBe(now);
    const steps = (await club.recorded(t, seen)).map((l) => /now takes the top (\d+) overall\. It was the top (\d+)\./.exec(l)?.slice(1, 3).reverse().join(" to ") ?? l).sort();
    // From 4, by way of the other where both were taken, to what is stored.
    const last = now.replace("top ", "");
    const other = last === "2" ? "8" : "2";
    expect(steps).toEqual(went === 2 ? [`4 to ${other}`, `${other} to ${last}`].sort() : [`4 to ${last}`]);
  });

  it("Top 2 pressed twice together: drawn once, and one line", async () => {
    const t = await published(how);
    await correction();
    const seen = await club.linesNow(t);
    const answers = await Promise.all([setQualifyMode("overall", 2), setQualifyMode("overall", 2)]);
    expect(answers.some((a) => a.ok), "one of them at least is taken").toBe(true);
    expect({ stored: await club.stored(t), number: await number(t), lines: (await club.recorded(t, seen)).length }).toEqual({ stored: ["Fay", "Bea"], number: "top 2", lines: 1 });
  });
});

/**
 * c. A ROUND CLOSED FOR THE FIRST TIME, AND A PRESS LANDING AS ITS DRAW IS WRITTEN. The close has read Top 4: Fay, Bea and Eve level,
 * Hal. Top 2 is pressed before it writes, and waits its turn: then Bea and Eve are level for its last place, so the draw waits. The
 * stored draw is "" before and after the two of them, and a draw of four left standing is one of a number that has gone.
 */
it("c: Top 2 is pressed as a round's first close writes the draw of Top 4: no draw is left for a number that has gone", async () => {
  const t = await club.tournament({ format: "stroke", rounds: [medal(), knockout()], field: EIGHT });
  signedIn(t);
  await club.cards(t, 0, { ...MEDAL, Eve: 2 });
  await correction();
  let press: object | null = null;
  meanwhile.ran = 0;
  meanwhile.at = "draw";
  meanwhile.run = async () => {
    press = told(await setQualifyMode("overall", 2));
  };
  try {
    const said = await close(t);
    expect(meanwhile.ran, "CONTROL: Top 2 was pressed as the close wrote its draw").toBe(1);
    await meanwhile.landing;
    expect({ press, said, number: await number(t), stored: await club.stored(t) }).toEqual({ press: taken(LEVEL), said: "", number: "top 2", stored: [] });
  } finally {
    meanwhile.at = "number";
    meanwhile.run = null;
  }
});
