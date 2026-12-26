import { sameHole, type AnyHole } from "@/lib/domain/card-write";
import type { KeptCell } from "@/lib/domain/kept-typing";
import { refusedOnPurpose } from "@/lib/domain/score-refusal";

/**
 * WHAT A SCORE CARD KNOWS THE CLUB HAS (19 Dec 2026): the one rule for every card that sends scores.
 *
 * Each card compared a figure with what the club last SAID. So a 5 that was stored with its answer lost, and the 4 then put
 * back, read as nothing to send: the card showed 4, the club kept 5, and nobody was told. It was cured on one screen and left
 * on four, because each had a comparison of its own. A card now says only what happened to it:
 *
 *   clubHolds     the card as it was first drawn, before anything was sent
 *   cardSent      a save goes. From here until it is answered the club may hold it
 *   cardAnswered  taken (the card it read back), refused (nothing was written), or lost (it may hold it still). An answer that
 *                 was not ok is one of the last two, and the server says which (`notOkAnswer`)
 *   clubNow       the club's card is known again: beside a refusal, read back, or the one a person chose
 *
 * and asks `cardToSend` what is waiting and what a save names as read. A hole the club may have changed is always waiting,
 * so it is always sent, and the screen never calls it saved. One the club says somebody else changed is put to the person.
 *
 * THE MEMORY IS BY HOLE, AND ONLY OF THE HOLES A SAVE CHANGED (20 Dec 2026). It was whole cards. A lost card said "blank" for
 * the 9th, which it had never touched; another phone's 3 came in there, and taking that off again read as putting back the
 * lost card's blank. And it was cut at 24 cards, so after 25 tries with no signal the one value that mattered was forgotten.
 */

/**
 * A HOLE SET ASIDE (QA's rulings U1 to U6, 20 Dec 2026). The page was opened again and put the club's score on the card where this
 * phone had another, or had cleared the hole. Nobody pressed it there, so what the card shows is nobody's word: it is never sent by
 * itself, and it is named until somebody presses the hole or the club is heard on it. Unmarked, the 4 the page had drawn looked
 * like a 4 the scorer had put back, and went over the 6 they had really entered.
 *
 *   1  this phone changed the hole: what it may have sent is remembered, and counts again as soon as the hole is pressed
 *   2  it was the club that changed the hole: the score is there to be named, and was never sent from here
 *
 * The mark is on every value of the hole, so whoever reads one sees it.
 */
export type Aside = 1 | 2;

/** A value sent for one hole and not answered for. `first` and `last` are the numbers of the saves that carried it. */
export interface UnheardValue<C extends KeptCell> {
  readonly v: C | null;
  readonly first: number;
  readonly last: number;
  readonly aside?: Aside;
}

/** By hole, each value the club may hold there, the latest sent last. A hole no unheard save changed has no entry. */
export type Unheard<C extends KeptCell> = ReadonlyMap<number, readonly UnheardValue<C>[]>;

export interface ClubCard<C extends KeptCell> {
  /** The card as the club last said it held it. */
  readonly read: readonly (C | null)[];
  readonly unheard: Unheard<C>;
}

/** What a save came to. */
export type CardAnswer<C extends KeptCell> = { is: "taken"; stored: readonly (C | null)[] } | { is: "refused" } | { is: "lost" };

/** A first draw, and nothing else: it knows of no save. Where one may be out, the club's card is `clubNow`. */
export const clubHolds = <C extends KeptCell>(read: readonly (C | null)[]): ClubCard<C> => ({ read, unheard: new Map() });

/**
 * The club's card, read again or chosen by a person. What was sent and never answered STAYS in doubt: choosing a card does not
 * stop an older save that is still on its way, and forgetting it there left the club on a score the phone had taken back.
 */
export const clubNow = <C extends KeptCell>(club: ClubCard<C>, read: readonly (C | null)[]): ClubCard<C> => ({ read, unheard: club.unheard });

/** Is this hole set aside? */
export const isAside = <C extends KeptCell>(unheard: Unheard<C>, hole: number): boolean => (unheard.get(hole) ?? []).some((e) => e.aside !== undefined);

/** Is this one of the values remembered for the hole, set aside or not? */
const remembered = <C extends KeptCell>(unheard: Unheard<C>, hole: number, held: AnyHole | undefined): boolean => (unheard.get(hole) ?? []).some((e) => sameHole(e.v, held));

/**
 * Does the club hold, on this hole, a value this phone sent there and was never answered about? Never on a hole set aside: the
 * card shows the club's own score there, and to go over what the club has now is for the person to say.
 */
