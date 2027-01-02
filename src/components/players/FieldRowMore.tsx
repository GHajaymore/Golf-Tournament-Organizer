"use client";
import { useId, useState } from "react";
import { AskedUnder } from "@/components/AskedUnder";
import { Icon } from "@/components/Icon";
import { PlayerLinkPanel } from "@/components/PlayerLinkPanel";
import Link from "@/components/RoomLink";
import type { RowAnswer } from "@/lib/domain/entries-room";
import { isGuest } from "@/lib/domain/entry-standing";
import { remainingRoundsConfirm } from "@/lib/domain/field-change";
import type { FieldPlayer } from "@/lib/domain/field-rows";
import { flightOptionLabel } from "@/lib/domain/flight-label";
import { GUEST_WORDS } from "@/lib/domain/guest-entry";
import { indexFigure } from "@/lib/domain/handicap-label";
import { PLAYER_LINK_WORDS } from "@/lib/domain/player-link";
import type { Boxes, Draft, Offer } from "./FieldList";
import { PromotedBadge } from "./PromotedBadge";

/**
 * ALL THAT A PLAYER'S ROW DOES IN THE ENTRIES ROOM BESIDE ITS HANDICAP AND EMAIL (page 80, parts 1 and 3a): tees, a flight for a
 * player in none, the name on public pages, a guest's link, and leaving the field. Each is today's own door, with today's refusal in
 * its place where it is shut. What is chosen is part of the row's one draft, so the Dock's Save keeps it.
 */
export interface RowMore {
  eventName: string;
  archived: boolean;
  /** The sets there are, and why one player's may not change now; null where the tees are not a player's own choice. */
  tees: { sets: readonly { id: string; name: string }[]; defaultName: string; door: string | null } | null;
  /** Null for an event with no flights. */
  flights: {
    list: readonly { id: string; label: string; tee?: string | null }[];
    /** Why nobody in no flight can be put in one here, or null. */
    door: string | null;
    /** A round is over and another is left: what placing somebody now means is said, and the Dock's Save is the yes. */
    remaining: { missed: readonly string[]; by: Readonly<Record<string, readonly string[]>>; staysRanked: boolean } | null;
    /** In a cup a player is put in a team on Cup teams. */
    cupTeamsHref: string | null;
  } | null;
  /** Leaving the field: Withdraw under way, Remove before it. */
  out: { label: string; answer: RowAnswer; door: string | null; asks: (player: FieldPlayer) => string };
  pending: { approve: string | null; decline: string | null; netEvent: boolean };
  /** While several are being removed: who is ticked. */
  ticks: { on: ReadonlySet<string>; turn: (id: string) => void } | null;
  /** Counts the presses on the room's figures: each begins the list again. */
  turn: number;
}

export function RowBadges({ player: p }: { player: FieldPlayer }) {
  return (
    <>
      {p.promotedAt && <PromotedBadge promotedAt={p.promotedAt} />}
      {p.sameNameAs && (
        <span className="f-same" data-testid="same-name">
          <Icon name="warning" /> {GUEST_WORDS.sameName(p.sameNameAs)}
        </span>
      )}
    </>
  );
}

/** A box that only reads: what it holds, and why it cannot be changed here. */
function Reads({ label, says, why }: { label: string; says: string; why?: string | null }) {
  return (
    <p className="f-box f-read">
      <span className="f-box-lab">{label}</span> <span>{says}</span>
      {why && <span className="r-source">{why}</span>}
    </p>
  );
}

