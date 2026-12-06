import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import qrcode from "qrcode-generator";
import { PrintPages } from "@/components/print/PrintPages";
import { qrModules, qrPath, CODE_CARD_MM, CODE_MIN_MODULE_MM, type QrEncoder } from "@/lib/qr";
import { tourneyhqCodeUrl } from "@/lib/domain/tourneyhq-code";
import type { PrintKit, KitCard } from "@/lib/services/print-kit";

/**
 * THE PRINTED SCORECARD'S OWN CORNER (2026-12-06): TourneyHQ's code, 15 mm, bottom LEFT, mirroring the round's code at the
 * right. Drawn on every card when the kit carries one (`homeCode`, null where the club's own logo leads); the foot stays
 * one strip, with its line reordered beside the code. The browser half (the square inside the safe box, clear of the
 * grid and the round's code) is `e2e/print-kit-fits.spec.ts`.
 */
const encode = qrcode as unknown as QrEncoder;
const drawing = qrPath(qrModules(encode, tourneyhqCodeUrl("card"), { logo: true }), 4, { logo: true });

const card = {
  eventName: "zz-Spring Medal", clubName: "", clubLogoUrl: "", courseName: "zz-Heath", dates: "1 Jan", roundLabel: "Round 1",
  pars: Array(9).fill(4), strokeIndex: Array.from({ length: 9 }, (_, i) => i + 1), yards: Array(9).fill(0), holes: 9, firstHole: 1,
  teamRound: null, sides: [], pins: [], points: false, startStyle: "tee",
} as unknown as KitCard;

const page = {
  doc: "cards", key: "cards:1", label: "Card", fp: "x", format: "card",
  group: { name: "Group 1", startHole: 0, time: "08:00", players: [{ name: "zz-Ava Marsh", playingHandicap: 10, strokes: [], tee: "" }] },
  unit: "player", signNote: "", code: null,
};

const kit = (homeCode: PrintKit["homeCode"]) =>
  ({
    eventId: "e", eventName: "zz", club: { name: "", logoUrl: "" }, paper: "a4", host: "tourneyhq.club", rounds: [], round: null,
    sheet: "none", groupsAsOf: "", card, docs: [{ kind: "cards", unavailable: "", what: "", pages: [page] }], sheets: [], statuses: [],
    gone: [], nowWords: "", refusals: [], words: { cart: "cart", carts: "carts" }, cardsBy: "player", signsBy: "cart", homeCode,
  }) as unknown as PrintKit;

const html = (homeCode: PrintKit["homeCode"]) =>
  renderToStaticMarkup(createElement(PrintPages, { kit: kit(homeCode), chosen: new Set(["cards:1"]), paper: "a4" }));

describe("the scorecard's TourneyHQ corner", () => {
  it("is drawn 15 mm on a card when the kit carries one, with the mark and the quiet zone", () => {
    const out = html(drawing);
    expect(out).toContain('class="pk-tqcode"');
    expect(out).toContain("pk-hastq");
    expect(out).toContain("data-qr-logo");
    // The square is 41 modules wide (33 + a 4-module quiet zone each side), and 15 mm of it is at least 0.36 mm a module.
    expect(drawing.size).toBe(41);
    expect(CODE_CARD_MM / drawing.size).toBeGreaterThanOrEqual(CODE_MIN_MODULE_MM);
    // The sheet's rules size it from the one constant, and leave 18 mm for it on the sigs, note and foot.
    expect(out).toContain(`width: ${CODE_CARD_MM}mm; height: ${CODE_CARD_MM}mm`);
    expect(out).toContain(".pk-hastq .pk-sigs, .pk-hastq .pk-note, .pk-hastq .pk-foot { margin-left: 18mm; }");
  });

  it("is not drawn where the kit has none (a club whose own logo leads)", () => {
    const out = html(null);
    expect(out).not.toContain('class="pk-tqcode"');
    expect(out).not.toMatch(/class="pk-safe[^"]*pk-hastq/);
  });

  it("CONTROL: the card itself is drawn either way, so an absent corner is not an empty page", () => {
    expect(html(null)).toContain('class="pk-safe');
    expect(html(null)).toContain("zz-Ava Marsh");
  });
});
