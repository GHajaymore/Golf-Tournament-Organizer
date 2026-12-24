import { beforeEach } from "vitest";
// First, before any screen: its stand-ins are what the screens below are built on.
import { club, MATCH_CARD, pair, post, SIDE_CARD, TAPPED, type Card, type Door, type Said, type Sent } from "./lost-score-doors";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { cardConflictWords, tapConflictWords, writeWhatChanged, type CardCell, type HoleConflict } from "@/lib/domain/card-write";
import { cleanSaveFrom, judgeSave, ordered, readSends, sendsAfter, type Page, type SaveFrom, type Sends } from "@/lib/domain/save-order";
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
export const row = { writeNo: 0, sends: readSends("", HOLES) as Sends };
/** Every order exactly as it was posted, whatever the club made of it. */
export const posted: { order: SaveFrom | undefined; card: Card }[] = [];

/** One write to the row, by whoever: the number moves on where a hole changed. */
function write(after: Card, page: Page | null, took: readonly number[]) {
  const before = club.held;
  const moved = after.some((v, i) => v !== (before[i] ?? null));
  row.sends = sendsAfter({ sends: row.sends, no: row.writeNo + 1, before, after, page, took, whole: false });
  if (moved) row.writeNo += 1;
  club.held = [...after];
}

/** What the club makes of one save. */
export function judged(sent: Sent): Said {
  const read = sent.read ?? [];
  const from = cleanSaveFrom(sent.order, HOLES);
  if (typeof from === "string") {
    const verdict = writeWhatChanged<Card[number]>({ read, sent: sent.card, stored: club.held });
    if (!verdict.ok) {
      const tapped = verdict.conflicts.some((c) => typeof c.mine === "string" || typeof c.theirs === "string");
      return { ok: false, stored: [...club.held], words: tapped ? tapConflictWords(verdict.conflicts) : cardConflictWords(verdict.conflicts as HoleConflict[]), writeNo: row.writeNo };
    }
    write(verdict.card, null, []);
    return { ok: true, stored: [...club.held], words: "", writeNo: row.writeNo };
  }
  const page: Page = { key: `ann.${from.p}`, seen: from.seen, n: from.n };
  const verdict = judgeSave({ page, writeNo: row.writeNo, sends: row.sends, sent: sent.card, stored: club.held, read });
  if (!verdict.ok) return { ok: false, stored: [...club.held], words: "Two scores for one hole.", writeNo: row.writeNo, disputed: verdict.disputed.map((i) => i + 1) };
  write(club.held.map((v, i) => (verdict.write.includes(i) ? (sent.card[i] ?? null) : v)), page, verdict.took);
  return { ok: true, stored: [...club.held], words: "", writeNo: row.writeNo, ...(verdict.notIn.length > 0 ? { notIn: verdict.notIn.map((i) => i + 1) } : {}) };
}

/** Somebody else, or a file, gives a hole its score at the club: a write like any other, and none of this page's. */
export const theClubPuts = (hole: number, v: Card[number]) => write(club.held.map((was, i) => (i === hole - 1 ? v : was)), null, []);

/** Called after `aFreshPhoneForEachRow`: a club with nothing written, that reads the order of each save. */
export const aClubThatReadsTheOrder = () => {
  beforeEach(() => {
    row.writeNo = 7;
    row.sends = readSends("", HOLES);
    posted.length = 0;
    club.send = (sent) => {
      club.carried.push(sent);
      posted.push({ order: sent.order, card: sent.card });
      let wrote = false;
      const take = () => {
        const said = judged(sent);
        wrote = said.ok;
        return said;
      };
      return post<Said>(take, (words) => ({ ok: false, stored: null, words, ...(wrote ? { mayHold: true } : {}) }));
    };
  });
};

export const sides = { sides: { ids: ["", ""] as [string, string], names: ["", ""] as [string, string] }, drawnAgain: false, kept: null };
/** `numbered`: the page was drawn with the club's number. One from before this was not. */
export const tapped = (numbered = true) => (
  <MatchKeeper {...sides}
    match={{ ...pair, holes: club.held as HoleResult[], ...(numbered ? { writeNo: row.writeNo } : {}) }} holes={HOLES} pars={four.pars} stageId="s1" saveResult={async () => ({ ok: true })}
    saveHoles={async (_id, card, read, _seen, _madeIn, order) => {
      const res = await club.send!({ card, read, id: "m1", order });
      const held = res.stored ? { holes: res.stored as HoleResult[] } : {};
      return res.ok ? { ok: true, ...held, ...ordered(res) } : { ok: false, error: res.words, ...held, ...ordered(res) };
    }}
  />
);
export const strokes = (sideBall: boolean, numbered = true) => (
  <MatchStrokeKeeper {...sides}
    {...four} yards={[]} firstHole={1} stageId="s1" holderId="ann" holderName="Ann Zz"
    match={{ ...pair, holes: [null, null, null, null] }}
    card={{ strokes: club.held as CardCell[], pickUps: sideBall, shots: [], sideBall, ...(numbered ? { writeNo: row.writeNo } : {}) }}
    save={async (_id, card, read, _seen, _madeIn, order) => {
      const res = await club.send!({ card: card as Card, read: read as Card, id: "ann", order });
      if (!res.stored) return { ok: false, error: res.words };
      const cells = res.stored as CardCell[];
      const stands = cells.map((v) => (typeof v === "number" ? v : null));
      return res.ok ? { ok: true, card: stands, cells, ...ordered(res) } : { ok: false, error: res.words, card: stands, theirs: cells, ...ordered(res) };
    }}
  />
);

export const TAPPED_IN_ORDER: Door = { ...TAPPED, screen: () => tapped() };
export const MATCH_CARD_IN_ORDER: Door = { ...MATCH_CARD, screen: () => strokes(false) };
export const SIDE_CARD_IN_ORDER: Door = { ...SIDE_CARD, screen: () => strokes(true) };
export const IN_ORDER = [TAPPED_IN_ORDER, MATCH_CARD_IN_ORDER, SIDE_CARD_IN_ORDER];
/** The same doors on a page drawn before the club said its number. */
export const FROM_BEFORE: Door[] = [
  { ...TAPPED, screen: () => tapped(false) },
  { ...MATCH_CARD, screen: () => strokes(false, false) },
  { ...SIDE_CARD, screen: () => strokes(true, false) },
];
