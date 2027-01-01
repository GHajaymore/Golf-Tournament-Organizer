import { createElement } from "react";
import type { EntryMatch } from "@/components/ScoreEntryClient";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";
import { type account, holesSaid } from "../../../scripts/qa/put-back-account.mjs";

/**
 * THE ADAPTER: the presses of `scripts/qa/put-back-account.mjs` made on the real app (19 Dec 2026).
 *
 * "This phone" is the real Score entry screen. Another phone and the desk have just loaded the match, and call the real actions
 * with what they loaded. If the app changes how a save is sent, or where a match is worked out, this file changes and nothing
 * else does. It never reads what the app keeps under an entry: only the match, its sign-off, and the two cards.
 *
 * The mocks of the audit test are made of the functions here, so nothing of the app is imported before it is mocked.
 */
type Actions = typeof import("@/app/actions/tournament");
type Working = typeof import("@/lib/services/match-from-cards");
export type History = Parameters<typeof account>[0];
export type Press = History["presses"][number];

const NO_SIGNAL = "Failed to fetch";
const FIRST = "Zz secretary";
export const WHO = { start: FIRST, mine: "Zz phone", other: "Zz other phone", desk: "Zz desk" } as const;
export const session = { email: "zz-audit-putback.desk@example.invalid", name: FIRST as string, eventId: "", role: "admin", viewRole: "admin" };

type Saves = "a score" | "holes" | "a result" | "a Clear";
interface Told { save: Saves; answer: string }
/** Between the card stored and the match worked out: held there until something else has landed, or stopped for good. */
interface Gap { stops: boolean; reached: boolean; open: () => void; opened: Promise<void> }
const wires = {
  next: null as null | "none" | "lost",
  out: 0,
  told: [] as Told[],
  gap: null as null | Gap,
  real: null as null | Actions,
  onSet: null as null | ((id: string, hole: number, v: number | null) => void),
};

const refusedIn = (answer: unknown) => typeof answer === "object" && answer !== null && "ok" in answer && answer.ok === false;
/** The four saves of the screen, with its signal in our hands and each answer written down. */
export function watched(real: Actions): Actions {
  wires.real = real;
  const over =
    <A extends unknown[], R>(save: Saves, action: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      const how = wires.next;
      wires.next = null;
      wires.out += 1;
      const told = { save, answer: "none" };
      wires.told.push(told);
      try {
        if (how === "none") throw new TypeError(NO_SIGNAL);
        const answer = await action(...args).catch((e: unknown) => {
          const why = e instanceof Error ? e.message : String(e);
          told.answer = why === NO_SIGNAL ? "none" : e instanceof Error && "digest" in e ? "refused" : `broke: ${why}`;
          throw e;
        });
        if (how === "lost") throw new TypeError(NO_SIGNAL);
        told.answer = refusedIn(answer) ? "refused" : "ok";
        return answer;
      } finally {
        wires.out -= 1;
      }
    };
  return {
    ...real,
    saveMatchScorecard: over("a score", real.saveMatchScorecard),
    saveMatchHoles: over("holes", real.saveMatchHoles),
    applyMatchResult: over("a result", real.applyMatchResult),
    clearMatch: over("a Clear", real.clearMatch),
  };
}
/** The second step of a save, which can be held back or never reached. */
export function inTwoSteps(real: Working): Working {
  return {
    ...real,
    deriveMatchFromItsCards: async (...args) => {
      const { gap } = wires;
      wires.gap = null;
      if (gap) {
        gap.reached = true;
        if (gap.stops) throw new TypeError(NO_SIGNAL);
        await gap.opened;
      }
      return real.deriveMatchFromItsCards(...args);
    },
  };
}
/** The card of strokes, for its one way in. */
export function strokeBox(props: { onSet: (id: string, hole: number, v: number | null) => void }) {
  wires.onSet = props.onSet;
  return null;
}

const HOLES = 18;
const PARS: number[] = new Array(HOLES).fill(4);
const INDEX = Array.from({ length: HOLES }, (_, i) => i + 1);
type Card = (number | null)[];
const listed = <T>(json: string | undefined): (T | null)[] => {
  const raw = json ? (JSON.parse(json) as (T | null)[]) : [];
  return Array.from({ length: HOLES }, (_, i) => raw[i] ?? null);
};
/** "4&3 (2)" and "1 UP" as the form has them. The entries of a history are told apart by their margin, and side A wins them all. */
export const marginOf = (id: string) => id.replace(/ \(\d+\)$/, "");
const strokesOf = (value: Press["value"]): number | null => {
  if (value === "P") throw new Error("a pick-up is not on a singles card: play it on a side's");
  return value ?? null;
};
const done = (what: string, answer: { ok: boolean }) => {
  if (!answer.ok) throw new Error(`${what} was refused: ${JSON.stringify(answer)}`);
};

