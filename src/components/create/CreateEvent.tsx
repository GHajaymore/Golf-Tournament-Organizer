"use client";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createEventFromAnswers } from "@/app/actions/tournament";
import { retentionNotice, planFor } from "@/lib/plans";
import { golfTermsFor } from "@/lib/domain/golf-terms";
import { landingAfterCreate } from "@/lib/domain/after-create";
import { isOrgKind, orgProfile, type OrgKind } from "@/lib/domain/org-profile";
import type { Where } from "@/lib/domain/event-where";
import {
  TEES_WORDS,
  WHERE_WORDS,
  createAnswersRefusal,
  createButtonWord,
  createTeesRefusal,
  daysQuestion,
  setupAnswersFor,
  startingDays,
  startingName,
  startingPoint,
  type CreateAnswers,
} from "@/lib/domain/create-answers";
import {
  CREATE_DOCK_LINE,
  ELSE_WORDS,
  NAME_IT,
  NO_FIRST_DAY,
  SEE_PLANS,
  TEES_LEFT_LINE,
  WHAT_OPTIONS,
  chosenCourses,
  createDaysRefusal,
  createNeeds,
  createRows,
  longOptions,
  startingPoints,
  teeFigures,
  whatAnswers,
  type CreateRowId,
  type RowsContext,
  type WhatChoice,
} from "@/lib/domain/create-rows";
import type { CreateContext } from "@/lib/domain/create-context";
import { nextSaturday } from "@/lib/domain/setup-questions";
import { readWhole } from "@/lib/domain/decimal-text";
import { Choice, Tick, type ChoiceOption } from "../room/Choice";
import { Dock, type DockPress } from "../room/Dock";
import { RoomCard, useRoom, type Room, type RowSave } from "../room/RoomCard";
import { SetupRow } from "../room/SetupRow";
import { ClubNameField } from "./ClubNameField";
import { CreateLimitCard } from "./CreateLimitCard";
import { JoinAsks } from "./JoinAsks";
import { NamesakeAsk } from "./NamesakeAsk";
import { RetentionNotice } from "./RetentionNotice";
import Link from "@/components/RoomLink";
import { useKeepingPreview } from "@/lib/use-keeping-preview";

/** The four doors that draw this form, and only they (`one-create-four-doors.test.ts`). It owns no route. */
export type CreateDoor = "gate" | "events" | "new" | "home";

/**
 * THE ONE CREATE, IN THE NEW LOOK (RD-06; behind the `events` switch): one card of four answers, each already answered with its
 * source under it, and one button.
 *
 *   What   one round of stroke play        the standard one-day event
 *   When   the next Saturday                entries close the day before
 *   Where  the club's home course           your home course
 *   Tees   the club's standing set          your standard for this course, or the question
 *
 * The event's name is the card's title, with a Change of its own in the band (`titlePress`). One Change opens that line only;
 * opening another closes it (`RoomCard`). The one filled button is `Dock`'s: it makes the event and lands on Entries (`landingAfterCreate`); while a line is open the dock is that line's Save and Cancel. A club at its plan's
 * limit is told before any box is drawn (`CreateLimitCard`). Where the club may run an event over weeks (`CreateLimit.long`) the card
 * under it makes only what does not count, a knockout or a league (`longOnly`); anywhere else there is no form, so nothing is typed
 * and lost. The server's refusal stays as the second lock.
 *
 * What the four answers store is `createEventFromAnswers`, which goes through `createTournament` like every other new tournament,
 * so the club-first gate, the plan's limits and the one-name rule are one rule each. The rows are READ from the draft that writer
 * stores (`create-rows.ts`), never worked out here.
 *
 * IT IS MOUNTED BY FOUR DOORS (the gate `/choose`, `/tournaments`, `/new`, and Home while nothing is on at the club), each only
 * while `shown.has("events")`; switched off, each door draws its own body without it.
 */
