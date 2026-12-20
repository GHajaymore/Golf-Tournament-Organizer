"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStateHere } from "./useStateHere";
import { HoleByHoleCard, type CardPlayer } from "@/components/HoleByHoleCard";
import { saveScorecard } from "@/app/actions/tournament";
import { useClubCard, type ClubAnswer } from "@/components/useClubCard";
import { cardRevision, combineHoleSyncs, keptCardChanged, keptHolesOver, type HoleSync, type SyncStatus } from "@/lib/domain/pending-card";
import { takenInWords, type TakenIn } from "@/lib/domain/card-write";
import { holeNumber } from "@/lib/domain/hole-number";
import type { PinSheet } from "@/lib/domain/pin-sheet";
import { cardPickUps, pickUpFigure, type PointsTable } from "@/lib/domain/card-points";
import { figuresOf, holedIn, holeWords, keptCard, marksOf, pickedUpAt, sameAnswer, type KeptHole } from "@/lib/domain/phone-card";
import { isPartnerCardSigned } from "@/lib/domain/card-approval";
import type { DrawnFor } from "@/lib/domain/card-drawn-for";

export interface GroupPartner {
  id: string;
  name: string;
  /** Each hole's figure and what was said of it (`KeptHole`). Plain figures are a card nobody has marked. */
  strokes: KeptHole[];
  revision: string;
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
) => Promise<ClubAnswer>;

/** The signed-in marker's door, with what was said of each hole beside its figure (A063). */
const saveSignedIn = async (stageId: string, partnerId: string, card: KeptHole[], revision: string, drawnFor: DrawnFor): Promise<ClubAnswer> => {
  const res = await saveScorecard(stageId, partnerId, figuresOf(card), revision, undefined, { pickUps: marksOf(card), drawnFor });
  // Another round's card: nobody's figure to choose between, so it is a refusal in words and the holes stay on the phone.
  if (!res.ok && res.refused) throw new Error(res.refused);
  return res.ok
    ? { ok: true, revision: res.revision, stored: keptCard(res.stored, res.storedPickUps, card.length) }
    : { ok: false, conflict: { revision: res.conflict.revision, strokes: keptCard(res.conflict.strokes, res.conflict.pickUps, card.length) } };
};