export function RowMoreBoxes({ player: p, boxes, more, onChange }: { player: FieldPlayer; boxes: Boxes; more: RowMore; onChange: (change: Draft) => void }) {
  const id = useId();
  const [link, setLink] = useState(false);
  const { tees, flights } = more;
  const unplaced = flights !== null && p.status === "confirmed" && !p.flight;
  const inherited = p.inheritedTee || tees?.defaultName || "Tournament's tees";
  return (
    <>
      {tees &&
        (tees.door ? (
          <Reads label="Tees" says={tees.sets.find((t) => t.id === p.teeId)?.name ?? inherited} why={tees.door} />
        ) : (
          <div className="f-box">
            <label htmlFor={`${id}-tees`} className="f-box-lab">
              Tees
            </label>
            <select id={`${id}-tees`} className="input" aria-label={`Tees for ${p.name}`} value={boxes.teeId ?? ""} onChange={(e) => onChange({ teeId: e.target.value || null })}>
              <option value="">{inherited}</option>
              {tees.sets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        ))}
      {unplaced &&
        (flights.cupTeamsHref ? (
          <p className="f-box f-read">
            <span className="f-box-lab">Team</span>{" "}
            <span>
              No team yet. <Link href={flights.cupTeamsHref}>Put them on one on Cup teams</Link>
            </span>
          </p>
        ) : flights.door ? (
          <Reads label="Flight" says="No flight" why={flights.door} />
        ) : (
          <div className="f-box">
            <label htmlFor={`${id}-flight`} className="f-box-lab">
              Flight
            </label>
            <select id={`${id}-flight`} className="input" aria-label={`Flight for ${p.name}`} value={boxes.groupId} onChange={(e) => onChange({ groupId: e.target.value })}>
              <option value="">Choose a flight</option>
              {flights.list.map((f) => (
                <option key={f.id} value={f.id}>
                  {flightOptionLabel(f.label, f.tee)}
                </option>
              ))}
            </select>
            {flights.remaining && boxes.groupId && (
              <p className="f-why" role="status">
                {remainingRoundsConfirm(p.name, flights.remaining.missed, flights.remaining.by[p.id] ?? flights.remaining.missed, flights.remaining.staysRanked)}
              </p>
            )}
          </div>
        ))}
      {p.phone && <Reads label="Mobile" says={p.phone} />}
      {p.homeClub && <Reads label="Home club" says={p.homeClub} />}
      <label className="f-wide f-tick">
        <input type="checkbox" checked={boxes.withheld} onChange={(e) => onChange({ withheld: e.target.checked })} />
        <span>Don&rsquo;t show name on public pages</span>
      </label>
      {/* A GUEST'S WAY IN IS THEIR PLAYER LINK (J39/J40): no email, no app. The code is fetched only by a press. */}
      {isGuest(p) && (
        <div className="f-wide">
          <button type="button" className="r-press" aria-expanded={link} aria-label={`${PLAYER_LINK_WORDS.panelButton} for ${p.name}`} onClick={() => setLink((on) => !on)}>
            {PLAYER_LINK_WORDS.panelButton}
          </button>
          {link && <PlayerLinkPanel playerId={p.id} name={p.name} eventName={more.eventName} />}
        </div>
      )}
    </>
  );
}

/** Withdraw or Remove, alone at the foot of the open row. Asked, the press itself becomes Keep: a second tap answers no. */
export function RowOut({ player: p, more, out, onOut }: { player: FieldPlayer; more: RowMore; out: { busy: boolean; problem: string } | null; onOut: () => void }) {
  const [asked, setAsked] = useState(false);
  const { label, door, asks } = more.out;
  if (door) return <p className="f-wide f-out r-source">{door}</p>;
  return (
    <div className="f-wide f-out">
      <button type="button" className="r-press" aria-label={asked ? `Keep ${p.name}` : `${label} ${p.name}`} onClick={() => setAsked((on) => !on)}>
        {asked ? "Keep" : label}
      </button>
      {asked && <AskedUnder says={asks(p)} yes={label} off={Boolean(out?.busy)} onYes={onOut} />}
      {out?.problem && (
        <p role="alert" className="form-error">
          {out.problem}
        </p>
      )}
    </div>
  );
}

/** Members still holds the figure a saved row had (2026-10-16): offered in one press, and the line keeps its place when it is answered. */
export function MembersOffer({ offer, onAnswer }: { offer: Offer; onAnswer: (offer: Offer, yes: boolean) => void }) {
  if (offer.done) {
    return (
      <p role="status" className="f-offer">
        {offer.done}
      </p>
    );
  }
  return (
    <div className="f-offer">
      <span>
        Members still has <b>{indexFigure(offer.memberFrom)}</b> for {offer.name}, which every tournament they enter copies.
      </span>
      <button type="button" className="r-press" aria-disabled={offer.busy || undefined} onClick={() => onAnswer(offer, true)}>
        Make it {indexFigure(offer.to)} on Members
      </button>
      <button type="button" className="r-press" aria-disabled={offer.busy || undefined} onClick={() => onAnswer(offer, false)}>
        Leave it
      </button>
    </div>
  );
}
