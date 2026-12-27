import { beforeAll, beforeEach, expect, vi } from "vitest";
// First, before any screen: its stand-ins are what the screens below are built on.
import { byRoundCode, club, clubWrites, DESK_CASUAL, DESK_GRID, DESK_SAVED, DESK_SIDE, DESK_TAPPED, deskStrokes, doing, drawn, enter, holedOut, MATCH_CARD, MY_CARD, nextOut, open, pair, PARTNER, PARTNER_SIGNED_IN, phone, post, recorded, ROUND_CODE, screen as shown, SIDE_CARD, sideEntry, TAPPED, TEAM, wait, type Card, type Door, type Drawn, type Said, type Sent, type Signed } from "./lost-score-doors";
import { createElement, type ComponentProps } from "react";
import { GroupScoring } from "@/components/GroupScoring";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { PlayerCard } from "@/components/PlayerCard";
import { PlayGroupPart } from "@/components/PlayGroupPart";
import type { PlayProps } from "@/components/PlayShell";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import {
  CARD_CHANGED_BEFORE_SIGNING, certificateAfter, certificateSays, certificateStands, CERTIFIED_CARD_REFUSAL, CERTIFIED_CARD_REFUSAL_STAFF, itOpens, LOCKED_CARD_REFUSAL, NOT_OPENED_WORDS, type CardOpens,
} from "@/lib/domain/card-approval";
import { cardConflictWords, tapConflictWords, writeWhatChanged, type CardCell, type HoleConflict } from "@/lib/domain/card-write";
import { cardRevision, MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";
import { holedIn, pickedUpAt, type KeptHole } from "@/lib/domain/phone-card";
import { cleanSaveFrom, judgeSave, onEveryHole, ordered, orderOfTheWhole, pressOnTheWhole, readSends, sendsAfter, wholeIsOwn, type OrderAnswer, type Page, type SaveFrom, type Sends } from "@/lib/domain/save-order";
import { asTheClubHadIt, changedSince, ninesOnIt, refusedOver, resultOver, stoodInstead, type ResultSaved } from "@/lib/domain/result-over-holes";
import { marginToHoles } from "@/lib/domain/match";
import { stampsOfTheClub } from "@/lib/services/save-order";
import { NO_NINES, readResultOnly, resultOnlyColumn, type ResultOnly } from "@/lib/domain/result-only";
import type { HoleResult } from "@/lib/domain/types";

/**
 * THE SAME SCREENS, TOLD THE CLUB'S WRITE NUMBER, AND A CLUB THAT READS THE ORDER THEY SAY (24 Dec 2026). `lost-score-doors` has the
 * screens, the phone and the way a save is held, lost and answered; the pages there are never told a number, so they say no order,
 * and stand for a page from before this. Here the number is drawn with the card, and each save is judged by the club's own rule
 * (`judgeSave`), with the presses it keeps (`sendsAfter`).
 */
export const four = { pars: [4, 4, 4, 4], strokeIndex: [1, 2, 3, 4], holes: 4 };
const HOLES = 4;
/** The card as its row holds it, beside `club.held`. */
export const row = {
  writeNo: 0,
  sends: readSends("", HOLES) as Sends,
  /** No save of a stroke card changes a "certified" one (`certificateAfter`); somebody else's own write here, a file or the desk's yes, takes it off. */
  status: "entered",
  /** Its player certified it, and nothing has taken that off since: it stays under a flag. The row's own `certifiedAt`. */
  signed: false,
  /** Under a flag: that certificate speaks for the figures on the card (`stillSpeaks`). The flag says so, and a change of the card ends it. */
  speaks: false,
  /** Whether its player may still open it once it is certified: the club's clock and settings, which these pages never work out. */
  opens: "approval" as CardOpens,
  /** Whose screen sends: the desk's, or a player's. */
  staff: false,
};
/** What a closed round answers, at both doors (`ROUND_CLOSED_REFUSAL`; the writer's file holds the words, and a page may not read that). */
export const CLOSED_WORDS = "The committee has closed this round, so nothing was saved. If a score is missing or wrong, tell the committee.";
/** The number of the first hole: `page`, as the card is drawn; `club`, as its answers name a hole. A match may be played over another nine than its round. */
export const nines = { page: 1, club: 1 };
/** The holes an answer names, by their number at the club. */
const byNumber = (at: readonly number[]) => at.map((i) => i + nines.club);
/** Every order exactly as it was posted, whatever the club made of it. */
export const posted: { order: SaveFrom | undefined; card: Card }[] = [];

/** A certificate stands on it, flagged since or not: the app's own rule. */
const stands = () => certificateStands(row.status, row.signed);

/** One write to the row, by whoever: the number moves on where a hole changed. A flag stays across it, with what is under it. */
function write(after: Card, page: Page | null, took: readonly number[]) {
  const before = club.held;
  const moved = after.some((v, i) => v !== (before[i] ?? null));
  row.sends = sendsAfter({ sends: row.sends, no: row.writeNo + 1, before, after, page, took, whole: false });
  if (moved) {
    row.writeNo += 1;
    row.speaks = false;
    if (row.status !== "disputed") Object.assign(row, { status: "entered", signed: false });
  }
  club.held = [...after];
}

/** Certify at the club (`certifyCard`): the card on the phone is signed where the club holds that card, and every hole of it is then pressed. */
export function certifiedAtTheClub(shown?: string): Signed {
  if (shown !== undefined && shown !== cardRevision(club.held)) {
    return { ok: false, error: CARD_CHANGED_BEFORE_SIGNING, cardChanged: true, now: { strokes: recorded(club.held) as (number | null)[], pickUps: holedOut(club.held), writeNo: row.writeNo } };
  }
  // Certified already: the first certificate stands, and a flag over it comes off with no press on any hole while it speaks for the card.
  if (row.status !== "certified" && !(stands() && row.speaks)) {
    // A new one in the place of one under a flag: its 15 minutes begin now, where the first one's had passed.
    if (stands() && row.opens === "passed") row.opens = "minutes";
    row.writeNo += 1;
    row.sends = sendsAfter({ sends: row.sends, no: row.writeNo, before: club.held, after: club.held, page: null, took: [], whole: true });
  }
  Object.assign(row, { status: "certified", signed: true, speaks: false });
  return { ok: true, writeNo: row.writeNo, opens: row.opens };
}

/** "Something on this card is wrong" at the club (`flagCard`): the figures are not touched, and a certificate stays under the flag. */
export function flaggedAtTheClub(): Signed {
  if (row.status === "approved") return { ok: false, error: LOCKED_CARD_REFUSAL };
  // Flagged already: nothing is written.
  if (row.status !== "disputed") Object.assign(row, { status: "disputed", signed: stands(), speaks: stands() });
  return { ok: true };
}

/** Clear, one press on the whole of it: `clearMatch`. */
function clearedInOrder(page: Page): Said {
  const press = pressOnTheWhole(page) ?? 0;
  const is = orderOfTheWhole({ page, press, writeNo: row.writeNo, sends: row.sends, stored: club.held, cards: [] });
  if (is === "since") return { ok: false, stored: [...club.held], words: MATCH_CHANGED_ELSEWHERE, writeNo: row.writeNo };
  if (is === "older") return { ok: true, stored: [...club.held], words: "", writeNo: row.writeNo, notIn: byNumber(club.held.flatMap((v, i) => (v === null ? [] : [i]))) };
  const none: Card = club.held.map(() => null);
  row.writeNo += 1;
  row.sends = sendsAfter({ sends: row.sends, no: row.writeNo, before: club.held, after: none, page: onEveryHole(page, press, HOLES), took: none.map((_, i) => i), whole: true });
  club.held = none;
  return { ok: true, stored: [...none], words: "", writeNo: row.writeNo };
}

/** The holes of the card that would not be as they are. */
const moves = (after: Card) => after.flatMap((v, i) => ((v ?? null) === (club.held[i] ?? null) ? [] : [i]));

/** What the certificate on the card says to a save that would change those holes, by the app's own rule. Null: it is no bar to it. */
function certificateSaid(sent: Sent, would: readonly number[]): Said | null {
  if (!sent.signs) return null;
  const is = certificateAfter({ status: row.status, signed: row.signed, signs: true, changed: would.length > 0, says: certificateSays(sent.certificate), staff: row.staff, opens: row.opens });
  if (is !== "refused") return null;
  const words = row.staff ? CERTIFIED_CARD_REFUSAL_STAFF : CERTIFIED_CARD_REFUSAL;
  return { ok: false, stored: [...club.held], words, certified: row.opens, writeNo: row.writeNo, disputed: byNumber(would) };
}

/** Change my card (`openCard`): the certificate comes off and not one figure moves; a press on the whole card. A closed round answers in words alone. */
function opened(): Said {
  if (row.opens === "closed") return { ok: false, stored: null, words: CLOSED_WORDS };
  const card = { stored: [...club.held], writeNo: row.writeNo };
  if (!stands()) return { ok: true, words: "", ...card };
  if (!itOpens(row.opens)) return { ok: false, words: NOT_OPENED_WORDS[row.opens === "file" ? "file" : "passed"], certified: row.opens, ...card };
  row.writeNo += 1;
  row.sends = sendsAfter({ sends: row.sends, no: row.writeNo, before: club.held, after: club.held, page: null, took: [], whole: true });
  Object.assign(row, { status: "entered", signed: false });
  return { ok: true, words: "", ...card, writeNo: row.writeNo };
}

/** What the club makes of one save. */
export function judged(sent: Sent): Said {
  if (sent.signs && certificateSays(sent.certificate) === "open") return opened();
  // Score entry's tapped match names the cards it may have started from: one of them is there, or it cannot say which hole it read.
  const named = sent.from?.some((card) => cardRevision(card) === cardRevision(club.held)) ? club.held : null;
  const from = cleanSaveFrom(sent.order, HOLES);
  if (typeof from === "string" && !sent.read) {
    const stays = certificateSaid(sent, moves(sent.card));
    if (stays) return stays;
    const was = club.held;
    const said = clubWrites(sent);
    const now = club.held;
    club.held = was;
    if (said.ok) write(now, null, []);
    return { ...said, stored: [...club.held], writeNo: row.writeNo };
  }
  const read = sent.read ?? named;
  if (typeof from === "string") {
    const verdict = writeWhatChanged<Card[number]>({ read: read ?? [], sent: sent.card, stored: club.held });
    const stays = certificateSaid(sent, verdict.ok ? moves(verdict.card) : verdict.conflicts.map((c) => c.index));
    if (stays) return stays;
    if (!verdict.ok) {
      const tapped = verdict.conflicts.some((c) => typeof c.mine === "string" || typeof c.theirs === "string");
      return { ok: false, stored: [...club.held], words: tapped ? tapConflictWords(verdict.conflicts) : cardConflictWords(verdict.conflicts as HoleConflict[]), writeNo: row.writeNo };
    }
    write(verdict.card, null, []);
    return { ok: true, stored: [...club.held], words: "", writeNo: row.writeNo };
  }
  const page: Page = { key: `ann.${from.p}`, seen: from.seen, n: from.n };
  if (sent.clear) return clearedInOrder(page);
  const verdict = judgeSave({ page, writeNo: row.writeNo, sends: row.sends, sent: sent.card, stored: club.held, read });
  const after: Card = verdict.ok ? club.held.map((v, i) => (verdict.write.includes(i) ? (sent.card[i] ?? null) : v)) : club.held;
  const stays = certificateSaid(sent, verdict.ok ? moves(after) : verdict.disputed);
  if (stays) return stays;
  if (!verdict.ok) return { ok: false, stored: [...club.held], words: sent.from ? MATCH_CHANGED_ELSEWHERE : sent.id === "m1:A" ? "This card was changed elsewhere." : "Two scores for one hole.", writeNo: row.writeNo, disputed: byNumber(verdict.disputed) };
  write(after, page, verdict.took);
  return { ok: true, stored: [...club.held], words: "", writeNo: row.writeNo, ...(verdict.notIn.length > 0 ? { notIn: byNumber(verdict.notIn) } : {}) };
}

/** The desk, once it has said yes to its question, or a file, gives a hole its score at the club: none of this page's, and a certificate comes off. */
export const theClubPuts = (hole: number, v: Card[number]) => write(club.held.map((was, i) => (i === hole - 1 ? v : was)), null, []);

/** A file gives a hole its score, or a match is worked again: the club's own write, stamped by the club's own function. */
export const theFileSays = (hole: number, v: Card[number]): void => {
  const after = club.held.map((was, i) => (i === hole - 1 ? v : was));
  const { sends, writeNo } = stampsOfTheClub({ writeNo: row.writeNo, sends: row.sends, before: club.held }, after, "holes");
  row.sends = readSends(sends, HOLES);
  row.writeNo += writeNo?.increment ?? 0;
  club.held = after;
};

/**
 * The same from BEFORE THE RELEASE of 27 Dec 2026: it did not say which write that was, so the figure changed and neither the card's number
 * nor the hole's own stamp did: only the figure itself shows that somebody has been there, and that is enough to ask.
 */
export const theFilePuts = (hole: number, v: Card[number]): void => {
  club.held = club.held.map((was, i) => (i === hole - 1 ? v : was));
};

/** The card as this page draws it, a hole picked up as a "P": some screens draw a pick-up's figure beside the mark, and some a blank. */
export const onTheScreen = (d: Door): Card => {
  const up = Object.values(drawn.pages)[0].pickedUp?.[d.id];
  return shown().map((v, i) => (up?.[i] ? "P" : v));
};

/**
 * THE MOMENT AFTER AN ANSWER HAS DRAWN SOMEBODY ELSE'S FIGURE (26 Dec 2026). Hole 3 is scored here, and while that save is on its way
 * somebody else gives hole 2, `had` until now, `theirs`. The answer to the save brings it. Not one millisecond has passed since it was
 * drawn, so nobody has read it. The card is then `third`, `theirs`, `three` and a blank. `comes`: how it reached the club.
 */
export const theirsIsDrawnOver = async (d: Door, had: Card[number], theirs: Card[number], comes: (hole: number, v: Card[number]) => void = theClubPuts): Promise<void> => {
  await open(d, [d.third, had, null, null]);
  await enter(3, d.three);
  const save = await nextOut();
  comes(2, theirs);
  await doing(save.answer);
  await wait(0);
  const card = [d.third, theirs, d.three, null];
  expect({ club: club.held, screen: onTheScreen(d) }, "CONTROL: theirs has come in, at the club and on the screen").toEqual({ club: card, screen: card });
};
/** The same, over a hole nobody had scored, with the other phone's score. */
export const theirsIsDrawn = (d: Door): Promise<void> => theirsIsDrawnOver(d, null, d.other);
/** The question's two rows, as they are drawn: whose each is, and its figures. */
export const twoFigures = (): string[] => phone.box.all().filter((x) => x.nodeName === "TR").map((x) => x.textContent.trim()).filter((row) => /^(Mine|Theirs)/.test(row));

/** Called after `aFreshPhoneForEachRow`: a club with nothing written, that reads the order of each save. */
export const aClubThatReadsTheOrder = () => {
  beforeEach(() => {
    row.writeNo = 7;
    row.sends = readSends("", HOLES);
    Object.assign(row, { status: "entered", signed: false, speaks: false, opens: "approval", staff: false });
    club.signs = certifiedAtTheClub;
    club.flags = flaggedAtTheClub;
    Object.assign(nines, { page: 1, club: 1 });
    posted.length = 0;
    club.send = (sent) => {
      club.carried.push(sent);
      posted.push({ order: sent.order, card: sent.card });
      let wrote = false;
      const take = () => {
        const said = judged(sent);
        wrote = said.ok;
        return { ...said, status: row.status };
      };
      return post<Said>(take, (words) => ({ ok: false, stored: null, words, ...(wrote ? { mayHold: true } : {}) }));
    };
  });
};

/** One match as its row holds it. */
export type MatchHeld = { holes: HoleResult[]; resultOnly: string; forfeitedBy: string };
/**
 * ONE MATCH AT THE CLUB THAT IS TAPPED HOLE BY HOLE AND ENTERED AS A FINAL RESULT, each save judged in its order: what `writeTappedHoles`
 * and `applyMatchResult` ask, over a row that is held here. A save that says no order is judged by the two rules that were there before.
 */
export function aMatchAtTheClub(total: number, first: MatchHeld) {
  let held = first;
  /** The mark as its column has it: a hole tapped over a result leaves it there, lapsed, though `held` says there is none. */
  let mark = first.resultOnly;
  let writeNo = 7;
  let sends: Sends = readSends("", total);
  const blank: HoleResult[] = new Array<HoleResult>(total).fill(null);
  const everyHole = blank.map((_, i) => i);
  const pageSaying = (order: SaveFrom | undefined): Page | null => {
    const from = cleanSaveFrom(order, total);
    return typeof from === "string" ? null : { key: `ann.${from.p}`, seen: from.seen, n: from.n };
  };
  const put = (next: MatchHeld, page: Page | null, took: readonly number[], whole: boolean) => {
    writeNo += 1;
    sends = sendsAfter({ sends, no: writeNo, before: held.holes, after: next.holes, page, took, whole });
    held = next;
    if (whole) mark = next.resultOnly;
  };
  /** A press that says what the match holds already is kept, and nothing else moves. */
  const keepThePress = (page: Page, took: readonly number[]) => {
    sends = sendsAfter({ sends, no: writeNo, before: held.holes, after: held.holes, page, took, whole: false });
  };
  return {
    held: () => held,
    writeNo: () => writeNo,
    /** Somebody else enters the match, or clears it: one press on the whole of it, and none of this page's. */
    somebodyElsePuts: (next: MatchHeld): void => put(next, null, [], true),
    concededBy: (side: string): void => {
      held = { ...held, forfeitedBy: side };
      writeNo += 1;
    },
    takesHoles: (sent: HoleResult[], read: HoleResult[], order: SaveFrom | undefined): { ok: boolean; error?: string; holes?: HoleResult[] } & OrderAnswer => {
      const page = pageSaying(order);
      const aResult = held.resultOnly !== "";
      const elsewhere = { ok: false, error: "This match was entered as a final result. Nothing was overwritten. Reload to see it.", writeNo };
      const asRead = held.holes.every((h, i) => h === (read[i] ?? null));
      if (page === null) {
        if (aResult && !asRead) return elsewhere;
        const old = writeWhatChanged<HoleResult>({ read, sent, stored: held.holes });
        if (!old.ok) return { ok: false, error: tapConflictWords(old.conflicts), holes: held.holes, writeNo };
        if (old.wrote.length > 0) put({ ...held, holes: old.card, resultOnly: "" }, null, [], false);
        return { ok: true, holes: held.holes, writeNo };
      }
      // No hole of a result was played, so its card is blank: for the page that entered it, and for one that has read it.
      const own = aResult && wholeIsOwn({ page, sends, stored: held.holes });
      const stored = aResult ? blank : held.holes;
      const verdict = judgeSave({ page: own ? { ...page, seen: writeNo } : page, writeNo, sends, sent, stored, read: aResult ? (own || asRead ? blank : null) : read });
      if (!verdict.ok) return aResult ? elsewhere : { ok: false, error: tapConflictWords(verdict.disputed.map((index) => ({ index }))), holes: held.holes, writeNo, disputed: byNumber(verdict.disputed) };
      const { write: wrote, took, notIn } = verdict;
      if (wrote.length > 0) put({ ...held, holes: stored.map((h, i) => (wrote.includes(i) ? (sent[i] ?? null) : h)), resultOnly: "" }, page, took, false);
      else if (!aResult && took.length > 0) keepThePress(page, took);
      return { ok: true, holes: held.holes, writeNo, ...(notIn.length > 0 ? { notIn: byNumber(notIn) } : {}) };
    },
    /** `nines`: as the save gave them, for the answer; null where the page asks for none. They are in `writing` too. */
    takesResult: (writing: { holes: HoleResult[]; resultOnly: string }, startedFrom: HoleResult[][], order: SaveFrom | undefined, unpressed?: boolean, nines: ResultOnly | null = null): ResultSaved => {
      const column = { holes: JSON.stringify(held.holes), resultOnly: mark };
      const over = resultOver({ row: column, total, writing, startedFrom, undoesConcession: held.forfeitedBy !== "", pressed: unpressed !== true });
      const page = pageSaying(order);
      const press = page === null ? null : pressOnTheWhole(page);
      const whole = page === null || press === null ? null : onEveryHole(page, press, total);
      if (whole !== null && press !== null) {
        const is = orderOfTheWhole({ page: whole, press, writeNo, sends, stored: held.holes, cards: [] });
        if (is === "older") {
          const notIn = everyHole.filter((i) => held.holes[i] !== writing.holes[i]);
          return { ok: true, writeNo, ...stoodInstead(column, total, notIn, writing), ...ninesOnIt(nines, column), ...(notIn.length > 0 ? { notIn: byNumber(notIn) } : {}) };
        }
        if (over === "already") keepThePress(whole, everyHole);
        // What the match may hold is asked before who wrote it since, as at the doors.
        else if (over === "write" && is === "since") return { ...changedSince(column, total), writeNo };
      }
      if (over === "already") return { ok: true, writeNo, ...ninesOnIt(nines, writing) };
      if (over !== "write") return { ...refusedOver(over), writeNo };
      const goesIn = asTheClubHadIt(column, writing, unpressed !== true);
      put({ ...goesIn, forfeitedBy: "" }, whole, whole === null ? [] : everyHole, true);
      return { ok: true, writeNo, ...ninesOnIt(nines, goesIn) };
    },
  };
}

/** A Final result as the club stores it, over a round of so many holes. */
export const resultWritten = (winner: "A" | "B" | "H", margin: string, total: number, nines: ResultOnly = NO_NINES): MatchHeld => {
  const holes = marginToHoles(winner, margin, total);
  return { holes, resultOnly: resultOnlyColumn(holes, nines), forfeitedBy: "" };
};
/** Score entry on that match as the club holds it now. */
const onThatMatch = (at: ReturnType<typeof aMatchAtTheClub>, scoreInput: "match-result" | "hole-results" | "gross-cards", asksNines = false) => {
  const none = [null, null, null, null];
  const entry: EntryMatch = {
    id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1", status: "pending",
    holes: at.held().holes, aStrokes: none, bStrokes: none, writeNo: at.writeNo(), ...(at.held().resultOnly ? { resultOnly: readResultOnly(at.held()) ?? NO_NINES } : {}), ...(asksNines ? { asksNines } : {}),
  };
  return <ScoreEntryClient pars={four.pars} strokeIndex={four.strokeIndex} matches={[entry]} format="Match Play" isStaff scoreInput={scoreInput} />;
};
/**
 * SCORE ENTRY ON ONE MATCH ENTERED AS A FINAL RESULT, AND THAT MATCH AT THE CLUB (25 Dec 2026). Every answer carries the match as it is
 * held, as `applyMatchResult` and `saveMatchHoles` do. Called in a row, after `aFreshPhoneForEachRow`. `asksNines`: a Nassau reads the match.
 */
export function aDeskWithAResult(at: ReturnType<typeof aMatchAtTheClub>, asksNines = false): Door {
  const none = [null, null, null, null];
  const match = () => ({ ...at.held(), holes: JSON.stringify(at.held().holes), absentSide: "", scoreStatus: "pending", kept: null, writeNo: at.writeNo() });
  club.result = (winner, margin, from, order, nines) =>
    post<unknown>(() => ({ ...at.takesResult(resultWritten(winner, margin, HOLES, nines ?? NO_NINES), from, order, false, nines), match: match() }), (error) => ({ ok: false, error }));
  club.send = (sent) =>
    post<Said>(() => {
      const read = sent.from?.find((card) => cardRevision(card) === cardRevision(at.held().holes)) ?? none;
      const res = at.takesHoles(sent.card as HoleResult[], read as HoleResult[], sent.order);
      return { ok: res.ok, stored: res.holes ?? null, words: res.error ?? "", ...ordered(res) };
    }, (words) => ({ ok: false, stored: null, words }));
  return { ...DESK_GRID, key: "desk result", name: "Score entry's Final result", screen: () => onThatMatch(at, "match-result", asksNines) };
}
/**
 * SCORE ENTRY ON THE SAME MATCH, WHERE ITS HOLES ARE TAPPED OR ITS STROKES TYPED (27 Dec 2026). Every answer, a refusal too, carries the match as it
 * is held, a Final result by its own column. A side's strokes are taken as they come: only what they do to the screen is asked here.
 * `keepsIt`: every answer says as well which Final result is kept beneath the tapped holes, as the club does while it is (`heldAs`).
 */
export function aDeskOnTheMatch(at: ReturnType<typeof aMatchAtTheClub>, scoreInput: "hole-results" | "gross-cards", keepsIt?: MatchHeld): Door {
  const beneath = keepsIt && { ...keepsIt, holes: JSON.stringify(keepsIt.holes) };
  club.send = (sent) =>
    post<Said>(() => {
      if (sent.id.includes(":")) return { ok: true, stored: [...sent.card], words: "", writeNo: at.writeNo() };
      const read = sent.from?.find((card) => cardRevision(card) === cardRevision(at.held().holes)) ?? [null, null, null, null];
      const res = at.takesHoles(sent.card as HoleResult[], read as HoleResult[], sent.order);
      return { ok: res.ok, stored: at.held().holes, resultOnly: at.held().resultOnly, ...(beneath && !at.held().resultOnly ? { beneath } : {}), words: res.ok ? "" : MATCH_CHANGED_ELSEWHERE, ...ordered(res), writeNo: at.writeNo() };
    }, (words) => ({ ok: false, stored: null, words }));
  return { ...DESK_GRID, key: "desk match", name: "Score entry on a match", screen: () => onThatMatch(at, scoreInput) };
}

export const sides = { sides: { ids: ["", ""] as [string, string], names: ["", ""] as [string, string] }, drawnAgain: false, kept: null };
/** `numbered`: the page was drawn with the club's number. One from before this was not. */
export const tapped = (numbered = true) => (
  <MatchKeeper {...sides}
    match={{ ...pair, holes: club.held as HoleResult[], ...(numbered ? { writeNo: row.writeNo } : {}) }} holes={HOLES} pars={four.pars} firstHole={nines.page} stageId="s1" saveResult={async () => ({ ok: true })}
    saveHoles={async (_id, card, read, _seen, _madeIn, order) => {
      const res = await club.send!({ card, read, id: "m1", order });
      const held = res.stored ? { holes: res.stored as HoleResult[] } : {};
      return res.ok ? { ok: true, ...held, ...ordered(res) } : { ok: false, error: res.words, ...held, ...ordered(res) };
    }}
  />
);
export const strokes = (sideBall: boolean, numbered = true, pickUps = sideBall) => (
  <MatchStrokeKeeper {...sides}
    {...four} yards={[]} firstHole={nines.page} stageId="s1" holderId="ann" holderName="Ann Zz"
    match={{ ...pair, holes: [null, null, null, null] }}
    card={{ strokes: club.held as CardCell[], pickUps, shots: [], sideBall, ...(numbered ? { writeNo: row.writeNo } : {}) }}
    save={async (_id, card, read, _seen, _madeIn, order) => {
      const res = await club.send!({ card: card as Card, read: read as Card, id: "ann", order });
      if (!res.stored) return { ok: false, error: res.words };
      const cells = res.stored as CardCell[];
      const stands = cells.map((v) => (typeof v === "number" ? v : null));
      return res.ok ? { ok: true, card: stands, cells, ...ordered(res) } : { ok: false, error: res.words, card: stands, theirs: cells, ...ordered(res) };
    }}
  />
);

/** A pick-up on a par 4 with no shot is recorded as a 6 (net double bogey), and its mark says that nobody holed out in it. */
const holed = (card: Card): KeptHole[] => card.map((v) => (v === "P" ? pickedUpAt(6) : v === null ? null : holedIn(v as number)));
/** What a page is drawn with of the certificate (`cardOpensAsDrawn`), and whether staff approve in this tournament. */
const ofTheCertificate = () => ({ staffApproves: row.opens === "approval", ...(stands() ? { certifiedOpens: row.opens } : {}) });
/** The signed-in player's own stroke card, `/me/card`, as its row stands: certified, where it is. */
export const myCard = (numbered = true, more: Partial<ComponentProps<typeof PlayerCard>> = {}) => (
  <PlayerCard
    {...four} firstHole={nines.page} stageId="s1" playerId="ann" playerName="Ann Zz" roundLabel="Round 1" yards={[]} shotsPerHole={[0, 0, 0, 0]} status={row.status}
    initialStrokes={holed(club.held)} initialRevision={cardRevision(club.held)} {...(numbered ? { initialWriteNo: row.writeNo } : {})} {...ofTheCertificate()} {...more}
  />
);
/** A partner's card kept on this phone. By round code its save is the page's own; signed in, `saveScorecard`. */
const savePartnerByCode: ComponentProps<typeof GroupScoring>["savePartner"] = async (_stage, id, card, _revision, read, order) => {
  const plain = (c: readonly KeptHole[]): Card => c.map((v) => (v === null ? null : Number(String(v).replace(/[^0-9]/g, ""))));
  const res = await club.send!({ card: plain(card), read: plain(read), id, order });
  if (!res.stored) throw new Error(res.words);
  const [stored, revision] = [holed(res.stored), cardRevision(res.stored)];
  return res.ok ? { ok: true, revision, stored, ...ordered(res) } : { ok: false, conflict: { revision, strokes: stored }, ...ordered(res) };
};
export const partnersCard = (savePartner: ComponentProps<typeof GroupScoring>["savePartner"], numbered = true, pointsTable: "standard" | null = null) => (
  <GroupScoring
    {...four} firstHole={nines.page} stageId="s1" yards={[]} me={{ id: "me", name: "Ann Zz" }} myStrokes={[null, null, null, null]} onSetMine={() => {}} mySeenOn={() => null}
    mySync={["sent", "sent", "sent", "sent"]} holding={() => false} savePartner={savePartner} pointsTable={pointsTable}
    partners={[{ id: "ben", name: "Ben Zz", strokes: holed(club.held), revision: cardRevision(club.held), ...(numbered ? { writeNo: row.writeNo } : {}) }]}
  />
);

/** Score entry's match, on the card its round is kept on. One row stands for the match and Ann's card, so one number is drawn with both. */
const atTheDesk = (keptBy: "hole-results" | "gross-cards", numbered: boolean, casual = false) => {
  const none = [null, null, null, null];
  const onStrokes = keptBy === "gross-cards";
  const match: EntryMatch = {
    id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1", status: "pending",
    holes: onStrokes ? none : (club.held as HoleResult[]), aStrokes: onStrokes ? (club.held as (number | null)[]) : none, bStrokes: none,
    ...(numbered ? { writeNo: row.writeNo, aWriteNo: row.writeNo, bWriteNo: row.writeNo } : {}),
  };
  return <ScoreEntryClient pars={four.pars} strokeIndex={four.strokeIndex} matches={[match]} format="Match Play" isStaff scoreInput={keptBy} casual={casual} />;
};
/** Who won each hole, tapped on the grid: its holes are read off its buttons (`onTheGrid`). */
export const DESK_IN_ORDER: Door = { ...DESK_GRID, screen: () => atTheDesk("hole-results", true) };
/** The same match in a casual round, one hole at a time. */
export const DESK_TAPPED_IN_ORDER: Door = { ...DESK_TAPPED, screen: () => atTheDesk("hole-results", true, true) };
/** Ann's strokes in the match. */
export const DESK_STROKES_IN_ORDER: Door = { ...MATCH_CARD, key: "desk strokes", name: "Score entry's stroke card in a match", id: "A", screen: () => atTheDesk("gross-cards", true) };
export const DESK_FROM_BEFORE: Door[] = [
  { ...DESK_IN_ORDER, screen: () => atTheDesk("hole-results", false) },
  { ...DESK_STROKES_IN_ORDER, screen: () => atTheDesk("gross-cards", false) },
];

/** Score entry's cards outside a match: a player's strokes and a side's card, each saving by itself (a casual round) and by its Save button. */
export const DESK_CARDS_IN_ORDER: Door[] = [
  { ...DESK_CASUAL, screen: () => deskStrokes(true, row.writeNo) },
  { ...DESK_SAVED, screen: () => deskStrokes(false, row.writeNo) },
  { ...DESK_SIDE, screen: () => sideEntry(true, row.writeNo) },
  { ...TEAM, screen: () => sideEntry(false, row.writeNo) },
];

export const TAPPED_IN_ORDER: Door = { ...TAPPED, screen: () => tapped() };
export const MATCH_CARD_IN_ORDER: Door = { ...MATCH_CARD, screen: () => strokes(false) };
export const SIDE_CARD_IN_ORDER: Door = { ...SIDE_CARD, screen: () => strokes(true) };
const roundCodeInOrder = (more: Partial<PlayProps> = {}) => byRoundCode({ cardWriteNo: row.writeNo, firstHole: nines.page, signed: row.status === "certified", flagged: row.status === "disputed", ...ofTheCertificate(), ...more });
export const ROUND_CODE_IN_ORDER: Door = { ...ROUND_CODE, screen: () => roundCodeInOrder() };
export const MY_CARD_IN_ORDER: Door = { ...MY_CARD, screen: () => myCard() };
/** The doors where a person is put two figures, and chooses. */
export const IN_ORDER = [TAPPED_IN_ORDER, MATCH_CARD_IN_ORDER, SIDE_CARD_IN_ORDER, ROUND_CODE_IN_ORDER, MY_CARD_IN_ORDER];
/** Somebody else's card: the club's figure is taken and said, and the marker presses again. */
export const PARTNERS_IN_ORDER: Door[] = [
  { ...PARTNER, screen: () => partnersCard(savePartnerByCode) },
  { ...PARTNER_SIGNED_IN, screen: () => partnersCard(undefined) },
];
const TOLD_THE_NUMBER: Door[] = [...IN_ORDER, ...PARTNERS_IN_ORDER, ...DESK_CARDS_IN_ORDER, DESK_IN_ORDER, DESK_TAPPED_IN_ORDER];
/** This door on a page that was told the club's number, and so says its order. For the rows written ahead of it (`parked-rows.ts`). */
export const sayingItsOrder = (d: Door): Door => {
  const told = TOLD_THE_NUMBER.find((one) => one.key === d.key);
  if (told === undefined) throw new Error(`No page of "${d.name}" is told the club's number.`);
  return told;
};
/** The same doors on a page drawn before the club said its number. */
export const FROM_BEFORE: Door[] = [
  { ...TAPPED, screen: () => tapped(false) },
  { ...MATCH_CARD, screen: () => strokes(false, false) },
  { ...SIDE_CARD, screen: () => strokes(true, false) },
  { ...ROUND_CODE, screen: () => byRoundCode({ signed: row.status === "certified", ...ofTheCertificate() }) },
  { ...MY_CARD, screen: () => myCard(false) },
  { ...PARTNER, screen: () => partnersCard(savePartnerByCode, false) },
  { ...PARTNER_SIGNED_IN, screen: () => partnersCard(undefined, false) },
];

/**
 * THE SAME CARDS WHERE A BALL CAN BE PICKED UP: a Stableford round, or a ball of a side in a match. The mark goes with the figure
 * (`club.marks`), and is a "P" at the club. Called after `aClubThatReadsTheOrder`, for the rows that press "Picked up".
 */
export const theClubKeepsMarks = (): void => {
  beforeEach(() => {
    club.marks = true;
  });
};
const STABLEFORD = "Stableford";
export const PICKED_UP_ON_A_PHONE: Record<"own" | "code" | "partner" | "side", Door> = {
  own: { ...MY_CARD, screen: () => myCard(true, { pointsTable: "standard" }) },
  code: { ...ROUND_CODE, screen: () => roundCodeInOrder({ card: holed(club.held), scoringBasis: "stableford", roundFormat: STABLEFORD }) },
  partner: { ...PARTNER_SIGNED_IN, screen: () => partnersCard(undefined, true, "standard") },
  side: SIDE_CARD_IN_ORDER,
};
/** Her own ball on the card of the group she keeps, Ben's beside it: each page as it hands that card to `GroupScoring`. */
const besideBen = () => [{ id: "ben", name: "Ben Zz", strokes: [null, null, null, null], revision: cardRevision([null, null, null, null]), writeNo: 1 }];
const sheKeepsIt = { group: "Group 1", me: "ann", keeperId: "ann", keeperName: "Ann Zz", epoch: 1, members: [], cards: {} } as unknown as PlayProps["group"];
export const HER_OWN_IN_A_GROUP: Door[] = [
  { ...MY_CARD, name: "signed in", screen: () => myCard(true, { pointsTable: "standard", partners: besideBen() }) },
  {
    ...ROUND_CODE, id: "ann", name: "by round code",
    screen: () => {
      club.part = (given) => (given.part === "keep" ? <PlayGroupPart {...(given as ComponentProps<typeof PlayGroupPart>)} /> : null);
      return roundCodeInOrder({ card: holed(club.held), scoringBasis: "stableford", roundFormat: STABLEFORD, group: sheKeepsIt, partners: besideBen() });
    },
  },
];
/** Ann's ball at the desk, on a side's card that takes a pick-up: its cell is a "P", and it has no figure. */
const teamWithPickUps = () => (
  <TeamEntryClient
    {...({
      ...four, casual: true, pickUp: true, stageId: "s1", round: "R1", note: "",
      teams: [{
        teamId: "ta", teamName: "Ann & Bea", matchId: "", opponentName: "", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0,
        cards: [{ playerId: "ann", playerName: "Ann Zz", handicap: 0, strokes: club.held.map((v) => (typeof v === "number" ? v : null)), pickedUp: club.held.map((v) => v === "P"), writeNo: row.writeNo }],
      }],
    } as unknown as Parameters<typeof TeamEntryClient>[0])}
  />
);
export const PICKED_UP_AT_THE_DESK: Record<"strokes" | "team", Door> = {
  strokes: { ...DESK_CASUAL, screen: () => deskStrokes(true, row.writeNo, { scoringBasis: "stableford", format: STABLEFORD, cardsByPlayer: { ann: holed(club.held) } }) },
  team: { ...DESK_SIDE, screen: teamWithPickUps },
};

/**
 * THE REAL CARDS, DRAWN AND PRESSED BY THEIR BUTTONS. Everywhere else what a card was given is kept and nothing is drawn; a switch (who won
 * the hole, Picked up) and whether the card moves on are the card's own work, so those rows need its buttons.
 */
export const theRealCards = (): void => {
  let real: typeof drawn.draws = null;
  // Before the clock is a stand-in: a file is being read.
  beforeAll(async () => {
    const { HoleByHoleCard } = await vi.importActual<typeof import("@/components/HoleByHoleCard")>("@/components/HoleByHoleCard");
    const { HoleResultCard } = await vi.importActual<typeof import("@/components/HoleResultCard")>("@/components/HoleResultCard");
    real = {
      HoleByHoleCard: (p: Drawn) => createElement(HoleByHoleCard, p as unknown as ComponentProps<typeof HoleByHoleCard>),
      HoleResultCard: (p: Drawn) => createElement(HoleResultCard, p as unknown as ComponentProps<typeof HoleResultCard>),
    };
  });
  beforeEach(() => {
    drawn.draws = real;
  });
};
const called = (x: (typeof phone.box)["childNodes"][number]): string => x.getAttribute("aria-label") ?? x.textContent;
const strip = () => phone.box.all().filter((x) => x.nodeName === "BUTTON" && x.props.className === "hole-nav-btn");
/** The hole the card is on, by its number. */
export const holeOnTheCard = (): number => strip().findIndex((x) => x.getAttribute("aria-current") === "true") + 1;
/** The card is turned to that hole by its number in the strip, which gives no score. `who`: whose score the pad then takes, on a card of several. */
export const turnTo = async (hole: number, who?: string): Promise<void> => {
  expect(strip().length, "CONTROL: the real card is drawn, a number for each hole").toBe(HOLES);
  phone.press(strip()[hole - 1]);
  await wait(0);
  if (who !== undefined) phone.press(phone.button(new RegExp(`^${who}, hole ${hole}\\b`)));
  await wait(0);
  expect(holeOnTheCard()).toBe(hole);
};
/** Whose score the pad takes, and on which hole: what a press moves on from. */
export const place = (): string => `${holeOnTheCard()} ${phone.box.all().filter((x) => x.props.className === "sc-tile" && x.getAttribute("aria-current") === "true").map((x) => called(x).split(",")[0]).join()}`;
/** "Picked up", on the hole the card is on. */
export const pressPickedUp = async (hole: number): Promise<void> => {
  phone.press(phone.button(new RegExp(` picked up on hole ${hole}$`)));
  await wait(0);
};
/** Who won the hole the card is on: the answer's own button. */
export const pressWho = async (v: "A" | "H" | "B"): Promise<void> => {
  const [button, second] = phone.box.all().filter((x) => x.nodeName === "BUTTON" && x.props["data-result"] === v);
  expect([!!button, !!second], "CONTROL: one button for that answer").toEqual([true, false]);
  phone.press(button);
  await wait(0);
};
