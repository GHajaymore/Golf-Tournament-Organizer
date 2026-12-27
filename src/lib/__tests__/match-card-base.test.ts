import { describe, it, expect } from "vitest";
import {
  fitCard,
  matchCardQuestion,
  matchCardSender,
  ownWritesAfter,
  queuedFor,
  readAfterOwnSaves,
  saidOnTheCopy,
  sendAgainstBase,
  type MatchCardCells,
  type MatchCardSave,
  type QueuedMatchCard,
} from "@/lib/domain/match-card-base";
import { cardConflictWords, differsOnlyWhereUntouched, writeWhatChanged, type CardCell } from "@/lib/domain/card-write";
import { TakenLate } from "@/lib/domain/club-card";
import { readSource } from "./source";

/**
 * THE MATCH CARD'S SCREEN AND ITS `read` ARE ONE THING (F1 part 2, 7 Dec 2026; QA gate ruling).
 *
 * Stale phone B saves hole 5, then hole 6. The first save reads blank and the server keeps phone A's holes 1 and 2
 * and returns them. If B's SCREEN never takes that card in but its `read` does, the second save sends blank holes
 * 1-2 against a read holding A's values, and writes the blanks over them. Both halves are pinned here, and each
 * fails on its own mutation:
 *   - the screen adopts the stored card (delete `adopt`'s use of the stored card: the screen stays blank);
 *   - the next read is the card the last accepted save returned (do not move `base`: the second read is blank).
 * There is no DOM in this test environment, so the keeper's logic is the pure \`sendAgainstBase\` it calls, and the
 * wiring (the keeper holds the base, hands it on, and sets its screen from \`adopt\`) is pinned by reading it.
 */

const HOLES = 9;
const blank = (): MatchCardCells => new Array(HOLES).fill(null);
const at = (card: MatchCardCells, ...edits: Array<[number, number | null]>): MatchCardCells => {
  const out = [...card];
  for (const [i, v] of edits) out[i] = v;
  return out;
};
/** A server whose row is `row`; it merges like `writeWhatChanged` for new holes only (enough for this pin). */
function server(row: MatchCardCells) {
  const reads: QueuedMatchCard["read"][] = [];
  const sentLog: MatchCardCells[] = [];
  const save: MatchCardSave = async (_m, sent, read) => {
    reads.push(read);
    sentLog.push(sent);
    // A hole is written when the phone changed it against its read; otherwise the stored one stands.
    row = row.map((stored, i) => (sent[i] !== read[i] ? sent[i] : stored));
    return { ok: true, card: [...row] };
  };
  return { save, reads, sentLog, row: () => row };
}

describe("a stale phone's second save", () => {
  it("CONTROL: with nobody else writing, the screen and the read just follow its own holes", async () => {
    const s = server(blank());
    let screen = at(blank(), [0, 4]);
    let base: QueuedMatchCard["read"] = blank();
    const first = await sendAgainstBase({ save: s.save, matchId: "m", sent: screen, base, holes: HOLES });
    if (!first.ok) throw new Error("refused");
    screen = first.adopt(screen, base);
    base = first.base;
    expect(screen).toEqual(at(blank(), [0, 4]));
    expect(base).toEqual(at(blank(), [0, 4]));
  });

  it("the screen takes in another phone's holes the first save returned, and the second save keeps them", async () => {
    // Phone A already saved holes 1 and 2 (3 and 5); phone B opened the card blank.
    const s = server(at(blank(), [0, 3], [1, 5]));
    let screen = at(blank(), [4, 4]);
    let base: QueuedMatchCard["read"] = blank();
    const first = await sendAgainstBase({ save: s.save, matchId: "m", sent: screen, base, holes: HOLES });
    if (!first.ok) throw new Error("refused");
    screen = first.adopt(screen, base);
    base = first.base;
    // HALF ONE: the screen shows A's holes now.
    expect(screen.slice(0, 5), "the screen never took in the card the server returned").toEqual([3, 5, null, null, 4]);
    // B types hole 6 and saves again.
    screen = at(screen, [5, 4]);
    const second = await sendAgainstBase({ save: s.save, matchId: "m", sent: screen, base, holes: HOLES });
    if (!second.ok) throw new Error("refused");
    // HALF TWO: the read is the card the last accepted save returned, so the screen and the read agree.
    expect(s.reads[1], "the second save's read is not the card the first one returned").toEqual(at(blank(), [0, 3], [1, 5], [4, 4]));
    expect(s.sentLog[1].slice(0, 6), "the second save sent blank holes over another phone's").toEqual([3, 5, null, null, 4, 4]);
    expect(s.row().slice(0, 6)).toEqual([3, 5, null, null, 4, 4]);
  });

  it("a hole typed while the save was out keeps what was typed and goes with the next save", async () => {
    const s = server(at(blank(), [0, 3]));
    const sent = at(blank(), [4, 4]);
    const res = await sendAgainstBase({ save: s.save, matchId: "m", sent, base: blank(), holes: HOLES });
    if (!res.ok) throw new Error("refused");
    expect(res.adopt(at(sent, [5, 6]), blank()).slice(0, 6)).toEqual([3, null, null, null, 4, 6]);
  });

  /** The 4 on the 1st was on the card before this save. While it was out, an earlier answer turned the 1st to the other phone's 5, and the 4 was put back. */
  it("a hole turned to the other phone's and put back while the save was out stays as it was put back", async () => {
    const s = server(at(blank(), [0, 5]));
    const before = at(blank(), [0, 4]);
    const sent = at(before, [1, 3]);
    const res = await sendAgainstBase({ save: s.save, matchId: "m", sent, base: before, holes: HOLES });
    if (!res.ok) throw new Error("refused");
    expect(res.adopt(sent, at(blank(), [0, 5])).slice(0, 2)).toEqual([4, 3]);
    expect(res.adopt(sent, before).slice(0, 2), "CONTROL: never shown the 5, nobody here has touched it").toEqual([5, 3]);
  });

  it("a refusal moves nothing and says why", async () => {
    const res = await sendAgainstBase({ save: async () => ({ ok: false, error: "hole 1 is now 3, you have 4" }), matchId: "m", sent: blank(), base: blank(), holes: HOLES });
    expect(res).toEqual({ ok: false, error: "hole 1 is now 3, you have 4" });
  });

  it("fits a short or missing card to the round", () => {
    expect(fitCard(undefined, 3)).toEqual([null, null, null]);
    expect(fitCard([4], 3)).toEqual([4, null, null]);
  });
});

