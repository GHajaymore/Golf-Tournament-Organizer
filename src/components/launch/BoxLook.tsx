"use client";
import { useRef } from "react";
import Link from "@/components/RoomLink";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import { warningText } from "@/lib/domain/launch-check";
import { LAUNCH_LIST_HEADINGS } from "@/lib/domain/launch-lists";
import { STATE_WORD } from "@/lib/domain/lifecycle-words";
import { CardLook } from "../CardLook";
import { Icon } from "../Icon";
import { RefusalLine } from "../RefusalLine";
import { BOX_CSS } from "./box-sheet";
import { FINAL_ASKS, type FinalBoxParts } from "./FinalConfirm";
import type { PublishBoxParts } from "./LaunchConfirm";
import { useBoxKeyboard } from "./useBoxKeyboard";

/**
 * THE TWO BOXES IN THE NEW LOOK (K7 piece H3, the Home design of 27 Dec 2026, sections 3.4 and 3.5): a band, ruled lines, and two
 * buttons that never scroll: the quiet one, then the filled one, last.
 *
 * THEY ARE LOOKS AND NOTHING ELSE. `LaunchConfirm` and `FinalConfirm` hold the press, the refusal and every word a rule decides,
 * and hand them here (`PublishBoxParts`, `FinalBoxParts`); this file decides nothing. A screen in the card's look loads it with
 * the box (`import()`), so a screen that is not is sent none of it.
 *
 * THE KEYBOARD IS ONE RULE (`useBoxKeyboard`): focus arrives with the box, Tab stays in it, Escape is the quiet button, and focus
 * goes back to what opened it. The Publish box is handed its element by `LaunchConfirm`, which calls the rule; the final box calls
 * it here, because today's final boxes have no keyboard of their own to hand on and must stay as they are.
 *
 * EACH WEARS THE LOOK ITSELF (`CardLook`) AND SENDS ITS OWN SHEET (`BOX_CSS`): a box is drawn outside the card that opened it, at
 * the foot of the page, where nothing has set the card's colours for it, and a part loaded late brings no style sheet.
 *
 * REFUSED (the design's 3.4; `publishLines(...).stopped`): the machine's sentence comes FIRST, over the lines (on a short phone six
 * lines fill the box, and a sentence under them was under the fold: she saw a lit line and a way out and not why); the line at
 * fault is lit and says "Needs you"; and the one filled press is the machine's way out. Publish is not drawn, on or off, and
 * nothing is promised about what players will see. A screen reader is told too: the box is described by the sentence, and its name
 * ends "needs you" where it otherwise asks. Which line, which sentence and which way out are handed in; nothing here judges them.
 *
 * TIMES IS LEFT OUT WHILE A DRAW ON THE SCREEN IS SAVED FIRST. The Times line is the SAVED sheet's, worked on the server; the box
 * then says the draw on the screen is saved first "and these are the times players are sent". The two would disagree, so the line
 * stands aside and the sentence says it: a missing line is safe, a false one is not.
 *
 * CHANGES ON THE SCREEN THAT PUBLISHING DOES NOT SAVE (29 Dec 2026) are said in the same place, never both at once: Round 1's groups
 * are saved first when everybody has one, and are not saved while somebody has none; a later round's never are. The Times line then stays, because the saved sheet
 * is still the one the press goes by. It is the one sentence that differs from today's: it names this box's own quiet button.
 *
 * WHAT A SPEC FINDS IS WHAT IT FOUND: the roles, the dialog's name ("Publish “…” to players?", read whole by a screen reader while
 * the band shows the name once), the headings of the lists and every sentence are today's. The one word that changes is the quiet
 * button's: "Not yet", where today's box says "Cancel", also in the sentence above.
 */

const SHEET = { __html: BOX_CSS };
/** The refusal's own id: the box is described by it, so a reader hears why before the lines. */
const STOPPED_ID = "launch-dialog-stopped";

