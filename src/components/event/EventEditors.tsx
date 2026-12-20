"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "@/components/RoomLink";
import {
  ATTEST_BY,
  ATTEST_BY_HELP,
  ATTEST_BY_LABEL,
  LEADERBOARD_VISIBILITY,
  LEADERBOARD_VISIBILITY_HELP,
  LEADERBOARD_VISIBILITY_LABEL,
  SCORE_APPROVAL,
  SCORE_APPROVAL_HELP,
  SCORE_APPROVAL_LABEL,
  SCORE_ENTRY_BY,
  SCORE_ENTRY_BY_HELP,
  SCORE_ENTRY_BY_LABEL,
  SCORE_ENTRY_WINDOW,
  SCORE_ENTRY_WINDOW_HELP,
  SCORE_ENTRY_WINDOW_LABEL,
  TEE_POLICY,
  TEE_POLICY_HELP,
  TEE_POLICY_LABEL,
  type TournamentSettings,
} from "@/lib/tournament-settings";
import { TEES_WORDS, WHERE_WORDS } from "@/lib/domain/create-answers";
import { yearCheck } from "@/lib/domain/day-year-check";
import { pickFirst, pickLast, type DaysPicked } from "@/lib/domain/event-days";
import type { TeesRowFace } from "@/lib/domain/event-rows";
import { playKindsFor } from "@/lib/domain/play-kind";
import { TITLE_MAX } from "@/lib/domain/typed-limits";
import { useGolfRegister } from "@/components/GolfTermsProvider";
import { Choice, Tick, type ChoiceOption } from "../room/Choice";
import { useRoom } from "../room/RoomCard";
import type { CourseOption } from "./EventWhere";

/**
 * THE EDITORS OF EVENT DETAILS (RD-07): what each line opens. Each is the question, the answers and nothing else: the draft is the
 * screen's (`EventDetails.tsx`), Save and Cancel are the dock's, and no editor here saves anything.
 */

/**
 * A draft of one line: what is being chosen, and whether closing the line would lose a choice. `null` is "not touched".
 * `stored` is what the club is KNOWN to hold (`useStoredFacts().now`), never the figure the screen was drawn with.
 */
export function useDraft<T>(stored: T) {
  const [edit, setEdit] = useState<T | null>(null);
  return {
    draft: edit ?? stored,
    edit,
    set: (v: T) => setEdit(v),
    reset: () => setEdit(null),
    dirty: edit !== null && JSON.stringify(edit) !== JSON.stringify(stored),
  };
}

/** Choices that carry their own explanation: the one that is chosen says it, under the list. */
function Explained<T extends string>({
  name,
  label,
  value,
  options,
  labels,
  help,
  standard,
  onPick,
}: {
  name: string;
  label: string;
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  help: Record<T, string>;
  standard: T;
  onPick: (v: T) => void;
}) {
  return (
    <>
      <Choice
        name={name}
        label={label}
        value={value}
        options={options.map((o) => ({ value: o, says: labels[o], standard: o === standard }))}
        onPick={(v) => onPick(v as T)}
        across={1}
      />
      <p className="cr-note">{help[value]}</p>
    </>
  );
}

/** A second question inside one editor. */
function Also({ says }: { says: string }) {
  return <p className="cr-label">{says}</p>;
}

/** The name box. Enter saves the line, as the dock's Save does. */
export function NameEditor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const room = useRoom();
  const box = useRef<HTMLInputElement>(null);
  // The words are selected, so typing replaces them.
  useEffect(() => {
    box.current?.focus();
    box.current?.select();
  }, []);
  return (
    <input
      ref={box}
      className="input"
      aria-label="Name"
      value={value}
      maxLength={TITLE_MAX}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        if (!room.save?.busy) room.save?.onSave(room);
      }}
    />
  );
}

