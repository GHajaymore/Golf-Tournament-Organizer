"use client";
import { useEffect, useId, useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { createEventFromAnswers } from "@/app/actions/tournament";
import { retentionNotice, planFor } from "@/lib/plans";
import { golfTermsFor } from "@/lib/domain/golf-terms";
import { landingAfterCreate } from "@/lib/domain/after-create";
import { isOrgKind, orgProfile, type OrgKind } from "@/lib/domain/org-profile";
import type { Where } from "@/lib/domain/event-where";
import type { PlayKind } from "@/lib/domain/play-kind";
import {
  WHERE_STORED_AT_CREATE,
  createAnswersRefusal,
  WHERE_WORDS,
  createButtonWord,
  createKinds,
  daysQuestion,
  oneCourseFace,
  setForYou,
  setupAnswersFor,
  startingName,
} from "@/lib/domain/create-answers";
import type { CreateContext } from "@/lib/domain/create-context";
import { nextSaturday } from "@/lib/domain/setup-questions";
import { readWhole } from "@/lib/domain/decimal-text";
import { Icon } from "../Icon";
import { ClubNameField } from "./ClubNameField";
import { JoinAsks } from "./JoinAsks";
import { NamesakeAsk } from "./NamesakeAsk";
import { RetentionNotice } from "./RetentionNotice";
import { useKeepingPreview } from "@/lib/use-keeping-preview";

/** The three doors that draw this form, and only they (`one-create-three-doors.test.ts`). It owns no route. */
export type CreateDoor = "gate" | "events" | "new";

/**
 * THE ONE CREATE (R5, behind the `events` switch): three questions, each already answered, then one button.
 *
 *   1. What are you running?   the kind words for the club's country
 *   2. When is it?             the first day; "More than one day" opens the count
 *   3. Where is it played?     one course, already chosen; "More" gives the other answers
 *
 * The name is pre-filled and the button says what it makes ("Create tournament"). What the three questions do not ask
 * is the questionnaire's usual choice, and the screen SAYS so ("Set for you: …"), printed from the same draft the
 * writer stores. "Decide later" is offered here and nowhere else: on Event the same state reads "Required before launch".
 *
 * IT IS MOUNTED BY THREE DOORS (the gate `/choose`, `/tournaments`, `/new`), each only while `shown.has("events")`;
 * switched off, each door draws today's body, byte for byte. After a create it lands where it always has (Entries,
 * with Open entries: `landingAfterCreate`). One writer: `createEventFromAnswers`, which goes through `createTournament`
 * like every other new tournament, so the club-first gate, the plan's limits and the one-name rule are one rule each.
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
  whereAnswers = WHERE_STORED_AT_CREATE,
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
  /** The Where answers offered; more than one makes "More" appear. Tests pass a longer list; the screen passes none. */
  whereAnswers?: readonly Where[];
}) {
  const fid = useId();
  const router = useRouter();

  const keep = useKeepingPreview();
  const [orgId, setOrgId] = useState(contexts[0]?.organizationId ?? "");
  const ctx = contexts.find((c) => c.organizationId === orgId) ?? contexts[0];
  const register = ctx.register;
  const words = golfTermsFor(register);
  const outfit = orgProfile(orgKind, orgCountry, orgNoun);

  const [kind, setKind] = useState<PlayKind>("tournament");
  const [firstDay, setFirstDay] = useState(() => nextSaturday(ctx.today));
  const [more, setMore] = useState(false);
  const [days, setDays] = useState(2);
  const [where, setWhere] = useState<Where>(whereAnswers[0] ?? "one");
  const [moreWhere, setMoreWhere] = useState(false);
  const [courseIds, setCourseIds] = useState<string[]>([]);
  const [nameTouched, setNameTouched] = useState(false);
  const [typedName, setTypedName] = useState("");
  const [orgName, setOrgName] = useState("");
  const [kindChoice, setKindChoice] = useState<OrgKind>(isOrgKind(orgKind) ? orgKind : "personal");
  const [refusal, setRefusal] = useState("");
  const [sameName, setSameName] = useState(false);
  const [pending, startTransition] = useTransition();
  // Set once React has the page, so a spec (or a fast thumb) never presses a form that is only markup: `data-create-live`.
  const [live, setLive] = useState(false);
  useEffect(() => setLive(true), []);

  const clubNameRequired = clubSteps.some((s) => s.key === "profile");
  const elsewhere = clubSteps.filter((s) => s.key !== "profile");
  // Every door asks it where it is owed (one rule): the first tournament of a club whose name nobody chose.
  const asksClubName = (first || clubNameRequired) && !organizationNamed;

  const league = kind === "league";
  const many = league || more;
  // "Two or more courses" needs two courses of this club to choose from.
  const answers_ = whereAnswers.filter((w) => w !== "several" || ctx.courses.length >= 2);
  const q = daysQuestion(kind);
  const count = many ? Math.min(q.max, Math.max(q.min, days)) : 1;
  const chosen = where === "several" ? courseIds.filter((id) => ctx.courses.some((c) => c.id === id)) : [];
  const answers = { kind, firstDay, days: count, where, name: "", courseIds: chosen };
  const basis = setupAnswersFor(answers, register, ctx.today);
  const name = nameTouched ? typedName : startingName(answers, register, basis.scoring);
  const lines = firstDay ? setForYou({ ...answers, name }, register, ctx.today, ctx.home, ctx.locale) : [];

  const retention = retentionNotice(ctx.plan, ctx.termsApply);
  const planName = planFor(ctx.plan).name;

  const waiting =
    !name.trim() || !firstDay || (asksClubName && clubNameRequired && !orgName.trim()) || (where === "several" && chosen.length < 2);
  const disabled = pending || waiting || elsewhere.length > 0;

  const submit = (confirmedClubName: boolean) => {
    if (waiting) return;
    // The boundary's own check (`createAnswersRefusal`), said here before anything is sent, in the same words.
    const said = createAnswersRefusal({ kind, firstDay, days: count, where, courseIds: chosen });
    if (said) {
      setRefusal(said);
      return;
    }
    setRefusal("");
    startTransition(async () => {
      const res = await createEventFromAnswers({
        // The three answers only: the server builds the questionnaire's answers in the club's own day and golf.
        create: { kind, firstDay, days: count, where, courseIds: chosen, name },
        orgName,
        orgKind: orgName.trim() ? kindChoice : undefined,
        organizationId: ctx.organizationId || undefined,
        confirmedClubName,
      });
      if (res?.ok) {
        router.push(keep(landingAfterCreate("created")));
        return;
      }
      setRefusal(res?.error ?? "That could not be created.");
      if (res?.clubExists) setSameName(true);
      // The outfit may have just been named on the way to a refusal: refresh so the screen shows the setup it now waits on.
      else if (orgName.trim()) router.refresh();
    });
  };

  const choice = (active: boolean): CSSProperties => ({
    textAlign: "left",
    padding: "8px 12px",
    borderRadius: 10,
    cursor: "pointer",
    color: "var(--color-text)",
    background: active ? "color-mix(in srgb, var(--color-accent) 14%, transparent)" : "var(--color-bg)",
    border: `1px solid ${active ? "var(--color-accent)" : "var(--color-divider)"}`,
    fontSize: 14,
    minWidth: 0,
  });
  const questionStyle = { fontSize: 15, fontWeight: 600 } as const;

  return (
    <div className="card elev-sm" data-create-event={door} data-create-live={live ? "true" : "false"} style={{ gap: 14, marginTop: door === "gate" && first ? 0 : 18 }}>
      <div>
        <span className="card-title" style={{ fontSize: 15 }}>
          {first ? "Organizing an event?" : "Start an event"}
        </span>
        <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0" }}>
          Three questions, each already answered. Everything else is set for you and stays editable.
        </p>
      </div>

      {contexts.length > 1 && (
        <div className="field">
          <label htmlFor={`${fid}-org`}>Who is this for?</label>
          <select
            id={`${fid}-org`}
            className="input"
            value={orgId}
            onChange={(e) => {
              setOrgId(e.target.value);
              setSameName(false);
              setRefusal("");
            }}
          >
            {contexts.map((c) => (
              <option key={c.organizationId} value={c.organizationId}>{c.name}</option>
            ))}
          </select>
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            Its members, its settings and its season. A tournament cannot be moved afterwards.
          </p>
        </div>
      )}

      {/* 1 ── what */}
      <div className="field">
        <label id={`${fid}-kind`} style={questionStyle}>What are you running?</label>
        <div role="group" aria-labelledby={`${fid}-kind`} style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
          {createKinds(register).map((k) => (
            <button
              key={k.key}
              type="button"
              aria-pressed={k.key === kind}
              onClick={() => {
                setKind(k.key);
                setRefusal("");
                setSameName(false);
              }}
              style={choice(k.key === kind)}
            >
              {k.label}
            </button>
          ))}
        </div>
      </div>

      {/* 2 ── when */}
      <div className="field">
        <label htmlFor={`${fid}-first`} style={questionStyle}>When is it?</label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", marginTop: 6 }}>
          <input
            id={`${fid}-first`}
            className="input"
            type="date"
            min={ctx.today}
            value={firstDay}
            aria-label={league ? "First week" : "First day"}
            onChange={(e) => {
              setFirstDay(e.target.value);
              setRefusal("");
            }}
            style={{ maxWidth: 220 }}
          />
          {!league && (
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14 }}>
              <input type="checkbox" checked={more} onChange={(e) => setMore(e.target.checked)} />
              More than one day
            </label>
          )}
        </div>
        {many && (
          <div style={{ marginTop: 10 }}>
            <label htmlFor={`${fid}-count`} style={{ fontSize: 14, fontWeight: 600 }}>{q.label}</label>
            <input
              id={`${fid}-count`}
              className="input"
              type="number"
              min={q.min}
              max={q.max}
              value={count}
              onChange={(e) => {
                // A blank or a typo keeps the usual number; the bounds are held below and again at the boundary.
                const typed = readWhole(e.target.value);
                setDays(typed.kind === "number" ? typed.value : q.fallback);
              }}
              style={{ maxWidth: 120, marginLeft: 8 }}
            />
          </div>
        )}
        {firstDay === nextSaturday(ctx.today) && (
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            The next Saturday is chosen for you, as most events are played on one.
          </p>
        )}
      </div>

      {/* 3 ── where */}
      <div className="field">
        <span id={`${fid}-where`} style={questionStyle}>Where is it played?</span>
        <div role="group" aria-labelledby={`${fid}-where`} style={{ display: "grid", gap: 8, marginTop: 6 }}>
          {!moreWhere || answers_.length < 2 ? (
            <div style={choice(true)} data-where={where}>
              <b>{WHERE_WORDS[where]}</b>
              {where === "one" ? ` · ${oneCourseFace(ctx.home)}` : ""}
            </div>
          ) : (
            answers_.map((w) => (
              <button key={w} type="button" aria-pressed={w === where} onClick={() => setWhere(w)} style={choice(w === where)}>
                {WHERE_WORDS[w]}
                {w === "one" ? ` · ${oneCourseFace(ctx.home)}` : ""}
              </button>
            ))
          )}
          {where === "several" && (
            <fieldset style={{ border: "none", padding: 0, margin: 0, display: "grid", gap: 6 }}>
              <legend style={{ fontSize: 13, marginBottom: 4 }}>Which courses?</legend>
              {ctx.courses.map((c) => (
                <label key={c.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14 }}>
                  <input
                    type="checkbox"
                    checked={courseIds.includes(c.id)}
                    onChange={(e) => setCourseIds((ids) => (e.target.checked ? [...ids, c.id] : ids.filter((x) => x !== c.id)))}
                  />
                  {c.name}
                </label>
              ))}
            </fieldset>
          )}
          {answers_.length > 1 && (
            <button
              type="button"
              className="btn btn-secondary"
              aria-expanded={moreWhere}
              style={{ alignSelf: "flex-start", fontSize: 13, padding: "3px 10px" }}
              onClick={() => setMoreWhere((v) => !v)}
            >
              More
            </button>
          )}
        </div>
        {!ctx.home && where === "one" && (
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            No home course yet. Nothing to do now: the course is added on Event, and it reads &ldquo;Required before publishing&rdquo; until it is.
          </p>
        )}
      </div>

      <div className="field">
        <label htmlFor={`${fid}-name`} style={{ fontSize: 14, fontWeight: 600 }}>Name</label>
        <input
          id={`${fid}-name`}
          className="input"
          value={name}
          maxLength={80}
          onChange={(e) => {
            setNameTouched(true);
            setTypedName(e.target.value);
            setRefusal("");
            setSameName(false);
          }}
          onKeyDown={(e) => e.key === "Enter" && !disabled && submit(sameName)}
        />
      </div>

      {asksClubName && (
        <ClubNameField
          fid={fid}
          clubNameRequired={clubNameRequired}
          golfGroup={words.golfGroup}
          settingsLabel={outfit.settingsLabel}
          orgName={orgName}
          onOrgName={setOrgName}
          kindChoice={kindChoice}
          onKindChoice={setKindChoice}
          orgCountry={orgCountry}
          orgNoun={orgNoun}
        />
      )}

      <RetentionNotice retention={retention} planName={planName} />

      {lines.length > 0 && (
        <div style={{ fontSize: 13 }} data-set-for-you>
          <b>Set for you:</b>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}

      <JoinAsks asks={asks} />
      {sameName && <NamesakeAsk fid={fid} orgName={orgName} pending={pending} startTransition={startTransition} />}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-primary" disabled={disabled} onClick={() => submit(sameName)}>
          {pending ? "Creating…" : sameName ? `Create a separate ${outfit.noun} anyway` : createButtonWord(kind, register)}{" "}
          <Icon name="arrow-right" />
        </button>
      </div>
      {/* A refusal is said where the press was, as a status when it is a question ("that outfit is already here") and an
          alert when it is a refusal. Not asked of the page: it has its own element and text. */}
      {refusal && (
        <p className="form-error" role={sameName ? "status" : "alert"} data-create-refusal style={{ margin: 0 }}>
          {refusal}
        </p>
      )}
      {!pending && waiting && elsewhere.length === 0 && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {!name.trim()
            ? "Give it a name."
            : !firstDay
              ? "Choose the first day."
              : where === "several" && chosen.length < 2
                ? "Choose two or more of the club's courses."
                : `Name your ${outfit.noun} above: it is set once, for every tournament you will ever run.`}
        </p>
      )}
      {!pending && elsewhere.length > 0 && (
        <div style={{ fontSize: 13, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <Icon name="warning-circle" style={{ color: "var(--color-accent-200)" }} />
          <span className="text-muted">
            Set up your {outfit.noun} first. It is answered once, and every tournament you run is built on it:
          </span>
          {elsewhere.map((s) => (
            <a key={s.key} className="btn btn-secondary" style={{ fontSize: 13, padding: "3px 10px" }} href={s.href}>
              {s.title}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
