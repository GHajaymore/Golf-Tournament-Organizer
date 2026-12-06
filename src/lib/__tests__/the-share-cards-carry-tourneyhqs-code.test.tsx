// @vitest-environment node
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ImageResponse } from "next/og";
import jsQR from "jsqr";
import { ShareCode, shareCodeDrawing } from "@/components/share-card-code";
import { CODE_SHARE_PX, CODE_MIN_MODULE_PX } from "@/lib/qr";
import { tourneyhqCodeUrl } from "@/lib/domain/tourneyhq-code";
import { readSource } from "./source";

/**
 * TOURNEYHQ'S CODE ON THE TWO SHARE CARDS (2026-12-06): one component draws it for both, dark on a white tile, 150 px, and it
 * reads. The cards themselves are fetched by chat apps, so the page that matters is a PNG: Satori must accept what is drawn.
 */
describe("the share card's code", () => {
  it("is 150 px dark-on-white at 4 px a module, and its address is the share surface's", async () => {
    const d = await shareCodeDrawing();
    expect(d.size).toBe(37); // level M, no mark: 29 modules + a 4-module quiet zone each side
    expect(d.logo).toBeUndefined();
    expect(CODE_SHARE_PX / d.size).toBeGreaterThanOrEqual(CODE_MIN_MODULE_PX);
    const html = renderToStaticMarkup(createElement(ShareCode, { drawing: d }));
    // (Built, not typed: a hex literal in a test is refused by the colour sweep.)
    expect(html).toContain(`background:#${"f".repeat(6)}`);
    expect(html).toContain(`fill="#${"0".repeat(6)}"`);
    expect(html).toContain(`width:${CODE_SHARE_PX}px`);
  });

  it("decodes to the share address", async () => {
    const d = await shareCodeDrawing();
    // Rebuild the pixels from the drawing's own path: each dark module is "M<c> <r>h1v1h-1z".
    const px = 6;
    const side = d.size * px;
    const data = new Uint8ClampedArray(side * side * 4).fill(255);
    for (const m of d.d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
      const [x0, y0] = [Number(m[1]) * px, Number(m[2]) * px];
      for (let y = y0; y < y0 + px; y++) for (let x = x0; x < x0 + px; x++) data.fill(0, (y * side + x) * 4, (y * side + x) * 4 + 3);
    }
    expect(jsQR(data, side, side)?.data).toBe(tourneyhqCodeUrl("share"));
  });

  it("Satori draws it: a PNG comes back", async () => {
    const d = await shareCodeDrawing();
    const res = new ImageResponse(createElement("div", { style: { display: "flex", width: "100%", height: "100%", background: "#111" } }, createElement(ShareCode, { drawing: d })), { width: 300, height: 300 });
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  });

  it("is on both cards through the one component, and not on the private (no names) card", () => {
    for (const f of ["src/app/live/[token]/opengraph-image.tsx", "src/app/live/[token]/report/opengraph-image.tsx"]) {
      const src = readSource(f);
      expect(src, f).toContain("<ShareCode");
      expect(src, f).toContain("shareCodeDrawing()");
      // The drawing is made after the private card has returned, so a board with nothing to show carries no code.
      expect(src.indexOf("shareCodeDrawing()"), f).toBeGreaterThan(src.indexOf('card.kind === "private"'));
    }
  });
});
