"use client";
import { useState, useTransition } from "react";
import { saveTournamentSettings } from "@/app/actions/settings";
import { LEADERBOARD_VISIBILITY_LABEL, usesAccessCodes, type TournamentSettings } from "@/lib/tournament-settings";
import { Icon } from "../Icon";
import FieldInfo from "../FieldInfo";
import { StickySave } from "../StickySave";
import { SectionFold } from "../setup/SectionFold";
import { BoardVisibility } from "../event/BoardVisibility";
import { RoundCodes, type RoundCode } from "../event/RoundCodes";
import { ShareLinks } from "../event/ShareLinks";
import { blockSave } from "../event/event-save-plan";
import { pressFailure } from "@/lib/domain/shown-event";

/**
 * THE SHARE CARD, ON HOME (R10a): who can see the board, the board and clubhouse links, and one Round Code row per round.
 * The three pieces R3-1 lifted out of `PlaySettings`, mounted here unchanged while Home is shown (the Event card stops
 * drawing them by the same key: `shareHere`). One Save, for the visibility, which sends ONLY the share block's keys
 * (`blockSave`), so a press here never writes a setting another screen draws. A refusal is said beside the button; a
 * reissue keeps `RoundCodes`' own confirm.
 *
 * It folds on a phone (what is waiting outranks sharing) through the kit's `SectionFold`.
 */
export function ShareCard({
  settings,
  shareToken,
  rounds,
  eventName,
  canEdit,
}: {
  settings: TournamentSettings;
  shareToken: string | null;
  rounds: RoundCode[];
  eventName: string;
  canEdit: boolean;
}) {
  const [form, setForm] = useState<TournamentSettings>(settings);
  /** What the server holds for this block, moved when a Save succeeds: the card is "unsaved" against it. */
  const [stored, setStored] = useState(settings.leaderboardVisibility);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const dirty = form.leaderboardVisibility !== stored;
  const codesOn = usesAccessCodes(form);

  const save = () => {
    setError("");
    startTransition(async () => {
      let result: { ok: boolean; error?: string };
      try {
        result = await saveTournamentSettings(blockSave(form, "share"));
      } catch (e) {
        setError(pressFailure(e, "That didn't reach us. Press Save to try again."));
        return;
      }
      if (!result.ok) {
        setError(result.error ?? "Couldn't save.");
        return;
      }
      setStored(form.leaderboardVisibility);
      setSaved(true);
    });
  };

  return (
    <SectionFold id="home-share" title="Share" state={LEADERBOARD_VISIBILITY_LABEL[stored]} needsYou={false} openOnPhone={false}>
      <div className="card elev-sm" data-share-card style={{ gap: 14, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0, flexWrap: "wrap" }}>
          <span className="card-title" style={{ fontSize: 15 }}>Share the results</span>
          <FieldInfo label="Sharing the results">
            <b>Anyone with the link</b> opens a read-only board with player names and scores, no sign-in, so send it to families
            and the clubhouse screen. <b>Organizers and players</b> keeps the board behind sign-in. <b>Organizers only</b> keeps
            it blind until you change this. A round code opens one round&apos;s scoring for whoever holds it, so reissue it if
            it travels beyond the field.
          </FieldInfo>
        </div>

        <BoardVisibility
          value={form.leaderboardVisibility}
          disabled={!canEdit || pending}
          onChange={(v) => {
            setForm((f) => ({ ...f, leaderboardVisibility: v }));
            setSaved(false);
          }}
        />

        {form.leaderboardVisibility === "public" && shareToken && <ShareLinks shareToken={shareToken} canEdit={canEdit} />}

        {error && (
          <p role="alert" data-share-error style={{ fontSize: 13, margin: 0, color: "var(--color-danger)", minWidth: 0, overflowWrap: "anywhere" }}>
            <Icon name="warning-circle" /> {error}
          </p>
        )}

        {canEdit ? (
          <StickySave dirty={dirty} note="Unsaved change to who can see the leaderboard">
            <button type="button" className="btn btn-primary" style={{ minHeight: 48 }} disabled={pending || !dirty} onClick={save}>
              <Icon name="check" /> {pending ? "Saving…" : saved && !dirty ? "Saved" : "Save who can see the leaderboard"}
            </button>
          </StickySave>
        ) : (
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            Only the organizer can change this.
          </p>
        )}

        {codesOn && (
          <RoundCodes rounds={rounds} eventName={eventName} canEdit={canEdit} pending={pending} run={startTransition} onError={setError} />
        )}
      </div>
    </SectionFold>
  );
}
