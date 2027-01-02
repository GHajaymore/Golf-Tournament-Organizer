"use client";
import { signOutAction, signOutEverywhereAction } from "@/app/actions/auth";
import { releaseThisDevicesPush } from "@/lib/push-client";
import { ConfirmButton } from "./ConfirmButton";
import { inWords, useAction } from "./useAction";

/** YOUR ACCOUNT'S SIGN OUT ASKS FIRST (2 Jan 2027): it stands where the club home's "Your account" was tapped, and a repeat tap signed her out. The question is the one the round code's screens ask. This phone's alerts still leave with her.
 *  With `everywhere` it is the press that ends every sign-in, which the player's sign-out question links to from the middle of a phone. */
export function AccountSignOut({ label = "Sign out", everywhere = false }: { label?: string; everywhere?: boolean }) {
  const { pending, error, run } = useAction();
  const out = () => run(() => inWords(async () => (await (everywhere ? signOutEverywhereAction() : signOutAction(await releaseThisDevicesPush())), { ok: true }), { not: "Not signed out", nothingTyped: true, anyEventOpen: true }));
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: everywhere ? undefined : "flex-end", alignItems: "center", gap: 8, minWidth: 0, marginLeft: everywhere ? undefined : "auto" }}>
      <ConfirmButton onConfirm={out} label={label} confirmLabel={everywhere ? "Yes, sign out everywhere" : "Yes, sign out"} keepLabel="Stay" title={label} icon="sign-out" className="btn btn-secondary" style={everywhere ? undefined : { fontSize: 12 }} disabled={pending} />
      {/* Its room is kept: a refusal comes late, and would push down what is under it. */}
      <div style={{ flexBasis: "100%", minHeight: 40 }}>{error && <p className="form-error" role="alert" style={{ margin: 0 }}>{error}</p>}</div>
    </div>
  );
}
