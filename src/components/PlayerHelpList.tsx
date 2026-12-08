"use client";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { searchHelp } from "@/lib/player-help";

/**
 * THE PLAYER'S HELP PAGE, as a client component (help audit, 8 Dec 2026, fixes 6 and 7): a "Start here" card, a search box over
 * the page's own words, and the topics in four groups. The words arrive already in the club's golf (the page fills the tokens),
 * and every line already has its [[marks]] removed. A "Start here" line opens the topic it points at.
 */
export interface HelpTopicView {
  id: string;
  question: string;
  /** Plain lines: marks removed, club words filled. */
  lines: string[];
  href: string;
  /** "Open Board", read on the server from the screen's name. */
  open: string;
}

export function PlayerHelpList({
  topics,
  groups,
  start,
  searchable,
}: {
  topics: HelpTopicView[];
  groups: { title: string; ids: string[] }[];
  start: { line: string; topic: string }[];
  /** The same topics, as `searchHelp` reads them (label marks intact). */
  searchable: Parameters<typeof searchHelp>[0];
}) {
  const id = useId();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const byId = useMemo(() => new Map(topics.map((t) => [t.id, t])), [topics]);
  const found = useMemo(() => new Set(searchHelp(searchable, q).map((t) => t.id)), [searchable, q]);
  const asked = q.trim().replace(/ /g, "").length >= 2;

  const show = (topicId: string) => {
    setQ("");
    setOpen((prev) => new Set(prev).add(topicId));
    // After the topic has opened, bring it into view.
    requestAnimationFrame(() => document.getElementById(`help-${topicId}`)?.scrollIntoView({ block: "start" }));
  };

  const card = (t: HelpTopicView) => (
    <details
      key={t.id}
      id={`help-${t.id}`}
      className="card elev-sm"
      style={{ padding: 0 }}
      open={open.has(t.id) || (asked && found.size === 1)}
      onToggle={(e) => {
        const isOpen = (e.currentTarget as HTMLDetailsElement).open;
        setOpen((prev) => {
          const next = new Set(prev);
          if (isOpen) next.add(t.id);
          else next.delete(t.id);
          return next;
        });
      }}
    >
      <summary
        style={{ cursor: "pointer", minHeight: 48, padding: "10px 14px", display: "flex", alignItems: "center", gap: 10, fontSize: 15, fontWeight: 600 }}
      >
        <span style={{ flex: 1, minWidth: 0 }}>{t.question}</span>
        <Icon name="caret-down" className="text-muted" />
      </summary>
      <div style={{ padding: "0 14px 14px" }}>
        <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6 }}>
          {t.lines.map((line) => (
            <li key={line} style={{ fontSize: 14, lineHeight: 1.5 }}>{line}</li>
          ))}
        </ol>
        <Link href={t.href} className="btn btn-secondary" style={{ marginTop: 12, minHeight: 44, alignSelf: "flex-start" }}>
          {t.open} <Icon name="arrow-right" />
        </Link>
      </div>
    </details>
  );

  return (
    <>
      <div className="card elev-sm" style={{ padding: "12px 14px", gap: 8, marginBottom: 12 }}>
        <label htmlFor={id} className="card-kicker" style={{ margin: 0 }}>Search help</label>
        <input
          id={id}
          type="search"
          className="input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="signal, tee time, wrong score…"
          autoComplete="off"
          style={{ minHeight: 44 }}
        />
        <div role="status" aria-live="polite" style={{ fontSize: 13.5 }}>
          {asked && (found.size === 0 ? <span className="text-muted">Nothing matches. Try one word.</span> : <span className="text-muted">{found.size} found.</span>)}
        </div>
      </div>

      {asked ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {topics.filter((t) => found.has(t.id)).map(card)}
        </div>
      ) : (
        <>
          <section aria-labelledby={`${id}-start`} className="card elev-sm" style={{ padding: "12px 14px", gap: 8, marginBottom: 16 }}>
            <h2 id={`${id}-start`} className="card-title" style={{ fontSize: 16, margin: 0 }}>Start here</h2>
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 2 }}>
              {start.map((s) => (
                <li key={s.line}>
                  <button
                    type="button"
                    onClick={() => show(s.topic)}
                    style={{ all: "unset", cursor: "pointer", display: "block", width: "100%", padding: "10px 4px", minHeight: 44, fontSize: 14.5, boxSizing: "border-box" }}
                  >
                    {s.line} <span className="text-muted">More</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          {groups.map((g) => (
            <section key={g.title} aria-label={g.title} style={{ marginBottom: 16 }}>
              <h2 className="card-kicker" style={{ margin: "0 0 6px" }}>{g.title}</h2>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {g.ids.map((i) => byId.get(i)).filter((t): t is HelpTopicView => !!t).map(card)}
              </div>
            </section>
          ))}
        </>
      )}
    </>
  );
}
