import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PAIRS KNOCKOUT IS REFUSED AT EVERY DOOR, ON REAL ROWS (product ruling, 22 Dec 2026).
 *
 * The fault, proven: a Four-Ball knockout is drawn as single players, so two partners can be drawn against each other.
 * The stop-gap is one rule (`roundShapeMismatch`: a Bracket round in a format played by sides), asked by every door that
 * can put such a round in a tournament, and by Publish for one already stored. Each door is pressed as the secretary's
 * screen presses it (a `"use server"` export is a public endpoint, so a hand-sent request too), and beside each
 * refusal stands the same press that must still go through:
 *
 *   create from the set-up answers   pairs knockout refused in the set-up words; singles knockout made     CONTROL
 *   Rounds & formats, change format  Bracket to Four-Ball refused; round robin to Four-Ball kept           CONTROL
 *   the one save of a round          the same, through `saveRound`
 *   Add round                        Bracket in Four-Ball refused; Bracket in Match Play, RR in Four-Ball  CONTROL
 *   set-up from a description        a Bracket in Foursomes never stored; a Bracket in Match Play stored   CONTROL
 *   Publish                          a stored pairs knockout with its sides is not published; singles is   CONTROL
 *   Copy last event                  the copy is kept as it was (never silently rewritten) and its Publish is refused
 *   the draw's backstop (ruling §3)  a tie's result on an unpublished pairs knockout refused, by the draw    CONTROL
 *                                    and by To play, and no draw frozen; one already held is not changed and may be taken
 *                                    back; singles recorded; one published before the ruling is not touched
 *
 * Written before the cure, from the ruling's words. RED TODAY: every refusal row (each door accepts a pairs knockout).
 * The controls are green today and must stay green.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-pairs-knockout-is-refused-at-every-door.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-pairs-ko";
const EMAIL = `${TAG}@example.invalid`;
const session = { email: EMAIL, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };

vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { addStage, cloneEvent, createEventFromAnswers, publishToPlayers, recordTieResult, setBracketWinner, setStageFormat } = await import(
  "@/app/actions/tournament"
);
const { loadEventState } = await import("@/lib/services/tournament");
const { saveRound } = await import("@/app/actions/rounds");
const { applySetupProposal } = await import("@/app/actions/setup-suggest");

/** The ruled sentence, word for word: every door, the round card and Publish say it. */
const PAIRS_KNOCKOUT =
  "Pairs knockouts are not ready yet: the draw could put two partners against each other. Use Match Play for a knockout of single players.";
/** The set-up questions' own refusal, word for word. */
const SET_UP_REFUSAL = "A knockout is for single players for now. Pairs knockouts are not ready yet.";
/** What Publish must name, whatever sentence it is said in (the checklist's and the card's both carry it). */
const PAIRS_NOT_READY = /Pairs knockouts are not ready yet/;

let org = "";

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
}

/** A club with no plan limit (terms not applied), so no refusal here is the plan's. */
async function club() {
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: session.name }, select: { id: true } });
  session.userId = user.id;
  session.eventId = "";
  const made = await prisma.organization.create({
    data: {
      name: `${TAG} club`,
      kind: "personal",
      subscription: { create: { plan: "free", planTermsApply: false } },
      members: { create: { userId: user.id, role: "owner" } },
    },
    select: { id: true },
  });
  org = made.id;
}

/** Four invented players, confirmed, with handicaps, as Entries leaves them. */
const FIELD = ["Ada Fernhill", "Bram Oakridge", "Cora Lindquist", "Dov Pellworth"];

async function field(eventId: string, prefix: string) {
  const ids: string[] = [];
  for (const [i, name] of FIELD.entries()) {
    const p = await prisma.player.create({
      data: {
        eventId, name: `${TAG} ${name}`, email: `${TAG}.${prefix}.${i}@example.invalid`,
        handicap: 10 + i, handicapSource: "manual", seed: i + 1, status: "confirmed",
      },
      select: { id: true },
    });
    ids.push(p.id);
  }
  return ids;
}

