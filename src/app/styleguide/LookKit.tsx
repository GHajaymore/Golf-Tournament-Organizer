"use client";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Dock } from "@/components/room/Dock";
import { RoomCard } from "@/components/room/RoomCard";
import { RoomState } from "@/components/room/RoomState";
import { SetupRow } from "@/components/room/SetupRow";

/**
 * THE LOOK KIT: every part and every state of a set-up room (design C, RD-03), on one ground. Development only, like the page
 * that draws it. The event is invented.
 *
 * `--r-above` and `--r-dock` are the two things a page of many rooms must turn off: a room here is not stretched to the screen,
 * and its dock stays where it falls.
 */
const EVENT = "Zz December Medal";
const STANDARD = { value: "White", source: "your club's standard" };
const noop = () => {};

function Choice({ name, value, options, onPick }: { name: string; value: string; options: readonly string[]; onPick: (v: string) => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
      {options.map((o) => (
        <label key={o} style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 44 }}>
          <input type="radio" name={name} checked={value === o} onChange={() => onPick(o)} />
          {o}
        </label>
      ))}
    </div>
  );
}

/** A room that works: open a row and the one before it closes, and the dock's press becomes that row's save. */
function WorkingRoom({ ground }: { ground: string }) {
  const [name, setName] = useState(EVENT);
  const [tees, setTees] = useState("White");
  return (
    <RoomCard
      event={EVENT}
      stage="Set up"
      title="Event details"
      state="Now"
      dock={
        <Dock
          line={{ says: "Now · Event details", href: null }}
          press={{ label: "Add players", href: "#kit-players" }}
          saves={{
            name: { label: "Save the name", onPress: (room) => room.close() },
            tees: { label: "Save the tees", onPress: (room) => room.close() },
          }}
        />
      }
    >
      <SetupRow
        id="name"
        label="Name"
        value={name}
        mark={null}
        dflt={null}
        editor={<input className="input" aria-label="Event name" value={name} onChange={(e) => setName(e.target.value)} />}
        onUseStandard={null}
      />
      <SetupRow id="date" label="Date" value="2026-12-12" answer="Sat 12 Dec 2026" mark={null} dflt={null} editor={<span>The day picker</span>} onUseStandard={null} />
      <SetupRow id="course" label="Course" value="Zz Hollow Pines" mark="default" dflt={{ value: "Zz Hollow Pines", source: "your home course" }} editor={<span>The course list</span>} onUseStandard={null} />
      <SetupRow
        id="tees"
        label="Tees"
        value={tees}
        mark={tees === STANDARD.value ? "default" : null}
        dflt={STANDARD}
        editor={<Choice name={`tees-${ground}`} value={tees} options={["White", "Yellow", "Red"]} onPick={setTees} />}
        onUseStandard={() => setTees(STANDARD.value)}
      />
    </RoomCard>
  );
}

function Specimen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ minWidth: 0 }}>
      <p style={{ margin: "0 0 8px", fontSize: 13, color: "var(--color-text-muted)" }}>{title}</p>
      {children}
    </div>
  );
}

export function LookKit({ ground }: { ground: "dark" | "light" }) {
  return (
    <div
      id={`kit-${ground}`}
      data-appearance={ground}
      style={
        {
          "--r-above": "100dvh",
          "--r-dock": "static",
          display: "flex",
          flexDirection: "column",
          gap: 28,
          padding: 14,
          minWidth: 0,
          background: "var(--color-bg)",
          color: "var(--color-text)",
          fontFamily: "var(--font-body)",
        } as CSSProperties
      }
    >
      <Specimen title="A room that works: standard, changed and answered rows">
        <WorkingRoom ground={ground} />
      </Specimen>
      <Specimen title="Every row: changed, asks, required, locked; a refused press">
        <RoomCard
          event="Zz The Very Long Name Of An Invitational Somebody Really Typed"
          stage="Set up"
          title="Event details"
          state="Now"
          dock={
            <Dock
              line={{ says: "Now · Event details", href: null }}
              press={{ label: "Publish to players", refused: { reason: "The tees are not chosen yet.", wayOut: { says: "Choose the tees", href: "#kit-tees" } } }}
            />
          }
        >
          <SetupRow id="changed" label="Tees" value="Yellow" mark={null} dflt={STANDARD} editor={<span>The tee list</span>} onUseStandard={noop} />
          <SetupRow id="asks" label="Tees" value="" mark={null} dflt={null} ask="Which tees do your men play from?" editor={<span>The tee list</span>} onUseStandard={null} />
          <SetupRow id="required" label="Name" value="" mark="required" dflt={null} ask="What is the event called?" editor={<span>The name box</span>} onUseStandard={null} />
          <SetupRow
            id="locked"
            label="Course"
            value="Zz Hollow Pines"
            mark={null}
            dflt={null}
            locked={{ reason: "Fixed at publish", wayOut: { says: "Committee correction", href: "#kit-correction" } }}
            editor={<span>The course list</span>}
            onUseStandard={null}
          />
        </RoomCard>
      </Specimen>
      <Specimen title="Empty: one sentence, its act in the dock">
        <RoomCard event={EVENT} stage="Set up" title="Entries" state="Now" dock={<Dock line={{ says: "Now · Entries", href: null }} press={{ label: "Add a player", onPress: noop }} />}>
          <RoomState kind="empty" says="No entries yet." />
        </RoomCard>
      </Specimen>
      <Specimen title="Waiting for a day; the Now is elsewhere, so there is a line and no button">
        <RoomCard event={EVENT} stage="Set up" title="Tee times & draw" state={null} dock={<Dock line={{ says: "Now · Entries", href: "#kit-entries" }} press={null} />}>
          <RoomState kind="waiting" says="Waits for entries to close Thu 10 Dec." />
        </RoomCard>
      </Specimen>
      <Specimen title="Waiting for the app; a press at work">
        <RoomCard event={EVENT} stage="Set up" title="Entries" state={null} dock={<Dock line={null} press={{ label: "Close entries now", busy: "Closing entries…" }} />}>
          <RoomState kind="waiting" says="Loading…" loading />
        </RoomCard>
      </Specimen>
      <Specimen title="Refused">
        <RoomCard event={EVENT} stage="Set up" title="Tee times & draw" state="Now">
          <RoomState kind="refused" says="Round 1 has no course, so no tee sheet can be made." wayOut={{ says: "Choose the course", href: "#kit-course" }} />
        </RoomCard>
      </Specimen>
      <Specimen title="Locked, and a room that is done">
        <RoomCard event={EVENT} stage="Set up" title="Rounds & formats" state="Done">
          <RoomState kind="locked" says="Format and scoring are fixed at publish." wayOut={{ says: "Committee correction", href: "#kit-correction" }} />
        </RoomCard>
      </Specimen>
    </div>
  );
}
