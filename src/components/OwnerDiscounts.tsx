"use client";
import { TableScroll } from "@/components/TableScroll";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { useState, useTransition } from "react";
import { createDiscountCode, setDiscountCodeActive } from "@/app/actions/owner";
import { Icon } from "./Icon";
import { signUpLinkFor } from "@/lib/domain/discount";

/**
 * THE OWNER'S DISCOUNT CODES — generate a percentage-off code and hand it out.
 *
 * The owner sets the percent (and, optionally, a label, a redemption cap and an
 * expiry) and presses Generate; the code is created and shown to copy. The list
 * below is every code and how it is doing, with a switch to turn one off.
 *
 * Redemption at a paid upgrade is a later step — there is no billing flow yet —
 * so this generates and manages codes; it does not itself charge anyone.
 */
export function OwnerDiscounts({
  codes,
}: {
  codes: {
    code: string;
    percentOff: number;
    label: string;
    active: boolean;
    uses: string;
    expires: string;
  }[];
}) {
  const [percent, setPercent] = useState("20");
  const [label, setLabel] = useState("");
  const [max, setMax] = useState("");
  const [expires, setExpires] = useState("");
  const [made, setMade] = useState<{ code: string; percentOff: number } | null>(null);
  const [copied, setCopied] = useState<"" | "code" | "link">("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const generate = () => {
    setError("");
    setMade(null);
    setCopied("");
    // The one reading of a typed whole number: "12.5" is not a whole percent, and was rounded to 13.
    const p = figureOr(readWhole(percent), Number.NaN);
    if (!Number.isInteger(p) || p < 1 || p > 100) {
      setError("Enter a whole percent from 1 to 100.");
      return;
    }
    start(async () => {
      const res = await createDiscountCode({
        percentOff: p,
        label: label.trim(),
        maxRedemptions: max.trim() === "" ? null : figureOr(readWhole(max), Number.NaN),
        expiresAt: expires || null,
      });
      if (!res.ok || !res.code) setError(res.error ?? "Couldn't create the code.");
      else {
        setMade({ code: res.code, percentOff: res.percentOff ?? p });
        setLabel("");
        setMax("");
        setExpires("");
      }
    });
  };

  const copy = (text: string, what: "code" | "link" = "code") => {
    try {
      void navigator.clipboard?.writeText(text);
      setCopied(what);
    } catch {
      // Clipboard can be unavailable; the code is on screen to copy by hand.
    }
  };

  const toggle = (code: string, active: boolean) => {
    start(async () => {
      await setDiscountCodeActive(code, active);
    });
  };

  return (
    <div className="card elev-sm" style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <span className="card-title" style={{ fontSize: 15 }}>Discount codes</span>
        <span className="text-muted" style={{ fontSize: 13 }}>Generate a %-off code to give a club.</span>
      </div>

      <p className="text-muted" style={{ fontSize: 13, lineHeight: 1.5, margin: "8px 0 0" }}>
        Set the percentage and press <strong>Generate</strong>. A code is created for you to copy and send — or
        send the sign-up link, which opens the form with the code filled in. It comes off a club&rsquo;s{" "}
        <strong>first payment only</strong>: the first month, or the first year if they pay yearly. A club types it
        when it signs up or on its plan page. A <strong>label</strong> is your own note; a <strong>limit</strong>{" "}
        (how many clubs may use it) and an <strong>expiry</strong> are optional, and Stripe holds the club to both
        when it pays.
      </p>

      {/* Generate form */}
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap", marginTop: 12 }}>
        <span style={{ display: "inline-flex", flexDirection: "column", gap: 3 }}>
          <label htmlFor="disc-pct" style={{ fontSize: 13, fontWeight: 600 }}>Percent off</label>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <input
              id="disc-pct"
              className="input"
              inputMode="numeric"
              value={percent}
              onChange={(e) => setPercent(e.target.value.replace(/[^0-9]/g, ""))}
              style={{ width: 64, fontVariantNumeric: "tabular-nums" }}
              aria-label="Percent off"
            />
            <span className="text-muted" style={{ fontSize: 14 }}>%</span>
          </span>
        </span>
        <span style={{ display: "inline-flex", flexDirection: "column", gap: 3, flex: 1, minWidth: 160 }}>
          <label htmlFor="disc-label" style={{ fontSize: 13, fontWeight: 600 }}>Label <span className="text-muted" style={{ fontWeight: 400 }}>(optional)</span></label>
          <input
            id="disc-label"
            className="input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Launch — first 20 clubs"
            maxLength={80}
          />
        </span>
        <span style={{ display: "inline-flex", flexDirection: "column", gap: 3 }}>
          <label htmlFor="disc-max" style={{ fontSize: 13, fontWeight: 600 }}>Limit</label>
          <input
            id="disc-max"
            className="input"
            inputMode="numeric"
            value={max}
            onChange={(e) => setMax(e.target.value.replace(/[^0-9]/g, ""))}
            placeholder="∞"
            style={{ width: 64, fontVariantNumeric: "tabular-nums" }}
            aria-label="Redemption limit (blank for no limit)"
          />
        </span>
        <span style={{ display: "inline-flex", flexDirection: "column", gap: 3 }}>
          <label htmlFor="disc-exp" style={{ fontSize: 13, fontWeight: 600 }}>Expires</label>
          <input
            id="disc-exp"
            className="input"
            type="date"
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
            aria-label="Expiry date (optional)"
          />
        </span>
        <button type="button" className="btn btn-primary touch-target" onClick={generate} disabled={pending}>
          {pending ? "Working…" : "Generate"}
        </button>
      </div>

      {made && (
        <div
          style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: 12, padding: "10px 12px", borderRadius: 8, background: "var(--color-surface-2)" }}
        >
          <span className="text-muted" style={{ fontSize: 13 }}>New code — {made.percentOff}% off the first payment:</span>
          <code style={{ fontFamily: "var(--font-mono, monospace)", fontSize: 18, fontWeight: 700, letterSpacing: "0.06em" }}>
            {made.code}
          </code>
          <button type="button" className="btn btn-ghost touch-target" onClick={() => copy(made.code)}>
            {copied === "code" ? (
              <>
                <Icon name="check-circle" /> Copied
              </>
            ) : (
              "Copy"
            )}
          </button>
          <button
            type="button"
            className="btn btn-ghost touch-target"
            onClick={() => copy(signUpLinkFor(window.location.origin, made.code), "link")}
          >
            {copied === "link" ? (
              <>
                <Icon name="check-circle" /> Link copied
              </>
            ) : (
              "Copy sign-up link"
            )}
          </button>
        </div>
      )}
      {error && (
        <div style={{ marginTop: 10 }}>
          <span className="form-error" style={{ margin: 0 }}>
            <Icon name="warning-circle" /> {error}
          </span>
        </div>
      )}

      {/* Existing codes */}
      <TableScroll label="Discount codes" style={{ marginTop: 14 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Code</th>
              <th style={{ textAlign: "right" }}>Off</th>
              <th>Label</th>
              <th style={{ textAlign: "right" }}>Used</th>
              <th>Expires</th>
              <th style={{ textAlign: "right" }}></th>
            </tr>
          </thead>
          <tbody>
            {codes.map((c) => (
              <tr key={c.code} style={{ opacity: c.active ? 1 : 0.55 }}>
                <td style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 600, letterSpacing: "0.04em" }}>{c.code}</td>
                <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{c.percentOff}%</td>
                <td className="text-muted">{c.label || "—"}</td>
                <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{c.uses}</td>
                <td className="text-muted">{c.expires || "—"}</td>
                <td style={{ textAlign: "right" }}>
                  <button
                    type="button"
                    className="btn btn-ghost touch-target"
                    onClick={() => toggle(c.code, !c.active)}
                    disabled={pending}
                    style={{ fontSize: 13 }}
                  >
                    {c.active ? "Turn off" : "Turn on"}
                  </button>
                </td>
              </tr>
            ))}
            {codes.length === 0 && (
              <tr>
                <td colSpan={6} className="text-muted" style={{ fontSize: 13, padding: 16 }}>
                  No codes yet — generate one above.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
