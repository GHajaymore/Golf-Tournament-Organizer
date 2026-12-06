import { describe, it, expect } from "vitest";
import qrcode from "qrcode-generator";
import jsQR from "jsqr";
import { CODE_SURFACES, CODE_QUERY_KEY, TOURNEYHQ_HOME, tourneyhqCodeUrl, type CodeSurface } from "../tourneyhq-code";
import {
  CODE_CARD_MM,
  CODE_MIN_MODULE_MM,
  CODE_MIN_MODULE_PX,
  CODE_SHARE_PX,
  CODE_SHEET_PX,
  QR_WORDMARK_MIN_MM,
  qrModules,
  showsWordmark,
  type QrEncoder,
} from "../../qr";

const encode = qrcode as unknown as QrEncoder;

/** The longest address a code carries, and a code's real module count with the mark (level H). */
const modulesFor = (url: string) => qrModules(encode, url, { logo: true }).length;

/**
 * TOURNEYHQ'S "POWERED BY" CODE (2026-12-06): where it points, what it may carry, how big it is drawn.
 */
describe("the address a TourneyHQ code carries", () => {
  it("is the home page and ONE query key, the surface, for every surface", () => {
    for (const s of CODE_SURFACES) {
      const u = new URL(tourneyhqCodeUrl(s));
      expect(u.origin, s).toBe("https://tourneyhq.club");
      expect(u.pathname, s).toBe("/");
      expect([...u.searchParams.keys()], s).toEqual([CODE_QUERY_KEY]);
      expect(CODE_SURFACES as readonly string[], s).toContain(u.searchParams.get(CODE_QUERY_KEY));
      expect(u.hash, s).toBe("");
      expect(u.username + u.password, s).toBe("");
    }
  });

  it("has the surfaces decided, with tags of five letters or fewer, and the exact strings", () => {
    expect([...CODE_SURFACES]).toEqual(["top", "card", "share"]);
    for (const s of CODE_SURFACES) expect(s.length).toBeLessThanOrEqual(5);
    expect(TOURNEYHQ_HOME).toBe("https://tourneyhq.club");
    expect(tourneyhqCodeUrl("card")).toBe("https://tourneyhq.club/?qr=card");
  });

  it("CONTROL: a planted second key is seen by the same check (so the check can fail)", () => {
    const planted = new URL("https://tourneyhq.club/?qr=card&club=x");
    expect([...planted.searchParams.keys()]).not.toEqual([CODE_QUERY_KEY]);
  });

  it("refuses any surface that is not on the list, so free text never reaches a printed address", () => {
    for (const bad of ["", "club=zz-heathland", "card&event=1", "card#x", "CARD", "../card", "foot"]) {
      expect(() => tourneyhqCodeUrl(bad as CodeSurface), bad).toThrow();
    }
  });
});

describe("the size of a code, measured with the real encoder", () => {
  // The module count each address really makes, quiet zone (4 each side) included.
  const total = (s: CodeSurface) => modulesFor(tourneyhqCodeUrl(s)) + 8;

  it("the printed card's 15 mm gives at least 0.36 mm a module (the ?from=qr-card form would not)", () => {
    expect(CODE_CARD_MM / total("card")).toBeGreaterThanOrEqual(CODE_MIN_MODULE_MM);
    // MUTATION'S ANSWER, kept as a control: the longer address pushes the card code to version 5 and under the bar.
    const longer = modulesFor("https://tourneyhq.club/?from=qr-card") + 8;
    expect(CODE_CARD_MM / longer, "CONTROL: the longer address is under the bar").toBeLessThan(CODE_MIN_MODULE_MM);
  });

  it("the 240 px sheet gives at least 2.34 px a module, and a 150 px share card on a 1200 px canvas too", () => {
    expect(CODE_SHEET_PX / total("top")).toBeGreaterThanOrEqual(CODE_MIN_MODULE_PX);
    // The share card draws level M without the mark (Satori cannot run the mark): 29 modules.
    const share = qrModules(encode, tourneyhqCodeUrl("share")).length + 8;
    expect(CODE_SHARE_PX / share).toBeGreaterThanOrEqual(CODE_MIN_MODULE_PX);
  });

  it("every address fits version 4 with the mark, so one module count holds for all of them", () => {
    for (const s of CODE_SURFACES) expect(modulesFor(tourneyhqCodeUrl(s)), s).toBe(33);
  });

  it("the sizes are the ones decided: 240 px sheet, 150 px share, 15 mm card", () => {
    expect([CODE_SHEET_PX, CODE_SHARE_PX, CODE_CARD_MM]).toEqual([240, 150, 15]);
  });

  it("carries the name under it only where the brand guide allows: the sheet yes, the 15 mm card no", () => {
    expect(showsWordmark((CODE_SHEET_PX * 25.4) / 96)).toBe(true);
    expect(showsWordmark(CODE_CARD_MM)).toBe(false);
    expect(CODE_CARD_MM).toBeLessThan(QR_WORDMARK_MIN_MM);
  });
});

describe("a code reads", () => {
  it("decodes to its own address at 3 px and at 6 px a module, for every surface", () => {
    for (const s of CODE_SURFACES) {
      const modules = qrModules(encode, tourneyhqCodeUrl(s), { logo: true });
      for (const perModule of [3, 6]) {
        const quiet = 4;
        const n = modules.length;
        const side = (n + quiet * 2) * perModule;
        const data = new Uint8ClampedArray(side * side * 4).fill(255);
        modules.forEach((row, r) =>
          row.forEach((dark, c) => {
            if (!dark) return;
            for (let y = (r + quiet) * perModule; y < (r + quiet + 1) * perModule; y++)
              for (let x = (c + quiet) * perModule; x < (c + quiet + 1) * perModule; x++) data.fill(0, (y * side + x) * 4, (y * side + x) * 4 + 3);
          }),
        );
        expect(jsQR(data, side, side)?.data, `${s} at ${perModule} px a module`).toBe(tourneyhqCodeUrl(s));
      }
    }
  });
});
