import { cutAfterRound } from "@/lib/domain/cut-ready";
import { carryAfterRound } from "@/lib/format-chain";
import { playedOnBy } from "@/lib/services/courses";
import { screenMetadata } from "@/lib/screen-metadata";
import { redirect } from "next/navigation";
import { requirePlayingViewer } from "@/lib/page-helpers";
import { loadEventState, parseMatchTiebreakers, scoringFrom } from "@/lib/services/tournament";
import { myPlayerIdsFor, ownRoundToday } from "@/lib/services/me";
import { bestBallSheetFacts } from "@/lib/services/round-handicap";
import { prisma } from "@/lib/db";
import {
  RULES,
  RULE_SOURCE_LABEL,
  tournamentTerms,
  ruleFor,
  ruleForFormat,
  rulesInPlay,
  type RuleRef,
} from "@/lib/rules";
import { netCountbackMethodOn } from "@/lib/domain/side-card";
import type { TiebreakerKey } from "@/lib/domain";
import { Icon } from "@/components/Icon";
import { MoreInfo } from "@/components/MoreInfo";
import { holesPlayed } from "@/lib/domain/handicap";

export const metadata = screenMetadata("/me/rules");

/** One governing rule, as a row that opens the USGA's own page for it. */
function RuleLink({ rule }: { rule: RuleRef }) {
  return (
    <a
      href={rule.url}
      target="_blank"
      rel="noopener noreferrer"
      className="card elev-sm"
      style={{
        display: "flex",
        // `.card` is a COLUMN. Setting `display: flex` inline sets the display
        // it already had and leaves the direction alone, so this rule link
        // stacked its title above its arrow instead of pushing the arrow to
        // the end of the row.
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        textDecoration: "none",
        color: "inherit",
        padding: "12px 14px",
      }}
    >
      <span style={{ fontSize: 14 }}>
        <span style={{ color: "var(--color-accent-200)", marginRight: 6 }}>{rule.number}</span>
        {rule.title}
      </span>
      <Icon name="arrow-square-out" aria-hidden style={{ color: "var(--color-neutral-400)" }} />
    </a>
  );
}

/**
 * The rules, for a player standing on the course.
 *
 * The console's version leads with the governing Rules, because an organizer
 * is setting a competition up. A player already knows how golf is played and
 * is asking one of two much narrower questions: what has THIS tournament
 * decided, and what does THIS course say. So the order is inverted — the two
 * tiers specific to today come first, and the governing rules sit underneath
 * as reference.
 */
