"use client";
import { useOrgProfile } from "@/components/OrgProfileProvider";
import { useGolfTerms } from "@/components/GolfTermsProvider";
import { inClubWords } from "@/lib/domain/golf-terms";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { confirmChampion, removeFromHonours } from "@/app/actions/roster";
import { CHAMPION_REFUSAL, TIE_IS_THE_COMMITTEES, type ChampionSuggestion, type FinishingPosition, type HonoursEntry } from "@/lib/domain/honours";
import { namesOf } from "@/lib/domain/first-place";
import type { PendingChampion } from "@/lib/services/honours";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import { useSecondTap } from "./useSecondTap";

function SharedTitle({
  suggestion: { tied, sides },
  busy,
  onConfirm,
}: {
  suggestion: Extract<ChampionSuggestion, { ok: false }>;
  busy: boolean;
  onConfirm: () => void;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      <span className="text-muted" style={{ fontSize: 13, minWidth: 0, overflowWrap: "anywhere" }}>
        <b>{sides ? sides.name : namesOf(tied)}</b> share first place{sides ? `, ${sides.figure}` : ""}.
        <span style={{ display: "block" }}>A play-off is recorded on Results.</span>
      </span>
      <button type="button" className="btn btn-secondary" style={{ fontSize: 13 }} disabled={busy} onClick={onConfirm}>
        <Icon name="seal-check" /> {sides ? "Put on the board" : tied.length > 2 ? "Put them all on the board" : "Put both on the board"}
      </button>
    </div>
  );
}

