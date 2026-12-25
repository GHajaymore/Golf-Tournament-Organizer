import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { clubToday } from "../domain/club-clock";
import { readSource, stripComments, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * WHAT IS SAID OF SCORES SENT FOR A PLAYER WHO IS NO LONGER IN THE SCORER'S GROUP (golf ruling, 23 Dec 2026, sections 2 to 4 and its
 * follow-ups of that evening, which are the later word), written before the build. Every sentence below is the ruling's, whole: one for the scorer's phone, one line for the club, and one at the end of
 * the notice on Score entry. And the sentence after a Move on the day of play.
 *
 * THE ADAPTER (`said`). The design has ONE words function, `scoresNotTakenWords` in `domain/card-write.ts`, and does not give its
 * shape. What it is handed and how it answers is assumed there. The builder changes the adapter to his shape, and no expectation.
 *
 * All red until the build, each with "not built yet" as its reason, but those called CONTROL.
 */
type Why =
  | { is: "another group"; group: string }
  | { is: "no group" }
  | { is: "withdrawn" }
  | { is: "disqualified" }
  | { is: "approved" }
  /** The scorer is the one who left (follow-up 3). */
  | { is: "sender gone"; how: "withdrawn" | "disqualified" };
/** A score, "P" for a hole picked up, null for one cleared (on the card: blank). */
type Figure = number | "P" | null;
interface Sent {
  sender: string;
  player: string;
  /** The player's own phone. */
  own?: boolean;
  why: Why;
  /** Each hole the copy holds that the card does not have: the hole's own number, what was sent (oldest first where two sends differ), and the card's. */
  holes: { hole: number; sent: Figure | Figure[]; card: Figure }[];
  /** The page it was sent from is older than a Clear of that card (25 Dec 2026). */
  beforeAClear?: boolean;
}
interface Said {
  phone: string;
  club: string;
  tail: string;
}
async function said(sent: Sent): Promise<Said> {
  const built = (await import("../domain/card-write")) as unknown as { scoresNotTakenWords?: (sent: Sent) => Said };
  if (!built.scoresNotTakenWords) throw new Error("not built yet: scoresNotTakenWords in domain/card-write.ts");
  return built.scoresNotTakenWords(sent);
}

const ANN = "zz-Ann";
const BEA = "zz-Bea";
const TWO: Sent["holes"] = [
  { hole: 1, sent: 6, card: null },
  { hole: 2, sent: 7, card: null },
];
const TOLD = "The club has been told the scores.";
const SENT_TWO = "zz-Ann's phone sent scores for zz-Bea, hole 1: 6, hole 2: 7.";
const BOTH_BLANK = "zz-Bea's card has hole 1: blank, hole 2: blank.";
const ENTER_THEM = "If zz-Bea played those holes, enter them on zz-Bea's card.";

