"use client";
import { useState } from "react";
import { postCommentary, deleteCommentary, suggestCommentary } from "@/app/actions/commentary";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import { RefusalLine } from "./RefusalLine";
import { inWords, useAction } from "./useAction";
import { commentarySource } from "@/lib/domain/commentary-source";

export interface CommentaryItem {
  id: string;
  author: string;
  text: string;
  source: string;
  when: string;
}

export function CommentaryPanel({
  items,
  canPost,
  aiAvailable = true,
  meteredTier,
}: {
  items: CommentaryItem[];
  canPost: boolean;
  /** False when this club's plan doesn't include drafting. */
  aiAvailable?: boolean;
  /**
   * The plan the drafting comes with (`METERED_TIER`), handed in by the server page: this file is a client component and
   * `lib/plans` is 70 KB of plan copy a phone on the leaderboard would otherwise download to read one word (B180).
   */
  meteredTier: string;
}) {
  const [text, setText] = useState("");
  // The line as the assistant drafted it, kept so the post can say whether
  // what goes up is that line or the organizer's own — see `commentarySource`.
  const [drafted, setDrafted] = useState("");
  const [busy, setBusy] = useState(false);
  const { pending, run, refusedAt } = useAction();

  const draftAi = () => {
    setBusy(true);
    run(async () => {
      const res = await inWords(async () => ({ ok: true as const, ...(await suggestCommentary()) }), { not: "Not drafted" });
      setBusy(false);
      if (res.ok && res.text) {
        setText(res.text);
        setDrafted(res.text);
      }
      return res;
    }, undefined, "box");
  };
  // The words stay in the box until the club has them: a lost signal used to take them, and the screen with them.
  const post = () =>
    run(
      // Posted as it was drafted, it is the assistant's line and is tagged as one; changed, it is the organizer's.
      () => inWords(async () => { await postCommentary(text, commentarySource(text, drafted)); return { ok: true }; }, { not: "Not posted" }),
      // Only the words that were posted: what was typed while they were on their way is the next line.
      () => { setText((now) => (now === text ? "" : now)); setDrafted(""); },
      "box",
    );

  return (
    <div className="card elev-sm">
      <div className="card-head">
        <span className="card-title" style={{ fontSize: 15 }}>
          <Icon name="megaphone" style={{ marginRight: 6, color: "var(--color-accent-200)" }} />
          Commentary
        </span>
      </div>

      {canPost && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}>
          <textarea
            className="input"
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Post an update, milestone or highlight…"
            aria-label="Commentary update"
            style={{ resize: "vertical", fontFamily: "inherit" }}
          />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {/* Left in place and disabled rather than removed: a greyed
                button with a reason is how somebody learns the feature is
                there.

                The reason used to be in a `title`, and the comment here
                defended that — "hovering answers 'why can't I click this'
                without a second surface". Hovering does not happen on a phone,
                and the sentence was never announced. There was a second
                surface anyway, reading "On the paid plan"; it just said less
                than the tooltip did. One surface now, carrying the whole
                sentence including what to do meanwhile. */}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={pending || !aiAvailable}
              onClick={draftAi}
            >
              <Icon name={aiAvailable ? "ph ph-sparkle" : "ph ph-lock-simple"} />{" "}
              {busy ? "Drafting…" : "AjAi draft"}
            </button>
            {!aiAvailable && (
              <span className="text-muted" style={{ fontSize: 13, alignSelf: "center" }}>
                Drafting is coming with {meteredTier} — write your own line for now.
              </span>
            )}
            <div style={{ flex: 1 }} />
            <button
              type="button"
              className="btn btn-primary"
              disabled={pending || !text.trim()}
              onClick={post}
            >
              <Icon name="paper-plane-tilt" /> Post
            </button>
          </div>
          <RefusalLine words={refusedAt("box")} />
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
        {items.length === 0 && (
          <span className="text-muted" style={{ fontSize: 13 }}>No commentary yet.</span>
        )}
        {items.map((c) => (
          <div key={c.id} style={{ display: "flex", gap: 10, fontSize: 13, padding: "8px 0", borderBottom: "1px solid var(--color-divider)" }}>
            <div style={{ flex: 1 }}>
              <div>{c.text}</div>
              <div className="text-muted" style={{ fontSize: 13, marginTop: 2, display: "flex", alignItems: "center", gap: 6 }}>
                {/* 10.5px, not 9. `.tag` is designed at 11 and this shrank it
                    to nine — small enough to be unreadable outdoors, on the one
                    label that tells a reader a machine wrote the line. */}
                {/* The stored value stays "ai" — this is the label a reader sees, not
                    the data. Renaming the column would be a migration for a word. */}
                {c.source === "ai" && <span className="tag tag-accent" style={{ fontSize: 13, padding: "1px 6px" }}>AjAi</span>}
                {c.author} · {c.when}
              </div>
              <RefusalLine words={refusedAt(c.id)} />
            </div>
            {/* Was a 26x26 unlabelled × — well under the platform touch
                minimum, and wired straight to a delete. The confirm pair that
                replaces it carries its own 44px targets. */}
            {canPost && (
              <ConfirmButton
                icon="x"
                title="Delete this line"
                confirmLabel="Delete it"
                disabled={pending}
                onConfirm={() => run(() => inWords(async () => { await deleteCommentary(c.id); return { ok: true }; }, { not: "Not deleted", nothingTyped: true }), undefined, c.id)}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
