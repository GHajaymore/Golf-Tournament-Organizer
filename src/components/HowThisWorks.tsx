"use client";
import { Fragment, useState } from "react";
import { SidePanel } from "@/components/SidePanel";
import type { GuideBlock, GuideSection } from "@/lib/guide-steps";

/**
 * "HOW THIS WORKS" (UX-2, H1): a link that opens the room's section of the redesign guide in the existing
 * side panel (the whole screen on a phone), so what was typed on the page and `build=1` stay where they are.
 * Closing returns focus to the link (`SidePanel` does it). The section is the room's own variant section,
 * already in the club's golf words; only the blocks a section of prose uses are drawn here.
 */

/** [[label]] is an on-screen control; **text** is emphasis. Nothing else (as the guide page reads them). */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(\[\[[^\]]+\]\]|\*\*[^*]+\*\*)/g).filter(Boolean);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith("[[") && part.endsWith("]]")) return <strong key={i}>{part.slice(2, -2)}</strong>;
        if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}

const text = { margin: 0, fontSize: 14.5, lineHeight: 1.6, minWidth: 0, overflowWrap: "anywhere" } as const;

function Block({ b }: { b: GuideBlock }) {
  switch (b.kind) {
    case "p":
    case "tip":
    case "warn":
      return (
        <p style={text}>
          <Rich text={b.text} />
        </p>
      );
    case "h":
      return <h3 style={{ margin: "6px 0 0", fontSize: 16, fontWeight: 650 }}>{b.text}</h3>;
    case "steps":
      return (
        <ol style={{ ...text, paddingLeft: 22, display: "flex", flexDirection: "column", gap: 6 }}>
          {b.items.map((s) => (
            <li key={s}>
              <Rich text={s} />
            </li>
          ))}
        </ol>
      );
    case "list":
      return (
        <ul style={{ ...text, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6 }}>
          {b.items.map((s) => (
            <li key={s}>
              <Rich text={s} />
            </li>
          ))}
        </ul>
      );
    default:
      return null;
  }
}

export function HowThisWorks({ section }: { section: GuideSection }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        data-how-this-works=""
        onClick={() => setOpen(true)}
        style={{ minHeight: 44, minWidth: 44, marginLeft: -4, padding: "0 4px", background: "none", border: 0, color: "var(--color-accent-200)", font: "inherit", fontSize: 14, textDecoration: "underline", cursor: "pointer" }}
      >
        How this works
      </button>
      <SidePanel open={open} title={section.title} kicker="How this works" onClose={() => setOpen(false)}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
          {section.blocks.map((b, i) => (
            <Block key={i} b={b} />
          ))}
        </div>
      </SidePanel>
    </>
  );
}
