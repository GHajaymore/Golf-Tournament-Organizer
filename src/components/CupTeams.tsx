"use client";
import { useState } from "react";
import { createCupTeams, renameCupTeam, setCupPlayerTeam } from "@/app/actions/cup";
import { setFlightCaptain } from "@/app/actions/attendance";
import { useAction } from "./useAction";
import { useSecondTap } from "./useSecondTap";
import { indexLabel } from "@/lib/domain/handicap-label";
import { TEAM_NAME_MAX } from "@/lib/domain/typed-limits";
import { bringIntoView } from "@/lib/bring-into-view";
import { ScopeLockMark } from "./ScopeLockBanner";
import { SaveState, useSaveStatus } from "./SaveState";

interface Person {
  id: string;
  name: string;
  handicap: number;
  /** ghin | manual | none — `indexLabel` says "no index" rather than a scratch 0. */
  handicapSource?: string | null;
  handicapType?: string | null;
}
interface Team {
  id: string;
  name: string;
  captainId: string;
  players: Person[];
}

/**
 * MAKE THE TWO TEAMS — the first thing a cup needs, offered where the cup is
 * run (2026-10-06). It used to be "set up exactly two flights on Flights, with
 * the Manual rule": a screen about formation rules and flight sizes, for an
 * organizer who wanted to type two names.
 */