/** One day of the event. A day long gone is asked about beside its box, never refused. */
function Day({ label, value, min, today, kept, onChange }: { label: string; value: string; min?: string; today: string; kept: string; onChange: (v: string) => void }) {
  const fid = useId();
  const asked = yearCheck({ today, day: value, kept });
  return (
    <>
      <label htmlFor={fid} className="cr-label">{label}</label>
      <input id={fid} className="input cr-date" type="date" value={value} min={min} onChange={(e) => onChange(e.target.value)} />
      {asked && (
        <p role="status" className="cr-note" data-year-check>
          {asked}
        </p>
      )}
    </>
  );
}

export interface DaysEditorProps {
  draft: DaysPicked;
  onPick: (d: DaysPicked) => void;
  today: string;
  /** The days the event holds. */
  kept: { start: string; end: string };
  /** What does not move with the days (`datesStayBehindWords`), or "". Said once they are changed. */
  stays: string;
}

function Stays({ draft, kept, stays }: Pick<DaysEditorProps, "draft" | "kept" | "stays">) {
  if (!stays || (draft.start === kept.start && draft.end === kept.end)) return null;
  return (
    <p className="cr-note" data-dates-stay-behind>
      {stays}
    </p>
  );
}

/** Date: the first day, and the last one where the event already has more than one. */
export function DateEditor({ draft, onPick, today, kept, stays, many }: DaysEditorProps & { many: boolean }) {
  return (
    <>
      <Day label="First day" value={draft.start} today={today} kept={kept.start} onChange={(v) => onPick(pickFirst(draft, v))} />
      {many && <Day label="Last day" value={draft.end} min={draft.start || undefined} today={today} kept={kept.end} onChange={(v) => onPick(pickLast(draft, v))} />}
      <Stays draft={draft} kept={kept} stays={stays} />
    </>
  );
}

/** Days: the one day or more, and whether the dates are settled. The first day is the Date line's. */
export function DaysEditor({
  draft,
  onPick,
  today,
  kept,
  stays,
  many,
  onMany,
  tentative,
  onTentative,
}: DaysEditorProps & { many: boolean; onMany: (on: boolean) => void; tentative: boolean; onTentative: (on: boolean) => void }) {
  const fid = useId();
  return (
    <>
      <Choice
        name={`${fid}-days`}
        label="How many days is it?"
        value={many ? "more" : "one"}
        options={[
          { value: "one", says: "One day" },
          { value: "more", says: "More than one day" },
        ]}
        onPick={(v) => onMany(v === "more")}
        across={2}
      />
      {many && <Day label="Last day" value={draft.end} min={draft.start || undefined} today={today} kept={kept.end} onChange={(v) => onPick(pickLast(draft, v))} />}
      <Stays draft={draft} kept={kept} stays={stays} />
      <Tick checked={tentative} onPick={onTentative}>
        These dates are tentative
      </Tick>
    </>
  );
}

/** The club's own word for it, and what it does. */
export function KindEditor({ value, onPick }: { value: string; onPick: (v: string) => void }) {
  const fid = useId();
  const register = useGolfRegister();
  return (
    <>
      <Choice name={`${fid}-kind`} label="What kind is this?" value={value} options={playKindsFor(register, value).map((k) => ({ value: k.key, says: k.label }))} onPick={onPick} across={2} />
      <p className="cr-note">Players see this word. It changes nothing about how the golf is scored.</p>
    </>
  );
}

export type HowMany = "one" | "several" | "open";

