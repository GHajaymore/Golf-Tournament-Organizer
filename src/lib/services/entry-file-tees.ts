import "server-only";
import { teesForEvent } from "./handicaps";
import { fileTeeState, type FileTees } from "../domain/entry-file-tees";

/**
 * THE SETS AN ENTRY FILE'S TEE COLUMN IS MATCHED AGAINST (E2; Golf Product Lead ruling, 22 Dec 2026): exactly the list the
 * Entries Tees box offers (`teesForEvent`, which the registration page hands that box), and whether the column can move
 * anybody on this tournament (`fileTeeState`). Read for Check the list and read AGAIN for Import, which never trusts what
 * the preview said. `policy` is the tournament's as `settingsOf` reads it.
 */
export async function fileTeesFor(eventId: string, policy: string): Promise<FileTees> {
  const offered = (await teesForEvent(eventId)).map((t) => ({ id: t.id, name: t.name, courseId: t.courseId }));
  return { state: fileTeeState(policy, offered), offered };
}
