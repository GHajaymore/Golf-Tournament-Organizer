"use client";
import { useRef, useState, useTransition } from "react";
import type { MemberImportResult } from "@/app/actions/roster";
import type { ImportAnswers, ImportQuestion, Shown } from "@/lib/domain/import-answers";
import { NAMES_IN_SIGHT } from "@/lib/domain/import-notes";
import { ImportSummary } from "./RosterClient";
import { importMembers } from "./import-press";

/**
 * THE MEMBER IMPORT ASKS, ON THE SCREEN IT WAS PRESSED ON (design of 20 Dec 2026, section 3; the product ruling's words).
 *
 * Members, Entries and the draw each have an Import; all three use this. A row the import cannot place comes back as a
 * question, and nothing about that person has changed. NOTHING IS KEPT: the file's text and her answers are held here,
 * in memory, and sent again with the answers; closing the page leaves nothing behind. So a second file chosen while a
 * question is open says FIRST what was left unchanged, by name: a question never disappears unsaid.
 *
 * Drawn now: the one question for the whole list (the ruling's section 1: one member of the name, a new number or ID,
 * nothing about the email against him, a move of 5.0 or less), and every other row named with what to do about it.
 * The one-row question's cards come later (piece 6); until then "Ask me one at a time" is not offered.
 */

const EMPTY: MemberImportResult = { imported: 0, updated: 0, skippedDuplicates: 0, skippedInvalid: 0, unknownColumns: [], nineReplaced: 0 };

/** The questions still open in an answer. */
const openIn = (r: MemberImportResult | null): ImportQuestion[] => r?.questions ?? [];

/** One import on one screen: the answer, what a previous file left unanswered, and the presses. */
export function useMemberImport(onRefused?: (error: string) => void) {
  const [result, setResult] = useState<MemberImportResult | null>(null);
  const [leftOpen, setLeftOpen] = useState<ImportQuestion[]>([]);
  const [pending, startTransition] = useTransition();
  // The file, while its questions are open. In memory only: it is full of addresses.
  const file = useRef<string | null>(null);

  const send = (text: string, answers?: ImportAnswers) =>
    startTransition(async () => {
      const said = await importMembers(text, answers);
      if ("result" in said) setResult(said.result);
      else if (onRefused) onRefused(said.error);
      else setResult({ ...EMPTY, error: said.error });
    });

  return {
    result,
    leftOpen,
    pending,
    /** A file chosen. What the last one still asked is said first, as left unchanged. */
    start(text: string) {
      setLeftOpen(openIn(result));
      setResult(null);
      file.current = text;
      send(text);
    },
    /** Refused before it was sent (too large): said where she pressed. */
    refuse(error: string) {
      setLeftOpen(openIn(result));
      file.current = null;
      if (onRefused) {
        setResult(null);
        onRefused(error);
      } else setResult({ ...EMPTY, error });
    },
    /** Her answers, sent with the file they are about. */
    answer(rows: ImportAnswers["rows"]) {
      if (!file.current || !result) return;
      send(file.current, { renumbered: !!result.renumbered, rows });
    },
    /** "Leave them as they are": nothing more is sent, and what is left unchanged is said. */
    leave() {
      setLeftOpen(openIn(result));
      setResult(null);
      file.current = null;
    },
    dismiss() {
      setResult(null);
      setLeftOpen([]);
      file.current = null;
    },
  };
}

/** The import's answer on the screen: what a previous file left, the counts, the questions, the notes. */
export function MemberImportAnswer({ state }: { state: ReturnType<typeof useMemberImport> }) {
  const { result, leftOpen, pending } = state;
  return (
    <>
      {leftOpen.length > 0 && <LeftUnchanged questions={leftOpen} onDismiss={() => state.dismiss()} />}
      {result && (
        <ImportSummary result={result} onDismiss={() => state.dismiss()} onLeave={() => state.leave()}>
          {openIn(result).length > 0 && <ImportQuestions questions={openIn(result)} pending={pending} onAnswer={(rows) => state.answer(rows)} />}
        </ImportSummary>
      )}
    </>
  );
}

