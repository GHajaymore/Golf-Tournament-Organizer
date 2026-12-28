"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePendingCard, type PendingCard } from "./usePendingCard";
import { useSaidOver } from "./useSaidOver";
import { useStateHere } from "./useStateHere";
import { holesNamed } from "@/lib/domain/hole-number";
import { differsOnlyWhereUntouched, takeInStored, type TakenIn } from "@/lib/domain/card-write";
import {
  asideForgotten,
  asideHoles,
  cardAnswered,
  cardSent,
  cardToSend,
  clubAgreed,
  clubsChosen,
  forgottenOn,
  heardLate,
  isAside,
  keptOverOurOwn,
  memoryFound,
  memoryKept,
  memoryLeft,
  onlyAside,
  onlyOurs,
  pressedOn,
  readWherePutBack,
  reopened,
  TakenLate,
  thrownAnswer,
  type AsideHole,
  type CardAnswer,
  type ClubCard,
  type Unheard,
} from "@/lib/domain/club-card";
import { CARD_CHANGED_BEFORE_SIGNING, type CardOpens } from "@/lib/domain/card-approval";
import { pressesOnACard, speaksForAll } from "@/lib/domain/page-presses";
import { answersOf, keptCard, sameAnswer, type KeptHole } from "@/lib/domain/phone-card";
import { cardRevision, clearedSince, foundOnThePhone, keptHolesOver, landedKey, MAX_STARTING_CARDS, NeverTaken, pendingKey, pressOrderKey, stillAsked, unansweredKey, withChanged, type KeptAs, type SendOutcome } from "@/lib/domain/pending-card";
import type { OrderAnswer, SaveFrom } from "@/lib/domain/save-order";

/** Each hole's figure and what was said of it, in one value (`KeptHole`): the mark goes wherever the score goes. */
type Card = KeptHole[];

/** The card's revision as the server works it out: on its answers, "P" for a pick-up (`cardCells`). */
const revisionOf = (card: Card) => cardRevision(answersOf(card));

/** Do two cards say the same of every hole? */
const sameCard = (a: Card, b: Card): boolean => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => sameAnswer(a[i] ?? null, b[i] ?? null)).every(Boolean);

/** What the club says to a save: the card as its row holds it now, whether it took this one or not, and what it says of the order. Throw any other refusal. */
export type ClubAnswer = ({ ok: true; revision: string; stored: Card; /** What the card is at the club now, signed or not, in the club's word. */ status?: string } | { ok: false; conflict: { revision: string; strokes: Card; /** The club's own words for the refusal, where it has some. */ words?: string }; /** The card is certified and stays as it is; whether its player may still open it. */ certified?: CardOpens; /** With it: what the card is, in the club's word, for it may be flagged as well. */ status?: string }) & OrderAnswer;

/** Two figures for one hole, for a person to choose between. `theirs` differs from `mine` on those holes and no others. */
export type CardQuestion = { mine: Card; theirs: Card; /** The club cleared these holes with the round (`clearedByTheClub`): its sentence, said in place of the chooser's own (Golf ruling 6, 25 Dec 2026). */ said?: string };

/** What a save made beside the queue came to: `changed` took holes in that the person has not seen. */
export type SavedNow = "saved" | "changed" | "asking" | "not-saved";
/** What the club says to a signature: `cardChanged`, its card is another one than the screen's, and nothing is signed. */
export type SignAnswer = { ok: boolean; error?: string; writeNo?: number; /** Signed: whether the card still opens, by the certificate now on it (`certifiedCardOpens`). */ opens?: CardOpens; cardChanged?: true; /** With `cardChanged`: that card. */ now?: { strokes: (number | null)[]; pickUps: (boolean | null)[]; writeNo: number } };

/** The card taken in, with this phone's own figure on the holes both changed: what is sent if the person keeps theirs. */
const withMine = (taken: TakenIn, shown: Card): Card => taken.card.map((v, i) => (taken.both.includes(i) ? (shown[i] ?? null) : v));

/**
 * A STROKE CARD KEPT ON A PHONE, IN STEP WITH THE CLUB'S (11 Dec 2026): `usePendingCard`, and what is done with each
 * answer. For a partner's card (`GroupScoring`) and a player's own, by round code (`PlayCardStep`) or signed in
 * (`PlayerCard`), so that the first send, the retry, "Try saving again", Certify and a copy found on the phone all take
 * the club's card in one way.
 *
 * WHAT THE PHONE HAS READ MOVES ON ONLY TOGETHER WITH WHAT IT SHOWS. `club` is the first, `shown()` the second, and
 * they change here and nowhere else, in one breath (`takeInStored`). When they came apart the committee's correction
 * was written over: by the scorer's next hole for a partner, which sent no read at all, and by the player's own retry,
 * whose read had moved on while the old figure stayed on the screen.
 *
 * A NEWER CARD IN THE QUEUE IS REPLACED, never left to go: it was built on the card from before the answer.
 *
 * A HOLE THE PAGE PUT BACK IS NOT A HOLE SOMEBODY PRESSED (20 Dec 2026). A page opened again may show the club's score where this
 * phone had another: the hole is SET ASIDE (`club-card.ts`), named by the screen (`aside`), and goes only when it is `pressed`.
 *
 * AND THE ORDER OF THE PRESSES (24 Dec 2026, `domain/page-presses.ts`), where the page was told the card's write number: each save
 * says which press on each hole is the last. The club then judges it by that, so nothing here guesses whose a figure is: a refusal is
 * a hole somebody else has written since, and is put to the person. `over`: a press the club has, and somebody else has changed since.
 *
 * THE CLUB'S FIGURE CHOSEN IS A PRESS TOO (26 Dec 2026, `clubsChosen`). This phone's own older save may land after "Use theirs", so where
 * it still can the choice is numbered and goes, and the club takes the older press for what it is. A page that says no order is left as it was.
 * A match kept on a phone (`matchCardSender`) and Score entry's cards (`card-saves.ts`) ask the same rule.
 *
 * A PRESS ANSWERS THE FIGURE THE PERSON HAD SEEN (27 Dec 2026). Every card of the club's that goes on the screen is said to the presses
 * (`drawnOver`), and when it was drawn there (`onScreen`). For half a second after it, a press says the number and names the figure from
 * before; the save alone is told that (`readAsSeen`), and everything this hook works out goes on from what the club really holds.
 *
 * A CERTIFIED CARD IS CHANGED BY NO SAVE (26 Dec 2026). A save refused for it is put to the person: the certified card, or this phone's
 * score, for which the card is opened first. `change` is the one thing here that opens it: a press, and never in the queue.
 */
