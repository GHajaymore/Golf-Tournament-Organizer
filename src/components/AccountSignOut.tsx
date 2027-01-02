"use client";
import { signOutAction } from "@/app/actions/auth";
import { releaseThisDevicesPush } from "@/lib/push-client";
import { ConfirmButton } from "./ConfirmButton";
import { useAction } from "./useAction";

/** YOUR ACCOUNT'S SIGN OUT ASKS FIRST (2 Jan 2027): it stands where the club home's "Your account" was tapped, and a repeat tap signed her out. The question is the one the round code's screens ask. This phone's alerts still leave with her. */
export function AccountSignOut() {
  const { pending, error, run } = useAction();
  const out = () => run(async () => (await signOutAction(await releaseThisDevicesPush()), { ok: true }));
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: 8, minWidth: 0 }}>
      <ConfirmButton onConfirm={out} label="Sign out" confirmLabel="Yes, sign out" keepLabel="Stay" title="Sign out" icon="sign-out" className="btn btn-secondary" style={{ fontSize: 12 }} disabled={pending} />
      {error && <p className="form-error" role="alert" style={{ margin: 0, flexBasis: "100%" }}>{error}</p>}
    </div>
  );
}
