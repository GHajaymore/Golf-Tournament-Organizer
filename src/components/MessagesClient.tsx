"use client";
import { useContext, useState, useEffect, useLayoutEffect, useReducer, useRef, useTransition } from "react";
import { useFormatting } from "./CurrencyProvider";
import {
  readThread,
  sendMessage,
  broadcastToScope,
  markThreadRead,
  startDirectThread,
  setMyMessagesOptOut,
  setMySmsOptIn,
  previewSmsBroadcast,
  broadcastWithText,
} from "@/app/actions/messaging";
import type { PostResult, ThreadListItem, ThreadView } from "@/lib/services/messaging";
import { messageAudience } from "@/lib/domain/message-audience";
import { formatMonthDayAt } from "@/lib/domain/locale";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";
import { answered, MessagesDock, useMessagesDock } from "./messages/messages-dock";

/**
 * The messages screen.
 *
 * Two panes on a desktop, one at a time on a phone — the phone is where this
 * is actually read, standing on a tee, so the thread list collapses out of the
 * way the moment a conversation is open rather than shrinking beside it.
 *
 * Every colour comes from the theme tokens the club configured. Nothing here
 * hard-codes a hex; the themes test would fail if it did.
 */

/**
 * How long ago, and then a date once "how long ago" stops being useful.
 *
 * The date took the READER's locale, which is the one answer that is nobody's
 * decision: the same thread read one way to a secretary on a UK laptop and
 * another to a member on a US phone. The club's locale comes from the same
 * context the club's currency does — see CurrencyProvider.
 */
