"use client";
import { setEventMoneyMode, setOrgMoneyMode, setExpenseEntry } from "@/app/actions/money-setup";
import {
  EXPENSE_ENTRY_MODES,
  EXPENSE_ENTRY_LABEL,
  EXPENSE_ENTRY_HELP,
  resolveExpenseEntry,
  type ExpenseEntry,
} from "@/lib/domain/expense-entry";
import {
  MONEY_MODES,
  MONEY_MODE_LABEL,
  MONEY_MODE_HELP,
  resolveMoneyMode,
  type MoneyMode,
} from "@/lib/domain/money-mode";
import { useOrgProfile } from "@/components/OrgProfileProvider";
import { Icon } from "./Icon";
import { useAction } from "./useAction";
import { bringIntoView } from "@/lib/bring-into-view";
import FieldInfo from "./FieldInfo";
import { MoreInfo } from "./MoreInfo";
import Link from "@/components/RoomLink";

/**
 * How money is handled — for ONE TOURNAMENT, or for the whole club.
 *
 * Three modes and an explanation of each, because the difference between a
 * kitty and a split is not obvious from the names and choosing wrong is not
 * cheap: a float that should have been a split leaves nine people thinking
 * nobody owes anything, and a split that should have been a float tells a
 * player they owe the organizer money they paid at signup.
 *
 * The tournament's own setting is offered alongside "follow the club", so an
 * organizer can go back to the default rather than being stuck with a choice
 * made once for one weekend.
 *
 * TWO MODES, and the reason is a defect this component used to carry. The club
 * default was a DISCLOSURE inside the tournament card, on Prizes & payouts —
 * so the setting an entire club runs on was collapsed inside a card titled
 * "Money in this tournament", on a per-tournament screen. Meanwhile
 * `SETUP_HREF.money` sent "Decide how money works" to `/organization`, which
 * had no money control at all: an organizer who followed the checklist arrived
 * at Club settings and found nothing, and the step — which reads
 * `organization.moneyMode` — could never be ticked by following its own link.
 *
 * So each level now lives on the screen named for it, the way `PlaySettings`
 * already splits tournament settings from house defaults. Prizes & payouts
 * keeps the tournament's own choice and says where the club default is.
 */
