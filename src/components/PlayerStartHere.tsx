import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import { START_HERE_INTRO, START_HERE_LINES, HELP_GROUPS } from "@/lib/player-start-here";
import { helpLineText, type PlayerHelpTopic } from "@/lib/player-help";
import { inClubWords, type GolfWords } from "@/lib/domain/golf-terms";
import { screenName } from "@/lib/nav";

/**
 * "Your first five minutes" (help-audit fix 6): six lines at the top of /me/help, each naming both routes
 * (guest with a link or round code, signed-in member) and opening its full topic. Data: `lib/player-start-here.ts`.
 */
export function PlayerStartHere({ words }: { words: GolfWords }) {
  return (
    <section id="start-here" aria-labelledby="start-here-h" style={{ display: "flex", flexDirection: "column", gap: 10, margin: "0 0 20px" }}>
      <h2 id="start-here-h" style={{ fontFamily: "var(--font-heading)", fontSize: 18, margin: 0 }}>
        Your first five minutes
      </h2>
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>{inClubWords(START_HERE_INTRO, words)}</p>
      <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
        {START_HERE_LINES.map((l) => (
          <li key={l.id} className="card elev-sm" style={{ padding: "10px 14px", minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{l.question}</div>
            <p style={{ margin: "6px 0 0", fontSize: 14, lineHeight: 1.5 }}>
              <strong>Member:</strong> {inClubWords(l.member, words)}
            </p>
            <p style={{ margin: "4px 0 0", fontSize: 14, lineHeight: 1.5 }}>
              <strong>Guest:</strong> {inClubWords(l.guest, words)}
            </p>
            <Link href={`#${l.topic}`} style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 44, fontSize: 14 }}>
              Full answer <Icon name="arrow-right" />
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The topics, grouped for display: Before play, On the course, After, Account. Each is a closed question. */
export function PlayerHelpGroups({ topics }: { topics: readonly PlayerHelpTopic[] }) {
  const byId = new Map(topics.map((t) => [t.id, t]));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {HELP_GROUPS.map((g) => (
        <section key={g.id} aria-labelledby={`help-group-${g.id}`} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h2 id={`help-group-${g.id}`} style={{ fontFamily: "var(--font-heading)", fontSize: 18, margin: 0 }}>
            {g.title}
          </h2>
          {g.topics.map((id) => {
            const t = byId.get(id);
            if (!t) return null;
            return (
              <details key={t.id} id={t.id} className="card elev-sm" style={{ padding: 0, scrollMarginTop: 16 }}>
                <summary
                  style={{
                    cursor: "pointer",
                    minHeight: 48,
                    padding: "10px 14px",
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    fontSize: 15,
                    fontWeight: 600,
                  }}
                >
                  <span style={{ flex: 1, minWidth: 0 }}>{t.question}</span>
                  <Icon name="caret-down" className="text-muted" />
                </summary>
                <div style={{ padding: "0 14px 14px" }}>
                  <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6 }}>
                    {t.steps.map((line) => (
                      <li key={line} style={{ fontSize: 14, lineHeight: 1.5 }}>
                        {helpLineText(line)}
                      </li>
                    ))}
                  </ol>
                  <Link href={t.href} className="btn btn-secondary" style={{ marginTop: 12, minHeight: 44, alignSelf: "flex-start" }}>
                    Open {screenName(t.href)} <Icon name="arrow-right" />
                  </Link>
                </div>
              </details>
            );
          })}
        </section>
      ))}
    </div>
  );
}