export function when(ts: number, locale: string, now: number | null): string {
  /**
   * THE DATE IN UTC UNTIL THERE IS A CLOCK, then the reader's own.
   *
   * The same mismatch as the relative time below, one layer down: the server
   * formats in ITS zone (UTC on Vercel) and the browser in the reader's, so a
   * message written at 00:30 UTC was "Sep 26" in the HTML and "Sep 25" in a US
   * browser's first render — a hydration error for a few hours around every
   * midnight. Pinning the zone on the pre-mount render makes the two agree;
   * once mounted, the reader's local date is the right one for them.
   */
  // Through `formatMonthDayAt`, which writes it from the app's own table: the two sides must agree
  // about the WORDS as well as the zone, and two engines' own formatters need not (`date-words.ts`).
  const date = formatMonthDayAt(new Date(ts), locale, now === null ? "UTC" : undefined);
  /**
   * THE CLOCK IS AN ARGUMENT, and `null` until the component has mounted.
   *
   * This read `Date.now()` directly, during render, in a component Next.js
   * server-renders for the initial HTML — so a message posted 59 seconds
   * before the response was written went out as "now" and hydrated a moment
   * later as "1m". React discards the server HTML for that subtree and warns:
   * "Minified React error #418 ... args[]=text", which appeared seven times in
   * one CI run on 2026-09-18 and never reproduced on demand, because it needs
   * a second boundary to fall between the two renders.
   *
   * `LiveRefresh` already solved this and wrote down why — "relative time is
   * the classic hydration mismatch" — and this is the same fix: the server and
   * the first client render both produce the absolute date, which agrees, and
   * the relative form appears once there is a clock to measure against.
   */
  if (now === null) return date;
  const s = Math.floor((now - ts) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return date;
}

const KIND_ICON: Record<string, string> = {
  club: "ph ph-buildings",
  event: "ph ph-trophy",
  players: "ph ph-users-three",
  staff: "ph ph-lock-simple",
  flight: "ph ph-squares-four",
  round: "ph ph-flag",
  team: "ph ph-users-three",
  foursome: "ph ph-users-four",
  match: "ph ph-sword",
  direct: "ph ph-chat-circle",
};

/**
 * The one-time notice before somebody's first message.
 *
 * The standard disclosure, worded for what this actually is. Messages here go
 * over the internet, not the SMS network, so there is no per-message carrier
 * charge to warn about and claiming one would be false — what a player on a
 * course away from wifi is actually spending is mobile data. The sentence
 * about message rates is there because it becomes true the moment a club
 * switches on SMS or email delivery, and a disclosure people have already
 * dismissed cannot be shown to them again.
 *
 * Acknowledged in localStorage rather than on the server: it is a courtesy
 * notice about the reader's own phone bill, not consent that needs an audit
 * trail, and a new device showing it once more is the right failure.
 */
const RATES_ACK = "thq.messaging.rates.ack.v1";

function FirstUseNotice({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div
      className="card elev-sm"
      style={{ gap: 8, marginBottom: 12, borderLeft: "3px solid var(--color-accent)" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Icon name="info" style={{ color: "var(--color-accent-200)", fontSize: 18 }} />
        <span className="card-title" style={{ fontSize: 14.5 }}>Before you start</span>
      </div>
      {/* Short, with the whole disclosure an ⓘ away (Ajay, 2026-10-05). The
          short line keeps the one fact that costs money — data charges. */}
      <MoreInfo short={<>No text charges. <b>Your data rates apply.</b></>}>
        <p style={{ margin: 0 }}>
          Messages are sent inside the app over your internet connection — there is no per-text charge
          from your phone company. If you are on mobile data rather than wifi, your{" "}
          <b>standard data charges apply</b>, the same as any other app.
        </p>
        <p style={{ margin: "6px 0 0" }}>
          If your club turns on text or email alerts for these messages, your carrier&rsquo;s message
          and data rates may apply to those.
        </p>
      </MoreInfo>
      <div>
        <button type="button" className="btn btn-primary" onClick={onDismiss}>
          Got it
        </button>
      </div>
    </div>
  );
}

/**
 * Where a conversation's reply box would be, when this reader cannot post in it.
 * A guest the organizer muted is TOLD so (S8, `mutedWordsFor`), never "announcements
 * only": the round they wrote in yesterday is no announcement. Exported so a static
 * render can see it (the thread view itself only draws after a read).
 */
export function ReplyClosed({ mutedWords, organizer }: { mutedWords: string; organizer: string }) {
  return (
    <div style={{ borderTop: "1px solid var(--color-divider)", padding: "10px 14px" }}>
      <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
        {mutedWords || `This one is announcements only — your ${organizer} posts here.`}
      </p>
    </div>
  );
}

/** What one conversation holds: its words, the refusal of its last send, what else is to be said of it, and whether a send is on its way. */
type Box = { draft: string; error: string; line: string; out: boolean };
const EMPTY: Box = { draft: "", error: "", line: "", out: false };
/** `sent`: the words that went. Only they leave the box; what was typed behind them while they were on their way stays. */
function kept(all: Record<string, Box>, { at, sent, ...now }: Partial<Box> & { at: string; sent?: string }): Record<string, Box> {
  const was = all[at] ?? EMPTY;
  const draft = sent && was.draft.startsWith(sent) ? was.draft.slice(sent.length).trimStart() : was.draft;
  return { ...all, [at]: { ...was, draft, ...now } };
}

/** One message, one press. The ordinary door first, the narrower; then, for an organizer writing to a flight they are not in, the broadcast one. */
async function sendTo(scope: string, body: string, staff: boolean): Promise<PostResult> {
  const res = await sendMessage(scope, body);
  return res.ok || !staff ? res : broadcastToScope(scope, body);
}
/** What the broadcast door takes. In the room staff are sent on to it only for these: anywhere else its refusal would hide the real one. */
const BROADCASTS = ["club", "event", "players", "staff", "flight", "round", "team"];

export function MessagesClient({
  threads,
  composable,
  people,
  isStaff,
  optedOut = false,
  smsOptIn = false,
  organizer = "organizer",
  surface = "console",
  guest = false,
  deskKey = "",
  mutedWords = "",
}: {
  threads: ThreadListItem[];
  composable: { key: string; label: string; kind: string; empty?: boolean }[];
  /** Everyone in the field, minus anyone who has turned direct messages off. */
  /** Who can be messaged: a name, and their entry in this tournament — never an address. */
  people: { name: string; id: string }[];
  isStaff: boolean;
  /** This reader has turned off direct messages from other players. */
  optedOut?: boolean;
  /** This reader has agreed to receive texts. */
  smsOptIn?: boolean;
  /** The club's word for who runs it — organizer or organiser (`golf-terms.ts`). */
  organizer?: string;
  /** Which screen this is: the player app, or the console (J39/J40 PR 2). */
  surface?: "player" | "console";
  /** A guest's player link: no texting (no phone, ruled 7 Nov). Nothing on screen says what a guest cannot do. */
  guest?: boolean;
  /** This player's own "Message the organizer" scope (`desk:<playerId>`), or "" for staff and spectators. */
  deskKey?: string;
  /** `MUTED_WORDS` when the organizer muted this guest (S8): said on the compose card; "" otherwise. */
  mutedWords?: string;
}) {
  // The club's way of writing a date, from the same context its currency comes from.
  const { locale } = useFormatting();
  // Inside the Messages room, or null: today's look, and the player's.
  const dock = useContext(MessagesDock);
  // Mounted-only, so the server and the first client render agree — see `when`.
  // A minute is enough: the shortest thing it says is "1m".
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(tick);
  }, []);
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<ThreadView | null>(null);
  // In the room every conversation keeps its own, until the page is left. Today's look has one box for them all.
  const [boxes, put] = useReducer(kept, {});
  const at = (dock && openId) || "";
  const { draft, error, line, out } = boxes[at] ?? EMPTY;
  const [composing, setComposing] = useState(false);
  // Which scope the compose panel opens on: the desk when "Message the organizer" was pressed.
  const [composeTarget, setComposeTarget] = useState("");
  const [pending, start] = useTransition();
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const atNewest = useRef(true);

  // Null until we have looked, so the notice never flashes on for somebody who
  // dismissed it months ago — localStorage is not readable during the server
  // render, and a banner that appears and vanishes reads as a bug.
  const [seenRates, setSeenRates] = useState<boolean | null>(null);
  useEffect(() => {
    try {
      setSeenRates(window.localStorage.getItem(RATES_ACK) === "1");
    } catch {
      // Private mode or storage disabled. Treat as seen rather than showing an
      // undismissable banner on every visit.
      setSeenRates(true);
    }
  }, []);

  const [showPrefs, setShowPrefs] = useState(false);
  const [off, setOff] = useState(optedOut);
  const [sms, setSms] = useState(smsOptIn);

  const ackRates = () => {
    try {
      window.localStorage.setItem(RATES_ACK, "1");
    } catch {
      // Nothing to do — the acknowledgement just will not persist.
    }
    setSeenRates(true);
  };

  // Load a thread when it is opened, and mark it read — opening IS reading,
  // so the badge should clear without a second action.
  useEffect(() => {
    if (!openId) {
      setView(null);
      atNewest.current = true;
      return;
    }
    let live = true;
    if (dock) put({ at: "", error: "" });
    const shut = () => {
      if (live && dock) { setOpenId(null); put({ at: "", error: "This conversation did not open. Check the signal, then press it again." }); }
    };
    // Both caught: somebody who opens a conversation and taps away before it
    // has loaded leaves a request Safari REJECTS ("Load failed") where
    // Chromium drops it. Nothing was lost — the thread loads when it is next
    // opened, and is marked read then.
    readThread(openId, dock !== null)
      .then((v) => {
        if (!live) return;
        setView(v);
        if (v) markThreadRead(openId).catch(() => {});
        else shut();
      })
      .catch(shut);
    return () => {
      live = false;
    };
  }, [openId, dock]);

  // A conversation is read from the bottom, like every other one.
  useEffect(() => {
    if (!dock) endRef.current?.scrollIntoView({ block: "end" });
  }, [view, dock]);
  // In the room the box moves and never the page, and only where the newest was already in view.
  useLayoutEffect(() => {
    if (dock && atNewest.current && boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [view, dock]);

  const post = ({ scopeKey, kind }: ThreadView) => {
    const body = draft;
    if (!body.trim() || (dock && out)) return;
    put({ at, error: "", line: "", out: true });
    start(async () => {
      const res = await answered(dock, () => sendTo(scopeKey, body, isStaff && (!dock || BROADCASTS.includes(kind))), { not: "Not sent" });
      if (!res.ok) {
        put({ at, out: false, error: res.error ?? "Couldn't send that." });
        return;
      }
      put({ at, out: false, ...(dock ? { sent: body } : { draft: "" }) });
      if (res.threadId) {
        if (!dock) setOpenId(res.threadId);
        // Read outside the press, so a good send is never called a failed one; and whoever has gone on to another conversation stays there.
        const fresh = await (dock ? readThread(res.threadId, true).catch(() => null) : readThread(res.threadId));
        if (dock && !fresh) put({ at, line: "Sent. Open this conversation again to see it." });
        setView((v) => (dock && v?.id !== fresh?.id ? v : fresh));
      }
    });
  };

  // From the press that opens a conversation its Dock says Send, off until there are words: "New message" is never under the same thumb.
  useMessagesDock(
    openId
      ? { press: view && !view.canPost ? undefined : { label: "Send", busy: out ? "Sending…" : null, off: !view || !draft.trim(), problem: error || null, onPress: () => view && post(view) }, line: line ? { says: line } : undefined }
      : composing
        ? null
        : { press: { label: "New message", problem: error || null, onPress: (room) => (room.openRow("write"), put({ at, error: "" }), setComposing(true)) } },
  );

  if (openId && view) {
    return (
      <div className="card elev-sm" style={{ gap: 0, padding: 0, overflow: "hidden" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "12px 14px",
            borderBottom: "1px solid var(--color-divider)",
          }}
        >
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: "4px 10px" }}
            onClick={() => (put({ at, line: "" }), setOpenId(null))}
            data-reads={dock ? "" : undefined}
          >
            <Icon name="arrow-left" /> Back
          </button>
          <Icon name={KIND_ICON[view.kind] ?? "ph ph-chat-circle"} style={{ color: "var(--color-accent-200)" }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14.5, fontWeight: 600 }}>{view.title}</div>
            {/* The second line says what kind of audience this is — "Flight A"
                over "Your flight". For the broadcast scopes the thread has no
                name of its own and the two are the same string, which printed
                "Players only" twice. */}
            {view.label !== view.title && (
              <div className="text-muted" style={{ fontSize: 13 }}>{view.label}</div>
            )}
          </div>
        </div>

        <div
          ref={boxRef}
          className={dock ? "r-thread" : undefined}
          onScroll={(e) => (atNewest.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 24)}
          style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10, maxHeight: dock ? undefined : 520, overflowY: "auto" }}
        >
          {view.messages.length === 0 && (
            <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
              Nothing here yet. Say something.
            </p>
          )}
          {view.messages.map((m) => (
            <div
              key={m.id}
              style={{
                alignSelf: m.mine ? "flex-end" : "flex-start",
                maxWidth: "78%",
                background: m.mine ? "var(--color-accent-300)" : "var(--color-surface-2)",
                color: m.mine ? "var(--color-on-accent)" : "var(--color-text)",
                borderRadius: 12,
                padding: "8px 11px",
              }}
            >
              {!m.mine && (
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--color-text-muted)", marginBottom: 2 }}>
                  {m.authorName || "A player"}
                  {/* S8: written through a guest's player link. */}
                  {m.guest && (
                    <span data-guest-marker style={{ fontWeight: 600, marginLeft: 6 }}>
                      Guest
                    </span>
                  )}
                </div>
              )}
              <div data-authored style={{ fontSize: 13.5, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>{m.body}</div>
              <div style={{ fontSize: 13, color: m.mine ? "var(--color-on-accent)" : "var(--color-text-muted)", marginTop: 3, textAlign: "right" }}>
                {when(m.createdAt, locale, now)}
              </div>
            </div>
          ))}
          <div ref={endRef} />
        </div>

        {dock?.archived ? null : view.canPost ? (
          <div style={{ borderTop: "1px solid var(--color-divider)", padding: 10, display: "flex", gap: 8 }}>
            <textarea
              value={draft}
              onChange={(e) => put({ at, draft: e.target.value })}
              onKeyDown={(e) => {
                // Enter sends, Shift+Enter is a new line — what every other
                // messaging app on the phone in their pocket does.
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  post(view);
                }
              }}
              rows={1}
              placeholder="Message…"
              style={{
                flex: 1,
                resize: "none",
                background: "var(--color-surface-2)",
                border: "1px solid var(--color-divider)",
                borderRadius: 9,
                color: "var(--color-text)",
                padding: "8px 10px",
                fontSize: 13.5,
                fontFamily: "inherit",
              }}
            />
            {!dock && (
              <button type="button" className="btn btn-primary" disabled={pending} onClick={() => post(view)}>
                {pending ? "…" : "Send"}
              </button>
            )}
          </div>
        ) : (
          <ReplyClosed mutedWords={view.mutedWords} organizer={organizer} />
        )}
        {error && !dock && (
          <p style={{ color: "var(--color-danger)", fontSize: 13, margin: 0, padding: "0 14px 10px" }}>{error}</p>
        )}
      </div>
    );
  }

  const notice = seenRates === false && <FirstUseNotice onDismiss={ackRates} />;
  // Over the list today; in the room under it, the notice last, so nothing that comes late stands over what is pressed.
  const besideTheList = (
    <>
      {!dock && notice}

      <div className={dock ? "r-quiet" : undefined} style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap", alignItems: "center" }}>
        {!dock && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setComposeTarget("");
              setComposing((v) => !v);
            }}
          >
            <Icon name="plus" /> New message
          </button>
        )}
        {/* Message the organizer: every player has it, member or guest alike (J39/J40 PR 2). */}
        {deskKey && !isStaff && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setComposeTarget(deskKey);
              setComposing(true);
            }}
          >
            <Icon name="chat-circle-dots" /> Message the {organizer}
          </button>
        )}
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setShowPrefs((v) => !v)}
          aria-expanded={showPrefs}
        >
          <Icon name="sliders-horizontal" /> Message settings
        </button>
      </div>

      {showPrefs && (
        <OptOutPanel
          optedOut={off}
          onChange={setOff}
          smsOptIn={sms}
          onSmsChange={setSms}
          organizer={organizer}
          surface={surface}
          canText={!guest}
        />
      )}
      {dock && notice}
    </>
  );

  return (
    <>
      {!dock && besideTheList}

      {composing && (
        <ComposePanel
          key={composeTarget || "compose"}
          composable={composable}
          people={people}
          isStaff={isStaff}
          initialTarget={composeTarget}
          mutedWords={mutedWords}
          onOpen={(id, line) => {
            put({ at: id, line });
            setComposing(false);
            setOpenId(id);
          }}
          onCancel={() => setComposing(false)}
        />
      )}

      {/* In the room the composer stands alone: its Cancel brings the list back. */}
      {!(dock && composing) && <div className="card elev-sm" style={{ gap: 0, padding: 0, overflow: "hidden" }}>
        {threads.length === 0 && (
          <p className="text-muted" style={{ fontSize: 14, margin: 0, padding: 16 }}>
            {dock ? "No conversations yet." : "No conversations yet — start one above."}
          </p>
        )}
        {threads.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setOpenId(t.id)}
            data-reads={dock ? "" : undefined}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              width: "100%",
              textAlign: "left",
              padding: "12px 14px",
              background: "transparent",
              border: "none",
              borderBottom: "1px solid var(--color-divider)",
              cursor: "pointer",
              color: "var(--color-text)",
            }}
          >
            <Icon name={KIND_ICON[t.kind] ?? "ph ph-chat-circle"}
              style={{ fontSize: 20, color: "var(--color-accent-200)", width: 22, flex: "none" }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: t.unread > 0 ? 700 : 500 }}>{t.title}</span>
                {/* Same as the open thread's header: the broadcast scopes have
                    no name of their own, so title and label are one string. */}
                {t.label !== t.title && (
                  <span className="text-muted" style={{ fontSize: 13 }}>{t.label}</span>
                )}
              </div>
              <div className="text-muted" style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {t.preview || "No messages yet"}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "none" }}>
              <span className="text-muted" style={{ fontSize: 13 }}>{when(t.lastMessageAt, locale, now)}</span>
              {t.unread > 0 && (
                <span
                  style={{
                    background: "var(--color-accent-300)",
                    color: "var(--color-on-accent)",
                    borderRadius: 999,
                    fontSize: 13,
                    fontWeight: 700,
                    padding: "1px 7px",
                  }}
                >
                  {t.unread}
                </span>
              )}
            </div>
          </button>
        ))}
      </div>}
      {dock && !composing && besideTheList}
    </>
  );
}

