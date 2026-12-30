import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { cardAnswered, cardSent, cardToSend, clubHolds, type ClubCard } from "@/lib/domain/club-card";
import { NOT_YET_SEEN_MS, openPage, pressesOnACard } from "@/lib/domain/page-presses";
import { refusedOnPurpose } from "@/lib/domain/score-refusal";
import { cardRevision } from "@/lib/domain/pending-card";
import type { SaveFrom } from "@/lib/domain/save-order";
import type { HoleResult } from "@/lib/domain/types";
import { answeredAs } from "./answered-as";
import { shownNow } from "./clear-as-shown";
import { figuresOf, givesAScore, HOLES, orderWords, PLAYED_ON, personOf, worked, type Figure, type Person, type Row, type Surface, type Verdict } from "./late-saves-worked-by-hand";
import { KIND_WORDS, type Kind } from "./score-writers";

/**
 * EVERY WRITER OF A SCORE AGAINST EVERY OTHER, IN EVERY ORDER THEIR SAVES CAN COME IN, ON REAL ROWS (QA, 26 Dec 2026).
 *
 * No row here names a fault. The writers come from the one list (`score-writers.ts`), the orders from counting them, and what ought to stand
 * from the four rules, by hand (`late-saves-worked-by-hand.ts`). A row that is red says what the club holds, what it said to each press, and
 * what it should have been. NEVER change an expected answer to fit: a place where no ruling answers is taken to the panel.
 *
 * Each press is made on a page of the app's own parts (`page-presses.ts`, `club-card.ts`), so what a save says it read, and which press it was,
 * are never written by hand; and it goes to the app's own action. Nothing races: a save "comes in" when its action is called, and is waited for.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/every-late-save-in-every-order.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-EVERYORDER";

let signedIn: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;
let code: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => signedIn, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => code, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));

const desk = await import("@/app/actions/tournament");
const play = await import("@/app/actions/play");

/* ── what a page sends, and what it is answered ───────────────────────── */

type Card = Figure[];
interface Sent {
  cells: Card;
  read: Card;
  /** Every card the page knows the club may hold: the one it last said it held, and those sent with no answer yet. */
  started: Card[];
  from: SaveFrom | undefined;
  press: number;
}
interface Answer {
  ok: boolean;
  words?: string;
  card?: Card;
  writeNo?: number;
  disputed?: number[];
}
/** The club's side of a surface: what it holds, and the doors to it. */
interface Club extends Surface {
  /** The card, its number, and whether it is signed. */
  holds: () => Promise<{ card: Card; writeNo: number; signed: boolean }>;
  begin: () => Promise<void>;
  /** What only this person's page knows when it is drawn: which match, whose turn to keep the card. */
  drawn: (person: Person, toScore: boolean) => Promise<unknown>;
  save: (person: Person, sent: Sent, on: { page: unknown; sawSigned: boolean }) => Promise<Answer>;
  /** Made as it is pressed, with what the page showed; run when it comes in. */
  sign: (shows: Card) => Promise<() => Promise<Answer>>;
  clear: () => Promise<() => Promise<Answer>>;
  redraw: () => Promise<() => Promise<Answer>>;
  file: (figures: Map<number, Figure>) => () => Promise<Answer>;
}

/** What a door answered, and what it threw at a person, as one. */
const answered = async (press: () => Promise<Answer>): Promise<Answer> => {
  try {
    return await press();
  } catch (e) {
    // Refused on purpose is an answer. Anything else is a crash, and no row passes on one.
    if (!refusedOnPurpose(e)) throw e;
    return { ok: false, words: (e as Error).message };
  }
};

/** Half a second later, for the presses of one page and nothing else: long enough to have read what was drawn. */
function onceRead<T>(press: () => T): T {
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + NOT_YET_SEEN_MS + 1);
  try {
    return press();
  } finally {
    clock.mockRestore();
  }
}

