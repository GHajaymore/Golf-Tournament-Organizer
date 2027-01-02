"use client";
import { useId, useRef, useState } from "react";
import { useOrgProfile } from "@/components/OrgProfileProvider";
import {
  addOrganizationMember,
  setOrganizationMemberRole,
  removeOrganizationMember,
} from "@/app/actions/organization";
import { approveJoinRequest, declineJoinRequest, dismissNamesakeNotice } from "@/app/actions/join";
import type { AccessReport } from "@/lib/services/access";
import type { PendingAsk } from "@/lib/services/join-requests";
import type { OpenNamesakeNotice } from "@/lib/services/namesake-notice";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";
import { RefusalLine } from "./RefusalLine";
import { bringIntoView } from "@/lib/bring-into-view";
import { useAction } from "./useAction";
import { useSecondTap } from "./useSecondTap";
import { useWiderThanItsFrame } from "./useWiderThanItsFrame";
import { roleName, orgRoleName } from "@/lib/roles";
import { mayChangeMembership } from "@/lib/domain/membership-rule";
import { describeOrgRoleChange, describeStaffRemoval } from "@/lib/access-roles";
import { seatsEndedWords } from "@/lib/domain/staff-leaving";
import { RoleChangeConfirm } from "./AccessClient";
import { useHeldRows, type HeldRow } from "./room/useHeldRows";
import "./people-table.css";
import { EMAIL_MAX, PERSON_NAME_MAX } from "@/lib/domain/typed-limits";

/**
 * "Commissioner", not "Owner". Ajay's call, 2026-08-21 — a considered choice,
 * so do not quietly "correct" it back.
 *
 * The stored value stays `owner`, deliberately. It is read by sixteen places in
 * the access layer — `canAdministerOrg`, the seat count in `limits.ts`,
 * `org-access.ts`, the org-owner backfill — and every one of them is an
 * authorization decision. Renaming a string that gates authorization, to change
 * a word no user can see, is risk bought for nothing. What people read is this
 * map, and this map is the whole of it.
 *
 * Why not "Owner" or "Account holder": at a club the person in this seat is
 * usually the PROFESSIONAL or the competition secretary — an employee. The club
 * holds the account; they only run it. Any word asserting ownership is
 * therefore false for the most professional audience, while being exactly right
 * for a society. "Commissioner" describes CONTROL rather than property, which
 * is true for the pro, the society captain and one person running an outing
 * alike.
 *
 * The known cost, accepted: a golf club has a Captain, a Secretary and a
 * President, and no Commissioner — so it reads as borrowed at a club, and it
 * does not by itself say "billing". The sentence below carries the billing
 * meaning explicitly for that reason, and it must keep doing so.
 *
 * Rejected: "Captain", which is the right word in the real world and cannot be
 * had — `captainId` already means a FLIGHT's captain, and one word with two
 * meanings is the defect this codebase keeps unwinding. "Head" reads as Head
 * Professional. "Organizer" is taken by the per-event role below.
 */
