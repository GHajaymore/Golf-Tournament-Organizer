"use client";
import { useOptimistic, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { addPrize, applyPrizeStructure, removePrize, setOnePrizePerPlayer, setPrizeCounts, updatePrize } from "@/app/actions/tournament";
import { saidAfterPress } from "@/lib/after-the-press";
import { awardOrder, COUNTS_LABEL, ONE_PRIZE_HELP, ONE_PRIZE_LABEL } from "@/lib/domain/one-prize";
import { prizeAmountRefusal } from "@/lib/domain/prize-amount";
import { NO_NAMES, type PrizeNames } from "@/lib/domain/prize-line";
import { leaveOnEnter } from "@/lib/leave-on-enter";
import { inWords, mayHaveGoneThrough, type PressSays } from "@/lib/press-in-words";
import { ConfirmButton } from "../ConfirmButton";
import FieldInfo from "../FieldInfo";
import { Icon } from "../Icon";
import { RoomNotices } from "../players/RoomNotices";
import { amountText, NO_PRIZE, PrizeBoxes, readAmount, type PrizeRow } from "../PrizesClient";
import { Tick } from "../room/Choice";
import { Dock, type DockLine, type DockPress } from "../room/Dock";
import { Customise } from "../room/Customise";
import { RoomCard, useRoom, type Room } from "../room/RoomCard";
import { RoomHeading, RoomPress } from "../room/RoomSection";
import { RoomState } from "../room/RoomState";
import { useHeldRows } from "../room/useHeldRows";
import { ScopeLockBanner } from "../ScopeLockBanner";
import { SeenLine } from "../SeenLine";
import { useCaughtUp } from "../useAction";
import { usePrizeMoney } from "../usePrizeMoney";
import { useSaveQueue } from "../useSaveQueue";
import { useTypedBoxes } from "../useTypedBoxes";
import "../card/card.css";
import "../room/room.css";
import "../players/entries.css";
import "../players/entries-terms.css";
import "./prizes-room.css";

type Answer = { ok: boolean; error?: string; lock?: unknown };
/** The line of the card that is open while a prize is added: the Dock then holds its Cancel and its press. */
const ADD = "add";
const CANNOT_TELL = "We cannot tell whether it was added. Look at the list before you press again.";
const named = (p: PrizeRow, words: string) => `${p.category}: ${words.replace(/^Not /, "not ")}`;

/**
 * PRIZES & SIDE GAMES IN THE NEW LOOK (behind the room's switch). The pots and the side games are today's own cards, inside this one.
 *
 * NOTHING MOVES UNDER THE THUMB: a prize removed keeps its place, a row's save is said where its detail stands, and a refusal is said at
 * the foot by the prize's name, never between two boxes.
 */
export function PrizesRoom({ notices, money, prizes, names, onePrizePerPlayer, lock, next, children }: {
  notices: readonly string[];
  /** How money works here: its answer in words, whether anybody gave it, and today's own choice. */
  money: { says: string; answered: boolean; setup: ReactNode };
  prizes: PrizeRow[];
  names: PrizeNames | null;
  onePrizePerPlayer: boolean;
  /** Finished: what was offered is shut, and the way out is Reopen. */
  lock: ComponentProps<typeof ScopeLockBanner>;
  /** The event's next press. Null where nobody here may press anything: a lapsed club's event opens and reads. */
  next: { line: DockLine | null; press: DockPress | null } | null;
  /** The side games, and the set-up's Back and Next. */
  children: ReactNode;
}) {
  const reads = lock.locks.length > 0 || next === null;
  const worth = usePrizeMoney();
  const caughtUp = useCaughtUp();
  const queue = useSaveQueue();
  const amounts = useTypedBoxes(new Map(prizes.map((p) => [p.id, p.amount] as const)), { read: readAmount, write: amountText, queue, say: worth });
  const [refused, setRefused] = useState("");
  const amountBox = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState(NO_PRIZE);
  const [adding, setAdding] = useState(false);
  const [on, showRule] = useOptimistic(onePrizePerPlayer, (_: boolean, want: boolean) => want);
  const [shown, showCounts] = useOptimistic(prizes, (all: PrizeRow[], want: { id: string; counts: boolean }) => all.map((p) => (p.id === want.id ? { ...p, ...want } : p)));
  const rows = awardOrder(useHeldRows(shown, "").map(({ row, gone }) => ({ ...row, gone })), on, names ?? NO_NAMES);
  const offered = rows.filter((p) => !p.gone);
  const purse = offered.reduce((sum, p) => sum + p.amount, 0);

  const press = (p: PrizeRow | null, work: () => Promise<Answer | void>, says?: PressSays) => {
    setRefused("");
    const run = async () => {
      const answer = caughtUp(await inWords(async (): Promise<Answer> => (await work()) ?? { ok: true }, { nothingTyped: true, ...says }));
      if (!answer.ok) setRefused(p ? named(p, answer.error ?? "") : (answer.error ?? ""));
    };
    queue.run(p ? queue.tag(p.id, run) : run);
  };
  /** The club's own refusal of an amount is the row's ("Not saved") and the foot's. What is no figure at all cannot be sent, so the box goes back. */
  const amountLeft = (p: PrizeRow, box: HTMLInputElement) => {
    const typed = readAmount(box);
    if (!Number.isNaN(typed)) return amounts.leave(p.id, typed, (saw) => updatePrize(p.id, { amount: typed, saw: saw((amount) => ({ amount })) }));
    saidAfterPress(() => setRefused(named(p, prizeAmountRefusal(typed) ?? "")));
    amounts.putBack(p.id, box);
  };
  const owed = offered.find((p) => amounts.notSaved(p.id));
  const notSaved = owed ? named(owed, amounts.notSaved(owed.id) ?? "") : "";
  const stateOf = (p: PrizeRow & { gone: boolean }) =>
    p.gone ? "Removed" : queue.saving.has(p.id) ? "Saving" : !amounts.notSaved(p.id) ? "" : amounts.maybeSaved(p.id) ? "Not sure it saved" : "Not saved";

  /** `shuts`: it closes as Cancel closes it, so the keyboard goes back to "Add a prize" and the page stays by the new row. */
  const add = (room: Room, shuts: boolean, work: () => Promise<Answer>) => {
    setRefused("");
    setAdding(true);
    queue.run(async () => {
      const answer = caughtUp(await inWords(work, { not: "Not added" }));
      setAdding(false);
      if (!answer.ok) setRefused("failed" in answer && mayHaveGoneThrough(answer.failed) ? CANNOT_TELL : (answer.error ?? ""));
      else if (shuts) room.cancel();
    });
  };
  const typed = Object.values(form).some(Boolean);
  const save = {
    label: "Add the prize",
    dirty: typed,
    busy: adding ? "Adding…" : null,
    problem: refused || notSaved || null,
    onSave: (room: Room) => add(room, true, () => addPrize(form.category, readAmount(amountBox.current ?? { value: form.amount }), form.detail)),
    onCancel: () => {
      setForm(NO_PRIZE);
      setRefused("");
    },
  };

  return (
    // As wide as the Dock, which runs to the edge of a phone past the card.
    <div data-prizes-screen="" style={{ margin: "0 -14px", padding: "0 14px" }}>
      <RoomCard
        kicker="Set up, optional"
        title="Prizes & side games"
        state={null}
        saves={reads ? {} : { [ADD]: save }}
        arriveOpen={!reads && prizes.length === 0 ? { row: ADD, focus: false } : null}
        dock={next && <Dock line={notSaved ? { says: notSaved } : next.line} press={next.press} refused={refused || null} />}
      >
        <p className="p-in" style={{ margin: 0, paddingBlock: 12, lineHeight: 1.4 }}>TourneyHQ works out and records who is owed what. It does not pay anyone.</p>
        <RoomNotices now={notices.map((says) => ({ id: says, says }))} />
        <div id="money-setup" style={{ scrollMarginTop: 80 }}>
          <Customise title="How money works here" holds={money.says} opened="A change keeps your prize list and side games." changed={0} rows={[]} arrives={!money.answered}>
            <div className="e-fold-inside">{money.setup}</div>
          </Customise>
        </div>
        <RoomHeading title="Prizes" says={offered.length === 0 ? "" : `${offered.length} ${offered.length === 1 ? "prize" : "prizes"}${purse > 0 ? `, ${worth(purse)}` : ""}`} />
        <div className="p-in" style={{ display: "flex", alignItems: "center", marginLeft: -12 }}>
          <Tick checked={on} shut={reads} onPick={(want) => press(null, () => (showRule(want), setOnePrizePerPlayer(want)))}>
            {ONE_PRIZE_LABEL}
          </Tick>
          <FieldInfo label={ONE_PRIZE_LABEL}>{ONE_PRIZE_HELP}</FieldInfo>
        </div>
        {rows.length === 0 && <RoomState kind="empty" says="No prizes yet." />}
        <ul style={{ margin: 0, padding: 0, listStyle: "none" }} aria-label="Prizes">
          {rows.map((p) => (
            <li key={p.id} className="p-row p-in">
              <div className="r-said" style={{ gridArea: "1 / 1" }}>
                <span className="r-answer">{p.category}</span>
                {/* The detail keeps its height while something else is said in its place. */}
                <span className="r-source" aria-live="polite" style={{ display: "grid", minHeight: 18 }}>
                  <span style={{ gridArea: "1 / 1", visibility: stateOf(p) ? "hidden" : undefined }}>{p.detail}</span>
                  {stateOf(p) && <b style={{ gridArea: "1 / 1" }}>{stateOf(p)}</b>}
                </span>
                <SeenLine words={p.gone ? null : amounts.said(p.id)} />
                {on && !p.gone && (
                  <Tick checked={p.counts} shut={reads} name={`${p.category}: ${COUNTS_LABEL.toLowerCase()}`} onPick={(counts) => press(p, () => (showCounts({ id: p.id, counts }), setPrizeCounts(p.id, counts)))}>
                    Counts
                  </Tick>
                )}
              </div>
              {reads && <b>{worth(p.amount)}</b>}
              {!reads && !p.gone && (
                <div className="p-ends">
                  <ConfirmButton
                    rest={(ask) => (
                      <>
                        <input
                          className="input"
                          type="number"
                          min={0}
                          style={{ textAlign: "end" }}
                          ref={amounts.box(p.id)}
                          onInput={amounts.typing(p.id)}
                          defaultValue={amountText(p.amount)}
                          aria-label={`Amount for ${p.category}`}
                          aria-invalid={Boolean(amounts.notSaved(p.id))}
                          onKeyDown={leaveOnEnter}
                          onBlur={(e) => amountLeft(p, e.target)}
                        />
                        <button type="button" className="r-press" aria-label={`Remove prize ${p.category}`} onClick={ask}>
                          <Icon name="trash" />
                        </button>
                      </>
                    )}
                    confirmLabel="Remove"
                    onConfirm={() => press(p, () => removePrize(p.id), { not: "Not removed" })}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="f-lock">
          <ScopeLockBanner {...lock} />
        </div>
        {!reads && (
          <AddAPrize>
            {(room) => (
              <PrizeBoxes form={form} onType={setForm} amountBox={amountBox} busy={adding} shut={adding} onList={(key) => add(room, !typed, () => applyPrizeStructure(key))} onEnter={() => !adding && save.onSave(room)} />
            )}
          </AddAPrize>
        )}
        {children}
      </RoomCard>
    </div>
  );
}

function AddAPrize({ children }: { children: (room: Room) => ReactNode }) {
  const room = useRoom();
  if (room.open !== ADD) return <RoomPress row={ADD}>Add a prize</RoomPress>;
  return (
    <div className="e-inside p-in" role="group" aria-label="Add a prize">
      {children(room)}
    </div>
  );
}
