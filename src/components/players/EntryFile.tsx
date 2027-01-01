"use client";
import { csvDocument } from "@/lib/domain/csv-export";
import { useState, useRef, type ReactNode } from "react";
import { importCsvSignups, previewCsvSignups, type CsvImportResult, type CsvPreviewRow } from "@/app/actions/tournament";
import { CHECK_WORDS, CSV_STANDING_GUIDE, CSV_TEMPLATE_HEADER, GUEST_EMAIL_DROPPED, NO_EMAIL_YET, STANDING_CHOICE, importButtonWords, previewSummary, type EntryStanding } from "@/lib/domain/entry-standing";
import type { FieldDoors } from "@/lib/domain/field-change";
import type { LinesNotPeople } from "@/lib/csv";
import type { NamedLines } from "@/lib/domain/csv-signups";
import { readListFile, withTheGuess } from "@/lib/file-text";
import { pressFailure } from "@/lib/domain/shown-event";
import { Icon } from "../Icon";
import { MoreInfo } from "../MoreInfo";
import { bringIntoView } from "@/lib/bring-into-view";
import { EntryListAnswer } from "@/components/EntryListAnswer";
import { besideOneSay, emailNotAddedSay, ENTRIES_NOT_HEARD, ignoredColumnsSay, inFieldSay, noMobileSay, noNameSay, sameNumberSay, tooManyValuesSay, totalsSay, turnsOnHisEmail, unreadFiguresSay, type LinesSaid } from "@/lib/domain/left-out-words";
import { NamesSaid } from "@/components/NamesSaid";
/**
 * "FROM A FILE": THE ONE WAY A LIST OF PLAYERS COMES IN (moved out of `RegistrationClient`, 1 Jan 2027, so the Entries room and the
 * older screen draw the same one). Nothing is entered until the list has been checked: `pick` is the press and what the file must
 * hold, `check` is every line of it with its answer and the press that imports.
 */
/** Why a row of the file will not be entered, in the preview. */
const SKIPPED_WORDS: Record<NonNullable<CsvPreviewRow["skip"]>, string> = {
  duplicate: "Already in the field: skipped",
  invalid: "Skipped: no name, a broken email or no mobile",
  "same-name": "Left out: nothing tells it apart from another row of that name",
  "email-taken": "Email used by another player: left out",
  "in-field": "Left out: that name already has an entry",
  "email-not-added": "Already entered: left out, and the email not added",
  "too-many-values": "Left out: too many values on this line",
  total: "Left out: a total, not a person",
  "left-out": "Left out: it may be the entry of that name",
};
/** The same, where the reason is known more closely than `skip` has it. */
const BECAUSE_WORDS: Record<NonNullable<CsvPreviewRow["because"]>, string> = {
  "no-mobile": "Left out: no mobile",
  "listed-twice": "Left out: on this list twice",
  "number-on-list": "Left out: same number as another line of that name",
  "number-entered": "Left out: same number as the entry of that name",
  members: "Already in the field: skipped",
  withdrawn: "Left out: that player has withdrawn",
  disqualified: "Left out: that player was disqualified",
  "not-members": "Left out: not what Members has for that name",
  "nothing-tells": "Left out: nothing tells it apart from the entry of that name",
  "same-email": "Left out: same email, different handicap ID",
  past: "Left out: Members has no more people of that name and number",
};

