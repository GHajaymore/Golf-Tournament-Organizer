"use client";
import type { CsvImportResult } from "@/app/actions/tournament";
import { CODES_TURNED_ON } from "@/lib/domain/entry-standing";
import { emailTakenSay, noMemberSay, sameNameRowsSay } from "@/lib/domain/left-out-words";
import { Icon } from "./Icon";
import { NamesSaid } from "./NamesSaid";

/**
 * WHAT THE ENTRY LIST DID, under its button on Entries. The counts, then three things with names in them (Golf, 24 Dec 2026): the rows
 * left out because nothing tells them apart from another row of their name, the rows left out because another player has their email,
 * and who was entered with no link to Members because the app cannot tell which member they are. All three used to pass without a word.
 */
export function EntryListAnswer({ result }: { result: CsvImportResult }) {
  if (result.error) {
    return (
      <p style={{ fontSize: 13, margin: "8px 0 0", color: "var(--color-danger)" }}>
        <Icon name="warning-circle" /> {result.error}
      </p>
    );
  }
  return (
    <div role="status">
      <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
        <Icon name="check-circle" style={{ color: "var(--color-good-mark)" }} /> Imported {result.imported}
        {result.members !== undefined && result.guests !== undefined
          ? ` (${result.members} ${result.members === 1 ? "member" : "members"}, ${result.guests} ${result.guests === 1 ? "guest" : "guests"})`
          : ""}
        {result.skippedDuplicates > 0 ? `, skipped ${result.skippedDuplicates} duplicate${result.skippedDuplicates === 1 ? "" : "s"}` : ""}
        {result.skippedInvalid > 0 ? `, skipped ${result.skippedInvalid} invalid row${result.skippedInvalid === 1 ? "" : "s"}` : ""}.
        {result.codesTurnedOn ? ` ${CODES_TURNED_ON}` : ""}
      </p>
      {result.sameName && <NamesSaid say={sameNameRowsSay(result.sameName)} />}
      {result.emailTaken && <NamesSaid say={emailTakenSay(result.emailTaken)} />}
      {result.notLinked && <NamesSaid say={noMemberSay(result.notLinked)} />}
    </div>
  );
}
