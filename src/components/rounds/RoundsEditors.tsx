"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { GoThrough } from "@/components/QualControl";
import Link from "@/components/RoomLink";
import { CoursePicker } from "@/components/CoursePicker";
import { useFormatting } from "@/components/CurrencyProvider";
import { useGolfRegister } from "@/components/GolfTermsProvider";
import { BRACKET_MODES, type BracketMode } from "@/lib/domain/bracket";
import { yearCheck } from "@/lib/domain/day-year-check";
import { newEventDefaults } from "@/lib/domain/event-defaults";
import type { PickedCardNote } from "@/lib/domain/picked-card";
import { formatChoicesFor } from "@/lib/domain/round-choices";
import type { RoundDoors } from "@/lib/domain/round-change";
import { INTERVAL_OPTIONS, roundDates, shortDate } from "@/lib/domain/round-dates";
import { atDrawnCourse, kindsFor, manyOf, standingsAsked, withKind, withType, type AddDraft, type AddKind, type CarryDraft, type CutDraft, type RoundDraft } from "@/lib/domain/round-draft";
import { roundShapeMismatch } from "@/lib/domain/round-shape";
import { BOTH_NOTE, CUT_TIE_SAYS, PUBLISHED_DAY, formatSaid, held } from "@/lib/domain/rounds-rows";
import { STANDINGS_OVER_WORDS } from "@/lib/domain/standings-over";
import { formatTagline, lookupFormat } from "@/lib/formats";
import { STAGE_TYPE_INFO, addRoundConsequence, isKnockoutRound, stageTypeInfo, type StageTypeKey } from "@/lib/stage-types";
import type { StageView } from "@/components/StagesClient";
import { Choice, Tick, type ChoiceOption } from "../room/Choice";
import type { StandingsAsk } from "./AddRoundPanel";
import { WELL_KNOWN_FORMATS } from "./shared";

/**
 * THE EDITORS OF ROUNDS & FORMATS (RD-08): what a line opens. Each is the question's answers and nothing else. What is chosen is held by
 * the screen (`RoundsCard.tsx`), Save and Cancel are the dock's, and no editor here saves anything. A control that saves by itself is
 * today's own, mounted by `RoundsMore.tsx`.
 */

/** A second question inside one editor. */
export function Also({ says }: { says: string }) {
  return <p className="cr-label">{says}</p>;
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="cr-note">{children}</p>;
}

/** What the pick will do once it is saved, said the moment it is picked. Politely: it is an answer to the press. */
export function Consequence({ says }: { says: string }) {
  return (
    <p className="cr-note" role="status" data-consequence={says ? "" : undefined}>
      {says}
    </p>
  );
}

