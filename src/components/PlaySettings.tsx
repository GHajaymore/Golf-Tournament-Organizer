"use client";
import { useEffect, useState, useTransition } from "react";
import {
  saveTournamentSettings,
  saveOrganizationDefaults,
} from "@/app/actions/settings";
import { setEventDefaultTee } from "@/app/actions/courses";
import {
  SCORE_ENTRY_BY,
  SCORE_ENTRY_BY_LABEL,
  SCORE_ENTRY_BY_HELP,
  SCORE_ENTRY_WINDOW,
  SCORE_ENTRY_WINDOW_LABEL,
  SCORE_ENTRY_WINDOW_HELP,
  SCORE_APPROVAL,
  SCORE_APPROVAL_LABEL,
  SCORE_APPROVAL_HELP,
  ATTEST_BY,
  ATTEST_BY_LABEL,
  ATTEST_BY_HELP,
  usesAccessCodes,
  type TournamentSettings,
} from "@/lib/tournament-settings";
import { Icon } from "./Icon";
import { StickySave } from "./StickySave";
import { SeenLine } from "./SeenLine";
import { useSeenFigures } from "./useStoredFacts";
import { inWords } from "@/lib/press-in-words";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import { MoreInfo } from "./MoreInfo";
import { Choice, Group } from "./SettingsChoice";
import { EntriesHowIn, EntriesWeeklySignUp } from "./players/EntriesHowIn";
import { EventTees, type TeeOption } from "./event/EventTees";
import { MarkChip } from "./event/MarkChip";
import type { Mark } from "@/lib/domain/setup-field";
import { playSettingsDirty, playSettingsToSave } from "./event/event-save-plan";
import { BoardVisibility } from "./event/BoardVisibility";
import { ShareLinks } from "./event/ShareLinks";
import { RoundCodes, type RoundCode } from "./event/RoundCodes";
import { bringIntoView } from "@/lib/bring-into-view";

export type { RoundCode, TeeOption };

interface Props {
  mode: "tournament" | "organization";
  settings: TournamentSettings;
  canEdit: boolean;
  /**
   * Entrants still in the field who hold no email address.
   *
   * Only meaningful on a tournament — an organization has no field to strand,
   * and its defaults apply to tournaments that do not exist yet. Zero means
   * the notice never appears, which is the ordinary case.
   */
  strandedCount?: number;
  /** Tournament mode only — one row per round, for showing Round Codes. */
  rounds?: RoundCode[];
  /** Tournament mode only — the public leaderboard token. */
  shareToken?: string;
  /**
   * Tournament mode only — the tournament's name. Was printed on each round's sign; the signs
   * are the Print kit's now (2026-10-23), which reads it for itself.
   */
  eventName?: string;
  /**
   * Tournament mode only — the sets this course is rated for.
   *
   * Empty for a course with no tees on file, in which case the whole Tees
   * group is hidden: offering a choice between nothing is worse than saying
   * nothing, and the unrated warning elsewhere already tells that club what
   * to do about it.
   */
  tees?: TeeOption[];
  /** The tournament's chosen set. Null falls back to the first by position. */
  defaultTeeId?: string | null;
  /**
   * Tournament mode only — why the tournament's tees cannot change now, or
   * null: the rounds rule's sentence (`acrossRoundsRefusal(…, "field-tees")`,
   * the very call `setEventDefaultTee` refuses with) — a scored round of cards
   * would be reached, its handicaps frozen off its tees at its first card, or
   * the tournament is completed. Played from is drawn shut with it, so it is
   * never offered and then refused at Save (round G594-1, 10 Nov).
   */
  teesDoor?: string | null;
  /**
   * Tournament mode only — why Played from cannot change now WHATEVER is chosen (`playedFromDoor`), or null. Since N6f (the
   * Golf Product Lead, 22 Dec) it is not `teesDoor`: a started medal keeps its tees, so the tournament's open again for the
   * rounds still to start while `teesDoor` still shuts who may play other tees. Left out, the box is shut by `teesDoor`, as before.
   */
  playedFromDoor?: string | null;
  /** What no set named means in the tees box (`teesBlankWords`). */
  teesBlank?: string;
  /** The tees box's mark (`markOf("tees", …)`), worked out by the page: "Required before publishing" while publishing waits for it. */
  teesMark?: Mark | null;
  /**
   * WHERE EACH LIFTED BLOCK IS DRAWN (R3-1). REQUIRED, never defaulted: a block that leaves this
   * card for a redesigned room is drawn there and not here, by ONE boolean per block, set from
   * `screensShownFor` by the page. While the redesign switch is off every one is true and nothing
   * changes. `howInHere`: how players sign in and the weekly sign-up (Players' Entries, R6).
   * `shareHere`: who sees the board, its links and the round codes (Home, R10). `teesHere`: the
   * event's tees (Event, R3).
   */
  howInHere: boolean;
  shareHere: boolean;
  teesHere: boolean;
}

