import { glossaryInClubWords } from "@/lib/glossary";
import type { GolfWords } from "@/lib/domain/golf-terms";

/**
 * The glossary section (help-audit fix 8): golf words and status words, in the club's country's words.
 * The data and its tests are `lib/glossary.ts`; the guide and the player's Help both draw this, so there is
 * one list. `id="glossary"` is the anchor both pages link to.
 */
export function Glossary({ words, compact = false }: { words: GolfWords; compact?: boolean }) {
  const groups = glossaryInClubWords(words);
  return (
    <section id="glossary" aria-labelledby="glossary-h" style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 30, scrollMarginTop: 16 }}>
      <div>
        <div className="page-kicker">Words</div>
        <h2 id="glossary-h" style={{ fontFamily: "var(--font-heading)", fontSize: compact ? 18 : 22, margin: "4px 0 0", textWrap: "balance" }}>
          Glossary
        </h2>
      </div>
      <p style={{ margin: 0, maxWidth: 760, fontSize: 14.5, lineHeight: 1.6 }}>
        {compact ? "Golf words and status words, in plain language." : "The golf words and status words you meet in TourneyHQ, in plain language."}
      </p>
      {groups.map((g) => (
        <div key={g.group} style={{ display: "flex", flexDirection: "column", gap: 6, maxWidth: 760 }}>
          <h3 style={{ margin: "10px 0 0", fontSize: 16, fontWeight: 650 }}>{g.title}</h3>
          {compact ? (
            // The player's Help reads in short lines (e2e/player-words.spec.ts): the word is the line, its meaning opens on a tap.
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {g.entries.map((t) => (
                <details key={t.id} id={`glossary-${t.id}`} className="card elev-sm" style={{ padding: "10px 14px", minWidth: 0, scrollMarginTop: 16 }}>
                  <summary style={{ fontWeight: 650, fontSize: 15, cursor: "pointer" }}>{t.term}</summary>
                  <p style={{ margin: "6px 0 0", fontSize: 14, lineHeight: 1.55 }}>{t.meaning}</p>
                </details>
              ))}
            </div>
          ) : (
          <dl style={{ margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            {g.entries.map((t) => (
              <div key={t.id} id={`glossary-${t.id}`} className="card elev-sm" style={{ padding: "10px 14px", gap: 2, minWidth: 0, scrollMarginTop: 16 }}>
                <dt style={{ fontWeight: 650, fontSize: 15 }}>{t.term}</dt>
                <dd style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>{t.meaning}</dd>
              </div>
            ))}
          </dl>
          )}
        </div>
      ))}
    </section>
  );
}
