import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { concessionMark } from "@/lib/domain/concession-stands";
import type { HoleResult } from "@/lib/domain/types";
import { asShown } from "./as-shown";
import { drawn } from "./drawn";
import { drawnWords } from "./drawn-words";

/**
 * A CONCESSION IS NOT LOST TO ONE MISTAKEN SCORE (Golf's rulings, 20 and 24 Dec 2026; Rule 3.2b(2): a concession is final), on
 * real rows, at every door that stores a hole or a stroke.
 *
 * THE COMMITTEE, from a screen that drew the concession: while the card is not won, the concession decides. While the card is
 * won, the card decides, the concession is kept beneath it, and the screen says so. It ends only by Undo concession, another
 * concession, a result entered, a Clear, or approval.
 * ANYBODY ELSE (a player, a page that did not draw it, a course put right): the scores are on the card, the concession decides
 * throughout, and where the scores make the one who conceded the winner every screen says so. A file leaves such a row out.
 *
 * QA's cases G1 to G8. Nothing here asks HOW the concession is kept, only what the players and the desk are told.
 * Not a team cup: there it is the organizer's and never comes off (`a-final-result-asks-first.audit.test.ts` holds that).
 *
 *   npx vitest run --config vitest.audit.config.ts
 */
type Seen = { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string };
let signedIn: Seen | null = null;
let code: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => signedIn }));
vi.mock("@/lib/play-auth", async (original) => ({ ...(await original<object>()), getPlaySession: async () => code }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: (...a: unknown[]) => unknown) => f }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/page-helpers", async (original) => ({
  ...(await original<object>()),
  requirePlayingViewer: async () => signedIn,
  requireScreen: async () => signedIn,
}));
vi.mock("@/lib/services/screens-shown", async (original) => ({
  ...(await original<object>()),
  screensShownFor: async () => new Set(),
  keepingPreview: async (path: string) => path,
}));

const { confirmMatch, forfeitMatch, importScores, keepMyMatchHoles, reopenMatch, saveMatchHoles, saveMatchScorecard } = await import("@/app/actions/tournament");
const { savePlayMatchCard, savePlayMatchHoles } = await import("@/app/actions/play");
const { setMatchCourse } = await import("@/app/actions/courses");
const { loadEventState } = await import("@/lib/services/tournament");
const { meFor } = await import("@/lib/services/me");
const { default: MyMatchPage } = await import("@/app/(player)/me/match/page");
const { default: PlayPage } = await import("@/app/play/page");
const { default: EntryPage } = await import("@/app/(app)/entry/page");

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-KEPTCONCESSION";
const NAMES = { ann: "Zz Ann Ash", ben: "Zz Ben Birch" } as const;
type Who = keyof typeof NAMES;
const email = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();

