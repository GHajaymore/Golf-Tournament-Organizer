import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A FLIGHT OF ONE, FIVE OPEN QUESTIONS ANSWERED, ON REAL ROWS (the Golf Product Lead's eighth sheet, 24 Dec 2026): rows H28 to H32b,
 * and what L6 gains. Written from the sheet before the cures were seen, by somebody who does not build them. The rows before these are
 * `a-flight-of-one.audit.test.ts`'s, and every one of them stands.
 *
 *   H28   her own line once she is recorded      H31   her round is hers, and not done until she is
 *   H29   a prize that was already hers stands    H32   the public board goes on showing what is still to play
 *   H30   a flight that goes takes its unwon prize lines with it, and the press says so
 *
 * EVERY WORD IS THE SHEET'S AND IS WRITTEN OUT HERE. None is asked of the module that says it, which would agree with itself.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-flight-of-one-her-prizes-and-the-news.audit.test.ts
 */
/** What a colleague saves at the moment the app takes a prize line off the list, and whether it landed. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  return {
    prisma: new Client().$extends({
      query: {
        async $allOperations({ model, operation, args, query }) {
          const run = meanwhile.run;
          if (run && model === "Prize" && operation === "deleteMany") {
            meanwhile.run = null;
            await landsFreely(run);
            meanwhile.ran += 1;
          }
          return query(args);
        },
      },
    }),
  };
});
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/lib/services/push", async (original) => ({ ...(await original<typeof import("@/lib/services/push")>()), sendPushTo: async () => {} }));

import { recordWinnerWithoutAMatch, takeBackWinnerWithoutAMatch, undoTieResult } from "@/app/actions/knockout-results";
import { moveFlightPlayer, publishToPlayers, recordTieResult, reinstateWithdrawn, removeSignup, setPrizeWinner, setRoundClosed } from "@/app/actions/tournament";
import { KnockoutNews } from "@/components/KnockoutNews";
import { MyKnockoutTie } from "@/components/MyKnockoutTie";
import { boardEventOf, PublicBoard } from "@/components/PublicBoard";
import { myTieCard } from "@/lib/domain/knockout-play-by";
import { bracketDraws, drawnDraws, myTieLine } from "@/lib/domain/my-tie";
import { prizesToConfirmAgain } from "../services/confirm-again";
import { meFor } from "../services/me";
import { loadEventStateUncached } from "../services/tournament";
import { tournamentStatusNow } from "../services/tournament-status";
import { knockout, medal, over, PARS } from "./knockout-draw-club";

const prisma = new PrismaClient();
const TAG = "zz-lone-flight";
const ONE = ["Dee"];
const FOUR = ["Eve", "Fay", "Gil", "Hal"];
const OTHER_FOUR = ["Ann", "Ben", "Cal", "Gus"];
/** Everybody, best medal first; Dee's is the worst, so a place she has can only be her flight's. */
const EVERYBODY = [...OTHER_FOUR, ...FOUR, "Ida", ...ONE];
const STROKE_INDEX = [7, 3, 15, 11, 1, 9, 17, 5, 13, 8, 4, 16, 12, 2, 10, 18, 6, 14];
/** The word each flight's results are filed under, in order. */
const KEY = ["winners", "consolation", "flight3"];

interface Club {
  eventId: string;
  medalId: string;
  knockoutId: string;
  id: Record<string, string>;
  email: Record<string, string>;
}
type Answer = { ok: boolean; error?: string; said?: string };

const short = (words: string) => words.split(`${TAG} `).join("");
const wordsOf = (html: string) => short(html.replace(/<!--[^>]*-->/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " "));

/**
 * THE ONE PLACE TO POINT AT WHAT THE BUILDER CHOSE. Everything the cures may have renamed or handed over differently is reached from
 * here and from nowhere below. Each answers in the words a person reads.
 */
const APP = {
  /** The secretary's two presses on a flight of one. */
  record: (key: string, playerId: string): Promise<Answer> => recordWinnerWithoutAMatch(key, playerId),
  takeBack: (key: string, playerId: string): Promise<Answer> => takeBackWinnerWithoutAMatch(key, playerId),
  /** What the panel's Move, the close and Publish to players say beside the press once they are taken; "" for nothing. */
  saidAfter: (answer: Answer): string => short(answer.said ?? ""),
  /** What a prize with no winner says beside its empty place on Prizes, by the prize's name. */
  besideThePrizes: async (eventId: string): Promise<Record<string, string>> => {
    const prizes = await prisma.prize.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, category: true, winnerId: true } });
    const notes = await prizesToConfirmAgain(eventId, prizes);
    return Object.fromEntries(prizes.flatMap((p) => (notes.has(p.id) ? [[p.category, short(notes.get(p.id) ?? "")]] : [])));
  },
  /** What the club's public board opens on for a knockout: the news, handed whatever the board hands it. "" where the board draws none. */
  publicNews: async (eventId: string): Promise<string> => {
    const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
    const news = theNewsIn(await PublicBoard({ event: boardEventOf(event), clubhouse: false, reportHref: null }));
    return news ? wordsOf(renderToStaticMarkup(news)) : "";
  },
};
/** The news in the board as it is drawn. Only it is drawn out: the board also holds components that wait, which a plain drawing cannot. */
function theNewsIn(node: unknown): ReactElement | null {
  if (Array.isArray(node)) {
    for (const one of node) {
      const found = theNewsIn(one);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<{ children?: unknown }>(node)) return null;
  return node.type === KnockoutNews ? node : theNewsIn(node.props.children);
}

let organizationId = "";
let made = 0;
const members: Record<string, string> = {};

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

interface SetUp {
  /** The division as it is written down. A flight of one is marked as a cut made again leaves it. */
  flights: string[][];
  /** The knockout's flights by name; Flight A, B and C where left out. */
  names?: string[];
  /** The tournament's OWN flights, as the Flights screen stores them; one that holds everybody where left out. */
  own?: string[];
  /** The medal is not closed yet, so the players have not been shown the draw. */
  open?: boolean;
}
const divided = (eventId: string, o: Pick<SetUp, "flights" | "names">, id: Record<string, string>) => {
  const flights = o.flights.map((who, i) => ({ name: o.names?.[i] ?? `Flight ${"ABC"[i]}`, playerIds: who.map((w) => id[w]), ...(who.length < 2 ? { cutShort: true } : {}) }));
  return prisma.event.update({ where: { id: eventId }, data: { bracketDraw: JSON.stringify({ v: 2, criterion: "handicap", flights }) } });
};
/** A medal, whole cards in, and the knockout after it. */
const tournament = async (o: SetUp): Promise<Club> => {
  made += 1;
  const field = EVERYBODY.filter((w) => o.flights.flat().includes(w));
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${made}`, status: "live", launchedAt: new Date(), shape: "series", dates: "2026", course: "", city: "", address: "", regDeadline: "",
      format: "stroke", qualifyMode: "overall", qualifyOverall: field.length, bracketMode: "flights", shareToken: `${TAG}-${process.pid}-${made}`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(STROKE_INDEX),
    },
    select: { id: true },
  });
  const own: string[] = [];
  for (const [position, name] of (o.own ?? ["Everybody"]).entries()) own.push((await prisma.group.create({ data: { eventId, name, position } })).id);
  const medalRound = await prisma.stage.create({ data: { eventId, position: 0, holes: 18, description: "Round 1", ...medal(), closedAt: o.open ? null : new Date() } });
  const knockoutRound = await prisma.stage.create({ data: { eventId, position: 1, holes: 18, ...knockout() } });
  const id: Record<string, string> = {};
  const email: Record<string, string> = {};
  for (const [at, w] of field.entries()) {
    email[w] = `${TAG}.${made}.${w}@example.invalid`.toLowerCase();
    id[w] = (
      await prisma.player.create({
        data: { eventId, groupId: own[at % own.length], memberId: members[w], name: `${TAG} ${w}`, email: email[w], handicap: at + 1, handicapSource: "manual", seed: at + 1, status: "confirmed" },
      })
    ).id;
    await prisma.scorecard.create({ data: { eventId, stageId: medalRound.id, playerId: id[w], strokes: JSON.stringify(over(at)), status: "approved" } });
  }
  await divided(eventId, o, id);
  as(eventId, "admin");
  return { eventId, medalId: medalRound.id, knockoutId: knockoutRound.id, id, email };
};

const stateOf = async (t: Club) => (await loadEventStateUncached(t.eventId))!;
const labels = async (t: Club) => bracketDraws((await stateOf(t)).brackets).map((d) => d.label);

/** THE SET-UP PRESSES. Each must be taken: a refused one would prove nothing. */
const taken = (answer: Answer, what: string) => expect(answer.ok, `${what}: ${answer.error ?? ""}`).toBe(true);
const wins = async (t: Club, key: string, winner: string, loser: string) => {
  const answer: Answer = await recordTieResult({ key, players: [t.id[winner], t.id[loser]], winnerId: t.id[winner], how: "played", margin: "3&2", showed: "" });
  taken(answer, `SET-UP: ${winner} beats ${loser}`);
  return answer;
};
/** Seeds 1 v 4 and 2 v 3, the better seed always winning; `final` false leaves the Final to be played. */
const plays = async (t: Club, at: number, [one, two, three, four]: string[], final = true) => {
  await wins(t, `${KEY[at]}-0-0`, one, four);
  await wins(t, `${KEY[at]}-0-1`, two, three);
  if (final) await wins(t, `${KEY[at]}-1-0`, one, two);
};
const record = async (t: Club, at: number) => taken(await APP.record(`${KEY[at]}-0-0`, t.id.Dee), "she is recorded");
const takeBack = async (t: Club, at: number) => taken(await APP.takeBack(`${KEY[at]}-0-0`, t.id.Dee), "and it is taken back");
const withdraws = async (t: Club, who: string) => expect(await removeSignup(t.id[who]), `SET-UP: ${who} withdraws`).toMatchObject({ ok: true, outcome: "withdrawn" });
const completed = (t: Club) => prisma.event.update({ where: { id: t.eventId }, data: { status: "completed", completedAt: new Date("2030-06-01T12:00:00.000Z") } });

/** The prize list as Prizes has it: each line's words and amount, in order. */
const offered = async (t: Club, lines: ReadonlyArray<readonly [category: string, amount: number]>) => {
  for (const [position, [category, amount]] of lines.entries()) await prisma.prize.create({ data: { eventId: t.eventId, position, category, amount } });
};
const prizeRows = (t: Club) => prisma.prize.findMany({ where: { eventId: t.eventId }, orderBy: { position: "asc" } });
const lines = async (t: Club) => (await prizeRows(t)).map((p) => `${p.category} ${p.amount}`);
const held = async (t: Club) => Object.fromEntries((await prizeRows(t)).map((p) => [p.category, Object.keys(t.id).find((w) => t.id[w] === p.winnerId) ?? "nobody"]));
/** Given by the press on Prizes. */
const give = async (t: Club, category: string, who: string) => {
  const prize = (await prizeRows(t)).find((p) => p.category === category);
  expect(prize, `SET-UP: there is a prize "${category}"`).toBeDefined();
  taken(await setPrizeWinner(prize!.id, t.id[who]), `SET-UP: "${category}" is given to ${who}`);
};
/** Offered and given, each line to its winner. */
const given = async (t: Club, winners: Record<string, string>) => {
  await offered(t, Object.keys(winners).map((category) => [category, 10] as const));
  for (const [category, who] of Object.entries(winners)) await give(t, category, who);
};
/** The record's own lines for a prize taken off the list, in the words Prizes writes. */
const removed = async (t: Club) => (await prisma.auditLog.findMany({ where: { eventId: t.eventId, detail: { startsWith: "Removed " } }, select: { detail: true } })).map((l) => l.detail).sort();

describe("1. her own card once she is recorded", () => {
  /** What a player reads of the knockout on Today and on the Board: the line, and everything her card on the Board says. */
  const reads = async (t: Club, who: string) => {
    const state = await stateOf(t);
    const tie = (await meFor(state, t.email[who])).round?.tie ?? null;
    const card = myTieCard({ draws: drawnDraws(state.brackets), playerId: t.id[who], results: {}, dates: {}, today: state.today, locale: "en-GB", net: false, playing: () => 0 });
    return { today: tie ? short(myTieLine(tie)) : "", board: card ? wordsOf(renderToStaticMarkup(createElement(MyKnockoutTie, card))).trim() : "" };
  };
  const both = (line: string) => ({ today: line, board: `Your knockout ${line}` });
  const alone = (flight: string) => both(`You are the only player in ${flight}, so you have no match to play. The club will tell you what happens next.`);

  it("H28: recorded, Today and the Board say she won her flight without a match, and neither says Champion; taken back, she is the only player in it again", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    expect(await reads(t, "Dee"), "SET-UP: before").toEqual(alone("Flight B"));
    await record(t, 1);
    expect(await reads(t, "Dee"), "recorded").toEqual(both("You won Flight B without a match."));
    await takeBack(t, 1);
    expect(await reads(t, "Dee"), "taken back").toEqual(alone("Flight B"));
  });

  it("H28b: the Championship flight is said with \"the\"", async () => {
    const t = await tournament({ flights: [ONE, FOUR], names: ["Championship flight", "First flight"] });
    await record(t, 0);
    expect(await reads(t, "Dee")).toEqual(both("You won the Championship flight without a match."));
  });

  it("H28c CONTROL: the winner of a Final that was played is still the champion, with zz-Dee recorded beside her", async () => {
    const t = await tournament({ flights: [FOUR, ONE] });
    await plays(t, 0, FOUR);
    await record(t, 1);
    expect(await reads(t, "Eve")).toEqual(both("Champion (Flight A)"));
  });

  it("H28d CONTROL: recorded and then disqualified: she has no line at all", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    await record(t, 1);
    await prisma.player.update({ where: { id: t.id.Dee }, data: { status: "disqualified" } });
    expect(await reads(t, "Dee")).toEqual({ today: "", board: "" });
  });
});

/**
 * By hand. Two places move from nobody to her: 1st in her own flight, always; and 1st in the tournament, where hers is the first flight
 * still drawn. A line for one of them held by somebody else is asked again. Hers stands, and so does every other line.
 */
describe("2. the prize was already hers before Record", () => {
  const recordedAgain = (who: string) => `Was ${who} until a flight's winner was recorded without a match. Confirm the winner again.`;

  it("H29: the first prize was given to her already: recorded, she still holds it and nothing is said; taken back, it is asked again as built", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    await given(t, { Winner: "Dee", "Flight A — Winner": "Dee" });
    await record(t, 0);
    expect({ held: await held(t), said: await APP.besideThePrizes(t.eventId) }).toEqual({ held: { Winner: "Dee", "Flight A — Winner": "Dee" }, said: {} });
    expect(await prisma.auditLog.count({ where: { eventId: t.eventId, detail: { contains: "Confirm the winner again" } } }), "no line on the record").toBe(0);
    await takeBack(t, 0);
    const back = "Was Dee until a knockout result was taken back. Confirm the winner again.";
    expect({ held: await held(t), said: await APP.besideThePrizes(t.eventId) }).toEqual({ held: { Winner: "nobody", "Flight A — Winner": "nobody" }, said: { Winner: back, "Flight A — Winner": back } });
  });

  it("H29: hers is the first flight and only the tournament's prize was hers: her own flight's, held by somebody else, is asked again", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    await given(t, { Winner: "Dee", "Flight A — Winner": "Hal", "Flight B — Winner": "Eve" });
    await record(t, 0);
    expect({ held: await held(t), said: await APP.besideThePrizes(t.eventId) }).toEqual({
      held: { Winner: "Dee", "Flight A — Winner": "nobody", "Flight B — Winner": "Eve" },
      said: { "Flight A — Winner": recordedAgain("Hal") },
    });
  });

  it("H29: a Runner-up given to her earlier stands: it is not a line for 1st", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    await given(t, { Winner: "Eve", "Runner-up": "Dee" });
    await record(t, 0);
    expect({ held: await held(t), said: await APP.besideThePrizes(t.eventId) }).toEqual({ held: { Winner: "nobody", "Runner-up": "Dee" }, said: { Winner: recordedAgain("Eve") } });
  });

  it("H29b: hers is the lower flight: only her own flight's prize, held by somebody else, is asked again", async () => {
    const t = await tournament({ flights: [FOUR, ONE] });
    await plays(t, 0, FOUR);
    await given(t, { Winner: "Eve", "Flight A — Winner": "Eve", "Flight B — Winner": "Hal" });
    await record(t, 1);
    expect({ held: await held(t), said: await APP.besideThePrizes(t.eventId) }).toEqual({
      held: { Winner: "Eve", "Flight A — Winner": "Eve", "Flight B — Winner": "nobody" },
      said: { "Flight B — Winner": recordedAgain("Hal") },
    });
  });

  it("H29c: the same with her own flight's prize hers already: nothing is asked again", async () => {
    const t = await tournament({ flights: [FOUR, ONE] });
    await plays(t, 0, FOUR);
    const all = { Winner: "Eve", "Flight A — Winner": "Eve", "Flight B — Winner": "Dee" };
    await given(t, all);
    await record(t, 1);
    expect({ held: await held(t), said: await APP.besideThePrizes(t.eventId) }).toEqual({ held: all, said: {} });
  });

  it("H29: the first flight has gone, so hers is the first still drawn: the tournament's 1st is hers too, and is asked again", async () => {
    const t = await tournament({ flights: [[], ONE, FOUR] });
    await plays(t, 2, FOUR);
    await given(t, { Winner: "Eve", "Flight B — Winner": "Hal", "Flight C — Winner": "Eve" });
    await record(t, 1);
    expect(await held(t)).toEqual({ Winner: "nobody", "Flight B — Winner": "nobody", "Flight C — Winner": "Eve" });
  });

  it("H29: the line's words decide: the winner, 1st, first or champion, with no round, gross or net; words that do not say are left", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    const asked = ["Winner", "1st prize", "First place", "Club champion", "Flight A — Winner"];
    const stand = ["Runner-up", "2nd prize", "Gross winner", "Net — 1st", "Round 1 — Winner", "Flight B — Winner", "The committee's choice"];
    await given(t, Object.fromEntries([...asked, ...stand].map((category) => [category, "Hal"])));
    await record(t, 0);
    expect(await held(t)).toEqual(Object.fromEntries([...asked.map((c) => [c, "nobody"]), ...stand.map((c) => [c, "Hal"])]));
  });

  it("H29: a flight's own name says nothing of the place: a Runner-up line of the First flight or of the Championship flight is not for 1st", async () => {
    const t = await tournament({ flights: [ONE, FOUR], names: ["Championship flight", "First flight"] });
    await plays(t, 1, FOUR);
    const stand = { "Championship flight — Runner-up": "Gil", "First flight — Runner-up": "Fay", "First flight — Winner": "Eve" };
    await given(t, { "Championship flight — Winner": "Hal", ...stand });
    await record(t, 0);
    expect(await held(t)).toEqual({ "Championship flight — Winner": "nobody", ...stand });
  });
});