export function CreateCupTeams({ locked }: { locked: boolean }) {
  const { pending, error, run } = useAction();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  return (
    <form
      className="card elev-sm"
      aria-label="Make the two teams"
      style={{ display: "grid", gap: 12, maxWidth: "62ch" }}
      onSubmit={(e) => {
        e.preventDefault();
        run(() => createCupTeams(a, b));
      }}
    >
      <span className="card-title" style={{ fontSize: 16 }}>Your two teams</span>
      <p className="text-muted" style={{ margin: 0, fontSize: 14 }}>
        Name them, then put each player on one. The captains pick the pairs for each session after that.
      </p>
      {error && (
        <p role="alert" className="form-error" style={{ margin: 0 }} ref={bringIntoView}>
          {error}
        </p>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 }}>
        <div className="field">
          <label htmlFor="cup-team-a">First team</label>
          <input id="cup-team-a" className="input" value={a} maxLength={TEAM_NAME_MAX} placeholder="e.g. Blues" onChange={(e) => setA(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="cup-team-b">Second team</label>
          <input id="cup-team-b" className="input" value={b} maxLength={TEAM_NAME_MAX} placeholder="e.g. Whites" onChange={(e) => setB(e.target.value)} />
        </div>
      </div>
      <div>
        <button type="submit" className="btn btn-primary" disabled={pending || locked || !a.trim() || !b.trim()}>
          Make the teams
        </button>
        {locked && <ScopeLockMark />}
      </div>
    </form>
  );
}

/**
 * WHO IS ON WHICH TEAM, and who captains it. A player in a lineup stays where
 * they are until that match is removed — moving them would leave a match whose
 * side is on the wrong team.
 */
export function CupTeams({ teams, unplaced, inLineup, locked }: { teams: [Team, Team]; unplaced: Person[]; inLineup: string[]; locked: boolean }) {
  const busy = new Set(inLineup);
  return (
    <section aria-labelledby="cup-teams" style={{ marginTop: 8, marginBottom: 16 }}>
      <h2 id="cup-teams" className="card-title" style={{ fontSize: 18, margin: "0 0 10px" }}>
        Teams
      </h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
        {teams.map((t) => (
          <TeamCard key={t.id} team={t} unplaced={unplaced} busy={busy} locked={locked} />
        ))}
      </div>
      <p className="text-muted" style={{ margin: "10px 0 0", fontSize: 14 }}>
        {unplaced.length === 0
          ? "Everybody entered is on a team."
          : `Not on a team yet: ${unplaced.map((p) => p.name).join(", ")}.`}
      </p>
    </section>
  );
}

/**
 * Its own action state, so a refusal is said ON THE CARD that was pressed
 * (2026-10-20). It was one line above both cards: on a phone the second
 * team's "Save name" sits a screen below it, and "The other team already has
 * that name" came up out of sight — the press looked like it did nothing.
 */
function TeamCard({ team, unplaced, busy, locked }: { team: Team; unplaced: Person[]; busy: Set<string>; locked: boolean }) {
  const { pending: acting, error, run } = useAction();
  // Who is on which team and what they are called are the cup scope's (the machine's `cup` lock, drawn above by `ScopeLockBanner`);
  // the captain is the day's work and stays open.
  const pending = acting || locked;
  // Saving… then Saved for every press on this card (rename, captain, add, take off), as the other screens do.
  const saveStatus = useSaveStatus(acting, error);
  const [name, setName] = useState(team.name);
  const moved = useSecondTap(team.players.map((p) => p.id));
  /** What a new name did to the prizes named for this team, as the server says it, until the next press on this card. */
  const [said, setSaid] = useState("");
  const press = (work: Parameters<typeof run>[0]) => {
    setSaid("");
    run(work);
  };
  // Spaces as the server keeps them, or a name saved with one where two were typed would read as still to be saved.
  const typed = name.replace(/\s+/g, " ").trim();
  const renamed = typed !== team.name && typed !== "";
  return (
    <div className="card elev-sm" role="group" aria-label={`Team ${team.name}`} style={{ display: "grid", gap: 10 }}>
      {error && (
        <p role="alert" className="form-error" style={{ margin: 0 }} ref={bringIntoView}>
          {error}
        </p>
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
        <div className="field" style={{ flex: "1 1 140px", minWidth: 0, margin: 0 }}>
          <label htmlFor={`cup-name-${team.id}`}>Team name</label>
          <input
            id={`cup-name-${team.id}`}
            className="input"
            value={name}
            maxLength={TEAM_NAME_MAX}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {/* Always there, and pressable only when there is a new name to save: it
            used to appear only then, so an emptied box had no button at all and
            nothing said why. The press beside the box is now this one, and the
            line below says why it will not go (the text-box crawl, 2026-10-21). */}
        <button
          type="button"
          className="btn btn-secondary"
          disabled={pending || !renamed}
          onClick={() =>
            press(async () => {
              const res = await renameCupTeam(team.id, name);
              if (res.ok) setSaid(res.said ?? "");
              return res;
            })
          }
        >
          Save name
        </button>
        {locked && <ScopeLockMark />}
        {/* A refused press says so in the alert and never "Saved" beside it. */}
        <SaveState status={saveStatus} />
        {!name.trim() && (
          <p role="alert" className="form-error" style={{ margin: 0, flexBasis: "100%" }} ref={bringIntoView}>
            A team needs a name. Type one to save it.
          </p>
        )}
      </div>
      {said && (
        <p role="status" data-prizes-said ref={bringIntoView} style={{ fontSize: 13, margin: 0, minWidth: 0, overflowWrap: "anywhere" }}>
          {said}
        </p>
      )}

      <div className="field" style={{ margin: 0 }}>
        <label htmlFor={`cup-captain-${team.id}`}>Captain</label>
        <select
          id={`cup-captain-${team.id}`}
          className="input"
          value={team.captainId}
          disabled={acting || team.players.length === 0}
          onChange={(e) => press(() => setFlightCaptain(team.id, e.target.value || null))}
        >
          <option value="">{team.players.length ? "No captain yet" : "Add players first"}</option>
          {team.players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
        {team.players.length === 0 && <li className="text-muted" style={{ fontSize: 14 }}>Nobody on this team yet.</li>}
        {team.players.map((p) => (
          <li key={p.id} {...moved} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 14 }}>
            <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
              {p.name} <span className="text-muted">· {indexLabel(p)}</span>
              {p.id === team.captainId && <span className="tag tag-accent" style={{ marginLeft: 6 }}>Captain</span>}
            </span>
            {busy.has(p.id) ? (
              <span className="text-muted" style={{ fontSize: 13, whiteSpace: "nowrap" }}>In a lineup</span>
            ) : (
              <button
                type="button"
                className="btn btn-secondary"
                aria-label={`Take ${p.name} off ${team.name}`}
                disabled={pending}
                onClick={() => press(() => setCupPlayerTeam(p.id, ""))}
              >
                Take off
              </button>
            )}
          </li>
        ))}
      </ul>

      {unplaced.length > 0 && (
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor={`cup-add-${team.id}`}>Add a player</label>
          <select
            id={`cup-add-${team.id}`}
            className="input"
            value=""
            disabled={pending}
            onChange={(e) => e.target.value && press(() => setCupPlayerTeam(e.target.value, team.id))}
          >
            <option value="">Add to {team.name}…</option>
            {unplaced.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {indexLabel(p)}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