let orgId = "";
let eventId = "";
let stageId = "";
let groupId = "";
let matchId = "";
const ids: Record<Who, string> = { ann: "", ben: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: orgId, name: `${TAG} singles`, status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
        scoreApproval: "players", dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}`,
      },
    })
  ).id;
  stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18 } })).id;
  groupId = (await prisma.group.create({ data: { eventId, name: `${TAG} flight`, position: 0 } })).id;
  for (const [i, who] of (["ann", "ben"] as const).entries()) {
    // Ben has one stroke, which only the Net round (the course door, below) ever gives him.
    ids[who] = (await prisma.player.create({ data: { eventId, name: NAMES[who], email: email(who), seed: i + 1, status: "confirmed", handicap: i, groupId } })).id;
  }
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const desk = () => {
  signedIn = { eventId, email: email("desk"), viewRole: "admin", name: "Desk", role: "admin", userId: "zz-desk", accountId: "" };
};
const signIn = (who: Who) => {
  signedIn = { eventId, email: email(who), viewRole: "player", name: NAMES[who], role: "player", userId: `zz-${who}`, accountId: "" };
};
const withCode = (who: Who) => {
  code = { eventId, stageId, playerId: ids[who], playerName: NAMES[who], roundLabel: "Round 1" };
};

/* ── The cards ─────────────────────────────────────────────────────────── */
const H = (n: number) => new Array<HoleResult>(n).fill("H");
const blank = (n: number) => new Array<HoleResult>(n).fill(null);
/** Ann won the 1st and 2nd, and fourteen halves follow: 2 up with 2 to play. */
const SIXTEEN: HoleResult[] = ["A", "A", ...H(14)];
/** A hole each and fifteen halves: all square after 17. */
const SEVENTEEN: HoleResult[] = ["A", "B", ...H(15)];
const TWO_UP = [...SIXTEEN, ...blank(2)];
const LEVEL = [...SEVENTEEN, ...blank(1)];
/** 3 up with 1 to play: 3&1. */
const ANN_3_AND_1: HoleResult[] = [...SIXTEEN, "A", null];
const BEN_1_UP: HoleResult[] = [...SEVENTEEN, "B"];
/** Ben's strokes beside Ann's eighteen fours that give those holes. */
const FOURS = new Array<number>(18).fill(4);
const bens = (h: HoleResult[]) => h.map((r) => (r === null ? null : r === "A" ? 5 : r === "B" ? 3 : 4));

const row = async () => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
  return { holes: JSON.parse(m.holes) as HoleResult[], scoreStatus: m.scoreStatus, scoredAt: m.scoredAt, forfeitedBy: m.forfeitedBy };
};

/* ── The doors ─────────────────────────────────────────────────────────── */
interface Door {
  /** How the round says its matches are kept; a card and a tap each refuse the other's round. */
  keptBy: "holes" | "cards" | "";
  /** Save the match as `next` from a screen that last read `read`. */
  send: (read: HoleResult[], next: HoleResult[]) => Promise<{ ok: boolean; error?: string }>;
  /** How the mistaken score on 17 is put right: taken off, or (a blank in a file keeps what is saved) given to Ben. */
  putRight: HoleResult;
}
const tapByCode = (read: HoleResult[], next: HoleResult[]) => (withCode("ben"), savePlayMatchHoles(matchId, next, { readHoles: read }));
const cardByCode = (read: HoleResult[], next: HoleResult[]) => (withCode("ben"), savePlayMatchCard(matchId, bens(next), { read: bens(read) }));
/** What a desk's screen loaded just now would draw of the concession. */
const mark = async () => concessionMark(await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { forfeitedBy: true, absentSide: true } }));
/** The committee's own doors, from a screen that drew the concession. */
const COMMITTEE: Record<string, Door> = {
  "the desk's holes": { keptBy: "holes", putRight: null, send: async (read, next) => (desk(), saveMatchHoles(matchId, next, [read], undefined, undefined, await mark())) },
  "the desk's stroke card": {
    keptBy: "cards",
    putRight: null,
    send: async (read, next) => (desk(), saveMatchScorecard(matchId, "B", bens(next), bens(read), undefined, undefined, undefined, await mark())),
  },
};
/** Everybody else's, but the file, which leaves the row out. */
const OTHERS: Record<string, Door> = {
  "a tap, signed in": { keptBy: "holes", putRight: null, send: (read, next) => (signIn("ann"), keepMyMatchHoles(matchId, next, read)) },
  "a tap, by round code": { keptBy: "holes", putRight: null, send: tapByCode },
  // A page from before 12 Dec 2026 does not say what it had read.
  "a tap, by round code, an older page": { keptBy: "holes", putRight: null, send: (_read, next) => (withCode("ben"), savePlayMatchHoles(matchId, next)) },
  "a stroke card, by round code": { keptBy: "cards", putRight: null, send: cardByCode },
  "the desk's holes, from a page that did not show it": { keptBy: "holes", putRight: null, send: (read, next) => (desk(), saveMatchHoles(matchId, next, [read])) },
  "the desk's stroke card, from a page that did not show it": { keptBy: "cards", putRight: null, send: (read, next) => (desk(), saveMatchScorecard(matchId, "B", bens(next), bens(read))) },
};
const A_FILE: Door = {
  keptBy: "",
  putRight: "B",
  send: (_read, next) => (desk(), importScores(stageId, "hole-results", [{ aId: ids.ann, bId: ids.ben, holes: next }])),
};
const committee = Object.entries(COMMITTEE);
const others = Object.entries(OTHERS);

beforeEach(async () => {
  signedIn = null;
  code = null;
  await prisma.match.deleteMany({ where: { eventId } });
});

/** The match as worked from its cards so far, and then conceded at the desk: the press itself, not a column written by hand. */
async function conceded(keptBy: Door["keptBy"], holes: HoleResult[], by: Who) {
  await prisma.stage.update({ where: { id: stageId }, data: { matchKeptBy: keptBy } });
  matchId = (await prisma.match.create({ data: { eventId, stageId, groupId, round: 1, playerAId: ids.ann, playerBId: ids.ben, holes: JSON.stringify(holes) } })).id;
  if (keptBy === "cards") {
    await prisma.matchScorecard.create({ data: { eventId, matchId, slot: "A", strokes: JSON.stringify(FOURS) } });
    await prisma.matchScorecard.create({ data: { eventId, matchId, slot: "B", strokes: JSON.stringify(bens(holes)) } });
  }
  desk();
  expect(await forfeitMatch(matchId, ids[by]), "the concession was not recorded").toMatchObject({ ok: true });
}
async function saved(door: Door, read: HoleResult[], next: HoleResult[]) {
  expect(await door.send(read, next), "the save was refused").toMatchObject({ ok: true });
}

/* ── What is told ──────────────────────────────────────────────────────── */
/** The match in each player's own words (Today), and the table: never a column, so it holds however the concession is kept. */
async function told() {
  const state = (await loadEventState(eventId))!;
  const words = async (who: Who) => (await meFor(state, email(who))).round?.matches.find((m) => m.id === matchId)?.state ?? "no match shown";
  const wins = (who: Who) => state.overall.find((r) => r.player.id === ids[who])?.stats.wins ?? -1;
  return { ann: await words("ann"), ben: await words("ben"), wins: [wins("ann"), wins("ben")] };
}
const BY_THE_CONCESSION = { ann: "Won by concession", ben: "Conceded", wins: [1, 0] };
const BY_THE_CARD = { ann: "Won 3&1", ben: "Lost 3&1", wins: [1, 0] };

type Screen = "Ann's phone, signed in" | "Ben's phone, signed in" | "Ann's phone, by round code" | "Ben's phone, by round code" | "the desk";
const SCREENS: Screen[] = ["Ann's phone, signed in", "Ben's phone, signed in", "Ann's phone, by round code", "Ben's phone, by round code", "the desk"];
async function wordsOn(screen: Screen): Promise<string> {
  const who: Who = screen.startsWith("Ann") ? "ann" : "ben";
  const asked = Promise.resolve({ round: stageId, m: matchId });
  let html = "";
  if (screen === "the desk") {
    desk();
    html = await drawn(await EntryPage({ searchParams: asked }));
  } else if (screen.endsWith("signed in")) {
    signIn(who);
    html = await drawn(await MyMatchPage({ searchParams: asked }));
  } else {
    withCode(who);
    html = await drawn(await PlayPage({ searchParams: asked }));
  }
  const words = drawnWords(html)
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
  expect(words.includes("Ben"), `CONTROL: ${screen} drew no match of Ben's`).toBe(true);
  return words;
}
/** The ruled line, whole. Names may be written in full or by first name; the rest is word for word. */
const LINE = /Ben(?: Birch)? conceded this match\. The scores now make (?:Zz )?(Ann|Ben)(?: Ash| Birch)? the winner, (3&1|1 ?up), so the scores decide\. If a score is wrong, put it right and the concession stands again\./i;
async function lineOn(screen: Screen) {
  const found = LINE.exec(await wordsOn(screen));
  return found ? `${found[1]}, ${found[2].replace(/ /g, "").toLowerCase()}` : "no line";
}