type GroupScoringProps = {
  /**
   * How a partner's card is saved. The signed-in card's `saveScorecard` by
   * default; the round-code card passes its own (`savePlayCard` with the
   * group's epoch, 2026-11-05) — the same answer shape, so the same queue.
   */
  savePartner?: PartnerSave;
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
  /** Where the holder's own holes are, from `PlayerCard`'s queue. */
  mySync: HoleSync[];
  /** The server's words for a refusal of the holder's own card. */
  myRefusal?: string;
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
 * drawn (`keptHolesOver`): before, the next press for that partner wrote over it.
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
  mySync,
  myRefusal = "",
  partners,
  holding,
  startHole = 1,
  showVoice = true,
  pins = [],
  firstHole = 1,
  pointsTable = null,
  savePartner,
}: GroupScoringProps) {
  const [cards, setCards] = useStateHere<Record<string, KeptHole[]>>(() =>
    Object.fromEntries(partners.map((p) => [p.id, Array.from({ length: holes }, (_, i) => p.strokes[i] ?? null)])),
  );
  const [statuses, setStatuses] = useState<Record<string, SyncStatus>>({});
  /** Where each partner's holes are, as their own queue reports it. */
  const [partnerSync, setPartnerSync] = useState<Record<string, HoleSync[]>>({});
  const [notes, setNotes] = useStateHere<Record<string, string>>({});

  const report = useCallback((id: string, s: SyncStatus, holesNow: HoleSync[]) => {
    setStatuses((prev) => (prev[id]?.label === s.label && prev[id]?.tone === s.tone ? prev : { ...prev, [id]: s }));
    setPartnerSync((prev) => ((prev[id] ?? []).join(",") === holesNow.join(",") ? prev : { ...prev, [id]: holesNow }));
  }, []);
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

  const takeKept = useCallback((id: string, name: string, card: KeptHole[], said: string[]) => {
    putCard(id, card);
    if (said.length === 0) return;
    setNotes((prev) => ({
      ...prev,
      [id]: `${name.split(" ")[0]}: this phone had another score, not sent, for hole ${said.join(", ")}. The club’s is shown. Check it.`,
    }));
  }, [putCard, setNotes]);

  const setHole = (playerId: string, hole: number, value: KeptHole) => {
    if (playerId === me.id) {
      onSetMine(hole, value);
      return;
    }
    // A signed partner's card is not this phone's to write — a heard "Faye
    // five" included. The server refuses it too; this keeps it off the queue.
    if (isPartnerCardSigned(partners.find((p) => p.id === playerId)?.status)) return;
    setNotes((prev) => (prev[playerId] ? { ...prev, [playerId]: "" } : prev));
    const next = [...(cardsNow.current[playerId] ?? [])];
    next[hole] = value;
    putCard(playerId, next);
  };

  return (
    <div>
      {partners.map((p) => (
        <PartnerQueue
          key={p.id}
          stageId={stageId}
          partner={p}
          strokes={cards[p.id]}
          shown={() => cardsNow.current[p.id] ?? []}
          holding={holding(figuresOf(cards[p.id] ?? []))}
          save={savePartner}
          onStatus={report}
          onTheirs={takeTheirs}
          onKept={takeKept}
          firstHole={firstHole}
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
        {...(pointsTable
          ? (() => {
              const shotsOf = (id: string) =>
                Array.from({ length: holes }, (_, h) => (id === me.id ? me.shotsOn?.(h) : partners.find((p) => p.id === id)?.shots?.[h]) ?? 0);
              const all: Record<string, KeptHole[]> = { [me.id]: myStrokes, ...cards };
              return {
                pickedUp: Object.fromEntries(Object.entries(all).map(([id, card]) => [id, cardPickUps(card, pointsTable)])),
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
  holding,
  save,
  onStatus,
  onTheirs,
  onKept,
  firstHole,
}: {
  stageId: string;
  partner: GroupPartner;
  strokes: KeptHole[] | undefined;
  /** The same card as of this instant, a press not yet drawn included. */
  shown: () => KeptHole[];
  holding: boolean;
  /** Absent: the signed-in card's own `saveScorecard`, looked up only when a card is sent. */
  save?: PartnerSave;
  onStatus: (id: string, s: SyncStatus, holes: HoleSync[]) => void;
  onTheirs: (id: string, name: string, taken: TakenIn) => void;
  /** The card with this phone's unsent holes put back, and each kept score that was not, as "3 (7)". */
  onKept: (id: string, name: string, card: KeptHole[], said: string[]) => void;
  firstHole: number;
}) {
  /**
   * The card as THIS PHONE last knew it — loaded, or last HANDED TO THE QUEUE.
   * What "changed" is measured against, and deliberately not the club's revision:
   * for a partner with no card the server's is "no card", which no card of any
   * length matches, so their blank card was sent the moment this view opened.
   * See `keptCardChanged`.
   *
   * Not "last sent": a score put back before the save went then matched the
   * card before it, was never handed on, and the wrong one was sent.
   */
  const known = useRef(cardRevision(strokes ?? []));

  const [drawn] = useState(() => [...(strokes ?? [])]);
  const [drawnFor] = useState<DrawnFor>(() => ({ stageId, playerId: partner.id }));
  const queue = useClubCard({
    stageId,
    playerId: partner.id,
    holding,
    // The partner's card as the server held it when this view opened.
    drawn,
    revision: partner.revision,
    write: (card, read, revision) =>
      save ? save(stageId, partner.id, card, revision, read) : saveSignedIn(stageId, partner.id, card, revision, drawnFor),
    shown,
    take: (taken) => {
      // Handed to the queue, where there is any of it to send, by `useClubCard`: not a change to send again.
      known.current = cardRevision(taken.card);
      onTheirs(partner.id, partner.name, taken);
    },
  });

  const { push, recovered, recoveredOver, clearRecovered } = queue;
  // Through a ref: both are made anew at every render, and the copy is taken up once.
  const club = useRef({ inDoubt: queue.inDoubt, overOurOwn: queue.overOurOwn });
  club.current = { inDoubt: queue.inDoubt, overOurOwn: queue.overOurOwn };
  useEffect(() => {
    // Only a card that has CHANGED on this phone is worth sending — which
    // skips the card as loaded (a partner's blank one included), and the
    // partner's own card after taking it.
    if (!strokes || !keptCardChanged(strokes, known.current)) return;
    known.current = cardRevision(strokes);
    push(strokes);
  }, [strokes, push]);

  useEffect(() => {
    if (!recovered) return;
    const held = strokes ?? [];
    const signed = isPartnerCardSigned(partner.status);
    const kept = Array.isArray(recovered) ? recovered : [];
    const had = recoveredOver ?? [];
    const { card, differs } = keptHolesOver(kept, held, held.length, had, club.current.overOurOwn(kept, had));
    // A signed card takes nothing from here, so a hole it lacks is said as well as one it has another score for.
    const notPut = signed ? card.flatMap((v, i) => (v !== null && !sameAnswer(v, held[i]) ? [i] : [])).concat(differs) : differs;
    const said = [...new Set(notPut)].sort((a, b) => a - b).map((i) => `${holeNumber(i, firstHole)} (${holeWords(recovered[i])})`);
    const now = signed ? [...held] : card;
    // The old copy goes and the new one is kept in the same breath: never a moment with neither.
    clearRecovered();
    // The same as the club's, with a hole an older save may still change: it goes as well (20 Dec 2026).
    if (cardRevision(now) !== cardRevision(held) || (!signed && club.current.inDoubt(now))) {
      known.current = cardRevision(now);
      push(now);
    }
    onKept(partner.id, partner.name, now, said);
  }, [recovered, recoveredOver, clearRecovered, push, strokes, onKept, firstHole, partner.id, partner.name, partner.status]);

  // Joined, so the effect below fires when a hole's state changes and not on every render.
  const holesKey = queue.holes.join(",");
  useEffect(() => {
    onStatus(partner.id, queue.status, holesKey ? (holesKey.split(",") as HoleSync[]) : []);
  }, [queue.status, holesKey, onStatus, partner.id]);

  return null;
}
