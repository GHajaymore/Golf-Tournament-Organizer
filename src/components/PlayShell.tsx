"use client";
import { HeldBeforeLoad } from "./HeldBeforeLoad";
import { OrgBrand, type Brand } from "./OrgBrand";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";
import type { GroupPartner } from "./GroupScoring";
import type { EndCheckView, GroupKeepingView } from "./PlayGroupKeeping";
import type { KeptMatch, MatchStrokeCard } from "@/lib/services/match-card";
import type { DrawnSides } from "@/lib/domain/match-card-base";
import type { CardOpens } from "@/lib/domain/card-approval";
import type { KeptHole } from "@/lib/domain/phone-card";
import type { MatchesOnThePage, RoundCardsOnThePage } from "@/lib/domain/kept-copies";
import type { KeptReader } from "@/lib/domain/pending-card";

/** A match as its holder keeps it — built by `matchCardFor`, one type for both pages. */
type PlayMatch = KeptMatch;

export interface PlayProps {
  /**
   * `staff-kept`: the tournament's cards are kept by its organizers
   * (`canEnterScores(settings, "player")` is false), so nothing here may be
   * saved and nothing is offered — see the page.
   */
  stage: "code" | "score" | "no-match" | "card" | "staff-kept";
  /** The club's word for its organizer ("organizer" / "organiser"), for `staff-kept`. */
  organizer?: string;
  /**
   * `staff-kept` because THIS ROUND is "Organizer only (paper cards)", not the
   * whole tournament (`playerEntryRefusal`, 2026-11-05): said of the round.
   */
  staffKeptRound?: boolean;
  /**
   * ONE SCORER PER GROUP (2026-11-05, phase 2): who keeps this player's group
   * and who is in it (`keeperFor`). Absent where each player keeps their own —
   * a round kept "each", or a tournament round whose draw is not published.
   */
  group?: GroupKeepingView;
  /** The rest of the group, whose cards this phone keeps when it is the scorer on a stroke round. */
  partners?: GroupPartner[];
  /** The end-of-round check, for this phone's match or own card (`EndCheckPanel`). */
  endCheck?: EndCheckView;
  frame?: boolean; // the player's new look, read by the page (`playerFrameShown`): Sign out asks first, and Change my card stands clear of Certify
  /**
   * THE LEADERBOARD, ONE TAP AWAY (2026-10-18). At the first real cup every
   * player scored by the code, and this page was score entry and nothing
   * else: nobody could see how the cup stood without the link from the
   * printed sheet. The tournament's public board, where the organizer has
   * made it public ("Anyone with the link"); otherwise none, and nothing is
   * drawn.
   */
  boardHref?: string;
  /**
   * The round and the code holder, for keeping their card on the phone while
   * it is sent (`usePendingCard`). Both come from the play session.
   */
  stageId?: string;
  playerId?: string;
  /**
   * The code holder's OTHER matches in this round — a round robin draws one
   * player into several. Offered as links; the one on screen is `match`.
   */
  otherMatches?: { id: string; label: string }[];
  brand?: Brand | null;
  playerName?: string;
  eventName?: string;
  roundLabel?: string;
  submitWhole?: boolean;
  match?: PlayMatch;
  /** The match's two sides, whether it was drawn again, and what it is called (`MatchCardData`): every save names them (n13). */
  sides?: DrawnSides;
  drawnAgain?: boolean;
  matchWord?: string;
  /** The code's own tournament, from the play session. */
  eventId?: string;
  /**
   * WHOSE CARDS THIS PHONE MAY LIST, the ones the club did not take (`KeptCards`), and the club's clock and language to say
   * when. On every screen with a session behind it, the ones with no match too; none on the code page, where nobody is named.
   * With them, the matches this phone keeps and the round's list: which of the copies still to be sent have no card to send them.
   * And the players whose stroke cards are this page's, for the same question of a round's cards.
   */
  keptCards?: { reader: KeptReader; zone: string; locale: string; cards?: RoundCardsOnThePage } & MatchesOnThePage;
  /**
   * How many holes THIS ROUND is played over.
   *
   * The grid used to be sized from `pars.length`, which is the card and not
   * the round. A nine-hole match handed the event's eighteen-hole card drew
   * eighteen cells, and since only nine of them can ever be filled the submit
   * button read "Fill all 18 holes to submit" and stayed disabled for good —
   * a player with a round code could not hand in their card at all. The nine
   * cells past the end were then discarded on save, so the number on screen
   * was never the number being stored either.
   */
  holes?: number;
  pars?: number[];
  yards?: number[];
  strokeIndex?: number[];
  /** The club card's own stroke index for these holes, to print in place of the 1–9 ranking on a nine. */
  cardStrokeIndex?: number[];
  /** The course's number for the card's first hole — 10 on a back nine (`firstHoleOf`). */
  firstHole?: number;
  netMode?: boolean;
  /** The organizer's "Voice entry" setting — off, the card offers no microphone. */
  voiceEntry?: boolean;
  /**
   * A net match's shots per hole, side A's and side B's as drawn, resolved on
   * the server exactly as the console's card does. Null for a gross match, or
   * a card with no stroke index.
   */
  matchShots?: { a: number[]; b: number[] } | null;
  /** The holder's own stroke card, where the round keeps its matches on cards (`matchKeptBy`). */
  strokeCard?: MatchStrokeCard;
  /**
   * EVERY BALL IN THE MATCH, when this phone is the group's scorer on a round
   * kept on stroke cards (2026-11-05): each player's card, or each side's one
   * card. The scorer picks a ball; each save names it (`playerId`).
   */
  strokeBalls?: Array<{ id: string; name: string; card: MatchStrokeCard }>;
  /**
   * The format, when the code is for a round played by SIDES — a four-ball or
   * foursomes, kept on one phone. This surface keeps a player's own card or
   * match and never a side's, so it says that instead of "no match for you".
   */
  sideRound?: string;
  /** The round the cut was taken out of, when the holder of the code did not make it: they have no card for this one. */
  missedCutAfter?: string;
  /**
   * The player's own strokes, for a round that is scored from a card rather
   * than played against somebody.
   *
   * A medal has no draw, so this surface's match-only shape sent every player
   * on a stroke-play round to "no match for you" — on a template that turns
   * player self-scoring ON and hands out a Round Code precisely so a roster of
   * names can score without accounts.
   *
   * Sent as already returned rather than opened blank, or saving would erase a
   * round somebody entered at the turn.
   */
  card?: KeptHole[];
  /** The club's number for that card (`Scorecard.writeNo`), 0 where nobody has begun one: what each save says it has seen. */
  cardWriteNo?: number;
  /**
   * Whether this card is already signed (certified by the player, or approved by the committee).
   * It started unsigned on every visit, so a signed card offered "Certify my card" again.
   */
  signed?: boolean;
  /** Its player has said it is wrong (disputed). With `certifiedOpens`, its certificate still stands under the flag (`certificateStands`). */
  flagged?: boolean;
  /** Whether its player may still open it, by the club's clock as the page was drawn (`cardOpensAsDrawn`). Absent: no certificate stands on it. */
  certifiedOpens?: CardOpens;
  /**
   * That this round is temporary, in words, or "" for a tournament.
   *
   * A casual round deletes itself once nobody has scored on it for about a day, and the
   * whole justification for that being acceptable is that the people it
   * belongs to are told BEFORE it happens. This surface was the last place
   * they were not.
   *
   * It became the important one the moment a casual round started issuing a
   * Round Code: before that a guest could not reach a card at all and the
   * warning on /me covered everybody who could. Now a fourball's other three
   * players score here, with no account, and they were scoring a round that
   * vanished overnight with nothing said.
   *
   * They cannot keep it — `keepRound` is staff-only and refuses everybody else
   * by name — so the sentence names the remedy they actually have, which is to
   * ask whoever set it up. Already worded by `expiryNotice`; empty renders
   * nothing.
   */
  expiryNotice?: string;
  /** The same warning in one line — see `Shell`. */
  expiryShort?: string;
  /**
   * How this round is scored — gross | net | both | stableford.
   *
   * The card reported a gross total and a to-par figure, always, whatever the
   * round was played for. On the charity-day template that is precisely
   * backwards: it runs a STABLEFORD, and its own blurb says why — "so a bad
   * hole can't ruin anyone's round". A first-timer who takes a ten was shown
   * "+6" rather than the nought points it actually costs them, on the one
   * screen the template exists to send them to.
   *
   * `cardTotals` is the reader the console's card already uses, so the phone
   * and the desk now report the same figures for the same round.
   */
  scoringBasis?: string;
  /**
   * The round's format, because it outranks the basis where they disagree.
   *
   * A Modified Stableford round whose basis still reads "gross" — the ordinary
   * way this happens, the format changed after the basis was set — is still
   * won on points. See `ENGINE_TOTALS`.
   */
  roundFormat?: string;
  /**
   * The round is closed (`skinsRoundClosed`): a blank hole is then scored as the
   * board scores it (`blankHolePoints`, -3 on Modified, Golf Pro 8 Dec 2026).
   */
  roundOver?: boolean;
  /**
   * Strokes received per hole, RESOLVED ON THE SERVER.
   *
   * Never recomputed here from a raw index. `stroke.ts` records what that
   * costs on the console's card: a net and a Stableford total three to five
   * strokes away from the dots printed beside them, and one stroke away at
   * minimum, since Stroke Play carries a 95% allowance. The same numbers the
   * board and the skins pot are settled from.
   */
  shots?: number[];
  /**
   * Whether a signed card then waits for the committee.
   *
   * True under `scoreApproval: "staff"` — a charity day, a club medal — where
   * the card sits pending until an organizer approves it. False under player
   * confirmation, which is what a casual round is set to and which
   * `createMatch` explains in its own words: "there is no committee to approve
   * a card that both players just agreed on standing on the 18th green".
   *
   * The sentence under the Certify button said the committee accepts it, to
   * everybody. Two people on a Sunday were told to wait for a committee that
   * does not exist and never arrives.
   */
  staffApproves?: boolean;
  /**
   * Whether this card is signed at all — false on a casual round
   * (`signsCards`, Ajay 2026-10-07). Default true: a tournament's card keeps
   * its signature whatever an un-updated caller sends.
   */
  signs?: boolean;
  /**
   * The code this phone's session was opened with, unformatted — so a sign
   * scanned on a phone already scoring can be told apart from the round it is
   * on. The holder typed or scanned it themselves; it is never in the cookie.
   */
  sessionCode?: string;
}

