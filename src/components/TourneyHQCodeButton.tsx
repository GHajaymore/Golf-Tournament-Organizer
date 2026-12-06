"use client";
import { useEffect, useId, useRef, useState } from "react";
import { qrModules, qrPath, showsWordmark, CODE_SHEET_PX, type QrDrawing, type QrEncoder } from "@/lib/qr";
import { tourneyhqCodeUrl } from "@/lib/domain/tourneyhq-code";
import { Lockup } from "./Lockup";
import { LOGO_SIZE } from "./Logo";
import { QrLogoMark } from "./QrLogoMark";

/**
 * THE BUTTON AFTER TOURNEYHQ'S NAME (2026-12-06): "can we add barcode right after powered by TourneyHQ?"
 *
 * What stands at the logo's size (19 px) is a GLYPH, three finder squares and four modules in the text colour:
 * a picture of a code, not a code, because a real one that small is 0.46 px a module and no camera reads it.
 * Pressing it opens a dialog with the real code at 240 px (5.85 px a module, read from arm's length), "Powered
 * by" and the lockup under it (240 px is wide enough for the name, `showsWordmark`), and Done.
 *
 * THE ENCODER LOADS ON THE FIRST OPEN, never with the page (a dynamic import, as the sign-up poster
 * does), so no screen's first download grows by it. If it cannot load the dialog says so and gives the address
 * in words: a code that is meant to be scanned may not fail silently.
 *
 * The address carries the surface and nothing else (`tourneyhqCodeUrl`).
 */
export function TourneyHQCodeButton({ line = false }: { /** The console's foot: the quiet words "Powered by TourneyHQ", no glyph. The same sheet opens. */ line?: boolean }) {
  const [open, setOpen] = useState(false);
  const [drawing, setDrawing] = useState<QrDrawing | null>(null);
  const [failed, setFailed] = useState(false);
  const titleId = useId();
  const doneRef = useRef<HTMLButtonElement>(null);
  const url = tourneyhqCodeUrl("top");

  useEffect(() => {
    if (!open || drawing) return;
    let live = true;
    import("qrcode-generator")
      .then((m) => {
        if (live) setDrawing(qrPath(qrModules(m.default as unknown as QrEncoder, url, { logo: true }), 4, { logo: true }));
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [open, drawing, url]);

  useEffect(() => {
    if (!open) return;
    doneRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      {line ? (
        <button
          type="button"
          aria-haspopup="dialog"
          data-tourneyhq-code-line=""
          onClick={() => setOpen(true)}
          className="text-muted"
          style={{ background: "none", border: 0, padding: 0, minHeight: 44, font: "inherit", fontSize: 13, textAlign: "left", cursor: "pointer" }}
        >
          Powered by TourneyHQ
        </button>
      ) : (
      <button
        type="button"
        aria-label="Show TourneyHQ's code"
        aria-haspopup="dialog"
        data-tourneyhq-code-button=""
        onClick={() => setOpen(true)}
        style={{
          // A 48 px hit area that does not make the header taller than the lockup it sits beside.
          width: 48,
          height: 48,
          margin: "-12px -8px",
          flex: "none",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          background: "none",
          border: 0,
          padding: 0,
          color: "var(--color-text)",
          cursor: "pointer",
        }}
      >
        <CodeGlyph size={LOGO_SIZE.sm} />
      </button>
      )}
      {open && (
        <div className="dialog-backdrop" onClick={() => setOpen(false)}>
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
            <div className="dialog-title" id={titleId}>
              Powered by TourneyHQ
            </div>
            <div className="dialog-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, textAlign: "center" }}>
              {drawing ? (
                <svg
                  viewBox={`0 0 ${drawing.size} ${drawing.size}`}
                  width={CODE_SHEET_PX}
                  height={CODE_SHEET_PX}
                  role="img"
                  aria-label="QR code: opens TourneyHQ's home page"
                  shapeRendering="crispEdges"
                  data-tourneyhq-code=""
                  style={{ display: "block", maxWidth: "100%", height: "auto" }}
                >
                  {/* Ink on white whatever the theme: a reader needs dark on light. */}
                  <rect width={drawing.size} height={drawing.size} fill="#fff" />
                  <path d={drawing.d} fill="#000" />
                  {drawing.logo && <QrLogoMark logo={drawing.logo} />}
                </svg>
              ) : (
                // Reserves the code's own square, so the dialog does not jump when it arrives.
                <div style={{ width: CODE_SHEET_PX, height: CODE_SHEET_PX, maxWidth: "100%" }} aria-hidden="true" />
              )}
              {failed && (
                <p role="status" style={{ margin: 0, fontSize: 14 }}>
                  The code could not be drawn. Go to tourneyhq.club instead.
                </p>
              )}
              {showsWordmark((CODE_SHEET_PX * 25.4) / 96) && <Lockup size={LOGO_SIZE.md} />}
              <p style={{ margin: 0, fontSize: 14, color: "var(--color-text-muted)" }}>Point a phone camera at the code to open TourneyHQ.</p>
            </div>
            <div className="dialog-actions">
              <button ref={doneRef} type="button" className="btn btn-primary" onClick={() => setOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Three finder squares and four modules: a picture of a code. Not scannable, and not meant to be. */
export function CodeGlyph({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden="true" focusable="false" shapeRendering="crispEdges" fill="currentColor">
      {/* The three finders: a ring and a dot each. */}
      <path fillRule="evenodd" d="M0 0h4v4H0zM1 1v2h2V1z" />
      <path fillRule="evenodd" d="M6 0h4v4H6zM7 1v2h2V1z" />
      <path fillRule="evenodd" d="M0 6h4v4H0zM1 7v2h2V7z" />
      {/* Four modules where the fourth finder would be. */}
      <path d="M6 6h1.5v1.5H6zM8.5 6H10v1.5H8.5zM6 8.5h1.5V10H6zM8.5 8.5H10V10H8.5z" />
    </svg>
  );
}
