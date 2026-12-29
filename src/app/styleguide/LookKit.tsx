"use client";
import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { Choice, Tick, type ChoiceOption } from "@/components/room/Choice";
import { Customise } from "@/components/room/Customise";
import { Dock, type DockPress } from "@/components/room/Dock";
import { RoomCard, type Room, type RowSave } from "@/components/room/RoomCard";
import { RoomState } from "@/components/room/RoomState";
import { SetupRow, type SetupRowProps } from "@/components/room/SetupRow";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import "@/components/card/card.css";
import "@/components/room/room.css";

/**
 * THE LOOK KIT: every part and every state of a set-up room (design C, RD-03), on one ground. Development only, like the page
 * that draws it. The event is invented. The words are the Golf Product Lead's (14 Dec 2026), in their American spelling.
 *
 * `--r-above` and `--r-dock` are the two things a page of many rooms must turn off: a room here is not stretched to the screen,
 * and its dock stays where it falls.
 */
const EVENT = "Zz December Medal";
const STANDARD = { value: "White", source: "your standard for this course" };
const YOUR_STANDARD = "Your standard is White";
const TEES_QUESTION = "Which tees do your men play from?";
const noop = () => {};

const TEES: readonly ChoiceOption[] = [
  { value: "Blue", says: "Blue", note: "72.9 / 132" },
  { value: "White", says: "White", note: "71.4 / 128", standard: true },
  { value: "Yellow", says: "Yellow", note: "69.8 / 124" },
];
/** Before the club has a standard, none is marked as one. */
const UNASKED: readonly ChoiceOption[] = [...TEES.map((t) => ({ ...t, standard: false })), { value: "later", says: "Decide later", quiet: true }];
const KEEP: readonly ChoiceOption[] = [
  { value: "event", says: "Just this event" },
  { value: "standard", says: "Make this our standard for this course" },
];

const KICKER = "Set up · step 1 of 5";
const NEXT = <Dock line={{ lead: "Next:", says: "add your players, or open entries." }} press={{ label: "Go to Entries", href: "#kit-entries" }} />;

function TeesEditor({ name, value, onPick }: { name: string; value: string; onPick: (v: string) => void }) {
  const [keep, setKeep] = useState("event");
  return (
    <>
      <Choice name={`${name}-set`} label={TEES_QUESTION} value={value} options={TEES} onPick={onPick} across={3} />
      <p style={{ margin: "10px 0 0", fontSize: 14.5, lineHeight: 1.4 }}>Women: Red, the women&apos;s tees on this card.</p>
      {value !== STANDARD.value && <Choice name={`${name}-keep`} label="For this event, or every new one" value={keep} options={KEEP} onPick={setKeep} across={2} />}
    </>
  );
}

