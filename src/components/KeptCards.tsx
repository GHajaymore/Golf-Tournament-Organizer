"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { onKeptChange, usePendingCard, type PendingCard } from "./usePendingCard";
import { holesNamed } from "@/lib/domain/hole-number";
import { changedElsewhereWords, sameHole, type AnyHole, type CardCell, type SaidOver } from "@/lib/domain/card-write";
import { KEPT_COPY_CERTIFIED_WORDS, type CardOpens } from "@/lib/domain/card-approval";
import { dateWordsFor, fieldsAt, writeDate } from "@/lib/domain/date-words";
import { DEFAULT_LOCALE } from "@/lib/domain/locale";
import {
  clearedOffThePageWords,
  keptCardWords,
  keptCopiesFor,
  notSentYetWords,
  removeKept,
  savedAfterAllWords,
  strandedCardsFor,
  strandedCopiesFor,
  type MatchesOnThePage,
  type NotSentYet,
  type RoundCardsOnThePage,
  type StrandedMatchCopy,
  type StrandedStrokeCopy,
} from "@/lib/domain/kept-copies";
import { saidOnTheCopy, sendAsMade, type MatchCardSave, type MatchDoors, type QueuedMatchCard } from "@/lib/domain/match-card-base";
import {
  forgetSentAndOrder,
  keptCopy,
  refusalOf,
  refusalThrown,
  sendFate,
  type KeptAs,
  type KeptCopy,
  type KeptReader,
  type RefusalMarks,
  type SendOutcome,
} from "@/lib/domain/pending-card";
import { answerOf, answersOf, figuresOf, keptCard, marksOf, type KeptHole } from "@/lib/domain/phone-card";
import type { PickUpMark } from "@/lib/domain/pick-up-mark";
import { ordered, type SaveFrom } from "@/lib/domain/save-order";
import type { HoleResult } from "@/lib/domain/types";

/** When the club did not take it, on the club's clock: "14:05 on Sat 19 Dec". Null where the record's moment cannot be read. */
function clubTimeOf(at: string, zone: string, locale: string): string | null {
  const words = dateWordsFor(locale) ?? dateWordsFor(DEFAULT_LOCALE);
  const fields = fieldsAt(new Date(at), zone || undefined);
  return words && fields ? `${writeDate(words, "time", fields)} on ${writeDate(words, "weekdayDay", fields)}` : null;
}

const NONE: readonly string[] = [];
const NOT_SENT = "Not sent yet: on this phone only";
const TOLD = "Not saved: the club has been told";
/** One record, whichever reading of the phone it came from. */
const recordId = ({ at, matchId, kind, holder, by, told }: KeptCopy): string => [at, matchId, kind, holder, by.door, by.stageId, told ?? ""].join("|");

/** One of these: a heading, whose match, and what is said of it. Long names stand in every line, so every line wraps. */
function Block({ heading, lines, good = false, children }: { heading: string; lines: readonly string[]; /** Nothing is wrong: the club has it. */ good?: boolean; children?: ReactNode }) {
  return (
    <section
      aria-label={heading}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        minWidth: 0,
        margin: "12px 0",
        padding: "10px 12px",
        borderRadius: "var(--radius-md)",
        background: `color-mix(in srgb, ${good ? "var(--color-accent)" : "var(--color-warning)"} 14%, transparent)`,
      }}
    >
      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.4, fontWeight: 700 }}>
        <Icon name={good ? "check-circle" : "warning-circle"} /> {heading}
      </p>
      {lines.filter(Boolean).map((line, i) => (
        <p key={line} style={{ margin: 0, fontSize: 14, lineHeight: 1.5, fontWeight: i === 0 ? 600 : undefined, overflowWrap: "anywhere" }}>
          {line}
        </p>
      ))}
      {children}
    </section>
  );
}

/** One press, and no question: whatever it puts away, the club has. */
function GotIt({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn btn-primary" style={{ minHeight: 44, alignSelf: "flex-start" }} onClick={onClick}>
      Got it
    </button>
  );
}