describe("she is recorded already, and an older page records her again", () => {
  it("the prize the Committee has given to somebody else since stands, and there is still one line on the record", async () => {
    const t = await tournament({ flights: [ONE, FOUR] });
    await plays(t, 1, FOUR);
    await record(t, 0);
    await given(t, { "Flight A — Winner": "Hal" });
    const said = () => prisma.auditLog.count({ where: { eventId: t.eventId, action: "knockout.result", detail: { contains: "won Flight A without a match" } } });
    expect(await said(), "CONTROL: one line, from the first press").toBe(1);
    await record(t, 0);
    expect({ held: await held(t), said: await APP.besideThePrizes(t.eventId) }, "a press that changes nothing took a prize back").toEqual({ held: { "Flight A — Winner": "Hal" }, said: {} });
    expect(await said(), "two desks agreeing wrote a second line").toBe(1);
  });
});

describe("3. a flight goes, and its prize lines with it", () => {
  const ONE_GONE = "Flight B has gone, and its prize with it: “Flight B — Winner”.";
  const TWO_GONE = "Flight B has gone, and its 2 prize lines with it. Recent changes lists them.";
  const STAY = [["Winner", 40], ["Flight A — Winner", 30], ["Best gross", 20]] as const;
  const STILL_THERE = ["Winner 40", "Flight A — Winner 30", "Best gross 20"];
  const move = (t: Club, who: string, to: number): Promise<Answer> => moveFlightPlayer(t.id[who], to);
  const close = (t: Club): Promise<Answer> => setRoundClosed(t.medalId, true, true);

  it.each([
    { how: "she is moved out of it, said beside the Move", open: false, goes: (t: Club) => move(t, "Dee", 0) },
    {
      how: "she left before the draw was published, said by the close that publishes it",
      open: true,
      goes: async (t: Club) => {
        await withdraws(t, "Dee");
        return close(t);
      },
    },
  ])("L6: $how: two lines go, each on the record with its amount", async ({ open, goes }) => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE], open });
    await offered(t, [...STAY, ["Flight B — Winner", 15], ["Flight B — Runner-up", 5]]);
    const answer = await goes(t);
    taken(answer, "the press");
    expect({ draws: await labels(t), lines: await lines(t) }).toEqual({ draws: ["Flight A"], lines: STILL_THERE });
    expect(await removed(t)).toEqual(["Removed Flight B — Runner-up — 5", "Removed Flight B — Winner — 15"]);
    expect(APP.saidAfter(answer)).toBe(TWO_GONE);
  });

  it("L6: a close that has something else to say says that first: Eve is alone in Flight C, and Flight B has gone", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ["Dee", "Ida"], ["Eve", "Fay"]], open: true });
    await offered(t, [...STAY, ["Flight B — Winner", 15]]);
    for (const who of ["Dee", "Ida", "Fay"]) await withdraws(t, who);
    const answer = await close(t);
    taken(answer, "the medal closes");
    expect(APP.saidAfter(answer)).toBe(`Flight C has one player, Eve, so there is no match to play. Move Eve to another flight, or record Eve as the winner of Flight C. ${ONE_GONE}`);
    expect(await lines(t)).toEqual(STILL_THERE);
  });

  /** A knockout from the first tee, still being set up with all that Publish asks for: its draw is fixed by that press and by no close. */
  it("L6: Publish to players fixes the flights of a straight knockout: at the end of what it says, Flight B has gone", async () => {
    made += 1;
    const club = await prisma.organization.create({ data: { name: `${TAG} club ${made}`, kind: "club", timeZone: "Europe/London" } });
    const field = [...OTHER_FOUR, "Dee", "Ida"];
    const { id: eventId } = await prisma.event.create({
      data: {
        organizationId: club.id, name: `${TAG} ${made}`, shape: "knockout", format: "match", status: "draft", dates: "Soon", course: `${TAG} Links`, city: "", address: "", regDeadline: "", capacity: 0,
        bracketMode: "flights", shareToken: `${TAG}-${process.pid}-${made}`,
        customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(STROKE_INDEX), customYards: JSON.stringify(new Array(18).fill(400)),
      },
      select: { id: true },
    });
    const { id: knockoutId } = await prisma.stage.create({ data: { eventId, position: 0, holes: 18, ...knockout() } });
    const t: Club = { eventId, medalId: "", knockoutId, id: {}, email: {} };
    for (const [at, w] of field.entries()) {
      t.email[w] = `${TAG}.${made}.${w}@example.invalid`.toLowerCase();
      t.id[w] = (await prisma.player.create({ data: { eventId, name: `${TAG} ${w}`, email: t.email[w], handicap: at + 1, handicapSource: "manual", seed: at + 1, status: "confirmed" } })).id;
    }
    await divided(eventId, { flights: [OTHER_FOUR, ["Dee", "Ida"]] }, t.id);
    as(eventId, "admin");
    await offered(t, [...STAY, ["Flight B — Winner", 15]]);
    for (const who of ["Dee", "Ida"]) expect(await removeSignup(t.id[who]), `SET-UP: ${who} is taken off the entries`).toMatchObject({ ok: true });
    expect(await lines(t), "nothing is published yet, so no line goes").toEqual([...STILL_THERE, "Flight B — Winner 15"]);
    const answer: Answer = await publishToPlayers(eventId);
    taken(answer, "it is published");
    expect({ draws: await labels(t), lines: await lines(t), removed: await removed(t) }).toEqual({ draws: ["Flight A"], lines: STILL_THERE, removed: ["Removed Flight B — Winner — 15"] });
    const said = APP.saidAfter(answer);
    expect([said.startsWith("Published to players."), said.endsWith(` ${ONE_GONE}`)], said).toEqual([true, true]);
  });

  // The medal is closed and the tournament not launched, so no close and no launch has fixed them. (While the medal is OPEN no first
  // result is recorded: ruling of 24 Dec 2026, KO-1.)
  it("L6: the first result fixes the flights of a tournament not yet published: the lines go, on the record and nowhere else", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ["Dee", "Ida"]], open: true });
    await offered(t, [...STAY, ["Flight B — Winner", 15]]);
    for (const who of ["Dee", "Ida"]) await withdraws(t, who);
    await prisma.stage.update({ where: { id: t.medalId }, data: { closedAt: new Date() } });
    await prisma.event.update({ where: { id: t.eventId }, data: { status: "draft", launchedAt: null } });
    expect({ lines: await lines(t), removed: await removed(t) }, "the withdrawals took nothing").toEqual({ lines: [...STILL_THERE, "Flight B — Winner 15"], removed: [] });
    const answer = await wins(t, "winners-0-0", "Ann", "Gus");
    expect({ draws: await labels(t), lines: await lines(t), removed: await removed(t) }).toEqual({ draws: ["Flight A"], lines: STILL_THERE, removed: ["Removed Flight B — Winner — 15"] });
    expect(APP.saidAfter(answer)).not.toContain("has gone");
  });

  it("H30: one line only: the sentence names it", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    await offered(t, [...STAY, ["Flight B — Winner", 15]]);
    const answer = await move(t, "Dee", 0);
    taken(answer, "she is moved");
    expect({ said: APP.saidAfter(answer), lines: await lines(t), removed: await removed(t) }).toEqual({ said: ONE_GONE, lines: STILL_THERE, removed: ["Removed Flight B — Winner — 15"] });
  });

  /**
   * Prizes saves a line without waiting for the event's lock, so new words can land after the app has read the line and before it takes it
   * off. The write staged is that save's own; its line on the record waits for the lock, so it is left out here.
   */
  it("H30: a colleague gives one of two lines other words while her flight goes: that line is kept with its amount, and only the other has gone", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    await offered(t, [...STAY, ["Flight B — Winner", 15], ["Flight B — Runner-up", 5]]);
    const { id } = (await prizeRows(t)).find((p) => p.category === "Flight B — Runner-up")!;
    meanwhile.ran = 0;
    meanwhile.run = () => prisma.prize.updateMany({ where: { id, eventId: t.eventId }, data: { category: "Best newcomer" } });
    try {
      const answer = await move(t, "Dee", 0);
      taken(answer, "she is moved");
      expect(meanwhile.ran, "SET-UP: the new words landed in between").toBe(1);
      expect({ said: APP.saidAfter(answer), lines: await lines(t), removed: await removed(t) }).toEqual({
        said: ONE_GONE,
        lines: [...STILL_THERE, "Best newcomer 5"],
        removed: ["Removed Flight B — Winner — 15"],
      });
    } finally {
      meanwhile.run = null;
    }
  });

  it("H30: her flight named in brackets at the end is hers too, and a flight said with \"the\" is said with it", async () => {
    const t = await tournament({ flights: [ONE, FOUR], names: ["Championship flight", "First flight"] });
    await offered(t, [["First flight — Winner", 30], ["Best net (Championship flight)", 5]]);
    const answer = await move(t, "Dee", 1);
    taken(answer, "she is moved");
    expect({ said: APP.saidAfter(answer), lines: await lines(t) }).toEqual({
      said: "The Championship flight has gone, and its prize with it: “Best net (Championship flight)”.",
      lines: ["First flight — Winner 30"],
    });
  });

  it("H30: a line in the club's own words stays, and is said in the sentence there is", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE], names: ["Flight A", "Seniors"] });
    await offered(t, [["Seniors — Winner", 15], ["Seniors best net", 5]]);
    const answer = await move(t, "Dee", 0);
    taken(answer, "she is moved");
    expect({ said: APP.saidAfter(answer), lines: await lines(t) }).toEqual({
      said: "Seniors has gone, and its prize with it: “Seniors — Winner”. The prize “Seniors best net” was left as typed. Check its name on Prizes.",
      lines: ["Seniors best net 5"],
    });
  });

  it("H30: no prize line of hers: nothing is said, as today", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    await offered(t, STAY);
    const answer = await move(t, "Dee", 0);
    taken(answer, "she is moved");
    expect({ said: APP.saidAfter(answer), lines: await lines(t), removed: await removed(t) }).toEqual({ said: "", lines: STILL_THERE, removed: [] });
  });

  /**
   * How a prize of a flight that can still go comes to have a winner. An award waits until play is over, and then no flight can go; so
   * the one Final of the tournament is played, the measured prizes are given, and that result is taken back. A tape's prize is moved by
   * no result, so it keeps its winner, and with no result in the flights can be changed again.
   */
  const measuredAndGiven = async (all: ReadonlyArray<readonly [string, number]>, measured: string[]) => {
    const t = await tournament({ flights: [["Ann", "Ben"], ONE] });
    await offered(t, all);
    await wins(t, "winners-0-0", "Ann", "Ben");
    for (const category of measured) await give(t, category, "Ann");
    taken(await undoTieResult({ key: "winners-0-0", players: [t.id.Ann, t.id.Ben], showed: t.id.Ann }), "SET-UP: the Final is taken back");
    expect(await held(t), "SET-UP: the measured prizes are still Ann's").toEqual(Object.fromEntries(all.map(([c]) => [c, measured.includes(c) ? "Ann" : "nobody"])));
    return t;
  };

  it("H30b: a prize of hers that has a winner stays with its winner and amount, the other goes, and both are said", async () => {
    const t = await measuredAndGiven([["Flight B — Nearest the pin", 12], ["Flight B — Winner", 15]], ["Flight B — Nearest the pin"]);
    const answer = await move(t, "Dee", 0);
    taken(answer, "she is moved");
    expect({ held: await held(t), lines: await lines(t), removed: await removed(t) }).toEqual({
      held: { "Flight B — Nearest the pin": "Ann" }, lines: ["Flight B — Nearest the pin 12"], removed: ["Removed Flight B — Winner — 15"],
    });
    expect(APP.saidAfter(answer)).toBe(`${ONE_GONE} The prize “Flight B — Nearest the pin” already has a winner, so it stays on Prizes.`);
  });

  it("H30b: several of each", async () => {
    const measured = ["Flight B — Nearest the pin", "Flight B — Longest drive"];
    const t = await measuredAndGiven([[measured[0], 12], ["Flight B — Winner", 15], [measured[1], 8], ["Flight B — Runner-up", 5]], measured);
    const answer = await move(t, "Dee", 0);
    taken(answer, "she is moved");
    expect(await held(t)).toEqual({ [measured[0]]: "Ann", [measured[1]]: "Ann" });
    expect(APP.saidAfter(answer)).toBe(`${TWO_GONE} 2 prize lines of Flight B already have a winner, so they stay on Prizes.`);
  });

  const NAMED_FOR_ITS_OWN: Array<{ how: string; its: ReadonlyArray<readonly [string, number]>; said: string }> = [
    { how: "one line", its: [["Flight B — Winner", 15]], said: "The prize “Flight B — Winner” stays: the tournament has its own Flight B. Check it on Prizes." },
    { how: "two", its: [["Flight B — Winner", 15], ["Flight B — Runner-up", 5]], said: "2 prize lines named for Flight B stay: the tournament has its own Flight B. Check them on Prizes." },
  ];
  it.each(NAMED_FOR_ITS_OWN)("H30c: the tournament has its own Flight A and Flight B ($how): the line stays, nothing is removed, and it is said", async ({ its, said }) => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE], own: ["A", "B"] });
    await offered(t, [...STAY, ...its]);
    const answer = await move(t, "Dee", 0);
    taken(answer, "she is moved");
    expect({ draws: await labels(t), lines: await lines(t), removed: await removed(t) }).toEqual({ draws: ["Flight A"], lines: [...STILL_THERE, ...its.map(([c, amount]) => `${c} ${amount}`)], removed: [] });
    expect(APP.saidAfter(answer)).toBe(said);
  });

  it("H30c CONTROL: the tournament has ONE flight of its own, which is the whole field, and it is called Flight B: the line goes", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE], own: ["B"] });
    await offered(t, [...STAY, ["Flight B — Winner", 15]]);
    const answer = await move(t, "Dee", 0);
    taken(answer, "she is moved");
    expect({ said: APP.saidAfter(answer), lines: await lines(t) }).toEqual({ said: ONE_GONE, lines: STILL_THERE });
  });

  it("H30d CONTROL: she withdraws before anything is published: her lines are there; put back they still are, and when the draw is published with her in it", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE], open: true });
    await offered(t, [...STAY, ["Flight B — Winner", 15]]);
    const all = [...STILL_THERE, "Flight B — Winner 15"];
    await withdraws(t, "Dee");
    expect({ draws: await labels(t), lines: await lines(t) }, "withdrawn").toEqual({ draws: ["Flight A"], lines: all });
    expect(await reinstateWithdrawn(t.id.Dee), "she is put back").toMatchObject({ ok: true });
    expect({ draws: await labels(t), lines: await lines(t) }, "put back").toEqual({ draws: ["Flight A", "Flight B"], lines: all });
    const answer = await close(t);
    taken(answer, "the medal closes");
    expect({ draws: await labels(t), lines: await lines(t), removed: await removed(t) }, "published").toEqual({ draws: ["Flight A", "Flight B"], lines: all, removed: [] });
    expect(APP.saidAfter(answer)).not.toContain("has gone");
  });

  it("H30e CONTROL: Gus moves from a flight of four to another: every flight is still there, so no line goes and nothing is said", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ["Dee", "Ida"], FOUR] });
    await offered(t, [...STAY, ["Flight B — Winner", 15], ["Flight C — Winner", 5]]);
    const answer = await move(t, "Gus", 2);
    taken(answer, "he is moved");
    expect({ said: APP.saidAfter(answer), lines: await lines(t), removed: await removed(t) }).toEqual({ said: "", lines: [...STILL_THERE, "Flight B — Winner 15", "Flight C — Winner 5"], removed: [] });
  });
});