export function useEntryFile({ doors, underWay, phoneRequired, hint, pending, start: startTransition, quiet = false }: {
  /** The field's bulk door shuts it after launch, in the rule's words. */
  doors: FieldDoors;
  underWay: boolean;
  phoneRequired: boolean;
  /** Who is a member and who a guest (`standingHint`). */
  hint: string;
  pending: boolean;
  /** Runs a press as the screen's own transition. */
  start: (work: () => Promise<void>) => void;
  /** In a room the one filled button is the Dock's, so Import is not. */
  quiet?: boolean;
}): { pick: ReactNode; check: ReactNode; refused: boolean; clearRefusal: () => void } {
  // The CSV preview ("Check the list"): the file's text, what each row will be, and the organizer's switches.
  // `teeLine`: only for a file with a Tee column, what that column will do on this tournament (E2).
  // And what the file's own cells will do (K4-A): the lines left out for too many values, the handicaps nobody can read, the column used.
  const [preview, setPreview] = useState<(LinesNotPeople & NamedLines & {
    csv: string;
    /** Which letters its bytes are was a guess (`textFromBytes`): said now, and again after the import. */
    guessed: boolean;
    rows: CsvPreviewRow[];
    teeLine?: string;
    unread?: LinesSaid;
    columnsSaid?: string[];
    unknownColumns?: string[];
  }) | null>(null);
  const [choices, setChoices] = useState<Record<number, EntryStanding>>({});
  const [importResult, setImportResult] = useState<CsvImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // The file checked before this one goes first: left on the screen beside a refusal of the new one, its Import put the wrong list in.
    setPreview(null);
    setChoices({});
    setImportResult(null);
    // Checked before the upload, not after. Over the platform's body limit the
    // request is rejected before any of our code runs — no error, no result,
    // the screen just does nothing — so the only place this can be caught and
    // explained is here. And so are its letters: the server is sent text
    // (`file-text.ts`).
    const read = await readListFile(file);
    if ("refusal" in read) {
      setImportResult({ imported: 0, skippedDuplicates: 0, skippedInvalid: 0, error: read.refusal });
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    /**
     * CHECK THE LIST FIRST (no-email player identity, PR 1). The file is read
     * by the server and shown row by row — member or guest, and why a row is
     * worth a look — before anything is entered. Import is a second press, and
     * the server reads the file again rather than trusting this.
     */
    startTransition(async () => {
      try {
        const res = await previewCsvSignups(read.text);
        if (!res.ok) {
          setImportResult({ imported: 0, skippedDuplicates: 0, skippedInvalid: 0, error: res.error });
          return;
        }
        setChoices({});
        const seen = withTheGuess(res, read.guessed);
        setPreview({ ...seen, csv: read.text, guessed: read.guessed });
      } catch {
        setImportResult({
          imported: 0,
          skippedDuplicates: 0,
          skippedInvalid: 0,
          error: "That file didn't go through. Check your connection and try again — nothing was added.",
        });
      }
    });
    if (fileRef.current) fileRef.current.value = "";
  };

  /** The preview's rows with the organizer's switches applied — what Import will do. */
  const previewRows = (preview?.rows ?? []).map((r) => (choices[r.row] ? { ...r, standing: choices[r.row], check: null } : r));
  const importing = previewRows.filter((r) => !r.skip);
  const besideOne = besideOneSay(importing.flatMap((r) => (r.besideOne && (r.standing !== "guest" || !turnsOnHisEmail(r.besideOne)) ? [r.besideOne] : [])), "check", underWay);
  /** A Tees column on Check the list only where a row has something to say about its tees (E2). */
  const previewTees = previewRows.some((r) => r.tee || r.teeCheck);
  const confirmImport = () => {
    if (!preview) return;
    const { csv, guessed } = preview;
    startTransition(async () => {
      try {
        setImportResult(withTheGuess(await importCsvSignups(csv, choices), guessed));
        setPreview(null);
        setChoices({});
      } catch (e) {
        // No answer came back: a dropped connection, a timeout. The players
        // may all be in the field, so it never says "nothing was added" (the
        // check above writes nothing, and does). Sending the list again is
        // safe: anybody already entered is skipped.
        setImportResult({
          imported: 0,
          skippedDuplicates: 0,
          skippedInvalid: 0,
          error: pressFailure(e, ENTRIES_NOT_HEARD),
        });
      }
    });
  };
  /** The template: the header a club fills in (`CSV_TEMPLATE_HEADER`), made in the browser. */
  const downloadTemplate = () => {
    const blob = new Blob([csvDocument([CSV_TEMPLATE_HEADER.split(",")], true)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "entry-list-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const pick = (
    <>
      {/* Gated on the field's bulk door: `importCsvSignups` asks the same
          rule, and a list is not a day-of act, so it stays shut after launch. */}
      <label
        className="btn btn-secondary btn-block"
        aria-disabled={!!doors.bulk || undefined}
        style={{ cursor: doors.bulk ? "not-allowed" : "pointer", justifyContent: "center", opacity: doors.bulk ? 0.5 : undefined }}
      >
        <Icon name="upload-simple" /> Import CSV
        <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={onFile} disabled={pending || !!doors.bulk} style={{ display: "none" }} />
      </label>
      {doors.bulk && (
        <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
          {doors.bulk}
        </p>
      )}
      {/* The hint beside the button: a list is where members and guests are told apart (2026-11-07). */}
      <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }} data-testid="standing-hint">
        {hint}
      </p>
      <button
        type="button"
        // A download writes nothing: live in an archived tournament (`archive-read-only.ts`).
        data-reads=""
        onClick={downloadTemplate}
        style={{ background: "none", border: "none", padding: 0, minHeight: "var(--tap-min, 32px)", cursor: "pointer", fontSize: 13, color: "var(--color-accent-200)" }}
      >
        <Icon name="download-simple" /> Download template
      </button>
      {/* Says what this tournament actually requires, rather than what
          every tournament used to. No email is required any more
          (2026-11-07): a member may enter without one, a guest needs none. */}
      {/* One line, the full rules an ⓘ away (2026-10-05). */}
      <MoreInfo
        short={`A header row, then: ${["name", ...(phoneRequired ? ["phone"] : [])].join(", ")}.`}
        style={{ marginTop: 6 }}
      >
        First row must be a header. Required columns: {["name", ...(phoneRequired ? ["phone"] : [])].join(", ")}
        {phoneRequired ? ", and this tournament collects a mobile for every member" : ""}. Also read: email,{" "}
        {phoneRequired ? "" : "phone, "}handicap, handicap type (9/18), tee. With no 9/18, a handicap is taken as an 18-hole index. A tee puts the player on the set
        it names, where you decide player by player. {CSV_STANDING_GUIDE} You check the list before
        anything is added. Rows with no name or a broken email are skipped, and so is a row whose email (or, with
        no email, whose name) is already in the field under the same name. A row whose email another player has is left out and named.
      </MoreInfo>
      {importResult && <EntryListAnswer result={importResult} />}
    </>
  );
  /* CHECK THE LIST (no-email player identity, PR 1): every row of the file,
     member or guest, why a default is worth a look, and a switch on each.
     Nothing is entered until Import is pressed. */
  const check = preview && (
    <div className="card elev-sm" style={{ borderColor: "var(--color-accent)", gap: 8 }} data-testid="csv-preview" ref={bringIntoView}>
      <span className="card-title" style={{ fontSize: 15 }}>Check the list</span>
      <p style={{ fontSize: 13, margin: 0 }} role="status">
        {previewSummary({
          members: importing.filter((r) => r.standing === "member").length,
          toCheck: importing.filter((r) => r.standing === "member" && r.check).length,
          guests: importing.filter((r) => r.standing === "guest").length,
          skipped: previewRows.length - importing.length,
        })}
      </p>
      {/* The file's Tee column, said before Import (E2): only for a file that has one. Not a status: the summary above is. */}
      {preview.teeLine && (
        <p style={{ fontSize: 13, margin: 0 }} data-testid="csv-tee-line">
          {preview.teeLine}
        </p>
      )}
      {/* THE FILE'S OWN CELLS, said before Import as the import will say them (K4-A, 27 Dec 2026). Not a status: the summary
          above is. Each cell is drawn as text. */}
      {preview.columnsSaid?.map((said) => (
        <p key={said} style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>
          {said}
        </p>
      ))}
      {preview.unknownColumns && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>
          {ignoredColumnsSay(preview.unknownColumns)}
        </p>
      )}
      {preview.tooManyValues && (
        <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }} data-testid="csv-too-many-values">
          {tooManyValuesSay(preview.tooManyValues, "check")}
        </p>
      )}
      {preview.inField && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{inFieldSay(preview.inField, "check")}</p>}
      {preview.emailNotAdded && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{emailNotAddedSay(preview.emailNotAdded, "check")}</p>}
      {[...(preview.leftOutSaid ?? []), ...(preview.oneNumber ?? [])].map((said) => (
        <p key={said} style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>
          {said}
        </p>
      ))}
      {preview.sameNumber && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{sameNumberSay(preview.sameNumber, "check")}</p>}
      {preview.noMobile && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{noMobileSay(preview.noMobile, "check")}</p>}
      {besideOne && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{besideOne}</p>}
      {preview.totals && (
        <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }} data-testid="csv-totals">
          {totalsSay(preview.totals, "check")}
        </p>
      )}
      {preview.noName && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{noNameSay(preview.noName, "check")}</p>}
      {preview.unread && (
        <div data-testid="csv-unread">
          <NamesSaid say={unreadFiguresSay(preview.unread, "check")} />
        </div>
      )}
      <div className="table-scroll">
        <table className="table" style={{ fontSize: 13 }}>
          <thead>
            <tr>
              <th>Player</th>
              <th style={{ textAlign: "right" }}>Hcp</th>
              <th>Email</th>
              <th>Handicap ID</th>
              <th>Member or guest</th>
              {previewTees && <th>Tees</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {previewRows.map((r) => (
              <tr key={r.row} data-row={r.row} style={r.skip ? { opacity: 0.6 } : undefined}>
                <td style={{ fontWeight: 500 }}>{r.name || "—"}</td>
                <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{r.handicapLabel}</td>
                <td className="text-muted">
                  {r.standing === "guest" ? (r.email ? GUEST_EMAIL_DROPPED : "—") : r.email || NO_EMAIL_YET}
                </td>
                <td className="text-muted">{r.handicapId || "—"}</td>
                <td>
                  {r.skip ? (
                    <span className="text-muted">
                      {r.because ? BECAUSE_WORDS[r.because] : SKIPPED_WORDS[r.skip]}
                    </span>
                  ) : (
                    <>
                      <span data-standing={r.standing}>{STANDING_CHOICE[r.standing]}</span>
                      {r.check && (
                        <span style={{ display: "block", color: "var(--color-accent-200)" }}>
                          <Icon name="warning-circle" /> Check: {CHECK_WORDS[r.check]}
                          {r.rosterName ? ` (${r.rosterName})` : ""}
                        </span>
                      )}
                      {r.onOneNumber && (
                        <span style={{ display: "block", color: "var(--color-accent-200)" }}>
                          <Icon name="warning-circle" /> Check: same name and member number as another line
                        </span>
                      )}
                    </>
                  )}
                </td>
                {previewTees && (
                  // The set Import will put them on, by its stored name, or why it will not move them (E2).
                  <td style={{ minWidth: 0, maxWidth: 240 }}>
                    {r.tee || (r.teeCheck ? null : <span className="text-muted">—</span>)}
                    {r.teeCheck && (
                      <span style={{ display: "block", color: "var(--color-accent-200)" }}>
                        <Icon name="warning-circle" /> {r.skip ? r.teeCheck : `Check: ${r.teeCheck}`}
                      </span>
                    )}
                  </td>
                )}
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  {!r.skip && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: 13, padding: "4px 10px", minHeight: 44 }}
                      disabled={pending}
                      aria-label={`${r.standing === "member" ? "Make guest" : "Make member"}: ${r.name}`}
                      onClick={() =>
                        setChoices((prev) => ({ ...prev, [r.row]: r.standing === "member" ? "guest" : "member" }))
                      }
                    >
                      {r.standing === "member" ? "Make guest" : "Make member"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className={quiet ? "btn btn-secondary" : "btn btn-primary"} disabled={pending || importing.length === 0 || !!doors.bulk} onClick={confirmImport}>
          <Icon name="check" /> {importButtonWords(importing.length)}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={pending}
          onClick={() => {
            setPreview(null);
            setChoices({});
            fileRef.current?.click();
          }}
        >
          Choose another file
        </button>
      </div>
    </div>
  );
  return { pick, check, refused: Boolean(importResult?.error), clearRefusal: () => setImportResult((r) => (r?.error ? null : r)) };
}
