import { DAY_PROBLEMS } from "@/lib/day-problems";

/**
 * "When something goes wrong on the day" (help-audit fix 3): the organizer's page for the worst moment.
 * The data and its tests are `lib/day-problems.ts`; `id="when-something-goes-wrong"` is the anchor.
 */
export function DayProblems() {
  return (
    <section
      id="when-something-goes-wrong"
      aria-labelledby="day-problems-h"
      style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 30, scrollMarginTop: 16 }}
    >
      <div>
        <div className="page-kicker">On the day</div>
        <h2 id="day-problems-h" style={{ fontFamily: "var(--font-heading)", fontSize: 22, margin: "4px 0 0", textWrap: "balance" }}>
          When something goes wrong on the day
        </h2>
      </div>
      <p style={{ margin: 0, maxWidth: 760, fontSize: 14.5, lineHeight: 1.6 }}>
        One problem at a time, with what to press. Where the answer depends on whether a card is approved or the
        results are final, it says both.
      </p>
      {DAY_PROBLEMS.map((p) => (
        <div key={p.id} id={`day-${p.id}`} className="card elev-sm" style={{ padding: "12px 14px", gap: 6, maxWidth: 760, minWidth: 0, scrollMarginTop: 16 }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>{p.title}</h3>
          <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6, fontSize: 14, lineHeight: 1.55 }}>
            {p.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}
