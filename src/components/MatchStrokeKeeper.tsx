"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStateHere } from "./useStateHere";
import type { ReactNode } from "react";
import { usePendingCard } from "./usePendingCard";
import { CardConflict } from "./CardConflict";
import { bringIntoView } from "@/lib/bring-into-view";
import { ConcessionBeneath } from "./ConcessionBeneath";
import { HoleByHoleCard } from "./HoleByHoleCard";
import { matchStandingText, resolveMatch, storedMatchStart } from "@/lib/domain/match";
import { matchSideLabels } from "@/lib/domain/match-sides";
import { ChangedHole, statusWithChanged } from "./ChangedHole";
import { useSaidOver } from "./useSaidOver";
import { adoptStored, askedAbout, heldForTheClubWords, matchWord, takenInWords, type CardCell, type PairNames } from "@/lib/domain/card-write";
import { MATCH_CHANGED_WHILE_SPEAKING } from "@/lib/domain/spoken-holes";
import { refusalThrown, withChanged } from "@/lib/domain/pending-card";
import {
  fitCard,
  keptAs,
  laidOver,
  matchCardOver,
  matchCardQuestion,
  matchCardSender,
  namesOnTheCopy,
  queuedFor,
  queuedForThisDraw,
  sendAsMade,
  type DrawnSides,
  type KeptAt,
  type MatchCardSave,
  type QueuedMatchCard,
} from "@/lib/domain/match-card-base";
import { DrawnAgainNote, DrawThisPageAgain, OpenMatch, ToldOfACopy, type Told } from "./DrawnAgainNote";
import { cardGrossTotal } from "@/lib/domain/card-gross";
import type { KeptMatch, MatchStrokeCard } from "@/lib/services/match-card";

/**
 * A MATCH KEPT ON STROKE CARDS (2026-10-19) — the other half of Ajay's ruling
 * "provide both options for organizer to decide while setting up". Where the
 * organizer chose stroke cards for a round (`matchKeptBy`), the player enters
 * their own ball's strokes, one hole at a time, on the same grid the medal
 * card uses (`HoleByHoleCard`), and the app works out who won each hole from
 * both cards, shots included. Where the round is tapped, `MatchKeeper` is the
 * card instead; a round is never both.
 *
 * PICKED UP (C3, 12 Dec 2026). In a side's match a partner out of the hole has no score on it, and where whole cards are
 * entered after the round his could never be sent: every hole wanted a score. His card now says Picked up, as the desk's
 * does, and a hole picked up is a hole finished. A singles card has no such press: there the hole is conceded.
 *
 * Shared by the round-code page and the player app, like `MatchKeeper`: each
 * hands in its own save, which answers a refusal in words.
 */
export function MatchStrokeKeeper(props: MatchStrokeKeeperProps) {
  /** The match was drawn again while somebody was speaking: said above the key, for the card they spoke for is gone. Until the next score. */
  const [spokeForAnother, setSpokeForAnother] = useState(false);
  // One ball's card in one match and no other's: see `TapCard` in MatchKeeper.
  return (
    <>
      {spokeForAnother && (
        <p role="status" style={{ margin: "0 0 12px", fontSize: 14, lineHeight: 1.45 }}>
          {MATCH_CHANGED_WHILE_SPEAKING}
        </p>
      )}
      <StrokeCard key={`${props.match.id}:${props.sides.ids.join(":")}:${props.holderId}`} {...props} onSpokenForAnother={setSpokeForAnother} />
    </>
  );
}

type MatchStrokeKeeperProps = {
  match: KeptMatch;
  /** The pair this page draws, whether the match was drawn again, and whose phone this is: as `MatchKeeper`'s. */
  sides: DrawnSides;
  drawnAgain: boolean;
  kept: KeptAt | null;
  card: MatchStrokeCard;
  holes: number;
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  firstHole: number;
  voiceEntry?: boolean;
  /** Whole cards only, where the tournament asks for the full round at the end. */
  submitWhole?: boolean;
  stageId: string;
  /** Whose ball this is, for the phone's own copy of the card. */
  holderId: string;
  holderName: string;
  /** Whose ball this is, by name, where the phone keeps several of a side's: said of a card of theirs. Left out: the reader's own. */
  ballOf?: string;
  roundLabel?: string;
  eventName?: string;
  /** Answers its refusal in words, and the card as its row holds it after the write (the read-back). */
  save: MatchCardSave<CardCell>;
  otherMatches?: Array<{ href: string; label: string }>;
  next?: ReactNode;
  footer?: ReactNode;
};

