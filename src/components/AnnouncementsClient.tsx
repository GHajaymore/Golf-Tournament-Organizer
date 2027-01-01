"use client";
import { useContext, useId, useRef, useState, useTransition } from "react";
import { addAnnouncement, toggleAnnouncementPin, removeAnnouncement } from "@/app/actions/tournament";
import { DraftAssistant } from "@/components/DraftAssistant";
import { postRefusalFor, refusalAfterEdit, type AnnouncementField } from "@/lib/domain/announcement-post";
import { ConfirmButton } from "./ConfirmButton";
import { SaveState, useSaveStatus } from "./SaveState";
import { Icon } from "./Icon";
import { answered, MessagesDock, useMessagesDock } from "./messages/messages-dock";

export interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  when: string;
}

export function AnnouncementsClient({
  items,
  aiAvailable = true,
}: {
  items: AnnouncementRow[];
  /** False when this club's plan doesn't include drafting. */
  aiAvailable?: boolean;
}) {
  const fid = useId();
  const dock = useContext(MessagesDock);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pinned, setPinned] = useState(false);
  // A refusal names its field and is drawn under THAT field (B155). One with no field (a pin that failed, the rate
  // limit) is about the notice as a whole and stays under the title, where every refusal used to sit.
  const [refusal, setRefusal] = useState<{ error: string; field?: AnnouncementField } | null>(null);
  const [pending, startTransition] = useTransition();
  const saveStatus = useSaveStatus(pending, refusal?.error ?? null);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // In the room a refusal about the whole notice, or a pin, is the Dock's to say.
  const wholeRefusal = dock && refusal && !refusal.field ? refusal : null;
  const titleRefusal = refusal && refusal.field !== "body" && !wholeRefusal ? refusal : null;
  const bodyRefusal = refusal?.field === "body" ? refusal : null;
  const refuse = (r: { error: string; field?: AnnouncementField }) => {
    setRefusal(r);
    if (!dock || r.field) (r.field === "body" ? bodyRef : titleRef).current?.focus();
  };

  const submit = () => {
    // The reason, not silence. The button stays ENABLED so that pressing it
    // produces the explanation — a disabled button on a phone gives no
    // feedback at all, which is the fault this replaces rather than a fix
    // for it.
    const why = postRefusalFor(title, body);
    if (why) {
      refuse(why);
      return;
    }
    setRefusal(null);
    startTransition(async () => {
      const res = await answered(dock, () => addAnnouncement(title, body, pinned), { not: "Not posted" });
      // Said where the press was, and the words kept: a refused post must not be wiped.
      if (!res.ok) {
        refuse(res);
        return;
      }
      setTitle("");
      setBody("");
      setPinned(false);
    });
  };

  useMessagesDock({ press: { label: "Post", off: pending, problem: wholeRefusal?.error ?? null, onPress: submit } });

  return (
    <>
      <div className="card elev-sm" style={{ marginBottom: 16, gap: 12 }}>
        <span className="card-title" style={{ fontSize: 15 }}>Post an announcement</span>
        <div className="field">
          <label htmlFor={`${fid}-title`}>Title</label>
          <input
            id={`${fid}-title`}
            ref={titleRef}
            className="input"
            placeholder="e.g. Round 2 tee times posted"
            value={title}
            aria-invalid={titleRefusal ? true : undefined}
            aria-describedby={titleRefusal ? "announcement-refusal" : undefined}
            onChange={(e) => {
              setTitle(e.target.value);
              // Clears as soon as they act on it, rather than sitting there
              // still accusing a field that now has a title in it. This box's
              // own refusal only (and a whole-notice one): the message's stays.
              setRefusal((r) => refusalAfterEdit(r, "title"));
            }}
          />
          {titleRefusal && (
            <span
              id="announcement-refusal"
              role="alert"
              style={{ fontSize: 13, color: "var(--color-danger)", marginTop: 4 }}
            >
              {titleRefusal.error}
            </span>
          )}
        </div>
        <div className="field">
          <label htmlFor={`${fid}-body`}>Message (optional)</label>
          <textarea
            id={`${fid}-body`}
            ref={bodyRef}
            className="input"
            rows={3}
            placeholder="Details players should know…"
            value={body}
            aria-invalid={bodyRefusal ? true : undefined}
            aria-describedby={bodyRefusal ? "announcement-body-refusal" : undefined}
            onChange={(e) => {
              setBody(e.target.value);
              setRefusal((r) => refusalAfterEdit(r, "body"));
            }}
          />
          {bodyRefusal && (
            <span
              id="announcement-body-refusal"
              role="alert"
              style={{ fontSize: 13, color: "var(--color-danger)", marginTop: 4 }}
            >
              {bodyRefusal.error}
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
            Pin to the top of players&rsquo; Today screen
          </label>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <SaveState status={saveStatus} label="Posted" />
            {!dock && (
              <button type="button" className="btn btn-primary" disabled={pending} onClick={submit}>
                <Icon name="megaphone" /> Post
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Below the composer, not above it. Writing the announcement yourself
          stays the obvious path; drafting is the shortcut you reach for when
          you don't fancy writing it. */}
      <DraftAssistant
        available={aiAvailable}
        onUse={(text, suggested) => {
          setBody(text);
          // Only fills an empty title. An organizer who already typed one has
          // said what this post is about, and overwriting it would be the tool
          // deciding it knows better.
          if (!title.trim()) setTitle(suggested);
          if (dock) bodyRef.current?.focus();
          else window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {items.map((a) => (
          <div key={a.id} className="card elev-sm" style={{ gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {a.pinned && <span className="tag tag-accent"><Icon name="push-pin" /> Pinned</span>}
              <span style={{ fontWeight: 600, fontSize: 15 }}>{a.title}</span>
              <span className="text-muted" style={{ fontSize: 13 }}>· {a.when}</span>
              <div style={{ flex: 1 }} />
              <button
                type="button"
                className="btn btn-icon"
                title={a.pinned ? "Unpin" : "Pin"}
                // Named with the post it acts on: a list of posts read aloud
                // was "Pin, Delete, Pin, Delete" with no way to tell whose.
                aria-label={`${a.pinned ? "Unpin" : "Pin"} “${a.title}”`}
                aria-pressed={a.pinned}
                disabled={pending}
                onClick={() => {
                  setRefusal(null);
                  startTransition(() => answered(dock, () => toggleAnnouncementPin(a.id, !a.pinned), { nothingTyped: true }).then((r) => { if (!r.ok) setRefusal({ error: r.error }); }));
                }}
              >
                <Icon name={a.pinned ? "ph-fill ph-push-pin" : "ph ph-push-pin"} />
              </button>
              {/* Two taps, not one.
                  Pin and Delete were two unlabelled 34px icons eight pixels
                  apart on a phone — one of them harmless, the other a hard
                  `deleteMany` with no undo and nothing to reconstruct the post
                  from. Missing Pin by a thumb's width destroyed the notice.
                  Same shape as the money ledger's Remove, and for the same
                  reason. */}
              <ConfirmButton
                title={`Delete “${a.title}”`}
                confirmLabel="Delete it"
                disabled={pending}
                onConfirm={() => {
                  setRefusal(null);
                  startTransition(() => answered(dock, () => removeAnnouncement(a.id), { not: "Not deleted", nothingTyped: true }).then((r) => { if (!r.ok) setRefusal({ error: r.error }); }));
                }}
              />
            </div>
            {a.body && <p className="text-muted" style={{ fontSize: 13, margin: 0, whiteSpace: "pre-wrap" }}>{a.body}</p>}
          </div>
        ))}
        {items.length === 0 && (
          <div className="card elev-sm">
            <span className="text-muted" style={{ fontSize: 13 }}>
              No announcements yet. Posts appear on every player&rsquo;s dashboard.
            </span>
          </div>
        )}
      </div>
    </>
  );
}