describe("scores for a player no longer in the scorer's group, in words", () => {
  it("in another group now: the phone, the club's line and the notice's last line", async () => {
    expect(await said({ sender: ANN, player: BEA, why: { is: "another group", group: "Group 2" }, holes: TWO })).toEqual({
      phone: `zz-Bea is in another group now, so holes 1 and 2 were not saved on their card. ${TOLD}`,
      club: `${SENT_TWO} They were not saved: zz-Bea is in Group 2 now, not zz-Ann's group. ${BOTH_BLANK}`,
      tail: ENTER_THEM,
    });
  });

  it("the club's line gives the card's own score beside the one sent, blank where it has none", async () => {
    const { club } = await said({
      sender: ANN,
      player: BEA,
      why: { is: "another group", group: "Group 2" },
      holes: [
        { hole: 1, sent: 6, card: 5 },
        { hole: 2, sent: 7, card: null },
      ],
    });
    expect(club).toBe(`${SENT_TWO} They were not saved: zz-Bea is in Group 2 now, not zz-Ann's group. zz-Bea's card has hole 1: 5, hole 2: blank.`);
  });

  it("one hole is said as one, three with an 'and' before the last, and a back nine by its own numbers", async () => {
    const why: Why = { is: "another group", group: "Group 2" };
    const one = await said({ sender: ANN, player: BEA, why, holes: [TWO[0]] });
    expect(one.phone).toBe(`zz-Bea is in another group now, so hole 1 was not saved on their card. ${TOLD}`);
    expect(one.club).toBe("zz-Ann's phone sent scores for zz-Bea, hole 1: 6. It was not saved: zz-Bea is in Group 2 now, not zz-Ann's group. zz-Bea's card has hole 1: blank.");
    expect(one.tail).toBe("If zz-Bea played that hole, enter it on zz-Bea's card.");
    const three = await said({ sender: ANN, player: BEA, why, holes: [10, 11, 13].map((hole) => ({ hole, sent: 5, card: null })) });
    expect(three.phone).toBe(`zz-Bea is in another group now, so holes 10, 11 and 13 were not saved on their card. ${TOLD}`);
    expect(three.club).toContain("sent scores for zz-Bea, hole 10: 5, hole 11: 5, hole 13: 5.");
    expect(three.club).toContain("zz-Bea's card has hole 10: blank, hole 11: blank, hole 13: blank.");
  });

  it("in no group on the tee sheet", async () => {
    const words = await said({ sender: ANN, player: BEA, why: { is: "no group" }, holes: TWO });
    expect(words.phone).toBe(`zz-Bea is not in your group now, so holes 1 and 2 were not saved on their card. ${TOLD}`);
    expect(words.club).toBe(`${SENT_TWO} They were not saved: zz-Bea is not in a group on the tee sheet. ${BOTH_BLANK}`);
    expect(words.tail).toBe(ENTER_THEM);
  });

  it("withdrawn, and disqualified: one sentence on the phone, each its own at the club, and nothing to do", async () => {
    for (const is of ["withdrawn", "disqualified"] as const) {
      const words = await said({ sender: ANN, player: BEA, why: { is }, holes: TWO });
      expect(words.phone, is).toBe(`zz-Bea is not in this round now, so holes 1 and 2 were not saved on their card. ${TOLD}`);
      // Whether the card's own scores follow is not asked here: the ruling ends the line at the reason, the design adds the card to every line.
      expect(words.club.startsWith(`${SENT_TWO} They were not saved: zz-Bea is ${is}.`), `${is}: ${words.club}`).toBe(true);
      expect(words.tail, is).toBe("Nothing to do unless zz-Bea is put back.");
    }
  });

  it("the card approved", async () => {
    const holes = [
      { hole: 1, sent: 6, card: 5 },
      { hole: 2, sent: 7, card: 4 },
    ];
    expect(await said({ sender: ANN, player: BEA, why: { is: "approved" }, holes })).toEqual({
      phone: `zz-Bea's card is approved, so holes 1 and 2 were not saved on their card. ${TOLD}`,
      club: `${SENT_TWO} They were not saved: zz-Bea's card is approved. zz-Bea's card has hole 1: 5, hole 2: 4.`,
      tail: "If the card is wrong, reopen it and enter them.",
    });
  });

  it("the scorer withdrawn or disqualified: the phone says so to them, and the club may still enter the scores", async () => {
    for (const how of ["withdrawn", "disqualified"] as const) {
      expect(await said({ sender: ANN, player: BEA, why: { is: "sender gone", how }, holes: TWO }), how).toEqual({
        phone: `You are not in this round now, so holes 1 and 2 were not saved on zz-Bea's card. ${TOLD}`,
        club: `${SENT_TWO} They were not saved: zz-Ann is ${how} and does not keep score now. ${BOTH_BLANK}`,
        tail: ENTER_THEM,
      });
    }
  });

  it("a player's own holes, once they are gone: the phone says it to them, and why is the club's to say", async () => {
    for (const is of ["withdrawn", "disqualified"] as const) {
      const { phone } = await said({ sender: ANN, player: ANN, own: true, why: { is }, holes: TWO });
      expect(phone, is).toBe(`You are not in this round now, so holes 1 and 2 were not saved on your card. ${TOLD}`);
      const one = await said({ sender: ANN, player: ANN, own: true, why: { is }, holes: [{ hole: 3, sent: 6, card: null }] });
      expect(one.phone, is).toBe(`You are not in this round now, so hole 3 was not saved on your card. ${TOLD}`);
    }
  });

  it("a withdrawn player's own holes: the line names one player, not one player twice", async () => {
    const words = await said({ sender: ANN, player: ANN, own: true, why: { is: "withdrawn" }, holes: TWO });
    expect(words.club).toBe("zz-Ann's phone sent zz-Ann's scores, hole 1: 6, hole 2: 7. They were not saved: zz-Ann is withdrawn. zz-Ann's card has hole 1: blank, hole 2: blank.");
    expect(words.tail).toBe("Nothing to do unless zz-Ann is put back.");
  });

  it("a hole picked up, one cleared, and one sent twice with two scores: each is said as it was sent, the newest last", async () => {
    const { club } = await said({
      sender: ANN,
      player: BEA,
      why: { is: "another group", group: "Group 2" },
      holes: [
        { hole: 1, sent: [6, 5], card: null },
        { hole: 2, sent: null, card: 4 },
        { hole: 3, sent: "P", card: "P" },
      ],
    });
    expect(club).toBe("zz-Ann's phone sent scores for zz-Bea, hole 1: 6, then 5, hole 2: cleared, hole 3: picked up. They were not saved: zz-Bea is in Group 2 now, not zz-Ann's group. zz-Bea's card has hole 1: blank, hole 2: 4, hole 3: picked up.");
  });

  /**
   * AND THE CLUB CLEARED THAT CARD SINCE THE PAGE WAS OPENED (golf ruling, 25 Dec 2026, L2). "Enter them" sends whoever is at the desk to
   * put practice scores on a card that counts. "May be", never "were": the scorer may be keeping the new round on the old page.
   */
  it("sent from a page older than a Clear of the card: the line says what they may be, and the notice when to enter them, for two holes and for one", async () => {
    const why: Why = { is: "another group", group: "Group 2" };
    const today = await said({ sender: ANN, player: BEA, why, holes: TWO });
    expect(await said({ sender: ANN, player: BEA, why, holes: TWO, beforeAClear: true })).toEqual({
      phone: today.phone,
      club: `${SENT_TWO} They were not saved: zz-Bea is in Group 2 now, not zz-Ann's group. They may be from before the club cleared zz-Bea's card. ${BOTH_BLANK}`,
      tail: "Enter them on zz-Bea's card only if they belong to the round being played now.",
    });
    const one = await said({ sender: ANN, player: BEA, why, holes: [TWO[0]], beforeAClear: true });
    expect(one.club).toBe("zz-Ann's phone sent scores for zz-Bea, hole 1: 6. It was not saved: zz-Bea is in Group 2 now, not zz-Ann's group. It may be from before the club cleared zz-Bea's card. zz-Bea's card has hole 1: blank.");
    expect(one.tail).toBe("Enter it on zz-Bea's card only if it belongs to the round being played now.");
    expect(await said({ sender: ANN, player: BEA, why, holes: TWO, beforeAClear: false }), "CONTROL: any other page, today's words").toEqual(today);
  });

  it("whatever the reason, the line says it; and only the ending that asks for them to be entered is another", async () => {
    const enter = "Enter them on zz-Bea's card only if they belong to the round being played now.";
    const endings: [Why, string][] = [
      [{ is: "no group" }, enter],
      [{ is: "sender gone", how: "withdrawn" }, enter],
      [{ is: "withdrawn" }, "Nothing to do unless zz-Bea is put back."],
      [{ is: "disqualified" }, "Nothing to do unless zz-Bea is put back."],
      [{ is: "approved" }, "If the card is wrong, reopen it and enter them."],
    ];
    for (const [why, tail] of endings) {
      const today = await said({ sender: ANN, player: BEA, why, holes: TWO });
      const words = await said({ sender: ANN, player: BEA, why, holes: TWO, beforeAClear: true });
      expect(words.club, why.is).toBe(today.club.replace(BOTH_BLANK, `They may be from before the club cleared zz-Bea's card. ${BOTH_BLANK}`));
      expect(words.tail, why.is).toBe(tail);
      expect(words.phone, why.is).toBe(today.phone);
    }
  });
});