/** Golf's line where the concession stands over a card Ben has won, whole: a phone's words, and the organizer's. */
const STANDS =
  /Ben(?: Birch)? conceded this match, so (?:Zz )?Ann(?: Ash)? is the winner\. (?:The scores on this card make (?:Zz )?Ben(?: Birch)? the winner, 1 ?up, but the concession stands\. If that is wrong, tell the organizer\.|The card has (?:Zz )?Ben(?: Birch)? winning 1 ?up\. If the card is right, press Undo concession\.)/i;
async function standsOn(screen: Screen) {
  const found = STANDS.exec(await wordsOn(screen));
  return found === null ? "no line" : /Undo concession/.test(found[0]) ? "said, for the desk" : "said, for a phone";
}

/** The concession decides again: Ben's, waiting for approval, scored now, nothing said of a won card. */
async function standsAgain(since: Date, holes: HoleResult[]) {
  expect(await told()).toEqual(BY_THE_CONCESSION);
  const now = await row();
  expect(now).toMatchObject({ holes, scoreStatus: "pending", forfeitedBy: ids.ben });
  expect((now.scoredAt?.getTime() ?? 0) >= since.getTime(), "it is scored now, not on an earlier day").toBe(true);
  expect(await lineOn("the desk")).toBe("no line");
}

