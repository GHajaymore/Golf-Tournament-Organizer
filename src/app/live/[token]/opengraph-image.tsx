import { ImageResponse } from "next/og";
import { prisma } from "@/lib/db";
import { liveBoard } from "@/lib/services/live-board";
import { publicCopy } from "@/lib/services/public-names";
import { resultsCard, cardFooterWords, rowsForBoardKind, type BoardForCard } from "@/lib/domain/results-card";
import { cupBoard } from "@/lib/services/cup";
import { defaultBoardIs } from "@/lib/domain/default-board-is";
import { Logo, LOGO_SIZE } from "@/components/Logo";
import { SHARE_CARD } from "@/lib/themes";

/**
 * The picture that unfurls when somebody shares a leaderboard link.
 *
 * A club posts its board to a WhatsApp group on a Sunday evening whether we
 * help or not. Until now that link previewed as a bare URL; now it previews as
 * the standings, with the club's name on it. That is the whole marketing
 * mechanism — no button to press, no image to save, nothing anybody has to
 * remember to do.
 *
 * WHAT IT MAY SHOW IS DECIDED IN `resultsCard`, NOT HERE. This file renders
 * whatever it is handed. The rule it exists to respect is that a preview is
 * fetched and cached by servers the club never chose, so a tournament whose
 * board is not public gets a card with no names, no scores and no tournament
 * name — see the tests in results-card.test.ts, which assert the absence
 * rather than trusting this file to remember.
 *
 * Dark ground always. The card renders in someone else's chat app, not in the
 * club's theme, and `auto` resolves dark in this product anyway.
 */

export const runtime = "nodejs";
export const alt = "Live golf leaderboard on TourneyHQ";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const { bg: BG, surface: SURFACE, text: TEXT, muted: MUTED, accent: ACCENT, fairway: FAIRWAY, divider: DIVIDER } =
  SHARE_CARD;

/**
 * The mark, from the one component that draws it.
 *
 * Colours are passed explicitly because Satori has no stylesheet to resolve
 * `--logo-*` against. Drawing it again here instead is what
 * brand-consistency.test.ts exists to stop, and it stopped it.
 */
function Mark({ size: s = LOGO_SIZE.share }: { size?: number }) {
  return (
    <Logo
      size={s}
      colors={{ flag: ACCENT, stick: TEXT, ball: FAIRWAY }}
    />
  );
}

function Wordmark() {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <Mark />
      <div style={{ display: "flex", fontSize: 34, fontWeight: 700, letterSpacing: -1 }}>
        <span style={{ color: TEXT }}>Tourney</span>
        <span style={{ color: ACCENT }}>HQ</span>
      </div>
    </div>
  );
}