type Copy = { order: SaveFrom | undefined; pressed: Map<number, Figure> };
/** One person's page: its screen, what it knows the club holds, and its presses. */
function aPage(first: { card: Card; writeNo: number; signed: boolean }, knows: unknown, copy?: Copy) {
  let screen: Card = [...first.card];
  let held: Card = first.card;
  let club: ClubCard<NonNullable<Figure>> = clubHolds(first.card);
  const presses = pressesOnACard<NonNullable<Figure>>({ holes: HOLES, writeNo: first.writeNo, same: Object.is, page: openPage() });
  if (copy) {
    screen = screen.map((v, h) => (copy.pressed.has(h) ? (copy.pressed.get(h) ?? null) : v));
    presses.takeUp(copy.order, screen);
  }
  let sends = 0;
  const waiting = new Map<number, Card>();
  const page = {
    knows,
    sawSigned: first.signed,
    waiting,
    screen: (): Card => [...screen],
    /** It has a signal: the club's card as it stands is on the screen, and has been read. */
    takesIn(now: { card: Card; writeNo: number; signed: boolean }, knowsNow: unknown) {
      presses.answered(undefined, answeredAs(false, now.writeNo));
      const was = screen;
      screen = [...now.card];
      club = clubHolds(now.card);
      held = now.card;
      presses.drawnOver(was, screen, []);
      presses.onScreen();
      page.sawSigned = now.signed;
      page.knows = knowsNow ?? page.knows;
    },
    press(figures: Map<number, Figure>) {
      onceRead(() => {
        for (const [hole, figure] of figures) {
          screen = screen.map((v, h) => (h === hole ? figure : v));
          presses.pressed(hole, figure);
        }
      });
    },
    sent(): Sent {
      sends += 1;
      const { read } = cardToSend(screen, club);
      club = cardSent(club, { sent: screen, read, n: sends });
      const started = [[...held], ...waiting.values()];
      waiting.set(sends, [...screen]);
      return { cells: [...screen], read, started, from: presses.orderOf(screen), press: sends };
    },
    /** Stored, and the answer never came. It goes again just as it was. */
    unheard(sent: Sent) {
      club = cardAnswered(club, sent.press, { is: "lost" });
    },
    hears(sent: Sent, answer: Answer) {
      waiting.delete(sent.press);
      const { card: stands } = answer;
      if (stands) held = stands;
      const readStill = (hole: number) => (stands ? (sent.read[hole] ?? null) === (stands[hole] ?? null) : true);
      presses.answered(sent.from, answeredAs(answer.ok, answer.writeNo, answer.disputed?.map((hole) => hole - 1), readStill));
      if (!answer.ok || !answer.card) {
        club = cardAnswered(club, sent.press, { is: "refused" });
        return;
      }
      club = cardAnswered(club, sent.press, { is: "taken", stored: answer.card as (string | number | null)[] as never });
      // A later press of this page is still what it shows.
      if (waiting.size === 0) screen = [...answer.card];
    },
  };
  return page;
}
type Page = ReturnType<typeof aPage>;

/* ── one row, played ──────────────────────────────────────────────────── */

const said = (answer: Answer): string => (answer.words ?? "").trim();

async function played(club: Club, row: Row) {
  await club.begin();
  const pages = new Map<Person, Page>();
  const comesIn = new Map<number, () => Promise<Answer>>();
  const verdicts: Verdict[] = [];
  const words: string[] = [];
  let stands = await club.holds();
  for (const { at, i } of row.steps) {
    const kind = row.kinds[i];
    const person = personOf(kind, club);
    if (at === "in") {
      const before = stands;
      const answer = await answered(comesIn.get(i)!);
      const after = (stands = await club.holds());
      words[i] = answer.ok ? "" : said(answer);
      const moved = JSON.stringify(before.card) !== JSON.stringify(after.card);
      verdicts[i] = !answer.ok ? "told" : moved || !givesAScore(kind) || kind === "file" ? "in" : "nothing";
      expect(answer.ok || !moved, `${KIND_WORDS[kind]} was refused, and the card changed all the same`).toBe(true);
      expect(answer.ok || words[i] !== "", `${KIND_WORDS[kind]} was refused without a word`).toBe(true);
      continue;
    }
    if (person === "club") {
      const figures = figuresOf(i, row, club);
      comesIn.set(i, kind === "clear" ? await club.clear() : kind === "redraw" ? await club.redraw() : kind === "file" ? club.file(figures) : await club.sign((await club.holds()).card));
      continue;
    }
    const known = pages.get(person);
    if (!known) pages.set(person, aPage(await club.holds(), await club.drawn(person, givesAScore(kind))));
    else if (known.waiting.size === 0) known.takesIn(await club.holds(), await club.drawn(person, givesAScore(kind)));
    const page = pages.get(person)!;
    if (kind === "signing") {
      const sign = await club.sign(page.screen());
      comesIn.set(i, sign);
      continue;
    }
    const figures = figuresOf(i, row, club);
    page.press(figures);
    const { knows, sawSigned } = page;
    const sent = page.sent();
    const goes = () => club.save(person, sent, { page: knows, sawSigned });
    if (kind === "retry") {
      await answered(goes);
      page.unheard(sent);
      stands = await club.holds();
    }
    if (kind !== "reload") {
      comesIn.set(i, async () => {
        const answer = await answered(goes);
        page.hears(sent, answer);
        return answer;
      });
      continue;
    }
    // The page goes away with its save not answered; a copy is on the phone. Opened again, it draws the club's card and takes the copy up.
    const pressed = new Map(sent.from ? sent.from.n.flatMap((n, h): [number, Figure][] => (n === null ? [] : [[h, sent.cells[h]]])) : []);
    comesIn.set(i, async () => {
      const again = aPage(await club.holds(), knows, { order: sent.from, pressed });
      const copySent = again.sent();
      const answer = await answered(() => club.save(person, copySent, { page: knows, sawSigned }));
      again.hears(copySent, answer);
      page.waiting.delete(sent.press);
      if (page.waiting.size === 0) pages.set(person, again);
      return answer;
    });
  }
  const { card, signed } = await club.holds();
  return { verdicts, card, signed, words };
}

