"use client";
import Link from "@/components/RoomLink";
import { useState } from "react";
import { setRoundClosed, settleCutTie } from "@/app/actions/tournament";
import { bringIntoView } from "@/lib/bring-into-view";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import { RoundCloseAsk } from "./RoundCloseAsk";
import { useAction } from "./useAction";
import type { CutLineKind } from "@/lib/domain/cut";
import type { CutNotStarted } from "@/lib/services/stroke-cut";
import { movedDoor } from "@/lib/domain/moved-door";
import type { ConsoleMode } from "@/lib/console-url";
import type { ScreenKey } from "@/lib/domain/console-merges";

/**
 * THE CUT, WAITING ON THE ORGANIZER — Ajay, 2026-10-05.
 *
 * "Cut can't be final unless organizer approve all cards and approve the Cut."
 * This appears only once every card in the round is approved (`cutReady`), and
 * it is where the organizer approves the cut: the button marks the round
 * finished, which is the act that makes it (`setRoundClosed` →
 * `applyStrokeCut`). Before this card existed the only door was a checkbox on
 * Rounds & formats that said nothing about a cut.
 *
 * It shows what will happen before it happens — how many go through and how
 * many miss — because approving a cut sends people home. Two taps, and the
 * second says so. Re-opening the round on Rounds & formats undoes it.
 *
 * AND A TIE FOR THE LAST PLACE IS SETTLED HERE (2026-10-23), on the card whose
 * button it holds up. Under a play-off, or a countback that could not separate
 * them, the cut cannot be made until the committee records who went through —
 * so the tie is named, with a tick for each player in it, and the button says
 * why it is waiting beside itself (`strokeCutOutcome`).
 */
export interface CutTieOnCard {
  tied: string[];
  names: string[];
  places: number;
  by: "playoff" | "draw";
  /** Who the committee recorded as going through; empty while undecided. */
  chosen: string[];
}

/**
 * THE CUT, HELD (H7 F2, F6, 13 Dec 2026). Two ways here. The cut was set after its round was finished and a card is not
 * final, which used to answer "done" and then never be asked for by any screen; or an earlier round of the same total was
 * never marked finished, so nobody can tell who missed it. It says which, and goes there. No figures: what holds the cut
 * would change them.
 */
export function CutHeldCard({ feederName, nextName, owed, says, at, filled = true }: {
  /** Drawn filled (the screen's one primary). False where the new Home is shown: its Dock holds the filled press, and this is outlined (K7, H2). */
  filled?: boolean;
  feederName: string;
  nextName: string;
  /** The round is finished already, so everybody is in the next one until this is done. */
  owed: boolean;
  says: string;
  /** The round on Score entry where it is put right. */
  at: { id: string; name: string };
}) {
  return (
    <section aria-label="The cut is waiting" className="card elev-sm" style={{ marginBottom: 16, gap: 10, borderColor: "var(--color-accent-700)" }}>
      <span className="card-kicker">The cut</span>
      <p style={{ margin: 0, fontSize: 16, fontWeight: 600, lineHeight: 1.4 }}>
        {owed ? `${feederName} is finished and the cut into ${nextName} is not made yet, so everybody is still in ${nextName}.` : `The cut after ${feederName} is waiting.`}
      </p>
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>{says}</p>
      <div>
        <Link href={`/entry?round=${encodeURIComponent(at.id)}`} className={filled ? "btn btn-name btn-primary" : "btn btn-name btn-secondary"} style={{ minHeight: 48 }}>
          Open {at.name} on Score entry <Icon name="arrow-right" />
        </Link>
      </div>
    </section>
  );
}