describe("path 1: a card queued while the previous save was out is sent with the read it was built on", () => {
  it("never turns another phone's hole to blank, though the base has moved on since it was queued", async () => {
    // Phone A's holes 1-2 (3, 5) are on the row. B's hole-5 save is out; B presses hole 6 on a screen that has
    // not yet taken A's holes in: the card [_,_,_,_,4,4] was built on the BLANK read.
    const s = server(at(blank(), [0, 3], [1, 5], [4, 4]));
    const queuedStrokes = at(blank(), [4, 4], [5, 4]);
    const builtOn = at(blank(), [4, 4]); // the base the screen held when hole 6 was pressed (after hole 5 saved here)
    const res = await sendAgainstBase({ save: s.save, matchId: "m", sent: queuedStrokes, base: builtOn, holes: HOLES });
    if (!res.ok) throw new Error("refused");
    expect(s.row().slice(0, 6), "B's second save wrote blanks over A's holes").toEqual([3, 5, null, null, 4, 4]);
    expect(res.theirsWins).toBe(true);
  });
  it("CONTROL: the same card against the NEWEST read (what the keeper used to send) does blank A's holes", async () => {
    const s = server(at(blank(), [0, 3], [1, 5], [4, 4]));
    const newest = at(blank(), [0, 3], [1, 5], [4, 4]);
    await sendAgainstBase({ save: s.save, matchId: "m", sent: at(blank(), [4, 4], [5, 4]), base: newest, holes: HOLES });
    expect(s.row().slice(0, 6)).toEqual([null, null, null, null, 4, 4]);
  });
});

describe("path 2: a save that landed with another phone's holes is landed", () => {
  it("is theirsWins when the stored card differs only on holes this phone did not change", async () => {
    const s = server(at(blank(), [0, 3], [1, 5]));
    const res = await sendAgainstBase({ save: s.save, matchId: "m", sent: at(blank(), [4, 4]), base: blank(), holes: HOLES });
    if (!res.ok) throw new Error("refused");
    expect(res.serverHolds?.slice(0, 5)).toEqual([3, 5, null, null, 4]);
    expect(res.theirsWins, "the queue would be refused and re-sent 15 s later").toBe(true);
  });
  it("is NOT theirsWins when a hole this phone changed came back different", () => {
    // sent hole 1 = 4 against a read of blank; the row says 3 on that very hole.
    expect(differsOnlyWhereUntouched(at(blank(), [0, 4]), blank(), at(blank(), [0, 3]))).toBe(false);
    // a deliberate clear (3 -> blank) that the row did not take is also real.
    expect(differsOnlyWhereUntouched(blank(), at(blank(), [0, 3]), at(blank(), [0, 3]))).toBe(false);
  });
  it("a card that is exactly what was sent is landed", () => {
    expect(differsOnlyWhereUntouched(at(blank(), [2, 4]), blank(), at(blank(), [2, 4]))).toBe(true);
  });
});

/**
 * A server with the REAL rule (`writeWhatChanged`, the one `savePlayMatchCard` asks) and its real refusal words, so a
 * conflict here is the conflict a phone is shown.
 */
function realServer(row: MatchCardCells) {
  const reads: QueuedMatchCard["read"][] = [];
  const save: MatchCardSave = async (_m, sent, read) => {
    reads.push([...read]);
    const verdict = writeWhatChanged({ read: read as MatchCardCells, sent, stored: row });
    if (!verdict.ok) return { ok: false, error: cardConflictWords(verdict.conflicts), card: [...row] };
    row = verdict.card;
    return { ok: true, card: [...row] };
  };
  return { save, reads, row: () => row };
}