/* ── the club ────────────────────────────────────────────────────────── */

const email = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const staff = (eventId: string) => {
  signedIn = { eventId, email: email("desk"), viewRole: "admin", name: `${TAG} desk`, role: "admin" };
};
const phone = (where: { eventId: string; stageId: string }, playerId: string, playerName: string) => {
  code = { ...where, playerId, playerName, roundLabel: "Round 1" };
};
const cells = (json: string | undefined): Card => {
  const stored = json ? (JSON.parse(json) as Card) : [];
  return Array.from({ length: HOLES }, (_, h) => stored[h] ?? null);
};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
let organizationId = "";
async function aTournament(name: string) {
  const event = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${name}`, status: "live", launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code", scoreApproval: "players",
      format: "stroke", dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${name}-${process.pid}`,
      customPars: JSON.stringify(new Array(HOLES).fill(4)), customYards: JSON.stringify(new Array(HOLES).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: HOLES }, (_, h) => h + 1)),
    },
  });
  await prisma.account.create({ data: { eventId: event.id, email: email("desk"), name: `${TAG} desk`, role: "admin" } });
  const group = await prisma.group.create({ data: { eventId: event.id, name: "Flight 1", position: 0 } });
  const [ann, ben] = await Promise.all(
    ["ann", "ben"].map((who, i) => prisma.player.create({ data: { eventId: event.id, groupId: group.id, name: `${TAG} ${who}`, email: email(who), handicap: 0, seed: i + 1, status: "confirmed" } })),
  );
  return { eventId: event.id, groupId: group.id, ann: ann.id, ben: ben.id };
}
/** Clearing a round is set-up, which a started tournament locks: it is put back to draft for the press, as the organizer does. */
async function inDraft(eventId: string, press: () => Promise<Answer>): Promise<Answer> {
  await prisma.event.update({ where: { id: eventId }, data: { status: "draft", launchedAt: null } });
  try {
    return await press();
  } finally {
    await prisma.event.update({ where: { id: eventId }, data: { status: "live", launchedAt: new Date() } });
  }
}

let medal: { eventId: string; stageId: string; ann: string; ben: string };
let singles: { eventId: string; stageId: string; groupId: string; ann: string; ben: string };

