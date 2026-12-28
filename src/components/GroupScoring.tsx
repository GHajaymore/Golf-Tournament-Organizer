"use client";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useStateHere } from "./useStateHere";
import { HoleByHoleCard, type CardPlayer } from "@/components/HoleByHoleCard";
import { saveScorecard } from "@/app/actions/tournament";
import { useClubCard, type ClubAnswer } from "@/components/useClubCard";
import { cardRevision, combineHoleSyncs, refusalOf, refusalThrown, setAsideWords, strokeCardKeptAs, type CardsKeptBy, type HoleSync, type KeptAs, type SyncStatus } from "@/lib/domain/pending-card";
import type { AsideHole } from "@/lib/domain/club-card";
import { takenInWords, type TakenIn } from "@/lib/domain/card-write";
import type { PinSheet } from "@/lib/domain/pin-sheet";
import { cardPickUps, pickUpFigure, type PointsTable } from "@/lib/domain/card-points";
import { figuresOf, holedIn, keptCard, marksOf, pickedUpAt, type KeptHole } from "@/lib/domain/phone-card";
import { isPartnerCardSigned } from "@/lib/domain/card-approval";
import type { ShutToSpeech } from "@/lib/domain/spoken-holes";
import { distinctLabels } from "@/lib/format";
import { SpokenLeft, useSpokenLeft } from "./SpokenLeft";
import type { ToldKept } from "./useSaidOver";
import type { DrawnFor } from "@/lib/domain/card-drawn-for";
import { ordered, type SaveFrom } from "@/lib/domain/save-order";

export interface GroupPartner {
  id: string;
  name: string;
  /** Each hole's figure and what was said of it (`KeptHole`). Plain figures are a card nobody has marked. */
  strokes: KeptHole[];
  revision: string;
  /** The club's number for the card, 0 where nobody has begun one: what each save says it has seen (`useClubCard`). */
  writeNo?: number;
  /**
   * Handicap strokes per hole for THIS partner, resolved on the server the
   * same way as the holder's own. Absent means none to show.
   */
  shots?: number[];
  /** The card's status; anything but "entered" is signed or flagged — see `isPartnerCardSigned`. */
  status?: string;
}

/**
 * Saves one partner's card: the stored card and its revision, or the card a conflict found. Throw to refuse. `read` is
 * the card this phone was looking at when it was changed: a save that compares hole by hole names it.
 */
export type PartnerSave = (
  stageId: string,
  partnerId: string,
  card: KeptHole[],
  revision: string,
  read: KeptHole[],
  /** Which press on each hole is the last, where the page says it. */
  from?: SaveFrom,
) => Promise<ClubAnswer>;

/**
 * The signed-in marker's door, with what was said of each hole beside its figure (A063). With the order of its presses goes the card
 * this phone read as well: a revision says only that the card has moved, and not that nobody touched the hole pressed here.
 */
const saveSignedIn = async (stageId: string, partnerId: string, card: KeptHole[], revision: string, drawnFor: DrawnFor, read: KeptHole[], from: SaveFrom | undefined): Promise<ClubAnswer> => {
  const inOrder = from ? { from, readPickUps: marksOf(read) } : {};
  const res = await saveScorecard(stageId, partnerId, figuresOf(card), revision, from ? figuresOf(read) : undefined, { pickUps: marksOf(card), drawnFor, ...inOrder });
  // Nobody's figure to choose between, so it is a refusal in words, with every mark the club put on it: whether the holes stay on the phone.
  if (!res.ok && res.refused) throw refusalThrown(refusalOf(res, res.refused));
  return res.ok
    ? { ok: true, revision: res.revision, stored: keptCard(res.stored, res.storedPickUps, card.length), ...ordered(res) }
    : { ok: false, conflict: { revision: res.conflict.revision, strokes: keptCard(res.conflict.strokes, res.conflict.pickUps, card.length) }, ...ordered(res) };
};

/** A press on a hole of one card: it answers whether anything the club changed on that card is still not read. */
type PressOn = (hole: number, card: KeptHole[]) => boolean;
/** What had been seen on a hole whose new figure nobody can have read yet (`useClubCard`). Null: what it shows. */
type SeenOn = (hole: number) => { value: KeptHole } | null;