export function CreateEvent({
  door,
  contexts,
  first = false,
  organizationNamed = false,
  clubSteps = [],
  orgKind = "",
  orgCountry = "",
  orgNoun = "",
  asks = [],
}: {
  door: CreateDoor;
  /** One per club the person organizes, the first being the one a new tournament is filed under silently. At least one. */
  contexts: CreateContext[];
  /** Nobody has a tournament yet (the gate for a new club): the form opens with the club-name question if it is one. */
  first?: boolean;
  /** The organization has a name its organizer chose (`organizationWasNamed`): "Who's running this?" is then no question. */
  organizationNamed?: boolean;
  /** The club answers the first tournament still waits on (`orgSetupState().outstanding`); `profile` is answered here. */
  clubSteps?: Array<{ key: string; title: string; href: string }>;
  orgKind?: string;
  orgCountry?: string;
  orgNoun?: string;
  /** Outfits this person has asked to join, and how those asks ended (carried from the server so a reload keeps them). */
  asks?: Array<{ status: string; outfit: string; asked: string }>;
}) {
  const fid = useId();
  const [orgId, setOrgId] = useState(contexts[0]?.organizationId ?? "");
  const ctx = contexts.find((c) => c.organizationId === orgId) ?? contexts[0];
  // Set once React has the page, so a spec (or a fast thumb) never presses a form that is only markup: `data-create-live`.
  const [live, setLive] = useState(false);
  useEffect(() => setLive(true), []);
  // Events and Home have an h1 of their own.
  const level = door === "events" || door === "home" ? 2 : 1;

  return (
    // The address Home's "Create tournament" opens on Events, whichever form is drawn there (`EventSwitcher` gives its own the same one).
    <div id={door === "events" ? "new-tournament" : undefined} className="cr-wrap" data-create-event={door} data-create-live={live ? "true" : "false"} style={{ marginTop: (door === "gate" && first) || door === "home" ? 0 : 18, scrollMarginTop: 80 }}>
      {contexts.length > 1 && (
        <div className="field" style={{ marginBottom: 14 }}>
          <label htmlFor={`${fid}-org`}>Who is this for?</label>
          <select id={`${fid}-org`} className="input" value={orgId} onChange={(e) => setOrgId(e.target.value)}>
            {contexts.map((c) => (
              <option key={c.organizationId} value={c.organizationId}>{c.name}</option>
            ))}
          </select>
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            Its members, its settings and its season. A tournament cannot be moved afterwards.
          </p>
        </div>
      )}
      {ctx.limit && <CreateLimitCard limit={ctx.limit} level={level} />}
      {/* Keyed on the club: another club has another course, another standard and another day, so nothing typed carries over. */}
      {(!ctx.limit || ctx.limit.long) && (
        <CreateForm
          key={`${ctx.organizationId}${ctx.limit ? " at its limit" : ""}`}
          level={ctx.limit ? 2 : level}
          fid={fid}
          ctx={ctx}
          longOnly={Boolean(ctx.limit)}
          casualHere={door === "gate"}
          first={first}
          organizationNamed={organizationNamed}
          clubSteps={clubSteps}
          orgKind={orgKind}
          orgCountry={orgCountry}
          orgNoun={orgNoun}
          asks={asks}
        />
      )}
    </div>
  );
}

/**
 * An editor's own copy of a line's answer, until it is saved. `null` is "not touched": the editor shows the saved answer, and a
 * change elsewhere shows through. The copy is thrown away by Cancel and by Save.
 */
function useDraft<T>(applied: T) {
  const [edit, setEdit] = useState<T | null>(null);
  return {
    draft: edit ?? applied,
    set: (v: T) => setEdit(v),
    reset: () => setEdit(null),
    dirty: edit !== null && JSON.stringify(edit) !== JSON.stringify(applied),
  };
}

/** There is no event yet, and kept tees are for every new one: so it says no more than this. */
const SAVED = "Saved.";
const KEEP: readonly ChoiceOption[] = [
  { value: "event", says: TEES_WORDS.justThisEvent },
  { value: "standard", says: TEES_WORDS.makeStandard },
];

/** The name box. Enter saves the line, as the dock's Save does. It reads the card, so it is drawn inside it. */
function NameBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const room = useRoom();
  const box = useRef<HTMLInputElement>(null);
  // `SetupRow` takes the keyboard to a row that opens, and this one mounts open. The words are selected: typing replaces them.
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
      maxLength={80}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        room.save?.onSave(room);
      }}
    />
  );
}