function aMedalCard(surface: Surface): Club {
  const where = () => ({ stageId_playerId: { stageId: medal.stageId, playerId: medal.ann } });
  const cleared = async (whose: string[]) => {
    const shown = (await shownNow(medal.eventId))[medal.stageId] ?? [];
    return () =>
      inDraft(medal.eventId, async () => {
        staff(medal.eventId);
        const res = await desk.clearRoundScores(medal.stageId, whose, shown);
        return { ok: res.ok, words: res.error };
      });
  };
  return {
    ...surface,
    begin: async () => {
      await prisma.scorecard.deleteMany({ where: { eventId: medal.eventId } });
      await prisma.scoringKeeper.deleteMany({ where: { eventId: medal.eventId } });
      await prisma.roundHandicap.deleteMany({ where: { eventId: medal.eventId } });
      await prisma.stage.update({ where: { id: medal.stageId }, data: { cleared: "" } });
      await prisma.scorecard.create({ data: { eventId: medal.eventId, stageId: medal.stageId, playerId: medal.ann, strokes: JSON.stringify(surface.base) } });
      phone(medal, medal.ann, "Ann");
      expect(await play.keepGroup(), "CONTROL: Ann keeps the card").toMatchObject({ ok: true });
    },
    holds: async () => {
      const row = await prisma.scorecard.findUnique({ where: where() });
      if (row) return { card: cells(row.strokes), writeNo: row.writeNo, signed: row.status === "certified" };
      // Cleared: a page drawn now is told the number the Clear left, as the round code's page is.
      const { orderOfANewCard } = await import("@/lib/services/save-order");
      const { cardKey } = await import("@/lib/domain/save-order");
      return { card: cells(undefined), writeNo: (await orderOfANewCard(prisma as never, { stageId: medal.stageId, key: cardKey({ playerId: medal.ann }) }, HOLES)).writeNo, signed: false };
    },
    /** Ann or Ben gives a score only from the phone that keeps the card: whoever has not got it presses Take over first. */
    drawn: async (person, toScore) => {
      if (!toScore || (person !== "ann" && person !== "ben")) return null;
      phone(medal, person === "ann" ? medal.ann : medal.ben, person === "ann" ? "Ann" : "Ben");
      const kept = await play.keepGroup();
      if (kept.ok) return kept.epoch;
      const over = await play.keepGroup({ takeOver: true });
      expect(over, "CONTROL: taken over").toMatchObject({ ok: true });
      return over.ok ? over.epoch : null;
    },
    save: async (person, sent, { page, sawSigned }) => {
      const [strokes, read] = [sent.cells as (number | null)[], sent.read as (number | null)[]];
      if (person === "desk") {
        staff(medal.eventId);
        const res = await desk.saveScorecard(medal.stageId, medal.ann, strokes, undefined, read, { from: sent.from, ...(sawSigned ? { certificate: "change" } : {}) });
        if (res.ok) return { ok: true, card: res.stored, writeNo: res.writeNo };
        return { ok: false, words: res.refused ?? res.conflict.words, card: res.conflict.strokes, writeNo: res.writeNo, disputed: res.disputed };
      }
      phone(medal, person === "ann" ? medal.ann : medal.ben, person === "ann" ? "Ann" : "Ben");
      const res = await play.savePlayCard(strokes, { playerId: medal.ann, epoch: page as number, read, from: sent.from });
      return { ok: res.ok, words: res.error, card: res.card as Card | undefined, writeNo: res.writeNo, disputed: res.disputed };
    },
    sign: async (shows) => async () => {
      phone(medal, medal.ann, "Ann");
      const res = await play.certifyPlayCard(undefined, cardRevision(shows as (number | null)[]));
      return { ok: res.ok, words: res.error };
    },
    clear: () => cleared([]),
    redraw: () => cleared([medal.ann]),
    file: (figures) => async () => {
      staff(medal.eventId);
      const strokes = Array.from({ length: HOLES }, (_, h) => (figures.get(h) ?? null) as number | null);
      const res = await desk.importScores(medal.stageId, "strokes", [{ playerId: medal.ann, strokes }]);
      return { ok: res.ok && res.written === 1, words: res.error ?? res.problems?.join(" ") };
    },
  };
}