/** Two sides of two, as Teams leaves a four-ball field: everything a pairs round asks for before Publish. */
async function sides(eventId: string, players: string[]) {
  for (const [s, pair] of [[players[0], players[1]], [players[2], players[3]]].entries()) {
    await prisma.team.create({
      data: { eventId, name: `${TAG} side ${s + 1}`, seed: s + 1, members: { create: pair.map((playerId, position) => ({ playerId, position })) } },
    });
  }
}

interface Row {
  shape?: string;
  rounds?: { type: string; format: string }[];
  /** Still being set up, with a field of four: what Publish asks for. */
  entered?: boolean;
  /** Two sides of two as well. */
  paired?: boolean;
}
/** An event put there by hand, still a draft: how a pairs knockout made before the cure is stored. */
async function row(name: string, over: Row = {}): Promise<string> {
  const { shape = "knockout", rounds = [], entered = false, paired = false } = over;
  const event = await prisma.event.create({
    data: {
      organizationId: org, name: `${TAG} ${name}`, shape, format: "match", formationRule: "balanced", status: "draft",
      dates: "Soon", course: `${TAG} Links`, city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      stages: { create: rounds.map((r, position) => ({ position, type: r.type, format: r.format, holes: 18, scoringBasis: "gross", playedOn: "" })) },
    },
    select: { id: true },
  });
  if (entered || paired) {
    const players = await field(event.id, name.replace(/\W+/g, "-").toLowerCase());
    if (paired) await sides(event.id, players);
  }
  return event.id;
}

const PAIRS_BRACKET = [{ type: "Bracket Stage", format: "Four-Ball" }];
const SINGLES_BRACKET = [{ type: "Bracket Stage", format: "Match Play" }];
const SINGLES_ROUND_ROBIN = [{ type: "Round Robin", format: "Match Play" }];

/** The session stands on this event, as the screen it presses from does. */
const on = (id: string) => void (session.eventId = id);
const roundsOf = async (eventId: string) =>
  (await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { type: true, format: true } })).map((s) => [s.type, s.format]);
const firstRound = (eventId: string) => prisma.stage.findFirstOrThrow({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true } });
const statusOf = (id: string) => prisma.event.findUniqueOrThrow({ where: { id }, select: { status: true, launchedAt: true } });
const find = (name: string) => prisma.event.findFirst({ where: { organizationId: org, name: `${TAG} ${name}` }, select: { id: true } });
/** Played as a side of two or more (Four-Ball, Rule 23; Foursomes, Rule 22; the Committee's team forms), by hand. */
const SIDE_FORMATS = ["four-ball", "best ball", "shamble", "foursomes", "alternate shot", "chapman / pinehurst", "greensomes", "scramble", "texas scramble"];
/** A Bracket round in a format played by sides, anywhere in the club: the row the fault needs. */
const pairsBracketsIn = async () =>
  (await prisma.stage.findMany({ where: { event: { organizationId: org }, type: "Bracket Stage" }, select: { format: true } })).filter((s) =>
    SIDE_FORMATS.includes(s.format.trim().toLowerCase()),
  ).length;

/** The questionnaire's answers, as `SetupQuestions` sends them. */
const answers = (name: string, sidesSent: "own" | "pairs") => ({
  running: "knockout", sides: sidesSent, scoring: "match", basis: "net", firstDay: "2031-06-07", count: 1, keeper: "players",
  courseId: "", teeId: "", cardChecked: false, fixCard: false, name: `${TAG} ${name}`,
});

beforeAll(scrub);
beforeEach(() => club());
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("create from the set-up answers", () => {
  it("RED TODAY · a pairs knockout sent by hand is refused in the set-up words, and nothing is made", async () => {
    const res = await createEventFromAnswers({ answers: answers("Pairs Knockout", "pairs"), organizationId: org });
    expect(res, "the set-up questions made a pairs knockout").toEqual({ ok: false, error: SET_UP_REFUSAL });
    expect(await find("Pairs Knockout"), "an event was made of a refused answer").toBeNull();
    expect(await pairsBracketsIn()).toBe(0);
  });

  it("CONTROL · a singles knockout is made, one Bracket in Match Play", async () => {
    expect(await createEventFromAnswers({ answers: answers("Singles Knockout", "own"), organizationId: org })).toMatchObject({ ok: true });
    const made = await find("Singles Knockout");
    expect(made).not.toBeNull();
    expect(await roundsOf(made!.id)).toEqual([["Bracket Stage", "Match Play"]]);
  });
});