const mayBeOurs = <C extends KeptCell>(unheard: Unheard<C>, hole: number, held: AnyHole | undefined): boolean =>
  !isAside<C>(unheard, hole) && remembered<C>(unheard, hole, held);

/** Somebody else's, for certain (QA's ruling, 20 Dec 2026): not what the club last said, and not the card this screen had read. */
const somebodyElses = <C extends KeptCell>(card: readonly (C | null)[], base: readonly (C | null)[], said: readonly (C | null | undefined)[], hole: number): boolean =>
  said[hole] !== undefined && !sameHole(card[hole], said[hole]) && !sameHole(card[hole], base[hole]);

/**
 * `clubNow`, where the person has the club's card in front of them: chosen, or agreed with. A hole SOMEBODY ELSE has scored since
 * is out of doubt: putting this phone's own old score back there would write over the one just chosen. On every other hole the
 * older save can land, and stays in doubt.
 *
 * Somebody else's, for certain, is a score that differs from three things (QA's ruling, 20 Dec 2026): `base`, the card this screen
 * had read; everything remembered as sent from here; and `said`, what the club had last really SAID before this answer. An older
 * save names the score it replaced, and the club takes it only where it still holds that one.
 *
 * `said` is not `base`. A card found on the phone is read as blank where nobody can vouch for it, or as the score in doubt, so a 4
 * that had been at the club all along looked like somebody else's: the 5 still on its way was forgotten, and landed under a
 * screen saying 4, "Sent". A hole the club was never heard on is `undefined` there, and keeps its memory.
 *
 * A hole SET ASIDE is done with either way (U3): the club is heard holding the score this phone remembers, or somebody else's.
 *
 * NOT SEEN FROM HERE: a club that goes back to the very score an older save replaced. The club sees it, by the order the save says
 * (`domain/save-order.ts`, 24 Dec 2026); a save that says none, as a copy Score entry kept of a match, can then still land.
 */
export function clubAgreed<C extends KeptCell>(
  club: ClubCard<C>,
  card: readonly (C | null)[],
  base: readonly (C | null)[],
  said: readonly (C | null | undefined)[],
): ClubCard<C> {
  const moved = (hole: number) => somebodyElses<C>(card, base, said, hole);
  const ours = (hole: number) => remembered<C>(club.unheard, hole, card[hole]);
  const answered = (hole: number) => (isAside<C>(club.unheard, hole) ? ours(hole) || moved(hole) : moved(hole) && !ours(hole));
  return { read: card, unheard: new Map([...club.unheard].filter(([hole]) => !answered(hole))) };
}

/**
 * THE CLUB'S FIGURE IS CHOSEN OVER THIS PHONE'S OWN ("Use theirs", 26 Dec 2026). What this phone had there may be at the club, or still
 * on its way: a 6 sent and never answered for landed after the club's 4 was chosen, and the card said 4 and "Sent" with a 6 at the
 * club. So the choice is a press like any other (`goes`, for the page to number), and the hole is in doubt until it is answered for.
 *
 * `mine` is the card on the screen as the person chose, `theirs` the one that takes its place; `base` and `said` are `clubAgreed`'s. Not
 * where the club's figure is somebody else's for certain: the club refuses the older save there, so nothing more need go. Nor on a
 * hole set aside.
 *
 * Remembered as sent before anything this page sends, whether it was remembered already or not, and in its own place: a refusal of the
 * save that carried it answers for nothing, and a save the club takes answers for it. A 7 was sent, the club's 4 chosen before its answer,
 * and the 7 refused: the hole was then in no doubt, the choice was never sent, and a 6 from before them both landed under the 4.
 */
export function clubsChosen<C extends KeptCell>(
  club: ClubCard<C>,
  chosen: { holes: readonly number[]; mine: readonly (C | null)[]; theirs: readonly (C | null)[]; base: readonly (C | null)[]; said: readonly (C | null | undefined)[] },
): { goes: number[]; unheard: Unheard<C> } {
  const { holes, mine, theirs, base, said } = chosen;
  const goes = holes.filter((hole) => !sameHole(mine[hole], theirs[hole]) && !isAside<C>(club.unheard, hole) && !somebodyElses<C>(theirs, base, said, hole));
  const unheard = new Map(club.unheard);
  for (const hole of goes) {
    const v = mine[hole] ?? null;
    const before = unheard.get(hole) ?? [];
    const there = before.some((e) => sameHole(e.v, v));
    unheard.set(hole, there ? before.map((e) => (sameHole(e.v, v) ? { v: e.v, first: 0, last: e.last } : e)) : [...before, { v, first: 0, last: 0 }]);
  }
  return { goes, unheard };
}