/**
 * Turning direct messages off.
 *
 * The scope of the switch is spelled out rather than left to be discovered,
 * because the thing people are actually worried about — missing their tee
 * time — is exactly what this does NOT do. An opt-out that silences the
 * organizer would be one nobody could safely use, so it stops other players
 * and leaves the tournament's own announcements alone.
 */
function OptOutPanel({
  optedOut,
  onChange,
  smsOptIn,
  onSmsChange,
  organizer,
  surface = "console",
  canText = true,
}: {
  optedOut: boolean;
  onChange: (v: boolean) => void;
  smsOptIn: boolean;
  onSmsChange: (v: boolean) => void;
  organizer: string;
  surface?: "player" | "console";
  canText?: boolean;
}) {
  const dock = useContext(MessagesDock);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const toggle = (next: boolean) => {
    setError("");
    start(async () => {
      const res = await answered(dock, () => setMyMessagesOptOut(next, surface), { nothingTyped: true });
      if (!res.ok) {
        setError(res.error ?? "Couldn't save that.");
        return;
      }
      onChange(next);
    });
  };

  const toggleSms = (next: boolean) => {
    setError("");
    start(async () => {
      const res = await answered(dock, () => setMySmsOptIn(next), { nothingTyped: true });
      if (!res.ok) {
        setError(res.error ?? "Couldn't save that.");
        return;
      }
      onSmsChange(next);
    });
  };

  return (
    <div className="card elev-sm" style={{ gap: 10, marginBottom: 12 }}>
      <span className="card-kicker">Message settings</span>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={optedOut}
          disabled={pending}
          onChange={(e) => toggle(e.target.checked)}
          style={{ marginTop: 3, accentColor: "var(--color-accent)" }}
        />
        <span>
          <span style={{ fontSize: 14, fontWeight: 500, display: "block" }}>
            Don&rsquo;t let other players message me directly
          </span>
          <span className="text-muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
            Nobody can start a private conversation with you.
          </span>
        </span>
      </label>
      <p className="text-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.6 }}>
        <Icon name="info" style={{ marginRight: 5 }} />
        Your {organizer} can still reach you. Tee times, delays and changes of venue go to the whole
        tournament or your flight, and this setting deliberately doesn&rsquo;t touch those — turning
        it on should never cost you your tee time.
      </p>

      {/* Separate switch, and off until it is ticked. Handing over a phone
          number so an organizer can ring you is not agreeing to bulk texts,
          and treating those as the same thing is what gets an SMS programme
          shut down. */}
      {canText && (
      <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 10 }}>
        <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={smsOptIn}
            disabled={pending}
            onChange={(e) => toggleSms(e.target.checked)}
            style={{ marginTop: 3, accentColor: "var(--color-accent)" }}
          />
          <span>
            <span style={{ fontSize: 14, fontWeight: 500, display: "block" }}>
              Also text me tournament announcements
            </span>
            <span className="text-muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
              Only what your {organizer} sends to the whole tournament, your flight or your round —
              never chat from your group, and never a direct message. Standard message and data
              rates from your carrier apply. Reply STOP to any text to turn this off.
            </span>
          </span>
        </label>
      </div>
      )}
      {error && <p style={{ color: "var(--color-danger)", fontSize: 13, margin: 0 }}>{error}</p>}
    </div>
  );
}