/**
 * The club took it after all. Got it draws the page again, so the match is on it: this page was drawn when it was not. `changed`: but
 * for these holes, where what was pressed here is older than what the club holds.
 */
function Saved({ match, words, changed, onDone }: { match: string; words: string; changed: string; onDone: () => void }) {
  const router = useRouter();
  return (
    <Block heading={changed ? "Saved, but not every hole" : "Saved: the club has it"} lines={[match, changed || words]} good={!changed}>
      <GotIt
        onClick={() => {
          onDone();
          router.refresh();
        }}
      />
    </Block>
  );
}

/** A copy as this page says it and answers for it: the match in the copy's own words, and `by` the person the page is open as, so a reload under that name shows the answer. */
function keptAsRead({ stageId, matchId, kind, copy }: StrandedMatchCopy, reader: KeptReader): KeptAs {
  const { matchWord, holder, firstHole } = saidOnTheCopy(copy);
  const { door, eventId, playerId } = reader;
  return {
    by: { door, eventId, playerId, stageId: reader.door === "code" ? reader.stageId : stageId },
    matchId,
    kind,
    matchWord: matchWord ?? null,
    holder: holder ?? null,
    firstHole: firstHole ?? 1,
  };
}

/** Not at the club, and what becomes of it. Nothing to press: the page sends it by itself, or the round code's page does. */
function NotSent({ found, reader, now }: { found: StrandedMatchCopy; reader: KeptReader; now: NotSentYet }) {
  const kept = keptCopy(keptAsRead(found, reader), { copy: found.copy, words: "", at: "" });
  const { match, held } = keptCardWords(kept);
  // Whose strokes they are is said to anybody but the ball's own player.
  const holder = found.ball === reader.playerId ? null : kept.holder;
  return <Block heading={NOT_SENT} lines={[match, notSentYetWords({ kind: kept.kind, names: kept.names, holder }, now), held]} />;
}

/** The tapped card's door, answering as the one sender reads it. */
const tapped =
  (doors: MatchDoors): MatchCardSave<HoleResult> =>
  async (matchId, cells, read, seen, madeIn, from) => {
    const answer = await (from ? doors.holes(matchId, cells, read, seen, madeIn, from) : doors.holes(matchId, cells, read, seen, madeIn));
    return answer.ok ? { ok: true, card: answer.holes, ...ordered(answer) } : { ...refusalOf(answer, "Couldn't save."), ...ordered(answer) };
  };

/** The stroke card's. `ball`: whose strokes they are, said at the round code, where one phone may keep another player's. */
const strokesOf =
  (doors: MatchDoors, ball: string | null): MatchCardSave<CardCell> =>
  (matchId, cells, read, seen, madeIn, from) =>
    ball ? doors.scores(matchId, cells, read, seen, madeIn, from, ball) : from ? doors.scores(matchId, cells, read, seen, madeIn, from) : doors.scores(matchId, cells, read, seen, madeIn);

/** What the queue is told of one copy (`usePendingCard`), but for the two things that are the same of every copy with no card on the page. */
type Queue<T> = {
  stageId: string;
  playerId: string;
  drawnFrom: T | null;
  cells: (copy: T) => readonly unknown[];
  kept: KeptAs;
  copyKept?: (copy: T) => unknown;
  send: (copy: T) => Promise<SendOutcome<T>>;
};
/** How it was answered, and the one way off the queue where the phone's store would not keep that. */
type SentFromHere = Pick<PendingCard<unknown>, "answered" | "clearRecovered">;

/**
 * SENT FROM HERE, WITH NO CARD ON THE PAGE: a card's own queue, for a match's copy and for a round's alike. With no card to put right, a
 * plain refusal is the last word (`refusedIs`), and an answer is kept until it has been read (`keepsTheAnswer`).
 */
