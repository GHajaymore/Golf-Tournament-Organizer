/**
 * WHAT THE DIRECTORY IMPORT DOES WITH ONE TEE now lives in the domain, beside the rule it answers
 * (`importedTee` in `src/lib/domain/venue.ts`), because the import itself calls it
 * (`importCourseFromDirectory`, src/app/actions/courses.ts, 8 Dec 2026).
 *
 * This name is kept so the read-only count (`count-tee-ratings-against-par.ts`) and the tests that
 * measured it before it was wired keep reading the SAME function the import calls: never a copy.
 */
export { importedTee, type ImportedTee } from "../src/lib/domain/venue";
