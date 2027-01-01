"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useFormatting } from "../CurrencyProvider";
import { useMessagesDock as useRoomDock, type DockWork } from "../messages-dock";
import { useJustChanged } from "../room/useJustChanged";
import { indexLabel } from "@/lib/domain/handicap-label";
import { startHoleNumber } from "@/lib/domain/hole-number";
import { usesTwentyFourHourClock } from "@/lib/domain/locale";
import { drawTimesFrom, GROUP_MOST, startStyleOf, teeSheetAsPlayed, type TeeSheet } from "@/lib/domain/tee-sheet";
import { addGroup, nextGroupWithRoom, placeUnit, takeOut, unitsOffered, type ManualWorld } from "@/lib/domain/tee-sheet-manual";
import { applyMove, type SheetMove, type SlotLocks } from "@/lib/domain/tee-sheet-moves";
import type { Player } from "@/lib/domain/types";
import { listNames } from "@/lib/format";
import { MoveTo } from "./MoveTo";
import { useHandSheet } from "./use-hand-sheet";

type Answer = { ok: true; sheet: TeeSheet } | { ok: false; says: string };

/**
 * GROUPS MADE BY HAND, in the Tee times room, on a sheet players have not been shown: the sheet of a round played one by one that was
 * begun by hand, or that somebody has no group on. Every press is saved (`useHandSheet`); every rule is `tee-sheet-manual.ts`.
 *
 * The names stand under the group they go in, and the room's Dock holds the one press: put the ticked names in, go on to the next
 * group, add one where all are full, and, once everybody has a group, publish. Nothing above the names moves while a list is open: a
 * tick changes the Dock and nothing else, and after a put the next list opens where the last one stood.
 */
