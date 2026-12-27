import { runInNewContext } from "node:vm";
import { afterKeepWords } from "@/lib/domain/card-corrected-words";
import { readSource } from "./source";

/**
 * THE NOTICE THE COURSE LIBRARY SHOWS AFTER TAKE THE DIRECTORY'S CARD WAS ANSWERED YES (Golf, "Check source wording, 23 Dec"):
 * the screen's own expression (`const taken = …` in `CourseLibrary.tsx`, comments out), run on the answer the door gave. Shared by
 * the screen's row (`take-the-directorys-card-says-what-check-source-compared.test.ts`) and the real-rows rows LB-S3 and LB-S3b
 * (`a-press-that-saw-the-card-is-never-told-card-changed.audit.test.ts`), so the sentence asserted there is the one the real answer
 * draws on the screen, and never a copy of it written into a test.
 *
 * The kept rounds' sentence is `afterKeepWords`, which the screen imports, handed in as itself.
 *
 * `played` is what the screen pressed with: nothing on the first press ("ask"), else the organizer's answer about played rounds.
 */
export type TakeAnswer = { already?: boolean; keptOwnIndex?: boolean; kept?: boolean; stillToPlay?: boolean };

export function noticeTakeShows(res: TakeAnswer, played: "keep-history" | "rescore" | undefined, courseName: string): string {
  const src = readSource("src/components/CourseLibrary.tsx");
  const found = /const taken =([\s\S]*?);\s*setNotice\(\[taken\b/.exec(src);
  if (!found) {
    throw new Error("CourseLibrary.tsx no longer builds Take the directory's card's notice as `const taken = …; setNotice([taken …`: read the screen again and re-aim this helper");
  }
  return String(runInNewContext(`(${found[1]})`, { res, played, courseName, afterKeepWords }));
}

/** Save course's own first sentence, the same way (`const saved = …`): the twin of the above, for a press answered "already held". */
export function noticeSaveShows(res: { already?: boolean; kept?: boolean; stillToPlay?: boolean }, played: "keep-history" | "rescore" | undefined, name: string): string {
  const src = readSource("src/components/CourseLibrary.tsx");
  const found = /const saved =([\s\S]*?);\s*const left\b/.exec(src);
  if (!found) {
    throw new Error("CourseLibrary.tsx no longer builds Save course's notice as `const saved = …; const left …`: read the screen again and re-aim this helper");
  }
  return String(runInNewContext(`(${found[1]})`, { res, played, name, org: { noun: "club" }, afterKeepWords }));
}
