"use client";
import { useEffect, useRef } from "react";
import { Icon } from "./Icon";
import { ConfirmButton } from "./ConfirmButton";
import { CERTIFIED_LINE, flaggedLine, itOpens, otherThanCertifiedWords, takenOffWords, type CardOpens } from "@/lib/domain/card-approval";
import { holeNumber } from "@/lib/domain/hole-number";
import { certifiedHereKey } from "@/lib/domain/pending-card";
import { answerOf, answersOf, holeWords, sameAnswer, type KeptHole } from "@/lib/domain/phone-card";

/**
 * A PLAYER'S OWN CERTIFIED CARD, on My card and by round code (Rule 3.3b(2), ruled 26 Dec 2026): what it says, the one button that
 * opens it, and the question where this phone has another score than the card they certified. Whether it opens is the club's answer
 * (`certifiedCardOpens`); nothing here reads the time. Flagged since (`certificateStands`), it says that instead, and opens as it did.
 * `lead`: it is the screen's filled button, on a flagged card. Certify is then the outlined one: pressed from habit it takes the flag back.
 */
const BUTTON = "Change my card";

export function CertifiedCard({ opens, flagged, lead, complete, busy, onChange, frame }: { opens: CardOpens; flagged: boolean; lead: boolean; /** Every hole is on it. */ complete: boolean; busy: boolean; onChange: () => void; /** The new look: it asks first. It comes up where Certify stood, whatever is drawn between them: the page gets shorter and rolls back. */ frame?: boolean }) {
  return (
    <div style={{ marginTop: 10 }}>
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, ...(flagged ? { color: "var(--color-danger)" } : {}) }}>
        <Icon name={flagged ? "warning-circle" : "check"} /> {flagged ? flaggedLine(opens, complete) : CERTIFIED_LINE[opens]}
      </p>
      {itOpens(opens) && (frame ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
          <ConfirmButton label={BUTTON} title={BUTTON} icon="pencil-simple" confirmLabel="Change it" keepLabel="Keep the certified card" className={lead ? "btn btn-primary" : "btn btn-secondary"} disabled={busy} onConfirm={onChange} style={{ width: "100%", minHeight: 52 }} />
        </div>
      ) : (
        <button type="button" className={lead ? "btn btn-primary" : "btn btn-secondary"} disabled={busy} onClick={onChange} style={{ width: "100%", minHeight: 52, marginTop: 10 }}>
          {BUTTON}
        </button>
      ))}
    </div>
  );
}

/**
 * This phone's score against the certified card's (case 7). Nothing is written until one is chosen, and the certified card comes first:
 * keeping it changes nothing. Where the card does not open any more there is nothing to choose, and the committee is named.
 */
export function OtherThanCertified({
  mine,
  theirs,
  firstHole,
  opens,
  busy,
  onKeep,
  onChange,
}: {
  mine: readonly KeptHole[];
  theirs: readonly KeptHole[];
  firstHole: number;
  opens: CardOpens;
  busy: boolean;
  onKeep: () => void;
  onChange: () => void;
}) {
  const press = { width: "100%", minHeight: 52 };
  // The button that was pressed goes as the question opens, and the keyboard with it: the question takes it, and a reader says it is there.
  // Never from a control somebody is on, and never again while it stands. The page does the scrolling.
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = document.activeElement;
    if (!on || on === document.body) box.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section ref={box} tabIndex={-1} className="card elev-sm" role="alertdialog" aria-label="Another score than the card you certified" style={{ gap: 12, borderColor: "var(--color-danger)", outline: "none" }}>
      {theirs.map((certified, i) =>
        sameAnswer(mine[i] ?? null, certified) ? null : (
          <p key={i} style={{ margin: 0, fontSize: 15, lineHeight: 1.55 }}>
            {otherThanCertifiedWords({ number: holeNumber(i, firstHole), certified: holeWords(certified), phone: holeWords(mine[i]) }, itOpens(opens))}
          </p>
        ),
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <button type="button" className="btn btn-primary touch-target" style={press} disabled={busy} onClick={onKeep}>
          Keep the certified card
        </button>
        {itOpens(opens) && (
          <button type="button" className="btn btn-secondary touch-target" style={press} disabled={busy} onClick={onChange}>
            {BUTTON}
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * THE CLUB TOOK THE CERTIFICATE OFF, said once: when an answer brings it, or when the card is next opened here. So the phone remembers
 * the card its player certified for as long as it is certified. `status`: "certified", or "entered" for a card nobody has certified;
 * anything else (approved, flagged, a question open) is neither remembered nor said. Answers what to tell while the player opens it
 * themselves (true, and false where it did not open): that is nobody else's doing, and nothing is said of it.
 */
export function useTakenOff({ stageId, playerId, status, card, firstHole, say }: { stageId: string; playerId: string; status: string; card: readonly KeptHole[]; firstHole: number; say: (words: string) => void }): (own: boolean) => void {
  const key = certifiedHereKey(stageId, playerId);
  const now = JSON.stringify(answersOf(card));
  const own = useRef(false);
  useEffect(() => {
    try {
      if (status === "certified") {
        own.current = false;
        window.localStorage.setItem(key, now);
      }
      const was = status === "entered" ? window.localStorage.getItem(key) : null;
      if (was === null) return;
      window.localStorage.removeItem(key);
      if (own.current) return;
      const before = JSON.parse(was) as unknown[];
      say(takenOffWords(card.flatMap((hole, i) => (answerOf(hole) === (before[i] ?? null) ? [] : [holeNumber(i, firstHole)]))));
    } catch {
      /* a blocked store remembers nothing, and the card itself says that it is not certified */
    }
    // `card` and `say` are of the same draw as `now`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, status, now]);
  return (is) => {
    own.current = is;
  };
}