describe("a phone's own correction pressed while its last save was out (CI run 47998684979)", () => {
  /*
   * The trace, phone A on a blank 9-hole card: Birdie on 1 and Par on 2 coalesce into one save, [3,4] read blank,
   * which is out for 754 ms. Inside it the person goes back to hole 2 and presses Bogey: the screen still holds the
   * blank base, so the queued card is [3,5] read blank. The [3,4] save lands; the [3,5] goes next and was refused,
   * "hole 2 is now 4, you have 5", on every retry. Worked from the ruling: a card's read is what the person's screen
   * showed — and it showed their own 4, not blank — so the 5 is a correction, not a conflict.
   */
  it("lands: the row holds the correction, and its read named this phone's own 4", async () => {
    const s = realServer(blank());
    const send = matchCardSender<CardCell>(blank(), HOLES);
    const queuedWhileOut = { strokes: at(blank(), [0, 3], [1, 5]), read: blank() };
    const first = await send({ save: s.save, matchId: "m", value: { strokes: at(blank(), [0, 3], [1, 4]), read: blank() } });
    expect(first.ok).toBe(true);
    const second = await send({ save: s.save, matchId: "m", value: queuedWhileOut });
    expect(second.ok ? "" : second.error, "phone A was refused a change to its own hole").toBe("");
    expect(s.row().slice(0, 2), "phone A's own change to hole 2 was refused or lost").toEqual([3, 5]);
    expect(s.reads[1].slice(0, 2)).toEqual([3, 4]);
  });

  it("a retry after the refusal lands too (the old read was carried into every retry)", async () => {
    // The same card sent again later is lifted the same way: nothing about it depends on timing.
    const s = realServer(blank());
    const send = matchCardSender<CardCell>(blank(), HOLES);
    await send({ save: s.save, matchId: "m", value: { strokes: at(blank(), [1, 4]), read: blank() } });
    const value = { strokes: at(blank(), [1, 5]), read: blank() };
    await send({ save: s.save, matchId: "m", value });
    await send({ save: s.save, matchId: "m", value });
    expect(s.row()[1]).toBe(5);
  });

  it("still refuses when ANOTHER phone changed that hole after this one's save landed", async () => {
    const s = realServer(blank());
    const send = matchCardSender<CardCell>(blank(), HOLES);
    await send({ save: s.save, matchId: "m", value: { strokes: at(blank(), [1, 4]), read: blank() } });
    // Phone B, having read A's 4, makes it 6. Phone A has not heard of it.
    await s.save("m", at(blank(), [1, 6]), at(blank(), [1, 4]));
    const res = await send({ save: s.save, matchId: "m", value: { strokes: at(blank(), [1, 5]), read: blank() } });
    expect(res.ok).toBe(false);
    expect(res.ok ? "" : res.error).toMatch(/hole 2 is now 6, you have 5/);
    expect(s.row()[1]).toBe(6);
  });

  it("never lifts another phone's hole: a hole this phone did not touch still reads as it read it", async () => {
    // Phone B already holds hole 1 = 3. Phone A (behind, blank) saves hole 2; the row returned brings B's 3.
    const s = realServer(at(blank(), [0, 3]));
    const send = matchCardSender<CardCell>(blank(), HOLES);
    await send({ save: s.save, matchId: "m", value: { strokes: at(blank(), [1, 4]), read: blank() } });
    // A card A queued during that save, which pressed hole 1 = 4 on a blank screen: a real conflict with B's 3.
    const res = await send({ save: s.save, matchId: "m", value: { strokes: at(blank(), [0, 4], [1, 4]), read: blank() } });
    expect(res.ok ? "" : res.error).toMatch(/hole 1 is now 3, you have 4/);
    expect(s.row()[0]).toBe(3);
  });

  it("once the person has the club's card in front of them, no hole of it is this phone's own: the same 4 is somebody else's", async () => {
    const s = realServer(blank());
    const send = matchCardSender<CardCell>(blank(), HOLES);
    await send({ save: s.save, matchId: "m", value: { strokes: at(blank(), [1, 4]), read: blank() } });
    send.holds(at(blank(), [1, 4]), at(blank(), [1, 4]));
    const res = await send({ save: s.save, matchId: "m", value: { strokes: at(blank(), [1, 5]), read: blank() } });
    expect(res.ok ? "" : res.error).toMatch(/hole 2 is now 4, you have 5/);
    expect(s.row()[1]).toBe(4);
  });

  it("a save that never landed lifts nothing: its holes still go with the next card", async () => {
    let calls = 0;
    const s = realServer(blank());
    const flaky: MatchCardSave = async (m, sent, read) => {
      calls += 1;
      if (calls === 1) return { ok: false, error: "network" };
      return s.save(m, sent, read);
    };
    const send = matchCardSender<CardCell>(blank(), HOLES);
    await send({ save: flaky, matchId: "m", value: { strokes: at(blank(), [0, 3], [1, 4]), read: blank() } });
    await send({ save: flaky, matchId: "m", value: { strokes: at(blank(), [0, 3], [1, 5]), read: blank() } });
    expect(s.row().slice(0, 2)).toEqual([3, 5]);
  });

  /*
   * A hole put back to the club's last word after an answer was lost (19 Dec 2026). By hand: the row holds 4. The 5 lands and
   * its answer is lost. The 4 goes back on the card, whose base is still the 4. Named as read 4, it is nothing to write.
   */
  it.each([["and had landed", true], ["and never got there", false]])("a save whose answer was lost, %s: the hole put back is written", async (_what, landed) => {
    const s = realServer(at(blank(), [0, 4]));
    const send = matchCardSender<CardCell>(at(blank(), [0, 4]), HOLES);
    const base = at(blank(), [0, 4]);
    const lost: MatchCardSave = async (m, sent, read) => {
      if (landed) await s.save(m, sent, read);
      throw new TypeError("Failed to fetch");
    };
    await expect(send({ save: lost, matchId: "m", value: { strokes: at(blank(), [0, 5]), read: base } })).rejects.toThrow("Failed to fetch");
    expect(s.row()[0], "CONTROL: what the lost save did").toBe(landed ? 5 : 4);
    expect(send.reading(base, base)[0], "the card is read as if the 5 never went").toBe(5);
    const res = await send({ save: s.save, matchId: "m", value: { strokes: base, read: base } });
    expect(res.ok ? "" : res.error).toBe("");
    expect(s.row()[0]).toBe(4);
    expect(send.reading(base, base), "answered, so nothing is in doubt").toEqual(base);
  });

  it("holes tapped over a Final result name the result as read, and nothing else", async () => {
    const s = realServer(at(blank(), [0, 4]));
    const send = matchCardSender<CardCell>(at(blank(), [0, 4]), HOLES);
    const value = { strokes: at(blank(), [0, 4]), read: at(blank(), [0, 4]) };
    await send({ save: async () => Promise.reject(new TypeError("Failed to fetch")), matchId: "m", value: { ...value, strokes: at(blank(), [0, 5]) } }).catch(() => {});
    expect(send.reading(value.strokes, value.read)[0], "CONTROL: the 5 is in doubt").toBe(5);
    await send({ save: s.save, matchId: "m", value, overResult: true });
    expect(s.reads.map((r) => r[0])).toEqual([4]);
  });

  it("and they name it after this phone's own hole over it has landed too: the result may have gone back since", async () => {
    const result = at(blank(), [0, 4]);
    const s = realServer(result);
    const send = matchCardSender<CardCell>(result, HOLES);
    await send({ save: s.save, matchId: "m", value: { strokes: at(blank(), [0, 5]), read: result }, overResult: true });
    expect(s.row()[0], "CONTROL: it landed").toBe(5);
    expect(send.reading(at(blank(), [1, 3]), blank())[0], "a card set against a blank one counts the hole this phone put there").toBe(5);
    await s.save("m", result, at(blank(), [0, 5])); // the result goes back
    const res = await send({ save: s.save, matchId: "m", value: { strokes: at(blank(), [1, 3]), read: result }, overResult: true });
    expect(res.ok ? "" : res.error).toBe("");
    expect(s.reads.at(-1)).toEqual(result);
    expect(s.row().slice(0, 2)).toEqual([null, 3]);
  });

  /*
   * A HOLE THE OTHER PHONE CHANGED, THEN PUT BACK (19 Dec 2026). By hand: this phone's 4 on the 1st lands. The other phone makes it 5,
   * and this screen shows that 5. The other phone puts the 4 back, and gives the 3rd a 5. This phone gives the 3rd a 6, so the
   * person is asked about the 3rd. Nobody here has touched the 1st since the other phone did: it is 4, whichever answer is given.
   */
  it.each([["Keep mine", "keep", [4, 4, 6]], ["Use theirs", "take", [4, 4, 5]]] as const)("a hole the other phone changed and put back stays as it is when another hole is asked about: %s", async (_answer, button, card) => {
    const s = realServer(blank());
    const save: MatchCardSave = async (m, sent, read) => {
      const said = await s.save(m, sent, read);
      return said.ok ? said : { ...said, theirs: [...s.row()] };
    };
    const send = matchCardSender<CardCell>(blank(), HOLES);
    await send({ save, matchId: "m", value: { strokes: at(blank(), [0, 4]), read: blank() } });
    await s.save("m", at(blank(), [0, 5]), at(blank(), [0, 4])); // the other phone
    const second = at(blank(), [0, 4], [1, 4]);
    const landed = await send({ save, matchId: "m", value: { strokes: second, read: at(blank(), [0, 4]) } });
    if (!landed.ok) throw new Error(landed.error);
    const screen = landed.adopt(second, at(blank(), [0, 4]));
    expect(screen.slice(0, 3), "CONTROL: the other phone's 5 is on this screen").toEqual([5, 4, null]);
    await s.save("m", at(blank(), [0, 4], [1, 4], [2, 5]), at(blank(), [0, 5], [1, 4])); // put back, and the 3rd
    const shown = at(screen as MatchCardCells, [2, 6]);
    const refused = await send({ save, matchId: "m", value: { strokes: shown, read: send.reading(shown, landed.base) } });
    if (refused.ok || !refused.theirs) throw new Error("CONTROL: the 3rd was not refused");
    const question = matchCardQuestion({ shown, base: send.reading(shown, landed.base), theirs: refused.theirs });
    if (!question) throw new Error("CONTROL: nobody was asked about the 3rd");
    send.holds(question[button].read, landed.base);
    const after = await send({ save, matchId: "m", value: question[button] });
    expect(after.ok ? "" : after.error).toBe("");
    expect(s.row().slice(0, 3)).toEqual(card);
  });

  /** A save held on its way, and let through later: the club writes it then, and its answer comes after that. */
  function heldUp(save: MatchCardSave) {
    let letThrough: () => void = () => {};
    const gate = new Promise<void>((resolve) => void (letThrough = resolve));
    const late: MatchCardSave = async (m, sent, read) => {
      await gate;
      return save(m, sent, read);
    };
    return { late, letThrough: () => letThrough() };
  }
  /** The real server, saying with a refusal what it holds. */
  function sayingWhatItHolds(s: ReturnType<typeof realServer>): MatchCardSave {
    return async (m, sent, read) => {
      const said = await s.save(m, sent, read);
      return said.ok ? said : { ...said, theirs: [...s.row()] };
    };
  }
  const noSignal: MatchCardSave = async () => {
    throw new TypeError("Failed to fetch");
  };

  /** By hand: the 5 is held on its way, and taken off again. The blank is answered. Only then is the 5 stored. Nobody has a 5 there. */
  it("a save taken after a newer one was: what it changed is in doubt again, and the hole taken off goes once more", async () => {
    const s = realServer(blank());
    const send = matchCardSender<CardCell>(blank(), HOLES);
    const { late, letThrough } = heldUp(s.save);
    const first = send({ save: late, matchId: "m", value: { strokes: at(blank(), [0, 5]), read: blank() } });
    const second = await send({ save: s.save, matchId: "m", value: { strokes: blank(), read: blank() } });
    expect(second.ok).toBe(true);
    expect(send.reading(blank(), blank()), "CONTROL: answered, so nothing is in doubt").toEqual(blank());
    letThrough();
    await expect(first).rejects.toBeInstanceOf(TakenLate);
    expect(s.row()[0], "CONTROL: the 5 reached the club last").toBe(5);
    expect(send.reading(blank(), blank())[0]).toBe(5);
    await send({ save: s.save, matchId: "m", value: { strokes: blank(), read: blank() } });
    expect(s.row()[0]).toBeNull();
  });

  /** QA's ruling of 20 Dec 2026, item 2: "may hold", or no answer at all, is no more known of than a late "taken". */
  it.each<[string, (store: MatchCardSave) => MatchCardSave]>([
    ["not saved, though the club may hold it", (store) => async (...a) => (await store(...a), { ok: false, error: "Couldn't save.", mayHold: true })],
    ["nothing at all", (store) => async (...a) => (await store(...a), noSignal(...a))],
  ])("a save answered after a newer one was, with %s: in doubt again, and the hole taken off goes once more", async (_said, answers) => {
    const s = realServer(blank());
    const send = matchCardSender<CardCell>(blank(), HOLES);
    const { late, letThrough } = heldUp(answers(s.save));
    const first = send({ save: late, matchId: "m", value: { strokes: at(blank(), [0, 5]), read: blank() } });
    await send({ save: s.save, matchId: "m", value: { strokes: blank(), read: blank() } });
    letThrough();
    await expect(first).rejects.toBeInstanceOf(TakenLate);
    expect(s.row()[0], "CONTROL: the 5 reached the club last").toBe(5);
    expect(send.reading(blank(), blank())[0]).toBe(5);
    await send({ save: s.save, matchId: "m", value: { strokes: blank(), read: blank() } });
    expect(s.row()[0]).toBeNull();
  });

  /**
   * ONE HOLE, EVERY WAY ROUND (20 Dec 2026): the score this card started from, the one it has now, the one the club has by then, and
   * whether a 5 was sent from here before and never answered for. Worked by hand from Rule 3.3b and QA's rulings, not from the code:
   *   - the two say the same: nothing changes, and nobody is asked;
   *   - not typed here, and nothing in doubt: the club's is shown, whoever entered it;
   *   - typed here, and the club has what the card started from: it is written;
   *   - put back over this phone's own 5, and the club has that 5: it is written (R2b);
   *   - anything else is two people with two scores: the club's stays, and the person is asked.
   */
  const CELLS = [null, 4].flatMap((started) => [null, 4, 5].flatMap((here) => [null, 4, 5, 7].flatMap((atTheClub) => [false, true].map((unheard) => ({ started, here, atTheClub, unheard })))));
  it("CONTROL: all 48 ways are here", () => expect(CELLS).toHaveLength(48));
  it.each(CELLS)("started from $started, $here here, $atTheClub at the club, a 5 unheard before it: $unheard", async ({ started, here, atTheClub, unheard }) => {
    const typed = here !== started;
    const agreed = here === atTheClub;
    const written = !agreed && (typed ? atTheClub === started : unheard && atTheClub === 5);
    const asked = !agreed && !written && (typed || unheard);
    const right = { club: written ? here : atTheClub, screen: typed || unheard ? here : atTheClub, asked };

    const s = realServer([atTheClub]);
    const send = matchCardSender<CardCell>([started], 1);
    if (unheard) await send({ save: noSignal, matchId: "m", value: { strokes: [5], read: [started] } }).catch(() => {});
    const res = await send({ save: sayingWhatItHolds(s), matchId: "m", value: { strokes: [here], read: send.reading([here], [started]) } });
    let screen: CardCell = here;
    let question = null;
    if (res.ok) screen = res.adopt([here], [started])[0];
    else question = matchCardQuestion({ shown: [here], base: send.reading([here], res.putBack!([here], [started])), theirs: res.theirs! });
    expect({ club: s.row()[0], screen, asked: question !== null }).toEqual(right);
  });

  /**
   * THE PERSON HAS CHOSEN, AND A 5 SENT BEFORE IS STILL NOT HEARD OF (QA's row N4). The club last said 4. A copy found on the phone is
   * read as the score in doubt, or as blank, so `read here` says nothing of whose the club's card is: a 4 that was there all along is
   * nobody's change, and the 5 can still land on it. Only a score that is none of the three is somebody else's.
   */
  it.each([null, 4, 5].flatMap((readHere) => [null, 4, 5, 7].map((chosen) => ({ readHere, chosen }))))("chosen: the club's $chosen, read here as $readHere", ({ readHere, chosen }) => {
    const send = matchCardSender<CardCell>([4], 1);
    send.remembers({ strokes: [4], read: [4], unheard: [[0, [5]]] });
    send.holds([chosen], [readHere]);
    const theirs = chosen !== 4 && chosen !== 5 && chosen !== readHere;
    expect(send.copyOf({ strokes: [chosen], read: [chosen] }).unheard, theirs ? "somebody else's" : "in doubt still").toEqual(theirs ? undefined : [[0, [5]]]);
  });

  it("a save refused after a newer one was answered says nothing: no answer, and no card to go back to", async () => {
    const s = realServer(blank());
    const send = matchCardSender<CardCell>(blank(), HOLES);
    const { late, letThrough } = heldUp(async () => ({ ok: false, error: "This card was changed elsewhere.", theirs: at(blank(), [0, 7]) }));
    const first = send({ save: late, matchId: "m", value: { strokes: at(blank(), [0, 5]), read: blank() } });
    const second = await send({ save: s.save, matchId: "m", value: { strokes: at(blank(), [1, 4]), read: blank() } });
    if (!second.ok) throw new Error(second.error);
    letThrough();
    const said = await Promise.race([first.then(() => "answered", () => "thrown"), new Promise<string>((resolve) => setTimeout(() => resolve("nothing"), 20))]);
    expect(said).toBe("nothing");
    expect(send.reading(second.base, second.base), "the club is as the newer answer said").toEqual(second.base);
  });

  it("25 tries with no signal, and the score put back at the second: the first is still remembered", async () => {
    const four = at(blank(), [0, 4]);
    const s = realServer(four);
    const send = matchCardSender<CardCell>(four, HOLES);
    const landed: MatchCardSave = async (m, sent, read) => {
      await s.save(m, sent, read);
      return noSignal(m, sent, read);
    };
    await send({ save: landed, matchId: "m", value: { strokes: at(blank(), [0, 5]), read: four } }).catch(() => {});
    for (let i = 0; i < 25; i += 1) await send({ save: noSignal, matchId: "m", value: { strokes: at(four, [1, i + 1]), read: four } }).catch(() => {});
    expect(s.row()[0], "CONTROL: the 5 landed").toBe(5);
    const res = await send({ save: s.save, matchId: "m", value: { strokes: at(four, [1, 25]), read: four } });
    expect(res.ok ? "" : res.error).toBe("");
    expect(s.row().slice(0, 2)).toEqual([4, 25]);
  });

  /**
   * Asked about the 3rd while the 5 of the 1st is still on its way, and the 4 is back there. Whichever answer is given about
   * the 3rd, the 1st is still in doubt: the 5 is stored after the choice, and the next save puts it right.
   */
  it.each([["Keep mine", "keep", 6], ["Use theirs", "take", 5]] as const)("a choice about one hole does not forget another that is in doubt: %s", async (_answer, button, third) => {
    const four = at(blank(), [0, 4]);
    const s = realServer(four);
    const save = sayingWhatItHolds(s);
    const send = matchCardSender<CardCell>(four, HOLES);
    await send({ save: noSignal, matchId: "m", value: { strokes: at(blank(), [0, 5]), read: four } }).catch(() => {});
    await s.save("m", at(four, [2, 5]), four); // the other phone's 3rd
    const shown = at(four, [2, 6]);
    const refused = await send({ save, matchId: "m", value: { strokes: shown, read: four } });
    if (refused.ok || !refused.theirs) throw new Error("CONTROL: the 3rd was not refused");
    const question = matchCardQuestion({ shown, base: send.reading(shown, four), theirs: refused.theirs });
    if (!question) throw new Error("CONTROL: nobody was asked about the 3rd");
    send.holds(question[button].read, four);
    await s.save("m", at(blank(), [0, 5]), four); // the 5 arrives
    expect(s.row()[0], "CONTROL: it landed after the choice").toBe(5);
    const after = await send({ save, matchId: "m", value: question[button] });
    expect(after.ok ? "" : after.error).toBe("");
    expect(s.row().slice(0, 3)).toEqual([4, null, third]);
  });

  /** This phone's 4 is in. The other phone makes it a 5, or clears it. Every save after that has nothing to say about the hole. */
  it.each([["a 5", 5], ["cleared", null]] as const)("a hole that landed and the other phone then changed is never sent again: %s", async (_what, other) => {
    const s = realServer(blank());
    const send = matchCardSender<CardCell>(blank(), HOLES);
    let screen: { cells: MatchCardCells; base: MatchCardCells } = { cells: at(blank(), [0, 4]), base: blank() };
    const saves = async () => {
      const res = await send({ save: s.save, matchId: "m", value: { strokes: screen.cells, read: send.reading(screen.cells, screen.base) } });
      if (!res.ok) throw new Error(res.error);
      screen = { cells: res.adopt(screen.cells, screen.base), base: res.base };
    };
    await saves();
    await s.save("m", at(blank(), [0, other]), at(blank(), [0, 4]));
    for (const time of ["the signal is back", "and again", "and the other phone's figure on the screen"]) {
      await saves();
      expect(s.row()[0], time).toBe(other);
      expect(screen.cells[0], time).toBe(other);
      expect(send.reading(screen.cells, screen.base), `${time}: nothing is waiting`).toEqual(screen.cells);
    }
  });

  /** QA's rule R2b. The 5 landed, the 6 did not, and the 4 is back. The first save names the 6; refused with a 5, the 4 goes once more. */
  it("a hole put back after two unheard saves, only the first of them in: the second try is taken, and nobody is asked", async () => {
    const four = at(blank(), [0, 4]);
    const s = realServer(four);
    const save = sayingWhatItHolds(s);
    const send = matchCardSender<CardCell>(four, HOLES);
    await send({ save: async (...a) => (await s.save(...a), noSignal(...a)), matchId: "m", value: { strokes: at(blank(), [0, 5]), read: four } }).catch(() => {});
    await send({ save: noSignal, matchId: "m", value: { strokes: at(blank(), [0, 6]), read: four } }).catch(() => {});
    const refused = await send({ save, matchId: "m", value: { strokes: four, read: four } });
    if (refused.ok || !refused.theirs || !refused.putBack) throw new Error("CONTROL: the first try was not refused");
    const base = refused.putBack(four, four);
    expect(base[0]).toBe(5);
    expect(matchCardQuestion({ shown: four, base: send.reading(four, base), theirs: refused.theirs })).toBeNull();
    const again = await send({ save, matchId: "m", value: { strokes: four, read: refused.theirs } });
    expect(again.ok ? "" : again.error).toBe("");
    expect(s.row()[0]).toBe(4);
    expect(s.reads.slice(-2).map((r) => r[0]), "the 6, and then the 5 the club said").toEqual([6, 5]);
  });

  it("the phone's copy carries what was sent and not heard of, and the page opened again knows it", async () => {
    const four = at(blank(), [0, 4]);
    const send = matchCardSender<CardCell>(four, HOLES);
    await send({ save: noSignal, matchId: "m", value: { strokes: at(blank(), [0, 5]), read: four } }).catch(() => {});
    await send({ save: noSignal, matchId: "m", value: { strokes: at(blank(), [0, 6]), read: four } }).catch(() => {});
    const copy = JSON.parse(JSON.stringify(send.copyOf({ strokes: four, read: send.reading(four, four) }))) as QueuedMatchCard;
    expect(copy.unheard).toEqual([[0, [5, 6]]]);
    const opened = matchCardSender<CardCell>(four, HOLES);
    opened.remembers(copy);
    expect(opened.reading(four, four)[0]).toBe(6);
    // Drawn after the first of them landed: the hole was put back over both, so it goes over the 5, and nobody is asked.
    const five = at(blank(), [0, 5]);
    expect(matchCardSender<CardCell>(five, HOLES).remembers(copy)[0]).toBe(5);
    expect(matchCardSender<CardCell>(at(blank(), [0, 8]), HOLES).remembers(copy)[0], "an 8 nobody here sent is asked about").toBe(6);
    expect(matchCardSender<CardCell>(five, HOLES).remembers({ ...copy, strokes: at(blank(), [0, 3]), read: four })[0], "a new score keeps its read").toBe(4);
    expect(send.copyOf({ strokes: at(blank(), [0, 6]), read: four }).unheard, "less what the copy says by itself").toEqual([[0, [5]]]);
  });

  it("a hole the club has shown as somebody else's is this phone's own no more; one still as this phone left it is", () => {
    expect(ownWritesAfter<CardCell>({ own: [4, 4, null], sent: [4, 4, null], read: [4, 4, null], stored: [5, 4, 3] })).toEqual([undefined, 4, undefined]);
  });

  it("readAfterOwnSaves and ownWritesAfter, by hand", () => {
    // Own write of 4 on hole 2, the server answered it, the queued read is older there: lifted. Hole 1 is B's: not.
    expect(readAfterOwnSaves<CardCell>({ read: [null, null], heard: [3, 4], own: [undefined, 4] })).toEqual([null, 4]);
    // The server now holds something else on hole 2: not lifted.
    expect(readAfterOwnSaves<CardCell>({ read: [null, null], heard: [3, 6], own: [undefined, 4] })).toEqual([null, null]);
    // A clear is a write: own null, heard null, read 4 → lifted to null.
    expect(readAfterOwnSaves<CardCell>({ read: [4], heard: [null], own: [null] })).toEqual([null]);
    // Only holes the save changed AND the row took as sent become own.
    expect(ownWritesAfter<CardCell>({ own: [undefined, undefined, 7], sent: [3, 4, 7], read: [null, 4, 7], stored: [3, 4, 7] })).toEqual([3, undefined, 7]);
    expect(ownWritesAfter<CardCell>({ own: [undefined], sent: [4], read: [null], stored: [3] })).toEqual([undefined]);
  });
});

