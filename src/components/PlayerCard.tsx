"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useStateHere } from "./useStateHere";
import Link from "next/link";
import { useSeenOnce } from "./useSeenOnce";
import { HoleByHoleCard } from "@/components/HoleByHoleCard";
import { ScorecardTable, type CardBrand } from "@/components/ScorecardTable";
import { saveScorecard, certifyScorecard, disputeScorecard } from "@/app/actions/tournament";
import { ChangedHole, statusWithChanged } from "@/components/ChangedHole";
import { useClubCard, type CardQuestion } from "@/components/useClubCard";
import { CardConflict } from "@/components/CardConflict";
import { CertifiedCard, OtherThanCertified, useTakenOff } from "@/components/CertifiedCard";
import { RuleCite } from "@/components/RuleCite";
import { toParText } from "@/lib/domain/stroke";
import { askedNow, sameHole, takenInWords } from "@/lib/domain/card-write";
import { cardStoppedWords, micPressed, micStoppedWords, NOTHING_PUT_IN, spokenOver, spokenShutWords, type ShutToSpeech, type SpokenFrom, type StoppedBy } from "@/lib/domain/spoken-holes";
import { SpokenLeft, useSpokenLeft } from "./SpokenLeft";
import { holeNumber } from "@/lib/domain/hole-number";
import { cardGrossTotal } from "@/lib/domain/card-gross";
import { ordered } from "@/lib/domain/save-order";
import { cardRevision, clearedSince, GROUP_KEPT_ON_PHONE, noSignal, NOT_FLAGGED_NO_SIGNAL, NOT_SIGNED_NO_SIGNAL, partnersHoldUnsent, refusalOf, refusalThrown, setAsideWords, stillAsked, strokeCardKeptAs, type CardsKeptBy } from "@/lib/domain/pending-card";
import { cardPickUps, pickUpFigure, type PointsTable } from "@/lib/domain/card-points";
import { answersOf, figuresOf, holedIn, keptCard, marksOf, pickedUpAt, saysMore, type KeptHole } from "@/lib/domain/phone-card";
import { cardWorking, strokesOnHole, type HandicapParts, type Working } from "@/lib/domain/figure-working";
import { FigureWhy } from "./FigureWhy";
import { useFormatting } from "./ClubFormatting";
import { CARD_NOT_REACHED_WORDS, CARD_OPENED_WORDS, certificateStands, certifyPrompt, LOCKED_CARD_REFUSAL, opensSince, type CardOpens } from "@/lib/domain/card-approval";
import { scoreRefusalWords } from "@/lib/domain/score-refusal";
import type { DrawnFor } from "@/lib/domain/card-drawn-for";
import { Icon } from "./Icon";
import { MicNote } from "./MicNote";
import { bringIntoView } from "@/lib/bring-into-view";
import { startDictation, type Dictation } from "@/lib/dictation";
import { parseStrokesTranscript, strokesStop } from "@/lib/domain/spoken-figures";
import { ConfirmButton } from "./ConfirmButton";
import { useSecondTap } from "./useSecondTap";
import { GroupScoring, type GroupPartner } from "./GroupScoring";
import type { PinSheet } from "@/lib/domain/pin-sheet";

/**
 * A player's own card, on a phone, outdoors, mid-round.
 *
 * Deliberately thinner than the console's StrokePlayEntry: no player picker
 * and no tee-group switch. What it does offer, since 2026-09-19, is the three
 * ways the club asked for: tap hole by hole, SAY the hole ("four", or "Marcus
 * five, me four"), or TYPE the whole card in one line — and, where the
 * published tee sheet put this player in a group, keep the group's cards on
 * this one phone (`GroupScoring`). Signing stays each player's own.
 *
 * Three things this screen has to do that the old one did not:
 *
 *   1. Show where the round stands, always. A player taps a score and
 *      immediately wants "so what am I?" — and was getting no answer at all
 *      without leaving for the board. Gross, to par, net and thru now sit
 *      above the hole and never move.
 *   2. Save itself. There was a Save button, and a Save button on a golf
 *      course is a round lost to a phone that went in a pocket. Every tap
 *      writes, and the screen says which state that write is in — the same
 *      sticky, honest reporting the console's entry card uses, for the same
 *      reason: a failed write and a successful one otherwise look identical.
 *   3. Say what a shot is worth. The strokes this player receives on each hole
 *      come from the SERVER, resolved off their tee and the round's allowance.
 *      Net worked out on the phone from a roster Index is arithmetic the
 *      tournament will not agree with.
 *
 * Certify stays a button, and stays deliberate. Saving is bookkeeping;
 * certifying is a statement under Rule 3.3b that these hole scores are right.
 */
export function PlayerCard(props: PlayerCardProps) {
  // One player's card in one round and no other's. It is all state, and the page is drawn again by every save: the save of
  // the last hole drew the next round's heading over these scores, and Certify signed them as that round's (13 Dec 2026).
  return <OneCard key={`${props.stageId}:${props.playerId}`} {...props} />;
}

type PlayerCardProps = Parameters<typeof OneCard>[0];