describe("5. her round reads as not done, and that is right", () => {
  it("H31 CONTROL: unrecorded, the knockout is hers and not done, Today shows her sentence, and play is over when Flight A's Final is in; recorded, it is done", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    const part = async () => (await stateOf(t)).partOf(t.knockoutId, t.id.Dee);
    const step = async () => (await tournamentStatusNow(t.eventId))?.status.step;
    const today = async () => {
      const { round } = await meFor(await stateOf(t), t.email.Dee);
      return { round: round?.stageId, line: round?.tie ? short(myTieLine(round.tie)) : "" };
    };
    const hers = { round: t.knockoutId, line: "You are the only player in Flight B, so you have no match to play. The club will tell you what happens next." };
    await plays(t, 0, OTHER_FOUR, false);
    expect({ part: await part(), step: await step(), today: await today() }, "the Final still to play").toEqual({ part: { his: true, begun: false, done: false }, step: "live", today: hers });
    await wins(t, "winners-1-0", "Ann", "Ben");
    expect({ part: await part(), step: await step(), today: await today() }, "the Final in, and nobody waits for her").toEqual({ part: { his: true, begun: false, done: false }, step: "play-over", today: hers });
    await record(t, 1);
    expect({ part: await part(), step: await step() }, "recorded").toEqual({ part: { his: true, begun: false, done: true }, step: "play-over" });
  });
});