/** How many courses, and which: the event's own is always one of them. */
export function CoursesEditor({
  how,
  picked,
  own,
  ownName,
  courses,
  addHref,
  dropsOthers,
  onHow,
  onPicked,
}: {
  how: HowMany;
  picked: readonly string[];
  /** The event's own course, or "". */
  own: string;
  /** The course it would be on with one: its own, the one typed, or the only one left on it. */
  ownName: string;
  courses: readonly CourseOption[];
  addHref: string;
  /** The event has several courses and none of its own: choosing one course takes every course and its tees off the rounds. */
  dropsOthers: boolean;
  onHow: (v: HowMany) => void;
  onPicked: (ids: string[]) => void;
}) {
  const fid = useId();
  const offered = courses.filter((c) => c.id !== own);
  const options: ChoiceOption[] = [
    { value: "one", says: WHERE_WORDS.one, note: ownName || "Choose it on the Course line" },
    // A club with one course has no second to choose.
    ...(courses.length > 1 || how === "several" ? [{ value: "several", says: WHERE_WORDS.several }] : []),
    { value: "open", says: WHERE_WORDS.open },
  ];
  return (
    <>
      <Choice name={`${fid}-courses`} label="How many courses?" value={how} options={options} onPick={(v) => onHow(v as HowMany)} across={1} />
      {how === "several" && (
        <>
          <fieldset className="cr-courses" data-event-venues>
            <legend>{own ? `${ownName}, and which others?` : "Which courses?"}</legend>
            {offered.map((c) => (
              <Tick key={c.id} checked={picked.includes(c.id)} onPick={(on) => onPicked(on ? [...picked, c.id] : picked.filter((id) => id !== c.id))}>
                {c.name}
              </Tick>
            ))}
          </fieldset>
          <p className="cr-note">
            Each round is played on one course. You choose which on Rounds &amp; formats. Not here? <Link href={addHref}>Add a course</Link>
          </p>
        </>
      )}
      {how === "one" && dropsOthers && (
        <p className="cr-note" data-drops-courses>
          This event is on more than one course now. One course takes the others, and their tees, off its rounds.
        </p>
      )}
      {how === "open" && <p className="cr-note">No course is kept for this event. Whoever enters a card names the course they played.</p>}
    </>
  );
}

const KEEP: readonly ChoiceOption[] = [
  { value: "event", says: TEES_WORDS.justThisEvent },
  { value: "standard", says: TEES_WORDS.makeStandard },
];

export interface TeesDraft {
  teeId: string;
  /** Kept as the course's standard too. */
  standard: boolean;
}

/**
 * THE TEES: the sets this card offers, chosen by a person. The women's set is said and never asked here. Whether the choice is this
 * event's alone is asked only when it differs from the club's standard, or when the club has never said one.
 */
export function TeesEditor({
  tees,
  draft,
  onPick,
  mayKeep,
}: {
  tees: TeesRowFace;
  draft: TeesDraft;
  onPick: (d: TeesDraft) => void;
  /** May this person change the course's standing tees? */
  mayKeep: boolean;
}) {
  const fid = useId();
  const { standard, course } = tees;
  return (
    <>
      <Choice
        name={`${fid}-tees`}
        label={tees.question}
        value={draft.teeId}
        options={tees.choices.map((t) => ({ value: t.id, says: t.name, note: t.note, standard: t.id === standard?.id }))}
        // Another set is this event's until it is said to be more.
        onPick={(teeId) => onPick({ teeId, standard: standard ? false : draft.standard })}
        across={3}
      />
      {tees.women && <p className="cr-women">{tees.women}</p>}
      {tees.otherWomen && (
        <p className="cr-note" data-other-women>
          Your women play another set? Choose it player by player on <Link href="/registration">Entries</Link>, or by flight on <Link href="/grouping">Flights</Link>.
        </p>
      )}
      {mayKeep && standard && draft.teeId !== "" && draft.teeId !== standard.id && (
        <Choice
          name={`${fid}-keep`}
          label="For this event, or every new one"
          value={draft.standard ? "standard" : "event"}
          options={KEEP}
          onPick={(v) => onPick({ ...draft, standard: v === "standard" })}
          across={2}
        />
      )}
      {mayKeep && !standard && course && draft.teeId !== "" && (
        <Tick checked={draft.standard} onPick={(on) => onPick({ ...draft, standard: on })}>
          {TEES_WORDS.everyEvent(course.name)}
        </Tick>
      )}
    </>
  );
}

export function OtherTeesEditor({ value, standard, onPick }: { value: TournamentSettings["teePolicy"]; standard: TournamentSettings["teePolicy"]; onPick: (v: TournamentSettings["teePolicy"]) => void }) {
  const fid = useId();
  return <Explained name={`${fid}-policy`} label="Who may play other tees?" value={value} options={TEE_POLICY} labels={TEE_POLICY_LABEL} help={TEE_POLICY_HELP} standard={standard} onPick={onPick} />;
}