describe.each(committee)("Ann 2 up after 16, Ben concedes, then %s", (_name, door) => {
  const right: HoleResult[] = [...SIXTEEN, door.putRight, null];

  it("G1: a score on 17 gives Ann the hole: she wins 3&1 by the card, waiting for approval", async () => {
    await conceded(door.keptBy, TWO_UP, "ben");
    expect(await told(), "CONTROL: the concession decides first").toEqual(BY_THE_CONCESSION);
    await saved(door, TWO_UP, ANN_3_AND_1);
    expect(await told()).toEqual(BY_THE_CARD);
    expect(await row()).toMatchObject({ holes: ANN_3_AND_1, scoreStatus: "pending" });
  });

  it("G2: that score is put right: Ann wins by Ben's concession, waiting for approval, scored now, and no line", async () => {
    await conceded(door.keptBy, TWO_UP, "ben");
    await saved(door, TWO_UP, ANN_3_AND_1);
    const since = new Date();
    await saved(door, ANN_3_AND_1, right);
    await standsAgain(since, right);
  });

  it("G3: a score on 17 gives Ben the hole: 1 up with 1 to play is not won, and the concession decides throughout", async () => {
    await conceded(door.keptBy, TWO_UP, "ben");
    const ben17: HoleResult[] = [...SIXTEEN, "B", null];
    await saved(door, TWO_UP, ben17);
    expect(await told()).toEqual(BY_THE_CONCESSION);
    expect(await row()).toMatchObject({ holes: ben17, scoreStatus: "pending", forfeitedBy: ids.ben });
    expect(await lineOn("the desk")).toBe("no line");
  });

  it("G4: a phone that was without signal sends 18 for Ben, then 17 is put right: the concession decides again", async () => {
    await conceded(door.keptBy, TWO_UP, "ben");
    await saved(door, TWO_UP, ANN_3_AND_1);
    const late: HoleResult[] = [...SIXTEEN, null, "B"];
    expect(await (door.keptBy === "cards" ? cardByCode : tapByCode)(TWO_UP, late), "the late phone's 18 was refused").toMatchObject({ ok: true });
    const both: HoleResult[] = [...SIXTEEN, "A", "B"];
    expect((await row()).holes, "CONTROL: the late phone wrote 18 and nothing else").toEqual(both);
    const since = new Date();
    const without17: HoleResult[] = [...SIXTEEN, door.putRight, "B"];
    await saved(door, both, without17);
    await standsAgain(since, without17);
  });

  it("G6: conceded in the wrong name; Ann's true card wins and is approved: reopened and corrected, the concession does not come back", async () => {
    await conceded(door.keptBy, TWO_UP, "ann");
    expect(await told(), "CONTROL: recorded as Ann's").toEqual({ ann: "Conceded", ben: "Won by concession", wins: [0, 1] });
    await saved(door, TWO_UP, ANN_3_AND_1);
    expect(await told()).toEqual(BY_THE_CARD);
    desk();
    expect(await confirmMatch(matchId, await asShown(matchId))).toMatchObject({ ok: true });
    expect((await row()).scoreStatus).toBe("confirmed");
    expect(await reopenMatch(matchId)).toMatchObject({ ok: true });
    await saved(door, ANN_3_AND_1, right);
    expect(await told()).toEqual({ ann: door.putRight ? "1 up" : "2 up", ben: door.putRight ? "1 down" : "2 down", wins: [0, 0] });
    expect((await row()).holes).toEqual(right);
  });

  it("G7: the won card, Undo concession, then 17 put right: under way, and no concession", async () => {
    await conceded(door.keptBy, TWO_UP, "ben");
    await saved(door, TWO_UP, ANN_3_AND_1);
    desk();
    expect(await forfeitMatch(matchId, "")).toMatchObject({ ok: true });
    expect(await told(), "Undo takes off the concession, never the card").toEqual(BY_THE_CARD);
    expect(await lineOn("the desk")).toBe("no line");
    await saved(door, ANN_3_AND_1, right);
    expect(await told()).toEqual({ ann: door.putRight ? "1 up" : "2 up", ben: door.putRight ? "1 down" : "2 down", wins: [0, 0] });
  });

  it("G8: the same save twice and the screen loaded again change nothing, and the concession is still kept", async () => {
    await conceded(door.keptBy, TWO_UP, "ben");
    await saved(door, TWO_UP, ANN_3_AND_1);
    await door.send(TWO_UP, ANN_3_AND_1);
    await wordsOn("the desk");
    expect(await told()).toEqual(BY_THE_CARD);
    expect(await row()).toMatchObject({ holes: ANN_3_AND_1, scoreStatus: "pending" });
    const since = new Date();
    await saved(door, ANN_3_AND_1, right);
    await standsAgain(since, right);
  });
});