export function PlaySettings({
  mode,
  settings,
  canEdit,
  strandedCount = 0,
  rounds = [],
  shareToken,
  eventName,
  tees = [],
  defaultTeeId = null,
  teesDoor = null,
  playedFromDoor,
  teesBlank = "Not chosen yet",
  teesMark = null,
  howInHere,
  shareHere,
  teesHere,
}: Props) {
  /**
   * ONLY WHAT WAS CHOSEN HERE TRAVELS (D19-UNTOUCHED-BOX, rule 1): the card is drawn as the club holds it, with what this person
   * chose over it, and Save settings sends those choices alone, so a setting another organizer saved meanwhile is never put back.
   * `yes`: what the club said yes to, shown until the screen catches up with it.
   */
  const [chosen, setChosen] = useState<Partial<TournamentSettings>>({});
  const [yes, setYes] = useState<Partial<TournamentSettings>>({});
  useEffect(() => setYes((was) => (Object.keys(was).length ? {} : was)), [settings]);
  const form: TournamentSettings = { ...settings, ...yes, ...chosen };
  const seen = useSeenFigures();
  /** A refusal for a choice made over one another screen changed: information, beside the Save (rule 6). */
  const [seenWords, setSeenWords] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  // What the tees press said where a round keeps its own (n6): "Saved: Yellow from Round 2. Round 1 keeps White, …".
  const [teesSaid, setTeesSaid] = useState("");
  /** The set chosen here over the club's. `settled`: the club has said what it holds, so it is shown only until the page is drawn with it. */
  const [teePick, setTeePick] = useState<{ id: string | null; settled: boolean } | null>(null);
  useEffect(() => setTeePick((was) => (was?.settled ? null : was)), [defaultTeeId]);
  const teeId = teePick ? teePick.id : defaultTeeId;
  const [pending, startTransition] = useTransition();

  const isTournament = mode === "tournament";
  // The tee is saved by the SAME button as everything else. Two save models
  // on one screen is how a club changes something, presses Save, and finds
  // half of it kept.
  // Only while this card draws the tees: Event's own Save keeps them when it does, and a stale copy here would write them back.
  // A set whose answer never came is owed until one does, as every other choice here is.
  const teeDirty = isTournament && teesHere && ((!teePick?.settled && teeId !== defaultTeeId) || seen.unsure("teeId"));
  // After a save whose answer never came the card OWES the club what it sent (`seen.unsure`): a choice put back is still to be saved.
  const dirty = playSettingsDirty(form, { ...settings, ...yes }, { teesHere, howInHere, shareHere }) || teeDirty || seen.unsure();

  const set = <K extends keyof TournamentSettings>(key: K, value: TournamentSettings[K]) => {
    seen.typed(key, form[key]);
    setChosen((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  const save = () => {
    setError("");
    setSeenWords(null);
    setTeesSaid("");
    // The choices made here, and what the person saw of the tee policy when they chose it (it decides every Course Handicap).
    const keys = (Object.keys(chosen) as (keyof TournamentSettings)[]).filter((k) => seen.isTyped(k));
    const mine = Object.fromEntries(keys.map((k) => [k, form[k]])) as Partial<TournamentSettings>;
    // The policy as the card shows the club's, when it was chosen here: nothing is said of one nobody chose.
    const shown = seen.isTyped("teePolicy") ? { teePolicy: { ...settings, ...yes }.teePolicy } : {};
    startTransition(async () => {
      // Every press is caught: an answer that never came keeps the card, and what was chosen on it (no error screen).
      const result = isTournament
        ? await seen.press({ sent: { ...mine }, shown }, (saw) => saveTournamentSettings({ ...playSettingsToSave(mine, { teesHere, howInHere, shareHere }), ...(saw ? { saw } : {}) }))
        : await inWords(() => saveOrganizationDefaults(form));
      if (!result.ok) {
        // Chosen over a policy another screen changed: the choice stays on the card, and the policy named is the one now seen (the
        // hook took it). An answer that never came, or any other refusal, is said in its own words.
        const changed = "changed" in result ? result.changed : undefined;
        if (changed || saysChangedElsewhere(result.error)) setSeenWords(result.error ?? null);
        else setError(result.error ?? "Couldn't save.");
        return;
      }
      setYes((was) => ({ ...was, ...mine }));
      setChosen((was) => Object.fromEntries(Object.entries(was).filter(([k]) => !keys.includes(k as keyof TournamentSettings))));
      // The tee is an id rather than a settings enum, so it takes its own
      // action — but the same button, and it reports its own failure rather
      // than letting a half-save look like a whole one.
      if (teeDirty) {
        const teeResult = await seen.press({ sent: { teeId }, shown: { teeId: defaultTeeId } }, (saw) => setEventDefaultTee(teeId, { saw }));
        if (!teeResult.ok) {
          // A set chosen on another screen: the box shows it, and the choice is made again over it.
          const held = "changed" in teeResult ? teeResult.changed : undefined;
          if (held) {
            setTeePick({ id: typeof held.teeId === "string" ? held.teeId : null, settled: true });
            setSeenWords(teeResult.error ?? null);
            return;
          }
          setError(teeResult.error ?? "Couldn't save the tees.");
          return;
        }
        setTeePick({ id: teeId, settled: true });
        setTeesSaid(teeResult.said ?? "");
      }
      setSaved(true);
    });
  };

  const codesOn = usesAccessCodes(form);

  return (
    // The tournament's own settings are locked in an archived tournament; the club's house
    // defaults (the same card on Club settings) are the club's, and stay open (`archive-read-only.ts`).
    <div className="card elev-sm" data-this-tournament={isTournament ? "" : undefined} style={{ gap: 14 }}>
      <div>
        <span className="card-title" style={{ fontSize: 15 }}>
          {isTournament ? "Players & scoring" : "House defaults for new tournaments"}
        </span>
        {isTournament ? (
          <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0" }}>
            How players see standings and report scores in this tournament.
          </p>
        ) : (
          <MoreInfo short="Tournaments already created keep their own." style={{ marginTop: 4 }}>
            {/* "What a new tournament starts with" was true of one way of
                starting one. A template is a whole kind of tournament and
                sets every one of these itself, so a club that had chosen
                Round Codes here and then picked "Stroke Play" got email
                sign-in and no word of why. Said, until that is decided. */}
            What a tournament you start from scratch begins with. A template brings its own — a
            championship is committee-scored whatever is set here — and you can change any
            of them on the tournament. Changing these never rewrites an event in progress.
          </MoreInfo>
        )}
      </div>

      {shareHere && (
        <>
          <BoardVisibility
            value={form.leaderboardVisibility}
            disabled={!canEdit || pending}
            onChange={(v) => set("leaderboardVisibility", v)}
          />

          {isTournament && form.leaderboardVisibility === "public" && shareToken && (
            <ShareLinks shareToken={shareToken} canEdit={canEdit} />
          )}
        </>
      )}

      <Group
        title="How scores get in"
        blurb="Who records them, from where, and when."
      />

      <Choice
        label="Can players enter scores?"
        hint="organizers and assistants can always enter and correct scores"
        value={form.scoreEntryBy}
        options={SCORE_ENTRY_BY}
        labels={SCORE_ENTRY_BY_LABEL}
            help={SCORE_ENTRY_BY_HELP}
        disabled={!canEdit || pending}
        onChange={(v) => set("scoreEntryBy", v)}
      />

      {form.scoreEntryBy === "players" && (
        <>
          <Choice
            label="When players may submit"
            value={form.scoreEntryWindow}
            options={SCORE_ENTRY_WINDOW}
            labels={SCORE_ENTRY_WINDOW_LABEL}
            help={SCORE_ENTRY_WINDOW_HELP}
            disabled={!canEdit || pending}
            onChange={(v) => set("scoreEntryWindow", v)}
          />

          {howInHere && (
            <EntriesHowIn
              form={form}
              strandedCount={strandedCount}
              disabled={!canEdit || pending}
              onPlayerAccess={(v) => set("playerAccess", v)}
            />
          )}

          <div className="field">
            <span className="field-caption">Voice entry</span>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={form.voiceEntry}
                disabled={!canEdit || pending}
                onChange={(e) => set("voiceEntry", e.target.checked)}
              />
              Let scores be dictated out loud instead of typed
            </label>
          </div>
        </>
      )}

      {/* Hidden when the course has no tees on file: a choice between nothing
          is worse than saying nothing, and the unrated warning on the course
          screen already tells that club what to do. */}
      {isTournament && tees.length > 0 && teesHere && (
        <EventTees
          tees={tees}
          teeId={teeId}
          blank={teesBlank}
          mark={<MarkChip mark={teesMark} />}
          teesDoor={teesDoor}
          playedFromDoor={playedFromDoor === undefined ? teesDoor : playedFromDoor}
          teePolicy={form.teePolicy}
          canEdit={canEdit}
          pending={pending}
          onTee={(id) => {
            seen.typed("teeId", teeId);
            setTeePick({ id, settled: false });
            // Put back to what the club holds, and nothing of it on its way: there is no choice left to say anything of.
            if (id === defaultTeeId && !seen.unsure("teeId")) seen.forget("teeId");
            setSaved(false);
          }}
          onTeePolicy={(v) => set("teePolicy", v)}
        />
      )}

      <Group
        title="Who signs off a result"
        blurb="Before a score counts on the board."
      />

      <Choice
        label=""
        value={form.scoreApproval}
        options={SCORE_APPROVAL}
        labels={SCORE_APPROVAL_LABEL}
        help={SCORE_APPROVAL_HELP}
        disabled={!canEdit || pending}
        onChange={(v) => set("scoreApproval", v)}
      />

      {/* Only asked when players sign off. With staff approval there is
          nobody to configure, and showing it anyway invites an organizer to
          set something that will never apply. */}
      {form.scoreApproval === "players" && (
        <Choice
          label="How many playing partners must confirm"
          hint="For match results. Playing together means the players in one result — the match — so two pairs sharing a tee time never confirm each other's. A stroke-play card is signed by its own player and needs nobody else."
          value={form.attestBy}
          options={ATTEST_BY}
          labels={ATTEST_BY_LABEL}
          help={ATTEST_BY_HELP}
          disabled={!canEdit || pending}
          onChange={(v) => set("attestBy", v)}
        />
      )}

      {howInHere && (
        <EntriesWeeklySignUp
          form={form}
          saved={settings}
          asked={mode === "organization" || rounds.length > 1 || settings.attendanceMode !== "everyone"}
          disabled={!canEdit || pending}
          onAttendanceMode={(v) => set("attendanceMode", v)}
        />
      )}

      <SeenLine words={seenWords} />
      {error && (
        <p role="alert" ref={bringIntoView} style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
      {saved && teesSaid && (
        <p role="status" style={{ fontSize: 13, margin: 0 }}>
          {teesSaid}
        </p>
      )}

      {canEdit ? (
        /**
         * THE SAVE FOLLOWS YOU, once there is something to save — see
         * `StickySave`, which holds the measurements and the reasoning and is
         * shared with the setup form above.
         *
         * The note says "players & scoring" with a plain `&`: in a JSX string
         * ATTRIBUTE an entity is literal text, so `&amp;` would have reached
         * the reader as `&amp;`. Entities belong in JSX children.
         *
         * One button still, deliberately: "Two save models on one screen is
         * how a club changes something, presses Save, and finds half of it
         * kept." Sticky only while DIRTY, and to the BOTTOM, which pins it
         * inside this section only.
         */
        <StickySave dirty={dirty} note="Unsaved changes to players & scoring">
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !dirty}
            onClick={save}
          >
            <Icon name="check" /> {pending ? "Saving…" : saved && !dirty ? "Saved" : "Save settings"}
          </button>
        </StickySave>
      ) : (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          Only the organizer can change these.
        </p>
      )}

      {/* ── Round Codes ─────────────────────────────────────────────────── */}
      {isTournament && codesOn && shareHere && (
        <RoundCodes
          rounds={rounds}
          eventName={eventName ?? ""}
          canEdit={canEdit}
          pending={pending}
          run={startTransition}
          onError={setError}
        />
      )}
    </div>
  );
}