type GroupScoringProps = {
  /**
   * How a partner's card is saved. The signed-in card's `saveScorecard` by
   * default; the round-code card passes its own (`savePlayCard` with the
   * group's epoch, 2026-11-05) — the same answer shape, so the same queue.
   */
  savePartner?: PartnerSave;
  /** Who keeps these cards on this phone, and the round by its label: written beside each partner's copy (`strokeCardKeptAs`). */
  keptBy?: CardsKeptBy | null;
  /**
   * A STABLEFORD round, and which table: every row on the hole may pick up
   * (Rule 21.1b), recorded as that player's own net double bogey, the handicap
   * system's figure for the hole (`stablefordPickUp`), and marked. The marker
   * keeping the foursome's cards is exactly who records a partner's pick-up,
   * so this is the group view's as much as the holder's own (2026-10-08).
   */
  pointsTable?: PointsTable | null;
  /** The round's pin sheet, passed through to the hole card. */
  pins?: PinSheet;
  /** The course's number for the first hole on the card — 10 on a back nine. */
  firstHole?: number;
  /** The organizer's "Voice entry" setting — off, no microphone. */
  showVoice?: boolean;
  stageId: string;
  holes: number;
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  me: CardPlayer;
  myStrokes: KeptHole[];
  onSetMine: (hole: number, value: KeptHole) => void;
  /** The holder's own card's. Theirs is not kept here, and nothing on the screen would show that it was left out. */
  mySeenOn: SeenOn;
  /** Where the holder's own holes are, from `PlayerCard`'s queue. */
  mySync: HoleSync[];
  /** The server's words for a refusal of the holder's own card. */
  myRefusal?: string;
  /** How the holder's own card is shut to a spoken score, and what stops the microphone from outside: both as `HoleByHoleCard` has them. */
  myShutAs?: ShutToSpeech;
  stopMic?: number;
  onMicLost?: () => void;
  /**
   * What was said and not put in, by player, kept by the screen above: this view goes when she looks at Me or the full card, and a
   * line about a score she thinks went in must be there when she comes back, and on her own card before she certifies it. Absent:
   * kept here.
   */
  saidLeft?: ToldKept;
  partners: GroupPartner[];
  /** The tournament takes whole cards only: keep them on the phone until whole. */
  holding: (strokes: (number | null)[]) => boolean;
  startHole?: number;
};

/**
 * ONE PHONE, THE WHOLE FOURSOME — the marker system on a screen.
 *
 * The player's OWN card is not kept here. It stays with `PlayerCard`, which
 * owns its queue, its conflict chooser and signing, and this component hands
 * its holes straight back through `onSetMine`. What this adds is the
 * partners: each gets a queue of its own (`PartnerQueue`), because each is a
 * separate card on the server with its own revision.
 *
 * A PARTNER'S CARD THAT CHANGED ELSEWHERE IS NEVER OVERWRITTEN. The partner
 * may be keeping their own card on their own phone as well. When a save comes
 * back with a card that is not the one sent, whether the club took it or not,
 * the holes changed there are shown and named (`useClubCard`), and where this
 * phone had changed the same one theirs stands: to put it back, the marker
 * presses it again, having now seen it. A hole only this phone changed goes.
 * Nobody's numbers are lost without a person seeing it happen. The
 * chooser `PlayerCard` shows for the player's own card is the right tool for
 * one's own numbers and the wrong one for somebody else's.
 *
 * HOLES THIS PHONE NEVER SENT ARE PUT BACK (11 Dec 2026). This component goes
 * when the player looks at Me or the full card, and with the page. What it had
 * not sent is still in the phone's store, and is taken up the next time it is
 * drawn (`reopen`): before, the next press for that partner wrote over it. Where
 * the club has another score the club's is shown, and the hole is named under the
 * card until somebody presses it: the page put that score there, and nobody sent it.
 *
 * Saving a partner's card is allowed by `saveScorecard` for the foursome on
 * the round's published tee sheet and nobody else; signing it is not.
 */
export function GroupScoring(props: GroupScoringProps) {
  // The group's cards in one round and no other's: they are state, and Round 2 is drawn in the same place.
  return <GroupCards key={props.stageId} {...props} />;
}

