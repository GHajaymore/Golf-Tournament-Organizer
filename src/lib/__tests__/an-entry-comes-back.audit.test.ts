import "dotenv/config";
import type { ReactElement } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SAMPLE, account, holesSaid, inWords, startCalled, wrongIn } from "../../../scripts/qa/put-back-account.mjs";
import { WHO, aMatch, marginOf, session, type Fixture, type History, type OnRealRows, type Press } from "./put-back-club";

/**
 * AN ENTRY COMES BACK WHEN THE LAST SCORE PUT OVER IT IS TAKEN OFF, ON REAL ROWS (QA, 19 Dec 2026).
 *
 * The histories of `SAMPLE` pressed on the real Score entry screen, against the real actions and the real database, and judged
 * after every press by `account`: what the club must hold, worked out from the presses alone. Nothing here reads what the app
 * keeps, or how. The presses are made in `put-back-club.ts`, and that is the one file to change if the app's doors do.
 *
 * Written before the rule was: on 7299e0ec6 the plain case is red, because the club keeps nothing and the screen sends the old
 * match again by itself.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-entry-comes-back.audit.test.ts
 */
vi.mock("@/app/actions/tournament", async (original) => (await import("./put-back-club")).watched(await original<typeof import("@/app/actions/tournament")>()));
vi.mock("@/lib/services/match-from-cards", async (original) =>
  (await import("./put-back-club")).inTwoSteps(await original<typeof import("@/lib/services/match-from-cards")>()),
);
vi.mock("@/components/HoleByHoleCard", async () => ({ HoleByHoleCard: (await import("./put-back-club")).strokeBox }));
vi.mock("@/components/CoursePicker", () => ({ CoursePicker: () => null }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => p.children }));
vi.mock("@/lib/auth", () => ({ getSession: async () => ({ ...session }), setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

const { prisma } = await import("@/lib/db");

const TAG = "ZZ-AUDIT-PUTBACK";
const FOURS = JSON.stringify(new Array(18).fill(4));
const at: Fixture = { eventId: "", stageId: "", groupId: "", a: "", b: "" };

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await scrub();
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} day`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: FOURS, customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  session.eventId = at.eventId = event.id;
  at.groupId = (await prisma.group.create({ data: { eventId: event.id, name: "A", position: 0 } })).id;
  const [a, b] = await Promise.all(
    ["ann", "bea"].map((who, i) =>
      prisma.player.create({ data: { eventId: event.id, groupId: at.groupId, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`.toLowerCase(), handicap: 0, seed: i + 1, status: "confirmed" } }),
    ),
  );
  Object.assign(at, { a: a.id, b: b.id });
  at.stageId = (
    await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", lineupPublished: true } })
  ).id;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

type Account = ReturnType<typeof account>;
type Held = Account["held"];
type Holds = Awaited<ReturnType<OnRealRows["holds"]>>;
type Done = Awaited<ReturnType<OnRealRows["press"]>>;

/** An entry that shows no holes of its own is a Final result. */
const isAResult = (h: Held) => h.entry !== null && holesSaid(h.holes) === "no result";
const fits = (h: Held, row: Holds) => (isAResult(h) ? row.margin === marginOf(h.entry ?? "") : row.margin === null && holesSaid(row.won) === holesSaid(h.holes));

