"use client";
import { useId, useState, useTransition } from "react";
import { addAccount, setAccountRole, removeAccount } from "@/app/actions/tournament";
import { ROLE_OPTS, describeRoleChange, type RoleChange } from "@/lib/access-roles";
import { roleName } from "@/lib/roles";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import { EMAIL_MAX, PERSON_NAME_MAX } from "@/lib/domain/typed-limits";
import { bringIntoView } from "@/lib/bring-into-view";

interface AccountRow {
  id: string;
  name: string;
  email: string;
  role: string;
}

/**
 * The inline confirmation for a role change.
 *
 * A separate press, not a dialog — dialogs get dismissed on reflex, and the
 * whole point is that a re-role has to be read before it happens. The button
 * restates the change in full, and a demotion (especially the last organizer's)
 * says what is being given up rather than just "Confirm".
 */
export function RoleChangeConfirm({
  change,
  pending,
  onConfirm,
  onCancel,
}: {
  change: RoleChange;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
      <p style={{ fontSize: 13, margin: 0, lineHeight: 1.45 }}>
        {change.question ?? (
          <>
            Change <b>{change.name}</b> from {change.from} to <b>{change.to}</b>?
          </>
        )}
        {change.lastAdmin ? (
          <span style={{ display: "block", color: "var(--color-danger)", marginTop: 2 }}>
            <Icon name="warning" /> This is the only {change.adminName}
            {(change.place ?? "on the event") && ` ${change.place ?? "on the event"}`} — promote someone else first,
            or this will be refused.
          </span>
        ) : change.ends ? (
          <span style={{ display: "block", marginTop: 2 }}>{change.ends}</span>
        ) : change.demotion ? (
          <span className="text-muted" style={{ display: "block", marginTop: 2 }}>
            {change.name} loses {change.from} access.
          </span>
        ) : change.grants ? (
          <span className="text-muted" style={{ display: "block", marginTop: 2 }}>
            {change.grants}
          </span>
        ) : null}
      </p>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button
          type="button"
          className={change.demotion ? "btn" : "btn btn-primary"}
          style={
            change.demotion
              ? {
                  fontSize: 13,
                  color: "var(--color-danger)",
                  borderColor: "color-mix(in srgb, var(--color-danger) 50%, transparent)",
                }
              : { fontSize: 13 }
          }
          disabled={pending}
          onClick={onConfirm}
        >
          <Icon name="check" /> {pending ? "Saving…" : (change.yes ?? `Yes — make ${change.name} ${change.to}`)}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ fontSize: 13 }}
          disabled={pending}
          onClick={onCancel}
        >
          {change.no ?? "Cancel"}
        </button>
      </div>
    </div>
  );
}