/** The sentence under "Players were already sent their times" (section 4). `moved` is the names of those whose group changed. */
type Note = (input: { moved: string[]; day: string; today: string }) => string;
async function note(): Promise<Note> {
  const built = (await import("../domain/tee-sheet-change")) as unknown as { movedPlayersNote?: Note };
  if (!built.movedPlayersNote) throw new Error("not built yet: movedPlayersNote in domain/tee-sheet-change.ts");
  return built.movedPlayersNote;
}
const ONE_MOVED = "If zz-Bea had already teed off, scores entered for zz-Bea on the old group's phone will not be saved. You will be told on Score entry if that happens.";
const SOME_MOVED = "If any player moved had already teed off, scores entered for them on their old group's phone will not be saved. You will be told on Score entry if that happens.";

describe("what a move says on the day of play", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("one player by name, several as any player, on the round's day and for a round with no day", async () => {
    const says = await note();
    for (const day of ["2026-12-23", ""]) {
      expect(says({ moved: [BEA], day, today: "2026-12-23" }), day || "no day").toBe(ONE_MOVED);
      expect(says({ moved: [BEA, "zz-Dan"], day, today: "2026-12-23" }), day || "no day").toBe(SOME_MOVED);
    }
  });

  it("nothing the day before, a week before or the day after, and nothing when nobody changed group", async () => {
    const says = await note();
    for (const today of ["2026-12-22", "2026-12-16", "2026-12-24"]) expect(says({ moved: [BEA], day: "2026-12-23", today }), today).toBe("");
    for (const day of ["2026-12-23", ""]) expect(says({ moved: [], day, today: "2026-12-23" }), "nobody changed group").toBe("");
  });

  it("the day is the club's, and it is told: one instant, two clubs, and no other clock is read", async () => {
    const says = await note();
    // Ten at night on the 23rd in New York is four in the afternoon of the 24th in Auckland (UTC-5 and UTC+13 in December).
    const instant = new Date("2026-12-24T03:00:00.000Z");
    const day = "2026-12-23";
    // The machine's own clock says a day neither club is on.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-01T12:00:00.000Z") });
    expect(says({ moved: [BEA], day, today: clubToday("America/New_York", instant) }), "on the day, at the club").toBe(ONE_MOVED);
    expect(says({ moved: [BEA], day, today: clubToday("Pacific/Auckland", instant) }), "the day after, at the club").toBe("");
    vi.setSystemTime(new Date("2026-12-23T12:00:00.000Z"));
    expect(says({ moved: [BEA], day, today: "2026-12-22" }), "the machine's day was taken for the club's").toBe("");
  });
});