/** A room that works: open a row and the one before it closes, unless it holds a change; the dock becomes that row's Save. */
function WorkingRoom({ ground }: { ground: string }) {
  const [name, setName] = useState(EVENT);
  const [tees, setTees] = useState("White");
  const [board, setBoard] = useState("Net");
  const [draft, setDraft] = useState({ name, tees, board });
  const back = () => setDraft({ name, tees, board });
  return (
    <RoomCard
      kicker={KICKER}
      title="Event details"
      state="Done"
      dock={NEXT}
      saves={{
        name: { label: "Save the name", dirty: draft.name !== name, onSave: (room) => (setName(draft.name), room.saved("Name saved for this event.")), onCancel: back },
        tees: { label: "Save tees", dirty: draft.tees !== tees, onSave: (room) => (setTees(draft.tees), room.saved("Tees saved for this event.")), onCancel: back },
        board: { label: "Save the leaderboard", dirty: draft.board !== board, onSave: (room) => (setBoard(draft.board), room.saved("Leaderboard saved for this event.")), onCancel: back },
      }}
    >
      <SetupRow
        id="name"
        label="Name"
        value={name}
        mark={null}
        dflt={null}
        asks={false}
        question="What is the event called?"
        editor={<input className="input" aria-label="Event name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}
        onUseStandard={null}
      />
      <SetupRow id="date" label="Date" value="2026-12-19" answer="Sat 19 Dec 2026" detail="Entries close Fri 18 Dec" mark={null} dflt={null} asks={false} editor={null} onUseStandard={null} />
      <SetupRow id="cards" label="Cards" value="marker" answer="Signed by marker and player" detail="Then approved by the committee" mark={null} dflt={null} asks={false} editor={null} press={{ word: "Change", href: "#kit-scores" }} onUseStandard={null} />
      <SetupRow
        id="ties"
        label="Ties"
        value="countback"
        answer="Countback"
        detail="Last 9, 6 and 3 holes, then the final hole. A tie after that is shared."
        mark={null}
        dflt={null}
        asks={false}
        press={{ word: "Details", reads: true }}
        editor={<p style={{ margin: "8px 0 0", fontSize: 14.5, lineHeight: 1.4 }}>With ½, ⅓, ⅙ and 1/18 of the playing handicap off.</p>}
        onUseStandard={null}
      />
      <SetupRow
        id="tees"
        label="Tees"
        value={tees}
        answer={`${tees} for men, Red for women`}
        mark={tees === STANDARD.value ? "default" : null}
        dflt={STANDARD}
        asks
        question={TEES_QUESTION}
        editor={<TeesEditor name={`work-${ground}`} value={draft.tees} onPick={(t) => setDraft({ ...draft, tees: t })} />}
        standardSays={YOUR_STANDARD}
        onUseStandard={(room) => {
          setTees(STANDARD.value);
          setDraft({ ...draft, tees: STANDARD.value });
          room.saved("Tees saved for this event.");
        }}
      />
      <Customise title="Customize this event" holds="Days, courses, other tees, scores, leaderboard" opened="All at the standard. Change only what you need." changed={board === "Net" ? 0 : 1} rows={["board"]}>
        <SetupRow
          id="board"
          label="Leaderboard"
          value={board}
          mark={board === "Net" ? "default" : null}
          dflt={{ value: "Net", source: "gross is always shown beside it" }}
          asks={false}
          question="What does the leaderboard rank?"
          editor={<Choice name={`board-${ground}`} label="What the leaderboard ranks" value={draft.board} options={[{ value: "Net", says: "Net", standard: true }, { value: "Gross", says: "Gross" }]} onPick={(b) => setDraft({ ...draft, board: b })} across={2} />}
          onUseStandard={null}
        />
      </Customise>
    </RoomCard>
  );
}

/** One tees row, for the states a press would be needed to reach. */
function TeesRow(over: Partial<SetupRowProps>) {
  const group = useId();
  const row = {
    id: "tees",
    label: "Tees",
    value: "White",
    mark: null,
    dflt: STANDARD,
    asks: true,
    question: TEES_QUESTION,
    editor: <TeesEditor name={group} value={over.value ?? "White"} onPick={noop} />,
    onUseStandard: noop,
    standardSays: YOUR_STANDARD,
    ...over,
  } as SetupRowProps;
  return <SetupRow {...row} />;
}
const save = (over: Partial<RowSave> = {}): Record<string, RowSave> => ({ tees: { label: "Save tees", dirty: false, onSave: noop, onCancel: noop, ...over } });

/** The create with the tees never chosen: its own press stays in the dock, and takes the keyboard to the first set. */
function Create({ problem }: { problem?: string }) {
  const group = useId();
  const [tees, setTees] = useState("");
  const [always, setAlways] = useState(true);
  const press: DockPress = { label: "Create tournament", onPress: (room: Room) => room.openRow("tees"), problem };
  return (
    <RoomCard kicker="New event" title={EVENT} state={null} saves={{}} arriveOpen={{ row: "tees", focus: false }} dock={<Dock line={{ says: "One question left: the tees." }} press={press} />}>
      <TeesRow
        value=""
        dflt={null}
        mark="required"
        editor={
          <>
            <Choice name={group} label={TEES_QUESTION} value={tees} options={UNASKED} onPick={setTees} across={3} />
            {tees !== "later" && (
              <Tick checked={always} onPick={setAlways}>
                Use these for every new event at Zz Hollow Pines
              </Tick>
            )}
          </>
        }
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
      <Specimen title="A room that works: standard and answered rows, a row that goes to another room, one that explains, and Customize closed">
        <WorkingRoom ground={ground} />
      </Specimen>
      <Specimen title="Open: the question, the answers with the standard marked, and the dock is this row's">
        <RoomCard kicker={KICKER} title="Event details" state="Done" saves={save()} arriveOpen={{ row: "tees", focus: false }} dock={NEXT}>
          <TeesRow mark="default" />
        </RoomCard>
      </Specimen>
      <Specimen title="Open, with another set chosen: for this event, or for every new one">
        <RoomCard kicker={KICKER} title="Event details" state="Done" saves={save({ dirty: true })} arriveOpen={{ row: "tees", focus: false }} dock={NEXT}>
          <TeesRow value="Yellow" answer="Yellow for men, Red for women" />
        </RoomCard>
      </Specimen>
      <Specimen title="Changed for this event; Customize closed over a change">
        <RoomCard kicker={KICKER} title="Event details" state="Done" saves={save()} dock={NEXT}>
          <TeesRow value="Yellow" answer="Yellow for men, Red for women" />
          <Customise title="Customize this event" holds="Days, courses, other tees, scores, leaderboard" opened="" changed={1} rows={[]}>
            {null}
          </Customise>
        </RoomCard>
      </Specimen>
      <Specimen title="Customize open, on a row another room sent the person to; nothing to save in it, so it has its own Close">
        <RoomCard kicker={KICKER} title="Event details" state="Done" saves={{}} arriveOpen={{ row: "other", focus: false }} dock={NEXT}>
          <TeesRow mark="default" />
          <Customise title="Customize this event" holds="Days, courses, other tees, scores, leaderboard" opened="All at the standard. Change only what you need." changed={0} rows={["other", "days"]}>
            <SetupRow id="days" label="Days" value="One day" mark="default" dflt={{ value: "One day", source: "the standard event" }} asks={false} editor={<input className="input" aria-label="Days" defaultValue="1" />} onUseStandard={null} />
            <SetupRow
              id="other"
              label="Other tees"
              value="None"
              mark="default"
              dflt={{ value: "None", source: "the standard event" }}
              asks={false}
              press={{ word: "Details", reads: true }}
              editor={<p style={{ margin: "8px 0 0", fontSize: 14.5, lineHeight: 1.4 }}>Your women play another set? Choose it player by player on Entries, or by flight on Flights.</p>}
              onUseStandard={null}
            />
          </Customise>
        </RoomCard>
      </Specimen>
      <Specimen title="Asks: the one thing the app needs answered, open on arrival, and the room's own press stays">
        <Create />
      </Specimen>
      <Specimen title="The create, refused by the server">
        <Create problem="Choose the tees, or Decide later." />
      </Specimen>
      <Specimen title="Asks, closed; and an answer nobody is waiting for">
        <RoomCard kicker="New event" title={EVENT} state={null} saves={{}} dock={<Dock line={{ says: "One question left: the tees." }} press={{ label: "Create tournament", onPress: noop }} />}>
          <TeesRow value="" dflt={null} mark="required" />
          <SetupRow id="venue" label="Venue" value="" mark={null} dflt={null} asks={false} question="Where do you meet?" editor={<input className="input" aria-label="Venue" />} onUseStandard={null} />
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
      <Specimen title="Fixed: each reason once under the rows, a way out that is a press or a link, and the event is only waiting for its day">
        <RoomCard
          kicker="Set up · published"
          title="Event details"
          state="Done"
          saves={save()}
          lockNotes={[
            { id: "published", says: "The name and the course were fixed when you published. A correction is kept on the record.", wayOut: { says: "Make a committee correction", onPress: noop } },
            { id: "scores", says: "The format is fixed because scores are in.", wayOut: { says: "Go to Score entry", href: "#kit-entry" } },
          ]}
          dock={<Dock line={{ says: "Round 1 tees off Sat 19 Dec · nothing to do until then", waiting: true }} press={null} />}
        >
          <SetupRow id="name" label="Name" value={EVENT} mark={null} dflt={null} asks={false} locked="published" editor={null} onUseStandard={null} />
          <SetupRow id="course" label="Course" value="Zz Hollow Pines" mark={null} dflt={null} asks={false} locked="published" editor={null} onUseStandard={null} />
          <SetupRow id="format" label="Format" value="" mark={null} dflt={null} asks={false} locked="scores" editor={null} onUseStandard={null} />
          <TeesRow mark="default" detail="A round that has started keeps its tees" />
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
          dock={<Dock line={null} press={{ label: LAUNCH_WORDS.act, refused: { reason: "The tees are not chosen yet.", wayOut: { says: "Choose the tees", href: "#kit-tees" } } }} />}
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
