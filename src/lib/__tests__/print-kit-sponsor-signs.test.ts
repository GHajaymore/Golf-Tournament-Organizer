import { describe, it, expect, vi } from "vitest";

// The kit reads a database; this file reads none. `printedWords` is pure.
vi.mock("@/lib/db", () => ({ prisma: {} }));

import { printedWords, type KitCard, type KitDoc, type LiveSignPage, type ContestSignPage } from "@/lib/services/print-kit";
import { paperRefusals } from "@/lib/domain/print-kit";
import { readSource } from "./source";

/**
 * THE SPONSOR SIGNS' SEAMS (8 Dec 2026), the parts that are not drawing:
 * what the paper sweep reads on them, and that the live address is built in
 * one place. The pages themselves are walked in `e2e/print-kit.spec.ts` and
 * measured in `e2e/print-kit-fits.spec.ts`.
 */

const card = { eventName: "zz-Autumn Medal", clubName: "zz-Rowan Vale Golf Club", courseName: "Old Course", roundLabel: "Round 1", sides: [] } as unknown as KitCard;

const contestPage = (sponsor: string): ContestSignPage => ({
  doc: "contest",
  key: "contest:c1",
  label: "Closest to the pin · 7th — contest sign",
  fp: "x",
  format: "page",
  formatWhy: "",
  contest: { title: "Closest to the pin · 7th", hole: 7, par: 3, sponsor },
});
const livePage = (address: string): LiveSignPage => ({
  doc: "live",
  key: "live:board",
  label: "Live scores sign",
  fp: "x",
  format: "page",
  formatWhy: "",
  live: { eventName: "zz-Autumn Medal", code: { label: "Live scores", code: "", link: `https://${address}`, qr: { size: 0, d: "" } }, address },
});
const docs = (...pages: Array<ContestSignPage | LiveSignPage>): KitDoc[] => [{ kind: "contest", unavailable: "", what: "", pages }];

describe("what the paper sweep reads on a sponsor sign", () => {
  it("includes the sponsor's name, so a phone number typed into one is refused before the press", () => {
    const words = printedWords(card, docs(contestPage("Marlowe Motors +44 7700 900123")));
    expect(words).toContain("Marlowe Motors +44 7700 900123");
    expect(paperRefusals(words).length).toBe(1);
  });
  it("leaves out the live address: the share token is letters and figures by design", () => {
    const words = printedWords(card, docs(livePage("tourneyhq.example/live/zz-token-12345678")));
    expect(words.join(" ")).not.toContain("zz-token-12345678");
    expect(words).toContain("zz-Autumn Medal");
    expect(paperRefusals(words)).toEqual([]);
  });
  it("passes an ordinary sponsor", () => {
    expect(paperRefusals(printedWords(card, docs(contestPage("Marlowe Motors"))))).toEqual([]);
  });
});

describe("the board's address is built in one place", () => {
  it("the kit asks eventLinks for it, and writes /live/ nowhere by hand", () => {
    const src = readSource("src/lib/services/print-kit.ts");
    expect(src).toContain("eventLinks(shareToken).board");
    expect(src, "a second copy of the board's address").not.toMatch(/\/live\/\$\{/);
  });
  it("asks the board's own reader which contests a club announces, not the table", () => {
    const src = readSource("src/lib/services/print-kit.ts");
    expect(src).toContain("contestBoard(eventId, stage.id)");
    expect(src, "a second answer to which contests are announced").not.toMatch(/prisma\.contest\b/);
  });
});