/** What the phone does with the answer, and where it keeps who made a copy. */
describe("on the phone", () => {
  async function phone() {
    const built = (await import("../domain/pending-card")) as unknown as { sendFate?: (res: unknown) => string; madeByKey?: (stageId: string, playerId: string) => string };
    return built;
  }

  it("an answer that says to wait is tried again, whatever else is set; one that is for good is not", async () => {
    const { sendFate } = await phone();
    if (!sendFate) throw new Error("not built yet: sendFate in domain/pending-card.ts (it arrives with the change before this one)");
    expect(sendFate({ ok: false, error: "w", waits: true })).toBe("again");
    expect(sendFate({ ok: false, error: "w", waits: true, forGood: true }), "a copy the club holds nothing of was forgotten").toBe("again");
    expect(sendFate({ ok: false, error: "w", waits: true, stopped: "kept" }), "a copy that only waits left the queue").toBe("again");
    expect(sendFate({ ok: false, error: "w", forGood: true }), "CONTROL").toBe("forgotten");
  });

  it("who made a copy is kept under a key of its own, one for each round and player, never where a copy is looked for", async () => {
    const { madeByKey } = await phone();
    if (!madeByKey) throw new Error("not built yet: madeByKey in domain/pending-card.ts");
    const keys = [madeByKey("r1", "p1"), madeByKey("r1", "p2"), madeByKey("r2", "p1")];
    expect(new Set(keys).size).toBe(3);
    for (const key of keys) expect(key.startsWith("tourneyhq:pending-card:"), `${key} reads as a card waiting to be sent`).toBe(false);
  });
});

/** ONE PLACE WRITES THE LINE. `services/scores-not-taken.ts` decides whether there is one; a second writer would decide again. */
const HOME = "src/lib/services/scores-not-taken.ts";

/** The text from the bracket at `open` to its match. */
function bracketed(code: string, open: number): string {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    if (code[i] === "(") depth += 1;
    else if (code[i] === ")" && --depth === 0) return code.slice(open, i + 1);
  }
  return code.slice(open);
}

/** Whether a source writes a Recent changes line of this kind: a call that writes a line and names the kind, by its text or its constant. */
export function writesTheLine(code: string): boolean {
  for (const call of code.matchAll(/\blogAudit\s*\(|\bauditLog\.(?:create|createMany|upsert)\s*\(/g)) {
    if (/["'`]scores-not-taken["'`]|\bSCORES_NOT_TAKEN\b/.test(bracketed(code, call.index! + call[0].length - 1))) return true;
  }
  return false;
}

const SRC = join(process.cwd(), "src");
function sources(dir: string = SRC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.(test|spec)\./.test(name) ? [relative(process.cwd(), path).split("\\").join("/")] : [];
  });
}

describe("the club's line has one writer", () => {
  it("only services/scores-not-taken.ts writes it, and it does", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const writers = sources().filter((file) => writesTheLine(stripComments(readSource(...file.split("/")))));
    expect(writers, "the line is written by nothing yet, or by a second place").toEqual([HOME]);
  });

  it("CONTROL: a second writer is seen, and a reader is not taken for one", () => {
    expect(writesTheLine(`await logAudit(eventId, "scores-not-taken", words);`)).toBe(true);
    expect(writesTheLine(`await prisma.auditLog.create({ data: { eventId, action: 'scores-not-taken', detail } });`)).toBe(true);
    expect(writesTheLine(`const rows = await prisma.auditLog.findMany({ where: { eventId, action: "scores-not-taken" } });`)).toBe(false);
  });
});
