import "dotenv/config";
import { cloneElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { GOLF_FORMATS, sharesOneCard } from "@/lib/formats";
import { STAGE_TYPES } from "@/lib/stage-types";

/**
 * SCORE ENTRY MARKS THE MATCHES IT DRAWS, NOT THE ONES STORED A MOMENT LATER (19 Dec 2026, review finding M1), on real rows.
 *
 * The matches on the page come from `loadEventState`, which the layout round the page asks for too: whoever asks first reads them, and
 * both get that answer. The page made its marks from a read of its own, so a result saved between the two was marked and not drawn:
 * the first Clear took it. Here the layout has read the matches, a result lands, and the real page is asked for.
 *
 * AND EVERY ROUND WHOSE SCREEN OFFERS CLEAR SCORES HAS ITS MARKS (finding M2). None were made for a knockout, and one played in pairs is
 * scored on the side's own screen, which offers Clear scores: every clear of it was refused, however often the page was opened again.
 * Every kind of round, in every format, through the real page.
 *
 * AND A ROUND PLAYED IN SIDES IS SCORED ON ITS OWN SCREEN ONLY (QA's gate, 19 Dec 2026). Chosen in the list of rounds it drew each
 * player's card, blank, while its sides' cards stood stored: Clear scores took them unseen. The list opens the round's own screen
 * instead, and whatever the list was the only door to is there: its matches' approval, and Clear scores for one kept by tapping.
 *
 * AND THE CARDS ARE MARKED FROM THE ROWS THE PAGE'S STATE WAS READ WITH (24 Dec 2026), as the matches are, and the list of rounds draws
 * those very rows. Every one of them, as stored: one left out of the marks is a round whose clear is always refused. And one saved since
 * has no mark, whether the page draws it (a side's own screen, a match's strokes) or not (the list of rounds): the clear is refused.
 *
 * AND A PLAY-OFF HOLE IS LOOKED FOR ONLY WHERE THERE CAN BE ONE (24 Dec 2026, `playoffHolesCanBe`): a tournament with no league in it
 * is not asked. One that is there and not looked for has no mark, so every clear of its round would be refused.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/clear-scores-marks-the-matches-it-draws.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-clear-marks-drawn";

const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin", guest: null };
/** The answer the layout already has, while there is one. */
const layout = vi.hoisted(() => ({ read: null as object | null }));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/page-helpers", async (original) => ({ ...(await original<object>()), requireScreen: async () => session }));
vi.mock("@/lib/services/screens-shown", async (original) => ({ ...(await original<object>()), screensShownFor: async () => new Set(), keepingPreview: async (path: string) => path }));
vi.mock("@/lib/services/tournament", async (original) => {
  const real = await original<typeof import("@/lib/services/tournament")>();
  return { ...real, loadEventState: async (id: string) => layout.read ?? real.loadEventState(id) };
});
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));
// Score entry's own buttons are drawn below, and these are not among them: the two pads only say that they are there.
vi.mock("@/components/ScoreEntryClient", async (original) => ({ ...(await original<object>()), ScoreEntryClient: () => "zz match pad" }));
vi.mock("@/components/StrokePlayEntry", async (original) => ({ ...(await original<object>()), StrokePlayEntry: () => "zz stroke pad" }));
vi.mock("@/components/RoundVenue", async (original) => ({ ...(await original<object>()), RoundVenue: () => null }));
vi.mock("@/components/RoundApproval", async (original) => ({ ...(await original<object>()), RoundApproval: () => null }));
vi.mock("@/components/KnockoutTies", async (original) => ({ ...(await original<object>()), KnockoutTies: () => null }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { clearRoundScores, confirmMatches, reopenMatch } = await import("@/app/actions/tournament");
const { setLeagueSettings, setPlayoffHoleWinner } = await import("@/app/actions/league");
const { prisma: appPrisma } = await import("@/lib/db");
const { loadEventState, loadEventStateUncached } = await import("@/lib/services/tournament");
const { default: EntryPage } = await import("@/app/(app)/entry/page");
const { correctionColumns } = await import("./correction-fixture");

const BLANK = JSON.stringify(new Array(18).fill(null));
const firstHole = (v: string) => JSON.stringify([v, ...new Array(17).fill(null)]);

let eventId = "";
let flight = "";
let stageId = "";
let people: string[] = [];
let begun = "";
let blank = "";

const cleanup = () => prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });

