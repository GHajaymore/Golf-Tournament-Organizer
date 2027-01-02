"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useStateHere } from "./useStateHere";
import dynamic from "next/dynamic";
import type { PartnerSave } from "./GroupScoring";
import { Shell, type PlayProps } from "./PlayShell";
import { forgetUnsent, usePlayKeeper } from "./usePlayKeeper";
import { bringIntoView } from "@/lib/bring-into-view";
import { leavePlay, savePlayCard, certifyPlayCard } from "@/app/actions/play";
import { HoleByHoleCard } from "./HoleByHoleCard";
import { ChangedHole, statusWithChanged } from "./ChangedHole";
import { useClubCard, type CardQuestion, type ClubAnswer } from "./useClubCard";
import { CardConflict } from "./CardConflict";
import { CertifiedCard, OtherThanCertified, useTakenOff } from "./CertifiedCard";
import { Icon } from "./Icon";
import { ConfirmButton } from "./ConfirmButton";
import { useSecondTap } from "./useSecondTap";
import { cardGrossTotal } from "@/lib/domain/card-gross";
import { cardTotals, TOTAL_LABEL } from "@/lib/domain/card-totals";
import { computeStrokeCard, stablefordPointsForHole, modifiedStablefordForHole } from "@/lib/domain/stroke";
import { toParText } from "@/lib/domain/stroke";
import { cardPickUps, pickUpFigure } from "@/lib/domain/card-points";
import { pointsTableOf } from "@/lib/domain/points-table";
import { answersOf, figuresOf, holedIn, keptCard, marksOf, pickedUpAt, type KeptHole } from "@/lib/domain/phone-card";
import { CARD_NOT_REACHED_WORDS, CARD_OPENED_WORDS, certificateStands, certifyPrompt, opensSince, type CardOpens } from "@/lib/domain/card-approval";
import { askedNow, takenInWords } from "@/lib/domain/card-write";
import type { ShutToSpeech } from "@/lib/domain/spoken-holes";
import { cardRevision, noSignal, NOT_SIGNED_NO_SIGNAL, refusalOf, refusalThrown, setAsideWords, strokeCardKeptAs, type CardsKeptBy } from "@/lib/domain/pending-card";
import { ordered, type SaveFrom } from "@/lib/domain/save-order";
import { scoreRefusalWords } from "@/lib/domain/score-refusal";
import { cardOpen, untilItComes } from "@/lib/play-files";

/**
 * The group's parts, only for a round kept by one scorer per group. Server-drawn, so the file comes
 * with the page that needs it (`next/dynamic` preloads what the server drew — which it can only do
 * for an `import()` written HERE, inside the call). See `PlayGroupPart` for why it is one component.
 */
// ONE NAME IN BOTH PLACES (here and `PlayClient`'s FILES): without it webpack cuts two different files for the two
// callers, and the one waited for before the claim is not the one the card opens.
const GroupPart = dynamic(() =>
  untilItComes(() => import(/* webpackChunkName: "play-group" */ "./PlayGroupPart").then(({ PlayGroupPart }) => PlayGroupPart)),
);

/**
 * A round scored from a card, not against an opponent — `/play`'s stroke card.
 *
 * ITS OWN FILE (S5, 11 Dec 2026), so the code page does not wait for it; `PlayClient` opens it. The
 * pad, the marks on each hole, the queue that keeps the card on the phone and the totals are all
 * imported outright: with this file down, nothing a scorer does needs another.
 */