/** The club names a hole by its round's nine, and a match may be played over the other: 3 and 12 are both the third hole of a card of nine. */
describe("the holes an answer names, on a card of nine", () => {
  const card = at(blank(), [2, 5]);
  it.each([{ named: [1, 3, 9], says: "1 to 9" }, { named: [10, 12, 18], says: "10 to 18" }])("are the same three places, whichever nine it says them by: $says", async ({ named }) => {
    const older = await sendAgainstBase<CardCell>({ save: async () => ({ ok: true, card: blank(), notIn: named }), matchId: "m", sent: card, base: blank(), holes: HOLES });
    expect(older.ok && older.notIn).toEqual([0, 2, 8]);
    const refused = await sendAgainstBase<CardCell>({ save: async () => ({ ok: false, error: "zz", card: blank(), theirs: blank(), disputed: named }), matchId: "m", sent: card, base: blank(), holes: HOLES });
    expect(!refused.ok && refused.disputed).toEqual([0, 2, 8]);
  });
  it("CONTROL: a number that is on no such card is no hole of it", async () => {
    const older = await sendAgainstBase<CardCell>({ save: async () => ({ ok: true, card: blank(), notIn: [0, 19, 3] }), matchId: "m", sent: card, base: blank(), holes: HOLES });
    expect(older.ok && older.notIn).toEqual([2]);
  });
});