export function PublishBoxLook({ boxRef, titleId, summary, lines, stopped, drawFirst, staysUnsaved, fixed, players, open, refused, pending, keep, onShut, onLeave, onPublish }: PublishBoxParts) {
  const kicker = [summary.dates, summary.course].filter(Boolean).join(" · ");
  const shown = drawFirst ? lines.filter((l) => l.key !== "times") : lines;
  return (
    <CardLook className="bx-look">
      <style dangerouslySetInnerHTML={SHEET} />
      <div className="dialog-backdrop bx-dialog-backdrop" onClick={onShut}>
        <div
          className="bx-box"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={stopped ? STOPPED_ID : undefined}
          data-box="publish"
          ref={boxRef}
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="bx-band">
            {kicker && <p className="bx-kicker">{kicker}</p>}
            <h2 className="bx-title" id={titleId}>
              <span className="sr-only">Publish “</span>
              {summary.name}
              <span className="sr-only">{stopped ? `” to players: ${STATE_WORD.held.toLowerCase()}` : "” to players?"}</span>
            </h2>
          </div>
          <div className="bx-scroll">
            {stopped && (
              <p className="bx-stop" id={STOPPED_ID} data-box-stopped="">
                {stopped.says}
              </p>
            )}
            {shown.length > 0 && (
              <dl className="bx-lines" data-box-lines="">
                {shown.map((l) => (
                  <div className={l.lit ? "bx-line bx-lit" : "bx-line"} key={l.key} data-box-line={l.key}>
                    <dt>
                      {l.label}
                      {l.lit && (
                        <span className="bx-needs">
                          <Icon name="warning-circle" /> {STATE_WORD.held}
                        </span>
                      )}
                    </dt>
                    <dd>{l.value}</dd>
                    {l.change && (
                      <dd>
                        <Link className="bx-change" href={keep(l.change.href)} onClick={onLeave}>
                          {l.change.says}
                          <span className="sr-only"> {l.label}</span>
                        </Link>
                      </dd>
                    )}
                  </div>
                ))}
              </dl>
            )}
            {!stopped && drawFirst && (
              <p className="bx-first" data-draw-saved-first="">
                {drawFirst.replaces
                  ? "The draw on your screen is saved first, in place of the tee sheet you saved before, and these are the times players are sent."
                  : "The draw on your screen is saved first, and these are the times players are sent."}
              </p>
            )}
            {!stopped && staysUnsaved && (
              <p className="bx-first" data-draw-not-saved="">
                {staysUnsaved} does not save the changes on your screen. To keep them, press Not yet and save them first.
              </p>
            )}
            {!stopped && players.length > 0 && (
              <section className="bx-part" aria-label={LAUNCH_LIST_HEADINGS.players} data-launch-list="players">
                <h3>{LAUNCH_LIST_HEADINGS.players}</h3>
                <ul>
                  {players.map((p) => (
                    <li key={p.key}>{p.text}</li>
                  ))}
                </ul>
              </section>
            )}
            {!stopped && <p className="bx-says">Publishing opens scoring and fixes the set-up. After that, one part at a time changes with a committee correction.</p>}
            {!stopped && fixed.length > 0 && (
              <section className="bx-part" aria-label={LAUNCH_LIST_HEADINGS.fixed} data-launch-list="fixed">
                <h3>{LAUNCH_LIST_HEADINGS.fixed}</h3>
                <ul>
                  {fixed.map((f) => (
                    <li key={f.scope}>
                      <b>{f.label}</b>
                      {f.says && <> — {f.says}</>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {!stopped && open && (
              <section className="bx-part launch-warnings" aria-label={LAUNCH_LIST_HEADINGS.open} data-launch-list="open">
                <h3>{LAUNCH_LIST_HEADINGS.open}</h3>
                {open.lead && <p style={{ margin: 0 }}>{open.lead}</p>}
                <ul>
                  {open.rows.map((w) => (
                    <li key={w.says} title={warningText(w)}>
                      {w.says} <Link href={keep(w.href)} onClick={onLeave}>{w.fix}</Link>
                      {w.afterLaunch === "unlock" ? " — after publishing, this needs a committee correction first." : " — you can still do this after publishing."}
                    </li>
                  ))}
                  {open.alsoOpen.length > 0 && (
                    <li className="launch-also-open">
                      Also open:{" "}
                      {open.alsoOpen.map((w, i) => (
                        <span key={w.href}>
                          {i > 0 && " · "}
                          <Link href={keep(w.href)} title={warningText(w)} onClick={onLeave}>{w.screen}</Link>
                        </span>
                      ))}
                    </li>
                  )}
                </ul>
              </section>
            )}
          </div>
          <div className="bx-foot">
            {/* The refusal with the buttons, in the foot that stays put, as today's box says it. */}
            <RefusalLine words={refused} />
            <div className="bx-presses">
              <button type="button" className="bx-quiet" disabled={pending} onClick={onShut}>Not yet</button>
              {stopped ? (
                stopped.wayOut && (
                  <Link className="bx-act" href={keep(stopped.wayOut.href)} onClick={onLeave} data-box-way-out="">
                    {stopped.wayOut.says}
                  </Link>
                )
              ) : (
                <button type="button" className="bx-act" disabled={pending} onClick={onPublish}>
                  <Icon name="paper-plane-tilt" /> {pending ? "Publishing…" : LAUNCH_WORDS.act}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </CardLook>
  );
}

/**
 * What the filled button says while its press is on its way (S5 of the design read, 28 Dec 2026): a busy box says so, as the
 * Publish box says "Publishing…". Each is its box's act, under way.
 */
const FINAL_BUSY: Record<FinalBoxParts["kind"], string> = {
  unplayed: "Completing…",
  delete: "Completing…",
  final: "Making final…",
  reopen: "Reopening…",
};

/** The ids today's three boxes are named and described by, kept, so what finds a box by them still does. */
const FINAL_IDS: Record<FinalBoxParts["kind"], { title: string; body: string }> = {
  unplayed: { title: "complete-unplayed-title", body: "complete-unplayed-body" },
  delete: { title: "complete-delete-title", body: "complete-delete-body" },
  final: { title: "status-dialog-title", body: "status-dialog-body" },
  reopen: { title: "status-dialog-title", body: "status-dialog-body" },
};

export function FinalBoxLook({ kind, name, says, keepOffer, takeAway, firstPlace, askingFirst, pending, notYet, act, onShut, onAct }: FinalBoxParts) {
  const ids = FINAL_IDS[kind];
  // Escape is the quiet button, and the backdrop's own rule: neither while the press is on its way or the play-off question is open.
  const box = useRef<HTMLDivElement>(null);
  useBoxKeyboard(box, { busy: pending || askingFirst, onShut });
  return (
    <CardLook className="bx-look">
      <style dangerouslySetInnerHTML={SHEET} />
      <div className="dialog-backdrop bx-dialog-backdrop" onClick={() => !askingFirst && !pending && onShut()}>
        <div
          className="bx-box"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={ids.title}
          aria-describedby={ids.body}
          data-box={kind}
          ref={box}
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="bx-band">
            {/* Making the results final, the heading is the question and the event's name stands over it, as the band has always shown it. */}
            {kind !== "reopen" && <p className="bx-kicker">{name}</p>}
            <h2 className="bx-title" id={ids.title}>
              {kind === "reopen" ? (
                <>
                  <span className="sr-only">Reopen “</span>
                  {name}
                  <span className="sr-only">”?</span>
                </>
              ) : (
                FINAL_ASKS
              )}
            </h2>
          </div>
          <div className="bx-scroll">
            <div id={ids.body}>
              {/* The way to keep it FIRST, before the terms and the press: asked before anything goes, never after. */}
              {keepOffer && (
                <p className="bx-first bx-part">
                  Want to keep it? {keepOffer} <Link href="/organization#plan">Upgrade to keep it</Link>
                </p>
              )}
              <p className="bx-says">{says}</p>
              {takeAway.length > 0 && (
                <section className="bx-part">
                  <ul>
                    {takeAway.map((t) => (
                      <li key={t.href}>
                        <Link href={t.href}>{t.says}</Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
            {firstPlace}
          </div>
          {!askingFirst && (
            <div className="bx-foot">
              <div className="bx-presses">
                <button type="button" className="bx-quiet" disabled={pending} onClick={onShut}>{notYet}</button>
                <button type="button" className="bx-act" disabled={pending} onClick={onAct}>{pending ? FINAL_BUSY[kind] : act}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </CardLook>
  );
}