/** "Nothing was changed for 2 rows: Tom Hale (2)." A name asked twice is said once, with how many. */
function LeftUnchanged({ questions, onDismiss }: { questions: readonly ImportQuestion[]; onDismiss: () => void }) {
  const times = new Map<string, number>();
  for (const q of questions) times.set(q.name, (times.get(q.name) ?? 0) + 1);
  const names = [...times].map(([name, n]) => (n > 1 ? `${name} (${n})` : name)).join("; ");
  const n = questions.length;
  return (
    <div role="status" className="card" style={{ marginTop: 10, padding: "10px 12px", fontSize: 13, lineHeight: 1.5, display: "flex", gap: 10, alignItems: "flex-start" }}>
      <p style={{ margin: 0, flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
        {`Nothing was changed for ${n === 1 ? "1 row" : `${n} rows`}: ${names}. Import the same file again when you want to answer.`}
      </p>
      <button type="button" className="btn btn-ghost" onClick={onDismiss} style={{ fontSize: 13, flex: "none" }}>
        OK
      </button>
    </div>
  );
}

/** Every question of an answer: the one for the whole list first, then each other row with what to do about it. */
export function ImportQuestions({
  questions,
  pending,
  onAnswer,
}: {
  questions: readonly ImportQuestion[];
  pending: boolean;
  onAnswer: (rows: ImportAnswers["rows"]) => void;
}) {
  const list = questions.filter((q) => q.inList && q.members.length === 1);
  const rest = questions.filter((q) => !list.includes(q));
  return (
    <div style={{ display: "grid", gap: 10, marginTop: 8, minWidth: 0 }}>
      {list.length > 0 && <ListQuestion list={list} pending={pending} onAnswer={onAnswer} />}
      {rest.length > 0 && <NotYetAsked rest={rest} />}
    </div>
  );
}

/** The ruling's one question for the whole list: "200 members have a different number in this file". */
function ListQuestion({ list, pending, onAnswer }: { list: readonly ImportQuestion[]; pending: boolean; onAnswer: (rows: ImportAnswers["rows"]) => void }) {
  const [all, setAll] = useState(false);
  const n = list.length;
  // Where only handicap IDs changed, "number" reads "handicap ID" throughout.
  const idsOnly = list.every((q) => !q.says.memberNumber || q.says.memberNumber === q.members[0].memberNumber);
  const word = idsOnly ? "handicap ID" : "number";
  const change = (q: ImportQuestion) => {
    const m = q.members[0];
    const [from, to] = idsOnly ? [m.ghin, q.says.ghin] : [m.memberNumber, q.says.memberNumber];
    return `${q.name}, ${from || "none"} to ${to}`;
  };
  const shown = all ? list : list.slice(0, NAMES_IN_SIGHT);
  const yes = () => onAnswer(list.map((q) => ({ row: q.row, asked: q.asked, choice: { member: q.members[0].id } })));
  const no = () => onAnswer(list.filter((q) => q.couldBe.includes("new")).map((q) => ({ row: q.row, asked: q.asked, choice: "new" })));
  const wrap = { whiteSpace: "normal", textAlign: "left", maxWidth: "100%", height: "auto" } as const;
  return (
    <div role="group" aria-label={`${n === 1 ? "1 member has" : `${n} members have`} a different ${word} in this file`} style={{ display: "grid", gap: 6, minWidth: 0 }}>
      <strong>{`${n === 1 ? "1 member has" : `${n} members have`} a different ${word} in this file`}</strong>
      <p style={{ margin: 0 }}>
        {n === 1
          ? "The name is on your members list, but with another member number or handicap ID. Nothing has been changed for them yet."
          : "Their names are on your members list, but with another member number or handicap ID. Nothing has been changed for them yet."}
      </p>
      <p style={{ margin: 0, overflowWrap: "anywhere" }}>
        {`${shown.map(change).join("; ")}.`}
        {n > NAMES_IN_SIGHT && (
          <>
            {" "}
            <button type="button" className="btn btn-ghost" aria-expanded={all} onClick={() => setAll(!all)} style={{ fontSize: 13 }}>
              {all ? "Show fewer names" : `Show all ${n} names`}
            </button>
          </>
        )}
      </p>
      <strong>{n === 1 ? "Is this the same person?" : idsOnly ? "Did your members get new handicap IDs?" : "Did your club give out new numbers?"}</strong>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, minWidth: 0 }}>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={yes} style={wrap}>
          {n === 1 ? `Yes, same person: use the new ${word}` : `Yes, same people: use the new ${word}s for all ${n}`}
        </button>
        <button type="button" className="btn btn-secondary" disabled={pending} onClick={no} style={wrap}>
          {n === 1 ? "No, a different person: add a new member" : `No, different people: add ${n} new members`}
        </button>
      </div>
    </div>
  );
}

/** Rows the import could not place, other than the list's: named, with the way out (the design's words 11 and 12). */
function NotYetAsked({ rest }: { rest: readonly ImportQuestion[] }) {
  const twoOnOneId = rest.filter((q) => q.why === "one-id-two-rows");
  const others = rest.filter((q) => q.why !== "one-id-two-rows");
  // The row's own number or ID, and the other ones the club holds for that name, so she sees what differs:
  // "Tom Hale, 205 (row 2; you have 101)". Never an email: the number is what she is told to correct.
  const numberOf = (s: Shown) => s.memberNumber || s.ghin;
  const named = (qs: readonly ImportQuestion[]) =>
    qs
      .map((q) => {
        const own = numberOf(q.says);
        const theirs = [...new Set(q.members.map(numberOf).filter((n) => n && n !== own))];
        return `${q.name}${own ? `, ${own}` : ""} (row ${q.row}${theirs.length ? `; you have ${theirs.join(", ")}` : ""})`;
      })
      .join("; ");
  return (
    <div style={{ display: "grid", gap: 6, minWidth: 0, overflowWrap: "anywhere" }}>
      {others.length > 0 && (
        <p style={{ margin: 0 }}>
          {`Not changed yet, because the file does not say who ${others.length === 1 ? "this is" : "these are"}: ${named(others)}. `}
          Change the number, handicap ID or email in Members, or add the new person there. Then import the same file again.
        </p>
      )}
      {twoOnOneId.length > 0 && (
        <p style={{ margin: 0 }}>
          {`Not changed yet: ${named(twoOnOneId)}. `}
          Two rows have one handicap ID. Correct the file and import it again.
        </p>
      )}
    </div>
  );
}