function aTappedMatch(surface: Surface): Club {
  const row = () => prisma.match.findFirstOrThrow({ where: { stageId: singles.stageId } });
  const theMatch = async () => (await row()).id;
  const clearedMatch = async (matchId: string, shown: HoleResult[]) => {
    staff(singles.eventId);
    const res = await desk.clearMatch(matchId, undefined, [shown], "", { A: [], B: [] });
    return { ok: res.ok, words: res.error };
  };
  return {
    ...surface,
    begin: async () => {
      await prisma.match.deleteMany({ where: { eventId: singles.eventId } });
      await prisma.stage.update({ where: { id: singles.stageId }, data: { cleared: "" } });
      const group = await prisma.group.findFirstOrThrow({ where: { eventId: singles.eventId }, orderBy: { position: "asc" } });
      await prisma.match.create({ data: { eventId: singles.eventId, stageId: singles.stageId, groupId: group.id, round: 1, playerAId: singles.ann, playerBId: singles.ben, holes: JSON.stringify(surface.base) } });
    },
    holds: async () => {
      const m = await row();
      return { card: cells(m.holes), writeNo: m.writeNo, signed: m.scoreStatus === "confirmed" };
    },
    drawn: theMatch,
    save: async (person, sent, { page }) => {
      const matchId = page as string;
      const [holes, read] = [sent.cells as HoleResult[], sent.read as HoleResult[]];
      if (person === "desk") {
        staff(singles.eventId);
        const res = await desk.saveMatchHoles(matchId, holes, sent.started as HoleResult[][], undefined, undefined, undefined, sent.from);
        const { writeNo, disputed } = res as { writeNo?: number; disputed?: number[] };
        const held = "match" in res ? res.match : undefined;
        return { ok: res.ok, words: res.ok ? undefined : res.error, writeNo, disputed, card: held?.holes as Card | undefined };
      }
      phone(singles, person === "ann" ? singles.ann : singles.ben, person === "ann" ? "Ann" : "Ben");
      const res = await play.savePlayMatchHoles(matchId, holes, { readHoles: read, from: sent.from });
      return { ok: res.ok, words: res.error, card: res.holes as Card | undefined, writeNo: res.writeNo, disputed: res.disputed };
    },
    sign: async (shows) => {
      const matchId = await theMatch();
      return async () => {
        staff(singles.eventId);
        const res = await desk.confirmMatch(matchId, { card: shows as HoleResult[], forfeitedBy: "" });
        return { ok: res.ok, words: res.ok ? undefined : res.error };
      };
    },
    clear: async () => {
      const shown = (await shownNow(singles.eventId))[singles.stageId] ?? [];
      return () =>
        inDraft(singles.eventId, async () => {
          staff(singles.eventId);
          const res = await desk.clearRoundScores(singles.stageId, [], shown);
          return { ok: res.ok, words: res.error };
        });
    },
    redraw: async () => {
      const { id: matchId, holes } = await row();
      return async () => {
        const gone = await clearedMatch(matchId, cells(holes) as HoleResult[]);
        if (!gone.ok) return gone;
        return inDraft(singles.eventId, async () => {
          staff(singles.eventId);
          const res = await desk.regenGroups("balanced", "auto", 0, true, 1);
          return { ok: res.ok, words: res.error ?? res.says };
        });
      };
    },
    file: (figures) => async () => {
      staff(singles.eventId);
      const holes = Array.from({ length: HOLES }, (_, h) => (figures.get(h) ?? null) as HoleResult);
      const res = await desk.importScores(singles.stageId, "hole-results", [{ aId: singles.ann, bId: singles.ben, holes }]);
      return { ok: res.ok && res.written === 1, words: res.error ?? res.problems?.join(" ") };
    },
  };
}