/** The title's own row: drawn only while its Change is pressed, so the card has four lines and says the name once. */
function NameRow({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const room = useRoom();
  if (room.open !== "name") return null;
  return (
    <SetupRow
      id="name"
      label="Name"
      value={value}
      mark={null}
      dflt={null}
      asks={false}
      question="What is it called?"
      editor={<NameBox value={value} onChange={onChange} />}
      onUseStandard={null}
    />
  );
}

/** The two ways on that are not one of the four answers. The list opens where its link is, and choosing from it answers What. */
function ElseLinks({ fid, template, orgKind, templates, casual, onPick }: { fid: string; template: string; orgKind: string; templates: boolean; casual: boolean; onPick: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (open) list.current?.focus();
  }, [open]);
  const { template: t, casual: c } = ELSE_WORDS;
  if (!templates && !casual) return null;
  const chosen = startingPoint(template);
  return (
    <div className="cr-else">
      {templates && (
        <p>
          {t.before}{" "}
          <button type="button" className="r-press" aria-expanded={open} aria-controls={`${fid}-from`} onClick={() => setOpen(!open)}>
            {t.press}
          </button>
          {t.after}
        </p>
      )}
      {templates && open && (
        <div id={`${fid}-from`}>
          <select ref={list} className="input" aria-label="Start from" value={template} onChange={(e) => onPick(e.target.value)}>
            <option value="" disabled>
              Choose one
            </option>
            {startingPoints(orgKind).map((g) => {
              const options = g.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ));
              return g.label ? <optgroup key={g.label} label={g.label}>{options}</optgroup> : options;
            })}
          </select>
          {chosen && <p className="cr-note" role="status">{chosen.blurb} Every setting stays editable afterwards.</p>}
        </div>
      )}
      {casual && (
        <p>
          {c.before}{" "}
          <Link className="r-press" href={c.href}>
            {c.press}
          </Link>
          {c.after}
        </p>
      )}
    </div>
  );
}