function OneCard({
  eventId,
  stageId,
  playerId,
  playerName,
  roundLabel,
  courseName = "",
  venueIsHome = false,
  holes,
  pars,
  yards,
  strokeIndex,
  shotsPerHole = [],
  playingHandicap = 0,
  handicapParts = null,
  tee = null,
  status,
  certifiedOpens,
  brand,
  initialStrokes,
  initialRevision = "",
  initialWriteNo,
  savePartial = true,
  staffApproves = true,
  signs = true,
  partners = [],
  startHole = 1,
  pointsTable = null,
  roundOver = false,
  voiceEntry = true,
  pins = [],
  firstHole = 1,
  rulesHref,
  frame,
}: {
  frame?: boolean; // the player's new look, read by the page (`playerFrameShown`): Change my card stands clear of Certify, and takes no tap as it comes
  /**
   * This tournament's own rules page, folded into the card's one "Rules"
   * line beside the Rules of Golf citation. The page used to print it as a
   * link of its own under the card — two rule links, two lines, on the
   * screen a player reads between shots (Ajay, 2026-10-05).
   */
  rulesHref?: string;
  /** Where the holes are cut today — the committee's pin sheet. Empty for none. */
  pins?: PinSheet;
  /** The course's number for the first hole on this card — 10 on a back nine (`firstHoleOf`). */
  firstHole?: number;
  /**
   * The organizer's "Voice entry" setting (Play settings): "Let scores be
   * dictated out loud instead of typed". Off, the card offers no microphone
   * anywhere — "Say the card" and the hole view's mic both go — and the card
   * is typed. It was saved, templated and never read until 2026-09-27, so a
   * club that switched it off still handed every player a mic.
   */
  voiceEntry?: boolean;
  /**
   * The Stableford table this round is decided on, or null for a strokes
   * round. On a points round the card shows its POINTS — the one figure the
   * round is won on — through `cardPoints`, the board's own arithmetic.
   */
  pointsTable?: PointsTable | null;
  /**
   * The round is closed (`skinsRoundClosed`): no more holes are coming, so a
   * blank hole scores as the board scores it (`cardPoints`, -3 on Modified).
   */
  roundOver?: boolean;
  /**
   * The rest of the foursome on the round's PUBLISHED tee sheet, whose cards
   * this player may keep (`services/group-cards.ts` — the same rule
   * `saveScorecard` enforces). Empty means a card for one, as before.
   */
  partners?: GroupPartner[];
  /** Where this player’s group teed off, so the card opens on the hole they are playing. */
  startHole?: number;
  /** The tournament. With it each card kept here says beside its copy whose it is and who keeps it (`strokeCardKeptAs`). */
  eventId?: string;
  stageId: string;
  playerId: string;
  playerName: string;
  roundLabel: string;
  /** The round's venue, when it is not simply the tournament's. */
  courseName?: string;
  /** Whether that course is the club's own — decides whether the club's mark
   *  heads the card or is named beneath the course. */
  venueIsHome?: boolean;
  holes: number;
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  /** Handicap strokes received per hole, allocated on the server. */
  shotsPerHole?: number[];
  /** The Playing Handicap those strokes add up to, for the header. */
  playingHandicap?: number;
  /**
   * What that playing handicap was priced from (`state.strokeHandicapPartsFor`),
   * for the net's working — "95% of your course handicap of 14.73, rounded
   * once". Null leaves the working at the strokes received.
   */
  handicapParts?: HandicapParts | null;
  /**
   * Which set this card was scored from.
   *
   * The one thing a golfer checks before they hit, and the thing that
   * explains their shots — slope belongs to the tee. Resolved on the server
   * through the tee policy and the player’s flight.
   */
  tee?: { name: string; rated: boolean } | null;
  status: string;
  /** Whether the player may still open it, by the club's clock as the page was drawn. Absent: no certificate stands on it. */
  certifiedOpens?: CardOpens;
  /** The club's mark, for the head of the card — the badge that is on the
   *  paper one. Optional; an unbranded card simply has no header. */
  brand?: CardBrand | null;
  /** The card as already returned. Opening blank and then saving would erase
   *  a round that was half entered on the ninth tee. Each hole is its figure
   *  and what was said of it (`KeptHole`); plain figures are a card nobody has
   *  marked. */
  initialStrokes: KeptHole[];
  /**
   * The revision of the card this screen was rendered from.
   *
   * Sent with every save so the server can refuse one that would land on
   * top of somebody else's change. Empty means an unconditional write, so
   * a caller that has not been given one behaves exactly as before.
   */
  initialRevision?: string;
  /** The club's number for that card, 0 where nobody has begun one: what each save says it has seen (`useClubCard`). */
  initialWriteNo?: number;
  /**
   * Whether this viewer may send a half-filled card — `mayReportPartialCard`,
   * resolved on the server, which is the same rule `saveScorecard` enforces.
   *
   * Default true so nothing that does not pass it changes behaviour. Under
   * `scoreEntryWindow: "after"` it is false for a player, and the card is then
   * kept on the phone until it is finished rather than sent hole by hole into
   * a refusal the screen reads as a failure.
   */
  savePartial?: boolean;
  /**
   * Whether a committee is going to look at this card once it is signed, from
   * the round's own `scoreApproval` setting.
   *
   * Default TRUE, which is the safe direction: a caller that has not been
   * updated keeps promising the review, and the failure mode of getting it
   * wrong that way is a club being told about its own committee. The other
   * default would quietly stop every club medal mentioning the review that is
   * genuinely coming.
   */
  staffApproves?: boolean;
  /**
   * Whether this card is signed at all — false on a casual round
   * (`signsCards`), which then has no certify, no dispute and no Rule 3.3b
   * cite. Default true, the direction that keeps a tournament's signature.
   */
  signs?: boolean;
}) {
  // Each hole's figure and what was said of it, in one value (`KeptHole`); `strokes` is the figures alone.
  const [kept, setKept] = useStateHere<KeptHole[]>(() =>
    Array.from({ length: holes }, (_, i) => initialStrokes[i] ?? null),
  );
  const strokes = useMemo(() => figuresOf(kept), [kept]);
  const [pending, startTransition] = useTransition();
  const [state, setState] = useStateHere(status);
  const asCertified = staffApproves ? "approval" : "minutes";
  /** Whether it still opens: the club's word, or what a card certified a moment ago says. Null: no certificate stands on it. */
  const [opens, setOpens] = useStateHere<CardOpens | null>(certifiedOpens ?? (status === "certified" ? asCertified : null));
  /** Hole by hole for the round; the full card for checking it after. */
  const [view, setView] = useState<"hole" | "card">("hole");
  /** Keeping score for yourself, or for the whole group on this phone. */
  const [who, setWho] = useState<"me" | "group">("me");
  /**
   * THE GROUP'S HOLES ARE ON THIS PHONE, NOT SENT. Read after the page is drawn (an effect), never while drawing it: the
   * server has no store, so a read in the render would be a different screen from the browser's. Read again each time
   * Me comes back, which is when the group's queue has had its chance to send.
   */
  const [groupKept, setGroupKept] = useState(false);
  const partnerKey = partners.map((p) => p.id).join(",");
  useEffect(() => {
    if (who !== "me") return;
    try {
      setGroupKept(partnersHoldUnsent(stageId, partnerKey ? partnerKey.split(",") : [], (k) => window.localStorage.getItem(k)));
    } catch {
      setGroupKept(false);
    }
  }, [who, stageId, partnerKey]);
  /** The full card's microphone, and what it heard. See the button below. */
  const [listening, setListening] = useState(false);
  // The recogniser in flight, so a second tap on "Listening…" actually stops
  // it. It only reset the button, and the mic went on listening until it gave
  // up by itself — a button that says it has stopped while the phone still
  // hears the player.
  const dictationRef = useRef<Dictation | null>(null);
  /** What the full card's microphone heard, and why any microphone here stopped or put nothing in. */
  const [listenHint, setListenHint] = useStateHere("");
  /** What this speech starts from, fixed as the microphone was pressed; null once nothing heard may go in (`spoken-holes.ts`). */
  const speech = useRef<SpokenFrom<KeptHole> | null>(null);
  /** Nothing heard from here goes in, what a browser hands over after it was stopped included. */
  const dropSpeech = (by: StoppedBy): boolean => {
    if (speech.current === null) return false;
    speech.current = null;
    dictationRef.current?.stop();
    setListening(false);
    setListenHint(micStoppedWords(by));
    return true;
  };
  // She left this page: a score that saves itself is never put in where nobody can read what was heard.
  useEffect(
    () => () => {
      speech.current = null;
      dictationRef.current?.stop();
    },
    [],
  );
  /** Certify was pressed: the hole's own microphone stops too. */
  const [micStops, setMicStops] = useState(0);
  /** What was said and is not on the card: until that hole is pressed, or reads it. */
  const spoken = useSpokenLeft(() => kept);
  // The "Read your 18 scores down the card" line, until the mic has been used
  // once on this phone — the same key the hole view's "Or say it" uses.
  const micHint = useSeenOnce("mic-hint");
  const [error, setError] = useStateHere("");
  /**
   * THE COMMITTEE APPROVED THE CARD WHILE THIS SCREEN WAS OPEN, learnt from a refusal (19 Dec 2026). There is nothing left to sign or
   * flag, so neither is offered. The card is NOT drawn as approved from here: the scores on this phone may not be the ones they
   * approved. A reload draws theirs.
   */
  const [approvedSince, setApprovedSince] = useStateHere(false);
  const errorRef = useRef<HTMLSpanElement>(null);
  /** Why a signature or a flag was not taken, said where it was pressed. */
  const sayRefused = (words: string) => {
    setError(words);
    if (words === LOCKED_CARD_REFUSAL) setApprovedSince(true);
  };
  // The button that was pressed has gone: somebody using a keyboard or a reader is put on the reason, not at the top of the page.
  useEffect(() => {
    if (approvedSince) errorRef.current?.focus();
  }, [approvedSince]);
  /** The player and the club have each changed one hole: theirs to choose. The two cards differ on those holes only. */
  const [question, setQuestion] = useStateHere<CardQuestion | null>(null);
  /** What the club changed on this card while it was open, said until the next press. */
  const [clubChanged, setClubChanged] = useStateHere("");
  /** That line ends "Check it, then certify.": Certify on a flagged card brought it, and signed nothing. It is the filled button while the line is up. */
  const [certifyNext, setCertifyNext] = useStateHere(false);
  /** Holes found on this phone that say another score than the club's, as this screen was drawn: the player is asked. */
  const [found, setFound] = useStateHere<{ club: KeptHole[]; asked: number[]; cleared: boolean } | null>(null);
  // As of now, for the send: a press and its debounce fall between renders.
  const foundNow = useRef(found);
  foundNow.current = found;
  /** The round and player these holes are entered for, as drawn: the server refuses them for any other (`drawnForAnother`). */
  const [drawnFor] = useState<DrawnFor>(() => ({ stageId, playerId }));
  /** The card as the server held it when this screen was drawn — the queue's starting point for "Sent". */
  const [drawnCard] = useState(kept);

  const filled = strokes.filter((s) => s != null).length;
  const complete = filled >= holes;
  const locked = state === "approved";
  /** A certified card takes no score until its player opens it (Rule 3.3b(2)), flagged since or not. A casual card is never certified (`signs`). */
  const shut = signs && certificateStands(state, opens !== null);
  const signedNow = useSecondTap(String(shut));
  const flagged = state === "disputed";
  /** Whether a spoken score may go on this card, as of now: the speech ends seconds after the press. */
  const shutAs: ShutToSpeech = locked ? "approved" : shut ? "certified" : "";
  const shutNow = useRef(shutAs);
  shutNow.current = shutAs;
  /** Signed: nothing found on this phone goes over it unasked. */
  const isSigned = shut || state === "certified";
  /** On a flagged card Change my card is the filled button, and Certify the outlined one. */
  const changeLeads = shut && flagged && !(certifyNext && clubChanged !== "");
  const knownCourse = pars.length > 0;

  /**
   * Where the round stands, over the holes actually played.
   *
   * Par to date rather than par for the course, and strokes received on the
   * holes played rather than the whole allowance — so the numbers mean
   * something through six holes as well as through eighteen. The same rule the
   * server totals by, so this screen and the board cannot disagree.
   */
  const { locale } = useFormatting();
  /** The holes picked up: what was said of each, as the board reads them (`cardPickUps`). */
  const pickedUp = useMemo(() => cardPickUps(kept, pointsTable), [kept, pointsTable]);
  const summary = useMemo(() => {
    // The card's own figures and their working (`cardWorking`) — the same call
    // the full card's totals row prints from, so the strip and the card agree.
    const cw = cardWorking({ holes, pars, strokeIndex, strokes, shotsPerHole, playingHandicap, handicapParts, pointsTable, pickedUp, roundOver, locale, courseName });
    const fig = cw.figures;
    return {
      // None after a hole picked up, as on the board: such a card has no gross total (Rule 3.3c), and so no net.
      gross: cardGrossTotal({ strokes, pickedUp, holes })?.total ?? null,
      played: fig.played,
      toPar: fig.gross - fig.parThru,
      net: fig.net,
      netKnown: fig.netKnown,
      received: fig.received,
      points: cw.points,
      netWhy: cw.net,
      pointsWhy: cw.pointsWhy,
    };
  }, [strokes, pars, strokeIndex, shotsPerHole, holes, pointsTable, pickedUp, roundOver, playingHandicap, handicapParts, locale, courseName]);

  /**
   * WHY THIS HOLE HAS THE DOTS IT HAS — the sentence from `strokesOnHole`, the
   * function the server allocated the dots with, and never one that disagrees
   * with the dot drawn (2026-10-24).
   */
  const shotsWhy = (hole: number) => {
    if (strokeIndex.length === 0 || shotsPerHole.length === 0) return null;
    const w = strokesOnHole(playingHandicap, strokeIndex[hole] ?? 18, holes);
    return w.shots === (shotsPerHole[hole] ?? 0) ? w : null;
  };

  /**
   * Written on every change, not on a button, and debounced, so tapping through
   * a hole is one request rather than four.
   *
   * The card as of this instant, a press not yet drawn included: a save's answer may come between a press and the render
   * that shows it, and two taps inside one render must not both start from the same card.
   */
  const latest = useRef(kept);
  const putCard = (next: KeptHole[]) => {
    latest.current = next;
    setKept(next);
  };

  /**
   * The card is kept on the phone BEFORE the network is tried.
   *
   * This used to be a bare debounce whose only copy of the strokes was React
   * state, so a scorer behind the 12th with no signal who locked their phone
   * lost the holes they had entered — and the screen went on showing them
   * until it reloaded. See domain/pending-card.ts.
   */
  /** Who keeps cards on this phone: the person signed in, for their own and for each partner's. */
  const keptBy: CardsKeptBy | null = eventId ? { door: "me", eventId, playerId, round: roundLabel } : null;
  // What each answer does to the card on the screen, the retry's and Certify's included: `useClubCard`.
  const card = useClubCard({
    stageId,
    playerId,
    kept: strokeCardKeptAs(keptBy, { stageId, playerId, name: playerName, firstHole }),
    // What the server held when this screen was drawn: every hole on it is "Sent".
    drawn: drawnCard,
    revision: initialRevision,
    writeNo: initialWriteNo,
    enabled: !locked,
    // This tournament takes the whole card and this one is not whole yet. The
    // holes still go to the device on every tap; only the request waits, and
    // the hole that completes the card releases it.
    holding: !savePartial && !complete,
    // Each hole's figure with what was said of it, and the club's answer read the same way (A063).
    // With the order of its presses goes the card this phone read: a revision says only that the card moved, and not on which hole.
    write: async (value, read, revision, from, certificate) => {
      const inOrder = from ? { from, readPickUps: marksOf(read) } : {};
      const res = await saveScorecard(stageId, playerId, figuresOf(value), revision, from ? figuresOf(read) : undefined, { pickUps: marksOf(value), drawnFor, ...inOrder, certificate });
      if (!res.ok && res.refused && !res.certified) throw refusalThrown(refusalOf(res, res.refused));
      if (!res.ok) return { ok: false, conflict: { revision: res.conflict.revision, strokes: keptCard(res.conflict.strokes, res.conflict.pickUps, holes), words: res.refused ?? res.conflict.words }, certified: res.certified, status: res.status, ...ordered(res) };
      return { ok: true, status: res.status, revision: res.revision, stored: keptCard(res.stored, res.storedPickUps, holes), ...ordered(res) };
    },
    /**
     * The badge is what the SERVER says the card is, not what this screen
     * guessed a save would do to it: a save takes the signature back only
     * when the numbers changed. Guessed here, a queued card going up
     * unchanged a moment after the player signed told them they had not.
     */
    status: (now, stillOpens) => {
      setError("");
      setApprovedSince(false);
      setState(now);
      setOpens((was) => opensSince(was, now, stillOpens, asCertified));
    },
    shown: () => latest.current,
    take: (taken) => {
      putCard(taken.card);
      if (taken.changed.length === 0) return;
      setClubChanged(takenInWords("Your", taken.changed, firstHole));
      setCertifyNext(false);
    },
    ask: setQuestion,
    // A question is open about holes found on this phone: nothing goes until it is answered, and everything is kept.
    wait: (value) => {
      const open = foundNow.current;
      if (open && stillAsked(open, value)) return true;
      setFound(null);
      return false;
    },
  });

  /**
   * The recovered card, fitted to this round, and whether it says anything new.
   *
   * A device copy that matches what the server already holds is not a decision
   * worth putting in front of a player mid-round — it is the ordinary case
   * where the last send did land and only the tidy-up was missed. Compared by
   * revision, the same content hash the conflict machinery uses, so "the same
   * card" means the same thing in both places.
   */
  const recoveredFitted = useMemo(
    () => Array.from({ length: holes }, (_, i) => card.recovered?.[i] ?? null),
    [card.recovered, holes],
  );
  const recoveredDiffers =
    !!card.recovered && cardRevision(answersOf(recoveredFitted)) !== cardRevision(answersOf(kept));

  /**
   * HOLES FOUND ON THE PHONE GO BACK ON THE CARD AT ONCE (12 Dec 2026, the player expert's walk).
   *
   * They used to wait in a question under the card, and nothing said so at the keys. A scorer who reloaded on the 7th tee
   * and went on scoring sent a card without the 6th, over the only copy of it. So they are on the card before anything
   * can be pressed, and only a hole the club holds another score for is asked about (`foundOnThePhone`). One cleared here shows
   * the club's score again, and is named and not sent until it is pressed (`reopen`).
   */
  useEffect(() => {
    if (!card.recovered) return;
    // The committee has approved the card: nothing on it moves here.
    if (locked && recoveredDiffers) return;
    const clubs = latest.current;
    const back = card.reopen(recoveredFitted, card.recoveredOver ?? [], isSigned);
    // While a question stands, what the club held then stays kept: the page may be loaded again before it is answered.
    card.clearRecovered(back.asked.length > 0);
    // Nothing to decide and nothing to send: the last send did land. A score said to be holed that the club has only as a
    // figure is the same score, and still goes, unless the card is signed (`saysMore`). So does a card the same as the club's
    // with a hole an older save may still change: nothing was sent for it, and the 5 landed under a 4 marked "Sent" (20 Dec 2026).
    // On a signed card too (26 Dec 2026): the same figures leave the signature where it is.
    const waits = !locked && card.inDoubt(back.card);
    if (!waits && cardRevision(answersOf(back.card)) === cardRevision(answersOf(clubs)) && !saysMore(back.card, clubs)) return;
    const ask = back.asked.length > 0 ? { club: clubs, asked: back.asked, cleared: back.asked.some((i) => clearedSince(card.recoveredOver?.[i], clubs[i])) } : null;
    setFound(ask);
    foundNow.current = ask;
    putCard(back.card);
    card.push(back.card);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.recovered, recoveredDiffers, locked]);
  /** The club's score on the holes asked about, and this card's everywhere else. */
  const withTheClubs = (open: { club: KeptHole[]; asked: number[] }) =>
    latest.current.map((v, i) => (open.asked.includes(i) ? (open.club[i] ?? null) : v));

  /**
   * WHICH DISAGREEMENT THE CHOOSER IS ASKING ABOUT — decided here, rendered in
   * ONE place.
   *
   * There were two `<CardConflict>` call sites at different positions in the
   * JSX below, one guarded by the conflict and one by its absence. They are
   * mutually exclusive, so only ever one showed — but because they sat at different positions, a flip between the two states
   * made React UNMOUNT one and MOUNT the other rather than update in place.
   *
   * CLAUDE.md's entry on the `offline.spec:245` intermittent names exactly
   * that as the next thing to look at: every failing log ends `element was
   * detached from the DOM, retrying`, which is what an unmount under a pending
   * click looks like. On 2026-09-15 that flake recurred with the geometry
   * assertion two lines above the click having just PASSED — so the box was
   * right when measured and wrong when pressed, which points at identity
   * rather than layout.
   *
   * THIS IS NOT A CONFIRMED FIX and must not be written up as one. The failure
   * is intermittent and has never been reproduced on demand, so the most that
   * can be said is that one named mechanism for "detached from the DOM" is
   * gone. It is worth doing regardless: one element at one position is simpler
   * than two that alternate, and all `CardConflict` holds is which question has
   * been up long enough to be read, so a flip is a new question.
   */
  const open = question && askedNow(question, kept);
  /** An answer to the question: what the club had changed before it is done with, read or not. */
  const chosen = (answer: () => void) => () => {
    setClubChanged("");
    answer();
  };
  const chooser = open
    ? { kind: "conflict" as const, ...open, said: question?.said, onKeepMine: chosen(card.keepMine), onTakeTheirs: chosen(card.useTheirs) }
    : found && stillAsked(found, kept)
      ? {
          // A hole the club had and has cleared was sent once, and somebody took it out: the words say that, not "never sent".
          kind: found.cleared ? ("conflict" as const) : ("recovered" as const),
          mine: kept,
          theirs: withTheClubs(found),
          onKeepMine: () => {
            setFound(null);
            foundNow.current = null;
            card.again(found.asked);
            card.push(latest.current);
          },
          onTakeTheirs: () => {
            const mine = latest.current;
            const next = withTheClubs(found);
            setFound(null);
            foundNow.current = null;
            putCard(next);
            card.theirs(found.asked, mine, isSigned);
            // The club holds exactly this, and nothing from here can still land: nothing to send. Otherwise it goes, with the holes nobody disagrees about.
            if (cardRevision(next) === cardRevision(found.club) && !card.inDoubt(next)) card.settle(next);
            else card.push(next);
          },
        }
    : locked && recoveredDiffers
      ? {
          /**
           * The situation, which this did not say — so the recovery case
           * rendered the CONFLICT's words: "Somebody else — usually the
           * committee — edited this card while your phone was offline", when
           * nobody had edited anything, and "If you are not sure, use theirs",
           * which discards the only copy of these holes.
           */
          kind: "recovered" as const,
          mine: recoveredFitted,
          theirs: kept,
          onKeepMine: () => {
            putCard(recoveredFitted);
            card.clearRecovered();
            // Straight back into the queue: these holes have never reached the
            // server.
            card.push(recoveredFitted);
          },
          // The card on screen is the one the server held when it was drawn.
          onTakeTheirs: () => {
            card.settle(latest.current);
            card.forgetSent();
          },
        }
      : null;

  /**
   * BRING THE CHOOSER INTO VIEW WHEN IT APPEARS, because it renders where
   * nobody is looking.
   *
   * It is an inline section after the scorecard, and a scorecard is eighteen
   * rows tall. Measured on a 320x568 phone with the chooser open: its top edge
   * is at y=783 — 215px BELOW the fold. Nothing scrolled to it, and the status
   * line that might have mentioned it renders BELOW it again, so a player
   * whose card is in dispute saw an unchanged scorecard and no sign that
   * anything had happened.
   *
   * That matters more than an ordinary bit of layout: until this is answered
   * the strokes are not sent and the card cannot be certified, so it is the
   * most urgent thing on the screen and it was the only thing off it.
   *
   * FOUND WHILE DEBUGGING A TEST. `offline.spec:245` failed intermittently
   * because Playwright had to SCROLL to this element before it could click —
   * which is a fact about the product, not about the test. The flake is fixed
   * separately; this is the half of that measurement a player feels.
   *
   * Fires on the transition to open, not on every render, so it cannot fight
   * somebody who has scrolled away and come back. No `behavior` is passed:
   * that leaves it to the page's `scroll-behavior`, which is smooth for most
   * people and `auto` for anybody who has asked for reduced motion.
   */
  const chooserOpen = !!chooser;
  /** The question over a certified card (`OtherThanCertified`) is up: nothing under it asks again until it is answered. */
  const askedOverCertified = shut && chooserOpen;
  const ownDoing = useTakenOff({ stageId, playerId, status: chooserOpen || !signs ? "" : state, card: kept, firstHole, say: setClubChanged });
  /** [[Change my card]], and what is sent once the club has opened it, if anything. Never in the queue: a press nobody heard has opened nothing. */
  const change = (then?: () => void) =>
    startTransition(async () => {
      setError("");
      setClubChanged("");
      setListenHint("");
      ownDoing(true);
      try {
        await card.change();
        setClubChanged((said) => said || CARD_OPENED_WORDS);
        then?.();
      } catch (e) {
        ownDoing(false);
        sayRefused((!noSignal(e) && scoreRefusalWords(e)) || CARD_NOT_REACHED_WORDS);
      }
    });
  const chooserRef = useRef<HTMLDivElement>(null);
  const chooserWasOpen = useRef(false);
  useEffect(() => {
    if (chooserOpen && !chooserWasOpen.current) {
      chooserRef.current?.scrollIntoView({ block: "center" });
    }
    chooserWasOpen.current = chooserOpen;
  }, [chooserOpen]);

  /** She left the hole while its microphone was listening (Full card, or Group). */
  const padLost = () => setListenHint(micStoppedWords("card"));
  /** Whether `listenHint` is drawn beside the full card's own microphone. Anywhere else it is a line under the card, on every view. */
  const hintByTheMic = view === "card" && voiceEntry && !shut;
  const micSaid = listenHint !== "" && (
    <p role="status" style={{ fontSize: 14, margin: "6px 0 0", lineHeight: 1.5 }}>
      {listenHint}
    </p>
  );
  /** Another view of the card. What was heard on the last one is read by then; that nothing went in is said here too. */
  const show = (next: "hole" | "card") => {
    if (!listening && !listenHint.includes(NOTHING_PUT_IN)) setListenHint("");
    setView(next);
  };
  const groupOpen = view === "hole" && who === "group" && partners.length > 0;

  /** One hole onto the phone now, and to the server a moment later. `keepNote`: the line on what the club changed is not read yet, which the press itself may say too. */
  const putHole = (hole: number, value: KeptHole, keepNote = false) => {
    spoken.pressed(playerId, hole);
    const next = [...latest.current];
    next[hole] = value;
    putCard(next);
    const notSeen = !locked && card.pressed(hole, next);
    if (!keepNote && !notSeen) setClubChanged("");
  };
  /** The same, by hand: it ends the full card's microphone, and nothing it heard goes in. */
  const keepHole = (hole: number, value: KeptHole) => {
    if (!dropSpeech("hand") && !hintByTheMic) setListenHint("");
    putHole(hole, value);
  };
  /** A score tapped, typed or heard: the hole was holed out in it, whatever the figure (A063). */
  const setHole = (hole: number, value: number | null) => keepHole(hole, holedIn(value));
  /** Picked up, pressed or taken back. The figure recorded is net double bogey; with no par on the card, nothing is. */
  const pickUp = (hole: number, on: boolean) => {
    const figure = pickUpFigure(pars, shotsPerHole, hole, holes);
    if (on && figure === null) return;
    keepHole(hole, on ? pickedUpAt(figure) : null);
  };

  /**
   * THE WHOLE CARD, TYPED IN ONE LINE — for the player who kept a paper card
   * and wants it in before the bar. Read by `parseTypedCard`; a hole typed as
   * a dash is left as it was, never cleared, so typing the back nine onto a
   * card with the front nine in does not wipe the front nine.
   */
  /**
   * THE FULL CARD'S MICROPHONE, filling from the first hole still empty.
   *
   * Deliberately the same shape as `StrokePlayEntry`'s — `parseStrokesTranscript`
   * against this round's pars, starting at the first gap — because it is the
   * same act on the organizer's copy of this screen, and two parsers for one
   * sentence is how the two end up disagreeing about what "five, four, dash"
   * means.
   *
   * Writing through `putHole` rather than `setStrokes` is what keeps it honest:
   * that is the function the keyboard and the tap targets already use, so a
   * spoken score takes the same validation, the same pending-card write and the
   * same conflict handling as a typed one. Nothing about saving is new here.
   *
   * WHERE IT STARTS IS THE CARD OF THE PRESS (26 Dec 2026), never of the end: a
   * save answered while the player spoke filled the gap with a partner's score,
   * and every hole after it was written one late. `spoken-holes.ts` has it.
   */
  const toggleListen = () => {
    if (listening) {
      dictationRef.current?.stop();
      dictationRef.current = null;
      setListening(false);
      return;
    }
    setListenHint("");
    micHint.markSeen();
    const from = micPressed(latest.current);
    speech.current = from;
    const started = startDictation({
      onTranscript: (transcript) => {
        if (speech.current !== from) return;
        speech.current = null;
        setListening(false);
        if (shutNow.current !== "") {
          setListenHint(spokenShutWords(shutNow.current));
          return;
        }
        /**
         * `pars` AS GIVEN, not `pars.slice(0, holes)`.
         *
         * `/me/card` already narrows it — `pars={known ? card.pars.slice(0, holes) : []}` —
         * so slicing again here was a no-op that also tripped
         * `audit-guards`'s "no file takes the first N holes as a card". The
         * guard was right to fire: the exemption list is for files that receive
         * an already-narrowed card, and the honest fix is to stop re-narrowing
         * rather than to join the list.
         */
        const parsed = parseStrokesTranscript(transcript, pars, from.start, firstHole);
        const { put, left } = spokenOver(from, parsed, latest.current);
        const stopped = cardStoppedWords(strokesStop(transcript, pars, from.start, firstHole), { stopped: from.start + parsed.length, now: latest.current, put, firstHole });
        // Somebody else's score came in while they spoke: its line is not taken away by scores they gave before reading it.
        const cameIn = latest.current.some((now, i) => !sameHole(now, from.held[i]));
        for (const { hole, figure } of put) putHole(hole, holedIn(figure), cameIn);
        spoken.add(playerId, left);
        setListenHint(
          (put.length
            ? `Heard “${transcript}” — filled ${put.length} hole${put.length === 1 ? "" : "s"} from ${holeNumber(put[0].hole, firstHole)}. Check them.`
            : parsed.length || stopped
              ? `Heard “${transcript}”.`
              : `Heard “${transcript}” — no scores in that, try again.`) + (stopped && ` ${stopped}`),
        );
      },
      onError: () => {
        if (speech.current === from) setListenHint("Didn’t catch that — try again, or type them.");
      },
      onEnd: () => {
        // A microphone pressed since is another speech, and is still listening.
        if (speech.current !== null && speech.current !== from) return;
        speech.current = null;
        setListening(false);
      },
    });
    if (!started) {
      speech.current = null;
      setListenHint("This browser can’t do voice entry — type the scores instead.");
      return;
    }
    dictationRef.current = started;
    setListening(true);
  };

  /**
   * `applyTyped` AND ITS TEXT BOX ARE GONE, with `parseTypedCard` left in the
   * domain for the console, which still offers one.
   *
   * It read a whole card out of one line — "4 5 3 4 …" — and existed because
   * the card's own score boxes did not advance, so typing a round meant tapping
   * eighteen of them. `ScorecardTable` advances now, which makes the card
   * itself the place to type and left this as a second way to enter the same
   * scores in a different notation, on the same screen, immediately above the
   * boxes it filled.
   */

  /**
   * SAYING THE CARD IS WRONG.
   *
   * DELIBERATELY DOES NOT SAVE FIRST, unlike `certify` directly below. Certify
   * sends the holes because signing is a statement that THESE numbers are
   * right, so the server must have them. A dispute is the opposite statement —
   * that whatever the server is holding should not be accepted — and writing
   * this phone's version of the card on the way would be quietly correcting
   * the very numbers being objected to.
   *
   * Optimistic on the label only. If the server refuses — an approved card is
   * locked — the error line says so and the state is put back, because a
   * player told their objection was recorded when it was not is worse than
   * one told it failed.
   */
  const dispute = () =>
    startTransition(async () => {
      const before = state;
      setError("");
      setState("disputed");
      try {
        const res = await disputeScorecard(stageId, playerId);
        if (!res.ok) {
          // Every refusal is returned in words: a thrown one is blanked in a production build.
          setState(before);
          sayRefused(res.error ?? "Couldn't flag that card.");
        }
      } catch (e) {
        setState(before);
        sayRefused(noSignal(e) ? NOT_FLAGGED_NO_SIGNAL : scoreRefusalWords(e) || "Couldn't flag that card.");
      }
    });

  const certify = () => {
    // Certifying is the later press and the weightier one: nothing said before it goes on the card after it.
    const spoke = dropSpeech("certify");
    setMicStops((n) => n + 1);
    startTransition(async () => {
      try {
        // Save first: certifying a card the server has not seen would certify
        // whatever was last written, which is not what is on this screen. A
        // hole still on its way goes before it (`saveNow`), and the queue is
        // told what the row now holds, so the same card is not sent again.
        //
        // (The dispute path above deliberately does NOT save first — see it. Nor does a card flagged after it was certified,
        // whose pad is shut: `takeTheFlagBack`.)
        //
        const signed = await card.certify((shown) => certifyScorecard(stageId, playerId, drawnFor, shown), shut);
        // Certifying is a statement under Rule 3.3b that these hole scores are
        // right, so the player reads what the club changed before they sign it,
        // and signs nothing while a hole is being asked about.
        if (signed === "changed") {
          // With a hole missing there is no Certify, and nobody is told to (ruled 26 Dec 2026): asked of the card just taken in.
          if (figuresOf(latest.current).every((s) => s !== null)) {
            setClubChanged((said) => said.replace(/Check it\.$/, "Check it, then certify."));
            setCertifyNext(shut);
          }
        } else if (signed === "not-saved") setError("Couldn't save that card.");
        else if (signed === "signed") {
          setClubChanged("");
          setListenHint(spoke ? spokenShutWords("certified") : "");
          setState("certified");
        } else if (signed !== "asking") sayRefused(signed.refused);
      } catch (e) {
        // The save that goes before the signature is refused by a throw, its reason in the digest.
        sayRefused(noSignal(e) ? NOT_SIGNED_NO_SIGNAL : scoreRefusalWords(e) || "Couldn't certify that card.");
      }
    });
  };

  return (
    <div>
      {/*
        THE SCORE PAD ABOVE THE FOLD (2026-09-19). On a phone the card spent
        its first screen on a round label, the player's name, the tournament
        again, a stats panel, two rows of toggles and the hole strip — and the
        buttons a player opens this screen to press started at the bottom edge.
        Everything is still here, packed tighter: the name and one context
        line, compact stats, one row of controls, and the microphone beside the
        hole number rather than a full-width bar.
      */}
      {/* THE ROUND AND THE COURSE, as Today heads itself (2026-09-19). This
          used to be the player's own name over "Scoring for <tournament> ·
          round · course" — and at phone width the tournament's name took the
          whole line, so the round and course, the part this screen adds,
          were the part cut off. Which tournament the scores go to is the
          switcher strip directly above, on every player screen. */}
      <h1
        style={{
          fontFamily: "var(--font-heading)",
          fontSize: 20,
          lineHeight: 1.2,
          margin: "0 0 10px",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {[roundLabel, courseName].filter(Boolean).join(" · ") || "My card"}
      </h1>

      {locked ? (
        /**
         * APPROVED, AND THEREFORE READ-ONLY — NOT THEREFORE INVISIBLE.
         *
         * This branch was the sentence and nothing else, so the screen called
         * "My card" showed no card. Read off the demo tournament on
         * 2026-09-12 as a player whose round had been signed off: one line of
         * grey text where eighteen holes had been.
         *
         * Approval is the committee accepting the card AS A RESULT —
         * `isCardLocked` says so — and a result is the thing a player most
         * wants to look at afterwards. It is theirs to stop changing, not
         * theirs to stop seeing. There is nowhere else to see it either: the
         * board carries a total, and the paper card is at the club.
         *
         * `ScorecardTable` "renders read-only by default and takes `onSet` to
         * become editable", in its own words, so this is the same grid the
         * editable branch below renders with the one prop left off. Not a
         * second card that could come to disagree with it.
         */
        <>
          <p style={{ fontSize: 14.5, lineHeight: 1.6, color: "var(--color-neutral-400)", marginTop: 0 }}>
            This card has been approved by the committee. Ask an organizer if something needs changing.
          </p>
          {micSaid}
          <ScorecardTable
            holes={holes}
            pars={pars}
            yards={yards}
            strokeIndex={strokeIndex}
            strokes={strokes}
            shotsPerHole={shotsPerHole}
            playingHandicap={playingHandicap}
            handicapParts={handicapParts}
            tee={tee}
            brand={brand}
            courseName={courseName}
            venueIsHome={venueIsHome}
            pointsTable={pointsTable}
            pickedUp={pickedUp}
            roundOver={roundOver}
            firstHole={firstHole}
          />
        </>
      ) : (
        <>
          {/* Where I stand. Above the hole and never moving, because it is the
              question that follows every single tap. */}
          {/*
            HOLE BY HOLE ONLY, because the full card already ends with these.

            `ScorecardTable` closes with Holes in / Gross / To par / Net, so on
            the full card the same four figures appeared twice on one screen —
            reported by Ajay from the player app on 2026-09-21.

            This strip is the one that goes, and the table's is the one that
            stays, because the table's says MORE: "9 of 9" rather than "Thru 9",
            and a net that shows its working ("39 gross less 2 of a 17 playing
            handicap"). Keeping this one and dropping that would have removed
            the explanation to remove the duplication.

            It earns its place hole by hole, where there is no totals row on
            screen and the running figures are the whole point of not leaving
            for the board.
          */}
          {view === "hole" && (
          <section
            className="card elev-sm"
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "8px 14px",
              marginBottom: 10,
              // The anchor a figure's working opens under, across the strip.
              position: "relative",
            }}
          >
            <Stat label="Thru" value={summary.played === 0 ? "–" : String(summary.played)} />
            <Stat label="Gross" value={summary.gross === null ? "–" : String(summary.gross)} />
            {/* On a points round the card shows its points in place of to-par,
                which a Stableford round is not decided on. */}
            {knownCourse && pointsTable && (
              <Stat
                label="Points"
                // No figure where the card has no stroke index for the strokes to fall by (`cardPoints` null): the dash, and why.
                value={summary.played === 0 || summary.points === null ? "–" : String(summary.points)}
                working={summary.pointsWhy}
              />
            )}
            {knownCourse && !pointsTable && (
              <Stat
                label="To par"
                value={summary.played === 0 ? "–" : toParText(summary.toPar)}
                tone={summary.played === 0 ? undefined : summary.toPar < 0 ? "good" : undefined}
              />
            )}
            {knownCourse && shotsPerHole.length > 0 && (
              <Stat
                label="Net"
                value={summary.gross === null || !summary.netKnown ? "–" : String(summary.net)}
                hint={`Playing handicap ${playingHandicap}`}
                working={summary.gross === null ? null : summary.netWhy}
              />
            )}
          </section>
          )}

          {/* Two ways to fill the same card, because they are two different
              moments. Hole by hole is the round: one number, big targets, on
              a phone between shots. The full card is the check afterwards —
              against the paper one in your pocket, where every hole, the
              shots you got and both totals have to be visible at once. */}
          {/* ONE ROW OF CONTROLS: how to fill the card, and — where the
              published tee sheet put this player in a group — whose card this
              phone is keeping. Two stacked rows cost the score pad its place
              above the fold. Wraps on a narrow phone rather than squeezing. */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <div className="seg">
              <label className="seg-opt">
                <input
                  type="radio"
                  name="card-view"
                  checked={view === "hole"}
                  onChange={() => show("hole")}
                />
                <Icon name="flag" /> By hole
              </label>
              <label className="seg-opt">
                <input
                  type="radio"
                  name="card-view"
                  checked={view === "card"}
                  onChange={() => show("card")}
                />
                <Icon name="table" /> Full card
              </label>
            </div>

            {/* Only the numbers: signing stays each player's own. */}
            {view === "hole" && partners.length > 0 && (
              <div className="seg">
                <label className="seg-opt">
                  <input type="radio" name="card-who" checked={who === "me"} onChange={() => setWho("me")} />
                  Me
                </label>
                <label className="seg-opt">
                  <input type="radio" name="card-who" checked={who === "group"} onChange={() => setWho("group")} />
                  <Icon name="users-three" /> Group ({partners.length + 1})
                </label>
              </div>
            )}
          </div>
          {view === "hole" && who === "me" && partners.length > 0 && groupKept && (
            <p data-group-kept style={{ margin: "0 0 10px", fontSize: 14, lineHeight: 1.45, color: "var(--color-neutral-400)" }}>
              {GROUP_KEPT_ON_PHONE}
            </p>
          )}

          {groupOpen ? (
            <GroupScoring
              stageId={stageId}
              holes={holes}
              pars={pars}
              yards={yards}
              strokeIndex={strokeIndex}
              me={{ id: playerId, name: playerName, shotsOn: (hole: number) => shotsPerHole[hole] ?? 0, signed: shut }}
              myStrokes={kept}
              onSetMine={keepHole}
              mySeenOn={card.seenOn}
              mySync={card.holes}
              myRefusal={card.refusal}
              myShutAs={shutAs}
              stopMic={micStops}
              onMicLost={padLost}
              saidLeft={spoken.kept}
              partners={partners}
              keptBy={keptBy}
              startHole={startHole}
              holding={(s) => !savePartial && s.filter((v) => v != null).length < holes}
              showVoice={voiceEntry}
              pins={pins}
              firstHole={firstHole}
              // The partners' pick-ups as well as the holder's (Rule 21.1b), on either table.
              pointsTable={pointsTable}
            />
          ) : view === "hole" ? (
            <HoleByHoleCard
              players={[
                {
                  id: playerId,
                  name: playerName,
                  shotsOn: (hole: number) => shotsPerHole[hole] ?? 0,
                  shotsWhy,
                  signed: shut,
                },
              ]}
              cards={{ [playerId]: strokes }}
              pars={pars}
              yards={yards}
              strokeIndex={strokeIndex}
              holes={holes}
              onSet={(_pid, hole, value) => setHole(hole, value)}
              meId={playerId}
              startHole={startHole}
              showVoice={voiceEntry}
              pins={pins}
              firstHole={firstHole}
              // Where each hole is — on this phone, sent, or not sent — from the queue itself.
              sync={card.holes}
              refusal={card.refusal}
              shutAs={() => shutAs}
              spoken={spoken}
              stopMic={micStops}
              onMicLost={padLost}
              // STABLEFORD PICK-UP (Rule 21.1b, 2026-10-08): out of the hole
              // with no better result to play for. Recorded as net double bogey
              // — the handicap system's own figure for the hole — so the card
              // can be finished, and scored as the table's worst (0, or -3 on
              // Modified: Golf Pro, 8 Dec 2026). A pick-up because it was
              // pressed, never because of the figure: a hole holed in that many
              // is a score, and can win a skin (A063).
              {...(pointsTable
                ? {
                    pickedUp: { [playerId]: pickedUp },
                    seenPickedUp: (_pid: string, hole: number) => {
                      const seen = card.seenOn(hole);
                      return seen && cardPickUps([seen.value], pointsTable)[0];
                    },
                    onPickUp: (_pid: string, hole: number, on: boolean) => pickUp(hole, on),
                  }
                : {})}
            />
          ) : (
            <>
            {/*
              ONE ROW: say the card, or just type in it.

              What was here was a collapsed "Type the whole card" holding a text
              box in its own notation — a SECOND place to enter the same scores
              that are editable in the card immediately below it. It only
              existed because the card's own boxes did not advance, so typing a
              round meant tapping eighteen of them.

              `ScorecardTable` advances now, so the card IS the typing. That
              leaves exactly one thing worth offering beside it — saying it —
              and the screen is a toggle, a card, and one button instead of a
              toggle, a second toggle, a collapsible, a text box, a button and a
              paragraph.
            */}
            {voiceEntry && !shut && (
            <>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                marginBottom: 10,
                flexWrap: "wrap",
              }}
            >
              <button
                type="button"
                className={listening ? "btn btn-primary" : "btn btn-secondary"}
                onClick={toggleListen}
                aria-pressed={listening}
                style={{ minHeight: 44 }}
              >
                <Icon name={listening ? "ph-fill ph-microphone" : "ph ph-microphone"} />{" "}
                {listening ? "Listening…" : "Say the card"}
              </button>
              <span className="text-muted" style={{ fontSize: 14, flex: 1, minWidth: 0 }}>
                {listenHint ||
                  (micHint.seen === true
                    ? ""
                    : `Read your ${holes} scores down the card — “four, five, three, six …”. Or type straight into it.`)}
              </span>
            </div>
            {/* What the mic does, under the mic — one line, in one component
                shared by all four of them. */}
            <MicNote style={{ marginBottom: 10 }} />
            </>
            )}
            <ScorecardTable
              holes={holes}
              pars={pars}
              yards={yards}
              strokeIndex={strokeIndex}
              strokes={strokes}
              shotsPerHole={shotsPerHole}
              playingHandicap={playingHandicap}
              handicapParts={handicapParts}
              tee={tee}
              brand={brand}
              courseName={courseName}
              venueIsHome={venueIsHome}
              onSet={shut ? undefined : setHole}
              pointsTable={pointsTable}
              pickedUp={pickedUp}
              onPickUp={pointsTable && !shut ? pickUp : undefined}
              roundOver={roundOver}
              firstHole={firstHole}
              sync={card.holes}
            />
            </>
          )}

          {/*
            Two versions of this card disagree, so a person chooses.

            Above the status line and above the certify button, because while
            this is on screen neither of those means anything: the strokes have
            not been sent, and signing a card whose numbers are in dispute is
            the one thing Rule 3.3b does not allow.
          */}
          {/*
            ONE CHOOSER, FOR BOTH DISAGREEMENTS.

            Which one it is asking about is decided in `chooser` above, beside
            the handlers — including the tab-eviction case this module exists
            for, where a hole found on the phone says another score than the
            club's: the device copy can be twenty minutes old and the committee
            may have corrected the card since, so that one is never sent
            unasked. That is the same argument this chooser settles, which is
            why it is the same chooser and now literally the same element.
          */}
          {chooser && (
            <div ref={chooserRef} style={{ margin: "12px 0" }}>
              {shut ? (
                <OtherThanCertified
                  mine={chooser.mine}
                  theirs={chooser.theirs}
                  firstHole={firstHole}
                  opens={opens ?? asCertified}
                  busy={pending}
                  onKeep={chooser.onTakeTheirs}
                  // The club's own question is answered by the opening; one about holes found on this phone, by keeping them after it.
                  onChange={() => change(open ? undefined : chooser.onKeepMine)}
                />
              ) : (
                <CardConflict
                  kind={chooser.kind}
                  said={"said" in chooser ? chooser.said : undefined}
                  mine={chooser.mine}
                  theirs={chooser.theirs}
                  pars={pars}
                  firstHole={firstHole}
                  busy={pending}
                  onKeepMine={chooser.onKeepMine}
                  onTakeTheirs={chooser.onTakeTheirs}
                />
              )}
            </div>
          )}

          {/* No Save button. The card writes itself; this says what happened,
              and stays put when it failed. */}
          <div
            role="status"
            aria-live="polite"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              minHeight: 22,
              marginTop: 12,
              fontSize: 14,
              fontWeight: card.status.tone === "warn" ? 600 : 400,
              color:
                card.status.tone === "warn"
                  ? "var(--color-danger)"
                  : card.status.tone === "idle"
                    ? "var(--color-accent-2-200)"
                    : "var(--color-neutral-400)",
            }}
          >
            {/*
              What the scorer is told, from domain/pending-card.

              The old wording here — "Not saved… check your signal and tap a
              hole again" — is now false in the case that matters most. The
              holes ARE saved, on the phone, and they will send themselves. A
              scorer told otherwise stands on a tee hunting for a bar of signal
              instead of playing their shot.
            */}
            {card.status.tone === "working" && (<><Icon name="circle-notch" /> {card.status.label}</>)}
            {card.status.tone === "queued" && (<><Icon name="cloud-arrow-up" /> {card.status.label}</>)}
            {card.status.tone === "warn" && !(askedOverCertified && card.status.held) && (<><Icon name="warning-circle" /> {card.status.label}</>)}
            {card.status.tone === "idle" && card.over.length > 0 && <>{statusWithChanged(card.status, { over: card.over, firstHole })}</>}
            {card.status.tone === "idle" && card.over.length === 0 && filled > 0 && (
              <><Icon name="check" /> {card.status.label} — {filled} of {holes} holes in</>
            )}
          </div>
          <ChangedHole over={card.over} firstHole={firstHole} />

          {/* After the line above, which is the first thing read: what the club changed while this card was open. */}
          {clubChanged && (
            <p role="status" style={{ fontSize: 14, margin: "6px 0 0", lineHeight: 1.5 }}>
              {clubChanged}
            </p>
          )}
          {!hintByTheMic && micSaid}
          {/* The group's own view says hers with her partners'. */}
          {!shut && !groupOpen && <SpokenLeft cards={[{ who: "", left: spoken.of(playerId) }]} firstHole={firstHole} />}
          {/* Its own line, which a press on another hole does not take away: it stays until this hole is pressed. An approved card
              is the committee's, and nothing on it is the player's to put right here. */}
          {!locked &&
            setAsideWords(card.aside, null, firstHole).map((line) => (
              <p key={line} role="status" style={{ fontSize: 14, margin: "6px 0 0", lineHeight: 1.5 }}>
                {line}
              </p>
            ))}

          {/* CERTIFY ARRIVES WITH THE LAST HOLE (Ajay, 2026-10-05). A greyed
              button and "Certify once all 18 holes are in" sat under the pad
              for four hours a round, doing nothing and saying so. The line
              above already says "9 of 18 holes in"; the button appears when
              it can be pressed, which is still never on an unfinished card —
              certifying one would claim holes nobody played were right. */}
          {/* A casual card is done when its holes are, and says so in place
              of the signature it no longer asks for (2026-10-07). */}
          {!signs && complete && (
            <p style={{ margin: "10px 0 0", fontSize: 14, lineHeight: 1.55 }}>
              <Icon name="check" /> Every hole in — that&rsquo;s your card. Change a score any time if
              it&rsquo;s wrong.
            </p>
          )}
          {shut && !approvedSince && !chooser && <CertifiedCard opens={opens ?? asCertified} flagged={flagged} lead={changeLeads} complete={complete} busy={pending} onChange={() => change()} frame={frame ? { hold: signedNow } : undefined} />}
          {/* On a card flagged after it was certified it takes the flag back. */}
          {signs && !approvedSince && complete && (!shut || (flagged && !chooser)) && (
            <>
              <button
                type="button"
                className={changeLeads ? "btn btn-secondary" : "btn btn-primary"}
                // Signing says these scores are right (Rule 3.3b): never while one is still asked about.
                disabled={pending || chooser !== null}
                onClick={certify}
                style={{ width: "100%", minHeight: 52, marginTop: 10 }}
              >
                <Icon name="check" /> Certify my card
              </button>

              <p style={{ margin: "10px 0 0", fontSize: 14, lineHeight: 1.55, color: "var(--color-neutral-400)" }}>
                {certifyPrompt(complete, holes, staffApproves)}
              </p>
            </>
          )}

          {/* SAYING THE CARD IS WRONG — the other answer to "is this right?".

              Certify is a statement under Rule 3.3b that these scores ARE
              right, and until now it was the only answer this screen took.
              Match play has had the opposite since it was written —
              `disputeMatch`, from score entry — and stroke play had no door,
              so `disputeScorecard` existed, authorized and audited, and could
              not be reached. The app could render a disputed card and never
              produce one.

              It matters most in the case this format is built around: one
              person in a fourball enters three other people's rounds. A player
              who opens a card somebody else filled in and finds a 6 where they
              made a 4 should be able to SAY so — silently editing a card the
              marker has already signed is the thing certification exists to
              prevent.

              Offered only while there is a card and it is still open. An
              approved one is locked — `disputeScorecard` refuses it, so a
              button here would be one that only ever errors — and a disputed
              one is already said. */}
          {signs && !approvedSince && state !== "disputed" && filled > 0 && !askedOverCertified && (
            <div style={{ marginTop: 10 }}>
              {/* A plain line rather than a full-width button: the door has
                  to be there, it does not have to be the loudest thing under
                  the card (2026-10-05). Still 44px to press. */}
              <ConfirmButton
                className="btn btn-ghost"
                style={{ minHeight: 44, fontSize: 14, paddingInline: 4 }}
                icon="warning"
                label="Something on this card is wrong"
                title="Dispute this card"
                confirmLabel="Flag it"
                note="Tells the committee not to accept it until it is sorted out. Your scores are kept."
                disabled={pending}
                onConfirm={dispute}
              />
            </div>
          )}
          {signs && flagged && !shut && (
            <p style={{ margin: "10px 0 0", fontSize: 14, lineHeight: 1.55, color: "var(--color-danger)" }}>
              <Icon name="warning-circle" /> Flagged as wrong. The committee won&rsquo;t accept it until
              it&rsquo;s sorted.
            </p>
          )}
          {/* ONE "RULES" LINE for both rule links — the Rules of Golf on
              certifying, and the tournament's own page. Folded, because they
              are looked up, not read on every hole. */}
          <details style={{ marginTop: 6 }}>
            <summary
              className="touch-target"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", listStyle: "none", fontSize: 14, fontWeight: 600, color: "var(--color-accent-200)" }}
            >
              <Icon name="book-open" /> Rules
            </summary>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, paddingLeft: 2 }}>
              {signs && (
                <span>
                  <RuleCite rule="scorecardCertification" fontSize={14} />
                </span>
              )}
              {rulesHref && (
                <Link
                  href={rulesHref}
                  style={{ fontSize: 14, fontWeight: 600, color: "var(--color-accent-200)", display: "inline-flex", alignItems: "center", gap: 4, minHeight: 44 }}
                >
                  This tournament&rsquo;s rules
                </Link>
              )}
            </div>
          </details>
          {error && (
            <p ref={bringIntoView} role="alert" style={{ margin: "10px 0 0", fontSize: 14, lineHeight: 1.55, color: "var(--color-danger)" }}>
              <span ref={errorRef} tabIndex={-1}>
                <Icon name="warning-circle" /> {error}
                {approvedSince && " Reload the screen to see the card they approved."}
              </span>
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** One number in the running summary. Big enough to read at arm's length. */
function Stat({
  label,
  value,
  hint,
  tone,
  working = null,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "good";
  /** How the figure was worked out — the figure opens it (`FigureWhy`). */
  working?: Working | null;
}) {
  return (
    <div style={{ minWidth: 0, textAlign: "center" }}>
      <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--color-neutral-400)" }}>
        {label}
      </div>
      <div
        title={hint}
        style={{
          // Every figure in the strip as tall as a tappable one (44px on a
          // phone, `--tap-min`), so a Net that opens its working does not sit
          // its label higher than Thru's and Gross's (2026-10-24).
          minHeight: "var(--tap-min, 0px)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "var(--font-heading)",
          fontSize: 24,
          lineHeight: 1.1,
          fontVariantNumeric: "tabular-nums",
          color: tone === "good" ? "var(--color-accent-2-200)" : "var(--color-text)",
        }}
      >
        <FigureWhy figure={value} working={working} name={`${label} ${value}`} />
      </div>
    </div>
  );
}
