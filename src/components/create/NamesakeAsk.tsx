"use client";
import { useState, type TransitionStartFunction } from "react";
import { askToJoinNamesake } from "@/app/actions/join";
import { Icon } from "../Icon";

/**
 * "ASK THEM TO ADD YOU", the panel shown when the club's name is already here (lifted from `CreateFirstTournament`,
 * R5 commit 1; markup and behaviour unchanged).
 *
 * The warning above it names who runs the outfit and says "ask them to add you". Without this panel that sentence
 * sends somebody off to find a phone number, so the ask happens here and the club answers on its own access screen.
 *
 * NOTHING HERE BLOCKS THEM. The caller's Create button stays live the whole time: a secretary who reads email on
 * Sunday must not be able to stop somebody running a tournament on Thursday. The caller's own transition is passed
 * in (`pending`, `startTransition`) so that, as before, Create waits while an ask is being sent.
 */
export function NamesakeAsk({
  fid,
  orgName,
  pending,
  startTransition,
}: {
  fid: string;
  orgName: string;
  pending: boolean;
  startTransition: TransitionStartFunction;
}) {
  const [askError, setAskError] = useState("");
  /** One line they can send with the ask: "I run the Thursday draw with Dana." */
  const [askNote, setAskNote] = useState("");
  /** Set once they have asked, so the panel says so instead of offering again. */
  const [asked, setAsked] = useState("");
  return (
    <div className="card" style={{ gap: 8, padding: "10px 12px" }}>
      {asked ? (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          <Icon name="check" /> Asked {asked}. They will see it on their access screen and by
          email. You can still set up your own below — nothing is waiting on them.
        </p>
      ) : (
        <>
          <label htmlFor={`${fid}-ask`} style={{ fontSize: 13 }}>
            Ask them to add you{" "}
            <span className="text-muted" style={{ fontWeight: 400 }}>
              — they see your name and email, you are told nothing about them
            </span>
          </label>
          <input
            id={`${fid}-ask`}
            className="input"
            value={askNote}
            maxLength={300}
            onChange={(e) => setAskNote(e.target.value)}
            placeholder="e.g. I run the Thursday night draw with Dana"
          />
          <button
            type="button"
            className="btn btn-secondary"
            style={{ alignSelf: "flex-start" }}
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                setAskError("");
                const res = await askToJoinNamesake(orgName, askNote);
                if (res.ok) setAsked(res.asked ?? "them");
                else setAskError(res.error ?? "That could not be sent.");
              })
            }
          >
            <Icon name="user-plus" /> Ask them to add me
          </button>
          {/* The ask's own refusal, under its own button and as an ALERT. It used to replace the "already here"
              sentence above, which is a question (role status), so "You have already asked…" was announced as a
              status (2026-10-21). */}
          {askError && (
            <p className="form-error" role="alert" style={{ margin: 0 }}>
              {askError}
            </p>
          )}
        </>
      )}
    </div>
  );
}