/**
 * Save `n` goes: `sent`, against the `read` that really goes with it. The club writes only the holes where the two differ, so
 * only those may change. A value sent again moves to the end, however often: none is forgotten for being old.
 */
export function cardSent<C extends KeptCell>(club: ClubCard<C>, save: { sent: readonly (C | null)[]; read: readonly (C | null)[]; n: number }): ClubCard<C> {
  const { sent, read, n } = save;
  const unheard = new Map(club.unheard);
  for (const hole of notAtTheClub<C | null>(sent, read)) {
    const v = sent[hole] ?? null;
    const before = unheard.get(hole) ?? [];
    const same = before.find((e) => sameHole(e.v, v));
    unheard.set(hole, [...before.filter((e) => e !== same), { v, first: Math.min(same?.first ?? n, n), last: Math.max(same?.last ?? n, n) }]);
  }
  return { read: club.read, unheard };
}

/** The memory without the values `gone` says are answered for. */
function without<C extends KeptCell>(unheard: Unheard<C>, gone: (e: UnheardValue<C>) => boolean): Unheard<C> {
  return new Map([...unheard].map(([hole, values]) => [hole, values.filter((e) => !gone(e))] as const).filter(([, values]) => values.length > 0));
}

/**
 * Taken, save `n` answers for every save before it too. Refused, only a value that save ALONE carried is known not to be at the
 * club: the same value in an older save that was never answered may be. Lost, nothing is known.
 *
 * A hole SET ASIDE was no part of the save, so a taken one says nothing of it (U5): unless the row it read back holds the score
 * this phone remembers there. That one had landed, and there is nothing left to name.
 */
export function cardAnswered<C extends KeptCell>(club: ClubCard<C>, n: number, answer: CardAnswer<C>): ClubCard<C> {
  if (answer.is === "lost") return club;
  if (answer.is === "refused") return { read: club.read, unheard: without(club.unheard, (e) => e.first === n && e.last === n) };
  const { stored } = answer;
  const landed = (hole: number) => hole < stored.length && remembered<C>(club.unheard, hole, stored[hole]);
  const left = without(club.unheard, (e) => e.aside === undefined && e.last <= n);
  return { read: stored, unheard: new Map([...left].filter(([hole]) => !isAside<C>(left, hole) || !landed(hole))) };
}

/**
 * THE PAGE IS OPENED AGAIN: which holes are set aside, and what is remembered of each. The one place a hole is marked.
 *
 * `drawn` is the club's card on the page, `shown` the card put on the screen. `kept` is the copy found on the phone and `had` the
 * club's card when it was made ([] where it does not say); no copy, `kept` is null. `asked`: the holes the player is being asked
 * about, which stay as they are until the answer.
 *
 * Set aside is a hole where the screen does not show what this phone had: another score is drawn in its place, or it was cleared
 * here and is not blank at the club. A copy that does not say what the club had says nothing with a blank. A hole the copy has as
 * the card shows it is never set aside: the person put it there, and it goes. On a card that is SIGNED, from a page that says no
 * order, nothing goes by itself (`signed`), so such a hole is settled, and what was sent there is forgotten, as signing it here
 * would. Where the presses are numbered it goes on a signed card too: the same figures leave the signature as it is, and a 5 this
 * phone sent before its 4 is then an old press, however late it lands (26 Dec 2026). With no copy, every hole remembered is
 * set aside (U4): there is nothing to say who put the score on the card. Drawn holding what this phone remembers, a hole was heard
 * of, and is forgotten.
 *
 * The copy's score joins the memory only where the hole is set aside, and is put last, because the last is the one named (U6).
 */