/**
 * "USE THEIRS" (26 Dec 2026). The club said 4, a 6 is on this card that may still land there, and the person is put the two. Hole 1 of two.
 */
describe("the club's figure is chosen over this card's own (theirs)", () => {
  const four: MatchCardCells = [4, null];
  const chosen = (club: MatchCardCells, writeNo: number | undefined) => {
    const send = matchCardSender<CardCell>(four, 2, { writeNo });
    send.pressed(0, 6);
    const mine = send.copyOf({ strokes: [6, null], read: four }).from?.n[0] ?? 0;
    send.theirs([0], [6, null], club, four);
    send.holds(club, four);
    return { send, mine, read: send.reading(club, club), order: send.copyOf({ strokes: club, read: club }).from };
  };

  it("the 4 the club had said: a press after the 6, and the hole waits, naming the 6, until a save is taken", async () => {
    const { send, mine, read, order } = chosen(four, 5);
    expect(mine, "CONTROL: the 6 was a press").toBeGreaterThan(0);
    expect({ read, order: order?.n }).toEqual({ read: [6, null], order: [mine + 1, null] });
    const value = send.copyOf({ strokes: four, read: four });
    await send({ save: async () => ({ ok: true, card: four, writeNo: 5 }), matchId: "m", value });
    expect(send.reading(four, four)).toEqual(four);
  });
  it("a 7 somebody else has put there since: no press, and nothing waits", () => {
    const { read, order } = chosen([7, null], 5);
    expect({ read, order: order?.n }).toEqual({ read: [7, null], order: [null, null] });
  });
  it("a page that says no order is left as it was", () => {
    const { read, order } = chosen(four, undefined);
    expect({ read, order }).toEqual({ read: four, order: undefined });
  });
});

