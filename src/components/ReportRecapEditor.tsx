"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveReportRecap } from "@/app/actions/cup";
import { pressFailure } from "@/lib/domain/shown-event";
import { FORM_MAY_NOT_HAVE_SAVED, STILL_TO_SAVE } from "@/lib/domain/typed-box";
import { useStoredFacts } from "./useStoredFacts";

/**
 * The organizer writes the final report's story in their own words: the
 * weather, the delay, the shot everybody will talk about — what the results
 * cannot say. Left empty, the report tells the story from the results.
 */
export function ReportRecapEditor({ recap }: { recap: string }) {
  const router = useRouter();
  // Kept without the spaces round it.
  const facts = useStoredFacts({ story: recap.trim() });
  /** What is being written, or null: the box holds what the club does. */
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? facts.now.story;
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const changed = facts.owes("story", text.trim());

  const save = (value: string) =>
    start(async () => {
      setMessage(null);
      let r: { ok: boolean; error?: string };
      try {
        r = await facts.send({ story: value.trim() }, () => saveReportRecap(value));
      } catch (e) {
        setMessage({ ok: false, text: pressFailure(e, FORM_MAY_NOT_HAVE_SAVED) });
        return;
      }
      if (!r.ok) {
        setMessage({ ok: false, text: r.error ?? "The story wasn't saved. Try again." });
        return;
      }
      // What was written while it was saving stays in the box.
      setTyped((now) => (now === typed ? null : now));
      setMessage({ ok: true, text: value.trim() ? "Story saved." : "The report tells the story from the results again." });
      router.refresh();
    });

  return (
    <div className="card elev-sm" style={{ maxWidth: "70ch" }}>
      <label htmlFor="report-recap" style={{ display: "block", fontWeight: 600, marginBottom: 4 }}>
        The story
      </label>
      <p className="text-muted" style={{ margin: "0 0 10px", fontSize: 13.5, lineHeight: 1.55 }}>
        Write it in your own words — a blank line starts a new paragraph. Leave it empty and the report tells the story
        from the results.
      </p>
      <textarea
        id="report-recap"
        value={text}
        onChange={(e) => {
          setTyped(e.target.value);
          setMessage((said) => (said?.ok ? null : said));
        }}
        rows={7}
        maxLength={4000}
        style={{ width: "100%", fontSize: 15, lineHeight: 1.55 }}
      />
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
        <button type="button" className="btn btn-primary" disabled={pending || !changed} style={{ minHeight: 44 }} onClick={() => save(text)}>
          {pending ? "Saving…" : "Save the story"}
        </button>
        {(facts.now.story || facts.unsure("story")) && (
          <button type="button" className="btn" disabled={pending} style={{ minHeight: 44 }} onClick={() => save("")}>
            Use the results&rsquo; story
          </button>
        )}
        {message && (
          <span role={message.ok ? "status" : "alert"} style={{ fontSize: 13.5, color: message.ok ? "var(--color-text)" : "var(--color-danger)" }}>
            {message.text}
            {message.ok && changed && ` ${STILL_TO_SAVE}`}
          </span>
        )}
      </div>
    </div>
  );
}
