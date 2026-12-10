import { OWNER_DEMO_GUIDE } from "@/lib/owner-guide";
import { plainGuideText } from "@/lib/guide-search";

/**
 * HOW THE DEMO CLUB WORKS, for TourneyHQ's owners, on the owner console beside the card it describes. It was Part 13 of
 * every club's organizer guide until 8 Dec 2026 (help audit fix 14): a club's secretary has no use for it.
 */
export function OwnerDemoHelp() {
  return (
    <details className="card elev-sm" style={{ marginBottom: 16, padding: "10px 14px" }} id="demo-club-help">
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>{OWNER_DEMO_GUIDE.title}</summary>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8, fontSize: 14, lineHeight: 1.6, maxWidth: 760 }}>
        {OWNER_DEMO_GUIDE.blocks.map((b, i) => {
          switch (b.kind) {
            case "steps":
              return (
                <ol key={i} style={{ margin: 0, paddingLeft: 22 }}>
                  {b.items.map((s) => <li key={s}>{plainGuideText(s)}</li>)}
                </ol>
              );
            case "where":
              return <div key={i} className="card-kicker" style={{ margin: 0 }}>{b.text}</div>;
            case "p":
            case "tip":
            case "warn":
              return <p key={i} style={{ margin: 0 }}>{plainGuideText(b.text)}</p>;
            default:
              return null;
          }
        })}
      </div>
    </details>
  );
}
