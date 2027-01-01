"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type CSSProperties } from "react";
import { removeSignup, setRoundClosed } from "@/app/actions/tournament";
import { CardLook } from "@/components/CardLook";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import Link from "@/components/RoomLink";
import { RoundDeadlineControl } from "@/components/RoundDeadlineControl";
import { Dock } from "@/components/room/Dock";
import { RoomCard, RoomWithNoRows, useRoom, type Room, type RowSave } from "@/components/room/RoomCard";
import { RoomState, type LinkOut } from "@/components/room/RoomState";
import { SetupRow } from "@/components/room/SetupRow";
import { inWords, useAction } from "@/components/useAction";
import { useJustChanged } from "@/components/room/useJustChanged";
import { useFormatting } from "@/components/CurrencyProvider";
import { shortDate } from "@/lib/domain/round-dates";
import { useKeepingPreview } from "@/lib/use-keeping-preview";
import { CHANGED_WHILE_READING, type CheckCards as Check, type CheckLine, type CheckPress } from "@/lib/domain/check-cards";
import type { EventDock } from "@/lib/domain/event-rows";
import { openOnEntry } from "./open-on-entry";

/**
 * CHECK CARDS & CLOSE, ON SCORE ENTRY UNDER THE ROUND IT SCORES (S8): how the round's cards stand, the few lines between her and the
 * close, and the one press. Every state, count, order and word is `checkCards`'s; here is only what is drawn and what a press sends.
 *
 * THE QUESTION IS THE SERVER'S. The first press sends no yes; what comes back is drawn in the card's one open row, and the yes sends that
 * very sentence back. If something changed while she read, the server asks again and the row is drawn with the new one.
 *
 * NOTHING THAT CAN CHANGE WHILE SHE PRESSES STANDS OVER WHAT SHE PRESSES: the question and every refusal come at the card's foot, where
 * the press was, and the lines over it are redrawn only by an answer to a press of her own.
 *
 * The dock is the card's foot at every width: Score entry's own Save has the place at the thumb. Where the round leaves it nothing to
 * say, it says what the event does next, for the frame leaves that to this room (`ROOMS.scoreEntry.docks`).
 */
export interface RoundToClose {
  stageId: string;
  label: string;
  check: Check;
  /** Why nobody can withdraw now (`fieldDoors(…).withdraw`), or null: the FIELD rule, which a launched tournament does not shut. */
  withdrawDoor: string | null;
  /** What Withdrew does, said before it is pressed (`WITHDREW_WORDS`). */
  withdrewWords: string;
  /** Its scoring window. `today` is the club's day, told by the page. */
  scoringWindow: Omit<Parameters<typeof RoundDeadlineControl>[0], "stageId" | "roundLabel" | "locked">;
}

/** How many lines are drawn before "Show all": the disputed ones always are. */
const FIRST = 6;
const ASK = "close";

export function CheckCards({ round, next }: { round: RoundToClose | null; next: EventDock<never> | null }) {
  const foot = { "--r-dock": "static", "--r-above": "100dvh", marginTop: 16 } as CSSProperties;
  const line = next?.line ?? null;
  const press = next?.press ?? null;
  if (round) return <div id="close-round" data-close-round style={foot}><CloseCard key={round.stageId} {...round} next={{ line, press }} /></div>;
  if (!line && !press) return null;
  return (
    <div style={foot}>
      <CardLook className="r-room">
        <RoomWithNoRows><Dock line={line} press={press} /></RoomWithNoRows>
      </CardLook>
    </div>
  );
}