beforeAll(async () => {
  await cleanup();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  const day = await aTournament("medal");
  const round = await prisma.stage.create({
    data: {
      eventId: day.eventId, position: 0, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", holes: HOLES, scoreKeeping: "group", teeSheetPublished: true,
      teeSheet: JSON.stringify({ savedAt: "", startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:10", playerIds: [day.ann, day.ben] }] }),
    },
  });
  medal = { ...day, stageId: round.id };
  const pair = await aTournament("singles");
  const stage = await prisma.stage.create({ data: { eventId: pair.eventId, position: 0, type: "Round Robin", format: "Match Play", holes: HOLES, scoringBasis: "gross" } });
  singles = { ...pair, stageId: stage.id };
}, 120_000);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const title = ({ kinds }: Row): string => kinds.map((kind: Kind, i) => `${"abc"[i]} ${KIND_WORDS[kind]}`).join("; ");
for (const { on, surface, rows } of PLAYED_ON) {
  const club = on === "medal" ? aMedalCard(surface) : aTappedMatch(surface);
  describe(club.name, () => {
    for (const row of rows) {
      const { because, silent, waits, ...should } = worked(row, club);
      const name = `${title(row)}: ${orderWords(row)}`;
      const plays = async () => {
        const { words, ...is } = await played(club, row);
        const rests = because.length ? `it rests on ${because.join(", ")}` : "it rests on the four rules alone";
        // Where no ruling answers, the row holds only that it was played to its end, and that a refusal wrote nothing and said why.
        if (silent.length > 0) return;
        if (waits.length > 0) expect(is, "this row is as the rules say, and waits for nothing: take its name off (WAITING)").not.toEqual(should);
        else expect(is, `said: ${JSON.stringify(words)}; ${rests}`).toEqual(should);
      };
      it(silent.length > 0 ? `NO RULING, ${silent.join(", ")}: ${name}` : waits.length > 0 ? `WAITS, ${waits.join(", ")}: ${name}` : name, plays);
    }
  });
}

/* ── rows of their own: a page that was left, and a certificate taken off by its player ───────────────── */

/** The finished medal card, by its doors; the 3rd hole, counted from 0. */
const own = aMedalCard(PLAYED_ON[1].surface);
const THIRD = 2;
const the3rd = (figure: Figure) => new Map<number, Figure>([[THIRD, figure]]);
/** Ann's card as nobody has pressed it, on a round kept this way. `begin` is for a round one phone keeps, and asks who keeps it. */
async function begins(kept: "each" | "group") {
  await prisma.scorecard.deleteMany({ where: { eventId: medal.eventId } });
  await prisma.scoringKeeper.deleteMany({ where: { eventId: medal.eventId } });
  await prisma.roundHandicap.deleteMany({ where: { eventId: medal.eventId } });
  await prisma.stage.update({ where: { id: medal.stageId }, data: { cleared: "", scoreKeeping: kept } });
  await prisma.scorecard.create({ data: { eventId: medal.eventId, stageId: medal.stageId, playerId: medal.ann, strokes: JSON.stringify(own.base) } });
}
/** `saveScorecard` for Ann's card, by a player who is signed in: her own (My card), or a marker's. */
const signedInSaves = (who: "ann" | "ben") => async (sent: Sent): Promise<Answer> => {
  signedIn = { eventId: medal.eventId, email: email(who), viewRole: "player", name: `${TAG} ${who}`, role: "player" };
  const res = await desk.saveScorecard(medal.stageId, medal.ann, sent.cells as (number | null)[], undefined, sent.read as (number | null)[], { from: sent.from });
  if (res.ok) return { ok: true, card: res.stored, writeNo: res.writeNo };
  return { ok: false, words: res.refused ?? res.conflict.words, card: res.conflict.strokes, writeNo: res.writeNo, disputed: res.disputed };
};
/** One door of a stroke card. `opens`: what a page of it is drawn with, which every save of that phone carries. */
interface LateDoor {
  name: string;
  kept: "each" | "group";
  opens: () => Promise<unknown>;
  save: (sent: Sent, knows: unknown) => Promise<Answer>;
}
const THREE_DOORS: LateDoor[] = [
  { name: "by round code", kept: "each", opens: async () => undefined, save: (sent) => own.save("ann", sent, { page: undefined, sawSigned: false }) },
  { name: "my card, signed in", kept: "each", opens: async () => undefined, save: signedInSaves("ann") },
  { name: "a partner's card, kept on Ben's phone", kept: "group", opens: () => own.drawn("ben", true), save: (sent, knows) => own.save("ben", sent, { page: knows, sawSigned: false }) },
];

/**
 * ROW 69 (found by reading, 26 Dec 2026; ruled by QA, 28 Dec 2026). The save of hole 3 as 5 hangs. The card is opened again, 3 is made 6
 * and that lands. Only then does the first save reach the club. Worked from the rule's own lines (`domain/save-order.ts`), hole 3:
 *
 *   the 6    pressed; the club holds the 4 its page read, and nobody has written the hole since     line 5: written, the one write
 *   the 5    pressed; the club holds 6, which is no press of its page and not what it read          line 6: refused, with the club's card
 *   the 5    where the page opened again took up the phone's copy, the 6 is that page's later press line 2: not written
 *
 * Either way the club holds 6 and was written once. Absolute: 4 4 4 4 … becomes 4 4 6 4 …, and stays.
 */
describe("ROW 69: a save held on the way arrives after the card was opened again and the hole changed", () => {
  afterAll(async () => {
    await prisma.stage.update({ where: { id: medal.stageId }, data: { scoreKeeping: "group" } });
  });
  /** `copy`: the page opened again found the left page's card on the phone, and goes on under its name. */
  const heldArrivesLast = async (door: LateDoor, copy: boolean) => {
    await begins(door.kept);
    const knows = await door.opens();
    const drawn = await own.holds();
    const left = aPage(drawn, knows);
    left.press(the3rd(5));
    const held = left.sent();
    const again = aPage(await own.holds(), knows, copy ? { order: held.from, pressed: the3rd(5) } : undefined);
    again.press(the3rd(6));
    const landed = await answered(() => door.save(again.sent(), knows));
    const before = await own.holds();
    expect({ ok: landed.ok, third: before.card[THIRD], writes: before.writeNo - drawn.writeNo, told: (landed.writeNo ?? -1) - drawn.writeNo }, `CONTROL: the 6 landed, in one write, and the page was told that write's number (${said(landed)})`).toEqual({ ok: true, third: 6, writes: 1, told: 1 });
    const late = await answered(() => door.save(held, knows));
    const after = await own.holds();
    return { late, third: after.card[THIRD], writes: after.writeNo - drawn.writeNo, card: after.card };
  };
  for (const door of THREE_DOORS) {
    it(`${door.name}: the older 5 is refused, hole 3 is named, the club holds 6 and was written once`, async () => {
      const { late, third, writes, card } = await heldArrivesLast(door, false);
      expect({ ok: late.ok, disputed: late.disputed, words: said(late) !== "", third, writes }).toEqual({ ok: false, disputed: [THIRD + 1], words: true, third: 6, writes: 1 });
      expect(card, "one absolute row").toEqual(own.base.map((v, h) => (h === THIRD ? 6 : v)));
    });
    it(`${door.name}, the page opened again went on from the phone's copy: the older 5 is not written, the club holds 6 and was written once`, async () => {
      const { late, third, writes } = await heldArrivesLast(door, true);
      expect({ ok: late.ok, third, writes }, said(late)).toEqual({ ok: true, third: 6, writes: 1 });
    });
  }
});

/**
 * A CERTIFIED CARD IS THE NEWEST WORD ON IT (#1920), WHERE ITS PLAYER THEN TAKES THE CERTIFICATE OFF HERSELF. The table signs a card and
 * lets the desk or a file change it; Change my card is no writer by a name of its own (it goes by `swapCard`), so it has its rows here.
 * Somebody gives hole 3 a 5 on a page that shows nine fours, and that save hangs. Ann certifies the card she is shown, and opens it again.
 * The 5 arrives: it was pressed before her certificate, by somebody who has heard of neither press of hers, so it goes over nothing
 * and they are told (the ruling of 26 Dec 2026: a certificate is a press on every hole, and so is its opening). Eighteen fours stand.
 */
describe("a score from before a certificate arrives after its player opened the card again", () => {
  afterAll(async () => {
    await prisma.stage.update({ where: { id: medal.stageId }, data: { scoreKeeping: "group" } });
  });
  const LATE: { name: string; save: (sent: Sent) => Promise<Answer> }[] = [
    { name: "the desk's", save: (sent) => own.save("desk", sent, { page: null, sawSigned: false }) },
    { name: "a signed-in marker's", save: signedInSaves("ben") },
  ];
  for (const { name, save } of LATE) {
    it(`${name} 5 on hole 3: refused in words, nothing written, and the card is not certified again by it`, async () => {
      await begins("each");
      const drawn = await own.holds();
      const fours = drawn.card as (number | null)[];
      const theirs = aPage(drawn, null);
      theirs.press(the3rd(5));
      const held = theirs.sent();
      phone(medal, medal.ann, "Ann");
      expect(await play.certifyPlayCard(undefined, cardRevision(fours)), "CONTROL: Ann certified the card she was shown").toMatchObject({ ok: true });
      expect((await own.holds()).signed, "CONTROL: it is certified at the club").toBe(true);
      const change = await play.savePlayCard(fours, { read: fours, certificate: "open" });
      expect(change.ok, `CONTROL: Change my card opened it (${change.error ?? ""})`).toBe(true);
      const opened = await own.holds();
      expect({ signed: opened.signed, card: opened.card }, "CONTROL: opened, and not one figure moved").toEqual({ signed: false, card: drawn.card });
      const late = await answered(() => save(held));
      const after = await own.holds();
      expect({ ok: late.ok, words: said(late) !== "", card: after.card, signed: after.signed, writes: after.writeNo - opened.writeNo }).toEqual({ ok: false, words: true, card: drawn.card, signed: false, writes: 0 });
    });
  }
});