export function MoneySetup({
  mode,
  eventMode = "",
  orgMode,
  orgKind,
  clubName,
  eventEntry = "",
  canEdit = true,
  locked = false,
}: {
  /**
   * Tournament mode only — the tournament's money mode is shut (the machine's `money` lock: a completed
   * tournament, drawn by `ScopeLockBanner` on the screen). `setEventMoneyMode` asks it. Who may add a shared cost
   * (the ledger's) and the club's own default never do.
   */
  locked?: boolean;
  /** Which level this instance sets. */
  mode: "tournament" | "organization";
  /** Tournament mode only — this tournament's own choice, "" to follow the club. */
  eventMode?: string;
  orgMode: string;
  orgKind: string;
  clubName: string;
  /** Tournament mode only — who may add a shared cost. "" means anyone. */
  eventEntry?: string;
  /** Organization mode only — whether this person may change the club default. */
  canEdit?: boolean;
}) {
  const { pending, error, run } = useAction();
  const isTournament = mode === "tournament";

  const inherited = resolveMoneyMode({ eventMode: "", orgMode, orgKind });
  const active = resolveMoneyMode({ eventMode, orgMode, orgKind });
  // The RESOLVED profile from the console context, not `orgProfile(orgKind)`:
  // the kind alone cannot know what this outfit CALLS itself, so a US league
  // read "society" here. The provider carries kind, country and the override
  // together and every screen in the console is inside it.
  const profile = useOrgProfile();
  const activeEntry = resolveExpenseEntry({ eventEntry });
  const clubLocked = !isTournament && !canEdit;
  const modeShut = isTournament && locked;

  const option = (value: MoneyMode | "", label: string, help: string, checked: boolean) => (
    <label
      key={value || "inherit"}
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        padding: "9px 11px",
        borderRadius: "var(--radius-md)",
        border: `1px solid ${checked ? "var(--color-accent)" : "var(--color-divider)"}`,
        background: checked ? "color-mix(in srgb, var(--color-accent) 7%, transparent)" : "transparent",
        cursor: pending || clubLocked || modeShut ? "default" : "pointer",
        marginBottom: 6,
      }}
    >
      <input
        type="radio"
        name={`money-mode-${mode}`}
        checked={checked}
        disabled={pending || clubLocked || modeShut}
        onChange={() =>
          run(() => (isTournament ? setEventMoneyMode(value) : setOrgMoneyMode(value)))
        }
        style={{ marginTop: 3, accentColor: "var(--color-accent)" }}
      />
      {/* The name, its explanation an ⓘ away (2026-10-05) — see `Choice` in
          PlaySettings, which does the same for every setting. */}
      <span style={{ minWidth: 0, display: "inline-flex", alignItems: "center", gap: 2, fontSize: 14, fontWeight: 550 }}>
        {label}
        <FieldInfo label={label}>{help}</FieldInfo>
      </span>
    </label>
  );

  /**
   * The same radio, for the question under `split`.
   *
   * Its own renderer rather than a second argument to `option`, because that
   * one is keyed and named off the MODE — `name={money-mode-${mode}}` — and
   * two radio groups sharing a name is one group, which would have choosing
   * "Only the organizers" silently clear the money mode.
   */
  const entryOption = (value: ExpenseEntry, label: string, help: string, checked: boolean) => (
    <label
      key={value}
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        padding: "7px 10px",
        borderRadius: "var(--radius-md)",
        border: `1px solid ${checked ? "var(--color-accent)" : "var(--color-divider)"}`,
        background: checked ? "color-mix(in srgb, var(--color-accent) 7%, transparent)" : "transparent",
        cursor: pending ? "default" : "pointer",
        marginBottom: 6,
      }}
    >
      <input
        type="radio"
        name="expense-entry"
        checked={checked}
        disabled={pending}
        onChange={() => run(() => setExpenseEntry(value))}
        style={{ marginTop: 3, accentColor: "var(--color-accent)" }}
      />
      <span style={{ minWidth: 0, display: "inline-flex", alignItems: "center", gap: 2, fontSize: 14, fontWeight: 550 }}>
        {label}
        <FieldInfo label={label}>{help}</FieldInfo>
      </span>
    </label>
  );

  // The club default, on Club settings, where the setup checklist has always
  // said it is. Same three modes plus "follow what we are", which is the kind's
  // own default and the only honest way back to unset.
  if (!isTournament) {
    return (
      <section className="card elev-sm" style={{ gap: 10 }}>
        <span className="card-title" style={{ fontSize: 15 }}>Money at {clubName || `this ${profile.noun}`}</span>
        <MoreInfo short="What every tournament here uses unless it says otherwise." style={{ margin: "-2px 0 4px" }}>
          Changing it does not touch a tournament that has already made its own choice.
        </MoreInfo>

        {option(
          "",
          `Follow what we are — a ${profile.noun} means ${MONEY_MODE_LABEL[resolveMoneyMode({ eventMode: "", orgMode: "", orgKind })].toLowerCase()}`,
          "No single answer set here. Each tournament falls back to what suits this kind of organization.",
          orgMode === "",
        )}

        {MONEY_MODES.map((m) => option(m, MONEY_MODE_LABEL[m], MONEY_MODE_HELP[m], orgMode === m))}

        {error && (
          <p className="form-error">
            <Icon name="warning-circle" /> {error}
          </p>
        )}

        {clubLocked && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            Only a Commissioner or Admin can change this.
          </p>
        )}

        {/* Says what it actually does rather than leaving the reader to
            work out what "the default" resolves to. */}
        <MoreInfo
          short={
            <>
              New tournaments use:{" "}
              <strong style={{ color: "var(--color-text)" }}>{MONEY_MODE_LABEL[inherited]}</strong>
            </>
          }
          style={{ marginTop: 2 }}
        >
          A tournament that has not chosen for itself uses this. Each one can still be set on its own
          Prizes &amp; side games screen.
        </MoreInfo>
      </section>
    );
  }

  return (
    // "Money in this tournament": the tournament's own part, locked in an archived tournament wherever it is drawn (`archive-read-only.ts`).
    <section className="card elev-sm" data-this-tournament="" style={{ marginTop: 16, gap: 10 }}>
      <span className="card-title" style={{ fontSize: 15 }}>Money in this tournament</span>
      <MoreInfo short="TourneyHQ records money. It never moves it." style={{ margin: "-2px 0 4px" }}>
        TourneyHQ works money out and writes it down. It never moves it — there is no payment rail here,
        and a settlement line means somebody says a payment happened.
      </MoreInfo>

      {option(
        "",
        `Follow ${clubName || `the ${profile.noun}`} — currently ${MONEY_MODE_LABEL[inherited].toLowerCase()}`,
        orgMode
          ? `Whatever the club is set to — it has chosen ${MONEY_MODE_LABEL[inherited].toLowerCase()}.`
          : `Whatever the club is set to. A ${profile.label.toLowerCase()} defaults to ${MONEY_MODE_LABEL[inherited].toLowerCase()}.`,
        eventMode === "",
      )}

      {MONEY_MODES.map((m) => option(m, MONEY_MODE_LABEL[m], MONEY_MODE_HELP[m], eventMode === m))}

      {/**
        * WHO MAY WRITE A SHARED COST DOWN — only when there are shared costs.
        *
        * Rendered under the mode it qualifies and nowhere else, which is what
        * keeps it a qualifier rather than a fourth mode. `split` has always
        * let anybody in the field add a line and that is right for an away
        * trip where nine people front nine different things; it is wrong for
        * a society day with a treasurer who wants one book with one hand in
        * it, and there was no way to say so.
        *
        * Read off `active`, not `eventMode`: a tournament following a club
        * that is set to split HAS shared costs, and hiding this behind an
        * explicit choice would leave exactly those tournaments unable to
        * answer the question.
        */}
      {active === "split" && (
        <div style={{ marginTop: 2, paddingLeft: 12, borderLeft: "2px solid var(--color-divider)" }}>
          <span
            className="card-kicker"
            style={{ display: "block", marginBottom: 6 }}
          >
            Who adds a shared cost
          </span>
          {EXPENSE_ENTRY_MODES.map((e) =>
            entryOption(e, EXPENSE_ENTRY_LABEL[e], EXPENSE_ENTRY_HELP[e], activeEntry === e),
          )}
        </div>
      )}

      {error && (
        <p className="form-error" role="alert" ref={bringIntoView}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}

      {/* Where the club default is, rather than a copy of it collapsed inside
          a card about one tournament. It used to be a disclosure here, which
          put a club-wide setting two clicks deep on a per-tournament screen —
          and left Club settings, where the setup checklist sends people to
          "Decide how money works", with no money control on it at all. */}
      <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
        {/* THE SCREEN'S OWN NAME, not "Club settings".

            `settingsLabel` exists precisely so this cannot happen — its
            comment records the same defect one screen over: "a solo organizer
            came to be shown a screen about a club they do not have while the
            same page correctly rendered their type as Personal". Read off a
            SOCIETY on 2026-09-09, in a sentence that names the society
            correctly two words earlier and then sends them to "Club
            settings".
 
            The fallbacks go with it. `clubName` is the organization's real
            name and is right whenever there is one; where there is not, "this
            club" is a guess about what kind of outfit this is, and
            `profile.noun` is the answer. */}
        <Icon name="buildings" /> The default for every tournament at{" "}
        {clubName || `this ${profile.noun}`} is on{" "}
        {/* To the Money tab: the settings screen shows one section at a time. */}
        <Link href="/organization#money">{profile.settingsLabel}</Link>.
      </p>

      <p className="text-muted" style={{ fontSize: 13, margin: "2px 0 0" }}>
        <Icon name="info" /> In force for this tournament:{" "}
        <strong style={{ color: "var(--color-text)" }}>{MONEY_MODE_LABEL[active]}</strong>
      </p>
    </section>
  );
}