export function reopened<C extends KeptCell>(
  unheard: Unheard<C>,
  page: {
    kept: readonly (C | null)[] | null;
    had: readonly (C | null)[];
    drawn: readonly (C | null)[];
    shown: readonly (C | null)[];
    asked: readonly number[];
    signed: boolean;
  },
): Unheard<C> {
  const { kept, had, drawn, shown, asked, signed } = page;
  const now = new Map(unheard);
  drawn.forEach((club, hole) => {
    if (asked.includes(hole)) return;
    const values = unheard.get(hole) ?? [];
    if (kept === null || isAside<C>(unheard, hole)) {
      if (remembered<C>(unheard, hole, club)) now.delete(hole);
      else if (values.length > 0 && !isAside<C>(unheard, hole)) now.set(hole, values.map((e) => ({ ...e, aside: 1 as const })));
      return;
    }
    const mine = kept[hole] ?? null;
    const was = had[hole] ?? null;
    const clearedHere = mine === null && was !== null;
    if (sameHole(mine, club)) {
      if (signed || clearedHere || values.every((e) => sameHole(e.v, club))) now.delete(hole);
      return;
    }
    if (sameHole(shown[hole], mine) || (mine === null && !clearedHere && values.length === 0)) return;
    const changedHere = had[hole] === undefined || !sameHole(mine, was) || values.length > 0;
    const others = values.filter((e) => !sameHole(e.v, club) && !sameHole(e.v, mine));
    now.set(hole, [...others, { v: mine, first: 0, last: 0 }].map((e) => ({ ...e, aside: changedHere ? (1 as const) : (2 as const) })));
  });
  return now;
}

/**
 * SOMEBODY PRESSED THE HOLE, the figure it already showed included: it is theirs again, and goes. What this phone may have sent
 * counts as unheard from here on, so the press is sent naming it. `next` is the number of the next save: one that is out already
 * was made before the press and cannot answer for the hole.
 */
export function pressedOn<C extends KeptCell>(unheard: Unheard<C>, hole: number, next: number): Unheard<C> {
  if (!isAside<C>(unheard, hole)) return unheard;
  const now = new Map(unheard);
  const sent = (unheard.get(hole) ?? []).filter((e) => e.aside !== 2).map(({ v }) => ({ v, first: 0, last: next }));
  if (sent.length > 0) now.set(hole, sent);
  else now.delete(hole);
  return now;
}

/** Each hole set aside, with the score to name it by: the last one, or null for a hole cleared here. In the order of the card. */
export type AsideHole<C extends KeptCell> = readonly [hole: number, v: C | null];
export const asideHoles = <C extends KeptCell>(unheard: Unheard<C>): AsideHole<C>[] =>
  [...unheard]
    .filter(([hole]) => isAside<C>(unheard, hole))
    .map(([hole, values]): AsideHole<C> => [hole, values[values.length - 1].v])
    .sort(([a], [b]) => a - b);

/** The card is signed: the player has said these scores are right, so what was set aside is done with (U3). */
export const asideForgotten = <C extends KeptCell>(unheard: Unheard<C>): Unheard<C> => new Map([...unheard].filter(([hole]) => !isAside<C>(unheard, hole)));
/** On a signed card the player took the club's score on these holes: what this phone sent there is done with. */
export const forgottenOn = <C extends KeptCell>(unheard: Unheard<C>, holes: readonly number[]): Unheard<C> => new Map([...unheard].filter(([hole]) => !holes.includes(hole)));
/** Nothing is waiting: what is remembered says what the card says. Only the holes set aside are still to be named. */
export const onlyAside = <C extends KeptCell>(unheard: Unheard<C>): Unheard<C> => new Map([...unheard].filter(([hole]) => isAside<C>(unheard, hole)));

/**
 * R2b, A HOLE PUT BACK AFTER TWO UNHEARD SAVES (QA's ruling, 20 Dec 2026): what the question's `base` is, once the club has refused
 * a save with its card. The club said 4; a 5 landed and was not heard of, a 6 never arrived, and the 4 was put back. The save
 * named the 6, the latest. The club answers "5": this phone's own, so nobody else is being written over. That hole counts as read at
 * the 5, which keeps the 4 on the screen, asks nothing about it, and sends it once more naming the 5.
 *
 * Only where the hole was PUT BACK, to what the club had last said (`club`, as it was BEFORE this refusal), where the screen still
 * shows it, and where the club's value is one this phone remembers sending there. A hole given a NEW score is asked about: the
 * other phone may have entered the 5. It cannot happen twice: after the refusal the hole differs from the club's last word.
 * Never asked over a Final result, which is not hole scores.
 *
 * NOT SEEN FROM HERE (row R7): somebody else who entered that same 5 cannot be told from this phone's own save. The club can, by the
 * order the save says (`domain/save-order.ts`, 24 Dec 2026), and asks; from a save that says none the 4 goes over it unasked.
 */