/**
 * The play shell, and the one thing every stage inside it has to say.
 *
 * `notice` renders here rather than in each stage so a surface added later
 * carries the warning without anybody remembering to add it — the shape this
 * codebase keeps arriving at, and the reason the /me banner had to be added by
 * hand in the first place.
 */
export function Shell({
  brand,
  notice,
  short = "",
  boardHref,
  children,
}: {
  brand?: Brand | null;
  /** The tournament's public board, when it has one — see `boardHref` on the page's props. */
  boardHref?: string;
  /** Already-worded, from `expiryNotice`. Empty renders nothing. */
  notice?: string;
  /**
   * The same warning in one line (`expiryShort`), with `notice` behind its ⓘ
   * — the words the round's own screen and Today use, so a friend scoring by
   * the code reads what the host reads.
   */
  short?: string;
  children: React.ReactNode;
}) {
  return (
    // The page's <main> is drawn by `PlayClient`, around whichever stage is open (2026-10-08: /play is its own page, outside the
    // player app's layout, so nothing above it supplies one); this is the stage's ground inside it, never a second landmark.
    <div
      style={{
        minHeight: "100vh",
        background: "var(--color-bg)",
        color: "var(--color-text)",
        fontFamily: "var(--font-body)",
        padding: "22px 16px 40px",
      }}
    >
      {/* Listening before the forms below are drawn, so a press made before
          the page is live is held for it (`HeldBeforeLoad`). */}
      <HeldBeforeLoad />
      <div style={{ maxWidth: 560, margin: "0 auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 22 }}>
          <OrgBrand brand={brand} />
          {boardHref && (
            <a href={boardHref} className="btn btn-secondary" style={{ marginLeft: "auto", minHeight: 44, fontSize: 14, flex: "none" }}>
              <Icon name="ranking" /> Leaderboard
            </a>
          )}
        </div>
        {notice && (
          <div
            className="card elev-sm"
            style={{
              marginBottom: 16,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              borderColor: "var(--color-warning)",
            }}
          >
            <Icon name="clock" style={{ flex: "none" }} />
            {short ? (
              <MoreInfo short={short} style={{ minWidth: 0, flex: 1 }}>
                {notice}
              </MoreInfo>
            ) : (
              <span style={{ fontSize: 13, lineHeight: 1.5, minWidth: 0, flex: 1 }}>{notice}</span>
            )}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