/** Nobody is first on Results, so the committee says who has the title: one press, with nobody chosen for it. */
function NameTheChampion({
  eventName,
  choices,
  busy,
  onConfirm,
}: {
  eventName: string;
  choices: readonly FinishingPosition[];
  busy: boolean;
  onConfirm: (playerId: string) => void;
}) {
  const [chosen, setChosen] = useState("");
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap" }}>
      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, minWidth: 0, flex: "1 1 200px", maxWidth: 320 }}>
        <span>Who has the title?</span>
        <select className="input" aria-label={`Who has the title? ${eventName}`} value={chosen} disabled={busy} onChange={(e) => setChosen(e.target.value)}>
          <option value="">Choose a player</option>
          {choices.map((p) => (
            <option key={p.playerId} value={p.playerId}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn btn-secondary" style={{ fontSize: 13, minHeight: 44 }} disabled={busy} onClick={() => onConfirm(chosen)}>
        <Icon name="seal-check" /> Put on the board
      </button>
      <p className="text-muted" style={{ fontSize: 13, margin: 0, flexBasis: "100%" }}>
        This goes on the board and the final report. It does not give a prize or season points.
      </p>
    </div>
  );
}

/**
 * The club's board — names going back as far as the club has records.
 *
 * The confirmed half is a plain list and never a computation. What the app
 * thinks the standings say lives in a separate section below it, headed as a
 * proposal, so nobody ever reads a fresh calculation as a result.
 *
 * A tie is where this earns its keep. The app refuses to break one, so the
 * committee is shown who finished level and picks — which is the honest shape,
 * because a play-off or a countback chosen on the day is not in the data.
 */
export function HonoursBoard({
  board,
  pending,
  canEdit,
  locked = "",
}: {
  board: Array<{ year: number; entries: Array<HonoursEntry & { id: string; note: string }> }>;
  pending: PendingChampion[];
  canEdit: boolean;
  /** Set when the club's plan has no board: why, in place of an empty one. */
  locked?: string;
}) {
  // A society is not a club, and this screen says so. See OrgProfileProvider.
  const org = useOrgProfile();
  // "Honors board" or "Honours board", as the club spells it.
  const words = useGolfTerms();
  const title = inClubWords("{HonoursBoard}", words);
  const router = useRouter();
  const [error, setError] = useState("");
  const [pickFor, setPickFor] = useState<string | null>(null);
  const moved = useSecondTap(pending.map((p) => p.eventId));
  const [busy, startTransition] = useTransition();

  const confirm = (eventId: string, playerId?: string) => {
    setError("");
    startTransition(async () => {
      const res = await confirmChampion(eventId, playerId);
      if (!res.ok) {
        setError(res.error ?? "Couldn't put that name on the board.");
        return;
      }
      setPickFor(null);
      router.refresh();
    });
  };

  const remove = (entryId: string) => {
    setError("");
    startTransition(async () => {
      const res = await removeFromHonours(entryId);
      if (!res.ok) setError(res.error ?? "Couldn't remove that entry.");
      else router.refresh();
    });
  };

  // Locked, not empty: "Nothing on the board yet" promises names that a plan
  // without the board will never show.
  if (locked) {
    return (
      <div className="card elev-sm" style={{ marginTop: 16, gap: 10 }}>
        <span className="card-title">{title}</span>
        <p className="text-muted" style={{ fontSize: 14, lineHeight: 1.6, margin: 0 }}>
          {inClubWords(locked, words)}
        </p>
      </div>
    );
  }

  return (
    <div className="card elev-sm" style={{ marginTop: 16, gap: 10 }}>
      <span className="card-title">{title}</span>
      <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
        Every champion this {org.noun} has confirmed. Once a name is here it stays as it was recorded —
        it doesn&rsquo;t move when a member leaves the roster, a tournament is renamed, or the way a
        round is scored is corrected later. Reopening a tournament is the exception: its champion comes off
        to be confirmed again.
      </p>

      {board.length === 0 ? (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          Nothing on the board yet. Finished tournaments appear below to be confirmed.
        </p>
      ) : (
        board.map((group) => (
          <div key={group.year} style={{ marginTop: 4 }}>
            <div className="card-kicker">{group.year === 0 ? "Undated" : group.year}</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 4 }}>
              {group.entries.map((e) => (
                <div
                  key={e.id}
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                    padding: "5px 0",
                    borderBottom: "1px solid var(--color-divider)",
                  }}
                >
                  <span style={{ minWidth: 0, fontSize: 13.5 }}>
                    <b>{e.championName}</b>
                    <span className="text-muted" style={{ marginLeft: 8, fontSize: 13 }}>
                      {e.eventName}
                      {e.dates && ` · ${e.dates}`}
                    </span>
                    {e.note && (
                      <span className="text-muted" style={{ display: "block", fontSize: 13 }}>
                        {e.note}
                      </span>
                    )}
                  </span>
                  <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {/* Says who, which is the question a board gets asked. */}
                    {e.confirmedBy && (
                      <span className="text-muted" style={{ fontSize: 13 }}>
                        confirmed by {e.confirmedBy}
                      </span>
                    )}
                    {/* Taking a name off the honours board on one tap. The
                        aria-label was already good; what it lacked was a
                        second press. */}
                    {canEdit && (
                      <ConfirmButton
                        icon="x"
                        title={`Take ${e.championName} off the board for ${e.eventName}`}
                        confirmLabel="Take them off"
                        disabled={busy}
                        onConfirm={() => remove(e.id)}
                      />
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))
      )}

      {canEdit && pending.length > 0 && (
        <>
          {/* Kept visibly apart from the board above. This is what the app
              thinks, not what the club has decided, and the two must never
              read as the same kind of thing. */}
          <div className="card-kicker" style={{ marginTop: 10 }}>
            Finished, not yet on the board
          </div>
          {pending.map((p) => (
            <div
              key={p.eventId}
              {...moved}
              style={{
                padding: "7px 10px",
                border: "1px solid var(--color-divider)",
                borderRadius: 8,
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <span style={{ fontSize: 13 }}>
                {p.eventName}
                <span className="text-muted" style={{ marginLeft: 6, fontSize: 13 }}>
                  {p.dates || (p.year ? String(p.year) : "no dates")}
                </span>
                {p.confirmAgain && (
                  <span data-confirm-again="" style={{ display: "block", fontSize: 13, overflowWrap: "anywhere" }}>
                    {p.confirmAgain}
                  </span>
                )}
              </span>

              {p.suggestion.ok ? (
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  {p.suggestion.team ? (
                    // A team cup: the champion is the team, with the score.
                    <span className="text-muted" style={{ fontSize: 13 }}>
                      Won by <b>{p.suggestion.team.score}</b>
                    </span>
                  ) : p.suggestion.side ? (
                    // A pairs event: the winners are the side, by its players' names.
                    <span className="text-muted" style={{ fontSize: 13, minWidth: 0, overflowWrap: "anywhere" }}>
                      Won by <b>{p.suggestion.name}</b>, {p.suggestion.side.figure}
                      {p.suggestion.playoff ? ", who won the play-off" : ""}.
                    </span>
                  ) : p.suggestion.playoff ? (
                    <span className="text-muted" style={{ fontSize: 13, minWidth: 0, overflowWrap: "anywhere" }}>
                      Won by <b>{p.suggestion.name}</b>, who won the play-off.
                    </span>
                  ) : (
                    <span className="text-muted" style={{ fontSize: 13 }}>
                      Standings say <b>{p.suggestion.name}</b>
                      {p.suggestion.runnersUp.length > 0 &&
                        `, then ${p.suggestion.runnersUp.map((r) => r.name).join(" and ")}`}
                    </span>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ fontSize: 13 }}
                    disabled={busy}
                    onClick={() => confirm(p.eventId)}
                  >
                    <Icon name="seal-check" /> Put on the board
                  </button>
                </div>
              ) : p.suggestion.reason === "shared" ? (
                // Level on Results, and the board only writes what Results says: everybody who shares it, in one press.
                <SharedTitle suggestion={p.suggestion} busy={busy} onConfirm={() => confirm(p.eventId)} />
              ) : p.suggestion.reason === "tied" ? (
                <>
                  <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
                    <b style={{ overflowWrap: "anywhere" }}>{namesOf(p.suggestion.tied)}</b>{` finished level. ${TIE_IS_THE_COMMITTEES}`}
                  </p>
                  {pickFor === p.eventId ? (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {p.suggestion.tied.map((t) => (
                        <button
                          key={t.playerId}
                          type="button"
                          className="btn btn-name btn-secondary"
                          style={{ fontSize: 13 }}
                          disabled={busy}
                          onClick={() => confirm(p.eventId, t.playerId)}
                        >
                          {t.name} won
                        </button>
                      ))}
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ fontSize: 13 }}
                        onClick={() => setPickFor(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: 13, alignSelf: "flex-start" }}
                      onClick={() => setPickFor(p.eventId)}
                    >
                      <Icon name="scales" /> Choose who won
                    </button>
                  )}
                </>
              ) : (
                <>
                  <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
                    {CHAMPION_REFUSAL[p.suggestion.reason]}
                  </p>
                  {p.suggestion.choices && (
                    <NameTheChampion eventName={p.eventName} choices={p.suggestion.choices} busy={busy} onConfirm={(playerId) => confirm(p.eventId, playerId)} />
                  )}
                </>
              )}
            </div>
          ))}
        </>
      )}

      {error && (
        <p className="form-error">
          <Icon name="warning-circle" /> {inClubWords(error, words)}
        </p>
      )}
    </div>
  );
}