export function readWherePutBack<C extends KeptCell>(
  club: ClubCard<C>,
  save: { sent: readonly (C | null)[]; shown: readonly (C | null)[]; base: readonly (C | null)[]; stored: readonly (C | null)[] },
): (C | null)[] {
  const { sent, shown, base, stored } = save;
  return base.map((was, hole) => {
    const putBack = sameHole(sent[hole], club.read[hole]) && sameHole(shown[hole], sent[hole]);
    const ours = mayBeOurs<C>(club.unheard, hole, stored[hole]);
    return putBack && ours ? (stored[hole] ?? null) : was;
  });
}

/**
 * The same, on a card found on the phone when the page is opened again: `kept` was put back to `club.read`, what the club had
 * said when the copy was made, and the club now holds a score this phone sent there and never heard about. Nobody else is
 * being written over, so nobody is asked: the kept score goes.
 */
export const keptOverOurOwn = <C extends KeptCell>(club: ClubCard<C>, kept: readonly (C | null)[], held: readonly (C | null)[], hole: number): boolean =>
  club.read[hole] !== undefined && sameHole(kept[hole], club.read[hole]) && mayBeOurs<C>(club.unheard, hole, held[hole]);

/**
 * The same rule for a match card found on the phone, whose copy says what it had read and not what the club had said. Its read is
 * one of this phone's own unheard scores only where the hole was put back over it (`readInDoubt`). So where the club is drawn
 * holding another of them, that one has been read: the hole goes over it, and nobody is asked. A NEW score keeps its read.
 */
export const readWhenReopened = <C extends KeptCell>(unheard: Unheard<C>, read: readonly (C | null)[], drawn: readonly (C | null)[]): (C | null)[] =>
  read.map((was, hole) => (mayBeOurs<C>(unheard, hole, was) && mayBeOurs<C>(unheard, hole, drawn[hole]) ? (drawn[hole] ?? null) : was));

/** Thrown on by a sender whose save the club may hold, where a newer one was answered first: it may have reached the club last (`heardLate`). */
export class TakenLate extends Error {}

/**
 * AN ANSWER HEARD AFTER A NEWER SAVE'S WAS (R5 as QA amended it, 20 Dec 2026): the one rule, for every card that sends. It moves
 * nothing on the screen, in what was read, or in the status. But the save may have reached the club last, so what it changed is
 * in doubt once more, and the newest card goes again where a hole now waits. That is so where the club TOOK it, and as much
 * where the club may hold it: an answer of "may hold", or none. Null: it was refused, so nothing was written and nothing is done.
 */
export const heardLate = <C extends KeptCell>(
  club: ClubCard<C>,
  save: { sent: readonly (C | null)[]; read: readonly (C | null)[]; n: number },
  answer: { is: CardAnswer<C>["is"] },
): ClubCard<C> | null => (answer.is === "refused" ? null : cardSent<C>(club, save));

/** A save answered "not ok": nothing was written; or the club may hold it, where the server says it failed once the card was in (`notTaken`). */
export const notOkAnswer = (res: { mayHold?: boolean }): { is: "refused" } | { is: "lost" } => ({ is: res.mayHold === true ? "lost" : "refused" });

/** A save that threw: refused in words, nothing was written; anything else is an answer that never came. */
export const thrownAnswer = (e: unknown): { is: "refused" } | { is: "lost" } => ({ is: refusedOnPurpose(e) ? "refused" : "lost" });

/**
 * THIS CARD AGAINST THE CLUB'S: what a save names as read, and the holes waiting to go. Both come from here and from the one
 * card on the screen, so a card cannot name as read a score it never showed (a side drawn late was wiped that way).
 */
export function cardToSend<C extends KeptCell>(now: readonly (C | null)[], club: ClubCard<C>): { read: (C | null)[]; waits: number[] } {
  const read = readInDoubt<C>(now, club.read, club.unheard);
  return { read, waits: notAtTheClub<C | null>(now, read) };
}

/** The memory as it is written on the phone: each hole with its values, never a card with gaps in it, and its mark where it is set aside. */
export type KeptMemory<C extends KeptCell> = [hole: number, values: (C | null)[], aside?: Aside][];

export const memoryKept = <C extends KeptCell>(unheard: Unheard<C>): KeptMemory<C> =>
  [...unheard].map(([hole, values]): KeptMemory<C>[number] => {
    const aside = values.find((e) => e.aside !== undefined)?.aside;
    const said = values.map((e) => e.v);
    return aside === undefined ? [hole, said] : [hole, said, aside];
  });