function useSentFromHere<T>(key: string, onSettled: (key: string) => void, queue: Queue<T>): SentFromHere {
  const { recovered, takeUp, push, answered, clearRecovered } = usePendingCard<T>({
    ...queue,
    refusedIs: "kept",
    keepsTheAnswer: true,
  });
  /** Put back in the queue ONCE, as it was found: its own pair, where it was made and whose it is. A page that was only opened changes none of that. */
  const pushed = useRef(false);
  useEffect(() => {
    if (!recovered || pushed.current) return;
    pushed.current = true;
    takeUp();
    push(recovered);
  }, [recovered, takeUp, push]);

  const settled = answered?.fate === "taken" || answered?.fate === "forgotten";
  useEffect(() => {
    if (settled) onSettled(key);
  }, [settled, onSettled, key]);
  return { answered, clearRecovered };
}

/** What such a copy says of itself: the club has it, the club has been told, or `unsent`, and why. */
function AsAnswered({
  sent,
  match,
  saved,
  changed,
  onDone,
  unsent,
}: {
  sent: SentFromHere;
  match: string;
  /** Said once the club has taken it, and `changed` where it has another score on a hole of it. */
  saved: string;
  changed: string;
  onDone: () => void;
  unsent: (now: NotSentYet) => ReactNode;
}) {
  const { answered, clearRecovered } = sent;
  const fate = answered?.fate;
  if (fate === "taken") return <Saved match={match} words={saved} changed={changed} onDone={onDone} />;
  if (fate === "forgotten") {
    // The phone's store would not keep the answer, so the copy is still in the queue: put away with the answer, or it is sent for ever.
    return (
      <Block heading={TOLD} lines={[match, answered?.words ?? ""]}>
        <GotIt
          onClick={() => {
            clearRecovered();
            onDone();
          }}
        />
      </Block>
    );
  }
  const words = answered?.words ?? "";
  // Refused for good, and the store would not keep it: it stays in the queue, and goes again when the page is opened.
  const now: NotSentYet = answered?.waits ? { is: "waits", why: words } : answered?.wait === "code" ? { is: "code" } : answered?.wait === "later" || fate === "kept" ? { is: "later", why: words } : { is: "sending" };
  return <>{unsent(now)}</>;
}

type Copy = StrandedMatchCopy["copy"];
type FromCopy = {
  found: StrandedMatchCopy;
  reader: KeptReader;
  doors: MatchDoors;
  /** The club has answered and this block says so until Got it: a page drawn again by itself never takes it away. */
  onSettled: (key: string) => void;
  onDone: (key: string) => void;
};

/**
 * A COPY STILL TO BE SENT, FOR A MATCH THIS PAGE DOES NOT DRAW (24 Dec 2026): shown, sent once as it was made, and answered.
 * Only a card on the screen sent its copy, and a final drawn again takes the card away: the hole sat on the phone, nobody was
 * told, and the club never heard of it.
 *
 * It is a card's queue with no card (`useSentFromHere`): the copy pushed back as it was found, and the one sender for a copy that is
 * not the page's (`sendAsMade`). Once the answer is on the phone the copy is off the queue, so this is drawn no
 * more and the record is listed in its place; it draws the answer itself only where there is no record: taken, or a full store.
 */
function StrandedCopy({ found, reader, doors, onSettled, onDone }: FromCopy) {
  const { key, stageId, id, matchId, kind, ball } = found;
  const kept = keptAsRead(found, reader);
  /** The holes the club did not take from it, though it took the rest: said with the answer. */
  const [changed, setChanged] = useState("");
  const sent = useSentFromHere<Copy>(key, onSettled, {
    stageId,
    playerId: id,
    drawnFrom: null,
    cells: (copy) => copy.strokes,
    kept,
    send: async (copy) => {
      const asMade = { matchId, copy, holes: Math.max(copy.strokes.length, copy.read.length) };
      const res =
        kind === "holes"
          ? await sendAsMade<HoleResult>({ ...asMade, copy: copy as QueuedMatchCard<HoleResult>, save: tapped(doors) })
          : await sendAsMade<CardCell>({ ...asMade, copy: copy as QueuedMatchCard<CardCell>, save: strokesOf(doors, reader.door === "code" ? ball : null) });
      if (!res.ok) throw refusalThrown(res);
      const stored: (AnyHole | null)[] = res.serverHolds ?? copy.strokes;
      const over = (res.notIn ?? []).flatMap((index): SaidOver[] => (sameHole(copy.strokes[index] ?? null, stored[index] ?? null) ? [] : [{ index, mine: copy.strokes[index] ?? null, now: stored[index] ?? null }]));
      const names = copy.names ?? ["the first side", "the other side"];
      setChanged(changedElsewhereWords(over, copy.firstHole ?? 1, kind === "holes" ? { a: names[0], b: names[1] } : null));
      // Another phone's holes on the stored card do not make this one unsent.
      return { serverHolds: { ...copy, strokes: stored }, theirsWins: true };
    },
  });
  const copy = keptCopy(kept, { copy: found.copy, words: "", at: "" });
  return (
    <AsAnswered
      sent={sent}
      match={keptCardWords(copy).match}
      saved={savedAfterAllWords(copy, reader.door === "me" ? "your" : "this phone's")}
      changed={changed}
      onDone={() => onDone(key)}
      unsent={(now) => <NotSent found={found} reader={reader} now={now} />}
    />
  );
}