// The names come from `roles.ts`, where the invitation email reads them too.
const ORG_ROLE_OPTS = ["owner", "admin", "member", "guest"].map((v) => ({ v, l: orgRoleName(v) }));
export function OrganizationAccess({
  report,
  canEdit,
  actorRole,
  asks,
  namesakes = [],
  seats,
  organizer = "organizer",
  clubName = "",
  actorEmail = "",
  room = false,
}: {
  /** The new look: a row answered or removed keeps its place until the page is opened again, so a second tap on the same spot finds nobody else's press. */
  room?: boolean;
  /** The club, as the question before a removal names it. */
  clubName?: string;
  /** Who is pressing, so their own row is not told they take over from themselves. */
  actorEmail?: string;
  /** The club's word for who runs it — organizer or organiser (`golf-terms.ts`). */
  organizer?: string;
  report: AccessReport;
  canEdit: boolean;
  /** The caller's own club role ("owner" = Commissioner), for greying what the server would refuse (`mayChangeMembership`). */
  actorRole: string | null;
  /** People waiting to be let in. Empty for almost every club, almost always. */
  asks: PendingAsk[];
  /** Clubs of this name set up nearby, worded for this club. Empty for almost every club. */
  namesakes?: OpenNamesakeNotice[];
  /**
   * How many people hold a STAFF SEAT — the number the plan allowance counts,
   * and the number the stat card at the top of this page prints.
   *
   * PASSED IN, not derived here, and that is the point. This table and that
   * card both used the word "staff" for two different sets, and on real rows
   * they disagreed in BOTH directions (measured 2026-09-21): the seeded club
   * read 1 against 2, because the roster holds a `member` who has no organizer
   * rights at all; the demo club read 3 against 1, because two people hold
   * admin on individual events and have no organization row. Neither set
   * contains the other, so the comment on that card claiming it was the
   * broader one was wrong.
   *
   * `staffSeatCount` is the single definition — organizer or assistant rights
   * anywhere in the outfit, deduplicated by email — and it is the one with
   * money attached, since it is what refuses the next person added. Computing
   * a second opinion from `report` here is exactly how the two came to
   * disagree, so this takes the authoritative number rather than recomputing
   * one that would agree only by luck.
   */
  seats: number;
}) {
  /** "club" / "society" / "outing" — the thing a role can be inherited FROM. */
  // The RESOLVED profile from the console context, not `orgProfile(orgKind)`:
  // the kind alone cannot know what this outfit CALLS itself, so a US league
  // read "society" here. The provider carries kind, country and the override
  // together and every screen in the console is inside it.
  const from = useOrgProfile().noun;
  const [email, setEmail] = useState("");
  const fid = useId();
  const [name, setName] = useState("");
  const [role, setRole] = useState("member");
  /** The role each waiting person would be given, keyed by request. */
  const [grant, setGrant] = useState<Record<string, string>>({});
  const { pending, run, refusedAt: wordsAt } = useAction();
  // The role change waiting for a second, deliberate press: one at a time, as on a tournament's
  // access screen. Picking a role on another row moves the question there.
  // `next: null` is the question before somebody is removed.
  const [confirm, setConfirm] = useState<{ memberId: string; next: string | null } | null>(null);
  /** What the last press did, where it handed somebody's events over: "Sam Oake removed. You now organize zz Medal." */
  const [said, setSaid] = useState("");
  /** What was answered on this page, by the row's id: "added as Admin", "declined", "dismissed". */
  const [done, setDone] = useState<Record<string, string>>({});
  const answered = (id: string, how: string) => setDone((all) => ({ ...all, [id]: how }));
  /** In the room, the rows whose "Add as Admin" has asked: true while the question shows, and its place is kept once it is withdrawn. */
  const [asking, setAsking] = useState<Record<string, boolean>>({});
  const askFirst = (id: string, shows: boolean) => setAsking((all) => ({ ...all, [id]: shows }));
  const over = (id: string, gone: boolean) => room && (gone || id in done);
  const keep = <T extends { id: string }>(held: HeldRow<T>[], now: readonly T[]): { row: T; gone: boolean }[] => (room ? held : now.map((row) => ({ row, gone: false })));
  /** How tall a row of the roster stood at its last press, so it is as tall once it says Removed. */
  const tall = useRef(new Map<string, number>());

  /**
   * A REFUSAL IS SAID WHERE THE PRESS WAS.
   *
   * There are three places to press on this screen — somebody asking to be let
   * in, a row of the roster, and "Add staff" at the bottom — and one line at
   * the very top where every refusal was printed. Measured 2026-10-13 at laptop
   * size: "Enter a valid email address." under a press of Add staff was wholly
   * off the screen, so the button looked as though it had done nothing. The
   * same thing the course editor did, found the same morning.
   */
  // A question that opens moves every row under it: those are held too. One withdrawn keeps its place, and holds nothing.
  const moved = useSecondTap([...asks, ...namesakes].map((a) => a.id).concat(Object.keys(asking)));
  const press = (where: string, fn: Parameters<typeof run>[0], after?: () => void) => {
    setSaid("");
    run(fn, after, where);
  };
  // Brought into view once: said under the row's button, which can be the
  // last thing on the screen — Staff & access opens near the top since
  // Club settings became tabs, so nothing scrolls the row up first.
  const refusedAt = (where: string) => <RefusalLine words={wordsAt(where)} style={{ margin: "6px 0 0" }} />;

  const staff = report.people.filter((p) => p.orgRole);
  // The count the server guards on, so "the only Commissioner" reads the same in the warning as in the refusal.
  const ownerCount = staff.filter((p) => p.orgRole === "owner").length;
  /** The SAME rule the server asks, so a greyed control and a refusal never disagree. */
  const mayDo = (current: string | null, next: string | null) =>
    mayChangeMembership({ actorRole, targetCurrentRole: current, targetNewRole: next, // The LAST Commissioner stays pressable: the screen already warns "this will be refused" and the
      // server says why in words. Only what rank forbids is greyed, so the count is held at two here — but a club with NO
      // Commissioner is told so, because making one is its way out (the last Admin's refusal names it, 22 Dec 2026).
      // The last Admin is pressable for the same reason as the last Commissioner, so the Admins are held at two too.
      commissionerCount: ownerCount === 0 ? 0 : Math.max(ownerCount, 2), adminCount: 2, targetIsActor: false });
  const reportFrame = useRef<HTMLDivElement>(null);
  const reportScrolls = useWiderThanItsFrame(reportFrame);
  const eventOnly = report.people.filter((p) => !p.orgRole);
  const askRows = keep(useHeldRows(asks, ""), asks);
  const noticeRows = keep(useHeldRows(namesakes, ""), namesakes);
  const listed = staff.map((p) => ({ ...p, id: p.email }));
  const staffRows = keep(useHeldRows(listed, ""), listed);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* ── Somebody asking to be let in ──────────────────────────────────
          ABOVE THE STAFF LIST, because it is the only thing on this screen
          with a person waiting on the other end of it. The same-name warning
          tells the second secretary of a league "ask them to add you"; this is
          where that ask arrives.

          Only shown when there is one — an empty "no requests" panel on every
          club's screen forever is noise, and this feature is rare by design. */}
      {askRows.length > 0 && (
        <div className="card elev-sm" style={{ boxShadow: "inset 0 0 0 1px var(--color-accent)" }}>
          <span className="card-title" style={{ fontSize: 15 }}>
            Asked to join ({asks.length})
          </span>
          <MoreInfo short="They see nothing of yours until you say so." style={{ margin: "-2px 0 4px" }}>
            They typed this {from}&rsquo;s name when setting up their own and were told it already
            exists. Nothing has changed yet.
          </MoreInfo>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {askRows.map(({ row: ask, gone }) => (
              <div
                key={ask.id}
                {...moved}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 8,
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingTop: 8,
                  borderTop: "1px solid var(--color-divider)",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{over(ask.id, gone) ? `${ask.name}: ${done[ask.id] ?? "answered"}.` : ask.name}</div>
                  <div className="text-muted" style={{ fontSize: 13 }}>
                    {ask.email}
                    {ask.note ? ` — “${ask.note}”` : ""}
                  </div>
                </div>
                {canEdit && (
                  <div style={{ display: "flex", gap: 6, alignItems: "center", visibility: over(ask.id, gone) ? "hidden" : undefined }}>
                    {/* ADMIN FIRST, and it is the default the button grants.
                        Whoever sends one of these is the league's other
                        organizer, not a spectator: let them in as a Member and
                        they can see the calendar and run nothing, so they go
                        back and build their own outfit anyway — which is the
                        split this whole feature exists to stop. */}
                    <select
                      className="input"
                      style={{ width: "auto", fontSize: 13 }}
                      value={grant[ask.id] ?? "admin"}
                      onChange={(e) => { setGrant({ ...grant, [ask.id]: e.target.value }); if (ask.id in asking) askFirst(ask.id, false); }}
                      aria-label={`Role for ${ask.name}`}
                    >
                      <option value="admin">Admin</option>
                      <option value="member">Member</option>
                      <option value="guest">Guest</option>
                    </select>
                    <button
                      type="button"
                      className={room ? "btn btn-secondary" : "btn btn-primary"}
                      disabled={pending || over(ask.id, gone)}
                      // ADMIN ASKS FIRST, in the room, as making somebody an Admin on the roster does.
                      onClick={() => room && (grant[ask.id] ?? "admin") === "admin" ? askFirst(ask.id, true) : press(`ask:${ask.id}`, () => approveJoinRequest(ask.id, grant[ask.id] ?? "admin"), () => answered(ask.id, `added as ${orgRoleName(grant[ask.id] ?? "admin")}`))}
                    >
                      {room ? `Add as ${orgRoleName(grant[ask.id] ?? "admin")}` : "Add them"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={pending || over(ask.id, gone)}
                      onClick={() => press(`ask:${ask.id}`, () => declineJoinRequest(ask.id), () => answered(ask.id, "declined"))}
                    >
                      Decline
                    </button>
                  </div>
                )}
                {/* Under the row's presses, by the address and not only the name they typed; it keeps its place once answered or withdrawn. */}
                {canEdit && ask.id in asking && (
                  <div style={{ flex: "1 1 100%", minWidth: 0, overflowWrap: "anywhere", visibility: asking[ask.id] && !over(ask.id, gone) ? undefined : "hidden" }}>
                    <RoleChangeConfirm
                      change={{ ...describeOrgRoleChange({ name: ask.name, role: "" }, "admin", ownerCount, orgRoleName, from)!, question: `Add ${ask.name} (${ask.email}) as Admin?`, yes: "Yes, add as Admin" }}
                      pending={pending || !asking[ask.id] || over(ask.id, gone)}
                      onConfirm={() => press(`ask:${ask.id}`, () => approveJoinRequest(ask.id, "admin"), () => answered(ask.id, `added as ${orgRoleName("admin")}`))}
                      onCancel={() => askFirst(ask.id, false)}
                    />
                  </div>
                )}
                {refusedAt(`ask:${ask.id}`)}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── A club of the same name was set up nearby ─────────────────────
          Told here and not by email (Ajay, 7 Nov): the club that was here first used to
          learn of its namesake never. Only shown when there is one. */}
      {noticeRows.length > 0 && (
        <div className="card elev-sm" data-testid="namesake-notices">
          <span className="card-title" style={{ fontSize: 15 }}>
            Same name nearby ({namesakes.length})
          </span>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {noticeRows.map(({ row: n, gone }) => (
              <div
                key={n.id}
                {...moved}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 8,
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingTop: 8,
                  borderTop: "1px solid var(--color-divider)",
                }}
              >
                <div style={{ minWidth: 0, flex: "1 1 260px", fontSize: 13, display: over(n.id, gone) ? "grid" : undefined }}>
                  {/* The sentence keeps its room, so the row is as tall as it was. */}
                  {over(n.id, gone) ? <><span style={{ gridArea: "1 / 1", visibility: "hidden" }}>{n.words}</span><b style={{ gridArea: "1 / 1" }}>Dismissed.</b></> : n.words}
                </div>
                {canEdit && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ visibility: over(n.id, gone) ? "hidden" : undefined }}
                    disabled={pending || over(n.id, gone)}
                    onClick={() => press(`notice:${n.id}`, () => dismissNamesakeNotice(n.id), () => answered(n.id, "dismissed"))}
                  >
                    Dismiss
                  </button>
                )}
                {refusedAt(`notice:${n.id}`)}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Staff ─────────────────────────────────────────────────────── */}
      <div className="page-split people-split" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 320px", gap: 16, alignItems: "start" }}>
        <div className="card elev-sm">
          {/* The outfit's own word, capitalised for a heading — "Organization
              staff" over a page headed "Club settings" is the same mismatch
              Ajay pointed at in the intro sentence, one card down.

              And ROSTER rather than "staff", because this table lists everyone
              holding a role at the outfit and two of the four roles — Member
              and Guest — confer no organizer rights whatever. Calling that
              count "staff" is what put a 2 here under a stat card reading 1,
              on the same screen, with no way to tell which was wrong. */}
          <span className="card-title" style={{ fontSize: 15 }}>
            {from.charAt(0).toUpperCase() + from.slice(1)} roster ({staff.length})
          </span>
          {/* The reconciliation, said rather than left for the reader to
              notice. The two numbers are both correct and count different
              things; what was missing was any sentence admitting it. */}
          <MoreInfo
            short={seats === 1 ? `1 person holds a staff seat` : `${seats} people hold a staff seat`}
            style={{ marginTop: 2 }}
          >
            A seat is organizer or assistant rights somewhere, which is what your plan counts. Members
            and guests are on this list without holding one.
          </MoreInfo>
          {/* The Commissioner line must keep saying BILLING. The word
              describes control, not money — unlike "Owner", which said it by
              implication — so if this sentence is ever shortened, the one
              thing that actually distinguishes this role from Admin
              disappears with it. Their powers are otherwise identical:
              `canAdministerOrg` is `owner || admin`. Behind the ⓘ it is
              still the whole sentence, word for word. */}
          <MoreInfo short="What each role means" style={{ margin: "0 0 4px" }}>
            {/* Two of these said something the app does not do (2026-10-10).
                A Commissioner CAN be removed or changed while there is
                another; only the last one is kept. And a Member is not shut
                out until given access: they can open every tournament this
                club runs, as a player — it is STAFF rights that are given
                event by event. */}
            <b>Commissioner</b> — runs this account and holds the billing. There is always at least
            one. <b>Admin</b> — organizer on every tournament this {from} runs, without being added to
            each one. <b>Member</b> — can open every tournament this {from} runs, as a player; staff
            rights only where given on an event.{" "}
            {/* The one role that grants LESS. A charity day and a league
                substitute are the same person to the app: in for one event,
                not a member — so they must not see what the club is running
                the rest of the year. Upgrade them to Member if they join. */}
            <b>Guest</b> — in for one event only: a charity entrant, a league substitute, a sponsor.
            They never see the club&rsquo;s other tournaments. Make them a Member if they join.
          </MoreInfo>
          {/* Said here and not in the row: the row of somebody removed is gone by the time there is something to say. */}
          {said && (
            <p role="status" data-testid="staff-done" style={{ margin: "0 0 8px", fontSize: 14, lineHeight: 1.5 }} ref={bringIntoView}>
              {said}
            </p>
          )}
          <div className="table-scroll">
            <table className="table people-table people-staff" style={{ fontSize: 13 }}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th style={{ width: 166 }}>Organization role</th>
                  <th style={{ width: 90 }}>Tournaments</th>
                  <th style={{ width: 44 }} />
                </tr>
              </thead>
              <tbody>
                {staffRows.map(({ row: p, gone }) => (
                  <tr key={p.email} onClickCapture={(e) => void tall.current.set(p.email, e.currentTarget.offsetHeight)} style={gone ? { height: tall.current.get(p.email) } : undefined}>
                    <td className="people-name" style={{ fontWeight: 500 }}>
                      {p.name || "—"}
                      {/* No tooltip on the tag: "invited" is the state —
                          asked, not yet signed in. The title said the same
                          thing in more words, to a mouse only. */}
                      {!p.hasLogin && (
                        <span className="tag tag-neutral" style={{ marginLeft: 6, fontSize: 13 }}>
                          {/* Added by you and not back since: the name stays
                              theirs to show (2026-10-11). */}
                          {p.invited ? "Invited — not opened yet" : "invited"}
                        </span>
                      )}
                    </td>
                    <td className="text-muted people-line" style={{ fontSize: 13 }}>{p.email}</td>
                    <td className="people-line people-role">
                      {gone ? <b>Removed.</b> : (
                      <select
                        className="input people-pick"
                        aria-label={`Role for ${p.name || p.email}`}
                        value={(confirm?.memberId === p.memberId ? confirm.next : null) ?? p.orgRole ?? ""}
                        disabled={!canEdit || pending}
                        // Re-picking the role they hold just withdraws the question.
                        onChange={(e) => setConfirm(e.target.value === p.orgRole ? null : { memberId: p.memberId!, next: e.target.value })}
                      >
                        {ORG_ROLE_OPTS.map((o) => (
                          <option key={o.v} value={o.v} disabled={p.orgRole !== o.v && !mayDo(p.orgRole, o.v).ok}>
                            {o.l}
                          </option>
                        ))}
                      </select>
                      )}
                      {/* ASKED, THEN DONE. This committed on the pick: one stray tap
                          made a member an organizer on every tournament the club
                          runs, or a co-organizer a guest, and the only sign was
                          the row redrawing. A tournament's access screen has
                          asked first since that was found there; this is the
                          same question, in the same words. */}
                      {confirm?.memberId === p.memberId &&
                        (() => {
                          const person = { name: p.name || p.email, role: p.orgRole ?? "" };
                          const { next } = confirm;
                          // What ends with it, and whose role it is: the same two facts the server acts on (`endStaffAccess`).
                          const leaving = p.seats && { seats: p.seats, self: p.email.toLowerCase() === actorEmail.trim().toLowerCase() };
                          const change =
                            next === null
                              ? describeStaffRemoval(person, ownerCount, orgRoleName, clubName, leaving ?? { seats: { running: 0, alone: [] }, self: false })
                              : describeOrgRoleChange(person, next, ownerCount, orgRoleName, from, leaving);
                          return change ? (
                            <RoleChangeConfirm
                              change={change}
                              pending={pending}
                              onConfirm={() =>
                                press(
                                  `row:${p.memberId}`,
                                  async () => {
                                    const res = next === null ? await removeOrganizationMember(p.memberId!) : await setOrganizationMemberRole(p.memberId!, next);
                                    const done = next === null ? `${person.name} removed.` : `${person.name} is now a ${orgRoleName(next)}.`;
                                    if (res.ok) setSaid(next === null || res.handedOver ? seatsEndedWords(done, res.handedOver ?? []) : "");
                                    return res;
                                  },
                                  () => setConfirm(null),
                                )
                              }
                              onCancel={() => setConfirm(null)}
                            />
                          ) : null;
                        })()}
                      {refusedAt(`row:${p.memberId}`)}
                      {/* A reason beside every greyed control. */}
                      {canEdit && p.orgRole === "owner" && !mayDo("owner", "admin").ok && (
                        <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0" }}>
                          {(() => { const v = mayDo("owner", "admin"); return v.ok ? null : v.reason; })()}
                        </p>
                      )}
                    </td>
                    <td className="people-fact" data-label="Tournaments" style={{ textAlign: "center", fontVariantNumeric: "tabular-nums" }}>
                      {Object.keys(p.access).length}
                    </td>
                    <td className="people-do" style={{ textAlign: "right" }}>
                      {/* Revoking a colleague's access to every event the club
                          runs, from an unlabelled × in a table row. */}
                      {/* It ASKS, where a change of role asks: what ends with it
                          is a sentence, and this cell has no room for one. */}
                      <button
                        type="button"
                        className="btn btn-icon"
                        title="Remove from organization"
                        aria-label="Remove from organization"
                        disabled={!canEdit || pending || gone || !mayDo(p.orgRole, null).ok}
                        onClick={() => setConfirm({ memberId: p.memberId!, next: null })}
                      >
                        <Icon name="x" />
                      </button>
                    </td>
                  </tr>
                ))}
                {staffRows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-muted" style={{ padding: "10px 6px" }}>
                      No staff yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card elev-sm" style={{ gap: 12 }}>
          <span className="card-title" style={{ fontSize: 15 }}>Add staff</span>
          <MoreInfo short="Pro shop staff and co-organizers." style={{ marginTop: -4 }}>
            Players are added per tournament on Registration — they never take a staff seat.
          </MoreInfo>
          <div className="field">
            <label htmlFor={`${fid}-name`}>Name</label>
            <input id={`${fid}-name`} className="input" value={name} maxLength={PERSON_NAME_MAX} disabled={!canEdit || pending} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`${fid}-email`}>Email</label>
            <input
              id={`${fid}-email`}
              className="input"
              type="email"
              maxLength={EMAIL_MAX}
              value={email}
              disabled={!canEdit || pending}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@club.com"
            />
          </div>
          <div className="field">
            <label htmlFor={`${fid}-role`}>Role</label>
            <select id={`${fid}-role`} className="input" value={role} disabled={!canEdit || pending} onChange={(e) => setRole(e.target.value)}>
              {ORG_ROLE_OPTS.map((o) => (
                <option key={o.v} value={o.v} disabled={o.v === "owner" && !mayDo(null, "owner").ok}>
                  {o.l}
                </option>
              ))}
            </select>
            {canEdit && !mayDo(null, "owner").ok && (
              <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0" }}>
                {(() => { const v = mayDo(null, "owner"); return v.ok ? null : v.reason; })()}
              </p>
            )}
          </div>
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={!canEdit || pending || !email.trim()}
            aria-describedby={!canEdit || !email.trim() ? `${fid}-add-why` : undefined}
            onClick={() =>
              press(
                "add",
                () => addOrganizationMember(email, name, role),
                () => {
                  setEmail("");
                  setName("");
                  setRole("member");
                },
              )
            }
          >
            <Icon name="plus" /> Add staff
          </button>
          {refusedAt("add")}
          {/* Why the button is greyed, under it (console sweep, J51): who may press it, or what it is waiting for. */}
          {!canEdit ? (
            <p id={`${fid}-add-why`} className="text-muted" style={{ fontSize: 13, margin: 0 }}>
              Only a Commissioner or Admin can manage staff.
            </p>
          ) : (
            !email.trim() && (
              <p id={`${fid}-add-why`} className="text-muted" style={{ fontSize: 13, margin: 0 }}>
                Enter an email to add staff.
              </p>
            )
          )}
        </div>
      </div>

      {/* ── Access report ─────────────────────────────────────────────── */}
      <div className="card elev-sm">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <span className="card-title" style={{ fontSize: 15 }}>Who can access what</span>
          <span className="text-muted" style={{ fontSize: 13 }}>
            {report.people.length} people · {report.events.length} tournaments
          </span>
        </div>
        <MoreInfo short="Including access a club role gives." style={{ margin: "-2px 0 6px" }}>
          Effective access, including roles inherited from an organization role. A
          <span className="tag tag-neutral" style={{ margin: "0 4px", fontSize: 13 }}>{from}</span>
          marker means the person was never added to that tournament directly.
        </MoreInfo>

        {report.events.length === 0 ? (
          <span className="text-muted" style={{ fontSize: 13 }}>No tournaments yet.</span>
        ) : (
          // A region a KEYBOARD can scroll. This table is read-only — nothing in it takes focus — and it
          // is wider than its card whenever the club has several tournaments, so somebody without a
          // mouse could not reach the columns past the edge at all (found by the first accessibility
          // audit, 2026-10-13). A stop in the tab order with a name, and the arrow keys do the rest.
          // Where it scrolls, and only there, a line above says so, to the eye and with its name: on a phone each person is a card.
          <>
          {reportScrolls && (
            <p id={`${fid}-report-more`} className="text-muted" style={{ fontSize: 13, margin: "0 0 4px" }}>
              Scroll sideways for more tournaments.
            </p>
          )}
          <div ref={reportFrame} className="table-scroll" tabIndex={0} role="region" aria-label="Who is in which tournament" aria-describedby={reportScrolls ? `${fid}-report-more` : undefined}>
            <table className="table people-table people-report" style={{ fontSize: 13 }}>
              <thead>
                <tr>
                  <th style={{ minWidth: 170 }}>Person</th>
                  <th style={{ width: 90 }}>Org role</th>
                  {report.events.map((e) => (
                    <th key={e.id} className="people-in" style={{ minWidth: 110 }}>
                      {e.name || "Untitled"}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.people.map((p) => (
                  <tr key={p.email}>
                    <td className="people-line">
                      <div style={{ fontWeight: 500 }}>{p.name || p.email}</div>
                      {p.name && <div className="text-muted" style={{ fontSize: 13 }}>{p.email}</div>}
                    </td>
                    <td className="people-fact" data-label="Org role">
                      {p.orgRole ? (
                        <span className={`tag ${p.orgRole === "owner" ? "tag-accent" : "tag-neutral"}`}>
                          {orgRoleName(p.orgRole)}
                        </span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    {report.events.map((e) => {
                      const a = p.access[e.id];
                      return (
                        <td key={e.id} className={a ? "people-in people-fact" : "people-in people-none"} data-label={e.name || "Untitled"}>
                          {a ? (
                            <span
                              className={`tag ${a.role === "admin" ? "tag-accent" : "tag-neutral"}`}
                              title={a.source === "organization" ? "Inherited from organization role" : "Granted on this tournament"}
                            >
                              {roleName(a.role, organizer)}
                              {a.source === "organization" ? ` · ${from}` : ""}
                            </span>
                          ) : (
                            <span className="text-muted">·</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}

        {eventOnly.length > 0 && (
          <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
            {/* NOT "are not staff". The demo club has two people here holding
                ADMIN on individual events — they consume a staff seat and do
                not appear in the roster above, which is the other direction of
                the same confusion. What is true of all of them is that they
                have no role at the {from} itself. */}
            {eventOnly.length} more have access through individual tournaments only, without a role
            at the {from} — mostly players.
          </p>
        )}
      </div>
    </div>
  );
}
