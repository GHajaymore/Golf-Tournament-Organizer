/**
 * An id a page sent, read as one id: the string itself, or null when what arrived is not one.
 *
 * A `"use server"` export is a public endpoint and its types are erased, so an argument declared `string` is whatever was
 * sent. Every action asks this of an id before a query is given it, in one of two shapes:
 *
 *     stageId = oneId(stageId) ?? "";                                            an id that is always sent: "" is no row's id
 *     if (teeId && oneId(teeId) === null) return { ok: false, error: "..." };    one that may be left out, where empty means "none"
 *
 * The second is for an argument whose empty value DOES something (takes the tees off a flight): put right to "" it would do
 * that instead of being refused. Held to every action by `an-id-a-page-sends-is-read-as-one-id.test.ts`.
 */
export function oneId(sent: unknown): string | null {
  return typeof sent === "string" ? sent : null;
}