describe.each(committee)("all square after 17, Ben concedes, then %s", (_name, door) => {
  it("G5: a mistaken 18 gives Ben the hole: he is 1 up by the card", async () => {
    await conceded(door.keptBy, LEVEL, "ben");
    await saved(door, LEVEL, BEN_1_UP);
    expect(await told()).toEqual({ ann: "Lost 1 up", ben: "Won 1 up", wins: [0, 1] });
    expect((await row()).scoreStatus).toBe("pending");
  });
  it("G5: 18 is put right to a half: Ann wins by the concession, and no line", async () => {
    await conceded(door.keptBy, LEVEL, "ben");
    await saved(door, LEVEL, BEN_1_UP);
    const since = new Date();
    const half: HoleResult[] = [...SEVENTEEN, "H"];
    await saved(door, BEN_1_UP, half);
    await standsAgain(since, half);
  });
});

/** Nobody but the committee takes it off: the scores are kept, and what the players and the table are told never moves. */
describe.each(others)("Ben concedes, then %s", (_name, door) => {
  it("G1, G2, G8: 17 to Ann, sent twice, then put right: Ann wins by the concession throughout, and nothing is said over it", async () => {
    await conceded(door.keptBy, TWO_UP, "ben");
    const entered = (await row()).scoredAt;
    await saved(door, TWO_UP, ANN_3_AND_1);
    await door.send(TWO_UP, ANN_3_AND_1);
    expect(await told()).toEqual(BY_THE_CONCESSION);
    expect(await row(), "the score is on the card, and the concession keeps its day").toEqual({ holes: ANN_3_AND_1, scoreStatus: "pending", scoredAt: entered, forfeitedBy: ids.ben });
    expect([await lineOn("the desk"), await standsOn("the desk")], "the card's winner is the one it was conceded to").toEqual(["no line", "no line"]);
    await saved(door, ANN_3_AND_1, TWO_UP);
    expect(await told()).toEqual(BY_THE_CONCESSION);
    expect(await row()).toEqual({ holes: TWO_UP, scoreStatus: "pending", scoredAt: entered, forfeitedBy: ids.ben });
  });
  it("G3: 17 to Ben is not won: the same", async () => {
    await conceded(door.keptBy, TWO_UP, "ben");
    const ben17: HoleResult[] = [...SIXTEEN, "B", null];
    await saved(door, TWO_UP, ben17);
    expect(await told()).toEqual(BY_THE_CONCESSION);
    expect(await row()).toMatchObject({ holes: ben17, scoreStatus: "pending", forfeitedBy: ids.ben });
  });
  it("G5: 18 makes Ben 1 up on the card: he has lost it, the desk and his phone say why, and Undo lets the card decide", async () => {
    await conceded(door.keptBy, LEVEL, "ben");
    await saved(door, LEVEL, BEN_1_UP);
    expect(await told()).toEqual(BY_THE_CONCESSION);
    expect(await row()).toMatchObject({ holes: BEN_1_UP, scoreStatus: "pending", forfeitedBy: ids.ben });
    expect([await standsOn("the desk"), await standsOn("Ben's phone, signed in")]).toEqual(["said, for the desk", "said, for a phone"]);
    desk();
    expect(await forfeitMatch(matchId, "")).toMatchObject({ ok: true });
    expect(await told()).toEqual({ ann: "Lost 1 up", ben: "Won 1 up", wins: [0, 1] });
    expect([await lineOn("the desk"), await standsOn("the desk")]).toEqual(["no line", "no line"]);
  });
  it("G6: recorded in the wrong name, no player's card puts it right: the organizer's Undo does", async () => {
    await conceded(door.keptBy, TWO_UP, "ann");
    await saved(door, TWO_UP, ANN_3_AND_1);
    expect(await told()).toEqual({ ann: "Conceded", ben: "Won by concession", wins: [0, 1] });
    desk();
    expect(await forfeitMatch(matchId, "")).toMatchObject({ ok: true });
    expect(await told()).toEqual(BY_THE_CARD);
  });
});

