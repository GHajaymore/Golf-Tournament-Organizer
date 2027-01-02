"use client";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../Icon";

/**
 * ONE SECTION OF TEE TIMES & DRAW (R9a, moved to the kit by G1). On a phone only two sections are open, the one marked Needs you
 * and the sheet itself; every other section is one folded line with its state ("Paper: printed 08:10")
 * (step 3 §2.2, finding 9). On a wider screen every section is open.
 *
 * Server-rendered open, then folded on mount where the screen is a phone: a page that arrives with its
 * sections open never hides a control from a person whose script has not run. `openOnPhone` is the
 * caller's answer (Needs you, or the sheet); this decides nothing about WHICH. The line is a button of
 * 48px or more; it is the section's heading, and the `id` is the anchor the round's needs link to.
 *
 * WITH `arrives` THE CALLER SAYS IT ONCE, for a phone and a desk alike: shut or open as the page opens, and only a press changes it
 * after that, whatever the next answer is. Its line is then two lines of one height, whatever they come to say, with the mark of a
 * line that opens (the one `room/Customise` wears) at its end.
 *
 * WITH `atHash` A LINK THAT NAMES THE SECTION OPENS IT (`/organization#plan`): once, as the page wakes, and never after a press. The
 * server cannot see the address after `#`, so this is the one thing about arriving it cannot say. Given a NAME, a link to the part of
 * the page that holds the section opens it too (`/prizes#side-games`, "Open the pots and contests": every pot, and Side games).
 */
const PHONE = "(max-width: 767px)";

export function SectionFold({
  id,
  title,
  state,
  needsYou,
  openOnPhone = true,
  arrives,
  atHash = false,
  children,
}: {
  id: string;
  title: string;
  /** The section's state, said on its folded line: "No tee times yet", "Printed 08:10". */
  state: string;
  needsYou: boolean;
  openOnPhone?: boolean;
  arrives?: "open" | "shut";
  atHash?: boolean | string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(arrives !== "shut");
  // Set once the mount effect has run and the fold has settled; a browser test waits on it (e2e/console openFold).
  const [ready, setReady] = useState(false);
  const decided = useRef(false);
  useEffect(() => {
    if (decided.current) return;
    decided.current = true;
    const named = window.location?.hash.slice(1);
    if (atHash && (named === id || named === atHash)) setOpen(true);
    try {
      if (!arrives && window.matchMedia(PHONE).matches && !openOnPhone) setOpen(false);
    } catch {
      /* no matchMedia: leave it open */
    }
    setReady(true);
  }, [openOnPhone, arrives, atHash, id]);
  // A REFUSAL IS NEVER BEHIND A SHUT LINE THAT DOES NOT SAY SO (2 Jan 2027): a Save refused after its line was shut is said on the
  // line. It does not open by itself: everything under it would move down under the next tap.
  const [refused, setRefused] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const inside = body.current;
    if (!arrives || !inside || typeof MutationObserver === "undefined") return;
    const seen = new MutationObserver(() => setRefused(Array.from(inside.querySelectorAll('[role="alert"]')).some((a) => a.textContent)));
    seen.observe(inside, { childList: true, subtree: true });
    return () => seen.disconnect();
  }, [arrives]);
  const bodyId = `${id}-body`;
  const line: CSSProperties = arrives ? { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } : { overflowWrap: "anywhere" };
  const behind = refused && !open;
  const words = (
    <>
      <span style={{ fontWeight: 600, minWidth: 0, ...line }}>{title}</span>
      {needsYou && (
        <span style={{ fontSize: "0.8125rem", color: "var(--color-warning)", border: "1px solid var(--color-warning)", borderRadius: 999, padding: "1px 8px" }}>
          Needs you
        </span>
      )}
      <span className={behind ? undefined : "text-muted"} aria-live={arrives && "polite"} style={{ fontSize: "0.8125rem", minWidth: 0, ...line, ...(behind && { color: "var(--color-danger)", fontWeight: 600 }) }}>
        {behind ? "Not saved. Open to see why." : state}
      </span>
    </>
  );
  return (
    <section id={id} data-section={id} data-needs-you={needsYou ? "true" : "false"} style={{ minWidth: 0, scrollMarginTop: 80, marginTop: 16 }}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        data-fold-ready={ready ? "true" : undefined}
        onClick={() => setOpen((o) => !o)}
        className="btn btn-secondary"
        style={{
          display: "flex",
          width: "100%",
          minHeight: 48,
          minWidth: 0,
          flexWrap: arrives ? "nowrap" : "wrap",
          alignItems: "center",
          justifyContent: "flex-start",
          gap: "2px 12px",
          textAlign: "left",
          // `.btn` is nowrap, which stops `overflowWrap` on the spans below from ever breaking a long state line.
          whiteSpace: "normal",
          color: "var(--color-text)",
        }}
      >
        {arrives ? <span style={{ flex: 1, minWidth: 0 }}>{words}</span> : words}
        {arrives && <Icon name={open ? "caret-up" : "caret-down"} />}
      </button>
      <div id={bodyId} ref={body} hidden={!open} style={{ minWidth: 0, paddingTop: 12 }}>
        {children}
      </div>
    </section>
  );
}