export default async function Image({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  const event = await prisma.event.findUnique({
    where: { shareToken: token },
    select: { id: true, leaderboardVisibility: true },
  });

  /**
   * The board is fetched through the SAME cached reader the page uses, so a
   * link pasted into a busy group chat — where a dozen clients each fetch the
   * preview at once — costs the database nothing beyond what the page already
   * paid.
   */
  // Asked as the page asks it, with no round: the round being played, or the overall. A finished event's card names its winner.
  // Its names are the public page's: a withheld player is withheld here too (`publicCopy`).
  const board = event?.leaderboardVisibility === "public" ? await publicCopy(event.id, await liveBoard(event.id)) : null;
  const club = board?.brand?.name ?? "";

  // The card follows the board's kind, as the page does — a team round's
  // sides, a skins night's skins, a cup's matches (`rowsForBoardKind`). The
  // cup is asked the same way the page asks it: while a medal beside it is played
  // the link opens on the medal, and so does its picture (`defaultBoardIs`).
  const cup = board ? await publicCopy(event!.id, await cupBoard(event!.id)) : null;
  const opensOnTheCup = !!board && defaultBoardIs({ ...board.boardFacts, cupReady: cup?.ok === true }) === "cup";
  const kind = board ? rowsForBoardKind(board, opensOnTheCup) : {};
  const card = resultsCard(
    board
      ? ({
          ...board,
          ...(kind.rows ? { rows: kind.rows } : {}),
          ...(kind.ranksOnStrokes ? { isStroke: true, ...kind.ranksOnStrokes } : {}),
          note: kind.note ?? "",
        } as unknown as BoardForCard)
      : null,
    event?.leaderboardVisibility ?? "",
    club,
  );

  if (card.kind === "private") {
    return new ImageResponse(
      (
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 18,
            background: BG,
          }}
        >
          <Mark size={LOGO_SIZE.shareHero} />
          <div style={{ display: "flex", fontSize: 66, fontWeight: 700, letterSpacing: -2 }}>
            <span style={{ color: TEXT }}>Tourney</span>
            <span style={{ color: ACCENT }}>HQ</span>
          </div>
          <div style={{ display: "flex", color: MUTED, fontSize: 26 }}>{card.subtitle}</div>
        </div>
      ),
      size,
    );
  }

  // "N level on T1" only when some tied leaders are not drawn; it rides in the footer, costing no height.
  const footerWords = cardFooterWords(card);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: BG,
          padding: "40px 56px",
        }}
      >
        {/* Club and tournament */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxWidth: card.live ? 780 : 1088 }}>
            {card.club ? (
              <div style={{ display: "flex", color: ACCENT, fontSize: 22, fontWeight: 600, letterSpacing: 1 }}>
                {card.club.toUpperCase()}
              </div>
            ) : null}
            <div
              style={{
                display: "flex",
                color: TEXT,
                fontSize: 52,
                fontWeight: 700,
                letterSpacing: -1.5,
                lineHeight: 1.15,
                maxHeight: 144,
                overflow: "hidden",
              }}
            >
              {card.event}
            </div>
            {card.subtitle ? (
              <div style={{ display: "flex", color: MUTED, fontSize: 24 }}>{card.subtitle}</div>
            ) : null}
          </div>
          {card.live ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                background: "rgba(242,135,46,0.16)",
                borderRadius: 999,
                padding: "10px 20px",
              }}
            >
              <div style={{ display: "flex", width: 12, height: 12, borderRadius: 6, background: ACCENT }} />
              <div style={{ display: "flex", color: ACCENT, fontSize: 20, fontWeight: 700, letterSpacing: 1 }}>
                LIVE
              </div>
            </div>
          ) : null}
        </div>

        {/* The standings */}
        <div style={{ display: "flex", flexDirection: "column", marginTop: 22, flexGrow: 1, minHeight: 0, overflow: "hidden" }}>
          {card.rows.map((r) => (
            <div
              key={r.rank + r.name}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 22,
                padding: "11px 20px",
                borderRadius: 12,
                // The leader gets the emphasis, the way the board gives it.
                background: r.lead ? SURFACE : "transparent",
                borderBottom: r.lead ? "none" : `1px solid ${DIVIDER}`,
              }}
            >
              <div style={{ display: "flex", color: MUTED, fontSize: 28, width: 60, fontWeight: 600 }}>{r.place}</div>
              <div
                style={{
                  color: TEXT,
                  fontSize: 34,
                  fontWeight: r.lead ? 700 : 500,
                  flexGrow: 1,
                }}
              >
                {r.name}
              </div>
              {r.thru ? <div style={{ display: "flex", color: MUTED, fontSize: 24 }}>{r.thru}</div> : null}
              <div
                style={{
                  color: r.lead ? ACCENT : TEXT,
                  fontSize: 34,
                  fontWeight: 700,
                  width: 130,
                  textAlign: "right",
                }}
              >
                {r.score}
              </div>
            </div>
          ))}
          {card.rows.length === 0 ? (
            <div style={{ display: "flex", color: MUTED, fontSize: 30, paddingTop: 18 }}>
              {card.note || "No scores in yet — the board goes live as cards come in."}
            </div>
          ) : null}
        </div>

        {/* Footer: whose product this is, and how much field is not shown */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: `1px solid ${DIVIDER}`,
            paddingTop: 16,
            flexShrink: 0,
          }}
        >
          <Wordmark />
          {card.legend ? <div style={{ display: "flex", color: MUTED, fontSize: 22 }}>{card.legend}</div> : null}
          {footerWords ? (
            /* One text node, not four. Satori refuses a div with more than one
               child unless it declares a display, and `+{n} more {word}` is
               four children — which fails at render time only, so it would
               have shipped as a broken preview nobody in the app ever sees. */
            <div style={{ display: "flex", color: MUTED, fontSize: 24 }}>
              {footerWords}
            </div>
          ) : null}
        </div>
      </div>
    ),
    size,
  );
}
