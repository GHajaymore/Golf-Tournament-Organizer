import { qrModules, qrPath, CODE_SHARE_PX, type QrDrawing, type QrEncoder } from "@/lib/qr";
import { tourneyhqCodeUrl } from "@/lib/domain/tourneyhq-code";

/**
 * TOURNEYHQ'S CODE ON A SHARE CARD (2026-12-06), one component for both cards (the standings and the report) so they
 * cannot differ. Drawn by Satori outside the app, so it is a plain inline <svg> of one path, no mark in the centre (Satori
 * cannot run `QrLogoMark`'s <Logo> reliably): level M, 29 modules plus the 4-module quiet zone = 37, so 150 px is 4.05 px
 * a module. DARK modules on a WHITE tile, never light on dark: an inverted code fails on some readers, and the tile is the
 * quiet zone. The tile and ink are literals because Satori has no stylesheet; a scannable code is ink on white whatever
 * the card's ground. The address is the share surface's (`tourneyhqCodeUrl("share")`), the home page and a tag.
 */
const TILE = "#ffffff";
const INK = "#000000";

/** Drawn once per render, on the server, with the encoder loaded here and nowhere in a page's download. */
export async function shareCodeDrawing(): Promise<QrDrawing> {
  const encode = (await import("qrcode-generator")).default as unknown as QrEncoder;
  return qrPath(qrModules(encode, tourneyhqCodeUrl("share")), 4);
}

export function ShareCode({ drawing, px = CODE_SHARE_PX }: { drawing: QrDrawing; px?: number }) {
  return (
    <div style={{ display: "flex", width: px, height: px, background: TILE, borderRadius: 10 }}>
      <svg width={px} height={px} viewBox={`0 0 ${drawing.size} ${drawing.size}`} style={{ display: "flex" }}>
        <path d={drawing.d} fill={INK} />
      </svg>
    </div>
  );
}