describe("Ben concedes, then a file of holes", () => {
  const LEFT = `${NAMES.ann} v ${NAMES.ben}: left as it was, because ${NAMES.ben} conceded this match. If the file is right, undo the concession and import again.`;
  it.each([
    ["Ann", TWO_UP, ANN_3_AND_1],
    ["Ben", LEVEL, BEN_1_UP],
  ] as const)("that would win the card for %s: the row is left out and listed", async (_who, before, next) => {
    await conceded(A_FILE.keptBy, [...before], "ben");
    const held = await row();
    expect(await A_FILE.send([], [...next])).toEqual({ ok: false, written: 0, problems: [LEFT] });
    expect(await row()).toEqual(held);
    expect(await told()).toEqual(BY_THE_CONCESSION);
  });
  it("G3: that wins nothing: it is written, and the concession decides", async () => {
    await conceded(A_FILE.keptBy, TWO_UP, "ben");
    const ben17: HoleResult[] = [...SIXTEEN, "B", null];
    await saved(A_FILE, TWO_UP, ben17);
    expect(await told()).toEqual(BY_THE_CONCESSION);
    expect(await row()).toMatchObject({ holes: ben17, scoreStatus: "pending", forfeitedBy: ids.ben });
  });
  it("over the committee's won card, that puts 17 right: the concession decides again", async () => {
    await conceded(A_FILE.keptBy, TWO_UP, "ben");
    await saved(COMMITTEE["the desk's holes"], TWO_UP, ANN_3_AND_1);
    expect(await told(), "CONTROL: the committee's card decides").toEqual(BY_THE_CARD);
    const since = new Date();
    const right: HoleResult[] = [...SIXTEEN, "B", null];
    await saved(A_FILE, ANN_3_AND_1, right);
    await standsAgain(since, right);
  });
});

/** The other line, on the screens themselves: a card Ben has won under a match he conceded. */
describe.each([
  ["by a tap", OTHERS["a tap, by round code"]],
  ["on a stroke card", OTHERS["a stroke card, by round code"]],
] as const)("a concession standing over a card won %s is said", (_how, door) => {
  it.each(SCREENS)("%s", async (screen) => {
    await conceded(door.keptBy, LEVEL, "ben");
    expect(await standsOn(screen), "CONTROL: nothing to say of a card nobody has won").toBe("no line");
    await saved(door, LEVEL, BEN_1_UP);
    expect(await standsOn(screen)).toBe(screen === "the desk" ? "said, for the desk" : "said, for a phone");
    expect(await lineOn(screen), "and never the one for a card that decides").toBe("no line");
  });
});

/** The line is asked of the screens themselves: both sides' cards, signed in and by round code, and the desk. */
describe.each([
  ["kept by taps", COMMITTEE["the desk's holes"]],
  ["kept on stroke cards", COMMITTEE["the desk's stroke card"]],
] as const)("a concession beneath a won card, %s, is said", (_how, door) => {
  it.each(SCREENS)("G1, %s: Ben conceded, and the scores now make Ann the winner, 3&1", async (screen) => {
    await conceded(door.keptBy, TWO_UP, "ben");
    await saved(door, TWO_UP, ANN_3_AND_1);
    expect(await lineOn(screen)).toBe("Ann, 3&1");
  });
  it.each(SCREENS)("G5, %s: Ben conceded, and the scores now make Ben the winner, 1 up", async (screen) => {
    await conceded(door.keptBy, LEVEL, "ben");
    await saved(door, LEVEL, BEN_1_UP);
    expect(await lineOn(screen)).toBe("Ben, 1up");
  });
});

