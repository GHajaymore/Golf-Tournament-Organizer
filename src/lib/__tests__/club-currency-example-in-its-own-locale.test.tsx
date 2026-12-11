import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { OrgProfileProvider } from "@/components/OrgProfileProvider";
import { CurrencyPicker } from "@/components/CurrencyPicker";

/**
 * CLUB SETTINGS' EXAMPLE AMOUNT IS WRITTEN THE WAY THE CLUB WRITES ONE (2026-12-11, international S3).
 *
 * The currency control shows a worked example so a secretary sees a wrong choice before a prize list
 * does. It was written the American way whatever the club had chosen beside it: a Canadian club whose
 * every screen writes "$1,234.56" read "CA$1,234.56" on the control, and a Quebec club read
 * "CA$1,234.56" for what its screens write "1 234,56 $". The expectations are typed from how each
 * country writes its own money, not asked of the formatter.
 */
const NBSP = String.fromCharCode(0xa0);
const example = (currency: string, locale: string) => {
  const html = renderToStaticMarkup(
    <OrgProfileProvider kind="club" country="CA">
      <CurrencyPicker currency={currency} locale={locale} />
    </OrgProfileProvider>,
  );
  const m = /Amounts appear as <b>([^<]*)<\/b>/.exec(html);
  expect(m, "CONTROL: the example sentence was not found").not.toBeNull();
  // The markup escapes nothing in these figures, but a no-break space may come out as an entity.
  return m![1].split("&nbsp;").join(NBSP);
};

describe("the currency example on Club settings", () => {
  it("is written in the club's own way", () => {
    expect(example("CAD", "en-CA")).toBe("$1,234.56");
    expect(example("CAD", "fr-CA")).toBe(`1${NBSP}234,56${NBSP}$`);
    expect(example("NZD", "en-NZ")).toBe("$1,234.56");
    expect(example("EUR", "de-DE")).toBe(`1.234,56${NBSP}${String.fromCharCode(0x20ac)}`);
  });

  it("CONTROL: an American club still reads the American way, and a Canadian dollar is told apart there", () => {
    expect(example("USD", "en-US")).toBe("$1,234.56");
    expect(example("CAD", "en-US")).toBe("CA$1,234.56");
  });
});