/** One stroke card for the club, exactly as it was made: whose, what was read, and which press on each hole was the last. */
export type RoundCardSent = {
  stageId: string;
  playerId: string;
  /** Whose phone made it. */
  by: string;
  card: (number | null)[];
  read: (number | null)[];
  pickUps: PickUpMark[];
  readPickUps: PickUpMark[];
  from: SaveFrom | undefined;
};
/** The club's door for one, and its answer: the card as it stands, where it says it. Not ok with a card: somebody else scored one of these holes, or the club cleared them with the round. `disputed`: which, by number. `certified`: not ok, because the card is certified. */
export type RoundCardDoor = (sent: RoundCardSent) => Promise<{ ok: boolean; error?: string; certified?: CardOpens; card?: (number | null)[]; pickUps?: PickUpMark[]; notIn?: number[]; clearedByTheClub?: true; disputed?: number[] } & RefusalMarks>;

/**
 * STROKES STILL TO BE SENT FOR A PLAYER THIS PAGE DRAWS NO CARD FOR (24 Dec 2026): one moved out of the scorer's group, withdrawn, or
 * with the card approved since. A match's copy above, for a card of a round: the same queue, sent once as it was made, and answered.
 * The club puts them on the card or says why not, and then it has the figures on its record (`services/scores-not-taken.ts`).
 */
function StrandedStrokes({ found, send, onSettled, onDone }: { found: StrandedStrokeCopy; send: RoundCardDoor } & Pick<FromCopy, "onSettled" | "onDone">) {
  const { key, stageId, playerId, kept, from } = found;
  const [changed, setChanged] = useState("");
  const inFull = (card: KeptHole[]) => ({ strokes: card, read: found.read ?? [], from });
  const sent = useSentFromHere<KeptHole[]>(key, onSettled, {
    stageId,
    playerId,
    drawnFrom: found.read,
    cells: answersOf,
    kept,
    copyKept: inFull,
    send: async (card) => {
      const read = card.map((_, i) => found.read?.[i] ?? null);
      const res = await send({ stageId, playerId, by: kept.by.playerId, card: figuresOf(card), read: figuresOf(read), pickUps: marksOf(card), readPickUps: marksOf(read), from });
      const stored = res.card ? keptCard(res.card, res.pickUps, card.length) : null;
      // The copy itself is the queue's, and goes once the answer is on the phone.
      const forget = () => {
        try {
          forgetSentAndOrder(stageId, playerId, localStorage);
        } catch {
          /* a blocked store holds none */
        }
      };
      if (!res.ok) {
        // A round the club cleared stays cleared, so no later try changes that: whose card it was, and the scores kept to be read out or removed.
        if (stored && !res.clearedByTheClub) throw refusalThrown({ error: "Somebody else has scored one of these holes since.", wait: "later" });
        // The door's own words of it are the player's at their card. There is none here, and the reader is mostly somebody else.
        const cleared = res.clearedByTheClub && res.disputed?.length ? clearedOffThePageWords(kept, res.disputed) : null;
        // Nor is there a button here to change a certified card with, so its words are the list's too.
        const words = cleared ?? (res.certified ? KEPT_COPY_CERTIFIED_WORDS : null);
        const no = refusalOf(words ? { ...res, error: words } : res, "Couldn't save that card.");
        if (sendFate(no, "kept") !== "again") forget();
        throw refusalThrown(no);
      }
      forget();
      const now = stored ?? card;
      const over = holesNamed(res.notIn, card.length).flatMap((index): SaidOver[] => {
        const [mine, stands] = [answerOf(card[index]), answerOf(now[index])];
        return mine === stands ? [] : [{ index, mine, now: stands }];
      });
      setChanged(changedElsewhereWords(over, kept.firstHole ?? 1));
      return { serverHolds: now, theirsWins: true };
    },
  });
  const copy = keptCopy(kept, { copy: inFull(found.card), words: "", at: "" });
  const { match, held } = keptCardWords(copy);
  return (
    <AsAnswered
      sent={sent}
      match={match}
      saved={savedAfterAllWords(copy, `${kept.holder ?? "that player"}'s`)}
      changed={changed}
      onDone={() => onDone(key)}
      unsent={(now) => <Block heading={NOT_SENT} lines={[match, notSentYetWords(copy, now), held]} />}
    />
  );
}

