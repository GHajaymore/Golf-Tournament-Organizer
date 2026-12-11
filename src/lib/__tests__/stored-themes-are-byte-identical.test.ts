import { describe, it, expect } from "vitest";
import { pinHashes, pinSize } from "./stored-theme-pin";
import { themeCss, DEFAULT_CLUB_THEME } from "../themes";

/**
 * PRODUCTION'S STYLESHEET IS BYTE-IDENTICAL FOR EVERY CLUB (S0c, 8 Dec 2026; QA condition C2).
 *
 * S0c rebuilt the derivation behind `themeCss` (one `deriveTokens`, a palette input, the fixed meaning
 * colours) and promised that no club sees a pixel move until the C slices redraw their screens. That
 * is proved here, not argued: every stored look (every main preset x every second preset x three
 * appearances, a typed colour every 5 degrees at three saturations and three lightnesses in both roles,
 * and the fallbacks) is rendered and hashed, and the hashes were recorded on #1492's head BEFORE S0c
 * changed a line. Generator: `stored-theme-pin.ts`.
 *
 * If a later PR changes the stylesheet ON PURPOSE (a C slice), it regenerates this pin and its body
 * says which clubs see what change; "nothing visible" may then not be claimed.
 */
const PIN: Record<string, string> = {
  "themeCss: custom as main": "0034985e566b36ca7bee250c73319816ac4038996bb29ccbaa688e0d6ec62d51",
  "themeCss: custom as second": "43e856424db73ad6bfa2b43a03fc53856e500d3296bea1e8c85c2a6ff9a8089f",
  "themeCss: fallbacks": "50077e33ee245383290fc2e7cc24d7d5e182c45331f63fb43d3f9d6c320b4e33",
  "themeCss: presets auto": "a3976a67b15e8c368bd9a0d36f0d7a93eaca200f89998ae6690906d91ce94381",
  "themeCss: presets dark": "63488a74798c2a44880b1b78b8bce658a14690f38c1b4db81c9646636cfaaac6",
  "themeCss: presets light": "ddeff6fbc8db2d9ce0a6ffc1de2ee42e1bb502a4a119a9931c7ac148e525951b",
  "themeVarsFor: custom as main": "babb1dd7db064078011431a167b955a14f73a8d0aa1f3a4f26b690cc691c96a6",
  "themeVarsFor: custom as second": "63d27bed24bbb3bff5bd1d63833d8b398b88da77c39c3237b406eea186fc83d9",
  "themeVarsFor: fallbacks": "4a483766a3553d96cd2410ec7c57a354f0adf17913c3fd00c32669381a41e4bc",
  // The same for every appearance: the picker's vars are per ground, not per stored appearance.
  "themeVarsFor: presets auto": "2570fd83f22298462b271b3d274074527d4991c314b6c9096760a9b4b7c1c7db",
  "themeVarsFor: presets dark": "2570fd83f22298462b271b3d274074527d4991c314b6c9096760a9b4b7c1c7db",
  "themeVarsFor: presets light": "2570fd83f22298462b271b3d274074527d4991c314b6c9096760a9b4b7c1c7db",
};

describe("every stored look renders exactly as it did before S0c", () => {
  it("covers every stored look (control: the generator is not empty)", () => {
    expect(pinSize()).toBeGreaterThan(4000);
    expect(themeCss(DEFAULT_CLUB_THEME, "#x").length).toBeGreaterThan(200);
  });

  it("matches the pin, group by group", () => {
    expect(pinHashes()).toEqual(PIN);
  });
});