function CreateForm({
  level,
  fid,
  ctx,
  longOnly,
  casualHere,
  first,
  organizationNamed,
  clubSteps,
  orgKind,
  orgCountry,
  orgNoun,
  asks,
}: {
  level: 1 | 2;
  fid: string;
  ctx: CreateContext;
  /** The club is at its plan's limit: only what does not count may be made here, and the first of those is already chosen. */
  longOnly: boolean;
  /** The page this stands on has its own way to a casual round (`/choose`): it is not said again. */
  casualHere: boolean;
  first: boolean;
  organizationNamed: boolean;
  clubSteps: Array<{ key: string; title: string; href: string }>;
  orgKind: string;
  orgCountry: string;
  orgNoun: string;
  asks: Array<{ status: string; outfit: string; asked: string }>;
}) {
  const router = useRouter();
  const keep = useKeepingPreview();
  const { register, home } = ctx;
  const words = golfTermsFor(register);
  const outfit = orgProfile(orgKind, orgCountry, orgNoun);

  // ---- the answers, as they stand (what the rows say and what Create sends)
  const [what, setWhat] = useState<WhatChoice>(longOnly ? "knockout" : "one");
  const [days, setDays] = useState(2);
  // A starting point's key, or "": it stands in for What until one of the four is saved. `what` then says only one day or more.
  const [template, setTemplate] = useState("");
  const [firstDay, setFirstDay] = useState(() => nextSaturday(ctx.today));
  // With no home course the answer is "Decide later": the same nothing stored, said as it is.
  const [where, setWhere] = useState<Where>(home ? "one" : "unset");
  const [courseIds, setCourseIds] = useState<string[]>([]);
  const [typedName, setTypedName] = useState<string | null>(null);
  const [teeId, setTeeId] = useState("");
  const [keepTees, setKeepTees] = useState(true);
  const [later, setLater] = useState(false);

  const [orgName, setOrgName] = useState("");
  const [kindChoice, setKindChoice] = useState<OrgKind>(isOrgKind(orgKind) ? orgKind : "personal");
  const [refusal, setRefusal] = useState("");
  const [refusalAt, setRefusalAt] = useState<CreateRowId | null>(null);
  const [sameName, setSameName] = useState(false);
  const [whereProblem, setWhereProblem] = useState("");
  const [pending, startTransition] = useTransition();

  const clubNameRequired = clubSteps.some((s) => s.key === "profile");
  const elsewhere = clubSteps.filter((s) => s.key !== "profile");
  // Every door asks it where it is owed (one rule): the first tournament of a club whose name nobody chose.
  const asksClubName = (first || clubNameRequired) && !organizationNamed;

  const rctx: RowsContext = { register, today: ctx.today, locale: ctx.locale, home, courses: ctx.courses };
  const chosen = where === "several" ? courseIds.filter((id) => ctx.courses.some((c) => c.id === id)) : [];
  const answersFor = (choice: WhatChoice, count: number, day: string, w: Where, ids: string[], tee: string, name: string | null, from: string): CreateAnswers => {
    const base = whatAnswers(choice, count);
    const answers: CreateAnswers = {
      ...base,
      firstDay: day,
      where: w,
      name: "",
      courseIds: ids,
      ...(from ? { template: from } : {}),
      ...(tee ? { teeId: tee, keepTees } : {}),
    };
    return { ...answers, name: name ?? startingName(answers, register, setupAnswersFor(answers, register, ctx.today).scoring) };
  };
  const answers = answersFor(what, days, firstDay, where, chosen, later ? "" : teeId, typedName, template);
  const rows = createRows(answers, rctx, later);
  const kind = answers.kind;

  // Whether the tees are a question at all is decided by the card and the club's word, never by what was chosen since.
  const needsTees = createRows({ ...answers, teeId: undefined, keepTees: undefined }, rctx, false).tees.mode === "asks";
  const answeredTees = later || Boolean(teeId);

  // ---- each line's editor copy
  const nameEdit = useDraft(answers.name);
  const whatEdit = useDraft({ what, days, template });
  const whenEdit = useDraft({ firstDay, more: what === "more", days });
  const whereEdit = useDraft({ where, courseIds: chosen });
  const teesEdit = useDraft({ teeId: teeId || rows.tees.standardId || "", keep: keepTees && teeId && teeId !== rows.tees.standardId ? "standard" : "event" });

  // The title follows what is being typed or chosen: a name nobody typed is the one that goes with the choice.
  const shownName = nameEdit.dirty ? nameEdit.draft : answersFor(whatEdit.draft.what, whatEdit.draft.days, whenEdit.draft.firstDay || firstDay, where, chosen, "", typedName, whatEdit.draft.template).name;

  const clearWords = () => {
    setRefusal("");
    setRefusalAt(null);
    setSameName(false);
  };

  const refuseTees = (room: Room, says: string) => {
    setRefusal(says);
    setRefusalAt("tees");
    room.openRow("tees");
  };

  const refuseDays = (says: string) => {
    setRefusal(says);
    setRefusalAt("when");
  };

  const submit = (room: Room, confirmedClubName: boolean) => {
    const needs = createNeeds({
      name: answers.name,
      firstDay,
      where,
      chosenCourses: chosenCourses(chosen, ctx.courses).length,
      teesAsked: needsTees && !answeredTees,
      clubNameOwed: asksClubName && clubNameRequired && !orgName.trim(),
      noun: outfit.noun,
    });
    if (needs) {
      setRefusal(needs.says);
      setRefusalAt(needs.row);
      if (needs.row === "club") document.getElementById(`${fid}-org-name`)?.focus();
      else room.openRow(needs.row);
      return;
    }
    // The boundary's own check (`createAnswersRefusal`), said here before anything is sent, in the same words.
    const said = createAnswersRefusal({ kind, firstDay, days: answers.days, where, courseIds: chosen, shape: answers.shape, teeId: answers.teeId, keepTees: answers.keepTees, template: answers.template });
    if (said) {
      setRefusal(said);
      setRefusalAt(null);
      return;
    }
    // A season the plan does not run: said on the When line, where its weeks are chosen.
    const daysRefused = createDaysRefusal(answers, rctx, ctx);
    if (daysRefused) {
      refuseDays(daysRefused);
      room.openRow("when");
      return;
    }
    // And its second half, asked of the course's own card: a set it cannot store is said on the Tees line.
    const teesRefused = createTeesRefusal(answers, home);
    if (teesRefused) {
      refuseTees(room, teesRefused);
      return;
    }
    clearWords();
    startTransition(async () => {
      const res = await createEventFromAnswers({
        // The answers only: the server builds the questionnaire's answers in the club's own day and golf.
        create: { kind, firstDay, days: answers.days, where, courseIds: chosen, name: answers.name, shape: answers.shape, teeId: answers.teeId, keepTees: answers.keepTees, template: answers.template },
        orgName,
        orgKind: orgName.trim() ? kindChoice : undefined,
        organizationId: ctx.organizationId || undefined,
        confirmedClubName,
      });
      if (res?.ok) {
        router.push(keep(landingAfterCreate("created")));
        return;
      }
      // The card changed under this page: the line opens on its reason, the sets are read again, every other answer is kept.
      if (res?.at === "tees") {
        refuseTees(room, res.error ?? "Choose the tees.");
        router.refresh();
        return;
      }
      setRefusal(res?.error ?? "That could not be created.");
      if (res?.clubExists) setSameName(true);
      // The outfit may have just been named on the way to a refusal: refresh so the screen shows the setup it now waits on.
      else if (orgName.trim()) router.refresh();
    });
  };

  // ---- what each line saves, and what the dock does while it is open
  const problemFor = (row: CreateRowId, own: string | null = null) => (refusalAt === row ? refusal : own) || null;
  // Only "Create …" makes the event, so a line's own Save names what it saves.
  const saves: Record<string, RowSave> = {
    name: {
      label: "Save name",
      dirty: nameEdit.dirty,
      problem: problemFor("name"),
      onSave: (room) => {
        if (!nameEdit.draft.trim()) {
          setRefusal(NAME_IT);
          setRefusalAt("name");
          return;
        }
        // Saved as it stood, the app's own name stays the app's: it still follows a change of What.
        if (nameEdit.dirty) setTypedName(nameEdit.draft);
        nameEdit.reset();
        clearWords();
        room.saved(SAVED);
      },
      onCancel: () => {
        nameEdit.reset();
        if (refusalAt === "name") clearWords();
      },
    },
    what: {
      label: "Save choice",
      dirty: whatEdit.dirty,
      problem: problemFor("what"),
      onSave: (room) => {
        const d = whatEdit.draft;
        setWhat(d.what);
        setDays(d.days);
        setTemplate(d.template);
        nameEdit.reset();
        whatEdit.reset();
        whenEdit.reset();
        clearWords();
        room.saved(SAVED);
      },
      onCancel: whatEdit.reset,
    },
    when: {
      label: "Save date",
      dirty: whenEdit.dirty,
      problem: problemFor("when"),
      // The one other reason a day is refused is the plan's: a season of weeks on a plan that runs none.
      wayOut: refusalAt === "when" && refusal !== NO_FIRST_DAY ? SEE_PLANS : null,
      onSave: (room) => {
        const d = whenEdit.draft;
        if (!d.firstDay) {
          refuseDays(NO_FIRST_DAY);
          return;
        }
        const then: WhatChoice = what === "one" || what === "more" ? (d.more ? "more" : "one") : what;
        const daysRefused = createDaysRefusal(answersFor(then, d.days, d.firstDay, where, chosen, "", typedName, template), rctx, ctx);
        if (daysRefused) {
          refuseDays(daysRefused);
          return;
        }
        setFirstDay(d.firstDay);
        setDays(d.days);
        setWhat(then);
        nameEdit.reset();
        whenEdit.reset();
        whatEdit.reset();
        clearWords();
        room.saved(SAVED);
      },
      onCancel: () => {
        whenEdit.reset();
        if (refusalAt === "when") clearWords();
      },
    },
    where: {
      label: "Save course",
      dirty: whereEdit.dirty,
      problem: problemFor("where", whereProblem),
      onSave: (room) => {
        const d = whereEdit.draft;
        if (d.where === "several" && d.courseIds.length < 2) {
          setWhereProblem("Choose two or more of the club's courses.");
          return;
        }
        setWhere(d.where);
        setCourseIds(d.courseIds);
        // A course that is not the home one has no standing tees to read: what was chosen for the home course is let go.
        if (d.where !== "one") {
          setTeeId("");
          setLater(false);
        }
        setWhereProblem("");
        whereEdit.reset();
        clearWords();
        room.saved(SAVED);
      },
      onCancel: () => {
        whereEdit.reset();
        setWhereProblem("");
      },
    },
  };
  // Where the tees are a question, choosing answers it at once: the dock keeps the create, and a Save beside it would hide it.
  if (!needsTees && rows.tees.mode === "set" && rows.tees.choices.length > 1) {
    saves.tees = {
      label: "Save tees",
      dirty: teesEdit.dirty,
      problem: problemFor("tees"),
      onSave: (room) => {
        const d = teesEdit.draft;
        const standard = rows.tees.standardId;
        setTeeId(d.teeId === standard ? "" : d.teeId);
        setKeepTees(d.teeId !== standard && d.keep === "standard");
        teesEdit.reset();
        clearWords();
        room.saved(SAVED);
      },
      onCancel: teesEdit.reset,
    };
  }

  // ---- the editors
  const whatEditor = (
    <Choice
      name={`${fid}-what`}
      label="What are you running?"
      value={whatEdit.draft.template ? "" : whatEdit.draft.what}
      options={longOnly ? longOptions(answers, rctx) : WHAT_OPTIONS}
      onPick={(v) => {
        const choice = v as WhatChoice;
        const count = choice === "league" ? daysQuestion("league").fallback : choice === "more" ? 2 : whatEdit.draft.days;
        whatEdit.set({ what: choice, days: count, template: "" });
      }}
      across={1}
    />
  );

  const wd = whenEdit.draft;
  const from = startingPoint(template);
  // One round of a starting point is played on one day.
  const mayBeDays = (what === "one" || what === "more") && (!from || from.rounds.length > 1);
  const manyDays = wd.more || what === "league";
  const dq = daysQuestion(what === "league" ? "league" : "tournament");
  const whenEditor = (
    <>
      <label htmlFor={`${fid}-first`} className="cr-label">{what === "league" ? "First week" : "First day"}</label>
      <input
        id={`${fid}-first`}
        className="input cr-date"
        type="date"
        min={ctx.today}
        value={wd.firstDay}
        aria-label={what === "league" ? "First week" : "First day"}
        onChange={(e) => whenEdit.set({ ...wd, firstDay: e.target.value })}
      />
      {mayBeDays && (
        <Tick checked={wd.more} onPick={(on) => whenEdit.set({ ...wd, more: on, days: Math.max(dq.min, wd.days) })}>
          More than one day
        </Tick>
      )}
      {manyDays && what !== "knockout" && (
        <div className="cr-count">
          <label htmlFor={`${fid}-count`}>{dq.label}</label>
          <input
            id={`${fid}-count`}
            className="input"
            type="number"
            min={dq.min}
            max={dq.max}
            value={Math.min(dq.max, Math.max(dq.min, wd.days))}
            onChange={(e) => {
              // A blank or a typo keeps the usual number; the bounds are held here and again at the boundary.
              const typed = readWhole(e.target.value);
              whenEdit.set({ ...wd, days: typed.kind === "number" ? typed.value : dq.fallback });
            }}
          />
        </div>
      )}
    </>
  );

  const wh = whereEdit.draft;
  const whereOptions: ChoiceOption[] = [
    ...(home ? [{ value: "one", says: home.name, note: "Your home course", standard: true }] : []),
    ...(ctx.courses.length >= 2 ? [{ value: "several", says: WHERE_WORDS.several }] : []),
    { value: "open", says: WHERE_WORDS.open },
    { value: "unset", says: WHERE_WORDS.unset, standard: !home, quiet: Boolean(home) },
  ];
  const whereEditor = (
    <>
      <Choice name={`${fid}-where`} label="Where is it played?" value={wh.where} options={whereOptions} onPick={(v) => { setWhereProblem(""); whereEdit.set({ ...wh, where: v as Where }); }} across={1} />
      {wh.where === "several" && (
        <fieldset className="cr-courses">
          <legend>Which courses?</legend>
          {ctx.courses.map((c) => (
            <Tick
              key={c.id}
              checked={wh.courseIds.includes(c.id)}
              onPick={(on) => {
                setWhereProblem("");
                whereEdit.set({ ...wh, courseIds: on ? [...wh.courseIds, c.id] : wh.courseIds.filter((x) => x !== c.id) });
              }}
            >
              {c.name}
            </Tick>
          ))}
        </fieldset>
      )}
      {/* One other course is not offered here: this create links the home course alone, and an answer it would drop is never offered. */}
      {home && ctx.courses.length >= 2 && <p className="cr-note">Playing another of your courses? Choose Decide later, then pick it on Event details.</p>}
    </>
  );

  const tf = rows.tees;
  const teeOptions = (standard: string | null): ChoiceOption[] => tf.choices.map((t) => ({ value: t.id, says: t.name, note: teeFigures(t), standard: t.id === standard }));
  const pickTee = (v: string) => {
    if (refusalAt === "tees") clearWords();
    if (v === "later") {
      setLater(true);
      setTeeId("");
      setKeepTees(false);
      return;
    }
    // The first set chosen from nothing is offered as the course's standard, ticked: the club can say it once.
    if (!teeId) setKeepTees(true);
    setLater(false);
    setTeeId(v);
  };
  const teesEditor =
    // A question stays one once it is answered: the sets, and whether they are the course's standard, until it is closed.
    needsTees || tf.mode === "asks" ? (
      <>
        <Choice
          name={`${fid}-tees`}
          label={tf.question}
          value={later ? "later" : teeId}
          options={[...teeOptions(null), { value: "later", says: "Decide later", quiet: true }]}
          onPick={pickTee}
          across={3}
        />
        {tf.women && <p className="cr-women">{tf.women}</p>}
        {tf.chosenId && home && (
          <Tick checked={keepTees} onPick={setKeepTees}>
            {TEES_WORDS.everyEvent(home.name)}
          </Tick>
        )}
      </>
    ) : tf.mode === "set" && tf.choices.length > 1 ? (
      <>
        <Choice
          name={`${fid}-tees`}
          label={tf.question}
          value={teesEdit.draft.teeId}
          options={teeOptions(tf.standardId)}
          onPick={(v) => teesEdit.set({ ...teesEdit.draft, teeId: v })}
          across={3}
        />
        {tf.women && <p className="cr-women">{tf.women}</p>}
        {tf.standardId && teesEdit.draft.teeId !== tf.standardId && (
          <Choice name={`${fid}-keep`} label="For this event, or every new one" value={teesEdit.draft.keep} options={KEEP} onPick={(v) => teesEdit.set({ ...teesEdit.draft, keep: v })} across={2} />
        )}
      </>
    ) : null;

  // ---- the one button
  const noun = outfit.noun;
  const waitsOnSetUp = elsewhere.length > 0;
  const press: DockPress = {
    label: sameName ? `Create a separate ${noun} anyway` : createButtonWord(kind, register),
    busy: pending ? "Creating…" : null,
    onPress: (room) => submit(room, sameName),
    // A question ("that outfit is already here") is asked in its own place; only a refusal is the dock's.
    // A line that has its own Save says it there (`saves`); every other refusal is said over this button.
    problem: sameName || refusalAt === "name" || refusalAt === "what" || refusalAt === "when" || refusalAt === "where" ? null : refusal || null,
    refused: waitsOnSetUp
      ? {
          reason: `Set up your ${noun} first. It is answered once, and every tournament you run is built on it: ${elsewhere.map((s) => s.title).join(", ")}.`,
          wayOut: { says: elsewhere[0].title, href: elsewhere[0].href },
        }
      : null,
  };
  const line = { says: needsTees && !answeredTees ? TEES_LEFT_LINE : CREATE_DOCK_LINE };

  const retention = retentionNotice(ctx.plan, ctx.termsApply);
  const planName = planFor(ctx.plan).name;
  const row = (id: "what" | "when" | "where", question: string, label: string, editor: ReactNode, onUseStandard: ((room: Room) => void) | null) => {
    // At the limit the standard one-day event is not on offer, so What is not a change from it and has no way back to it.
    const face = id === "what" && longOnly ? { ...rows[id], dflt: null } : rows[id];
    return (
      <SetupRow
        id={id}
        label={label}
        value={face.value}
        answer={face.answer}
        detail={face.detail}
        mark={null}
        dflt={face.dflt}
        asks={false}
        question={question}
        editor={editor}
        {...(onUseStandard ? { onUseStandard, standardSays: face.standardSays } : { onUseStandard: null })}
      />
    );
  };
  const backToStandard = (apply: () => void) => (room: Room) => {
    apply();
    room.saved(SAVED);
  };

  return (
    <RoomCard
      kicker="New event"
      title={shownName.trim() || "New event"}
      level={level}
      titlePress={{ row: "name", says: "Change the name" }}
      state={null}
      saves={saves}
      arriveOpen={needsTees ? { row: "tees", focus: false } : null}
      dock={<Dock line={line} press={press} />}
    >
      <NameRow value={nameEdit.draft} onChange={nameEdit.set} />
      {row("what", "What are you running?", "What", whatEditor, longOnly ? null : backToStandard(() => { setWhat("one"); setDays(2); setTemplate(""); nameEdit.reset(); whatEdit.reset(); whenEdit.reset(); }))}
      {row("when", "When is it?", "When", whenEditor, null)}
      {row("where", "Where is it played?", "Where", whereEditor, backToStandard(() => { setWhere(home ? "one" : "unset"); setCourseIds([]); whereEdit.reset(); }))}
      <SetupRow
        id="tees"
        label="Tees"
        value={tf.value}
        answer={tf.answer || undefined}
        detail={tf.detail}
        mark={null}
        dflt={tf.dflt}
        asks={needsTees || tf.mode === "asks"}
        question={tf.question}
        editor={teesEditor}
        // "Add tees" and "Add course" are places to go, not a Change: there is none to choose from here.
        press={tf.press ?? undefined}
        {...(tf.standardId && !needsTees
          ? {
              onUseStandard: backToStandard(() => {
                setTeeId("");
                setKeepTees(false);
                teesEdit.reset();
              }),
              standardSays: tf.standardSays,
            }
          : { onUseStandard: null })}
      />
      <ElseLinks
        fid={fid}
        template={template}
        orgKind={orgKind}
        // At the plan's limit only a knockout or a league may be made, and both are among the four.
        templates={!longOnly}
        casual={!casualHere}
        onPick={(key) => {
          const t = startingPoint(key);
          if (!t) return;
          const count = startingDays(t);
          setTemplate(key);
          setWhat(count > 1 ? "more" : "one");
          setDays(Math.max(2, count));
          for (const edit of [nameEdit, whatEdit, whenEdit]) edit.reset();
          clearWords();
        }}
      />
      <RetentionNotice retention={retention} planName={planName} />
      {(asksClubName || asks.length > 0 || sameName) && (
        <div className="cr-extra">
          {asksClubName && (
            <ClubNameField
              fid={fid}
              clubNameRequired={clubNameRequired}
              golfGroup={words.golfGroup}
              settingsLabel={outfit.settingsLabel}
              orgName={orgName}
              onOrgName={(v) => {
                setOrgName(v);
                setSameName(false);
                if (refusalAt === "club") clearWords();
              }}
              kindChoice={kindChoice}
              onKindChoice={setKindChoice}
              orgCountry={orgCountry}
              orgNoun={orgNoun}
            />
          )}
          <JoinAsks asks={asks} />
          {sameName && (
            <>
              <p className="cr-ask" role="status" data-create-refusal>
                {refusal}
              </p>
              <NamesakeAsk fid={fid} orgName={orgName} pending={pending} startTransition={startTransition} />
            </>
          )}
        </div>
      )}
    </RoomCard>
  );
}
