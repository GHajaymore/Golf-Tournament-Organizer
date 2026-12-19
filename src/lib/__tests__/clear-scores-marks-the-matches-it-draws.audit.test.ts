import "dotenv/config";
import { cloneElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
// Score entry's own buttons are drawn below, and these are not among them.
vi.mock("@/components/ScoreEntryClient", async (original) => ({ ...(await original<object>()), ScoreEntryClient: () => null }));
vi.mock("@/components/StrokePlayEntry", async (original) => ({ ...(await original<object>()), StrokePlayEntry: () => null }));
vi.mock("@/components/RoundVenue", async (original) => ({ ...(await original<object>()), RoundVenue: () => null }));
vi.mock("@/components/RoundApproval", async (original) => ({ ...(await original<object>()), RoundApproval: () => null }));
vi.mock("@/components/KnockoutTies", async (original) => ({ ...(await original<object>()), KnockoutTies: () => null }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { clearRoundScores } = await import("@/app/actions/tournament");
const { loadEventState } = await import("@/lib/services/tournament");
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
/** The page as the organizer is sent it: each match's card, and the marks its Clear scores hands back. */
const page = async () => {
  const screen = partsOf(await EntryPage({ searchParams: Promise.resolve({ round: stageId }) })).find((p) => "scoresShown" in p.props && "rounds" in p.props);
  if (!screen) throw new Error("the page drew no Score entry");
  const rounds = screen.props.rounds as { stageId: string; matches: { id: string; holes: (string | null)[] }[] }[];
  const matches = rounds.find((r) => r.stageId === stageId)!.matches;
  return {
    first: (id: string) => matches.find((m) => m.id === id)!.holes[0],
    marks: (screen.props.scoresShown as Record<string, string[]>)[stageId] ?? [],
  };
};
const holesOf = async (id: string) => (await prisma.match.findUniqueOrThrow({ where: { id } })).holes;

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
  /** Score entry opened at `at`, with `round` in front of the organizer: is Clear scores on the screen, and which marks would it hand back. */
  const opened = async (at: string): Promise<{ offered: boolean; marks: string[] }> => {
    const parts = partsOf(await EntryPage({ searchParams: Promise.resolve({ round: at }) }));
    const sides = parts.find((p) => "sideCards" in p.props && "scoresShown" in p.props);
    if (sides) return { offered: true, marks: sides.props.scoresShown as string[] };
    const players = parts.find((p) => "scoresShown" in p.props && "rounds" in p.props);
    const index = players ? (players.props.rounds as { stageId: string }[]).findIndex((r) => r.stageId === round) : -1;
    if (!players || index < 0) return { offered: false, marks: [] };
    // As choosing it in the list of rounds does.
    const html = renderToStaticMarkup(cloneElement(players as unknown as ReactElement<{ activeIndex: number }>, { activeIndex: index }));
    return { offered: html.includes("Clear scores</button>"), marks: (players.props.scoresShown as Record<string, string[]>)[round] ?? [] };
  };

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
      // A knockout of players is its ties; a cup's session in pairs is never in the list of rounds.
      if (own.offered !== (inSides || type !== "Bracket Stage")) wrong.push(`${format}: its own screen ${own.offered ? "offers" : "does not offer"} Clear scores`);
      if (listed.offered !== (type !== "Bracket Stage" && !(inSides && type === "Team Session"))) wrong.push(`${format}: the list of rounds ${listed.offered ? "offers" : "does not offer"} Clear scores`);
      if (listed.offered && listed.marks.length !== 1) wrong.push(`${format}: the list of rounds offers Clear scores with ${listed.marks.length} marks for one score`);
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
        for (const at of [round, stageId]) expect(await opened(at), `${format}, at ${at === round ? "its own screen" : "the list of rounds"}`).toEqual({ offered: false, marks: [] });
      }
    } finally {
      session.viewRole = "admin";
      await prisma.event.update({ where: { id: eventId }, data: { shape } });
    }
  });
});
