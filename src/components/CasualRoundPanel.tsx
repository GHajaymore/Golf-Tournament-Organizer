"use client";
import { useState, useTransition } from "react";
import { SaveState, useSaveStatus } from "./SaveState";
import { useSaveQueue } from "./useSaveQueue";
import { useTypedBoxes, type BoxText } from "./useTypedBoxes";
import { useRouter } from "next/navigation";
import { setStageHoles, setStageScoringBasis, updateSignup, removeSignup } from "@/app/actions/tournament";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import { SeenLine } from "./SeenLine";
import { saidAfterPress } from "@/lib/after-the-press";
import { bringIntoView } from "@/lib/bring-into-view";
import { leaveOnEnter } from "@/lib/leave-on-enter";
import { indexFigure, readHandicapIndex } from "@/lib/domain/handicap-label";
import { pressFailure } from "@/lib/domain/shown-event";

export interface CasualPlayer {
  id: string;
  name: string;
  /** As typed and shown: "+2" for a plus handicap, never "-2". */
  handicap: string;
}

/** The index in a box, written as the screen writes the one the club holds ("12,40" is "12.4"; the club rounds nothing). What is not an index is what was typed. */
const figureIn = (box: BoxText): string => {
  const read = readHandicapIndex(box.value);
  return read.kind === "index" ? indexFigure(read.value) : box.value.trim();
};
/** The index a box showed, as the club holds it ("+2" is -2), for what a press says it saw. Null when it showed no index: the club never holds that, so it asks. */
const indexSeen = (shown: string | undefined): number | null => {
  const read = readHandicapIndex(shown ?? "");
  return "value" in read ? read.value : null;
};
/** The index a refusal names, as the box writes it. */
const indexHeld = (changed: Record<string, unknown>): string | undefined =>
  typeof changed.handicap === "number" ? indexFigure(changed.handicap) : undefined;

/**
 * Everything a casual round lets you change, on the round's own screen.
 *
 * The three things two people actually reconsider on the first tee: eighteen
 * or nine, shots or level, and whoever typed a name wrong. That is the whole
 * list — a quick round has no flights to draw, no field to approve, no cut and
 * no season.
 *
 * IT EXISTS TO KEEP THE TWO WORLDS APART. Until this, the only doors to those
 * three things were `/event`, `/registration` and `/stages` — the club's
 * settings, a registration desk with a waitlist and approvals, and a rounds
 * screen with cut lines, carry-forward and tiebreakers. A casual round is not
 * a small tournament, and walking somebody who opened the app to play their
 * mate through a tournament's filing cabinet is the thing this product is
 * supposed to be an alternative to.
 *
 * So those three screens are gone from a casual round's sidebar, and this is
 * what replaces them. Removing them without a replacement would have stranded
 * somebody exactly as a dead link does, which is the failure this session
 * spent the day removing elsewhere.
 *
 * The actions are the tournament's own — `setStageHoles`,
 * `setStageScoringBasis`, `updateSignup`, `removeSignup`. Reused deliberately:
 * they carry the authorization and the validation, and a second set written
 * for casual rounds would be a second place for those rules to be wrong. What
 * is separate is the SCREEN, not the engine, which is the same division the
 * setup form already makes.
 */
