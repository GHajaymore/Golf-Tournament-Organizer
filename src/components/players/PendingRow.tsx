"use client";
import { useId, useRef, useState } from "react";
import { approveSignup, removeSignup } from "@/app/actions/tournament";
import { Icon } from "@/components/Icon";
import Link from "@/components/RoomLink";
import { answeredWords, type RowAnswer } from "@/lib/domain/entries-room";
import { isGuest } from "@/lib/domain/entry-standing";
import type { FieldPlayer } from "@/lib/domain/field-rows";
import { GUEST_WORDS, guestFigure } from "@/lib/domain/guest-entry";
import { inWords } from "@/lib/press-in-words";
import type { RowMore } from "./FieldRowMore";

/**
 * AN ENTRY AWAITING A YES OR A NO, under its own row (page 80, parts 3a and 6): a member's or a guest's, Accept and Decline, and for a
 * guest in a net event the committee's figure, which Accept waits for. ANSWERED, IT KEEPS ITS HEIGHT AND SAYS SO: the next entry never
 * comes up under the same thumb, so a second tap accepts nobody unread.
 */
export function PendingRow({ player: p, more, answer, gone, onAnswer }: {
  player: FieldPlayer;
  more: RowMore;
  answer: RowAnswer | null;
  /** Answered or taken out by another hand. */
  gone: boolean;
  onAnswer: (answer: RowAnswer) => void;
}) {
  const W = GUEST_WORDS;
  const guest = isGuest(p);
  const gave = p.asked?.gave ?? "";
  const [figure, setFigure] = useState(gave);
  // Corrected on this entry while it waits: a box nobody has typed in follows it, or Accept would put the old figure back.
  const [was, setWas] = useState(gave);
  if (was !== gave) {
    setWas(gave);
    if (figure === was) setFigure(gave);
  }
  const [busy, setBusy] = useState<RowAnswer | null>(null);
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  const hintId = useId();
  const { value, hint, ready } = guestFigure(figure, gave, guest && more.pending.netEvent);
  const door: string | null = more.archived ? null : more.pending.approve;

  const press = async (said: "accepted" | "declined") => {
    if (busy || (said === "accepted" && !ready)) return;
    if (said === "declined" && guest && !window.confirm(W.declineConfirm(p.name))) return;
    setHeight(box.current?.offsetHeight);
    setBusy(said);
    setProblem("");
    const res = await inWords<{ ok: boolean; error?: string }>(() => (said === "accepted" ? approveSignup(p.id, guest && more.pending.netEvent ? value : undefined) : removeSignup(p.id)), {
      not: said === "accepted" ? "Not accepted" : "Not declined",
      nothingTyped: !guest,
    });
    setBusy(null);
    if (res.ok) onAnswer(said);
    else setProblem(res.error ?? "That did not save.");
  };

  const over = answer ? answeredWords(answer, p.status) : gone ? "No longer waiting" : null;
  return (
    <div ref={box} className="f-ask" style={over ? { minHeight: height } : undefined} data-pending-row={p.id}>
      {over ? (
        <p role="status" className="f-said">
          {answer === "accepted" && <Icon name="check" />} {over}
          {answer === "accepted" && guest && (
            <>
              {" · "}
              <Link href="/stages">{W.putInGroup}</Link>
            </>
          )}
        </p>
      ) : (
        <>
          {p.asked && (
            <p className="f-why">
              {W.asked(p.asked.at)} · {p.asked.by ? W.invitedBy(p.asked.by) : W.noInviter}
            </p>
          )}
          {guest && more.pending.netEvent && (
            <label className="f-box">
              <span className="f-box-lab">{W.figureBoxLabel}</span>
              <input className="input" inputMode="text" autoComplete="off" maxLength={12} value={figure} aria-describedby={hintId} onChange={(e) => setFigure(e.target.value)} />
            </label>
          )}
          {guest && (
            <p id={hintId} className="f-why" data-testid="figure-hint">
              {hint}
            </p>
          )}
          {door && <p className="f-why">{door}</p>}
          {!more.archived && (
            <div className="f-answers">
              {!door && (
                <button type="button" className="btn btn-secondary btn-name" aria-disabled={!ready || busy !== null || undefined} aria-describedby={ready ? undefined : hintId} onClick={() => void press("accepted")}>
                  <span>{busy === "accepted" ? "Accepting…" : p.sameNameAs ? W.approveDifferent : "Accept"}<span className="sr-only"> {p.name}</span></span>
                </button>
              )}
              {!more.pending.decline && (
                <button type="button" className="btn btn-secondary btn-name" aria-disabled={busy !== null || undefined} onClick={() => void press("declined")}>
                  <span>{busy === "declined" ? "Declining…" : p.sameNameAs ? W.declineAlready : "Decline"}<span className="sr-only"> {p.name}</span></span>
                </button>
              )}
            </div>
          )}
          {problem && (
            <p role="alert" className="form-error">
              {problem}
            </p>
          )}
        </>
      )}
    </div>
  );
}