/** A day on, where players approve, the clock has approved the result: what was kept beneath it has ended, and nothing is said of it. */
it.each(["the desk", "Ann's phone, signed in"] as Screen[])("a won card a day old, on %s: the line is gone", async (screen) => {
  const door = COMMITTEE["the desk's holes"];
  await conceded(door.keptBy, TWO_UP, "ben");
  await saved(door, TWO_UP, ANN_3_AND_1);
  expect(await lineOn(screen), "CONTROL: said while it waits for approval").toBe("Ann, 3&1");
  await prisma.match.update({ where: { id: matchId }, data: { scoredAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } });
  expect(await lineOn(screen)).toBe("no line");
});

/**
 * A MOVED COURSE. The course says where Ben's one stroke falls, so it can win the card with nobody entering a score. Nobody
 * pressed, so it takes no concession off: the organizer who moved it is told what the cards say by the match itself.
 * Both are round in par to the 17th but for two bogeys of Ben's, so the card is worked by hand from the index alone:
 *   index 1 on 17: he wins 17, and Ann is 1 up with 1 to play. Not won.
 *   index 1 on 18: 17 is halved, and Ann is 2 up with 1 to play: 2&1.
 *   index 1 on 16: he wins 16 in place of 17, and Ann is 1 up with 1 to play. Not won.
 */