export function useClubCard({
  stageId,
  playerId,
  drawn,
  revision = "",
  writeNo,
  kept,
  enabled = true,
  holding,
  write,
  shown,
  take,
  ask,
  wait,
  status,
}: {
  stageId: string;
  playerId: string;
  /** The card as the club held it when this screen was drawn, and its revision where the save compares one. */
  drawn: Card;
  revision?: string;
  /** The club's number for the card as it was drawn, 0 for a card nobody has begun. None: a page from before this, which says no order. */
  writeNo?: number;
  /**
   * Whose card it is and who keeps it, in words, written beside the copy: with no card on the screen to send it, nothing else can
   * say (`strandedCardsFor`). Null: the page does not say, and such a copy stays where it is. REQUIRED, so no caller can forget.
   */
  kept: KeptAs | null;
  enabled?: boolean;
  holding: boolean;
  /** One save: the card, the card this phone read, that one's revision, and the order of its presses where it has one. "open": Change my card. */
  write: (card: Card, read: Card, revision: string, from: SaveFrom | undefined, certificate?: "open") => Promise<ClubAnswer>;
  /** The card on the screen NOW, a press of this instant included: a ref, never the last render's. */
  shown: () => Card;
  /** Put this card on the screen, now (what `shown` answers included), and say each hole in `changed`. */
  take: (taken: TakenIn) => void;
  /**
   * Both changed one hole: put it to the person (null: no longer). Nothing of theirs is lost or sent until they choose,
   * and the club keeps its figure. Left out for somebody else's card: the club's figure is taken, and said.
   */
  ask?: (question: CardQuestion | null) => void;
  /** The screen has a question of its own open about this card: nothing goes until it is answered, and everything is kept. */
  wait?: (card: Card) => boolean;
  /**
   * What a save taken says the card is now, for the badge. Never from an answer older than one already heard: a save that took thirty
   * seconds said "certified" of a card the player had changed since, and Certify could not be pressed (26 Dec 2026). `opens`: said
   * where a save was refused for the certificate and in the answer to Certify, and null where the player has just opened the card
   * (`opensSince`).
   */
  status?: (now: string, opens?: CardOpens | null) => void;
}) {
  const club = useRef({ card: drawn, revision });
  /** The card as the club last said it, or as the page was drawn: what this phone has SEEN there, whatever `club` is read as. */
  const seen = useRef<Card>(drawn);
  /** The question with the person. `found`: these holes of a SIGNED card found on the phone, and nothing was sent to ask it (`takeUp`). */
  const open = useRef<{ base: Card; now: { card: Card; revision: string }; found?: number[]; /** The holes the club named, by index. */ disputed?: number[]; /** Over a certified card. */ certified?: boolean } | null>(null);
  /** The presses on this card, for as long as it is on the screen. */
  const [presses] = useState(() => pressesOnACard<KeptHole>({ holes: drawn.length, writeNo, same: (a, b) => sameAnswer(a, b) }));
  // After every drawing of the screen that holds this card, a partner's too: what came in is there to be read from now.
  useLayoutEffect(() => presses.onScreen());
  /** The club told its number and nothing of a save: a signature, or a refusal of one. */
  const numberSaid = (no: number | undefined) => presses.answered(undefined, { taken: false, writeNo: no, readStill: () => false });
  /** The order the card in the queue was made with, and as it is kept on the phone beside it. */
  const made = useRef<{ card: Card; from: SaveFrom; kept: string } | null>(null);
  const orderKey = pressOrderKey(stageId, playerId);
  /** The order found on the phone as this page opened, for the copy found with it. */
  const foundOrder = useRef<{ card: Card; from: unknown } | null>(null);
  const said = useSaidOver(shown());
  /**
   * What the person has read of the card, for a certificate (Rule 3.3b): the card as it was when they pressed Certify, and each hole
   * they have pressed since. `ours`: where this phone's own earlier score has come in instead (`TakenIn`), for the line that says it.
   * `answers`: of each hole, the answer at that press and every one pressed since, for the club's card (`notTheirs`).
   */
  const atPress = useRef<{ card: Card; answers: Card[]; ours: (boolean | undefined)[] }>({ card: [], answers: [], ours: [] });

  /**
   * THIS PHONE'S OWN SCORES, WHEN THE CLUB'S DISAGREES WITH THE CARD IT READ.
   *
   * On weak signal a save lands and its answer does not. The next one then names
   * a card the club no longer holds, and is answered with this phone's OWN
   * earlier card, which read as somebody else's change and dropped the holes since.
   * So what was sent and not answered for is remembered, hole by hole (`ClubCard`), on the
   * phone too: the screen may be left and opened again before the next save. It was a list of
   * whole cards by revision, which a card with one hole of another phone's on it never matched,
   * and which a refusal emptied: a score put back after that named the wrong one as read.
   */
  const unheard = useRef<Unheard<KeptHole>>(new Map());
  /** Sends are numbered: one given up on may be answered after a newer one, and is then old news. */
  const sends = useRef({ out: 0, answered: 0 });
  const memory = unansweredKey(stageId, playerId);
  /** The holes set aside, for the screen to name: worked out from the memory, never a list of its own. */
  const [aside, setAside] = useStateHere<AsideHole<KeptHole>[]>([]);
  /** The screen has gone: a save sent as it went is answered to nobody, and the phone's memory may be another page's by then. */
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  /** The club's card as this phone last heard it, with what it has sent there since. */
  const known = (): ClubCard<KeptHole> => ({ read: club.current.card, unheard: unheard.current });
  const onThePhone = () => memoryFound<KeptHole>(JSON.parse(window.localStorage.getItem(memory) ?? "[]"));
  const remember = (now: ClubCard<KeptHole>) => {
    const before = unheard.current;
    if (now.unheard === before) return;
    unheard.current = now.unheard;
    const named = asideHoles<KeptHole>(now.unheard);
    setAside((was) => (JSON.stringify(was) === JSON.stringify(named) ? was : named));
    try {
      const copyThere = window.localStorage.getItem(pendingKey(stageId, playerId)) !== null;
      const kept = left.current ? memoryLeft<KeptHole>(onThePhone(), before, now.unheard, copyThere) : now.unheard;
      if (kept.size) window.localStorage.setItem(memory, JSON.stringify(memoryKept<KeptHole>(kept)));
      else window.localStorage.removeItem(memory);
    } catch {
      /* a blocked store: remembered until this screen is left */
    }
  };
  useEffect(() => {
    try {
      const kept = JSON.parse(window.localStorage.getItem(orderKey) ?? "null") as { card?: unknown; from?: unknown } | null;
      foundOrder.current = kept && Array.isArray(kept.card) ? { card: kept.card as Card, from: kept.from } : null;
    } catch {
      foundOrder.current = null;
    }
  }, [orderKey]);
  useEffect(() => {
    try {
      const before = new Map([...onThePhone(), ...unheard.current]);
      // With a copy of the card beside it, the copy says what this phone had (`reopen`). With none, every hole here is set aside.
      const copyThere = window.localStorage.getItem(pendingKey(stageId, playerId)) !== null;
      remember({ ...known(), unheard: copyThere ? before : reopened<KeptHole>(before, { kept: null, had: [], drawn, shown: drawn, asked: [], signed: false }) });
    } catch {
      /* nothing readable to remember */
    }
    // Once for each card: it is read as the page found it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memory]);

  /**
   * The last card this phone had stored, from this page or one left since (`landedKey`), and every card it had seen at
   * the club before that save. A page drawn from one of those was read before the save landed, so what the club holds of
   * it is this phone's own. A page drawn from any OTHER card has seen somebody else's change since: the same figure
   * back again is then theirs, put back, and the player is asked (the review of #1774, finding 2). A signature heard ends it (`signed`).
   */
  const landed = landedKey(stageId, playerId);
  type Landed = { card: Card; after: string[] };
  const lastLanded = (): Landed | null => {
    try {
      const was = JSON.parse(window.sessionStorage.getItem(landed) ?? "null") as Partial<Landed> | null;
      return was && Array.isArray(was.card) && Array.isArray(was.after) ? { card: was.card, after: was.after.map(String) } : null;
    } catch {
      return null;
    }
  };
  const rememberLanded = (card: Card | null) => {
    try {
      const after = [...(lastLanded()?.after ?? []), revisionOf(seen.current)].slice(-MAX_STARTING_CARDS);
      if (card) window.sessionStorage.setItem(landed, JSON.stringify({ card, after } satisfies Landed));
      else window.sessionStorage.removeItem(landed);
    } catch {
      /* a blocked store: a score of this phone's own is then said as anybody's */
    }
  };

  // Set below, on every render: sending takes the answer in, and taking it in settles the queue that sends.
  const send = useRef<(card: Card) => Promise<SendOutcome<Card>>>(async () => "sent");
  const queue: PendingCard<Card> = usePendingCard<Card>({
    stageId,
    playerId,
    enabled,
    holding,
    drawnFrom: drawn,
    cells: answersOf,
    // A card of a round belongs to no pair, and a plain refusal of it is one to put right. Where the club has every figure of it
    // on its record instead, that answer is kept until it has been read: the card may be off the screen a moment later.
    kept,
    copyKept: (card) => ({ strokes: card, read: club.current.card, from: made.current && sameCard(made.current.card, card) ? made.current.from : undefined }),
    refusedIs: "again",
    keepsTheAnswer: kept !== null,
    unheard: () => unheard.current,
    send: (card) => send.current(card),
  });

  /** The order a card goes with: the one it was kept with, or as the presses are now. */
  const orderOf = (card: Card): SaveFrom | undefined =>
    made.current && sameCard(made.current.card, card)
      ? made.current.from
      : speaksForAll<KeptHole>(presses.orderOf(card), card, [cardToSend<KeptHole>(card, known()).read], (a, b) => sameAnswer(a, b));
  /** The order goes with the copy it was made for: only what this page kept there is taken off. */
  const dropOrder = () => {
    const kept = made.current?.kept;
    made.current = null;
    try {
      if (kept !== undefined && window.localStorage.getItem(orderKey) === kept) window.localStorage.removeItem(orderKey);
    } catch {
      /* a blocked store holds none */
    }
  };
  /** A card for the queue, with the order of its presses beside its copy: one breath, and always made anew. */
  const pushNow = useRef<(card: Card) => void>(() => {});
  pushNow.current = (card) => {
    made.current = null;
    const from = orderOf(card);
    if (from) made.current = { card: [...card], from, kept: JSON.stringify({ card, from }) };
    try {
      // The order goes with its copy: where the copy there is not this page's, neither is the order.
      if (queue.mayKeep()) {
        if (made.current) window.localStorage.setItem(orderKey, made.current.kept);
        else window.localStorage.removeItem(orderKey);
      }
    } catch {
      /* the queue says it where the card itself could not be kept */
    }
    queue.push(card);
  };
  const push = useCallback((card: Card) => pushNow.current(card), []);

  /**
   * `base`, for the QUESTION after a refusal: a hole put back to it while this phone's own score may be at the club counts as
   * changed here. Compared with the 4 the club last said, the 4 put back looked untouched, and another phone's 8 was taken in
   * over it with nobody asked (QA's row N2). What is remembered is still judged on `base` itself (`settleOn`).
   */
  const asRead = (base: Card): Card => cardToSend<KeptHole>(shown(), { read: base, unheard: unheard.current }).read;

  /** Nothing waits. What is remembered says what the card says: kept, the next page would name it as a score that was not sent. */
  const settle = (holds: Card) => {
    remember({ ...known(), unheard: onlyAside<KeptHole>(unheard.current) });
    dropOrder();
    queue.settle(holds);
  };

  /**
   * The club's card is on the screen and is what the phone has read; whatever is still this phone's alone goes next. `base` is
   * the card this screen had read before. A hole an older save may still change goes too, though the two cards say the same.
   * `chosen`: the holes the person has just answered about, with both figures in front of them.
   */
  const settleOn = (taken: TakenIn, now: { card: Card; revision: string }, base: Card, chosen: readonly number[]) => {
    open.current = null;
    ask?.(null);
    // A card found on the phone is read as blank where nobody can vouch for it; what the club last SAID there is `seen`.
    remember(clubAgreed<KeptHole>(known(), now.card, base, now.card.map((_, i) => seen.current[i] ?? null)));
    club.current = now;
    seen.current = now.card;
    for (const { index, ours } of taken.changed) atPress.current.ours[index] = ours;
    presses.drawnOver(shown(), taken.card, chosen);
    take(taken);
    const waits = cardToSend<KeptHole>(taken.card, known()).waits.length > 0;
    // Exactly alike, what is said of each hole included: a 7 said to be holed over a 7 nobody spoke of still goes.
    if (!waits && cardRevision(taken.card) === cardRevision(now.card)) {
      settle(now.card);
    } else push(taken.card);
  };

  /**
   * The club's figure is chosen on these holes, and `theirs` is the card that says so: a press of its own where this phone's may still
   * land (`clubsChosen`). A page that says no order is left as it was, and on a card that is `signed` it sends nothing more there: what it
   * sent is forgotten. Before `settleOn`, which moves what the club has said.
   */
  const theirsChosen = (holes: readonly number[], mine: Card, theirs: Card, base: Card, signed: boolean) => {
    const chosen = clubsChosen<KeptHole>(known(), { holes, mine, theirs, base, said: seen.current });
    if (presses.again(theirs, chosen.goes)) remember({ ...known(), unheard: chosen.unheard });
    else if (signed && presses.orderAsOf(theirs) === undefined) remember({ ...known(), unheard: forgottenOn<KeptHole>(unheard.current, holes) });
  };

  /** The person has chosen, having seen both figures: what else the club changed still comes in, and is still said. */
  const chose = (whose: "mine" | "theirs") => {
    if (!open.current) return;
    const { base, now, found, disputed, certified } = open.current;
    const mine = [...shown()];
    if (found) {
      // Nothing was sent, so nothing else has come in: the card on the screen, or the club's score on the holes asked about. That
      // one goes as a press too where this phone's own may still land: the same figures leave the signature as it is.
      const card = mine.map((v, i) => (whose === "theirs" && found.includes(i) ? (now.card[i] ?? null) : v));
      if (whose === "theirs") theirsChosen(found, mine, card, base, true);
      else presses.again(card, found);
      settleOn({ card, changed: [], both: [] }, now, base, found);
      return;
    }
    const taken = takeInStored({ shown: mine, base: asRead(base), stored: now.card, disputed });
    // Said again, by somebody who has now seen the club's; or the club's, said by somebody who has seen both.
    if (whose === "mine") presses.again(mine, taken.both);
    else theirsChosen(taken.both, mine, taken.card, base, !!certified);
    settleOn({ card: whose === "mine" ? withMine(taken, shown()) : taken.card, changed: taken.changed.filter((c) => !c.both), both: [] }, now, base, taken.both);
  };

  /**
   * One save and what its answer did here. Refusals that carry no card are thrown on. `late`: what to do where a newer save was
   * answered first, told whether the club may hold this one, which is then in doubt again here (`heardLate`), or it was refused.
   * `opens`: this is Change my card, and `sent` is the club's own card. It is no press on any hole, and a refusal of it is thrown.
   */
  const exchange = async (sent: Card, late: (was: "refused" | "lost") => Promise<never>, opens = false): Promise<{ outcome: SendOutcome<Card>; saved: SavedNow }> => {
    const fitted = (card: Card) => Array.from({ length: sent.length }, (_, i) => card[i] ?? null);
    sends.current.out += 1;
    const mine = sends.current.out;
    let read = club.current.card;
    let from: SaveFrom | undefined;
    const asked = async () => {
      // A hole put back over a save never answered for is read as that save left it, and what goes is remembered before it goes.
      read = cardToSend<KeptHole>(sent, known()).read;
      from = opens ? undefined : orderOf(sent);
      remember(cardSent<KeptHole>(known(), { sent, read, n: mine }));
      const heardAfter = (was: CardAnswer<KeptHole>["is"]) => {
        // It said its order, so it went over nothing newer, and nothing goes again over it.
        if (from) return late("refused");
        const doubt = heardLate<KeptHole>(known(), { sent, read, n: mine }, { is: was });
        if (doubt) remember(doubt);
        return late(doubt ? "lost" : "refused");
      };
      let answer: ClubAnswer;
      try {
        answer = await write(sent, from ? presses.readAsSeen(read) : read, club.current.revision, from, opens ? "open" : undefined);
      } catch (e) {
        const was = e instanceof NeverTaken ? ({ is: "refused" } as const) : thrownAnswer(e);
        if (mine < sends.current.answered) return heardAfter(was.is);
        if (was.is === "refused") sends.current.answered = mine;
        // The club has every figure of it on its record: the copy goes from this phone, and with it its order and what was sent before.
        const forgotten = e instanceof NeverTaken && e.fate === "forgotten";
        remember(forgotten ? { ...known(), unheard: new Map() } : cardAnswered<KeptHole>(known(), mine, was));
        if (forgotten && made.current && sameCard(made.current.card, sent)) dropOrder();
        throw e;
      }
      // Answered after a newer send was: what it says of the club is out of date, and moves nothing on the screen.
      return mine < sends.current.answered ? heardAfter(answer.ok ? "taken" : "refused") : answer;
    };
    let res = await asked();
    const certified = res.ok ? undefined : res.certified;
    /** The last card this phone had stored, where this page was drawn before it was: each figure on it is this phone's own. */
    const last = lastLanded();
    const before = last && last.after.includes(revisionOf(seen.current)) ? fitted(last.card) : null;
    /** A hole both changed, where the club's figure is the one this phone sent: nobody disagrees, the later press goes. */
    // Not over a certified card: that figure was certified since, and nothing goes over it unasked.
    const own = (i: number, now: KeptHole | undefined) => !certified && before !== null && sameAnswer(now, before[i]);
    // With an order there is nothing to guess: what the club refused is a hole somebody else has written since.
    if (!res.ok && !from && !certified) {
      const holds = fitted(res.conflict.strokes);
      // Every hole the club holds differently is one THIS phone sent, or there is nothing on its card this one lacks: another
      // phone entered the same score. Nobody is written over, so this one goes on from it, in the same press. Otherwise what
      // it lacks is taken in first (below), never blanked.
      const lacks = takeInStored({ shown: sent, base: read, stored: holds }).changed.some((c) => !c.both || !own(c.index, c.now));
      if (onlyOurs<KeptHole>(unheard.current, holds, read) || !lacks) {
        club.current = { card: holds, revision: res.conflict.revision };
        seen.current = holds;
        res = await asked();
      }
    }
    sends.current.answered = mine;
    if (certified) status?.((!res.ok && res.status) || "certified", certified);
    else if (res.ok && res.status) status?.(res.status, opens ? null : undefined);
    if (opens && !res.ok) {
      numberSaid(res.writeNo);
      throw new Error(res.conflict.words);
    }
    const refusedWith = res.ok ? null : res.conflict.strokes;
    const named = res.ok ? [] : holesNamed(res.disputed, sent.length);
    /** The holes to ask about: not one the person has answered for, where the club still holds what this save had read (`answered`). */
    const disputed = presses.answered(
      from,
      refusedWith === null
        ? { taken: true, writeNo: res.writeNo }
        : { taken: false, writeNo: res.writeNo, ...(named.length > 0 ? { disputed: named } : {}), readStill: (i) => !certified && sameAnswer(read[i] ?? null, refusedWith[i] ?? null) },
    );
    /** The club's sentence, where it cleared the holes in dispute with the round: the phone makes none of its own. */
    const clubSaid = !res.ok && res.clearedByTheClub ? res.conflict.words : undefined;
    /** Taken, but the press here is an older one than what the card holds. */
    const older = res.ok ? holesNamed(res.notIn, sent.length) : [];

    // READ BACK: the card as the row holds it, at the length this phone holds cards.
    const now = res.ok
      ? { card: fitted(res.stored), revision: res.revision }
      : { card: fitted(res.conflict.strokes), revision: res.conflict.revision };
    /** The club's card as this phone knew it when this answer came, for a hole put back over an older save (`readWherePutBack`). */
    const asItWas = known();
    // Taken, it answers for every save before it too. Refused, an older one that was never answered for may still land.
    remember(cardAnswered<KeptHole>(known(), mine, res.ok ? { is: "taken", stored: now.card } : { is: "refused" }));
    // The club says these are in dispute: where somebody has written them since, an older save of this page's is refused there too. A copy opened
    // again cannot say what it had read, so there it can still land, and a choice of the club's figure puts it back in doubt (`clubsChosen`).
    // So only where the screen still shows what this save sent: a hole scored again since, or the club's figure chosen, has a later press to go.
    // A card that asks nobody takes the club's figure with no press, so nothing more may go from it: there the holes are forgotten as before.
    const asSent = ask ? disputed.filter((i) => sameAnswer(shown()[i] ?? null, sent[i] ?? null)) : disputed;
    if (asSent.length > 0) remember({ ...known(), unheard: forgottenOn<KeptHole>(unheard.current, asSent) });
    // Opened, it is as when it was signed: a refusal from here on is somebody else's doing (`signed`).
    if (res.ok) rememberLanded(!opens && revisionOf(now.card) === revisionOf(sent) ? now.card : null);
    // Taken, and a hole this phone sent is not in the row: not landed, whatever the answer called itself. The queue says so.
    const changedHere = read.map((v, i) => (older.includes(i) ? (sent[i] ?? null) : v));
    if (res.ok && !differsOnlyWhereUntouched(sent, changedHere, now.card)) return { outcome: { serverHolds: now.card }, saved: "not-saved" };
    // The club has it, so its order is done with. A newer card in the queue has its own.
    if (res.ok && made.current && sameCard(made.current.card, sent)) dropOrder();
    /** Of those, the holes nothing was pressed on since: what stands is somebody else's, and is said until they are pressed. */
    const passed = older.filter((i) => presses.isLast(from, i) && !sameAnswer(sent[i] ?? null, now.card[i]));
    said.add(passed.map((index) => ({ index, mine: sent[index] ?? null, now: now.card[index] ?? null })));

    // What the screen is built on: the card it last took in, with the holes this save wrote.
    const took = res.ok;
    const base = took
      ? club.current.card.map((held, i) => ((sent[i] ?? null) !== (read[i] ?? null) ? (sent[i] ?? null) : held))
      : readWherePutBack<KeptHole>(asItWas, { sent, shown: shown(), base: club.current.card, stored: now.card });
    const found = takeInStored({ shown: shown(), base: took ? base : asRead(base), stored: now.card, disputed });
    // A score this phone sent is not somebody else's: it is said as its own, and one pressed since goes over it unasked.
    const mineAgain = found.both.filter((i) => own(i, now.card[i]));
    presses.again(shown(), mineAgain);
    /** On the player's own card such a hole has a sentence of its own (`over`); a partner's is said with the others. */
    const saidApart = (i: number) => ask !== undefined && passed.includes(i);
    const taken: TakenIn = {
      card: withMine({ ...found, both: mineAgain }, shown()),
      changed: found.changed.filter((c) => !mineAgain.includes(c.index) && !saidApart(c.index)).map((c) => (own(c.index, c.now) ? { ...c, ours: true } : c)),
      both: found.both.filter((i) => !mineAgain.includes(i)),
    };
    if (ask && taken.both.length > 0) {
      open.current = { base, now, disputed, certified: !!certified };
      ask({ mine: withMine(taken, shown()), theirs: taken.card, ...(clubSaid ? { said: clubSaid } : {}) });
      queue.heard(now.card);
      return { outcome: "held", saved: "asking" };
    }
    if (took && taken.changed.length === 0 && revisionOf(now.card) === revisionOf(sent)) {
      presses.drawnOver(shown(), taken.card, []);
      club.current = now;
      seen.current = now.card;
      open.current = null;
      ask?.(null);
      return { outcome: { serverHolds: now.card }, saved: "saved" };
    }
    settleOn(taken, now, base, []);
    return { outcome: { serverHolds: now.card, theirsWins: true }, saved: taken.changed.length > 0 || passed.length > 0 ? "changed" : took ? "saved" : "not-saved" };
  };

  /** Does a hole of this card wait for the club, the ones an older save may still change included? */
  const inDoubt = (card: Card) => cardToSend<KeptHole>(card, known()).waits.length > 0;

  /** A question about a signed card found on the phone is open: nothing goes. Scored here to agree with the club, it is answered. */
  const foundAsked = (card: Card): boolean => {
    const question = open.current;
    if (!question?.found) return false;
    if (stillAsked({ club: question.now.card, asked: question.found }, card)) return true;
    open.current = null;
    ask?.(null);
    return false;
  };

  /**
   * CERTIFY SIGNS ONLY WHAT WAS SEEN (QA, 26 Dec 2026). Certify waits for the save that is out, and its answer may bring somebody else's
   * hole: that was drawn, signed and its line taken off in one breath. So the card about to be signed is held against the one the person
   * pressed on, however the difference came: a figure, a pick-up, a hole cleared. Every such hole is said, in one line, and nothing is
   * signed. Their own presses since are no difference. Asked at the last moment before the signature goes, on both of its ways.
   */
  const unread = (): boolean => {
    const card = [...shown()];
    const { card: read, ours } = atPress.current;
    const changed = card.flatMap((now, index) => (sameAnswer(now, read[index]) ? [] : [{ index, now, had: read[index] ?? null, both: false, ours: ours[index] }]));
    if (changed.length > 0) take({ card, changed, both: [] });
    return changed.length > 0;
  };

  /**
   * AND THE CARD SIGNED IS THE CLUB'S, NOT THE SCREEN'S (QA, 27 Dec 2026). A 7 came in, the person scored a 4 over it while Certify's own save
   * was out, and the screen had nothing to say; the club still held the 7, and that was signed. Does the club's card hold an answer that was
   * neither on the screen at the press nor pressed there since? A score pressed over the card they certified is not that: theirs is signed, and it is asked about.
   */
  const notTheirs = (): boolean => seen.current.some((held, i) => !(atPress.current.answers[i] ?? []).some((answer) => sameAnswer(held, answer)));

  /** Saves beside the queue, once nothing of it is on its way (signing). The answer is taken in as every other is. */
  const saveNow = async (): Promise<SavedNow> => {
    await queue.landed();
    const sent = [...shown()];
    if (foundAsked(sent) || wait?.(sent)) return "asking";
    const { outcome, saved } = await exchange(sent, (was) => {
      // The club may hold it: a hole put back over it goes by itself, unless a question about this card is open.
      if (was === "lost" && !open.current && inDoubt(shown())) push([...shown()]);
      return Promise.reject(new Error("A newer score went in first. Press again."));
    });
    // The same card may still be in the queue, from a send that failed: it is in now, unless a hole was pressed since.
    if (typeof outcome === "object" && !outcome.theirsWins && saved === "saved" && cardRevision(shown()) === cardRevision(sent)) {
      queue.settle(outcome.serverHolds);
      // Said again of the card now seen: the signature that follows may land and its answer be lost, and a score of this phone's
      // own is then what the club holds, at a number it never heard. That is gone over and not asked about (`own`), until it is heard.
      rememberLanded(outcome.serverHolds);
    }
    return (saved === "saved" || saved === "changed") && unread() ? "changed" : saved;
  };

  /**
   * The player has signed the card as it is shown: what was set aside is done with. `writeNo`: its number since, for a signature is a
   * press on every hole at the club. Not told it, this phone would be asked about its own card at the next tap. Told it, what it had
   * landed is done with: a refusal from here on is somebody else's doing, the same figures signed again on another phone included.
   */
  const signed = (writeNo?: number) => {
    numberSaid(writeNo);
    if (writeNo !== undefined) rememberLanded(null);
    remember({ ...known(), unheard: asideForgotten<KeptHole>(unheard.current) });
  };

  /**
   * CERTIFY ON A CARD FLAGGED AFTER IT WAS CERTIFIED (`certificateStands`, ruled 26 Dec 2026): the flag comes off, and the club says
   * whether the first certificate is itself again or a new one was given (`stillSpeaks`). NOTHING IS SAVED FIRST. Its pad is shut, so
   * there is nothing to send, and a closed round refuses a save, which would leave its player with no way back. Where the club holds
   * another card than this screen, nothing is signed: that card is taken in here and said, or asked about where this phone has a
   * score of its own there.
   */
  const takeTheFlagBack = async (sign: (shown: string) => Promise<SignAnswer>): Promise<"signed" | "changed" | "asking" | { refused: string }> => {
    await queue.landed();
    const mine = [...shown()];
    if (foundAsked(mine) || wait?.(mine)) return "asking";
    // A page opened again may send a card that is shut: the figures are the same, and the answer may bring another hole.
    if (unread()) return "changed";
    const answer = await sign(revisionOf(mine));
    if (answer.ok) {
      signed(answer.writeNo);
      status?.("certified", answer.opens);
      return "signed";
    }
    if (!answer.cardChanged || !answer.now) return { refused: answer.error ?? "Couldn't certify that card." };
    numberSaid(answer.now.writeNo);
    const card = keptCard(answer.now.strokes, answer.now.pickUps, mine.length);
    const now = { card, revision: revisionOf(card) };
    const base = club.current.card;
    const read = asRead(base);
    const disputed = mine.flatMap((v, i) => (sameAnswer(v, card[i] ?? null) || sameAnswer(v, read[i] ?? null) ? [] : [i]));
    const taken = takeInStored({ shown: mine, base: read, stored: card, disputed });
    if (ask && taken.both.length > 0) {
      open.current = { base, now, disputed, certified: true };
      ask({ mine: withMine(taken, mine), theirs: taken.card });
      queue.heard(card);
      return "asking";
    }
    settleOn(taken, now, base, []);
    return "changed";
  };

  // Late and refused, there is nothing to tell the queue. Late and perhaps at the club, the queue sends the newest card again.
  send.current = async (card) =>
    foundAsked(card) || wait?.(card) ? "held" : (await exchange(card, (was) => (was === "lost" ? Promise.reject(new TakenLate()) : new Promise<never>(() => {})))).outcome;

  return {
    ...queue,
    push,
    /** Where each hole is, and "Changed" on the ones in `over`. */
    holes: withChanged(queue.holes, said.over.map((h) => h.index)),
    /** The holes whose press here is not on the card: the club has it, and somebody else has changed the hole since. */
    over: said.over,
    /** The person has seen the club's figure on these holes and says theirs again, for a screen that asks about a found card itself. */
    again: (holes: readonly number[]) => presses.again(shown(), holes),
    settle,
    inDoubt,
    /** `theirsChosen`, for a screen that asks about a found card itself (`PlayerCard`): called once the club's figure is on the screen. */
    theirs: (holes: readonly number[], mine: Card, signed: boolean) => theirsChosen(holes, mine, shown(), club.current.card, signed),
    /**
     * CERTIFY, on both phones (Rule 3.3b): the card is saved, and the one the club then holds, which this screen has taken in, is what
     * `sign` is asked to sign, by its revision. Twice at most: where it changed at the club in between, nothing is signed, and the second
     * save brings it here and says it. Where only this player's own later press went in between, their card is signed as it is.
     * Nothing is signed that the person has not seen (`unread`): any answer but "signed" says why. A send that did not arrive is thrown.
     * The card they pressed on is the one they had SEEN: a figure drawn as the button went down is not on it, and is said first.
     * Where the club's card is `notTheirs` it is not asked to sign: that is a card changed in between, and the second save sends their press.
     * `stands`: the card is shut under a flag, and nothing is saved first (`takeTheFlagBack`).
     * Both ways tell the page the club's word on whether the card still opens. A card confirmed on a phone that follows does not (`signed`).
     */
    certify: async (clubSigns: (shown: string) => Promise<SignAnswer>, stands: boolean): Promise<"signed" | Exclude<SavedNow, "saved"> | { refused: string }> => {
      const asSeen = shown().map((held, i) => (presses.seenOn(i) ?? { value: held }).value);
      atPress.current = { card: asSeen, answers: asSeen.map((answer) => [answer]), ours: [] };
      if (stands) return takeTheFlagBack(clubSigns);
      const sign = async (card: string): Promise<SignAnswer> => (notTheirs() ? { ok: false, error: CARD_CHANGED_BEFORE_SIGNING, cardChanged: true } : clubSigns(card));
      for (let again = false; ; again = true) {
        const saved = await saveNow();
        if (saved !== "saved") return saved;
        const answer = await sign(revisionOf(seen.current));
        if (answer.ok) {
          signed(answer.writeNo);
          status?.("certified", answer.opens);
          return "signed";
        }
        if (again || !answer.cardChanged) return { refused: answer.error ?? "Couldn't certify that card." };
      }
    },
    /**
     * [[Change my card]]: the club takes the certificate off, and answers with the card as it is. Pressed, and asked at once: never in
     * the queue, where a retry an hour later would open a card nobody was looking at. Where a question over the certified card is open,
     * the person has answered it too, and this phone's scores go. Refused, or not answered, it is thrown, and nothing here has moved.
     */
    change: async (): Promise<void> => {
      await queue.landed();
      const over = open.current?.now.card;
      const { saved } = await exchange([...club.current.card], () => Promise.reject(new Error("")), true);
      if (!over) return;
      if (saved === "asking") {
        // The club's card is still the one they answered about, though not the one this phone had read before it: answered once is enough.
        if (open.current && sameCard(open.current.now.card, over)) chose("mine");
        return;
      }
      const mine = [...shown()];
      presses.again(mine, mine.flatMap((v, i) => (sameAnswer(v, over[i] ?? null) ? [] : [i])));
      push(mine);
    },
    /** The holes set aside and not pressed since, each with the score this phone had there (null: cleared here). */
    aside,
    /** What the person had seen on a hole whose new figure they cannot have read yet, for a button that takes an answer off. Null: what it shows. */
    seenOn: presses.seenOn,
    /**
     * Somebody pressed this hole, the figure it already showed included: what was set aside there is theirs again, and the card goes. Answers
     * whether anything the club changed on this card is still not read: the line that says it then stays where it is.
     */
    pressed: (hole: number, card: Card): boolean => {
      const notSeen = presses.pressed(hole, card[hole] ?? null);
      atPress.current.card[hole] = card[hole] ?? null;
      atPress.current.answers[hole]?.push(card[hole] ?? null);
      said.pressed(hole);
      remember({ ...known(), unheard: pressedOn<KeptHole>(unheard.current, hole, sends.current.out + 1) });
      push(card);
      return notSeen;
    },
    /**
     * A CARD FOUND ON THIS PHONE, `found`, made while the club said `had`: what goes on the screen, and the holes to ask about.
     * A player's own card asks (`foundOnThePhone`); somebody else's takes the club's score (`keptHolesOver`), and once signed
     * takes nothing from here. What does not go back on the screen is set aside, and so is what was set aside before.
     */
    reopen: (found: Card, had: Card, signed: boolean): { card: Card; asked: number[] } => {
      // The copy's presses are this card's from here, exactly as they were made. A copy that says none goes with none.
      const laid = presses.takeUp(foundOrder.current && sameCard(foundOrder.current.card, found) ? foundOrder.current.from : undefined, found);
      foundOrder.current = null;
      const { n: numbers } = laid ?? { n: [] };
      /** Nobody pressed this hole on the copy, which says so: what is there is only the club's figure of that time. */
      const nobodys = (i: number) => laid !== null && (numbers[i] ?? null) === null;
      const kept = drawn.map((v, i) => (isAside<KeptHole>(unheard.current, i) || nobodys(i) ? v : (found[i] ?? null)));
      const ours = (hole: number) => keptOverOurOwn<KeptHole>({ read: had, unheard: unheard.current }, kept, drawn, hole);
      const own = ask ? foundOnThePhone({ kept, club: drawn, had, holes: drawn.length, signed, ours }) : null;
      const card = own ? own.card : signed ? [...drawn] : keptHolesOver(kept, drawn, drawn.length, had, ours).card;
      const asked = own ? own.asked : [];
      remember({ ...known(), unheard: reopened<KeptHole>(unheard.current, { kept, had, drawn, shown: card, asked, signed: signed && laid === null }) });
      // It says nothing the page does not: the next press is an ordinary one.
      if (laid === null && sameCard(card, drawn)) presses.replaced();
      return { card, asked };
    },
    signed,
    /** This phone no longer keeps the card: nothing it sent or set aside is remembered. */
    forgetSent: () => {
      dropOrder();
      if (unheard.current.size) remember({ ...known(), unheard: new Map() });
    },
    /**
     * A card found on this phone does not say what it had read, so nothing is taken as read: a hole the club holds
     * another figure for is put to the person, and is never written over from a copy that may be hours old. A hole the
     * club has CLEARED since (`over`, what it held when the copy was made) was read: left alone here it stays cleared and
     * is said, scored again here it is put to the person. One put back over a score this phone sent there was read as that
     * score, whoever heard of it or not: it goes, and nobody is asked (`keptOverOurOwn`). A hole set aside, or the same as the
     * club's, was read as the page shows it; a card with nothing else on it has nothing to send.
     *
     * `asked`: the holes to ask about on a card that is SIGNED (Rule 3.3b). The question is put from the card the page was drawn
     * with, and nothing is sent before the answer. To send it so as to be asked is not enough: where the club holds a score this
     * phone sent, the send goes over it unasked (`onlyOurs`), and the signature comes off. The card stays on the phone meanwhile.
     */
    takeUp: (found: Card, over: Card, asked: number[]) => {
      if (asked.length > 0) {
        open.current = { base: drawn, now: { card: drawn, revision: club.current.revision }, found: asked };
        ask?.({ mine: found, theirs: found.map((v, i) => (asked.includes(i) ? (drawn[i] ?? null) : v)) });
        push(found);
        return;
      }
      const was = (i: number) => over[i] ?? null;
      const readIt = (i: number) => clearedSince(was(i), drawn[i]) || (was(i) !== null && sameAnswer(drawn[i], was(i)) && sameAnswer(found[i], was(i)));
      const asDrawn = (i: number) =>
        isAside<KeptHole>(unheard.current, i) || sameAnswer(found[i], drawn[i]) || keptOverOurOwn<KeptHole>({ read: over, unheard: unheard.current }, found, drawn, i);
      club.current = { ...club.current, card: found.map((_, i) => (asDrawn(i) ? (drawn[i] ?? null) : readIt(i) ? was(i) : null)) };
      if (cardRevision(found) !== cardRevision(drawn) || inDoubt(found)) push(found);
    },
    /** The answers to `ask`. */
    useTheirs: () => chose("theirs"),
    keepMine: () => chose("mine"),
  };
}