describe("a card in the queue and a concession (queuedFor)", () => {
  /**
   * Only a person's press of a result says what its page drew, and a card in the queue is no such press (24 Dec 2026, second pass). It
   * is handed one here by a call the types do not allow, because what must never come back is a copy that carries it.
   */
  it("a copy says nothing of a concession, whatever is handed over with it", () => {
    const sides = { ids: ["zz-ann", "zz-bea"], names: ["zz-Ann", "zz-Bea"] } as const;
    const copy: unknown = Reflect.apply(queuedFor, undefined, [{ strokes: [4], read: [null] }, sides, null, "zz-bea"]);
    expect(copy).not.toHaveProperty("concession");
    expect(copy, "CONTROL: the card, and whose it is").toEqual({ strokes: [4], read: [null], seen: sides.ids, names: sides.names });
  });
});

describe("whose a copy found on the phone says it is (saidOnTheCopy)", () => {
  const by = { door: "code", playerId: "zz-ann", eventId: "zz-e1", stageId: "zz-s1" };
  const whole = { by, matchWord: "final", firstHole: 10, holder: "zz-Cat" };

  it("reads all four, and nothing else of the copy", () => {
    expect(saidOnTheCopy({ strokes: [5], read: [null], seen: ["a", "b"], names: ["zz-A", "zz-B"], madeIn: "zz-e1", ...whole })).toEqual(whole);
    expect(saidOnTheCopy({ ...whole, by: { ...by, door: "me", more: 1 } }).by).toEqual({ ...by, door: "me" });
  });

  it.each([
    { why: "a copy from before this", copy: { strokes: [5], read: [null], seen: ["a", "b"], madeIn: "zz-e1" } },
    { why: "the bare list of an older one", copy: [5, 4, null] },
    { why: "nothing", copy: null },
    { why: "a word", copy: "zz-final" },
    { why: "blank words, and a card from the 1st", copy: { by: "", matchWord: "", firstHole: 1, holder: "" } },
    { why: "none of them its own kind", copy: { by: ["zz-ann"], matchWord: 3, firstHole: "10", holder: { name: "zz-Cat" } } },
    { why: "no such door", copy: { by: { ...by, door: "desk" } } },
    ...(["playerId", "eventId", "stageId"] as const).flatMap((id) => [
      { why: `a blank ${id}`, copy: { by: { ...by, [id]: "" } } },
      { why: `no ${id}`, copy: { by: { ...by, [id]: undefined } } },
    ]),
  ])("says none of it: $why", ({ copy }) => {
    expect(saidOnTheCopy(copy)).toEqual({});
  });
});