function GroupCards({
  stageId,
  holes,
  pars,
  yards,
  strokeIndex,
  me,
  myStrokes,
  onSetMine,
  mySeenOn,
  mySync,
  myRefusal = "",
  myShutAs = "",
  stopMic,
  onMicLost,
  saidLeft,
  partners,
  holding,
  startHole = 1,
  showVoice = true,
  pins = [],
  firstHole = 1,
  pointsTable = null,
  savePartner,
  keptBy = null,
}: GroupScoringProps) {
  const [cards, setCards] = useStateHere<Record<string, KeptHole[]>>(() =>
    Object.fromEntries(partners.map((p) => [p.id, Array.from({ length: holes }, (_, i) => p.strokes[i] ?? null)])),
  );
  const [statuses, setStatuses] = useState<Record<string, SyncStatus>>({});
  /** Where each partner's holes are, as their own queue reports it. */
  const [partnerSync, setPartnerSync] = useState<Record<string, HoleSync[]>>({});
  const [notes, setNotes] = useStateHere<Record<string, string>>({});
  /** The holes set aside on each partner's card, as their own queue reports them: named until they are pressed. */
  const [asides, setAsides] = useState<Record<string, AsideHole<KeptHole>[]>>({});
  /** Each partner's queue, for a press on one of their holes: it is told which hole, and the card goes. */
  const presses = useRef<Record<string, PressOn>>({});
  /** And what had been seen on it, for Picked up, which sets and takes off. */
  const seen = useRef<Record<string, SeenOn>>({});

  const report = useCallback((id: string, s: SyncStatus, holesNow: HoleSync[]) => {
    setStatuses((prev) => (prev[id]?.label === s.label && prev[id]?.tone === s.tone ? prev : { ...prev, [id]: s }));
    setPartnerSync((prev) => ((prev[id] ?? []).join(",") === holesNow.join(",") ? prev : { ...prev, [id]: holesNow }));
  }, []);
  const reportAside = useCallback((id: string, aside: AsideHole<KeptHole>[]) =>
    setAsides((prev) => ((prev[id] ?? []).length + aside.length === 0 ? prev : { ...prev, [id]: aside })), []);
  // ONE MARK A HOLE FOR THE GROUP: "Sent" only when every card on it is sent (`combineHoleSyncs`).
  const groupSync = combineHoleSyncs([mySync, ...partners.map((p) => partnerSync[p.id] ?? [])], holes);
  // The partners' cards as of this instant: a save's answer may come between a press and the render that shows it.
  const cardsNow = useRef(cards);
  const putCard = useCallback((id: string, card: KeptHole[]) => {
    cardsNow.current = { ...cardsNow.current, [id]: card };
    setCards(cardsNow.current);
  }, [setCards]);
  const takeTheirs = useCallback((id: string, name: string, taken: TakenIn) => {
    putCard(id, taken.card);
    if (taken.changed.length === 0) return;
    const then = taken.both.length > 0 ? "Check it, or press your score again." : "Check it.";
    setNotes((prev) => ({ ...prev, [id]: takenInWords(`${name.split(" ")[0]}’s`, taken.changed, firstHole, then) }));
  }, [putCard, setNotes, firstHole]);

  const setHole = (playerId: string, hole: number, value: KeptHole) => {
    if (playerId === me.id) {
      onSetMine(hole, value);
      return;
    }
    // A signed partner's card is not this phone's to write — a heard "Faye
    // five" included. The server refuses it too; this keeps it off the queue.
    if (isPartnerCardSigned(partners.find((p) => p.id === playerId)?.status)) return;
    const next = [...(cardsNow.current[playerId] ?? [])];
    next[hole] = value;
    putCard(playerId, next);
    const notSeen = presses.current[playerId]?.(hole, next);
    // The line on what the club changed on this card stays while nobody can have read it.
    if (!notSeen) setNotes((prev) => (prev[playerId] ? { ...prev, [playerId]: "" } : prev));
  };
  /** A partner's card certified while somebody was speaking takes none of it. */
  const shutAs = (id: string): ShutToSpeech => {
    if (id === me.id) return myShutAs;
    const status = partners.find((p) => p.id === id)?.status;
    return !isPartnerCardSigned(status) ? "" : status === "approved" || status === "certified" ? status : "flagged";
  };

  const spoken = useSpokenLeft((id) => (id === me.id ? myStrokes : cards[id]) ?? [], saidLeft);
  const labels = distinctLabels([me.name, ...partners.map((p) => p.name)]);

  return (
    <div>
      {partners.map((p) => (
        <PartnerQueue
          key={p.id}
          stageId={stageId}
          partner={p}
          strokes={cards[p.id]}
          shown={() => cardsNow.current[p.id] ?? []}
          presses={presses}
          seen={seen}
          holding={holding(figuresOf(cards[p.id] ?? []))}
          save={savePartner}
          kept={strokeCardKeptAs(keptBy, { stageId, playerId: p.id, name: p.name, firstHole })}
          onStatus={report}
          onTheirs={takeTheirs}
          onKept={putCard}
          onAside={reportAside}
        />
      ))}

      <HoleByHoleCard
        // Each partner's shots on their own row, as the holder's are on theirs:
        // the marker keeping a net card has to see who gets a stroke here.
        players={[
          me,
          ...partners.map((p) => ({
            id: p.id,
            name: p.name,
            shotsOn: (h: number) => p.shots?.[h] ?? 0,
            signed: isPartnerCardSigned(p.status),
          })),
        ]}
        cards={Object.fromEntries(Object.entries({ [me.id]: myStrokes, ...cards }).map(([id, card]) => [id, figuresOf(card)]))}
        pars={pars}
        yards={yards}
        strokeIndex={strokeIndex}
        holes={holes}
        // A score somebody put in: the hole was holed out in it, whatever the figure (A063).
        onSet={(id, hole, value) => setHole(id, hole, holedIn(value))}
        meId={me.id}
        startHole={startHole}
        showVoice={showVoice}
        pins={pins}
        firstHole={firstHole}
        sync={groupSync}
        refusal={myRefusal}
        shutAs={shutAs}
        spoken={spoken}
        stopMic={stopMic}
        onMicLost={onMicLost}
        {...(pointsTable
          ? (() => {
              const shotsOf = (id: string) =>
                Array.from({ length: holes }, (_, h) => (id === me.id ? me.shotsOn?.(h) : partners.find((p) => p.id === id)?.shots?.[h]) ?? 0);
              const all: Record<string, KeptHole[]> = { [me.id]: myStrokes, ...cards };
              return {
                pickedUp: Object.fromEntries(Object.entries(all).map(([id, card]) => [id, cardPickUps(card, pointsTable)])),
                seenPickedUp: (id: string, hole: number) => {
                  const had = (id === me.id ? mySeenOn(hole) : seen.current[id]?.(hole)) ?? null;
                  return had && cardPickUps([had.value], pointsTable)[0];
                },
                onPickUp: (id: string, hole: number, on: boolean) => {
                  // No par on the card, no figure to record (P44-B1): never a par of 4 put in.
                  const figure = pickUpFigure(pars, shotsOf(id), hole, holes);
                  if (on && figure === null) return;
                  setHole(id, hole, on ? pickedUpAt(figure) : null);
                },
              };
            })()
          : {})}
      />
      {/* A signed card is not hers to put right here. */}
      <SpokenLeft
        cards={[
          { who: labels[0], left: me.signed ? [] : spoken.of(me.id) },
          ...partners.map((p, i) => ({ who: labels[i + 1], left: isPartnerCardSigned(p.status) ? [] : spoken.of(p.id) })),
        ]}
        firstHole={firstHole}
      />

      {/* Where each partner's card has got to — the same words the player's
          own card uses, so "Saved" means the same thing on every line. */}
      <ul aria-label="Your group’s cards" style={{ listStyle: "none", margin: "12px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        {partners.map((p) => (
          <li key={p.id} style={{ fontSize: 14, lineHeight: 1.5 }}>
            <strong style={{ fontWeight: 600 }}>{p.name}</strong>
            <span className="text-muted"> — {statuses[p.id]?.label ?? "No changes yet"}</span>
            {notes[p.id] && (
              <span role="status" style={{ display: "block", color: "var(--color-text)" }}>
                {notes[p.id]}
              </span>
            )}
            {setAsideWords(asides[p.id] ?? [], p.name.split(" ")[0], firstHole).map((line) => (
              <span key={line} role="status" style={{ display: "block", color: "var(--color-text)" }}>
                {line}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One partner's card on its way to the server — kept on the phone first, like
 * every card in the app (`useClubCard`). Renders nothing: it exists so each
 * partner has a hook of their own, which a loop over a changing list cannot.
 */
function PartnerQueue({
  stageId,
  partner,
  strokes,
  shown,
  presses,
  seen,
  holding,
  save,
  kept,
  onStatus,
  onTheirs,
  onKept,
  onAside,
}: {
  stageId: string;
  partner: GroupPartner;
  strokes: KeptHole[] | undefined;
  /** The same card as of this instant, a press not yet drawn included. */
  shown: () => KeptHole[];
  /** Where this card's queue is told of a press on one of its holes. */
  presses: RefObject<Record<string, PressOn>>;
  /** And where the page asks what had been seen on one. */
  seen: RefObject<Record<string, SeenOn>>;
  holding: boolean;
  /** Absent: the signed-in card's own `saveScorecard`, looked up only when a card is sent. */
  save?: PartnerSave;
  /** Whose card this is and who keeps it, for its copy on the phone. */
  kept: KeptAs | null;
  onStatus: (id: string, s: SyncStatus, holes: HoleSync[]) => void;
  onTheirs: (id: string, name: string, taken: TakenIn) => void;
  /** The card with this phone's unsent holes put back. */
  onKept: (id: string, card: KeptHole[]) => void;
  /** The holes set aside on it, each time they change. */
  onAside: (id: string, aside: AsideHole<KeptHole>[]) => void;
}) {
  const [drawn] = useState(() => [...(strokes ?? [])]);
  const [drawnFor] = useState<DrawnFor>(() => ({ stageId, playerId: partner.id }));
  const queue = useClubCard({
    stageId,
    playerId: partner.id,
    holding,
    // The partner's card as the server held it when this view opened.
    drawn,
    revision: partner.revision,
    writeNo: partner.writeNo,
    kept,
    write: (card, read, revision, from) =>
      save
        ? from
          ? save(stageId, partner.id, card, revision, read, from)
          : save(stageId, partner.id, card, revision, read)
        : saveSignedIn(stageId, partner.id, card, revision, drawnFor, read, from),
    shown,
    take: (taken) => onTheirs(partner.id, partner.name, taken),
  });

  const { push, recovered, recoveredOver, clearRecovered, aside, pressed, seenOn } = queue;
  // Through a ref: both are made anew at every render, and the copy is taken up once.
  const club = useRef({ inDoubt: queue.inDoubt, reopen: queue.reopen });
  club.current = { inDoubt: queue.inDoubt, reopen: queue.reopen };
  /**
   * A card goes when one of its holes is PRESSED, and the queue is told which. It was sent whenever the card on the screen had
   * changed, so a press on the figure the page itself had put there sent nothing, and nobody could say which hole was pressed.
   * A card nobody presses is not sent: a partner's blank one was, the moment this view opened (11 Oct 2026).
   */
  useEffect(() => {
    presses.current[partner.id] = pressed;
    seen.current[partner.id] = seenOn;
  }, [presses, seen, partner.id, pressed, seenOn]);

  useEffect(() => {
    if (!recovered) return;
    const signed = isPartnerCardSigned(partner.status);
    const { card } = club.current.reopen(Array.isArray(recovered) ? recovered : [], recoveredOver ?? [], signed);
    // The old copy goes and the new one is kept in the same breath: never a moment with neither.
    clearRecovered();
    // The same as the club's, with a hole an older save may still change: it goes as well (20 Dec 2026).
    if (cardRevision(card) !== cardRevision(drawn) || (!signed && club.current.inDoubt(card))) push(card);
    onKept(partner.id, card);
  }, [recovered, recoveredOver, clearRecovered, push, drawn, onKept, partner.id, partner.status]);

  useEffect(() => {
    onAside(partner.id, aside);
  }, [aside, onAside, partner.id]);

  // Joined, so the effect below fires when a hole's state changes and not on every render.
  const holesKey = queue.holes.join(",");
  useEffect(() => {
    onStatus(partner.id, queue.status, holesKey ? (holesKey.split(",") as HoleSync[]) : []);
  }, [queue.status, holesKey, onStatus, partner.id]);

  return null;
}
