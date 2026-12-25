import { readdirSync, statSync } from "node:fs";
import { readSource } from "./source";

/** Every TypeScript file under `e2e/`, by its path from the repository's root. */
export function browserTestFiles(dir = "e2e"): string[] {
  return readdirSync(dir)
    .flatMap((name) => {
      const p = `${dir}/${name}`;
      if (statSync(p).isDirectory()) return browserTestFiles(p);
      return /\.tsx?$/.test(name) ? [p] : [];
    })
    .sort();
}

/**
 * The calls that read a LOCATOR in the page's main script world. `page.evaluate` is not one: it is handed no element. A locator's
 * own `.evaluate` is told from it by its first argument, which every one of ours names as an element, with or without a second beside it.
 */
const MAIN_WORLD_READ =
  /\.(?:allInnerTexts|allTextContents|evaluateAll|toHaveJSProperty)\s*\(|\.evaluate\s*(?:<[^()]*>)?\(\s*(?:async\s*)?\(?\s*(?:el|elem|element|node|n|e|input|button|btn|box|card|dialog|aside|svg|img|a|b|d|p|s|t|tr|td)\s*(?::[^),=]*)?(?:,[^)=]*)?\)?\s*=>/g;

export const mainWorldReads = (code: string): number => code.match(MAIN_WORLD_READ)?.length ?? 0;

/** How many each file holds today; a file with none is left out. */
export function countedToday(): Record<string, number> {
  const found: Record<string, number> = {};
  for (const file of browserTestFiles()) {
    const n = mainWorldReads(readSource(file));
    if (n > 0) found[file] = n;
  }
  return found;
}