describe("the keeper is wired to it (wiring)", () => {
  const src = readSource("src/components/MatchStrokeKeeper.tsx");
  it("keeps the screen and its base in one state, queues each card WITH its read, and sends that read", () => {
    expect(src).toMatch(/useState(Here)?<\{ cells: CardCell\[\]; base: CardCell\[\] \}>/);
    // Counted with the saves that may have changed the hole meanwhile (`reading`), from the base it was pressed on, and with its pair.
    expect(src).toMatch(/queue\.push\(queued\(\{ strokes: nextCard, read: sender\.reading\(nextCard, base\) \}\)\)/);
    // The queued card goes, whole, to the one sender the card keeps for its life (which lifts the read past this
    // phone's own landed saves); the keeper does not build a read of its own beside it.
    expect(src).toMatch(/useState\(\(\) => matchCardSender<CardCell>\(drawn, holeCount, \{ writeNo: props\.card\.writeNo \}\)\)/);
    expect(src).toMatch(/await sender\(\{ save: props\.save, matchId: props\.match\.id, value \}\)/);
    expect(src).not.toMatch(/sendAgainstBase\(/);
    expect(src).not.toMatch(/base\.current/);
  });
  it("a pressed hole pairs its cells with the base they were built on, not the newest one", () => {
    // Both of the card as it is now, not of the render the press was drawn in: a spoken score comes seconds after its own (26 Dec 2026).
    expect(src).toMatch(/const \{ cells, base \} = now\.current;\s*const nextCard = Array\.from\(\{ length: holeCount \}, \(_, i\) => cells\[i\] \?\? null\);/);
    expect(src).toMatch(/setScreen\(\{ cells: nextCard, base \}\)/);
    expect(src).not.toMatch(/cells: nextCard, base: s\.base/);
  });
  it("moves the base on with the card the save returned, and sets its screen from it", () => {
    // Through the one way the club's card comes onto this one (`takeIn`), which reads and sets the card of this moment.
    expect(src).toMatch(/if \(res\.serverHolds\) takeIn\(res\.adopt\(now\.current\.cells, now\.current\.base\), res\.serverHolds,/);
    expect(src).toMatch(/now\.current = \{ cells, base \};\s*setScreen\(now\.current\);/);
  });
  it("tells the queue a save that brought back another phone's holes landed", () => {
    expect(src).toMatch(/theirsWins: res\.theirsWins/);
  });
});
