"use client";
import { saveHandicapPolicy, saveScoreReporting } from "@/app/actions/handicap-policy";
import FieldInfo from "@/components/FieldInfo";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";
import { useAction } from "./useAction";
import { useGolfTerms } from "./GolfTermsProvider";
import { aNumber, bodyInProse, bodyShortLabel, handicapBody } from "@/lib/domain/handicap-body";
import { offeredHandicapPolicies, SERVICE_ONLY } from "@/lib/domain/handicap-policy";

/**
 * Where this club's handicaps come from, and whether rounds go back.
 *
 * Two switches, not one, because they are two permissions. A club is routinely
 * entitled to look a golfer's index up and not to write to their record —
 * posting a score is the larger permission — and a single toggle would force
 * a club to take both or neither.
 *
 * The screen is honest about the integration not existing yet rather than
 * hiding the option until it does. A club evaluating this app needs to see the
 * path before committing a season to it, and the state it shows here —
 * "chosen, not connected" — is a state the app has to handle correctly anyway,
 * because it is the same state as an association outage.
 */

export interface HandicapSetupView {
  policy: "club" | "hybrid" | "ghin";
  /** The club's handicap body (`domain/handicap-body.ts`). */
  body: { id: string; name: string; number: string };
  /** Whether the club has said where it is — the only thing that decides its body. */
  countryKnown?: boolean;
  nationUnsaid?: boolean;
  handicap: { providerId: string; label: string; status: string; howToEnable: string };
  scores: {
    enabled: boolean;
    providerId: string;
    label: string;
    status: string;
    howToEnable: string;
  };
  canEdit: boolean;
}

const STATUS_LABEL: Record<string, string> = {
  unconfigured: "Not connected",
  ready: "Connected",
  rejected: "Credentials rejected",
};

