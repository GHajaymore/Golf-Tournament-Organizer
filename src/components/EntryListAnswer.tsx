"use client";
import type { CsvImportResult } from "@/app/actions/tournament";
import { CODES_TURNED_ON } from "@/lib/domain/entry-standing";
import { fileTeesPlacedLine } from "@/lib/domain/entry-file-tees";
import { emailNotAddedSay, emailTakenSay, ignoredColumnsSay, inFieldSay, noMemberSay, noMobileSay, noNameSay, sameNameRowsSay, sameNumberSay, tooManyValuesSay, totalsSay, unreadFiguresSay } from "@/lib/domain/left-out-words";
import { Icon } from "./Icon";
import { NamesSaid } from "./NamesSaid";

/**
 * WHAT THE ENTRY LIST DID, under its button on Entries. The counts, then three things with names in them (Golf, 24 Dec 2026): the rows
 * left out because nothing tells them apart from another row of their name, the rows left out because another player has their email,
 * and who was entered with no link to Members because the app cannot tell which member they are. All three used to pass without a word.
 * Then what the file's Tee column did: how many it put on the tees it names, and each player it did not move, with why.
 * And what its own cells did (K4-A, 27 Dec 2026): the lines left out for holding too many values, a total or no name, the handicaps nobody could read
 * (entered with none, and named), who was left out for what Members holds or went in beside somebody who may be the same person, and which of two columns for one fact was used. Each cell is drawn as text.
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
        {result.onFileTees ? ` ${fileTeesPlacedLine(result.onFileTees)}` : ""}
      </p>
      {result.sameName && <NamesSaid say={sameNameRowsSay(result.sameName)} />}
      {result.inField && <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>{inFieldSay(result.inField, "import")}</div>}
      {result.emailNotAdded && <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>{emailNotAddedSay(result.emailNotAdded, "import")}</div>}
      {result.sameNumber && <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>{sameNumberSay(result.sameNumber, "import")}</div>}
      {[...(result.leftOutSaid ?? []), ...(result.besideSaid ?? []), ...(result.oneNumber ?? [])].map((said) => (
        <div key={said} style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>
          {said}
        </div>
      ))}
      {result.noMobile && <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>{noMobileSay(result.noMobile, "import")}</div>}
      {result.emailTaken && <NamesSaid say={emailTakenSay(result.emailTaken)} />}
      {result.notLinked && <NamesSaid say={noMemberSay(result.notLinked)} />}
      {result.tooManyValues && <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>{tooManyValuesSay(result.tooManyValues, "import")}</div>}
      {result.totals && <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>{totalsSay(result.totals, "import")}</div>}
      {result.noName && <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>{noNameSay(result.noName, "import")}</div>}
      {result.unread && <NamesSaid say={unreadFiguresSay(result.unread, "entries")} />}
      {result.columnsSaid?.map((said) => (
        <div key={said} style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>
          {said}
        </div>
      ))}
      {result.unknownColumns && (
        <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0", overflowWrap: "anywhere" }}>
          {ignoredColumnsSay(result.unknownColumns)}
        </p>
      )}
      {/* THE ROWS THE FILE'S TEE COLUMN DID NOT MOVE, and why (E2): entered, on the tees they would play anyway. */}
      {result.teesLine && (
        <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0" }}>
          {result.teesLine}
        </p>
      )}
      {result.teesNotSet?.length ? (
        <ul className="text-muted" style={{ fontSize: 13, margin: "4px 0 0", paddingLeft: 18, minWidth: 0, overflowWrap: "anywhere" }}>
          {result.teesNotSet.map((t, i) => (
            <li key={`${i}-${t.name}`}>
              {t.name}: {t.why}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