/** Pick who to write to: a level, or a person. */
/** Scopes a text can go to at all — mirrors SMS_BROADCAST_SCOPES on the
 *  server, which is the authority. A chat scope never texts. */
const SMS_KINDS = ["club", "event", "players", "flight", "round", "team"];

/**
 * Exported so the render tests can reach it at all.
 *
 * It only appears when `composing` is true, which is local state in the parent
 * — so a static render of `MessagesClient` never contains this panel and every
 * assertion about it would be vacuous. Same reason `ImportSummary` is exported
 * from `RosterClient`.
 */
export function ComposePanel({
  composable,
  people,
  onOpen,
  onCancel,
  isStaff,
  initialTarget = "",
  mutedWords = "",
}: {
  composable: { key: string; label: string; kind: string; empty?: boolean }[];
  /** Who can be messaged: a name, and their entry in this tournament — never an address. */
  people: { name: string; id: string }[];
  onOpen: (threadId: string, line: string) => void;
  /** The Dock's Cancel, in the room. */
  onCancel?: () => void;
  isStaff: boolean;
  /** The scope to open on (the desk, for "Message the organizer"), when it is one of `composable`. */
  initialTarget?: string;
  /**
   * A muted guest (S8): their picker holds only the desk, so the card SAYS why the
   * round is not there, rather than leaving it to be noticed missing.
   */
  mutedWords?: string;
}) {
  const dock = useContext(MessagesDock);
  const [body, setBody] = useState("");
  // Opens on THIS TOURNAMENT where that is somewhere the writer may post, not on the first group in
  // the list. The first is the whole club, and a message cannot be called back: an organizer on a
  // tournament's Messages screen, moving the tee times, was one press from telling every member.
  const [target, setTarget] = useState(
    (composable.find((c) => c.key === initialTarget) ?? composable.find((c) => c.kind === "event") ?? composable[0])?.key ?? "",
  );
  const [person, setPerson] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const [alsoText, setAlsoText] = useState(false);
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof previewSmsBroadcast>>>(null);
  const kind = composable.find((c) => c.key === target)?.kind ?? "";
  const canText = isStaff && !person && SMS_KINDS.includes(kind);
  // Which of the two selects wins, and what that costs — resolved in one place
  // rather than inferred from the word "…or" inside a placeholder.
  const audience = messageAudience({
    personName: people.find((p) => p.id === person)?.name ?? "",
    scopeLabel: composable.find((c) => c.key === target)?.label ?? "",
    alsoText,
  });

  // The estimate, refreshed as they type. Debounced because it counts the
  // audience server-side, and an organizer typing a paragraph should not run
  // that on every keystroke.
  useEffect(() => {
    if (!alsoText || !canText || !body.trim()) {
      setPlan(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      previewSmsBroadcast(target, body)
        .then((p) => {
          if (live) setPlan(p);
        })
        // A preview that did not arrive is no preview; Send asks again itself.
        .catch(() => {});
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [alsoText, canText, target, body]);

  const send = () => {
    if (!body.trim()) {
      setError("Type a message first.");
      return;
    }
    setError("");
    start(async () => {
      // A named person means a direct conversation; otherwise it is a level.
      // Opening a direct thread carries the first message with it, because the
      // membership that makes the thread visible does not exist until it has
      // been created.
      const res = await answered<PostResult & { texted?: number; failed?: number }>(
        dock,
        () => (person ? startDirectThread([person], body) : alsoText && canText ? broadcastWithText(target, body) : sendTo(target, body, isStaff && (!dock || BROADCASTS.includes(kind)))),
        { not: "Not sent" },
      );
      if (!res.ok) {
        setError(res.error ?? "Couldn't send that.");
        return;
      }
      setBody("");
      if (res.threadId) onOpen(res.threadId, res.texted === undefined ? "" : `Sent in the app. Texts: ${res.texted} sent, ${res.failed ?? 0} failed.`);
    });
  };

  const sends = alsoText && canText ? "Send + text" : "Send";
  useMessagesDock({ save: { label: sends, dirty: body !== "", busy: pending ? "Sending…" : null, problem: error || null, onSave: send, onCancel: () => onCancel?.() } });

  return (
    <div className="card elev-sm" style={{ gap: 10, marginBottom: 12 }}>
      {mutedWords && (
        <p data-muted-note style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
          <Icon name="info" /> {mutedWords}
        </p>
      )}
      <span className="card-kicker">Who is this for?</span>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <select
          aria-label="Send to a group"
          value={person ? "" : target}
          onChange={(e) => {
            setTarget(e.target.value);
            setPerson("");
          }}
          style={{
            background: "var(--color-surface-2)",
            border: "1px solid var(--color-divider)",
            borderRadius: 8,
            color: "var(--color-text)",
            padding: "7px 9px",
            fontSize: 13,
          }}
        >
          {composable.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        {/* No one to pick (a player link starts no direct conversation, D7): no picker drawn. */}
        {people.length > 0 && (
        <select
          aria-label="…or send to one person"
          value={person}
          onChange={(e) => setPerson(e.target.value)}
          style={{
            background: "var(--color-surface-2)",
            border: "1px solid var(--color-divider)",
            borderRadius: 8,
            color: "var(--color-text)",
            padding: "7px 9px",
            fontSize: 13,
          }}
        >
          <option value="">…or one person</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        )}
      </div>

      {/* The answer to the heading, in words.
          Two selects and the word "…or" left it to be inferred, and picking a
          person sets the first select to "" — a value none of its options
          carries, so it renders BLANK. The card asked "Who is this for?" and
          then showed nothing selected while a real answer was in force. */}
      <p className={dock ? "text-muted r-going" : "text-muted"} style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
        {audience.lead}
        <b>{audience.said}</b>
        {audience.detail ? ` ${audience.detail}` : "."}
        {dock && !person && composable.find((c) => c.key === target)?.empty ? " Nobody is in it yet." : ""}
      </p>
      <textarea
        value={body}
        // "Type a message first." stayed on the card under a message that had been typed.
        onChange={(e) => {
          setBody(e.target.value);
          if (error) setError("");
        }}
        rows={3}
        placeholder="Message…"
        style={{
          background: "var(--color-surface-2)",
          border: "1px solid var(--color-divider)",
          borderRadius: 9,
          color: "var(--color-text)",
          padding: "9px 10px",
          fontSize: 13.5,
          fontFamily: "inherit",
          resize: "vertical",
        }}
      />
      {canText && (
        <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 10 }}>
          <label style={{ display: "flex", alignItems: "flex-start", gap: 9, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={alsoText}
              onChange={(e) => setAlsoText(e.target.checked)}
              style={{ marginTop: 3, accentColor: "var(--color-accent)" }}
            />
            <span>
              <span style={{ fontSize: 13.5, fontWeight: 500, display: "block" }}>
                Also send this as a text
              </span>
              <span className="text-muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
                Goes only to people who have agreed to texts. Everyone gets it in the app either
                way.
              </span>
            </span>
          </label>

          {/* The estimate before the send, not the invoice after it. Segments
              rather than messages, because that is what is actually billed —
              one curly apostrophe can double it. */}
          {alsoText && plan && (
            <div
              style={{
                marginTop: 8,
                padding: "8px 10px",
                borderRadius: 8,
                background: "var(--color-surface-2)",
                fontSize: 13,
                lineHeight: 1.7,
              }}
            >
              {!plan.configured ? (
                <span style={{ color: "var(--color-danger)" }}>{plan.problem}</span>
              ) : plan.recipients === 0 ? (
                <span>
                  Nobody has agreed to texts yet, so this will only go out in the app. Players turn
                  texts on under Message settings.
                </span>
              ) : (
                <>
                  <b>
                    {plan.recipients} {plan.recipients === 1 ? "person" : "people"} · {plan.segmentsEach}{" "}
                    {plan.segmentsEach === 1 ? "segment" : "segments"} each · {plan.totalSegments} billed
                    {plan.costLabel ? ` · ${plan.costLabel}` : ""}
                  </b>
                  {plan.truncated && (
                    <div style={{ color: "var(--color-danger)" }}>
                      Too long for a text — it will be shortened. The full message still appears in
                      the app.
                    </div>
                  )}
                  {plan.skipped.length > 0 && (
                    <div className="text-muted">
                      {plan.skipped.length} not texted (
                      {[...new Set(plan.skipped.map((s) => s.reason))].join(", ")}).
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* The whole "also send this as a text" block is gated on `canText`,
          which is false the moment a person is picked — so an organizer who
          ticked the box and then narrowed to one person watched the control
          disappear with the tick still set, and the text silently does not go.
          The button even reverts from "Send + text" to "Send" without a word.
          Said outright, because the consequence is that somebody does not get
          the message they were promised. */}
      {isStaff && audience.textNote && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
          <Icon name="info" /> {audience.textNote}
        </p>
      )}

      {!dock && error && <p style={{ color: "var(--color-danger)", fontSize: 13, margin: 0 }}>{error}</p>}
      {!dock && (
        <div>
          <button type="button" className="btn btn-primary" disabled={pending} onClick={send}>
            {pending ? "Sending…" : sends}
          </button>
        </div>
      )}
    </div>
  );
}