export function ResultEditor({ value, onPick }: { value: string; onPick: (v: string) => void }) {
  const fid = useId();
  return (
    <Choice
      name={`${fid}-result`}
      label="How is the overall result decided?"
      value={value}
      options={[
        { value: "match", says: "Match play" },
        { value: "stroke", says: "Stroke play" },
      ]}
      onPick={onPick}
      across={2}
    />
  );
}

/** The scores' five settings, and no other: what this line reads, writes and puts back. */
export type ScoreSettings = Pick<TournamentSettings, "scoreEntryBy" | "scoreEntryWindow" | "voiceEntry" | "scoreApproval" | "attestBy">;
export const scoreSettingsOf = (s: TournamentSettings): ScoreSettings => ({
  scoreEntryBy: s.scoreEntryBy,
  scoreEntryWindow: s.scoreEntryWindow,
  voiceEntry: s.voiceEntry,
  scoreApproval: s.scoreApproval,
  attestBy: s.attestBy,
});

/** Who enters, when, and who signs a result off. What applies only under an answer is asked only under it. */
export function ScoresEditor({ draft, standard, onPick }: { draft: ScoreSettings; standard: TournamentSettings; onPick: (d: ScoreSettings) => void }) {
  const fid = useId();
  return (
    <>
      <Explained
        name={`${fid}-by`}
        label="Can players enter scores?"
        value={draft.scoreEntryBy}
        options={SCORE_ENTRY_BY}
        labels={SCORE_ENTRY_BY_LABEL}
        help={SCORE_ENTRY_BY_HELP}
        standard={standard.scoreEntryBy}
        onPick={(v) => onPick({ ...draft, scoreEntryBy: v })}
      />
      {draft.scoreEntryBy === "players" && (
        <>
          <Also says="When may players enter?" />
          <Explained
            name={`${fid}-window`}
            label="When may players enter?"
            value={draft.scoreEntryWindow}
            options={SCORE_ENTRY_WINDOW}
            labels={SCORE_ENTRY_WINDOW_LABEL}
            help={SCORE_ENTRY_WINDOW_HELP}
            standard={standard.scoreEntryWindow}
            onPick={(v) => onPick({ ...draft, scoreEntryWindow: v })}
          />
          <Tick checked={draft.voiceEntry} onPick={(on) => onPick({ ...draft, voiceEntry: on })}>
            Let scores be dictated out loud instead of typed
          </Tick>
        </>
      )}
      <Also says="Who signs off a result?" />
      <Explained
        name={`${fid}-approval`}
        label="Who signs off a result?"
        value={draft.scoreApproval}
        options={SCORE_APPROVAL}
        labels={SCORE_APPROVAL_LABEL}
        help={SCORE_APPROVAL_HELP}
        standard={standard.scoreApproval}
        onPick={(v) => onPick({ ...draft, scoreApproval: v })}
      />
      {draft.scoreApproval === "players" && (
        <>
          <Also says="How many playing partners must confirm?" />
          <Explained
            name={`${fid}-attest`}
            label="How many playing partners must confirm?"
            value={draft.attestBy}
            options={ATTEST_BY}
            labels={ATTEST_BY_LABEL}
            help={ATTEST_BY_HELP}
            standard={standard.attestBy}
            onPick={(v) => onPick({ ...draft, attestBy: v })}
          />
        </>
      )}
    </>
  );
}

export function LeaderboardEditor({
  value,
  standard,
  onPick,
  children,
}: {
  value: TournamentSettings["leaderboardVisibility"];
  standard: TournamentSettings["leaderboardVisibility"];
  onPick: (v: TournamentSettings["leaderboardVisibility"]) => void;
  children: ReactNode;
}) {
  const fid = useId();
  return (
    <>
      <Explained
        name={`${fid}-board`}
        label="Who can see the leaderboard?"
        value={value}
        options={LEADERBOARD_VISIBILITY}
        labels={LEADERBOARD_VISIBILITY_LABEL}
        help={LEADERBOARD_VISIBILITY_HELP}
        standard={standard}
        onPick={onPick}
      />
      {children}
    </>
  );
}
