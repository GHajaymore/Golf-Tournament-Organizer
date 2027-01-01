"use client";
import { useEffect, useState, useTransition, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { setEventStatus } from "@/app/actions/tournament";
import type { FirstPlace } from "@/lib/domain/first-place";
import type { NextAction, WayOut } from "@/lib/domain/tournament-status";
import { FirstPlaceSettle, useFirstPlaceFacts } from "../FirstPlaceSettle";
import { FinalConfirm, type FinalBoxParts } from "./FinalConfirm";

/**
 * COMPLETING AND REOPENING, PRESSED FROM WHEREVER THE PRESS STANDS (K7 piece H4, 28 Dec 2026). The status card held this: which
 * box is open, what the server asked, what it refused. On the new Home the press is not the card's (Make results final is the
 * Dock's; Reopen and "End this event early…" are under More at the card's foot), so the whole of it is here, once, and each
 * place that presses asks it. No registry: whoever presses holds its own boxes and says its own refusal where it was pressed.
 *
 * ONE PATH, as it always was: Complete (the button, or ending early) asks about a round nobody played first, then the free
 * plan's keeping notice, then confirms; Reopen confirms. So ending early asks exactly what completing asks.
 *
 * COMPLETING AND REOPENING ARE CONFIRMED (2026-10-10). Completing publishes the result as final and closes every open round; it
 * took one click, and nothing on screen undid it. Every club system asks before it finalizes, and lets the committee reopen to
 * correct a card.
 *
 * `mount`: where the boxes stand. Null, they are drawn in place and are today's, to the letter (the status card, which is outside
 * every room). On the new Home the press is inside Home's room, which is a size container: a fixed box in it would be placed
 * against the room, so the boxes go where the club's colours are set (the caller hands the place in), in the card's look, fetched
 * as a part of its own only there.
 */
export interface StatusMoveFacts {
  /**
   * THE TOURNAMENT THE PRESS IS FOR (F2). Complete and Reopen send it, and the server refuses the move in words unless it is
   * still the session's tournament. Empty, every move is refused as out of date: closed, never the cookie's guess.
   */
  eventId: string;
  /** The event's name, said in each box. */
  name: string;
  /** The results are final now: reopening asks first. */
  completed: boolean;
  /** Completing starts the days after which the event is deleted (`wipesOnCloseFor`): the box asks first, with the way to Reports. */
  deletesOnComplete: boolean;
  /** The upgrade that would keep it, asked before anything is deleted. */
  keepOffer?: string;
  /** First place, where somebody was level for it: asked in whichever box makes the results final. */
  firstPlaces: readonly FirstPlace[];
  /** An Organizer, who may say a play-off decided a first place. */
  canSettle: boolean;
}

export interface StatusMoves {
  /** Press Complete (or ending early) or Reopen. Anything else is not this hook's and does nothing. */
  press: (a: NextAction) => void;
  /** Forget what the server last refused, before a press that is somebody else's (the card's own Publish). */
  reset: () => void;
  pending: boolean;
  /** What the server said when it refused, or "". Known only after the press: the page and the server read a moment apart. */
  refused: string;
  /** Where the last refusal is put right, as the machine says it, or null. Said only with it: no refusal, no way out. */
  wayOut: WayOut | null;
  /** The first-place lines, as the boxes draw them and as an assistant reads them on the card. False where nobody was level. */
  firstPlace: ReactNode;
  /** The boxes: in place, or in `mount` while one is open. */
  boxes: ReactNode;
}

export function useStatusMoves(x: StatusMoveFacts, mount: (() => Element) | null): StatusMoves {
  // Sent first with every press: the tournament this press is for, never the one the cookie names by now.
  const { eventId } = x;
  /** The play-off question is open in the box: its Save and Cancel are then the only presses (`FirstPlaceSettle`). */
  const [askingFirst, setAskingFirst] = useState(false);
  /** Held here: the box is shut and opened again, and a save whose answer was lost is still not known to be stored. */
  const firstPlaceFacts = useFirstPlaceFacts(x.firstPlaces);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [confirmingStatus, setConfirmingStatus] = useState<"completed" | "live" | null>(null);
  /** The question completing asks while it is open, and the words of the one answered yes: the yes is to those and no others. */
  const [askingUnplayed, setAskingUnplayed] = useState("");
  const [agreedTo, setAgreedTo] = useState("");
  const [pending, startTransition] = useTransition();
  const [refused, setRefused] = useState("");
  const [wayOut, setWayOut] = useState<WayOut | null>(null);
  /** THE BOXES' NEW LOOK: fetched only where the boxes stand apart from the press (the new Home), so today's Home is sent none of it. */
  const apart = mount !== null;
  const [look, setLook] = useState<ComponentType<FinalBoxParts> | null>(null);
  useEffect(() => {
    if (!apart) return;
    let here = true;
    void import("./BoxLook").then(({ FinalBoxLook }) => {
      if (here) setLook(() => FinalBoxLook);
      // The look did not come (no signal, or she left the page while it was on its way): the box stays today's, as with `loadLook`.
    }, () => {});
    return () => {
      here = false;
    };
  }, [apart]);

  /** What the server answered, whichever dialog pressed: its question, the free plan's, or a refusal. */
  const answered = (res: Awaited<ReturnType<typeof setEventStatus>> | undefined) => {
    if (res?.needsUnplayedConfirm) {
      setAgreedTo("");
      setAskingUnplayed(res.error ?? "");
    } else if (res?.needsDeleteConfirm) setConfirmingDelete(true);
    else if (res && !res.ok) {
      setRefused(res.error ?? "That could not be done.");
      setWayOut(res.wayOut ?? null);
    }
  };
  const reset = () => {
    setRefused("");
    setAgreedTo("");
  };
  const press = (a: NextAction) => {
    reset();
    const to = a.kind === "complete" ? "completed" : a.kind === "reopen" ? "live" : null;
    if (!to) return;
    if (to === "completed" && a.asks) {
      setAskingUnplayed(a.asks);
      return;
    }
    if (to === "completed" && x.deletesOnComplete) {
      setConfirmingDelete(true);
      return;
    }
    if (to === "completed" || (to === "live" && x.completed)) {
      setConfirmingStatus(to);
      return;
    }
    startTransition(async () => {
      // The server asks too: it is the one that knows for certain.
      answered(await setEventStatus(eventId, to));
    });
  };

  /** Drawn in whichever box is the one that makes the results final: the confirmation, the free plan's, or an unplayed round's. */
  const firstPlace = x.firstPlaces.length > 0 && (
    <FirstPlaceSettle places={x.firstPlaces} canSettle={x.canSettle} asking={askingFirst} onAsking={setAskingFirst} kept={firstPlaceFacts} />
  );

  const drawn = (
    <FinalConfirm
      look={look}
      name={x.name}
      askingUnplayed={askingUnplayed}
      confirmingDelete={confirmingDelete}
      confirmingStatus={confirmingStatus}
      askingFirst={askingFirst}
      pending={pending}
      deletesOnComplete={x.deletesOnComplete}
      keepOffer={x.keepOffer}
      firstPlace={firstPlace}
      onShutUnplayed={() => setAskingUnplayed("")}
      onCompleteAnyway={() => {
        // What this box SHOWED, not what the page would ask now: it may have been open while something else came up.
        const shown = askingUnplayed;
        setAskingUnplayed("");
        setAgreedTo(shown);
        if (x.deletesOnComplete) {
          setConfirmingDelete(true);
          return;
        }
        startTransition(async () => answered(await setEventStatus(eventId, "completed", false, shown)));
      }}
      onShutDelete={() => setConfirmingDelete(false)}
      onCompleteIt={() =>
        startTransition(async () => {
          // Completes it and starts its fifteen days, read-only; a refusal (a disputed card) comes back here.
          const res = await setEventStatus(eventId, "completed", true, agreedTo);
          setConfirmingDelete(false);
          answered(res);
        })
      }
      onShutStatus={() => setConfirmingStatus(null)}
      onConfirmStatus={() => {
        const to = confirmingStatus;
        if (!to) return;
        startTransition(async () => {
          const res = await setEventStatus(eventId, to);
          setConfirmingStatus(null);
          answered(res);
        });
      }}
    />
  );
  // Apart from the press, a box is mounted only while one is open: that is after a press, so never on the server, which draws no portal.
  const open = askingUnplayed !== "" || confirmingDelete || confirmingStatus !== null;
  const boxes = mount === null ? drawn : open ? createPortal(drawn, mount()) : null;
  return { press, reset, pending, refused, wayOut, firstPlace, boxes };
}
