"use client";
import { importCsvMembers, type MemberImportResult } from "@/app/actions/roster";
import { inWords, mayHaveGoneThrough } from "@/lib/press-in-words";

/**
 * THE PRESS OF "IMPORT", FOR BOTH SCREENS THAT HAVE IT (Members, and Entries or the draw).
 *
 * Both said "nothing was added" for any failure, and it was not known: an answer lost on the way back leaves every member
 * in. The same file again doubles nobody and the import is one save, so pressing again is the right advice, and the true
 * one, whichever happened. "Nothing was added" is said only where it is known.
 */
export async function importMembers(text: string): Promise<{ result: MemberImportResult } | { error: string }> {
  const said = await inWords(async () => ({ ok: true as const, result: await importCsvMembers(text) }), {
    not: "Nothing was added",
    nothingTyped: true,
  });
  if (said.ok) return { result: said.result };
  if (!mayHaveGoneThrough(said.failed)) return { error: said.error };
  return {
    error:
      said.failed === "unknown"
        ? "Something went wrong, and it may not have gone in. Press Import again: nobody is added twice."
        : "We did not hear back. It may have gone in. Press Import again: nobody is added twice.",
  };
}