/**
 * THE MEMORY ON THE PHONE AFTER ITS SCREEN WAS LEFT. The last hole is sent as the screen goes, so a save and its answer may come
 * now, while the card is open again with a memory of its own, or was handed over and forgotten. So only the step from `before` to
 * `after` is made on what is THERE: a value answered for goes, and one just sent is added, unless the card's copy has gone too.
 */
export const memoryLeft = <C extends KeptCell>(there: Unheard<C>, before: Unheard<C>, after: Unheard<C>, copyThere: boolean): Unheard<C> => {
  const answered = (hole: number, v: C | null) => remembered<C>(before, hole, v) && !remembered<C>(after, hole, v);
  const left = new Map([...there].map(([hole, values]) => [hole, values.filter((e) => !answered(hole, e.v))] as const).filter(([, values]) => values.length > 0));
  if (!copyThere) return left;
  for (const [hole, values] of after) {
    const sent = values.filter((e) => !remembered<C>(before, hole, e.v) && !remembered<C>(left, hole, e.v));
    if (sent.length > 0) left.set(hole, [...(left.get(hole) ?? []), ...sent]);
  }
  return left;
};

/**
 * The memory as found on the phone. Numbered 0, so the first save the club takes answers for all of it. Anything that is not
 * holes with values is nothing remembered: an older page kept a list of card revisions here.
 */
export function memoryFound<C extends KeptCell>(raw: unknown): Unheard<C> {
  const found = new Map<number, UnheardValue<C>[]>();
  if (!Array.isArray(raw)) return found;
  for (const one of raw as unknown[]) {
    if (!Array.isArray(one) || !Number.isInteger(one[0]) || one[0] < 0 || !Array.isArray(one[1])) continue;
    const values = (one[1] as unknown[]).filter((v): v is C | null => v === null || typeof v === "number" || typeof v === "string");
    const mark: { aside?: Aside } = one[2] === 1 || one[2] === 2 ? { aside: one[2] } : {};
    if (values.length > 0) found.set(one[0] as number, values.map((v) => ({ v, first: 0, last: 0, ...mark })));
  }
  return found;
}

/** The club's card is not the one this phone read: is every hole that differs one this phone may have put there itself? */
export const onlyOurs = <C extends KeptCell>(unheard: Unheard<C>, held: readonly (C | null)[], read: readonly (C | null)[]): boolean =>
  notAtTheClub<C | null>(held, read).every((hole) => mayBeOurs<C>(unheard, hole, held[hole]));

/** The holes typed and not known to be at the club. */
export function notAtTheClub<C extends KeptCell>(now: readonly C[], read: readonly C[]): number[] {
  const size = Math.max(now.length, read.length);
  return Array.from({ length: size }, (_, i) => i).filter((i) => !sameHole(now[i], read[i]));
}

/**
 * Which of the values sent for a hole and never answered for is named as read, where more than one differs from what is on the
 * screen: the latest sent. The one place this is chosen. Undefined: none differs, so the hole is not in doubt. Nor is a hole SET
 * ASIDE (`Aside`): what it shows the page put there, so it does not wait to go over what this phone sent.
 */
export const readOfTheUnheard = <C extends KeptCell>(here: C | null, values: readonly UnheardValue<C>[]): UnheardValue<C> | undefined =>
  values.filter((sent) => sent.aside === undefined && !sameHole(sent.v, here)).at(-1);

/**
 * WHAT A CARD ON THE SCREEN IS COMPARED WITH, WHERE THE CLUB MAY HOLD SOMETHING ELSE (19 Dec 2026).
 *
 * A save whose answer was lost may have landed. So a hole put back to what the club last SAID it held is not a hole the club
 * is known to hold: it was scored, the answer was lost, and it was taken off again. Read against the club's last word alone
 * it looked saved, the button that sends it again went, and the club kept a hole the scorer had removed. Such a hole is read
 * as the unanswered save left it (the latest one that differs): still waiting, and the next save says what it may be changing.
 *
 * `unheard` is by hole, and only of holes a save changed (`ClubCard`): a hole no unheard save touched is never in doubt.
 */
export function readInDoubt<C extends KeptCell>(now: readonly (C | null)[], held: readonly (C | null)[], unheard: Unheard<C>): (C | null)[] {
  const size = Math.max(now.length, held.length);
  return Array.from({ length: size }, (_, i) => {
    const here = now[i] ?? null;
    const club = held[i] ?? null;
    if (!sameHole(here, club)) return club;
    const maybe = readOfTheUnheard<C>(here, unheard.get(i) ?? []);
    return maybe ? maybe.v : club;
  });
}
