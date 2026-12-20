import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * CHANGING WHO GOES THROUGH, ONCE THE KNOCKOUT IS DRAWN (the Golf Product Lead's two rulings of 20 Dec 2026), on real rows, pressed
 * at the two doors: Top N overall and Per flight or Overall (`setQualifyMode`), and Top N of each flight (`setQualifyPerGroup`).
 *
 *   r  a tie has a result: refused in the ruled words, asked BEFORE the committee correction, and nothing at all is written;
 *   s  the same number again is never refused, and never draws again;
 *   d  no tie has a result: drawn again, said at the press, and one line of Recent changes, `knockout.arrangement`;
 *   n  nothing the players hold has moved: nothing is said, and nothing is recorded;
 *   c  two presses landing together.
 *
 * Every draw expected is worked by hand from the ruling's order, and no order expected is the order of entry.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/who-goes-through-once-a-tie-has-a-result.audit.test.ts
 */
/** What the test lands as the app writes who goes through. Asked once; `ran` says it was. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), landing: null as null | Promise<unknown>, ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  /**
   * The other write lands before this one where nothing holds it back. Where this save holds the tournament's row, the other waits for
   * it, as it would from another phone: then this one goes on after a second, and the other lands when it has finished.
   */
  const land = async (data: object) => {
    const run = meanwhile.run;
    if (!run || !("qualifyOverall" in data || "qualifyPerGroup" in data)) return;
    meanwhile.run = null;
    meanwhile.ran += 1;
    meanwhile.landing = run();
    await Promise.race([meanwhile.landing, new Promise((r) => setTimeout(r, 1_000))]);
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
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/services/push", async (original) => ({ ...(await original<typeof import("@/lib/services/push")>()), sendPushTo: async () => {} }));

import { divideIntoFlights, openCorrection, setBracketWinner, setQualifyMode, setQualifyPerGroup, setRoundClosed } from "@/app/actions/tournament";
import { loadEventStateUncached } from "../services/tournament";
import { byHand, dayFromNow, knockout, knockoutDrawClub, medal, type Club, type Figure, type SetUp } from "./knockout-draw-club";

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
const LEVEL = "Two players are level for the last qualifying place, so the draw waits until that is settled.";
const KEPT = "Fewer than two players hold a qualifying place on the scores as they stand, so the draw is kept as it was. It is checked again as scores go in.";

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

/** Its qualifying round closed and its draw out, the Organizer signed in. */
const published = async (how: How, more: Partial<SetUp> = {}, scores: Record<string, number> = MEDAL) => {
  const t = await club.tournament({ format: "stroke", rounds: [how === "a medal" ? medal() : byHand(), knockout()], field: EIGHT, ...more });
  signedIn(t);
  if (how === "a medal") await club.cards(t, 0, scores);
  await close(t);
  return t;
};
/** The first tie with two players in it is won by whoever is first in it. The same press again takes that back. */
const aResult = async (t: Club) => {
  const tie = (await loadEventStateUncached(t.eventId))!.brackets.winners.rounds[0].matches.find((m) => m.a.playerId && m.b.playerId)!;
  expect(await setBracketWinner(tie.key, tie.a.playerId!), "the press on the tie is taken").toEqual({ ok: true });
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
    await aResult(t); // the same winner pressed again takes it back
    expect(await rows.bracketWinner.count({ where: { eventId: t.eventId } }), "no tie has a result").toBe(0);
    expect({ refused, taken: told(await setQualifyMode("overall", 2)), ...(await club.draw(t)) }).toEqual({
      refused: { ok: false, error: REFUSAL, said: "", lock: undefined },
      taken: taken(how === "a medal" ? DRAWN : HAND),
      ties: ["Fay v Bea"], byes: [], stored: ["Fay", "Bea"],
    });
  });
});

/** Nine in three flights, by handicap Gil, Ben, Fin, Dan, Ann, Cat, Eve, Ida, Hap. */
const NINE: Record<string, Figure> = { Ann: 14, Ben: 3, Cat: 14, Dan: 8, Eve: 22, Fin: 6, Gil: 1.5, Hap: null, Ida: 30 };
const THREES = { A: ["Ann", "Ben", "Cat"], B: ["Dan", "Eve", "Fin"], C: ["Gil", "Hap", "Ida"] };