export interface Fixture {
  eventId: string; stageId: string; groupId: string; a: string; b: string;
  /** Where it is given, this match as the real Score entry page hands it to the screen. Without it the page is made by hand here. */
  page?: (matchId: string) => Promise<EntryMatch>;
}
type Way = "gross-cards" | "hole-results" | "match-result";
const WAY_IN: Partial<Record<Press["did"], Way>> = { score: "gross-cards", tap: "hole-results", result: "match-result" };
const NAMED: Record<Way, RegExp> = { "gross-cards": /^\s*Full scorecard/, "hole-results": /^\s*Hole-by-hole result/, "match-result": /^\s*Final result only/ };

/** One match, as this history starts it, with this phone's screen open on it. */
export async function aMatch(at: Fixture, { start, presses }: History) {
  const { prisma } = await import("@/lib/db");
  const { ScoreEntryClient } = await import("@/components/ScoreEntryClient");
  const { readResultOnly } = await import("@/lib/domain/result-only");
  await import("@/app/actions/tournament");
  if (!wires.real) throw new Error("the actions are not watched: mock them with `watched`");
  const { real } = wires;
  Object.assign(wires, { next: null, out: 0, told: [], gap: null, onSet: null });

  const { id } = await prisma.match.create({
    data: { eventId: at.eventId, stageId: at.stageId, groupId: at.groupId, round: 1, playerAId: at.a, playerBId: at.b, holes: JSON.stringify(new Array(HOLES).fill(null)) },
  });
  const read = async () => {
    const row = await prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true, resultOnly: true, forfeitedBy: true, scoreStatus: true, scoredAt: true, enteredBy: true } });
    const cards = await prisma.matchScorecard.findMany({ where: { matchId: id }, select: { slot: true, strokes: true } });
    const cardOf = (slot: string) => listed<number>(cards.find((c) => c.slot === slot)?.strokes);
    return { ...row, holes: listed<"A" | "B" | "H">(row.holes), isAResult: readResultOnly(row) !== null, a: cardOf("A"), b: cardOf("B") };
  };

  // The start, entered by the secretary an hour ago.
  session.name = FIRST;
  const { A1, B1 } = { A1: null, B1: null, ...start.cards };
  const first = (value: Press["value"]): Card => [strokesOf(value), ...new Array<null>(HOLES - 1).fill(null)];
  if (A1 !== null) done("the start's card", await real.saveMatchScorecard(id, "A", first(A1)));
  if (B1 !== null) done("the start's card", await real.saveMatchScorecard(id, "B", first(B1)));
  if (start.entry?.kind === "result") done("the start's result", await real.applyMatchResult(id, "A", marginOf(start.entry.id)));
  else if (start.entry?.kind === "holes") {
    const won = start.entry.holes ?? {};
    done("the start's holes", await real.saveMatchHoles(id, Array.from({ length: HOLES }, (_, i) => (won[i + 1] ?? null) as HoleResult)));
  } else if (start.entry) throw new Error(`no start here for ${start.entry.kind}`);
  await prisma.match.update({
    where: { id },
    // Only a match that is over has a scored time.
    data: { scoredAt: start.entry?.finished ? new Date(Date.now() - 3_600_000) : null, scoreStatus: start.status, ...(start.status === "confirmed" ? { confirmedBy: FIRST } : {}) },
  });

  const phone = await pressable(createElement("i"));
  let way: Way = presses.map((p) => (p.by === "mine" ? WAY_IN[p.did] : undefined)).find((w) => w !== undefined) ?? "gross-cards";
  /** Nothing is on its way and the screen has stopped saying so, three looks running. Or the save has got as far as the gap. */
  const settles = async (what: string, gap: Gap | null = null) => {
    let quiet = 0;
    for (let i = 0; i < 400; i += 1) {
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
      if (gap?.reached && !gap.stops) return;
      quiet = wires.out === 0 && !phone.text().includes("Saving…") ? quiet + 1 : 0;
      if (quiet === 3) return;
    }
    throw new Error(`TIMEOUT: ${what} was not answered in 20 s. The screen says: ${phone.text()}`);
  };
  /** The page loaded, with the match as the club holds it. */
  const opens = async () => {
    const row = await read();
    const byHand: EntryMatch = {
      id, aId: at.a, bId: at.b, aName: "Ann Zz", bName: "Bea Yy", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
      holes: row.holes, resultOnly: readResultOnly(row), status: row.scoreStatus, aStrokes: row.a, bStrokes: row.b,
      scoredAt: row.scoredAt?.toISOString() ?? null, enteredBy: row.enteredBy, forfeitedBy: row.forfeitedBy,
    };
    const shown = at.page ? await at.page(id) : byHand;
    phone.show(createElement("i"));
    phone.show(createElement(ScoreEntryClient, { pars: PARS, strokeIndex: INDEX, matches: [shown], format: "Match Play", isStaff: true, scoreInput: way }));
    await settles("opening the page");
  };
  const buttonSaying = (words: string) => phone.box.all().find((n) => n.nodeName === "BUTTON" && n.textContent.includes(words));
  const turnTo = (to: Way | undefined) => {
    if (!to || to === way) return;
    const others = buttonSaying("Enter it a different way");
    if (others) phone.press(others);
    phone.press(phone.button(NAMED[to]));
    way = to;
  };

  /** Held back between its two steps, until "lands". */
  let held: Gap | null = null;
  /** The app put an entry back in the first step, so there was no second one to stop at. */
  let noGap = false;
  const here = async (p: Press, later: readonly Press[]) => {
    session.name = WHO.mine;
    if (p.did === "lands") {
      held?.open();
      held = null;
      return settles("the working-out");
    }
    if (p.did === "reload") return opens();
    turnTo(WAY_IN[p.did]);
    let gap: Gap | null = null;
    if (p.way === "apart") {
      let open = () => {};
      const opened = new Promise<void>((resolve) => (open = resolve));
      gap = { stops: !later.some((l) => l.did === "lands"), reached: false, open, opened };
      wires.gap = gap;
    } else if (p.way !== "answered") wires.next = p.way;
    if (p.did === "score") {
      if (!wires.onSet) throw new Error("there is no card of strokes on the screen");
      const { onSet } = wires;
      act(() => onSet("A", p.cell === "A2" ? 1 : 0, strokesOf(p.value)));
    } else if (p.did === "tap") phone.press(phone.button(`Hole ${p.hole} to Bea Yy`));
    else if (p.did === "result") {
      const box = phone.find("the margin", (n) => n.nodeName === "INPUT" && n.props.id === "score-entry-result-margin");
      phone.fire(box, "onChange", { target: { value: marginOf(p.entry?.id ?? "") } });
      phone.press(phone.button(/Apply result/));
    } else if (p.did === "clear") {
      phone.press(phone.button("Clear"));
      phone.press(phone.button("Clear the match"));
    } else if (p.did === "save now") {
      if (noGap && !buttonSaying("Save them now")) return;
      phone.press(phone.button(/Save them now/));
    } else throw new Error(`this phone cannot "${p.did}"`);
    await settles(`${p.did} (${p.way})`, gap);
    if (gap && !gap.reached) {
      wires.gap = null;
      noGap = true;
      if (p.value !== null) throw new Error("a score was saved and the match not worked out where this test waits for it: correct `inTwoSteps`");
    }
    held = gap?.reached && !gap.stops ? gap : null;
  };

  const elsewhere = async (p: Press) => {
    session.name = p.by === "desk" ? WHO.desk : WHO.other;
    const row = await read();
    const what = `${p.by}: ${p.did}`;
    if (p.did === "result") done(what, await real.applyMatchResult(id, "A", marginOf(p.entry?.id ?? ""), null, [row.holes]));
    else if (p.did === "clear") done(what, await real.clearMatch(id, undefined, [row.holes], row.forfeitedBy, { A: [row.a], B: [row.b] }));
    else if (p.did === "score") done(what, await real.saveMatchScorecard(id, "B", [strokesOf(p.value), ...row.b.slice(1)], row.b, undefined, [row.holes]));
    else if (p.did === "tap") {
      const holes = row.holes.map((h, i) => (i + 1 === p.hole ? ((p.won ?? null) as HoleResult) : h));
      done(what, await real.saveMatchHoles(id, holes, [row.holes]));
    } else throw new Error(`nobody elsewhere can "${p.did}" here`);
  };

  return {
    open: opens,
    text: () => phone.text(),
    /** One press, and what the screen's own saves were told. `later` says whether a save held between its steps ever lands. */
    press: async (p: Press, later: readonly Press[]) => {
      wires.told = [];
      const from = Date.now();
      await (p.by === "mine" ? here(p, later) : elsewhere(p));
      return { from, to: Date.now(), told: [...wires.told] };
    },
    /** What the club holds: the result by its margin, or who won each hole; its sign-off, its scored time or null, its author, the cards. */
    holds: async () => {
      const row = await read();
      const won: Record<number, string> = {};
      row.holes.forEach((h, i) => void (h && (won[i + 1] = h)));
      const lead = row.holes.filter((h) => h === "A").length - row.holes.filter((h) => h === "B").length;
      const left = row.holes.filter((h) => h === null).length;
      return {
        margin: row.isAResult ? (left === 0 ? `${lead} UP` : `${lead}&${left}`) : null,
        won,
        says: row.isAResult ? `a result ${lead} up with ${left} to play` : holesSaid(won),
        status: row.scoreStatus,
        at: row.scoredAt?.getTime() ?? null,
        author: row.enteredBy,
        cards: { A1: row.a[0], A2: row.a[1], B1: row.b[0] },
      };
    },
    close: async () => {
      held?.open();
      phone.close();
      await prisma.match.delete({ where: { id } });
    },
  };
}
export type OnRealRows = Awaited<ReturnType<typeof aMatch>>;