function StrokeCard(props: MatchStrokeKeeperProps & { onSpokenForAnother: (is: boolean) => void }) {
  const holeCount = props.holes || props.pars.length || 18;
  // The card as the server held it when this was drawn: every hole on it is "Sent".
  const [drawn] = useState<CardCell[]>(() => Array.from({ length: holeCount }, (_, i) => props.card.strokes[i] ?? null));
  // THE SCREEN AND ITS BASE ARE ONE STATE, so they can never be read at different moments. `base` is the card as the
  // server last said it held it: moved on by each accepted save, and the screen takes that card in with it.
  const [screen, setScreen] = useStateHere<{ cells: CardCell[]; base: CardCell[] }>(() => ({
    cells: drawn,
    base: drawn,
  }));
  /** The screen as of this instant, for a refusal that comes back between a press and its render. */
  const now = useRef(screen);
  now.current = screen;
  /** The card the club holds, where somebody else scored a hole this phone also scored: the person is asked. */
  const [asked, setAsked] = useStateHere<{ theirs: CardCell[]; /** By index, as the club named them. */ disputed?: number[] } | null>(null);
  /** The match as it is now, where a save was refused because this page draws the pair before. */
  const [openNow, setOpenNow] = useStateHere<string | null>(null);
  /** A copy made for another pair is on its way: this card takes no score until the club answers. */
  const [forAnotherPair, setForAnotherPair] = useStateHere<{ names: PairNames | null } | null>(null);
  /** What the club said of a copy that was not this card's. It stays, above a card that is open again. */
  const [told, setTold] = useStateHere<Told | null>(null);
  /** The club took that copy: the match holds that pair again, and this page is the old one. */
  const [pageIsOld, setPageIsOld] = useStateHere(false);
  // One sender for the life of the card: it remembers what the server last answered, which holes are its own and the order of its presses.
  const [sender] = useState(() => matchCardSender<CardCell>(drawn, holeCount, { writeNo: props.card.writeNo }));
  // After every drawing of this screen: what came in is there to be read from now.
  useLayoutEffect(() => sender.onScreen());
  /** What the club changed on this card, said until a score pressed after it could be read. */
  const [cameIn, setCameIn] = useStateHere("");
  const card = screen.cells;
  /** Holes whose score here is an older press than what the club holds: said until that hole is entered again. */
  const said = useSaidOver(card);
  const changed = { over: said.over, firstHole: props.firstHole };
  const pickedUp = card.map((v) => v === "P");
  const strokes = card.map((v) => (typeof v === "number" ? v : null));
  // A hole picked up is a hole finished, not one still to enter: the server's own rule for a whole card.
  const filled = card.filter((v) => v === "P" || (typeof v === "number" && v > 0)).length;
  // Onto the phone first, to the server a moment later — the queue every card uses. Each queued card carries the
  // read it was BUILT FROM (`QueuedMatchCard`), never the newest one.
  const page = { sides: props.sides, drawnAgain: props.drawnAgain };
  /** Whose phone this is, what the match is called and whose ball it is, for every copy kept on it. */
  const whose = keptAs(props.kept, { matchId: props.match.id, kind: "scores", holder: props.holderName, firstHole: props.firstHole });
  /** A card of this match, saying whose it is and where it was made: what the club holds is told to the queue so too, because the queue may send that card itself (`late`). */
  const stamped = (next: { strokes: CardCell[]; read: CardCell[] }): QueuedMatchCard<CardCell> => queuedFor<CardCell>(next, props.sides, whose);
  /** Every score leaves this card so, and with what was sent before it and never answered for. */
  const queued = (next: { strokes: CardCell[]; read: CardCell[] }): QueuedMatchCard<CardCell> => sender.copyOf(stamped(next));
  const queue = usePendingCard<QueuedMatchCard<CardCell>>({
    stageId: props.stageId,
    playerId: `${props.holderId}:${props.match.id}`,
    // A copy for another pair is not this match's to hold back.
    holding: !forAnotherPair && !!props.submitWhole && filled < holeCount,
    drawnFrom: stamped({ strokes: drawn, read: drawn }),
    kept: whose,
    refusedIs: "again",
    keepsTheAnswer: false,
    cells: (v) => v.strokes,
    send: async (value) => {
      if (!queuedForThisDraw(value, page)) {
        // A copy for another pair: nothing of it goes on this card, whatever the answer, and it is sent past this card's sender.
        // A refusal that was the last word lets this card open.
        const other = await sendAsMade<CardCell>({ save: props.save, matchId: props.match.id, copy: value, holes: holeCount });
        if (!other.ok) {
          queue.letGoOrThrow(other, value);
          setTold({ words: other.error, open: other.open });
        }
        setForAnotherPair(null);
        if (other.ok) setPageIsOld(true);
        const { base } = now.current;
        return { serverHolds: stamped({ strokes: base, read: base }), theirsWins: true };
      }
      // Sent with the read it was built on, lifted past this phone's own landed saves (`readAfterOwnSaves`), so a
      // correction pressed while the last save was out is not refused against this phone's own hole.
      const res = await sender({ save: props.save, matchId: props.match.id, value });
      if (!res.ok) setOpenNow(res.open ?? null);
      // The server says WHY it refused, and that sentence is shown — at the hole
      // and on the card's line (`usePendingCard().refusal`), not a generic one.
      if (!res.ok && res.theirs) {
        const { cells } = now.current;
        // A hole put back over this phone's own unheard score is nobody's question: it counts as read, and goes with either answer.
        const read = res.putBack?.(cells, now.current.base) ?? now.current.base;
        now.current = { cells, base: read };
        setScreen(now.current);
        const base = sender.reading(cells, read);
        if (matchCardQuestion({ shown: cells, base, theirs: res.theirs, disputed: res.disputed })) {
          setAsked({ theirs: res.theirs, disputed: res.disputed });
          return "held";
        }
        // Typed to agree while it was out: there is nothing to ask, and the rest goes on from the card as it stands.
        goOn(matchCardOver(adoptStored<CardCell>(cells, base, res.theirs), res.theirs), []);
        return "gone on";
      }
      if (!res.ok) throw refusalThrown(res);
      setAsked(null);
      said.add(res.changed);
      // The screen takes in the card the server returned (another phone's hole appears here too) and the base moves on.
      if (res.serverHolds) takeIn(res.adopt(now.current.cells, now.current.base), res.serverHolds, [], res.changed?.map((h) => h.index));
      // READ BACK: the card as its row now holds it. Another phone's holes it brought back do not make it unsent.
      return res.serverHolds
        ? { serverHolds: stamped({ strokes: res.serverHolds, read: res.serverHolds }), theirsWins: res.theirsWins }
        : "sent";
    },
  });
  const { recovered, takeUp, push } = queue;
  useEffect(() => {
    if (!recovered) return;
    // It is pushed below on either road, so it stays on the phone until that push has written over it.
    takeUp();
    // Made for a pair the match no longer holds: sent to the club as it was made, and never laid on this card (n13).
    if (!queuedForThisDraw(recovered, page)) {
      const copy: QueuedMatchCard<CardCell> = Array.isArray(recovered)
        ? { strokes: fitCard<CardCell>(recovered as CardCell[], holeCount), read: fitCard<CardCell>([], holeCount) }
        : recovered;
      setForAnotherPair({ names: namesOnTheCopy(copy) });
      push(copy);
      return;
    }
    // A copy kept by an older build is the strokes alone; its read is the card as drawn.
    const kept = Array.isArray(recovered) ? { strokes: recovered as CardCell[], read: drawn } : recovered;
    const back = Array.from({ length: holeCount }, (_, i) => kept.strokes?.[i] ?? null);
    const found = sender.remembers({ ...kept, strokes: back, read: fitCard(kept.read ?? drawn, holeCount) });
    // Where the club already holds what was entered here, that is what has been read of it.
    const read = found.map((was, i) => (back[i] === drawn[i] ? drawn[i] : was));
    setScreen({ cells: back, base: read });
    push(queued({ strokes: back, read }));
    // Whose page this is cannot change under a mounted card (`key`), so `page` and `queued` are not named.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recovered, takeUp, push, setScreen, sender, holeCount, drawn]);

  // A card the club refused for good, still kept on this phone: shown and never sent, as `MatchKeeper`'s is.
  const { notTaken, showNotTaken } = queue;
  useEffect(() => {
    if (!notTaken) return;
    if (!queuedForThisDraw(notTaken.copy, page)) {
      setTold({ words: notTaken.words });
      return;
    }
    const laid = laidOver<CardCell>(notTaken.copy, drawn, holeCount);
    if (!laid) return;
    setScreen(laid);
    // The next score sends its holes again: with the order they were pressed in, or with none where the copy says none.
    sender.tookUp({ strokes: laid.cells, from: notTaken.copy.from });
    showNotTaken(queued({ strokes: laid.cells, read: laid.base }));
    // Read once, as the card opens. Whose page this is cannot change under a mounted card (`key`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notTaken]);

  /**
   * THE ONE WAY THE CLUB'S CARD COMES ONTO THIS ONE (27 Dec 2026): what stood on each hole is read off this moment, and a hole that now
   * shows another score is said. `chosen`: the holes the person has just answered about. `over`: those said at the hole already.
   */
  function takeIn(cells: CardCell[], base: CardCell[], chosen: readonly number[], over: readonly number[] = []) {
    const { cells: had } = now.current;
    sender.drawnOver(had, cells, chosen);
    const theirs = cells.flatMap((v, index) => {
      const was = had[index] ?? null;
      return v === was || chosen.includes(index) || over.includes(index) ? [] : [{ index, now: v, had: was, both: false }];
    });
    now.current = { cells, base };
    setScreen(now.current);
    if (theirs.length > 0) setCameIn(takenInWords(props.ballOf ? `${props.ballOf}’s` : props.card.sideBall ? "Your side’s" : "Your", theirs, props.firstHole));
  }
  /** The card to go on with, having read the club's own: on the screen and in the queue in one breath. */
  function goOn(next: QueuedMatchCard<CardCell>, chosen: readonly number[]) {
    sender.holds(next.read, now.current.base);
    setAsked(null);
    takeIn(next.strokes, next.read, chosen);
    push(queued(next));
  }
  /** One hole of this card: a score, picked up, or nothing. */
  function put(hole: number, value: CardCell) {
    if (forAnotherPair) return;
    props.onSpokenForAnother(false);
    setOpenNow(null);
    // The cells and the base of ONE moment, and that moment is now, as `MatchKeeper`'s are: a spoken score comes seconds after its
    // render was drawn, and built on that one it took off the screen, and out of the queue, a hole tapped meanwhile (26 Dec 2026).
    const { cells, base } = now.current;
    const nextCard = Array.from({ length: holeCount }, (_, i) => cells[i] ?? null);
    nextCard[hole] = value;
    if (!sender.pressed(hole, value)) setCameIn("");
    said.pressed(hole);
    // The read goes with the card: the base those cells were built on, never the newest one (`s.base`).
    setScreen({ cells: nextCard, base });
    now.current = { cells: nextCard, base };
    // A save still out, or one whose answer was lost, may have changed the hole just put back: the read says so (`reading`).
    queue.push(queued({ strokes: nextCard, read: sender.reading(nextCard, base) }));
  }
  const question = asked && matchCardQuestion({ shown: card, base: sender.reading(card, screen.base), theirs: asked.theirs, disputed: asked.disputed });

  const [sideA, sideB] = matchSideLabels(props.match);
  const padded = Array.from({ length: holeCount }, (_, i) => props.match.holes[i] ?? null);
  const standing = resolveMatch(padded, storedMatchStart(padded, props.match.startHole ?? 1));

  return (
    <>
      <div style={{ marginBottom: 14 }}>
        {(props.roundLabel || props.eventName) && (
          <div className="page-kicker">
            {[props.roundLabel, props.eventName].filter(Boolean).join(" · ")}
          </div>
        )}
        <h1 style={{ fontSize: 22, margin: "5px 0 0", fontFamily: "var(--font-heading)" }}>
          {props.match.aName} <span className="text-muted" style={{ fontSize: 15 }}>vs</span> {props.match.bName}
        </h1>
        <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 14 }}>
          {props.card.sideBall ? "Your side's card" : "Your own card"}, hole by hole. The app works out who won each
          hole from both cards{props.card.sideBall ? "" : ", shots included"}.
        </p>
      </div>

      {forAnotherPair && (
        <DrawnAgainNote spoken lines={[heldForTheClubWords({ kind: "scores", was: forAnotherPair.names, word: props.kept?.matchWord ?? matchWord("other") })]} />
      )}
      {told && <ToldOfACopy told={told} page={props.sides} />}
      {pageIsOld && <DrawThisPageAgain />}

      {question && (
        <div ref={bringIntoView} style={{ marginBottom: 14 }}>
          <CardConflict
            mine={question.mine}
            theirs={question.theirs}
            pars={props.pars}
            firstHole={props.firstHole}
            onKeepMine={() => {
              // Each hole asked about is said again, by somebody who has now seen the club's.
              sender.again(question.mine, askedAbout(question));
              setCameIn("");
              goOn(question.keep, askedAbout(question));
            }}
            onTakeTheirs={() => {
              // The club's, said by somebody who has seen both: a press too, where this phone's own may still land.
              sender.theirs(askedAbout(question), question.mine, question.take.strokes, now.current.base);
              setCameIn("");
              goOn(question.take, askedAbout(question));
            }}
          />
        </div>
      )}

      <div className="card elev-sm" style={{ gap: 10 }}>
        <div style={{ display: "flex", gap: 14, fontSize: 15, flexWrap: "wrap" }}>
          <span>
            <b>{cardGrossTotal({ strokes, pickedUp, holes: holeCount })?.total ?? "—"}</b> gross
          </span>
          <span className="text-muted" style={{ marginLeft: "auto" }}>
            {filled}/{holeCount} holes
          </span>
        </div>

        {/* Where the match stands, worked out from both cards once both are in. */}
        {/* Two lines' room, held: it goes from a sentence to "1 up" when a save answers, above the score keys. */}
        <p role="status" style={{ margin: 0, fontSize: 15, lineHeight: 1.4, minHeight: "2.8em", fontWeight: 600 }}>
          {standing.played === 0
            ? "The match starts once both cards have a hole."
            : standing.complete
              ? `Match over: ${matchStandingText(standing, sideA, sideB)}.`
              : matchStandingText(standing, sideA, sideB)}
        </p>
        <ConcessionBeneath match={props.match} holes={padded} />

        <HoleByHoleCard
          players={[{ id: "me", name: props.holderName, shotsOn: (h: number) => props.card.shots[h] ?? 0 }]}
          cards={{ me: strokes }}
          pars={props.pars}
          yards={props.yards}
          strokeIndex={props.strokeIndex}
          holes={holeCount}
          firstHole={props.firstHole}
          startHole={props.match.startHole ?? 1}
          // The match is drawn again, as the club has just said: a score said for the pair before is nobody's on this card.
          onSet={(_id, hole, value, bySpeech) => (bySpeech && (forAnotherPair || openNow) ? MATCH_CHANGED_WHILE_SPEAKING : put(hole, value))}
          {...(props.card.pickUps
            ? {
                pickedUp: { me: pickedUp },
                onPickUp: (_id: string, hole: number, on: boolean) => put(hole, on ? "P" : null),
                seenPickedUp: (_id: string, hole: number) => {
                  const seen = sender.seenOn(hole);
                  return seen && seen.value === "P";
                },
              }
            : {})}
          meId="me"
          showVoice={props.voiceEntry ?? true}
          // Where each hole is — on this phone, sent, or not sent — from the queue itself.
          // While a copy for another pair is on its way the queue holds THAT card, and none of it is this one's.
          sync={forAnotherPair ? undefined : withChanged(queue.holes, said.over.map((h) => h.index))}
          refusal={queue.refusal}
          readOnly={!!forAnotherPair}
          onMicLost={() => props.onSpokenForAnother(true)}
        />

        {cameIn && (
          <p role="status" style={{ fontSize: 14, margin: 0, lineHeight: 1.5, overflowWrap: "anywhere" }}>
            {cameIn}
          </p>
        )}
        <ChangedHole {...changed} />

        <p role="status" style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>
          {statusWithChanged(queue.status, changed)}
        </p>
        {openNow && <OpenMatch name={openNow} />}
        {standing.complete && props.next}
      </div>

      {props.otherMatches && props.otherMatches.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          {props.otherMatches.map((o) => (
            <a key={o.href} href={o.href} className="btn btn-name btn-secondary">
              {o.label}
            </a>
          ))}
        </div>
      )}
      {!standing.complete && props.next && <div style={{ marginTop: 12 }}>{props.next}</div>}
      {props.footer}
    </>
  );
}