function CloseCard({ stageId, label, check, withdrawDoor, withdrewWords, scoringWindow, next }: RoundToClose & { next: EventDock<never> }) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const keep = useKeepingPreview();
  /** The sentence on her screen, and whether it took the place of another while she read. */
  const [asked, setAsked] = useState<{ question: string; changed: boolean } | null>(null);
  const [refused, setRefused] = useState<{ says: string; wayOut: LinkOut | null } | null>(null);
  const { dock } = check;
  const { locale } = useFormatting();
  const { deadline, override } = scoringWindow;
  /** A press that has just come takes nothing for a second: a second tap on the yes must not reopen the round, nor one on Reopen close it. */
  const quiet = useJustChanged((check.reopen ?? dock?.second)?.label ?? "");
  /** Nor does the yes, for a second after each question it would answer: a second tap agrees to nothing she has not read. */
  const unread = useJustChanged(asked?.question ?? "");

  const send = (room: Room, closed: boolean, agreed = "") =>
    startTransition(async () => {
      setRefused(null);
      const res = await inWords(() => setRoundClosed(stageId, closed, agreed), { not: closed ? "Not closed yet" : "Not reopened yet", nothingTyped: true });
      if (res.ok) {
        setAsked(null);
        room.saved(("said" in res && res.said) || (closed ? "" : `${label} is open again.`));
      } else if ("needsUnsignedConfirm" in res && res.needsUnsignedConfirm) {
        setAsked({ question: res.error ?? "", changed: agreed !== "" });
        if (agreed === "") room.openRow(ASK);
      } else {
        const first = "finishFirst" in res ? res.finishFirst : undefined;
        setRefused({ says: res.error ?? "Couldn't save that.", wayOut: first ? { says: `Open ${first.name} on Score entry`, href: `/entry?round=${encodeURIComponent(first.id)}` } : null });
      }
    });
  // Where no part of the page has it to open (the round is waiting for its course, a match kept by tapping), the round's own address.
  const open = (what: "card" | "side" | "match", id: string) => {
    if (!openOnEntry({ what, id, stageId })) router.push(keep(`/entry?round=${encodeURIComponent(stageId)}${what === "match" ? `&m=${encodeURIComponent(id)}` : ""}`));
  };
  const act = (p: CheckPress) => (room: Room) => {
    if (p.act === "close" || p.act === "reopen") send(room, p.act === "close");
    else open(p.act === "open-card" ? "card" : "match", p.id ?? "");
  };

  const busy = pending ? (check.reopen ? "Opening…" : "Closing…") : null;
  // A round closed at another desk while she read has nothing left to agree to.
  const toAnswer = check.anyway ? asked : null;
  const save: RowSave | null = toAnswer && { label: check.anyway, dirty: false, busy, quiet: unread, problem: refused?.says, wayOut: refused?.wayOut, onSave: (room) => send(room, true, toAnswer.question), onCancel: () => { setAsked(null); setRefused(null); } };
  const filled = dock?.filled;
  return (
    <RoomCard
      kicker={`${label} · Score entry`}
      title={check.title}
      level={2}
      state={check.band || null}
      saves={save ? { [ASK]: save } : {}}
      dock={
        <Dock
          line={dock ? { says: dock.says, waiting: dock.waiting } : next.line}
          press={filled ? { label: filled.label, busy, onPress: act(filled) } : dock ? null : next.press}
          second={dock?.second && <Second press={dock.second.label} busy={busy} quiet={quiet} onPress={act(dock.second)} />}
          refused={refused?.says}
          refusedWayOut={refused?.wayOut}
        />
      }
    >
      {check.stateLine && <p className="cc-part cc-state" style={{ margin: 0 }}>{check.stateLine}</p>}
      <Lines lines={check.lines} stageId={stageId} open={open} door={withdrawDoor} withdrew={withdrewWords} />
      {check.awayNote && check.lines.length > 0 && <p className="cc-part cc-note" style={{ margin: 0 }}>{check.awayNote}</p>}
      <SetupRow
        id="window"
        label="Scoring window"
        value={override === null ? (deadline ? `Follows the date · ${shortDate(deadline, locale) || deadline}` : "Open, with no date") : override ? "Closed early" : "Kept open"}
        mark={null}
        dflt={null}
        asks={false}
        onUseStandard={null}
        // Never shut while live: closing or reopening scoring is a decision made on the day (2026-09-27).
        editor={<RoundDeadlineControl stageId={stageId} roundLabel={label} {...scoringWindow} />}
      />
      {check.whatClosingDoes && (
        <details className="cc-part cc-note">
          <summary>What closing does</summary>
          {check.whatClosingDoes}
        </details>
      )}
      {check.reopen && <Reopen press={check.reopen.label} busy={busy} quiet={quiet} onPress={act(check.reopen)} />}
      {toAnswer && <Question {...toAnswer} />}
    </RoomCard>
  );
}

