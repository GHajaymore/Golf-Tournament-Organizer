import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Set-up follows the standard club, association and tour process and is generic
 * (Ajay, 7 Dec 2026). "Ryder Cup" is also a trademark. The words a secretary
 * reads while setting up an event, and the comments beside them, say "team
 * cup" and "team match". (The landing page and go-live.ts are Ajay's own.)
 */
const SET_UP_FILES = ["src/lib/stage-types.ts", "src/lib/tournament-templates.ts"];

describe("set-up words are generic", () => {
  for (const f of SET_UP_FILES) {
    it(`${f} never names a trademarked cup`, () => {
      const text = readFileSync(join(process.cwd(), f), "utf8");
      expect(text).not.toMatch(/ryder/i);
    });
  }
});