/** The row in the account's own terms: which of this history's entries it is, if it is one, and the press its scored time is from. */
function asHeld(history: History, must: Account, row: Holds, times: readonly Done[]): Held {
  const earlier = history.presses.map((_, i) => account({ start: history.start, presses: history.presses.slice(0, i) }).held);
  const typed: Held[] = history.presses.flatMap((p) => (p.did === "result" && p.entry ? [{ entry: p.entry.id, holes: {}, status: "pending", scored: null }] : []));
  const is = [must.held, ...(must.orStill ? [must.orStill] : []), ...earlier, ...typed].find((h) => fits(h, row));
  if (!is) return { entry: row.margin === null ? null : `a result nobody here entered: ${row.margin}`, holes: row.won, status: null, scored: null };
  if (is.entry === null) return is;
  const { scored } = is;
  // No time at all is told as it is. An entry that is not over must have none, whenever it was entered or put back; one that is over must have one.
  if (row.at === null) return { ...is, status: row.status, scored: null };
  if (scored === null) return { ...is, status: row.status, scored: -1 };
  // WHICH time is asked of an entry that came back: the time of the press that brought it, or of its landing.
  const back = must.verdicts.some((v) => v.was.startsWith("the entry came back")) && is === must.held && scored > 0;
  if (!back) return { ...is, status: row.status };
  const lands = history.presses.findIndex((p, i) => i >= scored && p.did === "lands");
  const until = history.presses[scored - 1].way === "apart" && lands >= 0 ? lands : scored - 1;
  const then = row.at >= times[scored - 1].from - 20 && row.at <= times[until].to + 20;
  return { ...is, status: row.status, scored: then ? scored : -1 };
}

/** What a person asked for at this press. Any other match that went was sent by nobody. */
const ASKED: Partial<Record<Press["did"], string[]>> = {
  score: ["a score"], tap: ["holes"], result: ["a result", "a score"], clear: ["a Clear"], lands: ["a score"], reload: [],
};

/** Everything wrong after the last press of this history. */
function wrongAfter(history: History, row: Holds, times: readonly Done[], screen: string): string[] {
  const must = account(history);
  const last = history.presses[history.presses.length - 1];
  const verdict = must.verdicts[must.verdicts.length - 1];
  const { told } = times[times.length - 1];
  const wrong: string[] = [];
  const asked = ASKED[last.did];
  if (last.by === "mine" && asked && told.some((t) => !asked.includes(t.save))) wrong.push("a match was sent with nobody pressing");
  const holds = asHeld(history, must, row, times);
  const held = wrongIn(history, must, holds, row.cards);
  if (held) wrong.push(held);
  const broke = told.find((t) => t.answer.startsWith("broke"));
  if (broke) wrong.push(`${broke.save} ${broke.answer}`);
  if (last.by !== "mine" || last.way !== "answered" || last.did === "lands") return wrong;
  if (told.length > 0 && (told[told.length - 1].answer === "refused") !== verdict.refused) wrong.push("a save was answered wrongly");
  if (held || verdict.refused || holds.entry === null) return wrong;
  const entered = history.presses.find((p) => p.entry?.id === holds.entry);
  const author = holds.entry === history.start.entry?.id ? WHO.start : entered ? WHO[entered.by] : WHO.mine;
  if (row.author !== author) wrong.push(`it is ${author}'s, and reads "${row.author}"`);
  // A result typed here and never saved is still on the screen, as waiting; and "1 UP" is said in other words there.
  const waits = history.presses.some((p) => p.by === "mine" && p.did === "result" && p.way !== "answered");
  if (isAResult(holds) && holds.entry.includes("&") && !waits && !screen.includes(marginOf(holds.entry))) wrong.push("the screen does not show it");
  return wrong;
}

describe("the sample, on the real screen and the real rows", () => {
  it.each(SAMPLE)("$name: ends as $ends", async ({ start, presses }) => {
    const match = await aMatch(at, { start: startCalled(start), presses });
    try {
      const began = await match.holds();
      expect(fits(account({ start: startCalled(start), presses: [] }).held, began), `CONTROL: it starts as "${start}", and holds ${began.margin ?? began.says}`).toBe(true);
      await match.open();
      const times: Done[] = [];
      for (const [i, press] of presses.entries()) {
        times.push(await match.press(press, presses.slice(i + 1)));
        const history: History = { start: startCalled(start), presses: presses.slice(0, i + 1) };
        const row = await match.holds();
        const screen = match.text();
        const wrong = wrongAfter(history, row, times, screen);
        expect(
          wrong,
          `${inWords(history)}. The club must hold ${JSON.stringify(account(history).held)} and holds ${JSON.stringify(row)}. Saves at the last press: ${JSON.stringify(times[i].told)}. The screen says: ${screen}`,
        ).toEqual([]);
      }
    } finally {
      await match.close();
    }
  });
});