export function AccessClient({
  eventId,
  accounts,
  organizer = "organizer",
}: {
  /** The tournament this screen is showing; each press says so, and the server refuses a press for any other (B184). */
  eventId: string;
  accounts: AccountRow[];
  /** The club's word for who runs it — organizer or organiser (`golf-terms.ts`). */
  organizer?: string;
}) {
  const fid = useId();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("player");
  const [error, setError] = useState("");
  /** The row a refusal belongs to: said in that row, beside the press, not above the table (a phone shows the row, not the head). */
  const [errorRow, setErrorRow] = useState("");
  /** "Add account" refused — said beside it, not with the table's refusals. */
  const [addError, setAddError] = useState("");
  // The role change awaiting a second, deliberate press. Only ever one at a
  // time — picking a role on another row moves the confirmation there.
  const [confirm, setConfirm] = useState<{ accountId: string; next: string } | null>(null);
  const [pending, startTransition] = useTransition();

  // Same count the server guards on, so "the only Organizer" reads the same way
  // in the warning as it does in the refusal.
  const adminCount = accounts.filter((a) => a.role === "admin").length;

  // The role a row's radios should show: the pending choice if this row is the
  // one being changed, otherwise the committed role.
  const shownRole = (a: AccountRow) => (confirm?.accountId === a.id ? confirm.next : a.role);

  const requestRole = (a: AccountRow, next: string) => {
    setError("");
    // Re-picking the current role just cancels any pending confirmation.
    if (a.role === next) {
      setConfirm(null);
      return;
    }
    setConfirm({ accountId: a.id, next });
  };

  const commitRole = () => {
    if (!confirm) return;
    const { accountId, next } = confirm;
    setError("");
    startTransition(async () => {
      const result = await setAccountRole(eventId, accountId, next);
      if (!result.ok) {
        setErrorRow(accountId);
        setError(result.error ?? "Something went wrong.");
        return;
      }
      setConfirm(null);
    });
  };

  const doRemove = (accountId: string) => {
    setError("");
    startTransition(async () => {
      const result = await removeAccount(eventId, accountId);
      if (!result.ok) {
        setErrorRow(accountId);
        setError(result.error ?? "Something went wrong.");
      }
    });
  };

  return (
    // The tournament's own staff: locked in an archived tournament wherever it is drawn (`archive-read-only.ts`).
    <div className="page-split" data-this-tournament="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 320px", gap: 16, alignItems: "start" }}>
      <div className="card elev-sm">
        <span className="card-title" style={{ fontSize: 15 }}>Accounts</span>
        <p className="text-muted" style={{ fontSize: 13, margin: "-2px 0 4px" }}>
          <b>{roleName("admin", organizer)}</b> — full control. <b>Assistant</b> — operational tasks (players, flights, rounds,
          scores), but not event setup, access, or deletion. <b>Player</b> — schedule, scores, leaderboard.
        </p>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th style={{ width: 260 }}>Role</th>
                <th style={{ width: 60 }} />
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => {
                const change =
                  confirm?.accountId === a.id ? describeRoleChange(a, confirm.next, adminCount, organizer) : null;
                return (
                  <tr key={a.id}>
                    <td style={{ fontWeight: 500 }}>{a.name}</td>
                    <td className="text-muted">{a.email}</td>
                    <td>
                      <div className="seg">
                        {ROLE_OPTS.map((o) => (
                          <label className="seg-opt" key={o.v}>
                            <input
                              type="radio"
                              name={`role-${a.id}`}
                              checked={shownRole(a) === o.v}
                              disabled={pending}
                              onChange={() => requestRole(a, o.v)}
                            />
                            {roleName(o.v, organizer)}
                          </label>
                        ))}
                      </div>
                      {change && (
                        <RoleChangeConfirm
                          change={change}
                          pending={pending}
                          onConfirm={commitRole}
                          onCancel={() => setConfirm(null)}
                        />
                      )}
                      {/* A refusal is said in the row of the press (a role change or a removal), where a phone is looking. */}
                      {error && errorRow === a.id && (
                        <p role="alert" style={{ fontSize: 13, margin: "6px 0 0", color: "var(--color-danger)" }} ref={bringIntoView}>
                          <Icon name="warning-circle" /> {error}
                        </p>
                      )}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {/* This screen asked before a role CHANGE and not before
                          a removal, which is backwards: demoting somebody is
                          undone by promoting them again, and revoking their
                          access is not. */}
                      <ConfirmButton
                        icon="x"
                        title={`Remove ${a.name || "this person"}'s access`}
                        confirmLabel="Remove access"
                        disabled={pending}
                        onConfirm={() => doRemove(a.id)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card elev-sm" style={{ gap: 12 }}>
        <span className="card-title" style={{ fontSize: 15 }}>Add account</span>
        <div className="field"><label htmlFor={`${fid}-name`}>Name</label><input id={`${fid}-name`} className="input" value={name} maxLength={PERSON_NAME_MAX} onChange={(e) => setName(e.target.value)} /></div>
        <div className="field"><label htmlFor={`${fid}-email`}>Email</label><input id={`${fid}-email`} className="input" type="email" maxLength={EMAIL_MAX} value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div className="field">
          <span className="field-caption" id={`${fid}-role`}>Role</span>
          <div className="seg" role="group" aria-labelledby={`${fid}-role`}>
            {ROLE_OPTS.map((o) => (
              <label className="seg-opt" key={o.v}>
                <input type="radio" name="newrole" checked={role === o.v} onChange={() => setRole(o.v)} />
                {roleName(o.v, organizer)}
              </label>
            ))}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-block"
          disabled={pending || !name.trim() || !email.trim()}
          aria-describedby={!name.trim() || !email.trim() ? `${fid}-add-why` : undefined}
          onClick={() => {
            setError("");
            setAddError("");
            startTransition(async () => {
              const result = await addAccount(eventId, name, email, role);
              if (!result.ok) {
                // Beside this button, not at the head of the accounts table.
                setAddError(result.error ?? "Something went wrong.");
                return;
              }
              setName("");
              setEmail("");
              setRole("player");
            });
          }}
        >
          <Icon name="plus" /> Add account
        </button>
        {/* Why the button is greyed, under it, until it is not (console sweep, J51). */}
        {(!name.trim() || !email.trim()) && (
          <p id={`${fid}-add-why`} className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            Enter a name and an email to add an account.
          </p>
        )}
        {addError && (
          <p className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
            <Icon name="warning-circle" /> {addError}
          </p>
        )}
      </div>
    </div>
  );
}