describe("6. the public board goes on showing what is still to play", () => {
  const SHOWN = "Still to play";
  const says = async (t: Club, ...words: string[]) => {
    const news = await APP.publicNews(t.eventId);
    expect(news, "SET-UP: the board opens on the knockout's news").toContain("Latest results");
    return Object.fromEntries(words.map((w) => [w, news.includes(w)]));
  };
  const all = (is: boolean, ...words: string[]) => Object.fromEntries(words.map((w) => [w, is]));

  it("H32: she is recorded the day the draw is out: the board shows her as champion of Flight B, and Flight A's two ties still to play", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    const words = ["Champion Flight B: Dee", SHOWN, "5 players are still in.", "Ann v Gus", "Ben v Cal"];
    await record(t, 1);
    expect(await says(t, ...words)).toEqual(all(true, ...words));
  });

  it("H32: any flight that finishes first: Flight A has its winner, and Flight B's last semi-final is still to play", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, FOUR] });
    await plays(t, 0, OTHER_FOUR);
    await wins(t, "consolation-0-0", "Eve", "Hal");
    const words = ["Champion Flight A: Ann", SHOWN, "Fay v Gil"];
    expect(await says(t, ...words)).toEqual(all(true, ...words));
  });

  it("H32b CONTROL: every Final in: both winners, and nothing still to play", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, FOUR, ONE] });
    await plays(t, 0, OTHER_FOUR);
    await plays(t, 1, FOUR);
    await record(t, 2);
    expect(await says(t, "Champions Flight A: Ann Flight B: Eve Flight C: Dee", SHOWN)).toEqual({ "Champions Flight A: Ann Flight B: Eve Flight C: Dee": true, [SHOWN]: false });
  });

  it("H32b CONTROL: completed with one flight unfinished and another won: nothing is still to play", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, ONE] });
    await record(t, 1);
    await completed(t);
    expect(await says(t, "Champion Flight B: Dee", SHOWN)).toEqual({ "Champion Flight B: Dee": true, [SHOWN]: false });
  });

  // The rule is "until the tournament is completed", whoever has won: so nobody having won makes no difference either.
  it("H32b: completed with no flight won: nothing is still to play", async () => {
    const t = await tournament({ flights: [OTHER_FOUR, FOUR] });
    expect(await says(t, SHOWN), "CONTROL: before").toEqual({ [SHOWN]: true });
    await completed(t);
    expect(await says(t, SHOWN)).toEqual({ [SHOWN]: false });
  });
});