export function CasualRoundPanel({
  stageId,
  holes,
  scoringBasis,
  players,
  accessCode = "",
  bare = false,
}: {
  /**
   * Inside the round screen's More (2026-10-06): no card of its own and no
   * heading, since the fold names it, and no code, which that screen shows
   * above the card where it is read out on the first tee.
   */
  bare?: boolean;
  stageId: string;
  holes: number;
  /** "gross" plays level; anything else gives shots. */
  scoringBasis: string;
  players: CasualPlayer[];
  /**
   * The round's code, so everybody can score their own card.
   *
   * Empty renders nothing — an older round created before codes were issued
   * with the round has none, and inventing one here would be a code the
   * database has never heard of.
   */
  accessCode?: string;
}) {
  const router = useRouter();
  const [pressing, startTransition] = useTransition();
  /** The handicaps wait their turn, so no box is shut while another one saves and what is typed in it is never dropped. */
  const queue = useSaveQueue();
  const pending = pressing || queue.pending;
  const [error, setError] = useState("");
  /** What a taken change did to the round's skins game (ruling 10). */
  const [said, setSaid] = useState("");
  // A handicap that was refused, said BESIDE the boxes. The line above is drawn
  // at the top of the panel, above the switches and every player's row: with a
  // full field of eight, far from the last boxes, and off a small phone's
  // screen — a box that seems to ignore what was typed. (With two players it
  // is close enough not to matter; the browser test plays eight.)
  const [handicapRefusal, setHandicapRefusal] = useState("");
  // A net round gives its strokes off these, so each box shows what is stored or its player's row says it is not saved (19 Dec 2026).
  const handicaps = useTypedBoxes(new Map(players.map((p) => [p.id, p.handicap] as const)), { read: figureIn, write: (figure) => figure, queue, heldAs: indexHeld });
  const saveStatus = useSaveStatus(pending, error || handicapRefusal || handicaps.anyNotSaved);

  /**
   * A refusal the action RETURNS — an archived tournament's, a lock's — is said
   * here as well as one it throws (2026-11-09). It was dropped: the panel
   * refreshed, the switch went back, and nothing said why.
   */
  const refusalOf = (res: unknown): string | null => {
    const r = res as { ok?: boolean; error?: string; needsConfirm?: boolean } | undefined;
    return r && r.ok === false && !r.needsConfirm ? (r.error ?? "Couldn't save that.") : null;
  };
  const run = (fn: () => Promise<unknown>) =>
    startTransition(async () => {
      setError("");
      try {
        const refused = refusalOf(await fn());
        if (refused) setError(refused);
        router.refresh();
      } catch (e) {
        setError(pressFailure(e, "Couldn't save that."));
      }
    });

  /**
   * A CHANGE THAT RE-SCORES THE CARDS ALREADY IN ASKS FIRST, AND SAYS SO
   * (2026-10-07).
   *
   * Level/off handicaps and 18/9 holes both re-score every card in the round,
   * so their actions answer `needsConfirm` once a card is in rather than
   * writing through. `run` threw that answer away: after the first hole the
   * buttons did nothing at all, under a panel promising "nothing here is
   * locked". Now the answer is read and the question put to the host.
   * Nothing is deleted either way — the strokes stay, only the result moves —
   * which is why one tap back undoes it.
   */
  const [ask, setAsk] = useState<{ what: string; cards: number; apply: () => Promise<unknown> } | null>(null);
  const change = (what: string, attempt: (force: boolean) => Promise<unknown>) =>
    startTransition(async () => {
      setError("");
      setSaid("");
      setAsk(null);
      try {
        const res = (await attempt(false)) as { needsConfirm?: boolean; cards?: number; said?: string } | undefined;
        if (res?.needsConfirm) {
          setAsk({ what, cards: res.cards ?? 0, apply: () => attempt(true) });
          return;
        }
        const refused = refusalOf(res);
        if (refused) setError(refused);
        else setSaid(res?.said ?? "");
        router.refresh();
      } catch (e) {
        setError(pressFailure(e, "Couldn't save that."));
      }
    });

  /**
   * Net or level, as one yes/no.
   *
   * The round's stored basis has four values and three of them mean "shots are
   * given". A casual round asks the question the way it gets asked on the tee
   * — "are we playing off handicaps?" — and leaves the other two to the
   * tournament screens that have a reason to distinguish them.
   */
  const net = scoringBasis !== "gross";

  const seg = (active: boolean): React.CSSProperties => ({
    padding: "8px 14px",
    minHeight: 44,
    borderRadius: 9,
    fontSize: 13.5,
    cursor: "pointer",
    border: active ? "1px solid var(--color-accent)" : "1px solid var(--color-divider)",
    background: active ? "color-mix(in srgb, var(--color-accent) 12%, transparent)" : "transparent",
    color: "var(--color-text)",
  });

  return (
    <div
      className={bare ? undefined : "card elev-sm"}
      style={bare ? { display: "flex", flexDirection: "column", gap: 14 } : { gap: 14, marginBottom: 16 }}
    >
      {!bare && (
        <div>
          <span className="card-title" style={{ fontSize: 15 }}>This round</span>
          <p className="text-muted" style={{ fontSize: 13, margin: "3px 0 0", lineHeight: 1.5 }}>
            Change any of it while you play — nothing here is locked.
          </p>
        </div>
      )}

      {error && (
        <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}

      <div style={{ display: "flex", gap: 22, flexWrap: "wrap" }}>
        <div>
          <div className="card-kicker">Holes</div>
          <div style={{ display: "flex", gap: 6, marginTop: 5 }}>
            {[18, 9].map((n) => (
              <button
                key={n}
                type="button"
                style={seg(holes === n)}
                aria-pressed={holes === n}
                disabled={pending}
                onClick={() => change(`Playing ${n} holes`, (force) => setStageHoles(stageId, n, force))}
              >
                {n} holes
              </button>
            ))}
          </div>
          {said && (
            <p role="status" style={{ fontSize: 13, margin: "6px 0 0", lineHeight: 1.45 }}>
              {said}
            </p>
          )}
        </div>

        <div>
          <div className="card-kicker">Shots</div>
          <div style={{ display: "flex", gap: 6, marginTop: 5 }}>
            <button
              type="button"
              style={seg(!net)}
              aria-pressed={!net}
              disabled={pending}
              onClick={() => change("Playing level", (force) => setStageScoringBasis(stageId, "gross", force))}
            >
              Level
            </button>
            <button
              type="button"
              style={seg(net)}
              aria-pressed={net}
              disabled={pending}
              onClick={() => change("Playing off handicaps", (force) => setStageScoringBasis(stageId, "net", force))}
            >
              Off handicaps
            </button>
          </div>
        </div>
      </div>

      {ask && (
        <div
          role="alert"
          style={{ display: "flex", flexDirection: "column", gap: 8, padding: "10px 12px", borderRadius: 9, border: "1px solid var(--color-warning)" }}
        >
          <p style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>
            {ask.cards} {ask.cards === 1 ? "card already has" : "cards already have"} scores. {ask.what} re-scores{" "}
            {ask.cards === 1 ? "it" : "them"} — nothing entered is lost, and you can switch back.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" style={{ minHeight: 44 }} disabled={pending} onClick={() => { const apply = ask.apply; setAsk(null); run(apply); }}>
              Change it
            </button>
            <button type="button" className="btn btn-secondary" style={{ minHeight: 44 }} disabled={pending} onClick={() => setAsk(null)}>
              Keep it as it is
            </button>
          </div>
        </div>
      )}

      <div>
        <div className="card-kicker">Playing</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
          {players.map((p) => (
            <div
              key={p.id}
              style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}
            >
              <span style={{ flex: 1, minWidth: 120, fontSize: 13.5 }}>{p.name}</span>
              {/* The handicap, editable in place. A wrong index is the
                  commonest way a net round is scored wrong, and it is wrong
                  invisibly — the card looks right and the shots are in the
                  wrong holes. */}
              <input
                className="input"
                style={{ width: 82, minHeight: 44 }}
                inputMode="text"
                aria-label={`${p.name}'s handicap`}
                aria-invalid={handicaps.notSaved(p.id) !== null || undefined}
                aria-describedby={handicaps.notSaved(p.id) !== null ? `not-saved-${p.id}` : undefined}
                ref={handicaps.box(p.id)}
                onInput={handicaps.typing(p.id)}
                defaultValue={p.handicap}
                onKeyDown={leaveOnEnter}
                onBlur={(e) => {
                  // The one reading of a typed index (`readHandicapIndex`), and this
                  // box's four decisions about it.
                  const read = readHandicapIndex(e.target.value);
                  const putBack = (because: string) => {
                    // After a lost answer the box goes back to what was SENT, so "left as it was" would not be true.
                    const now = handicaps.putBack(p.id, e.target);
                    const why = `${p.name}'s handicap was ${now === p.handicap ? "left as it was" : `put back to ${now}`}: ${because}`;
                    saidAfterPress(() => setHandicapRefusal(why));
                  };
                  // EMPTIED IS NOT NOUGHT. `Number("")` is 0, so clearing this box
                  // and tapping away made the player a scratch golfer without a
                  // word, and re-scored every hole of a net round they were in.
                  if (read.kind === "blank") return putBack("an empty box is not scratch. Type 0 for a scratch golfer.");
                  if (read.kind === "unreadable") return putBack("type it as a number, like 12.4, or +2.4 for a plus handicap.");
                  // 124 for 12.4 is six strokes a hole. It went to a server that stored it.
                  if (read.kind === "out-of-range") return putBack("an index runs from +10 to 54.");
                  // Shown as the club writes it, as on a screen opened again: "+2,40" is the +2.4 it holds.
                  e.target.value = indexFigure(read.value);
                  // A refusal, or an answer that never came, is said in this player's row (`notSaved`, below).
                  const sent = handicaps.leave(p.id, indexFigure(read.value), async (saw) => {
                    // With the index the box showed when the typing began: one another screen changed meanwhile is refused in words.
                    const res = await updateSignup(p.id, { handicap: read.value, saw: saw((shown) => ({ handicap: indexSeen(shown) })) });
                    if (res?.ok) router.refresh();
                    return res;
                  });
                  if (!sent) return;
                  saidAfterPress(() => {
                    setError("");
                    setHandicapRefusal("");
                  });
                }}
              />
              {/* Two people is the smallest round there is, so the last two
                  cannot be removed — there would be no round left. */}
              {players.length > 2 && (
                <ConfirmButton
                  icon="x"
                  title={`Take ${p.name} out of this round`}
                  confirmLabel="Take them out"
                  note="Anything they have scored goes with them."
                  disabled={pending}
                  onConfirm={() => run(() => removeSignup(p.id))}
                />
              )}
              <SeenLine words={handicaps.said(p.id)} />
              {handicaps.notSaved(p.id) && (
                <p id={`not-saved-${p.id}`} role="alert" ref={bringIntoView} style={{ flexBasis: "100%", fontSize: 13.5, margin: 0, lineHeight: 1.5, color: "var(--color-danger)" }}>
                  <Icon name="warning-circle" /> {handicaps.notSaved(p.id)}
                </p>
              )}
            </div>
          ))}
        </div>
        {handicapRefusal && (
          <p role="alert" style={{ fontSize: 13.5, margin: "8px 0 0", lineHeight: 1.5, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> {handicapRefusal}
          </p>
        )}
        <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.5 }}>
          Handicaps save when you tap away. A plus handicap is written &ldquo;+2&rdquo;.{" "}
          {/* And then it says that it has — the sentence promised a save the
              screen never confirmed. */}
          <SaveState status={saveStatus} />
        </p>
      </div>

      {/* THE ROUND CODE, so this is not one phone doing four cards.
          Until it was issued with the round, the only way to a card was an
          account — and a guest is by definition somebody without one. The
          code opens the play shell as a player of this round and nothing
          else; it is exactly as strong as handing somebody your phone, which
          is what it replaces. It goes when the round does, a day later. */}
      {accessCode && !bare && (
        <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
          <div className="card-kicker">Everyone scores their own card</div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
              marginTop: 6,
            }}
          >
            <code
              style={{
                fontSize: 21,
                fontWeight: 700,
                letterSpacing: "0.14em",
                fontFamily: "var(--font-heading)",
                padding: "6px 12px",
                borderRadius: 9,
                background: "color-mix(in srgb, var(--color-accent) 12%, transparent)",
              }}
            >
              {accessCode}
            </code>
            <span className="text-muted" style={{ fontSize: 13, lineHeight: 1.5, minWidth: 0 }}>
              Read it out to the others. They open the app, tap{" "}
              <b>Playing today?</b> and put it in — no account needed, and they pick
              their own name from the list.
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
