import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/prizes" }));
vi.mock("@/app/actions/skins", () => ({ saveSkinsPot: async () => ({ ok: true }), setSkinsEntrants: async () => ({ ok: true }) }));
vi.mock("@/app/actions/side-games", () => ({ saveSideGame: async () => ({ ok: true }), setSideGameEntrants: async () => ({ ok: true }) }));

const { SideBetStart } = await import("@/components/SideBetStart");

/** WA-37: a control shut by the money lock carries the lock mark beside it (the banner says why); an open one does not. */
describe("Start a side game on a completed tournament", () => {
  const draw = (locked: boolean) => renderToStaticMarkup(<SideBetStart stageId="s1" field={[{ id: "a", name: "Zz Player" }]} taken={[]} locked={locked} asPlayer={false} />);

  it("is disabled and carries the lock mark", () => {
    const html = draw(true);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[^]*Start a side game/);
    expect(html).toContain('aria-label="Locked — see above"');
  });
  it("CONTROL: open, it is enabled and has no lock mark", () => {
    const html = draw(false);
    expect(html).not.toMatch(/<button[^>]*disabled/);
    expect(html).not.toContain("Locked — see above");
  });
});
