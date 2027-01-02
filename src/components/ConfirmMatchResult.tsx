"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { confirmMatches, reopenMatch } from "@/app/actions/tournament";
import { leftOutWords, type SeenResult } from "@/lib/domain/match-started-from";
import { refusedOnPurpose } from "@/lib/domain/score-refusal";
import { inWords } from "@/lib/press-in-words";
import { Icon } from "./Icon";

/**
 * SIGN OFF ONE FINISHED MATCH (2026-10-20) — for a round kept by tapping who
 * won each hole, whose Score entry shows the tap card and nothing else.
 *
 * Found on the first real cup: two four-balls corrected the day after sat
 * "Awaiting approval", and the Dashboard would neither close the round nor
 * complete the tournament until they were signed off — while the one screen
 * its "Review" link opens had no way to sign them off. The singles beside them
 * (kept on stroke cards) had "Confirm result" all along. Same action, same
 * rule (`confirmMatches`: staff only, this tournament's matches, only what is
 * genuinely waiting), now on both.
 *
 * Not optimistic, as the stroke panel's `doConfirm` is not: the card goes only
 * when the server has signed the result off, and a refusal is said here, where
 * the press was.
 *
 * `seen` is the result it says, as the page read it: one changed since is not signed off, and why is said here.
 *
 * `sides` names the match ("Oaks v Elms") where several stand on one screen: a round in sides kept on cards (19 Dec 2026).
 * Where one stands alone, under its card, a link to approve it ends `#sign-off` and opens there.
 */
export function ConfirmMatchResult({ matchId, result, seen, sides }: { matchId: string; result: string; seen: SeenResult; sides?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);

  const confirm = () =>
    start(async () => {
      setSaid(null);
      const r = await inWords(() => confirmMatches([{ id: matchId, ...seen }]), { not: "Not confirmed", nothingTyped: true });
      if (!r.ok) {
        setSaid({ ok: false, text: r.error ?? "The result wasn't signed off. Try again." });
        return;
      }
      const left = r.left.find((l) => l.is !== "signed-off");
      if (left) {
        setSaid({ ok: false, text: leftOutWords(left) });
        return;
      }
      // Signed off (or by somebody else a moment ago): nothing is waiting any
      // more, so the refreshed page drops this card and the match list stops
      // saying "Awaiting approval" — that is the confirmation.
      router.refresh();
    });

  return (
    <div id={sides ? undefined : "sign-off"} className="card elev-sm" role="group" aria-label={sides ? `Sign off ${sides}` : "Sign off this result"} style={{ marginTop: 12, scrollMarginTop: 96 }}>
      <p style={{ margin: 0, fontWeight: 600, overflowWrap: "anywhere" }}>Awaiting approval: {sides ? `${sides}, ${result}` : result}</p>
      <p className="text-muted" style={{ margin: "4px 0 10px", fontSize: 13.5 }}>
        The match is finished. Confirm the result to make it official, or correct the {sides ? "cards below" : "holes above"} first.
      </p>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={confirm} style={{ minHeight: 44 }}>
          <Icon name="check" /> {pending ? "Confirming…" : "Confirm result"}
        </button>
        {said && (
          <span role={said.ok ? "status" : "alert"} style={{ fontSize: 13.5, color: said.ok ? "var(--color-text)" : "var(--color-danger)" }}>
            {said.text}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * REOPEN ONE SIGNED-OFF MATCH, on the same view (2026-11-09).
 *
 * The tap card's save names no card it started from, so it may no longer
 * change a result the committee has signed off (`unanchoredMatchSave`) — a
 * copy left on a phone sent again after "Confirm result" put a corrected 5&4
 * back to one hole played. Before that, an organizer corrected a signed-off
 * result here by tapping over it; now the result is reopened first, as the
 * stroke panel's Reopen and `clearMatch` already ask. Organizer only, as
 * `reopenMatch` is (an assistant would hold a button that only ever errors).
 *
 * `disputed`: the same press answers a result a player called wrong, which waits for nobody's signature until it is reopened.
 * `sides` as above. Both on 19 Dec 2026, when the list of rounds stopped drawing a side's match as if two players played it.
 */
export function ReopenMatchResult({ matchId, result, sides, disputed = false }: { matchId: string; result: string; sides?: string; disputed?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState<string | false>(false);

  const reopen = () =>
    start(async () => {
      setFailed(false);
      try {
        const res = await reopenMatch(matchId);
        if (!res.ok) {
          setFailed(res.error ?? "That result could not be reopened.");
          return;
        }
        router.refresh();
      } catch (e) {
        setFailed(refusedOnPurpose(e) || "That result could not be reopened.");
      }
    });

  return (
    <div className="card elev-sm" role="group" aria-label={`${disputed ? "Disputed result" : "Signed-off result"}${sides ? `, ${sides}` : ""}`} style={{ marginTop: 12 }}>
      <p style={{ margin: 0, fontWeight: 600, overflowWrap: "anywhere" }}>{disputed ? "In dispute" : "Signed off"}: {sides ? `${sides}, ${result}` : result}</p>
      <p className="text-muted" style={{ margin: "4px 0 10px", fontSize: 13.5 }}>
        {disputed
          ? `A player says this result is wrong. Reopen it, correct it ${sides ? "below" : "above"} if it needs it, then confirm it.`
          : sides
            ? "Reopen it to correct the cards below, then confirm it again."
            : "Taps cannot change a signed-off result. Reopen it to correct the holes above, then confirm it again."}
      </p>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn btn-secondary" disabled={pending} onClick={reopen} style={{ minHeight: 44 }}>
          <Icon name="lock-key-open" /> {pending ? "Reopening…" : "Reopen"}
        </button>
        {failed && (
          <span role="alert" style={{ fontSize: 13.5, color: "var(--color-danger)" }}>
            {failed}
          </span>
        )}
      </div>
    </div>
  );
}