describe("r: a knockout of three flights, and only the second has a result", () => {
  it.each([
    { door: "Top N overall", more: { top: 8 }, sizes: [4, 2, 2], press: () => setQualifyMode("overall", 4) },
    { door: "Top N of each flight", more: { each: 2 }, sizes: [2, 2, 2], press: () => setQualifyPerGroup(1) },
  ])("$door: refused in the ruled words, and not a row is written", async ({ more, sizes, press }) => {
    const t = await published("scored by hand", { field: NINE, flights: THREES, inFlights: true, ...more });
    expect(await divideIntoFlights("qualifying", sizes), "the field is divided").toEqual({ ok: true });
    const tie = (await loadEventStateUncached(t.eventId))!.brackets.draws![1].view.rounds[0].matches[0];
    expect(await setBracketWinner(tie.key, tie.a.playerId!), "the result is taken").toEqual({ ok: true });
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
   * How the line words a number for each flight is not ruled, so what is asked is one line, and the ruled end of it.
   * Top 1 of each: Eve of A (12.6, entered before Gus) and Fay of B. Top 3: Eve, Gus, Cal and Fay, Bea, Hal, so Fay and Bea have byes.
   */
  it.each([
    { to: 1, want: { ties: ["Fay v Eve"], byes: [], stored: ["Fay", "Eve"] } },
    { to: 3, want: { ties: ["Eve v Gus", "Hal v Cal"], byes: ["Bea", "Fay"], stored: ["Fay", "Bea", "Hal", "Eve", "Gus", "Cal"] } },
  ])("the top 2 of each flight to the top $to", async ({ to, want }) => {
    const t = await published("scored by hand", { flights: FLIGHTS, each: 2 });
    expect(await club.draw(t), "CONTROL: the top 2 of each").toEqual({ ties: ["Bea v Eve", "Fay v Gus"], byes: [], stored: ["Fay", "Bea", "Eve", "Gus"] });
    await correction();
    const { record, ...rest } = await pressed(t, () => setQualifyPerGroup(to));
    expect(rest).toEqual({ answer: taken(HAND), number: `top ${to} of each flight`, ...want });
    expect(record).toEqual([expect.stringMatching(/^knockout\.arrangement: .*/)]);
    expect(record[0].endsWith(HAND_RECORD), record[0]).toBe(true);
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
    const { record, ...rest } = await pressed(t, () => setQualifyPerGroup(1));
    expect(rest).toEqual({ answer: taken(DRAWN), number: "top 1 of each flight", ties: ["Fay v Eve"], byes: [], stored: ["Fay", "Eve"] });
    expect(record.map((l) => [l.startsWith("knockout.arrangement: "), l.endsWith("The draw has changed.")])).toEqual([[true, true]]);
  });

  it("two level at the new line: the number is saved, the draw waits, and it is said", async () => {
    // Bea and Eve have the same card, so nothing parts them for second place. For fourth, nobody was level.
    const t = await published("a medal", {}, { ...MEDAL, Eve: 2 });
    expect([...(await club.stored(t))].sort(), "CONTROL: Top 4 is published").toEqual(["Bea", "Eve", "Fay", "Hal"]);
    await correction();
    const { answer, number: now, stored } = await pressed(t, () => setQualifyMode("overall", 2));
    expect({ answer, now, stored }).toEqual({ answer: taken(LEVEL), now: "top 2", stored: [] });
  });

  it("its scores cleared since: the number is saved, the draw is kept, and it is said", async () => {
    const t = await published("a medal");
    await rows.scorecard.deleteMany({ where: { eventId: t.eventId } });
    await correction();
    const { answer, number: now, stored } = await pressed(t, () => setQualifyMode("overall", 2));
    expect({ answer, now, stored }).toEqual({ answer: taken(KEPT), now: "top 2", stored: ["Fay", "Bea", "Eve", "Hal"] });
  });

  /** A medal and then a round scored by hand: the handicaps are put in the medal's order, so the two are right whichever decides. */
  it("a medal and then a round scored by hand: Top 4 to Top 2 draws it again, and says so", async () => {
    const t = await club.tournament({
      format: "stroke",
      rounds: [medal({ playedOn: dayFromNow(-2), closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) }), byHand(), knockout()],
      field: { Ann: 20.1, Bea: 5, Cal: 16, Dot: 24, Eve: 9, Fay: 1, Gus: 28, Hal: 12 },
    });
    signedIn(t);
    await club.cards(t, 0, MEDAL);
    await close(t, 1);
    const first = await club.stored(t);
    await correction();
    const { answer, stored } = await pressed(t, () => setQualifyMode("overall", 2));
    expect({ first, stored, ok: answer.ok, changed: answer.said.startsWith("The draw has changed.") }).toEqual({ first: ["Fay", "Bea", "Eve", "Hal"], stored: ["Fay", "Bea"], ok: true, changed: true });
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
    const { answer, stored } = await pressed(t, () => setQualifyMode("overall", 2));
    const closing = await close(t);
    expect({ answer, stored, changed: closing.startsWith("The draw has changed."), then: await club.stored(t) }).toEqual({ answer: taken(), stored: out, changed: true, then: ["Fay", "Bea"] });
  });
});

/**
 * c. TWO PRESSES LANDING TOGETHER. Whichever is first is a right answer. What is never right is a number and a draw that do not agree,
 * or a line of Recent changes that says what did not happen.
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
    meanwhile.run = () => rows.bracketWinner.create({ data: { eventId: t.eventId, key: "winners-0-0", winnerId: t.id.Fay } });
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