describe("the round is Net, Ann 1 up after 17 with Ben's stroke there, Ben concedes, and the course is put right", () => {
  const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
  const indexWithTheStrokeOn = (hole: number) => {
    const rest = [7, 15, 11, 3, 9, 13, 17, 5, 2, 8, 12, 16, 4, 14, 10, 18, 6];
    return PARS.map((_, i) => (i + 1 === hole ? 1 : rest[i + 1 < hole ? i : i - 1]));
  };
  const at: Record<16 | 17 | 18, string> = { 16: "", 17: "", 18: "" };
  const AT_HOME: HoleResult[] = ["A", "A", ...H(14), "B", null];
  const WON_THERE: HoleResult[] = ["A", "A", ...H(15), null];
  const NOT_WON_THERE: HoleResult[] = ["A", "A", ...H(13), "B", "H", null];
  const strokes = (over: number[]) => JSON.stringify(PARS.map((par, i) => (i === 17 ? null : par + (over.includes(i + 1) ? 1 : 0))));

  beforeAll(async () => {
    for (const hole of [16, 17, 18] as const) {
      const course = await prisma.course.create({
        data: {
          organizationId: orgId, name: `${TAG} stroke on ${hole}`, city: "", pars: JSON.stringify(PARS),
          yards: JSON.stringify(PARS.map((par, i) => (par === 3 ? 160 : par === 4 ? 380 : 500) + i)), strokeIndex: JSON.stringify(indexWithTheStrokeOn(hole)),
        },
      });
      at[hole] = course.id;
      await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
    }
    await prisma.stage.update({ where: { id: stageId }, data: { scoringBasis: "net", courseId: at[17], matchKeptBy: "cards" } });
  });
  afterAll(async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { scoringBasis: "gross", courseId: null, matchKeptBy: "" } });
    await prisma.eventCourse.deleteMany({ where: { eventId } });
  });
  beforeEach(async () => {
    matchId = (await prisma.match.create({ data: { eventId, stageId, groupId, round: 1, playerAId: ids.ann, playerBId: ids.ben, holes: JSON.stringify(AT_HOME) } })).id;
    await prisma.matchScorecard.create({ data: { eventId, matchId, slot: "A", strokes: strokes([]) } });
    await prisma.matchScorecard.create({ data: { eventId, matchId, slot: "B", strokes: strokes([1, 2]) } });
    desk();
    expect(await forfeitMatch(matchId, ids.ben), "the concession was not recorded").toMatchObject({ ok: true });
  });
  const moveTo = async (hole: 16 | 17 | 18) => {
    desk();
    expect(await setMatchCourse(matchId, at[hole])).toMatchObject({ ok: true });
  };

  it("G1, G2, G8: moved where the stroke falls on 18 the card is won 2&1, twice over, and moved back: the concession decides throughout", async () => {
    const entered = (await row()).scoredAt;
    for (const [hole, holes] of [[18, WON_THERE], [18, WON_THERE], [17, AT_HOME]] as const) {
      await moveTo(hole);
      expect(await row(), `CONTROL: the cards were worked again, the stroke on ${hole}`).toEqual({ holes, scoreStatus: "pending", scoredAt: entered, forfeitedBy: ids.ben });
      expect(await told()).toEqual(BY_THE_CONCESSION);
      expect([await lineOn("the desk"), await standsOn("the desk")]).toEqual(["no line", "no line"]);
    }
  });
  it("the desk's card won 2&1 there decides, and moved back it is not won: the concession decides again, scored now", async () => {
    await moveTo(18);
    // Ben's bogey on the 3rd and birdie on the 4th: a hole each way, so 2 up with 1 to play still, and 1 up once 17 is his.
    const ben = JSON.parse(strokes([1, 2, 3])) as (number | null)[];
    ben[3] = PARS[3] - 1;
    desk();
    expect(await saveMatchScorecard(matchId, "B", ben, JSON.parse(strokes([1, 2])), undefined, undefined, undefined, ids.ben)).toMatchObject({ ok: true });
    expect(await told()).toEqual({ ann: "Won 2&1", ben: "Lost 2&1", wins: [1, 0] });
    const since = new Date();
    await moveTo(17);
    await standsAgain(since, ["A", "A", "A", "B", ...H(12), "B", null]);
  });
  it("G3: moved where the stroke falls on 16, the holes change and the card is still not won: the concession decides throughout", async () => {
    await moveTo(16);
    expect(await told()).toEqual(BY_THE_CONCESSION);
    expect(await row()).toMatchObject({ holes: NOT_WON_THERE, forfeitedBy: ids.ben });
    expect(await lineOn("the desk")).toBe("no line");
  });
  /**
   * Ben birdies 17 and drops a shot on 18, and every other hole is halved. His stroke on 17: he wins 17 and loses 18, so the back
   * nine is level. On 18: he still wins 17 and halves 18, so the back nine is his, 1 up. Nobody sent a score.
   */
  it("with a Nassau on the round, a back nine the course gave Ben is not said to be scores sent after he conceded", async () => {
    const ben = PARS.map((par, i) => (i === 16 ? par - 1 : i === 17 ? par + 1 : par));
    await prisma.match.update({ where: { id: matchId }, data: { holes: JSON.stringify([...H(16), "B", "A"]) } });
    await prisma.matchScorecard.updateMany({ where: { matchId, slot: "A" }, data: { strokes: JSON.stringify(PARS) } });
    await prisma.matchScorecard.updateMany({ where: { matchId, slot: "B" }, data: { strokes: JSON.stringify(ben) } });
    const nassau = await prisma.sideGame.create({ data: { eventId, stageId, kind: "nassau", buyInCents: 1000, entryMode: "opt-out" } });
    try {
      await moveTo(18);
      expect(await row(), "CONTROL: the cards were worked again, and Ben's concession stands").toMatchObject({ holes: [...H(16), "B", "H"], forfeitedBy: ids.ben });
      expect(await prisma.auditLog.count({ where: { matchId, action: "match.late-scores" } })).toBe(0);
    } finally {
      await prisma.sideGame.delete({ where: { id: nassau.id } });
    }
  });
  it("G7: the won card, Undo concession, then moved back: under way, and no concession", async () => {
    await moveTo(18);
    expect(await forfeitMatch(matchId, "")).toMatchObject({ ok: true });
    expect(await told(), "undone, the card decides").toEqual({ ann: "Won 2&1", ben: "Lost 2&1", wins: [1, 0] });
    await moveTo(17);
    expect(await told()).toEqual({ ann: "1 up", ben: "1 down", wins: [0, 0] });
  });
});