/** The formats a kind of round can be scored in, in today's own two groups. */
function FormatSelect({ id, label, type, types = [type], value, current = "", onPick }: { id: string; label: string; type: string; types?: readonly string[]; value: string; current?: string; onPick: (format: string) => void }) {
  const choices = formatChoicesFor(type, current).filter((c) => c.name === current || types.every((t) => formatChoicesFor(t).some((o) => o.name === c.name)));
  const picked = lookupFormat(value);
  const named = choices.find((c) => c.name === value)?.label ?? value;
  return (
    <>
      <label className="cr-label" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="input" value={value} onChange={(e) => onPick(e.target.value)}>
        {value === "" && <option value="">Different by round</option>}
        {(["own", "side"] as const).map((g) => {
          const opts = choices.filter((c) => c.group === g);
          return opts.length === 0 ? null : (
            <optgroup key={g} label={g === "own" ? "Played on your own" : "Played as a side"}>
              {opts.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.label}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
      {picked && !WELL_KNOWN_FORMATS.has(value) && named === value && <Note>{formatTagline(picked.desc)}</Note>}
    </>
  );
}

const HOLES: readonly ChoiceOption[] = [
  { value: "18", says: held("18 holes") },
  { value: "9", says: held("9 holes") },
];
function Holes({ name, value, onPick, shut = false }: { name: string; value: number; onPick: (holes: number) => void; shut?: boolean }) {
  return (
    <>
      <Also says="Holes" />
      <Choice name={name} label="How many holes?" value={String(value)} options={HOLES} onPick={(v) => onPick(v === "9" ? 9 : 18)} across={2} shut={shut} />
    </>
  );
}

/** A shut choice has nothing to pick: its options are disabled. */
const leftAsItIs = (): void => undefined;
const SCORE_ENTRY = "Score entry";
/**
 * WHY A ROUND'S LENGTH IS FIXED, directly under the Holes choice it shuts (UI/UX Lead, 28 Dec 2026): the rounds rule's own sentence
 * (`doors.holes`, never typed again), with the screen it names as the way there. A reason, not a refusal: it is said politely.
 */
function HolesDoor({ says, stageId }: { says: string; stageId: string }) {
  const at = says.indexOf(SCORE_ENTRY);
  return (
    <p className="cr-note" role="status" data-holes-door>
      {at < 0 ? (
        says
      ) : (
        <>
          {says.slice(0, at)}
          <Link href={`/entry?round=${stageId}`}>{SCORE_ENTRY}</Link>
          {says.slice(at + SCORE_ENTRY.length)}
        </>
      )}
    </p>
  );
}

/** A day. One long gone is asked about beside its box, never refused. */
function Day({ id, label, value, today, kept, onChange }: { id: string; label: string; value: string; today: string; kept: string; onChange: (day: string) => void }) {
  const asked = yearCheck({ today, day: value, kept });
  return (
    <>
      <label className="cr-label" htmlFor={id}>
        {label}
      </label>
      <input id={id} className="input cr-date" type="date" value={value} onChange={(e) => onChange(e.target.value)} />
      {asked && (
        <p role="status" className="cr-note" data-year-check>
          {asked}
        </p>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ one round */

export interface RoundEditorProps {
  stage: StageView;
  draft: RoundDraft;
  onChange: (d: RoundDraft) => void;
  doors: RoundDoors | null;
  venues: { id: string; name: string; cardNote?: PickedCardNote | null }[];
  today: string;
  published: boolean;
  /** The day the app proposes, and whose it is; "" when it proposes none. */
  proposed: { day: string; says: string };
  /** "Same tees as Round 1 at this course", or "". */
  inherited: string;
  /** Delete, with its own warnings. */
  foot: ReactNode;
}

export function RoundEditor({ stage, draft, onChange, doors, venues, today, published, proposed, inherited, foot }: RoundEditorProps) {
  const fid = useId();
  const { locale } = useFormatting();
  const knockout = isKnockoutRound(stage.type);
  const played = doors !== null && doors.format !== null;
  const whereShut = doors !== null && doors["round-tees"] !== null;
  const mismatch = roundShapeMismatch(stage.type, draft.format);
  const openNine = lookupFormat(draft.format)?.family === "match";
  const courseMoved = !atDrawnCourse(stage, draft.courseId);
  const tees = stage.tees ?? null;
  return (
    <>
      {played ? (
        <>
          <div className="cr-note" data-round-settings-text>
            {`${formatSaid(stage.format)}, ${held(`${draft.holes} holes`)}. ${doors.format ?? ""}`}{" "}
            <Link className="r-press" href={knockout ? "/bracket" : `/entry?round=${stage.id}`}>
              {knockout ? "Go to the Bracket" : "Go to Score entry"}
            </Link>
            {/* A closed knockout is opened again with the tick on Score entry, and the Bracket has no way to it. */}
            {knockout && stage.closed && (
              <>
                {" "}
                <Link className="r-press" href={`/entry?round=${stage.id}`}>
                  Go to Score entry
                </Link>
              </>
            )}
          </div>
          {/* Its format is said with the format's reason above; its length is fixed for a reason of its own, said under Holes. */}
          {doors.holes !== null && (
            <>
              <Holes name={`${fid}-holes`} value={draft.holes} onPick={leftAsItIs} shut />
              <HolesDoor says={doors.holes} stageId={stage.id} />
            </>
          )}
        </>
      ) : (
        <>
          <FormatSelect id={`${fid}-format`} label="Format" type={stage.type} value={draft.format} current={draft.format} onPick={(format) => onChange({ ...draft, format })} />
          {mismatch && <p className="cr-ask">{mismatch.onCard ? `${mismatch.message} ${mismatch.onCard}` : mismatch.message}</p>}
          {doors !== null && doors.holes !== null ? <Note>{doors.holes}</Note> : <Holes name={`${fid}-holes`} value={draft.holes} onPick={(holes) => onChange({ ...draft, holes })} />}
        </>
      )}
      {!whereShut && draft.holes === 9 && (
        <>
          <Also says="Which nine" />
          <Choice
            name={`${fid}-nine`}
            label="Which nine?"
            value={openNine || draft.nine !== "full" ? draft.nine : "front"}
            options={[
              { value: "front", says: "Front nine" },
              { value: "back", says: "Back nine" },
              ...(openNine ? [{ value: "full", says: "Not fixed", note: "Each match says which" }] : []),
            ]}
            onPick={(nine) => onChange({ ...draft, nine })}
            across={2}
          />
        </>
      )}
      {/* A round owed its course (23 Dec 2026) is asked whatever the number of courses, and its blank is said as it is. */}
      {!whereShut && (venues.length > 1 || !!stage.courseOwed) && (
        <CoursePicker
          label="Course"
          searchDirectory={false}
          options={venues}
          value={draft.courseId ?? ""}
          noneLabel={stage.courseOwed ? "Not set" : "Same as the tournament"}
          onChange={(id) => onChange({ ...draft, courseId: id || null })}
        />
      )}
      {stage.courseOwed && <Note>{stage.courseOwed}</Note>}
      {!whereShut && tees && !courseMoved && (
        <div data-round-tees={stage.id}>
          <label className="cr-label" htmlFor={`${fid}-tees`}>
            Tees
          </label>
          <select id={`${fid}-tees`} className="input" value={draft.teeId} onChange={(e) => onChange({ ...draft, teeId: e.target.value })}>
            <option value="">{tees.blank}</option>
            {tees.options.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {inherited && !tees && !courseMoved && <Note>{inherited}</Note>}
      {!knockout && (
        <>
          <Day id={`${fid}-day`} label="Day" value={draft.playedOn} today={today} kept={stage.playedOn} onChange={(playedOn) => onChange({ ...draft, playedOn })} />
          {proposed.day && draft.playedOn !== proposed.day && (
            <button type="button" className="r-press" onClick={() => onChange({ ...draft, playedOn: proposed.day })}>
              {`Use ${shortDate(proposed.day, locale)}, ${proposed.says}`}
            </button>
          )}
          {published && <Note>{PUBLISHED_DAY}</Note>}
        </>
      )}
      {foot}
    </>
  );
}

/* ------------------------------------------------------------------ Scoring and Allowance */

/** "Which rounds?", drawn only when there is more than one answer. */
export function Which({ name, options, value, onPick, stays, then }: { name: string; options: readonly ChoiceOption[]; value: string; onPick: (v: string) => void; stays: string; /** The heading over the answers that follow: two lists of choices never run into each other. */ then: string }) {
  const asks = options.length > 1;
  return (
    <>
      {asks && <Also says="Which rounds?" />}
      {asks && <Choice name={name} label="Which rounds?" value={value} options={options} onPick={onPick} across={options.length === 2 ? 2 : 1} />}
      {stays && <Note>{stays}</Note>}
      {asks && <Also says={then} />}
    </>
  );
}

export function ScoringEditor({ value, onPick, consequence, which }: { value: string; onPick: (basis: string) => void; consequence: string; which: ReactNode }) {
  const fid = useId();
  return (
    <>
      {which}
      <Choice
        name={`${fid}-wins`}
        label="What wins?"
        value={value}
        options={[
          { value: "net", says: "Net", note: "Handicap strokes come off", standard: true },
          { value: "gross", says: "Gross", note: "No handicap strokes" },
          { value: "both", says: "Gross and net", note: BOTH_NOTE },
        ]}
        onPick={onPick}
        across={3}
      />
      <Consequence says={consequence} />
    </>
  );
}

export function AllowanceEditor({
  pick,
  typed,
  options,
  onPick,
  onType,
  consequence,
  which,
}: {
  pick: string;
  typed: string;
  options: readonly ChoiceOption[];
  onPick: (pick: string) => void;
  onType: (text: string) => void;
  consequence: string;
  which: ReactNode;
}) {
  const fid = useId();
  return (
    <>
      {which}
      <Choice name={`${fid}-share`} label="How much of the handicap counts?" value={pick} options={options} onPick={onPick} across={3} />
      {pick === "other" && (
        <label className="cr-count">
          <span>Percent of the course handicap</span>
          <input className="input" inputMode="numeric" value={typed} onChange={(e) => onType(e.target.value)} />
        </label>
      )}
      <Consequence says={consequence} />
    </>
  );
}

/* ------------------------------------------------------------------ the cut, the draw, carried points, the overall result, the cup */

export function CutEditor({ draft, into, rounds, flights, everyoneIn, onChange }: {
  draft: CutDraft;
  /** "Round 2". */
  into: string;
  /** Every round a cut can be made into; asked first when there are several. */
  rounds: readonly ChoiceOption[];
  flights: number;
  /** The cut as it is being chosen would cut nobody. */
  everyoneIn: boolean;
  onChange: (d: CutDraft) => void;
}) {
  const fid = useId();
  const cuts = draft.how === "count" || draft.how === "percent";
  return (
    <>
      {rounds.length > 1 && <Also says="Which round is it for?" />}
      {rounds.length > 1 && <Choice name={`${fid}-into`} label="Which round?" value={draft.into} options={rounds} onPick={(v) => onChange({ ...draft, into: v })} across={rounds.length === 2 ? 2 : 1} />}
      {rounds.length > 1 && <Also says="Who goes through" />}
      <Choice
        name={`${fid}-who`}
        label={`Who plays ${into}?`}
        value={draft.how}
        options={[
          { value: "everyone", says: "Everyone", standard: true },
          { value: "count", says: "The top players", note: "A number of them" },
          { value: "percent", says: "The top share", note: "A percentage of the field" },
        ]}
        onPick={(v) => onChange({ ...draft, how: v === "count" || v === "percent" ? v : "everyone" })}
        across={3}
      />
      {cuts && (
        <>
          <label className="cr-count">
            <span>{draft.how === "count" ? "How many go through" : "Percent who go through"}</span>
            <input
              className="input"
              inputMode="numeric"
              value={draft.how === "count" ? draft.count : draft.percent}
              onChange={(e) => onChange(draft.how === "count" ? { ...draft, count: e.target.value } : { ...draft, percent: e.target.value })}
            />
          </label>
          {everyoneIn && <Note>That is everybody entered, so nobody misses the cut.</Note>}
          {(flights > 1 || draft.scope === "perFlight") && (
            <>
              <Also says="Counted" />
              <Choice
                name={`${fid}-scope`}
                label="Where is the cut counted?"
                value={draft.scope}
                options={[
                  { value: "overall", says: "Across the field" },
                  { value: "perFlight", says: "In each flight" },
                ]}
                onPick={(scope) => onChange({ ...draft, scope })}
                across={2}
              />
            </>
          )}
          <Also says="A tie for the last place" />
          <Choice
            name={`${fid}-ties`}
            label="How is a tie for the last place settled?"
            value={draft.ties}
            options={[
              { value: "ties", says: CUT_TIE_SAYS.ties, standard: true },
              { value: "playoff", says: CUT_TIE_SAYS.playoff },
              { value: "countback", says: CUT_TIE_SAYS.countback },
            ]}
            onPick={(ties) => onChange({ ...draft, ties })}
            across={1}
          />
        </>
      )}
    </>
  );
}

export interface DrawDraft {
  mode: BracketMode;
  how: "perFlight" | "overall";
  perFlight: number;
  overall: string;
}

export function DrawEditor({ draft, onChange, maySetShape, first, flightCount, fieldSize, overall }: {
  draft: DrawDraft;
  onChange: (d: DrawDraft) => void;
  /** The arrangement is the Organizer's; who goes through is any staff member's. */
  maySetShape: boolean;
  /** No round before it: everybody goes in, so there is nobody to choose. */
  first: boolean;
  flightCount: number;
  fieldSize: number;
  /** `draft.overall` as a figure, 0 while it is none. */
  overall: number;
}) {
  const fid = useId();
  return (
    <>
      {maySetShape && (
        <Choice
          name={`${fid}-mode`}
          label="How is the knockout drawn?"
          value={draft.mode}
          options={BRACKET_MODES.map((m) => ({ value: m.key, says: m.label, note: m.blurb, standard: m.key === newEventDefaults().bracketMode }))}
          onPick={(v) => {
            const mode = BRACKET_MODES.find((m) => m.key === v);
            if (mode) onChange({ ...draft, mode: mode.key });
          }}
          across={1}
        />
      )}
      {first ? (
        <Note>This knockout is the first round, so everyone in the field goes into the draw, seeded in order. Add a round before it to qualify into it instead.</Note>
      ) : (
        <>
          <Also says="Who goes through?" />
          <Choice
            name={`${fid}-how`}
            label="Who goes through?"
            value={draft.how}
            options={[
              ...(flightCount === 1 && draft.how !== "perFlight" ? [] : [{ value: "perFlight", says: "The top of each flight" }]),
              { value: "overall", says: "The top of the field" },
            ]}
            onPick={(v) => onChange({ ...draft, how: v === "overall" ? "overall" : "perFlight" })}
            across={2}
          />
          {draft.how === "perFlight" ? (
            <Choice
              name={`${fid}-top`}
              label="How many from each flight?"
              value={String(draft.perFlight)}
              options={[1, 2, 3].map((n) => ({ value: String(n), says: held(`Top ${n}`) }))}
              onPick={(v) => onChange({ ...draft, perFlight: Number(v) })}
              across={3}
            />
          ) : (
            <label className="cr-count">
              <span>How many go through</span>
              <input className="input" inputMode="numeric" value={draft.overall} onChange={(e) => onChange({ ...draft, overall: e.target.value })} />
            </label>
          )}
          <p className="cr-note">
            <GoThrough mode={draft.how} perFlight={draft.perFlight} overall={overall} flightCount={flightCount} fieldSize={fieldSize} />
          </p>
        </>
      )}
    </>
  );
}


export function CarryEditor({ draft, into, rounds, detail, onChange }: { draft: CarryDraft; into: string; rounds: readonly ChoiceOption[]; detail: string; onChange: (d: CarryDraft) => void }) {
  const fid = useId();
  return (
    <>
      {rounds.length > 1 && <Also says="Into which round?" />}
      {rounds.length > 1 && <Choice name={`${fid}-into`} label="Into which round?" value={draft.into} options={rounds} onPick={(v) => onChange({ ...draft, into: v })} across={rounds.length === 2 ? 2 : 1} />}
      {rounds.length > 1 && <Also says={`Do points carry into ${into}?`} />}
      <Choice
        name={`${fid}-carry`}
        label={`Do points carry into ${into}?`}
        value={draft.how}
        options={[
          { value: "fresh", says: "No", note: `${into} starts fresh`, standard: true },
          { value: "all", says: "Yes, all of them" },
          { value: "part", says: "Yes, a share" },
        ]}
        onPick={(v) => onChange({ ...draft, how: v === "all" || v === "part" ? v : "fresh" })}
        across={3}
      />
      {draft.how === "part" && (
        <label className="cr-count">
          <span>Percent of the points, in fives</span>
          <input className="input" inputMode="numeric" value={draft.percent} onChange={(e) => onChange({ ...draft, percent: e.target.value })} />
        </label>
      )}
      <Note>{detail}</Note>
    </>
  );
}

/** One competition, or a season of separate days. An event that keeps a league table keeps a season. */
export function ResultChoice({ value, mixed, seasonOnly, onPick }: {
  value: string;
  /** The rounds are matches and cards together (`matchesAndCards`): the answer says which of them decides who wins. */
  mixed: boolean;
  seasonOnly: boolean;
  onPick: (v: string) => void;
}) {
  const fid = useId();
  const keys = seasonOnly ? (["season"] as const) : (["competition", "season"] as const);
  return (
    <>
      <Choice
        name={`${fid}-over`}
        label={STANDINGS_OVER_WORDS.heading}
        value={value}
        options={keys.map((k) => ({ value: k, says: STANDINGS_OVER_WORDS[k].label, note: STANDINGS_OVER_WORDS[k].says.slice(STANDINGS_OVER_WORDS[k].label.length + 2).replace(/^./, (c) => c.toUpperCase()) }))}
        onPick={onPick}
        across={1}
      />
      {mixed && <Note>{STANDINGS_OVER_WORDS.matchesAndCards}</Note>}
    </>
  );
}

export function ToWinEditor({ teams, target, holder, onTarget, onHolder }: { teams: readonly { id: string; name: string }[]; target: string; holder: string; onTarget: (v: string) => void; onHolder: (v: string) => void }) {
  const fid = useId();
  return (
    <>
      <label className="cr-label" htmlFor={`${fid}-target`}>
        Points to win
      </label>
      <input id={`${fid}-target`} className="input cr-date" inputMode="decimal" placeholder="More than half" value={target} onChange={(e) => onTarget(e.target.value)} />
      <label className="cr-label" htmlFor={`${fid}-holder`}>
        Holder (keeps it on a tie)
      </label>
      <select id={`${fid}-holder`} className="input" value={holder} onChange={(e) => onHolder(e.target.value)}>
        <option value="">Nobody: a tie is shared</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
    </>
  );
}

/** Every round not yet played, at once. */
export function EveryEditor({ types, draft, note, onChange }: { types: readonly string[]; draft: { format: string; holes: number }; note: string; onChange: (d: { format: string; holes: number }) => void }) {
  const fid = useId();
  return (
    <>
      <FormatSelect id={`${fid}-format`} label="Format" type={types[0] ?? ""} types={types} value={draft.format} current={draft.format} onPick={(format) => onChange({ ...draft, format })} />
      <Holes name={`${fid}-holes`} value={draft.holes} onPick={(holes) => onChange({ ...draft, holes })} />
      <Note>{note}</Note>
    </>
  );
}

/* ------------------------------------------------------------------ add a round */

const KIND_SAYS: Record<Exclude<AddKind, "">, { says: string; note?: string }> = {
  session: { says: "A cup session", note: "Two teams, every match a point" },
  stroke: { says: "Stroke play", note: "18 holes, net" },
  stableford: { says: "Stableford", note: "Points, net" },
  match: { says: "Match play" },
  other: { says: "Another format" },
};

export function AddEditor({ draft, onChange, cup, today, result, focused, plans }: {
  draft: AddDraft;
  onChange: (d: AddDraft) => void;
  cup: boolean;
  today: string;
  /** What the event has answered so far, and the rounds it has. */
  result: StandingsAsk;
  /** Opened by a press on the card, so the keyboard starts here: the line itself has only just been drawn. */
  focused: boolean;
  /** The server refused it, and the plan is the likeliest reason: the way to the plans stands by the refusal. */
  plans: boolean;
}) {
  const fid = useId();
  const box = useRef<HTMLDivElement>(null);
  const { locale } = useFormatting();
  const register = useGolfRegister();
  const kinds = kindsFor(register, cup);
  const many = manyOf(draft);
  const asked = standingsAsked(draft, result);
  useEffect(() => {
    if (focused) box.current?.querySelector<HTMLElement>("input")?.focus();
  }, [focused]);
  const types: StageTypeKey[] = draft.kind === "match" ? ["Bracket Stage", "Round Robin", "Single Match Stage"] : STAGE_TYPE_INFO.map((t) => t.key);
  const matchSays: Partial<Record<StageTypeKey, string>> = { "Bracket Stage": "Knockout", "Round Robin": "Everybody plays everybody", "Single Match Stage": "One match" };
  const last = draft.day && many > 1 ? (roundDates(draft.day, many, draft.every)[many - 1] ?? "") : "";
  return (
    <div ref={box}>
      <Choice
        name={`${fid}-kind`}
        label="What is being played?"
        value={draft.kind}
        options={kinds.filter((k): k is Exclude<AddKind, ""> => k !== "").map((k, i) => ({ value: k, says: KIND_SAYS[k].says, note: KIND_SAYS[k].note, standard: i === 0 }))}
        onPick={(v) => {
          const kind = kinds.find((k) => k === v);
          if (kind) onChange(withKind(draft, kind));
        }}
        across={1}
      />
      {(draft.kind === "match" || draft.kind === "other") && (
        <>
          <Also says={draft.kind === "match" ? "Which matches?" : "How is it played?"} />
          <Choice
            name={`${fid}-type`}
            label={draft.kind === "match" ? "Which matches?" : "How is it played?"}
            value={draft.type}
            options={types.map((t) => ({ value: t, says: (draft.kind === "match" && matchSays[t]) || stageTypeInfo(t).label, note: stageTypeInfo(t).blurb }))}
            onPick={(v) => {
              const type = types.find((t) => t === v);
              if (type) onChange(withType(draft, type));
            }}
            across={1}
          />
        </>
      )}
      {draft.type !== "" && (draft.kind === "other" || draft.kind === "session" || draft.kind === "match") && (
        <FormatSelect id={`${fid}-format`} label="Format" type={draft.type} value={draft.format} onPick={(format) => onChange({ ...draft, format })} />
      )}
      {draft.type !== "" && (
        <>
          <Holes name={`${fid}-holes`} value={draft.holes} onPick={(holes) => onChange({ ...draft, holes })} />
          <Day id={`${fid}-day`} label={draft.more ? "First round played" : "Day"} value={draft.day} today={today} kept="" onChange={(day) => onChange({ ...draft, day })} />
          <Tick checked={draft.more} onPick={(more) => onChange({ ...draft, more })}>
            More than one round
          </Tick>
          {draft.more && (
            <>
              <label className="cr-count">
                <span>How many rounds</span>
                <input className="input" inputMode="numeric" value={draft.many} onChange={(e) => onChange({ ...draft, many: e.target.value })} />
              </label>
              {draft.day && (
                <>
                  <Also says="How often" />
                  <Choice name={`${fid}-every`} label="How often?" value={String(draft.every)} options={INTERVAL_OPTIONS.map((o) => ({ value: String(o.days), says: o.label }))} onPick={(v) => onChange({ ...draft, every: Number(v) })} across={2} />
                  {last && <Note>{`The last one is on ${shortDate(last, locale)}. Any of them can be moved.`}</Note>}
                </>
              )}
              <Note>They all start the same. Change any one of them on its own line.</Note>
            </>
          )}
          {asked.asks && (
            <>
              <Also says={STANDINGS_OVER_WORDS.heading} />
              <ResultChoice value={asked.shown} mixed={asked.mixed} seasonOnly={result.seasonOnly} onPick={(standings) => onChange({ ...draft, standings })} />
            </>
          )}
          <Note>{addRoundConsequence(draft.type)}</Note>
          {plans && (
            <Link className="r-press" href="/organization#plan">
              See plans
            </Link>
          )}
        </>
      )}
    </div>
  );
}
