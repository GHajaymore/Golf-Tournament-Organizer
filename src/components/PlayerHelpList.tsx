"use client";
import { useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { PlayerHelpSearch } from "@/components/PlayerHelpSearch";
import { PlayerStartHere } from "@/components/PlayerStartHere";
import type { PlayerHelpTopic } from "@/lib/player-help";
import { answerHelp } from "@/lib/player-help-search";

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
  searchable,
}: {
  topics: HelpTopicView[];
  groups: { title: string; ids: string[] }[];
  /** The same topics, as `searchHelp` reads them (label marks intact). */
  searchable: readonly PlayerHelpTopic[];
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const byId = useMemo(() => new Map(topics.map((t) => [t.id, t])), [topics]);
  const answer = useMemo(() => answerHelp(searchable, q), [searchable, q]);
  const asked = answer.asked;

  const show = (topicId: string) => {
    setQ("");
    setOpen((prev) => new Set(prev).add(topicId));
    // After the topic has opened, bring it into view.
    requestAnimationFrame(() => {
      const el = document.getElementById(`help-${topicId}`);
      el?.scrollIntoView({ block: "start" });
      el?.querySelector("summary")?.focus({ preventScroll: true });
    });
  };

  const card = (t: HelpTopicView) => (
    <details
      key={t.id}
      id={`help-${t.id}`}
      className="card elev-sm"
      style={{ padding: 0, scrollMarginTop: 120 }}
      open={open.has(t.id) || (asked && answer.hits.length === 1)}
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
        <a href={t.href} className="btn btn-secondary" style={{ marginTop: 12, minHeight: 44, alignSelf: "flex-start" }}>
          {t.open} <Icon name="arrow-right" />
        </a>
      </div>
    </details>
  );

  return (
    <>
      <PlayerHelpSearch value={q} onChange={setQ} answer={answer} />

      {asked ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {answer.hits.map((h) => byId.get(h.id)).filter((t): t is HelpTopicView => !!t).map(card)}
        </div>
      ) : (
        <>
          <PlayerStartHere onPick={show} />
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