/**
 * WHAT THIS PHONE HOLDS THAT THE CLUB DOES NOT, above whatever the page draws: the match may be gone, and then no card is drawn
 * for it again. In words and never as cells, which invite a tap. Two kinds, and what is not sent yet stands above the rest:
 *
 *   still in the queue   for a match this page does not draw (`strandedCopiesFor`, 24 Dec 2026): sent from here (`StrandedCopy`)
 *   answered             the club did not take it (n13, 23 Dec 2026): never sent again. Either the club HAS every figure, and one
 *                        press puts its answer away; or this phone holds the only copy, which goes when the player removes it
 *                        and at no other time
 *
 * A stroke card of a round is listed the same, for a player this page draws no card for (`strandedCardsFor`). My match lists its
 * matches and My card its cards; the round code's page, which is both, lists both.
 *
 * Drawn after the page is live: the server has no phone to read, so its page and the first one here agree on nothing at all.
 * `reader` is null where nobody is named (a round code not opened yet, a viewer who is not in the field): nothing is listed.
 */
export function KeptCards({
  reader,
  zone,
  locale,
  mine = NONE,
  offered = null,
  doors,
  cards,
}: {
  reader: KeptReader | null;
  /** The club's time zone, "" where it has not said. */
  zone: string;
  locale: string;
  /** The club's doors for a match card. None: nothing can be sent from here, so no copy still to be sent is listed. */
  doors?: MatchDoors;
  /** The stroke cards this page draws, and the club's door for one it does not. None: this page is not about them, and lists none. */
  cards?: RoundCardsOnThePage & { send: RoundCardDoor };
} & Partial<MatchesOnThePage>) {
  const [kept, setKept] = useState<KeptCopy[]>([]);
  const [asking, setAsking] = useState<string | null>(null);
  const [stranded, setStranded] = useState<StrandedMatchCopy[]>([]);
  const [strokes, setStrokes] = useState<StrandedStrokeCopy[]>([]);
  /** Answered, and said here until Got it: by its key. Read as the phone is read, and drawn from: the two at once. */
  const [settled, setSettled] = useState<readonly string[]>(NONE);
  const settledNow = useRef<readonly string[]>(NONE);
  const settle = useCallback((next: readonly string[]) => {
    settledNow.current = next;
    setSettled(next);
  }, []);

  const readAgain = (): void => {
    try {
      setKept(reader ? keptCopiesFor(reader, localStorage, offered) : []);
    } catch {
      setKept([]); // A phone that will not be read lists nothing.
    }
    let found: StrandedMatchCopy[] = [];
    try {
      if (reader && doors) found = strandedCopiesFor(reader, { mine, offered }, localStorage);
    } catch {
      // The same: and it sends nothing.
    }
    // One that is answered is off the phone, or its match is on the page now. It is still to be read.
    setStranded((was) => [...found, ...was.filter((one) => settledNow.current.includes(one.key) && !found.some(({ key }) => key === one.key))]);
    let cardsFound: StrandedStrokeCopy[] = [];
    try {
      if (reader && cards) cardsFound = strandedCardsFor(reader, cards, localStorage);
    } catch {
      // And again.
    }
    setStrokes((was) => [...cardsFound, ...was.filter((one) => settledNow.current.includes(one.key) && !cardsFound.some(({ key }) => key === one.key))]);
  };
  const latestRead = useRef(readAgain);
  latestRead.current = readAgain;

  // Read again when the person or the round is another one, or the page draws other matches: by what they say, not by the object.
  const who = JSON.stringify(reader);
  const knows = JSON.stringify([mine, offered, cards?.stageId, cards?.drawn]);
  const readFor = useRef(who);
  useEffect(() => {
    if (readFor.current !== who) {
      readFor.current = who;
      setAsking(null);
      settle(NONE);
    }
    latestRead.current();
  }, [who, knows, settle]);
  // And when a card on this same screen has written to it.
  useEffect(() => onKeptChange(() => latestRead.current()), []);

  const remove = (record: KeptCopy): void => {
    try {
      removeKept(record, localStorage);
    } catch {
      // Still there, and still listed.
    }
    setAsking(null);
    readAgain();
  };
  const onSettled = useCallback((key: string) => settle([...settledNow.current.filter((one) => one !== key), key]), [settle]);
  const onDone = (key: string): void => {
    settle(settledNow.current.filter((one) => one !== key));
    setStranded((was) => was.filter((one) => one.key !== key));
    setStrokes((was) => was.filter((one) => one.key !== key));
  };

  const answeredHere = (one: { key: string }) => settled.includes(one.key);
  const unsentFirst = [...stranded.filter((one) => !answeredHere(one)), ...stranded.filter(answeredHere)];
  const strokesFirst = [...strokes.filter((one) => !answeredHere(one)), ...strokes.filter(answeredHere)];
  const listed = kept.filter(({ kind }) => (kind === "card" ? !!cards : !!doors || !cards));
  return (
    <>
      {reader && cards && strokesFirst.map((found) => <StrandedStrokes key={found.key} found={found} send={cards.send} onSettled={onSettled} onDone={onDone} />)}
      {reader &&
        doors &&
        unsentFirst.map((found) =>
          found.sends ? (
            <StrandedCopy key={found.key} found={found} reader={reader} doors={doors} onSettled={onSettled} onDone={onDone} />
          ) : (
            <NotSent key={found.key} found={found} reader={reader} now={{ is: "shown" }} />
          ),
        )}
      {listed.map((record) => {
        const id = recordId(record);
        const { match, held } = keptCardWords(record);
        if (record.told) {
          return (
            <Block key={id} heading={TOLD} lines={[match, record.words]}>
              <GotIt onClick={() => remove(record)} />
            </Block>
          );
        }
        const when = clubTimeOf(record.at, zone, locale);
        const lines = [match, record.words, held, when ? `Not taken by the club at ${when}.` : "", "The club does not have this. Show this screen to the club. It will not be sent again."];
        return (
          <Block key={id} heading="Not saved: kept on this phone only" lines={lines}>
            {asking === id ? (
              <>
                <p role="status" style={{ margin: 0, fontSize: 14, lineHeight: 1.5, fontWeight: 600 }}>
                  Remove this card from this phone? The club does not have it.
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button type="button" className="btn btn-secondary" style={{ minHeight: 44 }} onClick={() => remove(record)}>
                    Remove
                  </button>
                  <button type="button" className="btn btn-primary" style={{ minHeight: 44 }} onClick={() => setAsking(null)}>
                    Keep
                  </button>
                </div>
              </>
            ) : (
              <button type="button" className="btn btn-secondary" style={{ minHeight: 44, alignSelf: "flex-start" }} onClick={() => setAsking(id)}>
                Remove from this phone
              </button>
            )}
          </Block>
        );
      })}
    </>
  );
}