describe("Rounds & formats: changing a round's format", () => {
  it("RED TODAY · a Bracket round changed to Four-Ball is refused with the ruled sentence, and keeps Match Play", async () => {
    const ko = await row("Format Change", { rounds: SINGLES_BRACKET });
    on(ko);
    const r = await firstRound(ko);
    expect(await setStageFormat(r.id, "Four-Ball")).toEqual({ ok: false, error: PAIRS_KNOCKOUT });
    expect(await roundsOf(ko)).toEqual([["Bracket Stage", "Match Play"]]);
  });

  it("RED TODAY · the redesigned screen's one save refuses it the same way, and writes nothing", async () => {
    const ko = await row("Round Save", { rounds: SINGLES_BRACKET });
    on(ko);
    const r = await firstRound(ko);
    expect(await saveRound(r.id, { format: "Foursomes" })).toEqual({ ok: false, error: PAIRS_KNOCKOUT });
    expect(await roundsOf(ko)).toEqual([["Bracket Stage", "Match Play"]]);
  });

  it("CONTROL · a round robin changed to Four-Ball is kept, by either door", async () => {
    const league = await row("Member Guest", { shape: "series", rounds: [...SINGLES_ROUND_ROBIN, ...SINGLES_ROUND_ROBIN] });
    on(league);
    const [first, second] = await prisma.stage.findMany({ where: { eventId: league }, orderBy: { position: "asc" }, select: { id: true } });
    expect(await setStageFormat(first.id, "Four-Ball")).toMatchObject({ ok: true });
    expect(await saveRound(second.id, { format: "Four-Ball" })).toMatchObject({ ok: true });
    expect(await roundsOf(league)).toEqual([["Round Robin", "Four-Ball"], ["Round Robin", "Four-Ball"]]);
  });
});

describe("Add round", () => {
  it("RED TODAY · a Bracket in Four-Ball is refused with the ruled sentence, and no round is made", async () => {
    const ko = await row("Add Round");
    on(ko);
    expect(await addStage("Bracket Stage", { format: "Four-Ball" })).toMatchObject({ error: PAIRS_KNOCKOUT });
    expect(await roundsOf(ko)).toEqual([]);
  });

  it("CONTROL · a Bracket in Match Play is added, and a round robin in Four-Ball", async () => {
    const ko = await row("Add Singles");
    on(ko);
    expect((await addStage("Bracket Stage", { format: "Match Play" })).error).toBeUndefined();
    expect(await roundsOf(ko)).toEqual([["Bracket Stage", "Match Play"]]);
    const league = await row("Add Pairs League", { shape: "series" });
    on(league);
    expect((await addStage("Round Robin", { format: "Four-Ball" })).error).toBeUndefined();
    expect(await roundsOf(league)).toEqual([["Round Robin", "Four-Ball"]]);
  });
});

