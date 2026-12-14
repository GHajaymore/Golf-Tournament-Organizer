"use client";
import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { Dock } from "@/components/room/Dock";
import { RoomCard, type RowSave } from "@/components/room/RoomCard";
import { RoomState } from "@/components/room/RoomState";
import { SetupRow, type SetupRowProps } from "@/components/room/SetupRow";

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

const KICKER = "Set up · step 1 of 5";
const NEXT = <Dock line={{ lead: "Next:", says: "add your players." }} press={{ label: "Go to Entries", href: "#kit-entries" }} />;

/** A room that works: open a row and the one before it closes, unless it holds a change; the dock becomes that row's Save. */
function WorkingRoom({ ground }: { ground: string }) {
  const [name, setName] = useState(EVENT);
  const [tees, setTees] = useState("White");
  const [draft, setDraft] = useState({ name, tees });
  const back = () => setDraft({ name, tees });
  return (
    <RoomCard
      kicker={KICKER}
      title="Event details"
      state="Done"
      dock={NEXT}
      saves={{
        name: { label: "Save the name", dirty: draft.name !== name, onSave: (room) => (setName(draft.name), room.saved("Name saved for this event.")), onCancel: back },
        tees: { label: "Save tees", dirty: draft.tees !== tees, onSave: (room) => (setTees(draft.tees), room.saved("Tees saved for this event.")), onCancel: back },
        course: { label: "Save course", dirty: false, onSave: (room) => room.cancel(), onCancel: back },
      }}
    >
      <SetupRow
        id="name"
        label="Name"
        value={name}
        mark={null}
        dflt={null}
        question="What is the event called?"
        editor={<input className="input" aria-label="Event name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}
        onUseStandard={null}
      />
      <SetupRow id="date" label="Date" value="2026-12-19" answer="Sat 19 Dec 2026" detail="Entries close Fri 18 Dec" mark={null} dflt={null} editor={null} onUseStandard={null} />
      <SetupRow id="course" label="Course" value="Zz Hollow Pines" mark="default" dflt={{ value: "Zz Hollow Pines", source: "your home course" }} question="Where is it played?" editor={<input className="input" aria-label="Course" defaultValue="Zz Hollow Pines" />} onUseStandard={null} />
      <SetupRow
        id="tees"
        label="Tees"
        value={tees}
        answer={`${tees} for men, Red for women`}
        mark={tees === STANDARD.value ? "default" : null}
        dflt={STANDARD}
        question="Which tees do your men play from?"
        editor={<Choice name={`tees-${ground}`} value={draft.tees} options={["Blue", "White", "Yellow"]} onPick={(t) => setDraft({ ...draft, tees: t })} />}
        onUseStandard={(room) => {
          setTees(STANDARD.value);
          setDraft({ ...draft, tees: STANDARD.value });
          room.saved("Tees saved for this event.");
        }}
      />
    </RoomCard>
  );
}

/** One tees row, for the states a press would be needed to reach. */
function TeesRow(over: Partial<SetupRowProps>) {
  const group = useId();
  const editor = <Choice name={group} value={over.value ?? "White"} options={["Blue", "White", "Yellow"]} onPick={noop} />;
  return <SetupRow id="tees" label="Tees" value="White" mark={null} dflt={STANDARD} question="Which tees do your men play from?" editor={editor} onUseStandard={noop} {...over} />;
}
const save = (over: Partial<RowSave> = {}): Record<string, RowSave> => ({ tees: { label: "Save tees", dirty: false, onSave: noop, onCancel: noop, ...over } });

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
      <Specimen title="A room that works: standard and answered rows, the source under each answer">
        <WorkingRoom ground={ground} />
      </Specimen>
      <Specimen title="Changed for this event">
        <RoomCard kicker={KICKER} title="Event details" state="Done" saves={save()} dock={NEXT}>
          <TeesRow value="Yellow" answer="Yellow for men, Red for women" />
        </RoomCard>
      </Specimen>
      <Specimen title="Asks: the one thing the app needs answered, open on arrival">
        <RoomCard kicker="New event" title={EVENT} state={null} saves={save()} arriveOpen={{ row: "tees", focus: false }} dock={NEXT}>
          <TeesRow value="" dflt={null} />
        </RoomCard>
      </Specimen>
      <Specimen title="Asks, closed; and an answer nobody is waiting for">
        <RoomCard kicker="New event" title={EVENT} state={null} saves={{}} dock={<Dock line={{ says: "One question left: the tees." }} press={{ label: "Create tournament", onPress: noop }} />}>
          <TeesRow value="" dflt={null} mark="required" />
          <SetupRow id="venue" label="Venue" value="" mark={null} dflt={null} editor={<input className="input" aria-label="Venue" />} onUseStandard={null} />
        </RoomCard>
      </Specimen>
      <Specimen title="Not saved: the machine's sentence, and what was chosen stays">
        <RoomCard kicker={KICKER} title="Event details" state="Now" saves={save({ dirty: true, problem: "The White tees are no longer on this course. Choose the tees." })} arriveOpen={{ row: "tees", focus: false }} dock={NEXT}>
          <TeesRow />
        </RoomCard>
      </Specimen>
      <Specimen title="Saving">
        <RoomCard kicker={KICKER} title="Event details" state="Now" saves={save({ dirty: true, busy: "Saving…" })} arriveOpen={{ row: "tees", focus: false }} dock={NEXT}>
          <TeesRow />
        </RoomCard>
      </Specimen>
      <Specimen title="Locked: one reason under the rows, and the event is only waiting for its day">
        <RoomCard
          kicker="Set up · published"
          title="Event details"
          state="Done"
          saves={save()}
          lockNote={{ says: "The name and the course were fixed when you published. A correction is kept on the record.", wayOut: { says: "Make a committee correction", href: "#kit-correction" } }}
          dock={<Dock line={{ says: "Round 1 tees off Sat 19 Dec. Nothing to do until then.", waiting: true }} press={null} />}
        >
          <SetupRow id="name" label="Name" value={EVENT} mark={null} dflt={null} locked editor={null} onUseStandard={null} />
          <SetupRow id="course" label="Course" value="Zz Hollow Pines" mark={null} dflt={null} locked editor={null} onUseStandard={null} />
          <TeesRow mark="default" detail="Open until the first score" />
        </RoomCard>
      </Specimen>
      <Specimen title="Empty: one sentence, its act in the dock">
        <RoomCard kicker="Set up · step 3 of 5" title="Entries" state="Now" saves={{}} dock={<Dock line={null} press={{ label: "Add a player", onPress: noop }} />}>
          <RoomState kind="empty" says="No entries yet." />
        </RoomCard>
      </Specimen>
      <Specimen title="Waiting for a day; a press the machine refuses">
        <RoomCard
          kicker="Set up · step 4 of 5"
          title="Tee times & draw"
          state={null}
          saves={{}}
          dock={<Dock line={null} press={{ label: "Publish to players", refused: { reason: "The tees are not chosen yet.", wayOut: { says: "Choose the tees", href: "#kit-tees" } } }} />}
        >
          <RoomState kind="waiting" says="Waits for entries to close Fri 18 Dec." />
        </RoomCard>
      </Specimen>
      <Specimen title="Waiting for the app: the band, four blank lines, no button until the job is known">
        <RoomCard kicker="Set up" title="Entries" state={null} saves={{}}>
          <RoomState kind="waiting" says="Loading…" loading />
        </RoomCard>
      </Specimen>
      <Specimen title="Refused">
        <RoomCard kicker="Set up · step 4 of 5" title="Tee times & draw" state="Now" saves={{}}>
          <RoomState kind="refused" says="Round 1 has no course, so no tee sheet can be made." wayOut={{ says: "Choose the course", href: "#kit-course" }} />
        </RoomCard>
      </Specimen>
    </div>
  );
}