export function GroupsByHand({ stageId, stored, players, requests, holes, locks, firstHole, publishes, done, told, waits }: {
  stageId: string;
  stored: TeeSheet;
  players: Player[];
  /** Who asked to play together, as clusters of ids. Said beside the name; nobody is placed by it. */
  requests: string[][];
  holes: number;
  locks: SlotLocks;
  firstHole: number;
  /** The words of the press that comes when everybody has a group. */
  publishes: string;
  /** That press, and its question: `FoursomeMaker`'s own. */
  done: () => DockWork;
  /** What the club refused, for the screen these stand on ("" once she goes on), and whether a save of hers is not known to be stored. */
  told: (says: string) => void;
  waits: (waiting: boolean) => void;
}) {
  const hour24 = usesTwentyFourHourClock(useFormatting().locale);
  /** The group the names are open under, or null. */
  const [opened, setAt] = useState<number | null>(null);
  const [ticks, setTicks] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [openAt, setOpenAt] = useState<number | null>(null);
  const hand = useHandSheet(stageId, stored, opened !== null, told);
  useEffect(() => {
    waits(hand.waiting);
    return () => waits(false);
  }, [hand.waiting, waits]);

  const field = new Set(players.map((p) => p.id));
  const byId = new Map(players.map((p) => [p.id, p]));
  const nameOf = (id: string) => byId.get(id)?.name ?? "";
  const sheet = teeSheetAsPlayed(hand.sheet, field);
  // A group of hers that was refused is not there to add players to.
  const at = opened !== null && opened < sheet.groups.length ? opened : null;
  if (opened !== at) setAt(at);
  /** Somebody has just come or gone: the next name stands where a second tap falls, and is not taken out by it. */
  const moved = useJustChanged(sheet.groups.map((g) => g.playerIds.join()).join("|"));
  // As many to a group as the sheet was made for: nobody is asked it again, and it is stored nowhere.
  const size = Math.min(GROUP_MOST, Math.max(2, Math.ceil(players.length / sheet.groups.length)));
  const world: ManualWorld = { field, units: players.map((p) => ({ ids: [p.id], name: p.name })), opponents: [], size, locks };
  const offered = unitsOffered(sheet, world, requests.flatMap((c) => c.slice(1).map((id): [string, string] => [c[0], id])), { group: at, ticked: [] });
  const ticked = ticks.filter((id) => offered.some((u) => u.ids.includes(id)));
  const toPlace = offered.length;
  const inIt = (i: number) => sheet.groups[i].playerIds.length;
  /** A group by its time; by its name where others go off at the same one. */
  const called = (of: TeeSheet, i: number) => (of.groups.filter((g) => g.time === of.groups[i].time).length === 1 ? of.groups[i].time : of.groups[i].name);

  const list = useRef<HTMLInputElement>(null);
  const stood = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (stood.current !== null && list.current) window.scrollBy(0, list.current.getBoundingClientRect().top - stood.current);
    stood.current = null;
  });

  const open = (i: number | null) => {
    setAt(i);
    setTicks([]);
    setTyped("");
    setOpenAt(null);
    hand.setProblem("");
  };
  const change = (r: Answer) => {
    if (r.ok) hand.change(r.sheet);
    else hand.setProblem(r.says);
    return r.ok;
  };
  const put = (group: number) => {
    const r = placeUnit(sheet, ticked, group, world);
    if (!change(r) || !r.ok) return;
    stood.current = list.current?.getBoundingClientRect().top ?? null;
    setTicks([]);
    setTyped("");
    setAt(toPlace > ticked.length ? nextGroupWithRoom(r.sheet, world, group) : null);
  };
  const move = (m: SheetMove) => {
    if (m.kind === "player") return change(placeUnit(sheet, [m.playerId], m.toGroup, world));
    const r = applyMove(sheet, m, field, locks);
    return change(r.ok && m.kind === "swap" ? { ok: true, sheet: { ...r.sheet, byHand: [...new Set([...sheet.byHand, m.a, m.b])] } } : r);
  };
  const tick = (id: string, group: number) => {
    const on = ticked.includes(id);
    if (!on && inIt(group) + ticked.length >= GROUP_MOST) return hand.setProblem(`${called(sheet, group)} is full. Untick somebody to change who goes.`);
    hand.setProblem("");
    setTicks(on ? ticked.filter((x) => x !== id) : [...ticked, id]);
  };

  const work = (): DockWork => {
    const problem = hand.problem || null;
    const state = hand.again ? "Not saved" : hand.waiting ? "Saving…" : undefined;
    const shut = at !== null && (
      <button type="button" className="r-second" onClick={() => open(null)}>
        Done
      </button>
    );
    if (hand.again) return { state, press: { label: "Try again", problem, onPress: hand.again }, second: shut };
    if (at !== null) {
      const n = ticked.length;
      return {
        state,
        line: { says: hand.behind ? "Somebody else changed this sheet. Press Done to see it." : `${called(sheet, at)} has ${inIt(at) + n} of ${GROUP_MOST}. ${toPlace} still to place.` },
        // One act, so the first tick's press is taken at once. With nobody ticked it is drawn off: a second tap puts nobody in.
        press: { act: "put", label: n ? `Put ${n} ${n === 1 ? "player" : "players"} in ${called(sheet, at)}` : `Tick players for ${called(sheet, at)}`, off: n === 0, problem, onPress: () => put(at) },
        second: shut,
      };
    }
    if (toPlace > 0) {
      const line = { lead: "Next:", says: `place ${toPlace} ${toPlace === 1 ? "player" : "players"} on the tee sheet.` };
      const next = nextGroupWithRoom(sheet, world);
      if (next !== null) return { state, line, press: { act: "add", label: `Add players to ${called(sheet, next)}`, problem, onPress: () => open(next) } };
      const times = drawTimesFrom(sheet.groups);
      const more = addGroup(sheet, startStyleOf(sheet.startType), { firstTee: times.firstTee ?? "08:00", interval: times.interval ?? 10, holes, hour24 });
      const last = more.groups.length - 1;
      return { state, line, press: { act: "group", label: `Add a group at ${called(more, last)}`, problem, onPress: () => void change({ ok: true, sheet: more }) } };
    }
    // Everybody has a group. Players are shown it only once that is stored.
    if (hand.waiting || problem) return { state, line: { says: "Everybody has a group." }, press: { act: "waits", label: publishes, off: true, problem } };
    return done();
  };
  useRoomDock(work());

  return (
    <div className="t-groups t-hand">
      {sheet.groups.map((g, i) => {
        const name = g.name || `Group ${i + 1}`;
        const people = g.playerIds.map((id) => byId.get(id)).filter((p): p is Player => !!p);
        const shown = offered.filter((u) => u.name.toLowerCase().includes(typed.trim().toLowerCase()));
        return (
          <div key={i} id={`group-${i + 1}`} className="t-group" style={{ gap: 6, minWidth: 0, scrollMarginTop: 80 }}>
            <div className="t-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>
                {name} <span className="text-muted">{`${people.length} of ${GROUP_MOST}`}</span>
              </span>
              {people.length > 0 && !locks[i] && at === null && (
                <button type="button" className="t-change" aria-expanded={openAt === i} aria-label={`Change ${name}`} onClick={() => {
                  setOpenAt(openAt === i ? null : i);
                  if (hand.again) return;
                  hand.setProblem("");
                  told("");
                }}>
                  {openAt === i ? "Done" : "Change"}
                </button>
              )}
            </div>
            <div className="t-at">
              <b>{g.time}</b> {`Hole ${startHoleNumber(g.startHole, firstHole)}${g.half ?? ""}`}
            </div>
            {locks[i] && <p role="note" className="text-muted" style={{ margin: 0, fontSize: 13 }}>{`${locks[i]} It cannot be changed here.`}</p>}
            {people.map((p) => (
              <div key={p.id} className="t-person">
                <span>{p.name}</span>
                <span className="text-muted">{indexLabel(p)}</span>
                {openAt === i && !locks[i] && (
                  <>
                    <MoveTo player={p} sheet={sheet} field={field} locks={locks} nameOf={nameOf} shut={false} onMove={move} />
                    <button type="button" className="t-change" aria-label={`Take out ${p.name}`} aria-disabled={moved || undefined} onClick={() => !moved && change(takeOut(sheet, [p.id], world))}>
                      Take out
                    </button>
                  </>
                )}
              </div>
            ))}
            {at === null && toPlace > 0 && !locks[i] && people.length < GROUP_MOST && (
              <button type="button" className="t-change t-add" aria-label={`Add players to ${name}`} onClick={() => open(i)}>
                Add players
              </button>
            )}
            {at === i && (
              <div className="t-pick" role="group" aria-label={`Players for ${name}`}>
                <input ref={list} className="input" type="search" aria-label="Find a player to add" placeholder="Find a player" value={typed} onChange={(e) => setTyped(e.target.value)} />
                {shown.map((u) => {
                  const [id] = u.ids;
                  const asked = u.askedWith.map(nameOf).filter(Boolean);
                  const p = byId.get(id);
                  return (
                    <label key={id}>
                      <input type="checkbox" checked={ticked.includes(id)} onChange={() => tick(id, i)} />
                      <span>
                        {u.name}
                        {asked.length > 0 && <small>{`Asked to play with ${listNames(asked)}`}</small>}
                      </span>
                      <span className="text-muted">{p ? indexLabel(p) : ""}</span>
                    </label>
                  );
                })}
                {shown.length === 0 && <p className="text-muted">Nobody by that name is waiting for a group.</p>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