describe("set-up from a description", () => {
  it("RED TODAY · a Bracket in Foursomes is never stored, and the secretary is told in the ruled sentence", async () => {
    const ko = await row("Described");
    on(ko);
    const res = await applySetupProposal([
      { type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", description: "" },
      { type: "Bracket Stage", format: "Foursomes", holes: 18, scoringBasis: "net", description: "" },
    ]);
    // The ruling allows the round to be dropped or the whole proposal refused; either way the sentence is said.
    expect(res.error, "a pairs knockout from a description was taken without a word").toBe(PAIRS_KNOCKOUT);
    expect(await pairsBracketsIn(), "a Bracket round in Foursomes was stored").toBe(0);
  });

  it("CONTROL · a qualifying medal and a Bracket in Match Play are stored as described", async () => {
    const ko = await row("Described Singles");
    on(ko);
    expect(
      await applySetupProposal([
        { type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", description: "" },
        { type: "Bracket Stage", format: "Match Play", holes: 18, scoringBasis: "net", description: "" },
      ]),
    ).toMatchObject({ ok: true });
    expect(await roundsOf(ko)).toEqual([["Stroke Play Round", "Stroke Play"], ["Bracket Stage", "Match Play"]]);
  });
});

describe("Publish, for a pairs knockout already stored", () => {
  it("RED TODAY · with its field and its two sides it is still not published, and Publish names why", async () => {
    // Everything else Publish asks for is there (a field, two sides of two, a day, a card), so the only reason left
    // to refuse is the one under test — and the CONTROL below is the same event in Match Play, published.
    const ko = await row("Stored Pairs", { rounds: PAIRS_BRACKET, paired: true });
    on(ko);
    const res = await publishToPlayers(ko);
    expect(res.ok, "a pairs knockout was published: the draw puts single players in, so partners can meet").toBe(false);
    expect(res.error).toMatch(PAIRS_NOT_READY);
    expect(await statusOf(ko)).toEqual({ status: "draft", launchedAt: null });
    expect(await roundsOf(ko), "never silently changed").toEqual([["Bracket Stage", "Four-Ball"]]);
  });

  it("CONTROL · the same event as a singles knockout is published", async () => {
    const ko = await row("Stored Singles", { rounds: SINGLES_BRACKET, entered: true });
    on(ko);
    expect(await publishToPlayers(ko)).toMatchObject({ ok: true });
    expect((await statusOf(ko)).status).not.toBe("draft");
  });
});

describe("Copy last event", () => {
  it("RED TODAY · a copied pairs knockout arrives as it was, and its Publish is refused", async () => {
    const source = await row("Last Year Pairs", { rounds: PAIRS_BRACKET });
    on(source);
    expect(await cloneEvent(source, `${TAG} This Year Pairs`, { startOn: "2031-06-07", endOn: "" })).toMatchObject({ ok: true });
    const copy = await find("This Year Pairs");
    expect(copy).not.toBeNull();
    expect(await roundsOf(copy!.id), "the copy was rewritten without a word").toEqual([["Bracket Stage", "Four-Ball"]]);
    // Entered and paired, as the secretary would before publishing it.
    await sides(copy!.id, await field(copy!.id, "copy"));
    on(copy!.id);
    const res = await publishToPlayers(copy!.id);
    expect(res.ok, "a copied pairs knockout was published").toBe(false);
    expect(res.error).toMatch(PAIRS_NOT_READY);
  });

  it("CONTROL · a copied singles knockout, entered, is published", async () => {
    const source = await row("Last Year Singles", { rounds: SINGLES_BRACKET });
    on(source);
    expect(await cloneEvent(source, `${TAG} This Year Singles`, { startOn: "2031-06-07", endOn: "" })).toMatchObject({ ok: true });
    const copy = await find("This Year Singles");
    expect(await roundsOf(copy!.id)).toEqual([["Bracket Stage", "Match Play"]]);
    await field(copy!.id, "copy-singles");
    on(copy!.id);
    expect(await publishToPlayers(copy!.id)).toMatchObject({ ok: true });
  });
});

/**
 * THE DRAW'S BACKSTOP (ruling §3: "the Bracket draw action also refuses with the same sentence as a backstop").
 *
 * There is no separate draw press: the draw is frozen by the first result (`tieWriteUnderLock` writes `bracketDraw`).
 * So an unpublished pairs knockout (a copy, or one made before the cure) whose secretary records a tie on the draw, or
 * on its To play list, would freeze a draw of single players in which partners can meet. Publish refuses it first; this
 * is the door behind. A knockout published before the ruling is not touched (ruling §3), so it still takes its results.
 */
describe("the draw's backstop: no tie result freezes an unpublished pairs knockout", () => {
  /** A stored knockout of four entered players, one bracket, and its first tie as the draw shows it. */
  async function knockout(name: string, rounds: { type: string; format: string }[]) {
    const id = await row(name, { rounds, entered: true });
    await prisma.event.update({ where: { id }, data: { bracketMode: "single" } });
    on(id);
    const tie = (await loadEventState(id))!.brackets.winners.rounds[0].matches[0];
    // The fixture's own fact, read rather than assumed: the draw seats two of the four in its first tie.
    expect(tie.a.playerId && tie.b.playerId, "the fixture's draw has no first tie of two players").toBeTruthy();
    // The two players the page drew at that tie: every press says which tie it was for (n14, 23 Dec 2026).
    return { id, tie, seen: [tie.a.playerId!, tie.b.playerId!] };
  }
  const drawOf = (id: string) => prisma.event.findUniqueOrThrow({ where: { id }, select: { bracketDraw: true } });
  const resultsOf = (id: string) => prisma.bracketWinner.count({ where: { eventId: id } });

  it("RED TODAY · a winner pressed on the draw is refused with the ruled sentence, and the draw is not frozen", async () => {
    const { id, tie, seen } = await knockout("Draw Pairs", PAIRS_BRACKET);
    expect(await setBracketWinner(tie.key, tie.a.playerId!, seen, ""), "a tie result was recorded on a pairs knockout").toEqual({ ok: false, error: PAIRS_KNOCKOUT });
    expect(await resultsOf(id), "a BracketWinner row was written").toBe(0);
    expect((await drawOf(id)).bracketDraw, "the draw of single players was frozen").toBe("");
    expect(await roundsOf(id), "never silently changed").toEqual([["Bracket Stage", "Four-Ball"]]);
  });

  it("RED TODAY · the same tie recorded from To play is refused the same way, and nothing is written", async () => {
    const { id, tie, seen } = await knockout("To Play Pairs", PAIRS_BRACKET);
    const res = await recordTieResult({ key: tie.key, players: seen, winnerId: tie.b.playerId!, how: "played", margin: "2&1", showed: "" });
    expect(res, "a tie result was recorded on a pairs knockout from To play").toEqual({ ok: false, error: PAIRS_KNOCKOUT });
    expect(await resultsOf(id)).toBe(0);
    expect((await drawOf(id)).bracketDraw).toBe("");
  });

  it("a result an unpublished pairs knockout already holds is not changed to the other player, and can still be taken back", async () => {
    const { id, tie, seen } = await knockout("Held Pairs", PAIRS_BRACKET);
    // The result as the draw took it before the cure: recorded by the same press while the row stood published, then a draft again.
    await prisma.event.update({ where: { id }, data: { status: "live", launchedAt: new Date() } });
    expect(await setBracketWinner(tie.key, tie.a.playerId!, seen, "")).toEqual({ ok: true });
    await prisma.event.update({ where: { id }, data: { status: "draft", launchedAt: null } });
    // A changed result does not pass through the one write of a first result, so the draw's own door asks.
    expect(await setBracketWinner(tie.key, tie.b.playerId!, seen, tie.a.playerId!), "a pairs knockout's result was changed").toEqual({ ok: false, error: PAIRS_KNOCKOUT });
    expect((await prisma.bracketWinner.findFirstOrThrow({ where: { eventId: id }, select: { winnerId: true } })).winnerId).toBe(tie.a.playerId);
    expect(await setBracketWinner(tie.key, tie.a.playerId!, seen, tie.a.playerId!), "taking a result back was refused").toEqual({ ok: true });
    expect(await resultsOf(id)).toBe(0);
  });

  it("CONTROL · a singles knockout's tie is recorded on the draw, and its draw is frozen by it", async () => {
    const { id, tie, seen } = await knockout("Draw Singles", SINGLES_BRACKET);
    expect(await setBracketWinner(tie.key, tie.a.playerId!, seen, "")).toEqual({ ok: true });
    expect(await resultsOf(id)).toBe(1);
    expect((await drawOf(id)).bracketDraw).not.toBe("");
  });

  it("CONTROL · a pairs knockout published before the ruling is not touched: its tie is still recorded", async () => {
    const { id, tie, seen } = await knockout("Published Pairs", PAIRS_BRACKET);
    await prisma.event.update({ where: { id }, data: { status: "live", launchedAt: new Date() } });
    expect(await setBracketWinner(tie.key, tie.b.playerId!, seen, "")).toEqual({ ok: true });
    expect(await resultsOf(id)).toBe(1);
  });
});