export function HandicapSetup({ view }: { view: HandicapSetupView }) {
  const { pending, error, run } = useAction({ refresh: true });
  // The club's golf words: "a golf group has visitors", "a society has visitors".
  const words = useGolfTerms();
  // The club's body, from its country (`clubHandicapBody`) — not picked here.
  const body = handicapBody(view.body.id) ?? handicapBody("national")!;
  const from = bodyInProse(body);

  // Shown for hybrid as well: a hybrid club still needs the connection for
  // the half of its roster that has numbers.
  const usesGhin = view.policy !== "club";
  const connected = view.handicap.status === "ready";
  const offered: readonly string[] = offeredHandicapPolicies();
  const serviceOnlyOffered = offered.includes(SERVICE_ONLY);
  // With no federation link live the club's own record is the only choice, and
  // one button that is already pressed is a control that does nothing — so
  // none is drawn, and the line below says where indexes come from.
  const aChoice = offered.length > 1;

  return (
    <section className="card elev-sm" style={{ gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span className="card-title" style={{ fontSize: 15 }}>Handicaps</span>
        <FieldInfo label="where handicaps come from">
          <p>
            A handicap index issued by an association is the authority. What this app works out
            from your own members&rsquo; cards is a club handicap — the same published method over
            a smaller record — and it never overwrites an association figure.
          </p>
          {/* The choices that read from a handicap body are hidden while
              nothing fetches indexes (`federationLinkLive`, the team's rulings
              of 2026-10-24), and so is the sentence that promised them. */}
          {serviceOnlyOffered ? (
            <p>
              A club that plays entirely off association indexes can say so here, and nobody at the
              club types a handicap again.
            </p>
          ) : (
            <p>
              Until the link that fetches indexes from {from} arrives, nothing is fetched: the indexes
              here are the ones entered, or suggested from your members&rsquo; cards.
            </p>
          )}
        </FieldInfo>
      </div>

      {/* The body the club's members belong to, from where the club is —
          GHIN in the US, England Golf in England, Golf Ireland north and south
          (Ajay, 2026-10-17: "make it geographical vs US enforced"). Said, not
          picked: the way to change it is to say where the club is. */}
      <p style={{ fontSize: 13, margin: 0, lineHeight: 1.55 }}>
        <span style={{ fontWeight: 600 }}>Handicap body: {body.name}</span>
        <span className="text-muted">
          {" "}
          — {view.body.id === "national" && view.nationUnsaid
            ? "type England, Scotland, Wales or Northern Ireland as your country, under Where you play on this page, and this names your body."
            : view.body.id === "national" && !view.countryKnown
            ? "add your club's country under Branding on this page and this becomes its own body."
            : "from your club's country."}{" "}
          It uses the World Handicap System.
        </span>
      </p>

      <div>
        <span className="card-kicker">Where indexes come from</span>
        {aChoice && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
          {(
            [
              { id: "club", label: "Entered here only" },
              // Not "Both" (Ajay, 2026-10-17: "what is both means?"): the
              // button says what it does — the body's index for a member who
              // has a number, the club's figure for a guest who has none.
              { id: "hybrid", label: `${bodyShortLabel(body)} where a member has one` },
              { id: "ghin", label: `${bodyShortLabel(body)} only` },
            ] as const
          )
            // Only what the server will store today — `offeredHandicapPolicies`
            // is the list `saveHandicapPolicy` asks too.
            .filter((opt) => offered.includes(opt.id))
            .map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`btn ${view.policy === opt.id ? "btn-primary" : "btn-secondary"}`}
              style={{ fontSize: 13, padding: "6px 12px" }}
              aria-pressed={view.policy === opt.id}
              disabled={pending || !view.canEdit}
              onClick={() => run(() => saveHandicapPolicy(opt.id))}
            >
              {opt.label}
            </button>
          ))}
        </div>
        )}
        <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.5 }}>
          {view.policy === "ghin"
            ? `Every member plays off a Handicap Index from ${from}. Nobody at the club enters a handicap by hand, and a member without ${aNumber(body)} can't be entered until they have one.`
            : view.policy === "hybrid"
              ? `Members with ${aNumber(body)} play off their index from ${from}; everyone else plays off the club's own figure. Most clubs are this — a ${words.golfGroup} has visitors, and a club has members who have never held an index.`
              : `Handicaps are entered here: by an ${words.organizer}, or suggested from your members' cards.`}
          {!aChoice && ` A live link that fetches indexes from ${from} is coming.`}
        </p>
      </div>

      {/*
        Shown ONLY once the club is on GHIN. Before that it is an answer to a
        question nobody has asked, and a settings screen that explains
        everything at once explains nothing.
      */}
      {usesGhin && (
        <div
          style={{
            border: "1px solid var(--color-divider)",
            borderRadius: "var(--radius-md)",
            padding: "12px 14px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>{view.handicap.label}</span>
            <span
              className="pill"
              style={{
                fontSize: 13,
                padding: "2px 8px",
                borderRadius: 3,
                border: "1px solid var(--color-divider)",
                color: connected ? "var(--color-accent-2-200)" : "var(--color-neutral-400)",
              }}
            >
              {STATUS_LABEL[view.handicap.status] ?? view.handicap.status}
            </span>
          </div>
          {!connected && (
            <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.55 }}>
              {view.handicap.howToEnable}
            </p>
          )}
          {/*
            The thing a club most needs to know, and the reason this whole
            feature is arranged the way it is: choosing GHIN before connecting
            it does not put anybody off scratch.
          */}
          {!connected && (
            <p style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.55, color: "var(--color-neutral-300)" }}>
              Until it is connected, players keep the index already on file and the roster shows
              how old it is. Nobody is moved to zero.
            </p>
          )}
        </div>
      )}

      <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
        <span className="card-kicker">Posting rounds back</span>
        <label className="radio" style={{ fontSize: 13, marginTop: 8, display: "flex", gap: 8 }}>
          <input
            type="checkbox"
            checked={view.scores.enabled}
            disabled={pending || !view.canEdit}
            onChange={(e) => run(() => saveScoreReporting(e.target.checked, view.scores.providerId))}
          />
          <span className="dot" />
          <span>Send finished competition rounds to {view.scores.label}</span>
        </label>
        {/* The irreversible half stays on the line itself, in the warning
            colour: it is the one thing here nobody should have to tap for. */}
        <MoreInfo warn short="A posted score can't be taken back from here." style={{ marginTop: 8 }}>
          A posted score changes a golfer&rsquo;s official index at every club they play. Only
          complete rounds of a counting competition are sent, each one once, and anything refused is
          listed with the reason.
        </MoreInfo>
        {view.scores.enabled && view.scores.status !== "ready" && (
          <p style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.55, color: "var(--color-neutral-300)" }}>
            {view.scores.howToEnable} Nothing is queued or sent until then.
          </p>
        )}
      </div>

      {error && (
        <p style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
    </section>
  );
}