export default async function PlayRulesPage() {
  const session = await requirePlayingViewer();
  const state = await loadEventState(session.eventId);
  if (!state) redirect("/");

  /**
   * THE ROUND THE PLAYER IS ON, which is the whole premise of this screen.
   *
   * The note above says a player is asking "what has THIS tournament decided"
   * about today — and this resolved `state.activeStage ?? state.stages[0]`,
   * which for any event holding a Round Robin is a Round Robin. Every line
   * below comes off it: the format, the holes, the scoring basis, the
   * handicap allowance, the tiebreak chain, the cut, the carry-forward.
   *
   * Read off the Demo Cup on 2026-09-12, with the field playing a Stroke Play
   * Round and the Board tab beside this one saying "Round 2 · Ranked by
   * strokes":
   *
   *     Format   Match Play · Round Robin under Rules of Golf 3.2
   *     Ties     Head-to-head result, then Hole differential …
   *
   * A player was being told the wrong RULE OF GOLF for the round in their
   * hand, and a tiebreak chain that cannot apply to a card — head-to-head
   * between two people who are not playing each other. This app's own testing
   * note says to assert against the Rules of Golf rather than against current
   * behaviour, and this was the screen stating them.
   *
   * And on a day with several rounds, the one HE is on (`ownRoundToday`): the board waits for the field.
   */
  const own = ownRoundToday(state, [...(await myPlayerIdsFor(session, session.eventId))][0] ?? null);
  const stage = own ?? state.boardStage ?? state.stages[0] ?? null;
  const tiebreakers: TiebreakerKey[] = scoringFrom(state.event).tiebreakers;
  // A Best Ball round's sides as drawn, so the allowance line names the figure for each size (S7).
  const bestBall = stage ? await bestBallSheetFacts(state.event.id, stage) : null;
  const terms = stage
    ? tournamentTerms({
        format: stage.format,
        type: stage.type,
        holes: holesPlayed(stage.holes),
        nine: stage.nine,
        scoringBasis: stage.scoringBasis,
        handicapAllowance: stage.handicapAllowance,
        allowanceWeights: stage.allowanceWeights,
        countBest: stage.countBest,
        bestBall,
        tiebreakers,
        matchTie: parseMatchTiebreakers(state.event.matchTiebreakers),
        cupHolder: state.groups.find((g) => g.id === state.event.cupHolderGroupId)?.name ?? "",
        cutAfter: cutAfterRound(state.playRounds, stage.id),
        carryAfter: carryAfterRound(state.playRounds, stage.id),
        netCountback: netCountbackMethodOn(state.event, stage.format),
        countbackRounds: state.countbackRounds,
      })
    : [];

  /**
   * Which governing rules this tournament is actually under — the ones its own
   * terms cite, plus the formats of every OTHER round in it, because a
   * tournament whose second round is a foursomes is under Rule 22 whether or
   * not that is the round on the board today.
   */
  const { inPlay, rest } = rulesInPlay([
    ...terms.map((t) => t.rule),
    ...state.stages.map((s) => ruleForFormat(s.format)),
  ]);

  const courses = await prisma.course.findMany({
    where: { ...playedOnBy(state.event.id), localRules: { not: "" } },
    select: { id: true, name: true, localRules: true },
    orderBy: { name: "asc" },
  });

  return (
    <div>
      <h1 style={{ fontFamily: "var(--font-heading)", fontSize: 24, margin: "0 0 16px" }}>Rules</h1>

      <section>
        <h2 style={{ fontFamily: "var(--font-heading)", fontSize: 17, margin: "0 0 10px" }}>
          This tournament
        </h2>
        {terms.length ? (
          <div className="card elev-sm" style={{ padding: 0, overflow: "hidden" }}>
            {terms.map((t, i) => {
              const r = t.rule ? ruleFor(t.rule) : null;
              return (
                <div
                  key={t.label}
                  style={{
                    display: "flex",
                    gap: 12,
                    padding: "11px 14px",
                    borderTop: i === 0 ? undefined : "1px solid var(--color-divider)",
                    flexWrap: "wrap",
                  }}
                >
                  <span
                    style={{ minWidth: 112, fontSize: 13, fontWeight: 600, color: "var(--color-neutral-400)" }}
                  >
                    {t.label}
                  </span>
                  <span style={{ flex: 1, minWidth: 150, fontSize: 14, lineHeight: 1.5 }}>
                    {/* A CHAIN READS AS A LIST (2026-10-06). A match's tiebreak
                        is three or four steps in order, and as one line it
                        ran to fourteen words: "Head-to-head result, then Hole
                        differential (won − lost), then …". The order is the
                        rule, so it is numbered. */}
                    {t.value.split(", then ").length >= 3 ? (
                      <ol style={{ margin: 0, paddingLeft: 20 }}>
                        {t.value.split(", then ").map((step) => (
                          <li key={step}>{step}</li>
                        ))}
                      </ol>
                    ) : (
                      t.value
                    )}
                    {r && (
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="touch-target"
                        style={{
                          display: "flex",
                          alignItems: "center",
                          marginTop: 2,
                          fontSize: 13,
                          color: "var(--color-neutral-400)",
                          textDecoration: "none",
                        }}
                      >
                        <Icon name="book-open" aria-hidden style={{ marginRight: 4 }} />
                        under {RULE_SOURCE_LABEL[r.source]} {r.number}
                      </a>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p style={{ fontSize: 14, color: "var(--color-neutral-400)", margin: 0 }}>No round set up yet.</p>
        )}
      </section>

      {courses.length > 0 && (
        <section style={{ marginTop: 24 }}>
          <h2 style={{ fontFamily: "var(--font-heading)", fontSize: 17, margin: "0 0 10px" }}>This course</h2>
          {courses.map((c) => (
            <div key={c.id} className="card elev-sm" style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 14.5, fontWeight: 600, marginBottom: 5 }}>{c.name}</div>
              {/* data-authored: the club's own words, left as written — see
                  e2e/player-words.spec.ts. */}
              <p data-authored style={{ margin: 0, fontSize: 14, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>
                {c.localRules}
              </p>
            </div>
          ))}
        </section>
      )}

      <section style={{ marginTop: 24 }}>
        <h2 style={{ fontFamily: "var(--font-heading)", fontSize: 17, margin: "0 0 4px" }}>
          The Rules of Golf
        </h2>
        <MoreInfo
          short={inPlay.length ? "The ones this tournament plays under." : "As published by the USGA and The R&A."}
          style={{ margin: "0 0 10px" }}
        >
          Published by the USGA and The R&amp;A. Each link opens the rule on their site.
        </MoreInfo>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {(inPlay.length ? inPlay : Object.values(RULES)).map((r) => (
            <RuleLink key={r.key} rule={r} />
          ))}
        </div>

        {/* AND THE REST, REACHABLE (2026-09-19). A rule the app decides not to
            show is a rule a player cannot look up — next month's outing is a
            foursomes and they are entitled to read Rule 22 today. Behind a
            disclosure, because on a stroke-play medal those three are noise. */}
        {inPlay.length > 0 && rest.length > 0 && (
          <details style={{ marginTop: 10 }}>
            <summary style={{ fontSize: 13, fontWeight: 600, cursor: "pointer", minHeight: 44, display: "flex", alignItems: "center", gap: 6 }}>
              The rest of the Rules of Golf
            </summary>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
              {rest.map((r) => (
                <RuleLink key={r.key} rule={r} />
              ))}
            </div>
          </details>
        )}
      </section>
    </div>
  );
}