export function PlayCardStep(props: PlayProps) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const { role, following, refusedBy, keeperOpts, heardKeeper, onKept } = usePlayKeeper(props.group);

  useEffect(() => {
    cardOpen.now = true;
    return () => {
      cardOpen.now = false;
    };
  }, []);

  // Whether this card has been signed. Held apart from its saving, because
  // saving and signing are different statements — see the buttons.
  const [certified, setCertified] = useState(props.signed === true);
  /** Certify was pressed: the microphone stops, and nothing it heard goes in. */
  const [micStops, setMicStops] = useState(0);
  const asCertified = props.staffApproves ? "approval" : "minutes";
  /** Its player has flagged it as wrong, here, on My card or on another phone. */
  const [flagged, setFlagged] = useStateHere(props.flagged === true);
  /** Whether it still opens: the club's word, or what a card certified a moment ago says. Null: no certificate stands on it. */
  const [opens, setOpens] = useStateHere<CardOpens | null>(props.certifiedOpens ?? (props.signed ? asCertified : null));
  /** A certified card takes no score until its player opens it (Rule 3.3b(2)), flagged since or not, as on My card. */
  const shut = props.signs !== false && certificateStands(flagged ? "disputed" : certified ? "certified" : "entered", opens !== null);
  const signedNow = useSecondTap(String(shut)); // the new look: Change my card takes no tap as it comes to stand where Certify was
  /** Said, and to be taken back: once the committee approves the card it is theirs, and says so. */
  const saysFlagged = flagged && opens !== "approved";
  /** Signed: nothing found on this phone goes over it unasked. */
  const isSigned = shut || certified;
  // The player's own card, for a round with no opponent in it. Sized to the
  // ROUND rather than to what arrived, so a short stored card still draws
  // every hole the round is played over. Each hole is its figure and what was
  // said of it in one value (`KeptHole`); `card` is the figures alone.
  const [kept, setKept] = useStateHere<KeptHole[]>(() =>
    Array.from({ length: props.holes || props.pars?.length || 18 }, (_, i) => props.card?.[i] ?? null),
  );
  const card = figuresOf(kept);
  // The same card as of this instant: a save's answer may come between a press and the render that shows it.
  const cardNow = useRef(kept);
  const putCard = useCallback((next: KeptHole[]) => {
    cardNow.current = next;
    setKept(next);
  }, [setKept]);
  /** The player and the club have each changed one hole: theirs to choose, as on My card. */
  const [question, setQuestion] = useStateHere<CardQuestion | null>(null);
  /** What the club changed on this card while it was open, said until the next press. */
  const [clubChanged, setClubChanged] = useStateHere("");
  /** That line ends "Check it, then certify.": Certify on a flagged card brought it, and signed nothing. It is the filled button while the line is up. */
  const [certifyNext, setCertifyNext] = useStateHere(false);

  /**
   * "SAVES AS YOU GO" — AND NOW IT DOES (2026-09-19).
   *
   * Both views said so and neither did: every tap only changed the screen,
   * and nothing reached the server until the player pressed Save. There was
   * no copy on the phone either, so a reload, a dead spot or a closed tab
   * lost every hole since the last press. Found by the player-side audit.
   *
   * The same queue the signed-in card uses: each change is written to the
   * phone FIRST, then sent a moment later, retried when signal returns, and a
   * refusal is reported as a refusal rather than retried for ever. Called
   * here, unconditionally, because hooks cannot sit inside the view branches
   * below; each is switched on only in its own view.
   *
   * The match queue is keyed apart from the card's, so the two never share a
   * device copy.
   */
  const holeCount0 = props.holes || props.pars?.length || 18;
  // The card as the server held it when this page was drawn: every hole on it is "Sent".
  const [drawnCard] = useState(kept);
  /**
   * The round and player this page was drawn for, the phone's own card whichever card is saved. The round code's save
   * goes to the round the phone is signed in to NOW, so a tab left open on an earlier round is refused (`drawnForAnother`).
   */
  const [drawnFor] = useState(() => (props.stageId && props.playerId ? { stageId: props.stageId, playerId: props.playerId } : undefined));
  /**
   * A CARD SAVED BY ROUND CODE, the holder's own or (with `playerId`) a groupmate's, carrying the epoch and THE CARD THIS
   * PHONE READ, so the server writes only the holes this phone changed and only where the stored hole is still the one
   * read (`writeWhatChanged`). A hole the committee or the group's scorer saved since is not written over. Refused over a
   * hole both changed, it answers with the club's card; any other refusal is its words. What was SAID of each hole goes
   * beside its figure, for the card sent and the card read (A063); and which press on each hole is the last (`from`).
   */
  const saveByCode = async (sent: KeptHole[], read: KeptHole[], from: SaveFrom | undefined, playerId?: string, certificate?: "open"): Promise<ClubAnswer> => {
    const res = await savePlayCard(figuresOf(sent), {
      ...keeperOpts(),
      read: figuresOf(read),
      pickUps: marksOf(sent),
      readPickUps: marksOf(read),
      drawnFor,
      ...(from ? { from } : {}),
      ...(playerId ? { playerId } : {}),
      ...(certificate ? { certificate } : {}),
    });
    heardKeeper(res);
    const at = res.certifiedCard;
    const held = at ? keptCard(at.strokes, at.pickUps, holeCount0) : res.card ? keptCard(res.card, res.pickUps, holeCount0) : null;
    if (!res.ok) {
      if (!held) throw refusalThrown(refusalOf(res, "Couldn't save that card."));
      return { ok: false, conflict: { revision: cardRevision(answersOf(held)), strokes: held, words: res.error }, certified: res.certified, status: res.status, ...ordered(res) };
    }
    // READ BACK: the card as the row now holds it, so "Sent" is the record's word.
    const stored = held ?? keptCard([], [], holeCount0);
    return { ok: true, status: res.status, revision: cardRevision(answersOf(stored)), stored, ...ordered(res) };
  };
  /** Who keeps cards on this phone, as the list above them reads it (`KeptCards`): the code's own round and name. */
  const reader = props.keptCards?.reader;
  const keptBy: CardsKeptBy | null = reader ? { door: "code", eventId: reader.eventId, playerId: reader.playerId, round: props.roundLabel ?? "" } : null;
  // What each answer does to the card on the screen, the retry's and Certify's included: `useClubCard`.
  const cardQueue = useClubCard({
    stageId: props.stageId ?? "play",
    playerId: props.playerId ?? "code",
    kept: strokeCardKeptAs(keptBy, { stageId: props.stageId ?? "play", playerId: props.playerId ?? "code", name: props.playerName ?? "", firstHole: props.firstHole ?? 1 }),
    // Not on a phone following the group: it keeps no card to send.
    enabled: !following,
    drawn: drawnCard,
    writeNo: props.cardWriteNo,
    // A tournament that takes whole cards: kept on the phone until the last
    // hole is in, then sent on its own.
    holding: !!props.submitWhole && card.filter((h) => typeof h === "number" && h > 0).length < holeCount0,
    write: (strokes, read, _revision, from, certificate) => saveByCode(strokes, read, from, undefined, certificate),
    // Still certified, or not, and whether it still opens: the club's word, as on My card. The committee's approval is no signature of
    // the player's: one they had not signed stays unsigned, and Certify is refused with its reason. One they had signed, or flagged, is said
    // to be approved.
    status: (now, stillOpens) => {
      if (now !== "approved") setCertified(now === "certified");
      setFlagged((was) => now === "disputed" || (was && now === "approved"));
      setOpens((was) => opensSince(was, now, stillOpens, asCertified));
    },
    shown: () => cardNow.current,
    take: (taken) => {
      putCard(taken.card);
      if (taken.changed.length === 0) return;
      setClubChanged(takenInWords("Your", taken.changed, props.firstHole ?? 1));
      setCertifyNext(false);
    },
    ask: setQuestion,
  });
  /**
   * HOLES LEFT ON THE PHONE LAST TIME ARE TAKEN BACK UP AND SENT.
   *
   * The device copy only ever holds holes the server had not confirmed — it is
   * deleted the moment a send lands — so finding one means this phone has work
   * nobody else has seen: the signal died, or the tab was closed. On this
   * surface that is the whole point of keeping it, so it is picked up where it
   * was left, and goes by itself. Where the club holds another score for one of
   * those holes the player is asked (`takeUp`): the copy may be from before the
   * committee's correction. A card already SIGNED sends nothing before the answer,
   * and asks again if the page is opened first. A hole cleared here shows the club's
   * score again, and is named and not sent until it is pressed (`reopen`).
   */
  const { recovered: cardRecovered, recoveredOver: cardRecoveredOver, clearRecovered: clearCardRecovered, takeUp, reopen, forgetSent, settle: settleCard } = cardQueue;
  useEffect(() => {
    // A phone following the group keeps nothing to send: what it had left was
    // never saved, and sending it now would write over the scorer's card.
    if (following) {
      forgetSent();
      if (cardRecovered) clearCardRecovered();
      return;
    }
    if (!cardRecovered) return;
    const had = cardRecoveredOver ?? [];
    const { card: back, asked } = reopen(cardRecovered, had, isSigned);
    // Not signed, it is the send that asks. While a signed card's question stands, what the club held then stays kept.
    const first = isSigned ? asked : [];
    putCard(back);
    clearCardRecovered(first.length > 0);
    takeUp(back, had, first);
  }, [cardRecovered, cardRecoveredOver, clearCardRecovered, takeUp, reopen, forgetSent, putCard, following, isSigned]);

  /**
   * THE CARD MOVED TO ANOTHER PHONE: this one's unsent holes are forgotten —
   * its own card's queue and each partner's — because they can never be sent
   * now, and a copy left behind would go out the day this phone took the card
   * back, over everything entered since. Said in words on the line above the
   * card (`refusedSentence`).
   */
  useEffect(() => {
    if (refusedBy === null) return;
    settleCard(drawnCard);
    forgetSent();
    forgetUnsent(props.stageId ?? "play", [
      props.playerId ?? "code",
      ...(props.partners ?? []).map((p) => p.id),
    ]);
    // Once, when the refusal arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refusedBy]);

  /**
   * A MEDAL, ON THE SURFACE THAT ONLY KNEW ABOUT MATCHES.
   *
   * Same grid the console's own entry screen uses — `HoleByHoleCard` is
   * presentational and calls back, so this owns the strokes and the save and
   * the two screens cannot come to draw a card differently.
   *
   * The save goes through `savePlayCard`, which writes through the same
   * `writeScorecard` the console does: one set of rules about validation,
   * partial cards, conflicts, certification and freezing a round's
   * handicaps, rather than a second copy on this side.
   */
  const holeCount = props.holes || props.pars?.length || 18;
  const filledHoles = card.filter((h) => typeof h === "number" && h > 0).length;
  const cardComplete = filledHoles === holeCount;
  /** On a flagged card Change my card is the filled button, and Certify the outlined one, as on My card. */
  const changeLeads = shut && saysFlagged && !(certifyNext && clubChanged !== "");
  const pars = props.pars ?? [];
  /**
   * The figures THIS ROUND is won on, computed the way the console does.
   *
   * `computeStrokeCard` with the server-resolved shots, and `cardTotals` to
   * decide which of its numbers to print — one reader for both, so the card
   * on the phone and the card on the desk cannot disagree about the same
   * round. Modified Stableford is scored on the Modified table, which is why
   * the format is passed rather than inferred.
   */
  // The handicap here is 0 and the strokes are the server's `shots`; a card
  // without a stroke index gives none rather than a fraction of one a hole.
  const table = pointsTableOf(props.scoringBasis, props.roundFormat);
  const pickedUp = cardPickUps(kept, table);
  const totals = computeStrokeCard(card, pars, 0, props.strokeIndex ?? [], {
    shotsPerHole: props.shots,
    pointsForHole: table === "modified" ? modifiedStablefordForHole : stablefordPointsForHole,
    // A pick-up, and a blank on a closed round, as the board counts them.
    unholed: { table, pickedUp, over: props.roundOver === true, holes: holeCount },
  });
  const shown = cardTotals(props.scoringBasis ?? "gross", props.roundFormat);
  const figure = (t: (typeof shown)[number]): string | number =>
    t === "gross"
      ? (cardGrossTotal({ strokes: card, pickedUp, holes: holeCount })?.total ?? "—")
      : t === "net"
        ? totals.net || "—"
        : t === "points"
          ? totals.points
          : toParText(totals.toPar);

  /** The question as it stands: a hole scored again under it shows the new score. */
  const open = question && askedNow(question, kept);
  /** Whether a spoken score may go on this card: none may on one certified while it was said. */
  const shutAs: ShutToSpeech = opens === "approved" ? "approved" : shut ? "certified" : "";
  const certifyCard = () => {
    setError("");
    setMicStops((n) => n + 1);
    startTransition(async () => {
      // Save first: signing a card the server has not seen would certify
      // numbers nobody stored. Same order as the console's own card, and a hole
      // still on its way goes before it (`saveNow`): the last hole is tapped
      // and the card signed in one breath.
      let failed = "Couldn't save that card.";
      try {
        const signed = await cardQueue.certify((shown) => {
          failed = "Couldn't certify that card. Press Certify again.";
          return certifyPlayCard(drawnFor, shown);
        }, shut);
        // Signing says these scores are right (Rule 3.3b), so the player reads what the club changed before they sign it.
        if (signed === "changed") {
          // With a hole missing there is no Certify, and nobody is told to (ruled 26 Dec 2026): asked of the card just taken in.
          if (figuresOf(cardNow.current).every((s) => s !== null)) {
            setClubChanged((said) => said.replace(/Check it\.$/, "Check it, then certify."));
            setCertifyNext(shut);
          }
        } else if (signed === "not-saved") setError(failed);
        else if (signed === "signed") {
          setClubChanged("");
          setCertified(true);
          setFlagged(false);
        } else if (signed !== "asking") setError(signed.refused);
      } catch (e) {
        setError(noSignal(e) ? NOT_SIGNED_NO_SIGNAL : scoreRefusalWords(e) || failed);
      }
    });
  };
  const ownDoing = useTakenOff({
    stageId: props.stageId ?? "play",
    playerId: props.playerId ?? "code",
    status: open || props.signs === false || opens === "approved" ? "" : flagged ? "disputed" : certified ? "certified" : "entered",
    card: kept,
    firstHole: props.firstHole ?? 1,
    say: setClubChanged,
  });
  /** [[Change my card]], as on My card: a press, and never in the queue. A question over the certified card is answered by it too. */
  const changeCard = () => {
    setError("");
    setClubChanged("");
    startTransition(async () => {
      ownDoing(true);
      try {
        await cardQueue.change();
        setClubChanged((said) => said || CARD_OPENED_WORDS);
      } catch (e) {
        ownDoing(false);
        setError((!noSignal(e) && scoreRefusalWords(e)) || CARD_NOT_REACHED_WORDS);
      }
    });
  };

  /**
   * TRY AGAIN THROUGH THE QUEUE, not beside it (2026-10-25). It saved by hand
   * and left the queue holding the refusal, so the marks and the card line
   * could disagree with the save that had just worked. Back into the queue,
   * the card is kept on the phone, sent, read back and marked like any tap.
   */
  const saveCard = () => {
    setError("");
    cardQueue.push([...cardNow.current]);
  };

  /** An answer to the question: what the club had changed before it is done with, read or not. */
  const chosen = (answer: () => void) => () => {
    setClubChanged("");
    answer();
  };

  /** One hole of this phone's own card, onto the phone now and to the server a moment later. */
  const setMine = (hole: number, value: KeptHole) => {
    const next = Array.from({ length: holeCount }, (_, i) => cardNow.current[i] ?? null);
    next[hole] = value;
    putCard(next);
    // Onto the phone now, to the server a moment later. The line on what the club changed stays while nobody can have read it.
    if (!cardQueue.pressed(hole, next)) setClubChanged("");
  };

  /**
   * A GROUPMATE'S CARD, kept by this phone as the group's scorer
   * (2026-11-05): the same save, saying whose card it is. Refused in words when
   * the card has moved to another phone, like the scorer's own.
   */
  const savePartnerByCode: PartnerSave = (_stage, partnerId, sent, _revision, read, from) => saveByCode(sent, read, from, partnerId);
  const keepsTheGroup = role === "keeper" && (props.partners?.length ?? 0) > 0;
  const bar =
    props.group && role ? (
      <GroupPart part="bar" view={props.group} role={role} refusedBy={refusedBy} boardHref={props.boardHref} onKept={onKept} />
    ) : null;
  const header = (
    <div style={{ marginBottom: 14 }}>
      <div className="page-kicker">{props.roundLabel} · {props.eventName}</div>
      <h1 style={{ fontSize: 22, margin: "5px 0 0", fontFamily: "var(--font-heading)" }}>
        {props.playerName}
      </h1>
      <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 14 }}>
        {/* Says which kind of round this is, because the surface used to
            claim every round was a match. */}
        {following ? "Your group's card, as it is kept." : keepsTheGroup ? "Your group's cards, hole by hole." : "Your own card, hole by hole."}{" "}
        {following
          ? ""
          : props.submitWhole
            ? "Your organizer wants the full round submitted at the end."
            : "Saves as you go."}
      </p>
    </div>
  );
  const leave = () => startTransition(async () => { await leavePlay(); window.location.reload(); });
  // The new look: Sign out asks first. What stands over it gets shorter as it is answered, and it came up under a second tap.
  const signOut = props.frame ? (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
      <ConfirmButton label="Sign out" title="Sign out" icon="sign-out" confirmLabel="Yes, sign out" keepLabel="Stay" className="btn btn-ghost" onConfirm={leave} />
    </div>
  ) : (
    <button
      type="button"
      className="btn btn-ghost"
      style={{ alignSelf: "flex-start", marginTop: 12 }}
      onClick={leave}
    >
      Sign out
    </button>
  );

  /* ── Another phone keeps the group's card: follow it, read-only ── */
  if (following && props.group) {
    return (
      <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
        {header}
        {bar}
        <GroupPart part="follow" view={props.group} holes={holeCount} firstHole={props.firstHole ?? 1} pars={pars} check={props.endCheck} onSigned={cardQueue.signed} />
        {signOut}
      </Shell>
    );
  }

  return (
    <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
      {header}
      {bar}

      <div className="card elev-sm" style={{ gap: 10 }}>
        <div style={{ display: "flex", gap: 14, fontSize: 15, flexWrap: "wrap" }}>
          {/* The figure the round is decided on leads, because that is the
              one being read. `cardTotals` puts points first on a Stableford
              for exactly that reason. */}
          {shown.map((t, i) => (
            <span key={t} className={i === 0 ? undefined : "text-muted"}>
              {/* Three figures' room from the first hole: a total that grew from 9 to 10, or 99 to 100, wrapped
                  this line on a small phone and slid the score keys below it under the thumb that pressed. */}
              <b style={{ display: "inline-block", minWidth: "3ch", fontVariantNumeric: "tabular-nums" }}>{figure(t)}</b> {TOTAL_LABEL[t].toLowerCase()}
            </span>
          ))}
          {/* Never progress the server refused: under a refusal the holes are on this phone only. In the count's
              place and never beside it, so a refusal wraps nothing either. */}
          <span className="text-muted" style={{ marginLeft: "auto", minWidth: "11ch", textAlign: "right" }}>
            {cardQueue.status.tone === "warn" ? "Not saved" : `${filledHoles}/${holeCount} holes`}
          </span>
        </div>

        {keepsTheGroup ? (
          <GroupPart
            part="keep"
            stageId={props.stageId ?? "play"}
            holes={holeCount}
            pars={pars}
            yards={props.yards ?? []}
            strokeIndex={props.strokeIndex ?? []}
            me={{ id: props.playerId ?? "me", name: props.playerName ?? "You", shotsOn: (h: number) => props.shots?.[h] ?? 0, signed: shut }}
            myStrokes={kept}
            onSetMine={setMine}
            mySeenOn={cardQueue.seenOn}
            mySync={cardQueue.holes}
            myRefusal={cardQueue.refusal}
            myShutAs={shutAs}
            stopMic={micStops}
            partners={props.partners ?? []}
            holding={(s) => !!props.submitWhole && s.filter((v) => typeof v === "number" && v > 0).length < holeCount}
            firstHole={props.firstHole ?? 1}
            showVoice={props.voiceEntry ?? true}
            pointsTable={table}
            savePartner={savePartnerByCode}
            keptBy={keptBy}
          />
        ) : (
        <HoleByHoleCard
          /* WITH THE SHOTS (2026-10-04). The totals above came off
             `props.shots` and the hole never showed them, so a partner
             scoring their own net round by its code could not see where
             their strokes fell — two on the 1st, on the host's card, and
             nothing on their own. The same numbers, on the hole. */
          players={[{ id: "me", name: props.playerName ?? "You", shotsOn: (h: number) => props.shots?.[h] ?? 0, signed: shut }]}
          cards={{ me: card }}
          pars={pars}
          yards={props.yards ?? []}
          strokeIndex={props.strokeIndex ?? []}
          holes={holeCount}
          firstHole={props.firstHole ?? 1}
          // A score somebody put in: the hole was holed out in it, whatever the figure (A063).
          onSet={(_id, hole, value) => setMine(hole, holedIn(value))}
          meId="me"
          showVoice={props.voiceEntry ?? true}
          // Where each hole is — on this phone, sent, or not sent — from the queue itself.
          sync={cardQueue.holes}
          refusal={cardQueue.refusal}
          shutAs={() => shutAs}
          stopMic={micStops}
          // STABLEFORD PICK-UP (Rule 21.1b, 2026-10-08) — the round code is
          // how the charity day's Stableford is scored, so a player here may
          // pick up exactly as on their own card: net double bogey recorded,
          // the worst points of the table, the card finished. It is a pick-up
          // because it was pressed, never because of the figure.
          {...(table
            ? {
                pickedUp: { me: pickedUp },
                seenPickedUp: (_id: string, hole: number) => {
                  const seen = cardQueue.seenOn(hole);
                  return seen && cardPickUps([seen.value], table)[0];
                },
                onPickUp: (_id: string, hole: number, on: boolean) => {
                  const figure = pickUpFigure(pars, props.shots ?? [], hole, holeCount);
                  if (on && figure === null) return;
                  setMine(hole, on ? pickedUpAt(figure) : null);
                },
              }
            : {})}
        />
        )}

        {/* The club and the player each changed one hole: the same chooser as My card, above the line and the
            button that mean nothing until it is answered. Brought into view, as a refusal is. */}
        {open && (
          <div ref={bringIntoView}>
            {shut ? (
              <OtherThanCertified mine={open.mine} theirs={open.theirs} firstHole={props.firstHole ?? 1} opens={opens ?? asCertified} busy={pending} onKeep={chosen(cardQueue.useTheirs)} onChange={changeCard} />
            ) : (
              <CardConflict
                said={question?.said}
                mine={open.mine}
                theirs={open.theirs}
                pars={pars}
                firstHole={props.firstHole ?? 1}
                busy={pending}
                onKeepMine={chosen(cardQueue.keepMine)}
                onTakeTheirs={chosen(cardQueue.useTheirs)}
              />
            )}
          </div>
        )}
        {clubChanged && (
          <p role="status" style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>
            {clubChanged}
          </p>
        )}
        <ChangedHole over={cardQueue.over} firstHole={props.firstHole ?? 1} />
        {/* Its own line, which a press on another hole does not take away: it stays until this hole is pressed. */}
        {setAsideWords(cardQueue.aside, null, props.firstHole ?? 1).map((line) => (
          <p key={line} role="status" style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>
            {line}
          </p>
        ))}

        {/* Where the card is — the same words the signed-in card uses, and the
            same words as the marks on each hole above. Not a held card's under the question over a certified one: it asks
            the same again, and says that there is a choice where there may be none. */}
        <p role="status" style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>
          {shut && open && cardQueue.status.held
            ? ""
            : cardQueue.status.tone === "idle"
            ? cardQueue.over.length > 0
              ? statusWithChanged(cardQueue.status, { over: cardQueue.over, firstHole: props.firstHole ?? 1 })
              : filledHoles > 0
              ? `${cardQueue.status.label} — ${filledHoles} of ${holeCount} holes in`
              : ""
            : cardQueue.status.label}
        </p>
        {/* Only when the server said no: a way to try again by hand. */}
        {cardQueue.status.tone === "warn" && !question && (
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={saveCard}>
            Try saving again
          </button>
        )}

        {/* SIGNING IT — Rule 3.3b, and the half this surface did not have.
            Without it every card a field submitted with a Round Code
            arrived at the committee reading "Not certified yet" and landed
            in "needs attention", where the only control is "Approve
            anyway": the same screen citing the rule above the button that
            overrides it. Measured on 2026-09-10.

            A separate, deliberate act, exactly as it is on the signed-in
            card. Saving is bookkeeping; certifying is a statement that
            these hole scores are right.

            It APPEARS with the last hole, as on `/me/card` (2026-10-05): the
            "n/18 holes" figure above says how far there is to go, and a
            greyed button under the pad for the whole round said nothing it
            did not. Never on an unfinished card — certifying one would claim
            holes nobody played were right. */}
        {/* A casual card is done when its holes are — no signature. */}
        {props.signs === false && cardComplete && (
          <p style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>
            <Icon name="check" /> Every hole in — that&rsquo;s your card. Change a score any time if
            it&rsquo;s wrong.
          </p>
        )}
        {shut && !open && <CertifiedCard opens={opens ?? asCertified} flagged={saysFlagged} lead={changeLeads} complete={cardComplete} busy={pending} onChange={changeCard} frame={props.frame ? { hold: signedNow } : undefined} />}
        {/* On a card flagged after it was certified it takes the flag back. */}
        {props.signs !== false && cardComplete && (!shut || (saysFlagged && !open)) && (
        <>
        <button
          type="button"
          className={changeLeads ? "btn btn-secondary" : "btn btn-primary"}
          disabled={pending || !!question}
          onClick={certifyCard}
          style={{ minHeight: 52 }}
        >
          <Icon name="check" /> Certify my card
        </button>
        {/* WHAT HAPPENS NEXT, and it is not the same in the two kinds of
            round. "The committee accepts it after that" is true under staff
            approval and false under player confirmation — where the card is
            final the moment it is signed and nobody is going to look at it.

            `createMatch` sets a casual round to player confirmation and says
            why in its own words: "there is no committee to approve a card
            that both players just agreed on standing on the 18th green".
            The screen was telling those two the opposite, and it started
            being read by them the moment a quick round began issuing Round
            Codes. */}
        <p className="text-muted" style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>
          {certifyPrompt(cardComplete, holeCount, !!props.staffApproves)}
        </p>
        </>
        )}
        {/* Brought into view: Certify is the last thing on the card, often at the very foot of a
            phone's screen, and a refusal drawn under it was below the fold (Firefox, 2026-10-21). */}
        {error && (
          <p role="alert" ref={bringIntoView} style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> {error}
          </p>
        )}
      </div>

      {signOut}
    </Shell>
  );
}