beforeAll(async () => {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const name = `${TAG} weekend`;
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: org.id, name, status: "live", ...correctionColumns(name, "rounds"),
        dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}-${Date.now()}`,
        customPars: JSON.stringify(new Array(18).fill(4)),
        customYards: JSON.stringify(new Array(18).fill(400)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    })
  ).id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: session.email, name: session.name, role: "admin" } });
  flight = (await prisma.group.create({ data: { eventId, name: `${TAG} flight`, position: 0 } })).id;
  people = [];
  for (const [i, who] of ["ann", "ben", "cal", "dot"].entries()) {
    people.push((await prisma.player.create({ data: { eventId, groupId: flight, name: `${TAG} ${who}`, email: `${TAG}-${who}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 } })).id);
  }
  stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross" } })).id;
});
afterAll(async () => {
  try {
    await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

beforeEach(async () => {
  layout.read = null;
  await prisma.match.deleteMany({ where: { eventId } });
  const match = async (a: number, b: number, holes: string) =>
    (await prisma.match.create({ data: { eventId, stageId, groupId: flight, round: 1, playerAId: people[a], playerBId: people[b], teamAId: "", teamBId: "", holes } })).id;
  begun = await match(0, 1, firstHole("H"));
  blank = await match(2, 3, BLANK);
});

type Part = { props: Record<string, unknown> };
/** Every element the page answers with, and what each was handed. */
function partsOf(node: unknown, out: Part[] = []): Part[] {
  if (Array.isArray(node)) for (const n of node) partsOf(n, out);
  else if (isValidElement(node)) {
    const part = node as unknown as Part;
    out.push(part);
    for (const value of Object.values(part.props)) partsOf(value, out);
  }
  return out;
}
/** The page as the organizer is sent it, `at` a round: its matches' and its players' cards, and the marks its Clear scores hands back. */
const page = async (at = stageId) => {
  const screen = partsOf(await EntryPage({ searchParams: Promise.resolve({ round: at }) })).find((p) => "scoresShown" in p.props && "rounds" in p.props);
  if (!screen) throw new Error("the page drew no Score entry");
  const rounds = screen.props.rounds as {
    stageId: string;
    matches: { id: string; holes: (string | null)[]; bStrokes: (number | null)[] }[];
    stroke: { cardsByPlayer: Record<string, unknown[]>; writeNoByPlayer?: Record<string, number> };
  }[];
  const { matches, stroke } = rounds.find((r) => r.stageId === at)!;
  return {
    first: (id: string) => matches.find((m) => m.id === id)!.holes[0],
    strokesOfB: (id: string) => matches.find((m) => m.id === id)!.bStrokes,
    card: (playerId: string) => stroke.cardsByPlayer[playerId],
    numbers: stroke.writeNoByPlayer,
    marks: (screen.props.scoresShown as Record<string, string[]>)[at] ?? [],
  };
};
const holesOf = async (id: string) => (await prisma.match.findUniqueOrThrow({ where: { id } })).holes;
/** The words inside an element, whatever is nested in it. */
const wordsIn = (node: unknown): string =>
  typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(wordsIn).join("") : isValidElement(node) ? wordsIn((node as unknown as Part).props.children) : "";
const partsAt = async (at: string) => partsOf(await EntryPage({ searchParams: Promise.resolve({ round: at }) }));
/**
 * Score entry opened at `at`, with `round` in front of the organizer: is Clear scores on the screen, and which marks would it hand back.
 * `html`: the screen as drawn, where the list of rounds is the way to the round.
 */
const openedAt = async (at: string, round: string): Promise<{ offered: boolean; marks: string[]; html: string }> => {
  const parts = await partsAt(at);
  const sides = parts.find((p) => "sideCards" in p.props && "scoresShown" in p.props);
  if (sides) return { offered: true, marks: sides.props.scoresShown as string[], html: "" };
  const players = parts.find((p) => "scoresShown" in p.props && "rounds" in p.props);
  const index = players ? (players.props.rounds as { stageId: string }[]).findIndex((r) => r.stageId === round) : -1;
  if (!players || index < 0) return { offered: false, marks: [], html: "" };
  // As choosing it in the list of rounds does.
  const html = renderToStaticMarkup(cloneElement(players as unknown as ReactElement<{ activeIndex: number }>, { activeIndex: index }));
  return { offered: html.includes("Clear scores</button>"), marks: (players.props.scoresShown as Record<string, string[]>)[round] ?? [], html };
};

/**
 * EACH CARD IS HANDED ITS WRITE NUMBER (24 Dec 2026): what the screen says it had seen when a score is pressed. A read that does not
 * ask for the number holds none, and a screen handed none says no order, so nothing would show but the old faults.
 */
describe("Score entry is told the write number of every card it draws", () => {
  const card = { strokes: JSON.stringify([5, ...new Array(17).fill(null)]) };

  it("a player's strokes: the card's own number, and none said for a player with no card", async () => {
    const round = (await prisma.stage.create({ data: { eventId, position: 8, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
    try {
      await prisma.scorecard.create({ data: { ...card, eventId, stageId: round, playerId: people[0], writeNo: 6 } });
      const shown = await page(round);
      expect(shown.card(people[0]), "CONTROL: the card is drawn").toHaveLength(18);
      expect(shown.numbers).toEqual({ [people[0]]: 6 });
    } finally {
      await prisma.stage.delete({ where: { id: round } });
    }
  });

  it("a side's card: its own number, and one nobody has begun its match's", async () => {
    const round = (await prisma.stage.create({ data: { eventId, position: 9, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross" } })).id;
    try {
      const sides: string[] = [];
      for (const [i, members] of [[0, 1], [2, 3]].entries()) {
        const { id } = await prisma.team.create({ data: { eventId, stageId: round, name: `${TAG} numbered ${i}`, seed: i + 1 } });
        await prisma.teamMember.createMany({ data: members.map((who, position) => ({ teamId: id, playerId: people[who], position })) });
        sides.push(id);
      }
      const match = (await prisma.match.create({ data: { eventId, stageId: round, groupId: flight, round: 1, playerAId: "", playerBId: "", teamAId: sides[0], teamBId: sides[1], holes: BLANK, writeNo: 4 } })).id;
      await prisma.teamScorecard.create({ data: { ...card, eventId, stageId: round, matchId: match, teamId: sides[0], playerId: people[0], writeNo: 7 } });
      const teams = partsOf(await EntryPage({ searchParams: Promise.resolve({ round }) })).find((p) => "teams" in p.props && "note" in p.props)?.props.teams as { cards: { playerId: string; writeNo?: number }[] }[] | undefined;
      const told = Object.fromEntries((teams ?? []).flatMap((t) => t.cards).map((c) => [c.playerId, c.writeNo]));
      expect(told).toEqual({ [people[0]]: 7, [people[1]]: 4, [people[2]]: 4, [people[3]]: 4 });
    } finally {
      await prisma.stage.delete({ where: { id: round } });
    }
  });
});

describe("the marks on Score entry are of the matches it draws", () => {
  it("CONTROL: nothing lands while it is drawn, so the match it shows is cleared", async () => {
    layout.read = await loadEventState(eventId);
    const shown = await page();
    expect([shown.first(begun), shown.first(blank)]).toEqual(["H", null]);
    expect(shown.marks).toHaveLength(1);
    expect(await clearRoundScores(stageId, [], shown.marks)).toMatchObject({ ok: true, cleared: 1 });
    expect(await holesOf(begun)).toBe(BLANK);
  });

  it("a result saved after the matches were read and before the page was drawn: drawn blank, so the clear is refused and it stands", async () => {
    layout.read = await loadEventState(eventId);
    await prisma.match.update({ where: { id: blank }, data: { holes: firstHole("A"), scoredAt: new Date() } });
    const shown = await page();
    layout.read = null;
    expect(shown.first(blank), "CONTROL: the page draws the match as the layout read it").toBeNull();
    const answer = await clearRoundScores(stageId, [], shown.marks);
    expect(await holesOf(blank), "a result the page never showed was cleared").toBe(firstHole("A"));
    expect(answer).toMatchObject({ ok: false, cleared: 0 });
  });

  /** One player's strokes on a match's card, the first hole of it. */
  const strokesOn = (matchId: string, slot: "A" | "B") => prisma.matchScorecard.create({ data: { eventId, matchId, slot, strokes: JSON.stringify([5, ...new Array(17).fill(null)]) } });

  it("the strokes on a match's card are marked in the round its match is in: the page's own marks clear them", async () => {
    await strokesOn(begun, "A");
    const shown = await page();
    expect(shown.marks, "the match, and the card under it").toHaveLength(2);
    expect(await clearRoundScores(stageId, [], shown.marks)).toMatchObject({ ok: true });
    expect(await prisma.matchScorecard.count({ where: { matchId: begun } })).toBe(0);
  });

  it("strokes put on a match's card after the state was read: drawn and not marked, so the clear is refused and they stand", async () => {
    await strokesOn(begun, "A");
    layout.read = await loadEventState(eventId);
    await strokesOn(begun, "B");
    const shown = await page();
    layout.read = null;
    expect(shown.strokesOfB(begun)[0], "CONTROL: the page reads a match's strokes for itself, after its state").toBe(5);
    expect(await clearRoundScores(stageId, [], shown.marks)).toMatchObject({ ok: false, cleared: 0, changed: true });
    expect(await prisma.matchScorecard.count({ where: { matchId: begun } })).toBe(2);
  });
});

describe("wherever Clear scores is offered, the page has marked the round's scores", () => {
  /** Two or more on a side, written out: the rounds scored on the side's own screen. */
  const IN_SIDES = ["Four-Ball", "Best Ball", "Shamble", "Foursomes", "Alternate Shot", "Chapman / Pinehurst", "Greensomes", "Scramble", "Texas Scramble"];
  let round = "";
  let side = "";
  beforeAll(async () => {
    round = (await prisma.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Four-Ball", holes: 18, scoringBasis: "gross" } })).id;
    side = (await prisma.team.create({ data: { eventId, stageId: round, name: `${TAG} side`, seed: 1 } })).id;
    await prisma.teamMember.createMany({ data: [0, 1].map((position) => ({ teamId: side, playerId: people[position], position })) });
  });
  const stored = async () => (await prisma.scorecard.count({ where: { stageId: round } })) + (await prisma.teamScorecard.count({ where: { stageId: round } }));
  /** The round made this kind, with one card in it: a side's, or a player's where everybody plays for himself. */
  const holding = async (type: string, format: string) => {
    await prisma.stage.update({ where: { id: round }, data: { type, format } });
    await prisma.scorecard.deleteMany({ where: { stageId: round } });
    await prisma.teamScorecard.deleteMany({ where: { stageId: round } });
    const card = { eventId, stageId: round, strokes: JSON.stringify([5, ...new Array(17).fill(null)]) };
    if (IN_SIDES.includes(format)) await prisma.teamScorecard.create({ data: { ...card, teamId: side, playerId: sharesOneCard(format) ? "" : people[0] } });
    else await prisma.scorecard.create({ data: { ...card, playerId: people[0] } });
  };
  const opened = (at: string) => openedAt(at, round);

  it("a knockout played in pairs, with a side's card in it: the page's own marks clear it", async () => {
    await holding("Bracket Stage", "Four-Ball");
    const screen = await opened(round);
    expect(screen.offered, "CONTROL: the side's screen offers Clear scores").toBe(true);
    expect(await clearRoundScores(round, [], screen.marks)).toMatchObject({ ok: true });
    expect(await stored()).toBe(0);
  });

  it.each([...STAGE_TYPES])("%s, in every format: offered with the round's marks and cleared, or not offered and not marked", async (type) => {
    const wrong: string[] = [];
    for (const { name: format } of GOLF_FORMATS) {
      const inSides = IN_SIDES.includes(format);
      await holding(type, format);
      const own = await opened(round);
      const listed = await opened(stageId);
      // A knockout of players is its ties, and a round in sides its sides' cards: the list of rounds draws neither.
      if (own.offered !== (inSides || type !== "Bracket Stage")) wrong.push(`${format}: its own screen ${own.offered ? "offers" : "does not offer"} Clear scores`);
      if (listed.offered !== (type !== "Bracket Stage" && !inSides)) wrong.push(`${format}: the list of rounds ${listed.offered ? "offers" : "does not offer"} Clear scores`);
      if (listed.offered && listed.marks.length !== 1) wrong.push(`${format}: the list of rounds offers Clear scores with ${listed.marks.length} marks for one score`);
      if (!listed.offered && listed.marks.length > 0) wrong.push(`${format}: the list of rounds is handed marks for cards it does not draw`);
      // Chosen there, a round in sides has one way on, to its own screen, and nowhere to type or import a player's card. A cup's session
      // in pairs is never in the list, and a knockout says where its ties are.
      if (inSides && type !== "Bracket Stage" && type !== "Team Session") {
        if (!listed.html.includes(`href="/entry?round=${round}"`)) wrong.push(`${format}: chosen in the list of rounds, no way on to its own screen`);
        for (const card of ["zz match pad", "zz stroke pad", "Import scores", "Whole field"]) if (listed.html.includes(card)) wrong.push(`${format}: chosen in the list of rounds, a player's card: ${card}`);
      }
      if (!own.offered) {
        if (own.marks.length > 0) wrong.push(`${format}: marked, with no Clear scores`);
        continue;
      }
      const answer = await clearRoundScores(round, [], own.marks);
      if (!answer.ok || (await stored()) > 0) wrong.push(`${format}: Clear scores is offered and refused: ${answer.error ?? "no reason given"}`);
    }
    expect(wrong).toEqual([]);
  });

  it.each(["an assistant", "a casual round"])("%s: no Clear scores, and no marks", async (who) => {
    const { shape } = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { shape: true } });
    if (who === "an assistant") session.viewRole = "assistant";
    else await prisma.event.update({ where: { id: eventId }, data: { shape: "match" } });
    try {
      for (const [type, format] of [["Round Robin", "Four-Ball"], ["Stroke Play Round", "Stroke Play"]]) {
        await holding(type, format);
        for (const at of [round, stageId]) expect(await opened(at), `${format}, at ${at === round ? "its own screen" : "the list of rounds"}`).toMatchObject({ offered: false, marks: [] });
      }
    } finally {
      session.viewRole = "admin";
      await prisma.event.update({ where: { id: eventId }, data: { shape } });
    }
  });
});

describe("a round played in pairs", () => {
  let pairs = "";
  let oaks = "";
  let elms = "";
  beforeAll(async () => {
    pairs = (await prisma.stage.create({ data: { eventId, position: 2, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross" } })).id;
    const side = async (name: string, seed: number, members: number[]) => {
      const { id } = await prisma.team.create({ data: { eventId, stageId: pairs, name: `${TAG} ${name}`, seed } });
      await prisma.teamMember.createMany({ data: members.map((who, position) => ({ teamId: id, playerId: people[who], position })) });
      return id;
    };
    oaks = await side("oaks", 1, [0, 1]);
    elms = await side("elms", 2, [2, 3]);
  });
  /** The round made this kind, with one match in it: Oaks v Elms, or Ann v Ben where it is not played in pairs. */
  const matchIn = async (type: string, format: string, matchKeptBy: string, holes: string) => {
    await prisma.teamScorecard.deleteMany({ where: { stageId: pairs } });
    await prisma.stage.update({ where: { id: pairs }, data: { type, format, matchKeptBy, scoreInput: format === "Match Play" ? "hole-results" : "" } });
    const who = format === "Match Play" ? { playerAId: people[0], playerBId: people[1], teamAId: "", teamBId: "" } : { playerAId: "", playerBId: "", teamAId: oaks, teamBId: elms };
    return (await prisma.match.create({ data: { eventId, stageId: pairs, groupId: flight, round: 1, ...who, holes } })).id;
  };

  it.each(["the whole round", "one ticked player"])("a side's card is stored and the round is chosen in the list of rounds, %s: the card stands", async (what) => {
    const id = await matchIn("Round Robin", "Four-Ball", "", BLANK);
    const strokes = JSON.stringify([5, ...new Array(17).fill(null)]);
    await prisma.teamScorecard.create({ data: { eventId, stageId: pairs, matchId: id, teamId: oaks, playerId: people[0], strokes } });
    const screen = await openedAt(stageId, pairs);
    const answer = await clearRoundScores(pairs, what === "the whole round" ? [] : [people[0]], screen.marks);
    expect((await prisma.teamScorecard.findMany({ where: { stageId: pairs } })).map((c) => c.strokes), "a side's card this screen never drew was cleared").toEqual([strokes]);
    expect(answer).toMatchObject({ ok: false, cleared: 0, changed: true });
    expect(screen.offered, "offered over cards this screen does not draw").toBe(false);
  });

  it("a side's card saved after the state was read: its own screen draws it and has no mark for it, so the clear is refused and it stands", async () => {
    const id = await matchIn("Round Robin", "Four-Ball", "", BLANK);
    layout.read = await loadEventState(eventId);
    const strokes = JSON.stringify([5, ...new Array(17).fill(null)]);
    await prisma.teamScorecard.create({ data: { eventId, stageId: pairs, matchId: id, teamId: oaks, playerId: people[0], strokes } });
    const parts = await partsAt(pairs);
    layout.read = null;
    const sides = parts.find((p) => "teams" in p.props && "note" in p.props)?.props.teams as { matchId: string; cards: { playerId: string; strokes: (number | null)[] }[] }[] | undefined;
    const drawn = sides?.filter((t) => t.matchId === id).flatMap((t) => t.cards).find((c) => c.playerId === people[0]);
    expect(drawn?.strokes[0], "CONTROL: the side's screen reads its cards for itself, after its state").toBe(5);
    const marks = parts.find((p) => "sideCards" in p.props && "scoresShown" in p.props)?.props.scoresShown as string[] | undefined;
    expect(marks, "marked, though the state never held it").toEqual([]);
    expect(await clearRoundScores(pairs, [], marks ?? [])).toMatchObject({ ok: false, cleared: 0, changed: true });
    expect((await prisma.teamScorecard.findMany({ where: { stageId: pairs } })).map((c) => c.strokes)).toEqual([strokes]);
  });

  it.each([
    ["a round robin of pairs", "Round Robin", "Four-Ball", "holes", ["oaks", "elms"]],
    ["a cup's session in pairs", "Team Session", "Four-Ball", "", ["oaks", "elms"]],
    ["a cup's singles", "Team Session", "Match Play", "", ["ann", "ben"]],
  ] as const)("%s, kept by tapping: its own screen says where each match stands, and the organizer clears it there", async (_what, type, format, keptBy, [a, b]) => {
    const id = await matchIn(type, format, keptBy, firstHole("A"));
    const parts = await partsAt(pairs);
    const link = parts.find((p) => String(p.props.href ?? "").endsWith(`&m=${id}`));
    expect(wordsIn(link)).toBe(`${TAG} ${a} v ${TAG} ${b} · ${TAG} ${a} 1 up with 17 to play`);

    session.viewRole = "assistant";
    try {
      expect(await openedAt(pairs, pairs), "an assistant is offered what only an organizer may do").toMatchObject({ offered: false, marks: [] });
    } finally {
      session.viewRole = "admin";
    }

    const own = await openedAt(pairs, pairs);
    expect(own.offered, "kept by tapping, with no way to clear it").toBe(true);
    expect(await clearRoundScores(pairs, [], own.marks)).toMatchObject({ ok: true });
    expect(await holesOf(id)).toBe(BLANK);
  });

  it.each([
    ["conceded", false, "Conceded"],
    ["lost by a pair that did not turn up", true, "Not played"],
  ] as const)("a match %s says so beside its name: nobody concedes by staying away", async (_what, absent, says) => {
    const id = await matchIn("Round Robin", "Four-Ball", "holes", BLANK);
    await prisma.match.update({ where: { id }, data: { forfeitedBy: elms, absentSide: absent ? elms : "" } });
    const link = (await partsAt(pairs)).find((p) => String(p.props.href ?? "").endsWith(`&m=${id}`));
    expect(wordsIn(link)).toBe(`${TAG} oaks v ${TAG} elms · ${says}`);
  });

  describe("the play-off holes among the marks", () => {
    /** The page opened at the round, with how many times it looked for a play-off hole to mark. */
    const looked = async () => {
      const read = vi.spyOn(appPrisma.leaguePlayoffHole, "findMany");
      try {
        const { marks } = await openedAt(pairs, pairs);
        return { times: read.mock.calls.length, marks };
      } finally {
        read.mockRestore();
      }
    };
    const LEAGUE = { matchBonus: 2, pairs: 0, playoffs: 0 };
    const stillStored = () => prisma.leaguePlayoffHole.count({ where: { eventId } });
    let away = "";
    beforeEach(async () => {
      away = (await prisma.group.create({ data: { eventId, name: `${TAG} away`, position: 1 } })).id;
    });
    afterEach(async () => {
      await prisma.leaguePlayoffHole.deleteMany({ where: { eventId } });
      await prisma.team.updateMany({ where: { eventId }, data: { clubGroupId: null } });
      await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "" } });
      await prisma.group.delete({ where: { id: away } });
    });
    /** Oaks and Elms play for a club each, and halve every hole of their one match: a meeting all square. */
    const levelMeeting = async () => {
      await prisma.team.update({ where: { id: oaks }, data: { clubGroupId: flight } });
      await prisma.team.update({ where: { id: elms }, data: { clubGroupId: away } });
      return matchIn("Round Robin", "Four-Ball", "holes", JSON.stringify(new Array(18).fill("H")));
    };

    it("a tournament with no league in it is not asked for any", async () => {
      await matchIn("Round Robin", "Four-Ball", "holes", firstHole("A"));
      const { times, marks } = await looked();
      expect(marks, "CONTROL: the page marks the match").toHaveLength(1);
      expect(times, "read for a tournament that can have none").toBe(0);
    });

    it("where the state the page was drawn from does not say, they are looked for", async () => {
      await matchIn("Round Robin", "Four-Ball", "holes", firstHole("A"));
      layout.read = { ...(await loadEventState(eventId)), mayHavePlayoffHoles: undefined };
      expect((await looked()).times).toBe(1);
    });

    it.each(["with the league on", "with its scoring never chosen, or switched off since"])("one recorded on a level meeting, %s: marked, and the page's own marks clear the round and it", async (league) => {
      await levelMeeting();
      if (league === "with the league on") expect(await setLeagueSettings({ ...LEAGUE, points: "match" })).toEqual({ ok: true });
      expect(await setPlayoffHoleWinner(pairs, flight, away, away)).toEqual({ ok: true });
      expect(await stillStored(), "CONTROL: the play-off hole is recorded").toBe(1);
      const { times, marks } = await looked();
      expect(marks, "the match, and the play-off hole it was settled by").toHaveLength(2);
      expect(times, "one read for all of them").toBe(1);
      expect(await clearRoundScores(pairs, [], marks)).toMatchObject({ ok: true });
      expect(await stillStored()).toBe(0);
    });

    it("a league whose pairs have all been taken down since: its play-off hole is still marked", async () => {
      await levelMeeting();
      expect(await setLeagueSettings({ ...LEAGUE, points: "match" })).toEqual({ ok: true });
      expect(await setPlayoffHoleWinner(pairs, flight, away, flight)).toEqual({ ok: true });
      await prisma.team.updateMany({ where: { eventId }, data: { clubGroupId: null } });
      const { marks } = await looked();
      expect(marks).toHaveLength(2);
      expect(await clearRoundScores(pairs, [], marks)).toMatchObject({ ok: true });
      expect(await stillStored()).toBe(0);
    });
  });

  /** A result the club keeps under a match whose card is `over` (`Match.under`). */
  const keptUnder = (over: string) =>
    JSON.stringify({ by: "cards", cards: {}, over, entry: { holes: firstHole("B"), resultOnly: "", forfeitedBy: "", absentSide: "", scoreStatus: "pending", enteredBy: "", enteredById: "" } });

  it.each([
    ["pairs, kept on cards", "Round Robin", "Four-Ball", "", [0, 1, 2, 3], true],
    ["pairs, kept by tapping", "Round Robin", "Four-Ball", "holes", [0, 1, 2, 3], true],
    ["a cup's singles, kept by tapping", "Team Session", "Match Play", "", [0, 1], false],
  ] as const)("%s: the clear is told of a result kept under a match, whose tick takes it, and of the players' cards holding a score", async (_what, type, format, keptBy, who, inSides) => {
    const id = await matchIn(type, format, keptBy, BLANK);
    const card = (player: number, strokes: string) => prisma.scorecard.create({ data: { eventId, stageId: pairs, playerId: people[player], strokes } });
    await card(0, JSON.stringify([5, ...new Array(17).fill(null)]));
    await card(1, BLANK);
    try {
      const told = async () => (await partsAt(pairs)).find((p) => "resultsUnder" in p.props && "sideCards" in p.props)?.props;
      expect(await told(), "a blank card is no score").toMatchObject({ resultsUnder: [], inSides, sideCards: 0, playerCards: 1 });
      await prisma.match.update({ where: { id }, data: { under: keptUnder(BLANK) } });
      const under = (await told())?.resultsUnder as string[][];
      expect(under.map((ids) => [...ids].sort())).toEqual([who.map((i) => people[i]).sort()]);
    } finally {
      await prisma.scorecard.deleteMany({ where: { stageId: pairs } });
    }
  });

  it("the list of rounds hands Clear scores the result kept under a match of two players", async () => {
    await prisma.match.update({ where: { id: blank }, data: { under: keptUnder(BLANK) } });
    const screen = (await partsAt(stageId)).find((p) => "scoresShown" in p.props && "rounds" in p.props);
    const matches = (screen?.props.rounds as { stageId: string; matches: { id: string; kept?: object | null }[] }[]).find((r) => r.stageId === stageId)!.matches;
    expect(matches.filter((m) => m.kept).map((m) => m.id)).toEqual([blank]);
    expect(await openedAt(stageId, stageId), "and its mark").toMatchObject({ offered: true, marks: [expect.any(String), expect.any(String)] });
  });

  it.each([
    ["cards", "signed off"],
    ["cards", "in dispute"],
    ["holes", "in dispute"],
  ] as const)("a match of sides kept on %s, %s: signed off, reopened and cleared on its own screen", async (keptBy, stands) => {
    const id = await matchIn("Round Robin", "Four-Ball", keptBy, JSON.stringify([...new Array(10).fill("A"), ...new Array(8).fill(null)]));
    const ofMatch = async () => (await partsAt(pairs)).filter((p) => p.props.matchId === id && "result" in p.props);

    if (stands === "in dispute") await prisma.match.update({ where: { id }, data: { scoreStatus: "disputed" } });
    else {
      const [waiting] = await ofMatch();
      expect(waiting, "finished and waiting, with nowhere to sign it off").toBeDefined();
      const seen = waiting.props.seen as Parameters<typeof confirmMatches>[0][number];
      expect(await confirmMatches([{ ...seen, id }])).toMatchObject({ ok: true, confirmed: 1 });
    }

    const standing = await ofMatch();
    expect(standing, "with nowhere to reopen it").toHaveLength(1);
    expect(standing[0].props).not.toHaveProperty("seen");
    expect(await reopenMatch(id)).toMatchObject({ ok: true });
    const own = await openedAt(pairs, pairs);
    expect(await clearRoundScores(pairs, [], own.marks)).toMatchObject({ ok: true });
    expect(await holesOf(id)).toBe(BLANK);
  });
});

describe("the marks on Score entry are of the players' cards its state was read with, and those are the cards it draws", () => {
  let medal = "";
  const holes = (...first: number[]) => JSON.stringify([...first, ...new Array(18 - first.length).fill(null)]);
  beforeAll(async () => {
    medal = (await prisma.stage.create({ data: { eventId, position: 3, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
  });
  beforeEach(async () => {
    await prisma.scorecard.deleteMany({ where: { stageId: medal } });
  });
  const card = (who: number, strokes: string, status = "entered") => prisma.scorecard.create({ data: { eventId, stageId: medal, playerId: people[who], strokes, status } });
  const standing = async () => Object.fromEntries((await prisma.scorecard.findMany({ where: { stageId: medal } })).map((c) => [people.indexOf(c.playerId), c.strokes]));

  it("every stored card is marked, also of somebody who has withdrawn and one in dispute: the page's own marks clear the round", async () => {
    await card(0, holes(5));
    await card(1, holes(4));
    await card(2, holes(6), "disputed");
    await prisma.player.update({ where: { id: people[1] }, data: { status: "withdrawn" } });
    try {
      const shown = await page(medal);
      expect(shown.marks, "a stored card has no mark, so this round's clear is refused for ever").toHaveLength(3);
      expect(shown.card(people[1])?.[0], "the withdrawn player's card is marked and not handed to the screen").toBe(4);
      expect(await clearRoundScores(medal, [], shown.marks)).toMatchObject({ ok: true, cleared: 3 });
      expect(await standing()).toEqual({});
    } finally {
      await prisma.player.update({ where: { id: people[1] }, data: { status: "confirmed" } });
    }
  });

  it.each([
    ["somebody's first card", 1, [4], 0],
    ["another hole on a card already there", 0, [5, 4], 1],
  ] as const)("%s, saved after the state was read: neither drawn nor marked, so the clear is refused and every card stands", async (_what, who, now, hole) => {
    await card(0, holes(5));
    layout.read = await loadEventState(eventId);
    if (who === 0) await prisma.scorecard.updateMany({ where: { stageId: medal, playerId: people[0] }, data: { strokes: holes(...now) } });
    else await card(who, holes(...now));
    const after = await standing();
    const shown = await page(medal);
    layout.read = null;
    expect(shown.card(people[0])?.[0], "CONTROL: the page draws the card its state holds").toBe(5);
    expect(shown.card(people[who])?.[hole] ?? null, "drawn, over marks made before it").toBeNull();
    const answer = await clearRoundScores(medal, [], shown.marks);
    expect(await standing(), "a score the page never showed was cleared").toEqual(after);
    expect(answer).toMatchObject({ ok: false, cleared: 0, changed: true });
  });

  it("who qualified is read with a disputed card counted as it stands, and the rows handed over are still as stored", async () => {
    await card(0, holes(5), "disputed");
    const asked = await loadEventStateUncached(eventId, undefined, undefined, { whoQualified: true });
    expect(asked?.scoreRows?.cards.filter((c) => c.stageId === medal).map((c) => c.status)).toEqual(["disputed"]);
  });
});