function Second({ press, busy, quiet, onPress }: { press: string; busy: string | null; quiet: boolean; onPress: (room: Room) => void }) {
  const room = useRoom();
  const waits = busy !== null || quiet;
  return (
    <button type="button" className="r-second cc-second" aria-disabled={waits || undefined} aria-busy={busy ? true : undefined} onClick={() => !waits && onPress(room)}>
      {busy ?? press}
    </button>
  );
}

function Reopen({ press, busy, quiet, onPress }: Parameters<typeof Second>[0]) {
  const room = useRoom();
  const waits = busy !== null || quiet;
  return (
    <div className="r-quiet">
      <button type="button" className="r-press" aria-disabled={waits || undefined} onClick={() => !waits && onPress(room)}>
        {busy ?? press}
      </button>
    </div>
  );
}

/** The server's question, in the card's one open row. The keyboard goes to it each time it is asked, and its answers are the dock's. */
function Question({ question, changed }: { question: string; changed: boolean }) {
  const room = useRoom();
  const box = useRef<HTMLDivElement>(null);
  const here = room.open === ASK;
  useEffect(() => {
    if (here) box.current?.focus();
  }, [here, question]);
  if (!here) return null;
  return (
    <div ref={box} className="cc-part cc-ask" role="group" aria-label="Before you close it" tabIndex={-1}>
      <div role="status">{changed && <p>{CHANGED_WHILE_READING}</p>}</div>
      {question}
    </div>
  );
}

function Lines({ lines, stageId, open, door, withdrew }: { lines: readonly CheckLine[]; stageId: string; open: (what: "card" | "side" | "match", id: string) => void; door: string | null; withdrew: string }) {
  const room = useRoom();
  const [all, setAll] = useState(false);
  const { pending, error, run } = useAction({ refresh: true });
  const drawn = all ? lines : lines.filter((l, i) => i < FIRST || l.state === "disputed");
  if (lines.length === 0) return null;
  /** Who moved in from the waiting list, and whose group is now short, are in the club's own answer. */
  const takeOut = (id: string) =>
    run(async () => {
      const res = await removeSignup(id);
      if (res.ok) room.saved(res.said);
      return res;
    });
  const said = (l: CheckLine, mark: string) => (
    <>
      <span><b>{l.warn && <Icon name="warning" style={{ marginInlineEnd: 4 }} />}{l.name}</b> {l.says}</span>
      <Icon name={mark} />
    </>
  );
  return (
    <ul className="cc-list" data-check-lines>
      {drawn.map((l) => {
        const here = room.open === l.id;
        return (
          <li key={l.id} data-check-line={l.state}>
            {l.opens === "match" ? (
              // A round kept by tapping has one match on the page, by its address; the list of matches opens it where it stands.
              <Link className="cc-line" href={`/entry?round=${encodeURIComponent(stageId)}&m=${encodeURIComponent(l.id)}`} onClick={(e) => openOnEntry({ what: "match", id: l.id, stageId }) && e.preventDefault()}>
                {said(l, "caret-right")}
              </Link>
            ) : l.opens === "here" ? (
              <button type="button" className="cc-line" aria-expanded={here} onClick={() => (here ? room.closeRow() : room.openRow(l.id))}>
                {said(l, here ? "caret-up" : "caret-down")}
              </button>
            ) : (
              <button type="button" className="cc-line" onClick={() => open(l.opens === "side" ? "side" : "card", l.id)}>
                {said(l, "caret-right")}
              </button>
            )}
            {here && (
              <div className="cc-part">
                <div className="cc-answers">
                  <button type="button" className="r-press" onClick={() => open("card", l.id)}>Enter {l.name}’s card</button>
                  <ConfirmButton className="btn btn-secondary touch-target" label="Withdrew" title={`${l.name} withdrew`} confirmLabel={`Yes, ${l.name} withdrew`} saysAName icon="sign-out" note="Out of the rest of the event too." disabled={pending || !!door} onConfirm={() => takeOut(l.id)} />
                </div>
                {error && <RoomState kind="refused" says={error} />}
                {door ? <RoomState kind="locked" says={door} /> : <p className="cc-note">{withdrew}</p>}
              </div>
            )}
          </li>
        );
      })}
      {drawn.length < lines.length && (
        <li className="r-quiet"><button type="button" className="r-press" onClick={() => setAll(true)}>Show all {lines.length}</button></li>
      )}
    </ul>
  );
}
