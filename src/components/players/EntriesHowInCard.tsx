"use client";
import { useState, useTransition } from "react";
import { saveTournamentSettings } from "@/app/actions/settings";
import type { TournamentSettings } from "@/lib/tournament-settings";
import { Icon } from "../Icon";
import { StickySave } from "../StickySave";
import { blockSave } from "../event/event-save-plan";
import { useStoredFacts } from "../useStoredFacts";
import { pressFailure } from "@/lib/domain/shown-event";
import { FORM_MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import { EntriesHowIn, EntriesWeeklySignUp } from "./EntriesHowIn";

/**
 * HOW PLAYERS GET IN, ON THE ENTRIES TAB (R6): the two pieces R3-1 lifted out of `PlaySettings`, mounted here while
 * Players is shown (and by `PlaySettings` while it is not: `howInHere`). It holds its own copy of the settings and saves
 * through the same action as the Event card (`saveTournamentSettings`), sending only the `howIn` keys (`blockSave`), so
 * nothing else is changed by the press. A refusal is said beside the button.
 */
export function EntriesHowInCard({
  settings,
  strandedCount,
  askedWeekly,
  canEdit,
}: {
  settings: TournamentSettings;
  strandedCount: number;
  /** Whether there is a next week to ask about (the Event card's own rule). */
  askedWeekly: boolean;
  canEdit: boolean;
}) {
  const facts = useStoredFacts({ access: settings.playerAccess, weekly: settings.attendanceMode });
  /** What is chosen and not saved yet: the rest follows what the club holds. */
  const [chosen, setChosen] = useState<Partial<Pick<TournamentSettings, "playerAccess" | "attendanceMode">>>({});
  const stored: TournamentSettings = { ...settings, playerAccess: facts.now.access, attendanceMode: facts.now.weekly };
  const form: TournamentSettings = { ...stored, ...chosen };
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const dirty = facts.owes("access", form.playerAccess) || facts.owes("weekly", form.attendanceMode);

  const save = () => {
    setError("");
    startTransition(async () => {
      let result: { ok: boolean; error?: string };
      try {
        result = await facts.send({ access: form.playerAccess, weekly: form.attendanceMode }, () => saveTournamentSettings(blockSave(form, "howIn")));
      } catch (e) {
        setError(pressFailure(e, FORM_MAY_NOT_HAVE_SAVED));
        return;
      }
      if (!result.ok) {
        setError(result.error ?? "Couldn't save.");
        return;
      }
      setChosen({});
      setSaved(true);
    });
  };

  return (
    <div className="card elev-sm" data-entries-how-in style={{ gap: 14, marginBottom: 16 }}>
      <span className="card-title" style={{ fontSize: 15 }}>How players get in</span>
      <EntriesHowIn
        form={form}
        strandedCount={strandedCount}
        disabled={!canEdit || pending}
        onPlayerAccess={(v) => {
          setChosen((was) => ({ ...was, playerAccess: v }));
          setSaved(false);
        }}
      />
      <EntriesWeeklySignUp
        form={form}
        saved={stored}
        asked={askedWeekly}
        disabled={!canEdit || pending}
        onAttendanceMode={(v) => {
          setChosen((was) => ({ ...was, attendanceMode: v }));
          setSaved(false);
        }}
      />
      {error && (
        <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }} data-how-in-error>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
      {canEdit ? (
        <StickySave dirty={dirty} note="Unsaved changes to how players get in">
          <button type="button" className="btn btn-primary" disabled={pending || !dirty} onClick={save}>
            <Icon name="check" /> {pending ? "Saving…" : saved && !dirty ? "Saved" : "Save how players get in"}
          </button>
        </StickySave>
      ) : (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          Only the organizer can change these.
        </p>
      )}
    </div>
  );
}