export function CutReadyCard({
  owed,
  stays,
  ask,
  feederId,
  feederName,
  nextName,
  rule,
  through,
  missed,
  noCard = [],
  tieRule,
  ties = [],
  notStarted = null,
  filled = true,
  shown,
  previewMode = null,
}: {
  /** While Score entry is shown a round is closed THERE, so the card goes to it, as `RoundReadyCard` does by the same rule. */
  shown?: ReadonlySet<ScreenKey>;
  /** The preview the request is in (`previewModeNow`), kept across the move. */
  previewMode?: ConsoleMode | null;
  /** Drawn filled (the screen's one primary). False where the new Home is shown: its Dock holds the filled press, and this is outlined (K7, H2). */
  filled?: boolean;
  /** The round is finished already, and the cut set after it is still to be made (H7 F6). */
  owed: boolean;
  /** Who stays in the next round though this cut does not send them on (`cardsThatStay`), or "". */
  stays: string;
  /** What making this cut would do that nobody has been told (`StrokeCutJudged.ask`), or "": shown here, and asked at the press. */
  ask: string;
  feederId: string;
  feederName: string;
  nextName: string;
  /** "Top 16 and ties" — the rule as the committee set it. */
  rule: string;
  through: number;
  missed: number;
  /** Players in the round's field with no card — they miss the cut too. */
  noCard?: string[];
  /** How a tie for the last place is settled, in the committee's words. */
  tieRule?: string;
  /** Ties at the line the committee settles here — decided or not. */
  ties?: CutTieOnCard[];
  /** A percentage cut's players counted as not having started, and the cut with them in the count (`cutIfTheyStarted`). */
  notStarted?: CutNotStarted | null;
}) {
  const { pending, error, setError, startTransition } = useAction();
  const waiting = ties.filter((t) => t.chosen.length === 0);
  const door = movedDoor({ href: `/stages?round=${encodeURIComponent(feederId)}`, job: "close", role: "admin", roundId: feederId }, shown, previewMode);
  /**
   * THE THIRD DOOR THAT CLOSES A ROUND (state machine PR 4), so it hears the
   * same question the other two do (`RoundCloseAsk`). On a cut it should never
   * come: the cut's refusal waits for every card to be final first. But the
   * card is drawn from one read and pressed after another — the cut switched
   * off in a second tab, and this is a plain close — so the question is
   * answered here rather than shown as an error nobody can act on.
   */
  const [asking, setAsking] = useState("");
  const close = (confirmUnsigned = false) =>
    startTransition(async () => {
      setError("");
      setAsking("");
      const res = await setRoundClosed(feederId, true, confirmUnsigned);
      if (res.needsUnsignedConfirm) setAsking(res.error ?? "");
      else if (!res.ok) setError(res.error ?? "Couldn't save that.");
    });

  return (
    <section
      aria-label="The cut is ready"
      className="card elev-sm"
      style={{ marginBottom: 16, gap: 10, borderColor: "var(--color-accent-700)" }}
    >
      <span className="card-kicker">The cut</span>
      <p style={{ margin: 0, fontSize: 16, fontWeight: 600, lineHeight: 1.4 }}>
        {noCard.length > 0 ? `Every ${feederName} card returned is approved` : `All ${feederName} cards are approved`} —
        {waiting.length > 0 ? " settle the tie for the last place, then approve the cut." : " approve the cut."}
      </p>
      {owed && (
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
          {feederName} was finished before this cut was set, so it is not made yet and everybody is still in {nextName}.
        </p>
      )}
      {stays && <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>{stays}</p>}
      {ask && !asking && <p data-cut-asks="" style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>{ask}</p>}
      {noCard.length > 0 && (
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
          No card from {listOf(noCard)}. {noCard.length === 1 ? "That player misses" : "They miss"} the cut unless you
          enter {noCard.length === 1 ? "the card" : "their cards"} on <Link href="/entry">Score entry</Link> first.
        </p>
      )}
      {notStarted && (
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
          {listOf(notStarted.names)} {notStarted.names.length === 1 ? "is" : "are"} counted as not having started, so the cut is taken of{" "}
          {notStarted.starters} starters. If {notStarted.names.length === 1 ? "that player" : "they"} teed off, enter the holes played first: the
          cut is then taken of {notStarted.ifStarted.starters}, and {notStarted.ifStarted.through}{" "}
          {notStarted.ifStarted.through === 1 ? "goes" : "go"} through.
        </p>
      )}
      {ties.map((t) => (
        <CutTiePanel key={t.tied.join(",")} feederId={feederId} tie={t} tieRule={tieRule} decidedOn="card" />
      ))}
      <p className="text-muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
        {rule}: {through} {through === 1 ? "player goes" : "players go"} through to {nextName}
        {waiting.length > 0 ? `, and ${waiting.reduce((n, t) => n + t.places, 0)} more out of the tie` : ""}
        {missed > 0 ? `, ${missed} ${missed === 1 ? "misses" : "miss"} the cut` : ""}. Approving{" "}
        {owed ? "gives" : `marks ${feederName} finished and gives`} {nextName} cards to those going through.
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {/* A cut owed after its round was closed is made here in either look: there is no round left to close on Score entry. */}
        {door.moved && !owed && waiting.length === 0 ? (
          <Link href={door.href} className="btn btn-name btn-secondary" style={{ minHeight: 48 }}>
            Close {feederName} on Score entry <Icon name="arrow-right" />
          </Link>
        ) : (
          <ConfirmButton
            className={filled ? "btn btn-primary" : "btn btn-secondary"}
            icon="check-circle"
            label="Approve the cut"
            title={`Approve the cut after ${feederName}`}
            confirmLabel="Make the cut"
            note={`${through} go through to ${nextName}. You can re-open ${feederName} on ${door.moved ? "Score entry" : "Rounds & formats"} to correct a card.`}
            disabled={pending || waiting.length > 0 || !!asking}
            onConfirm={() => close()}
            style={{ minHeight: 44 }}
          />
        )}
        <Link href="/leaderboard" className="btn btn-secondary" style={{ minHeight: 44 }}>
          See the board <Icon name="arrow-right" />
        </Link>
      </div>
      {/* Why the button is grey, beside the button — not in a tooltip. */}
      {waiting.length > 0 && (
        <p className="text-muted" style={{ margin: 0, fontSize: 13 }}>
          <Icon name="warning-circle" /> The cut waits on the tie above: record who went through, and this button opens.
        </p>
      )}
      {asking && <RoundCloseAsk question={asking} pending={pending} onClose={() => close(true)} onKeepOpen={() => setAsking("")} />}
      {error && (
        <p className="form-error" role="alert" ref={bringIntoView}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
    </section>
  );
}

/**
 * One tie at the line, with a tick for each player in it. Here for a stroke
 * cut, and on the round a round robin's cut draws (J31) — `decidedOn` is what
 * "level on countback too" means: the card's last holes, or the table's
 * tie-breaks.
 */
export function CutTiePanel({
  feederId,
  tie,
  tieRule,
  decidedOn,
}: {
  feederId: string;
  tie: CutTieOnCard;
  tieRule?: string;
  decidedOn: CutLineKind;
}) {
  const [picked, setPicked] = useState<string[]>(tie.chosen);
  const { pending, error, run } = useAction();
  // What the server asks of the secretary after a success — a round already
  // drawn without this result, to be redrawn (J31 review).
  const [notice, setNotice] = useState("");
  const settle = (through: string[]) => async () => {
    setNotice("");
    const res = await settleCutTie(feederId, tie.tied, through);
    if (res.ok) setNotice(res.notice ?? "");
    return res;
  };
  const decided = tie.chosen.length > 0;
  const what = tie.by === "playoff" ? "play-off" : "draw";
  const places = tie.places === 1 ? "the last place" : `the last ${tie.places} places`;
  const toggle = (id: string, on: boolean) =>
    setPicked((now) => (on ? [...now.filter((x) => x !== id), id] : now.filter((x) => x !== id)));

  return (
    <fieldset
      aria-label={`Tied for ${places}`}
      style={{
        margin: 0,
        padding: "10px 12px",
        border: "1px solid color-mix(in srgb, var(--color-accent) 35%, transparent)",
        borderRadius: "var(--radius-md)",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <legend style={{ fontWeight: 600, fontSize: 14, padding: "0 4px" }}>
        {decided ? `The ${what} for ${places} is recorded` : `Tied for ${places}`}
      </legend>
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
        {listOf(tie.names)} are level for {places}.{" "}
        {tie.by === "playoff"
          ? `${tieRule ?? "This cut settles a tie by play-off"}. Tick who won it.`
          : decidedOn === "table"
            ? `They are level on the table's tie-breaks too, so lots are drawn. Tick who the draw sent through.`
            : `They are level on countback too, down to the last hole, so lots are drawn. Tick who the draw sent through.`}{" "}
        Nobody in the tie has missed the cut until you do.
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {tie.tied.map((id, i) => (
          <label key={id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, minHeight: "var(--tap-min, 32px)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={picked.includes(id)}
              disabled={pending}
              onChange={(e) => toggle(id, e.target.checked)}
            />
            {tie.names[i]}
          </label>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ minHeight: 44 }}
          disabled={pending}
          onClick={() => run(settle(picked))}
        >
          <Icon name="check" /> {decided ? `Save the ${what} result` : `Record the ${what}`}
        </button>
        {decided && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ minHeight: 44 }}
            disabled={pending}
            onClick={() => run(settle([]), () => setPicked([]))}
          >
            Take it back
          </button>
        )}
      </div>
      {/* Said where the press was: the tick boxes and the button are here. */}
      {error && (
        <p className="form-error" role="alert" ref={bringIntoView}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" style={{ margin: 0, fontSize: 14 }}>
          <Icon name="info" /> {notice}
        </p>
      )}
    </fieldset>
  );
}

/** "Ann", "Ann and Bob", "Ann, Bob and Cy". */
function listOf(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
