"use client";
import { useActionState, useEffect, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { usePageIsLive } from "./usePageIsLive";
import { takeHeldPress, dropHeldPress } from "./HeldBeforeLoad";
import { openCode as askTheDoor, openCodeForm } from "@/app/actions/code-box";
import { boxStepFor, codeShapeOf, CODE_WORDS } from "@/lib/domain/code-shape";
import { claimPlayerSlot, claimPlayerSlotForm, leavePlay, savePlayCard, savePlayMatchCard, savePlayMatchHoles } from "@/app/actions/play";
import { Icon } from "./Icon";
import { KeptListComing } from "./KeptListComing";
import { MoreInfo } from "./MoreInfo";
import { Shell, type PlayProps } from "./PlayShell";
import { filterNames, showsNameFilter } from "@/lib/domain/name-filter";
import { linkFromHash, formatAccessCode, roundCodeLink } from "@/lib/code-format";
import { allIn, filesToOpen, untilItComes, type PlayFile } from "@/lib/play-files";
import {
  groupNeedsName,
  keepingSentence,
  keepingYes,
  lastTimeSentence,
  parseRemembered,
  rememberGroup,
  rememberedGroup,
  targetKey,
  type PlayGroup,
  type PlayTarget,
} from "@/lib/domain/play-groups";
import type { MatchDoors } from "@/lib/domain/match-card-base";
import type { RoundCardDoor } from "./KeptCards";
import type { ClaimFormState } from "@/app/actions/play";

/**
 * THE CARD AND THE MATCH ARE FILES OF THEIR OWN (S5, 11 Dec 2026): this one is the code page, and
 * on slow 3G the code page used to wait for both. NEVER IMPORT THEM OUTRIGHT HERE
 * (`play-opens-on-the-code-page.test.ts`).
 *
 * Drawn on the server like everything else, so a phone that opens on its card is sent that card's
 * file with the page, asked for at once (`next/dynamic` preloads what the server drew — which it
 * can only do for an `import()` written inside the call). A pad drawn before its script stays
 * disabled, as it always has (`usePageIsLive`).
 */
const CardStep = dynamic(() => untilItComes(() => import("./PlayCardStep").then(({ PlayCardStep }) => PlayCardStep)));
const MatchStep = dynamic(() => untilItComes(() => import("./PlayMatchStep").then(({ PlayMatchStep }) => PlayMatchStep)));
/** What this phone kept that the club did not take: a file of its own, on the phone before the name is claimed (`filesToOpen`). */
const KeptList = dynamic(() => untilItComes(() => import("./KeptCards").then(({ KeptCards }) => KeptCards)));
/** The two doors it sends a copy through, where no card on this page holds it: what it read, its own pair and where it was made, and whose ball. */
const KEPT_LIST_DOORS: MatchDoors = {
  holes: (matchId, cells, read, seen, madeIn, from) => savePlayMatchHoles(matchId, cells, { readHoles: read, seen, madeIn, from }),
  scores: (matchId, cells, read, seen, madeIn, from, ball) => savePlayMatchCard(matchId, cells, { read, seen, madeIn, from, playerId: ball }),
};

/** And the one for a stroke card with no card on this page to send it. `drawnFor` names the phone's own player, as every save here does. */
const KEPT_CARD_DOOR: RoundCardDoor = ({ stageId, playerId, by, card, read, pickUps, readPickUps, from }) =>
  savePlayCard(card, { playerId, read, pickUps, readPickUps, drawnFor: { stageId, playerId: by }, from });

/** The same files, as the code page asks for them ahead of the tap. */
const FILES: Record<PlayFile, () => Promise<unknown>> = {
  card: () => import("./PlayCardStep"),
  // ONE NAME IN BOTH PLACES (here and `PlayCardStep`): without it webpack cuts two different files for the two
  // callers, and the one waited for before the claim is not the one the card opens.
  group: () => import(/* webpackChunkName: "play-group" */ "./PlayGroupPart"),
  match: () => import("./PlayMatchStep"),
  kept: () => import("./KeptCards"),
};
/**
 * A SIGN SCANNED ON A PHONE THAT IS ALREADY SCORING (2026-10-17).
 *
 * The round's printed sign opens `/play#CODE`. On a phone with no session the
 * code step reads it. On a phone holding a session the server shows that
 * session and knows nothing of the `#`, so without this the second round's
 * sign silently reopened the first round's card. It asks, and never switches
 * by itself: switching mid-card is a decision, not a side effect of a scan.
 */
function ScannedSign({ sessionCode, roundLabel }: { sessionCode: string; roundLabel?: string }) {
  const [other, setOther] = useState("");
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    const fromSign = linkFromHash(window.location.hash);
    if (!fromSign.code) return;
    if (fromSign.code === sessionCode) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
      return;
    }
    setOther(fromSign.code);
  }, [sessionCode]);
  if (!other) return null;
  return (
    // A section in the page, not a dialog: nothing behind it is blocked, and
    // `dialogs-are-swept` counts the app's real dialogs.
    <section
      aria-label="A sign for another round"
      className="card elev-sm"
      // `calc` keeps the page's 16px gutter on a phone: the play page's own
      // padding is inside its <main>, and this sits above it.
      style={{ maxWidth: 560, width: "calc(100% - 32px)", margin: "16px auto 0", padding: "12px 14px", gap: 10, border: "1px solid var(--color-warning)" }}
    >
      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.45 }}>
        This phone is scoring <b>{roundLabel || "another round"}</b>. The code you scanned, {formatAccessCode(other)}, is
        for a different round.
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn-primary"
          style={{ minHeight: 44 }}
          disabled={pending}
          // The `#` stays on the address, so the code step reads it after the reload.
          onClick={() => startTransition(async () => { await leavePlay(); window.location.reload(); })}
        >
          Switch to that round
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ minHeight: 44 }}
          disabled={pending}
          onClick={() => {
            history.replaceState(null, "", window.location.pathname + window.location.search);
            setOther("");
          }}
        >
          Keep scoring this one
        </button>
      </div>
    </section>
  );
}

/**
 * THE GROUP THIS PHONE KEPT LAST TIME IN A TOURNAMENT, if it is still a group of this round
 * (`rememberedGroup`) — null when storage is blocked, empty, or holds a group that has changed.
 */
function rememberedIn(eventId: string, groups: readonly PlayGroup[]): PlayGroup | null {
  if (!eventId || groups.length === 0) return null;
  try {
    return rememberedGroup(parseRemembered(window.localStorage.getItem(`thq-play-last:${eventId}`)), groups);
  } catch {
    return null;
  }
}

export function PlayClient(props: PlayProps) {
  const Screen = props.stage === "code" ? CodeStep : props.stage === "card" ? CardStep : props.stage === "score" ? MatchStep : NoCard;
  return (
    <>
      {props.stage !== "code" && props.sessionCode ? (
        <ScannedSign sessionCode={props.sessionCode} roundLabel={props.roundLabel} />
      ) : null}
      {/* KEYED BY WHAT IS OPEN (2026-10-25). Tapping a name now draws the card
          from the claim's own answer instead of reloading the page — a second
          trip down one bar of signal (see `claimName`). Everything below keeps
          state seeded from its first props (the card, the queue's key, whether
          it is signed), so a different screen must be a fresh one. */}
      {/* The page's one main landmark, drawn here so the page's own source can be seen to have it (`every-page-has-a-main`). */}
      <main>
        {props.stage !== "code" && props.keptCards ? (
          /* `calc` keeps the page's 16px gutter on a phone: the padding is inside the screen below. */
          <div style={{ maxWidth: 560, width: "calc(100% - 32px)", margin: "0 auto" }}>
            <KeptListComing>
              <KeptList {...props.keptCards} doors={KEPT_LIST_DOORS} cards={props.keptCards.cards && { ...props.keptCards.cards, send: KEPT_CARD_DOOR }} />
            </KeptListComing>
          </div>
        ) : null}
        <Screen key={`${props.stage}:${props.stageId ?? ""}:${props.playerId ?? ""}:${props.match?.id ?? ""}`} {...props} />
      </main>
    </>
  );
}

/** The round's code, its groups or names, and the one confirmation: everything before a card is open. */
function CodeStep(props: PlayProps) {
  /**
   * THE CODE AND THE NAMES ARE FORMS THAT TAKE A PRESS BEFORE THE SCRIPT (2026-10-25).
   *
   * On slow 3G the box was on the screen at 1.8 s and Continue woke at 7.8 s:
   * it waited for the page's whole script. Continue can be pressed from the
   * first paint now. A press made before the page is live is HELD
   * (`HeldBeforeLoad`) and taken up the moment it is (`takeHeldPress`, below),
   * because a plain post would be a new page and start the scripts again.
   * With no script at all — or none ten seconds after the press — each form
   * posts the plain way (`openCodeForm`, `claimPlayerSlotForm`) and the
   * server draws the next step; these two hooks are how it hands this page
   * what a plain post answered. Every way round, the same actions underneath
   * (`openCode`, `claimName`), so the same answer.
   */
  const [posted, postCode] = useActionState(openCodeForm, null);
  const [claimPosted, postName] = useActionState(claimPlayerSlotForm, null);
  const live = usePageIsLive();
  const [code, setCode] = useState(() => posted?.code ?? claimPosted?.code ?? "");
  const [error, setError] = useState(() => (posted && !posted.ok ? posted.error ?? "" : claimPosted?.error ?? ""));
  const [nameFilter, setNameFilter] = useState("");
  const [players, setPlayers] = useState<Array<{ id: string; name: string }> | null>(() =>
    posted?.ok ? posted.players ?? [] : null,
  );
  const [groups, setGroups] = useState<PlayGroup[]>(() => (posted?.ok ? posted.groups ?? [] : []));
  // `keepsGroups`: the round is kept by one scorer per group, so the phone keeps the whole group's card.
  const [context, setContext] = useState<{ eventName: string; roundLabel: string; stageId: string; eventId: string; keepsGroups?: boolean } | null>(() =>
    posted?.ok
      ? { eventName: posted.eventName ?? "", roundLabel: posted.roundLabel ?? "", stageId: posted.stageId ?? "", eventId: posted.eventId ?? "", keepsGroups: posted.keepsGroups }
      : claimPosted?.step
        ? {
            eventName: claimPosted.eventName ?? "",
            roundLabel: claimPosted.roundLabel ?? "",
            stageId: claimPosted.stageId ?? "",
            eventId: claimPosted.eventId ?? "",
            keepsGroups: claimPosted.keepsGroups,
          }
        : null,
  );
  /**
   * After a group is tapped: the one confirmation, then — in a group of
   * somebody's own cards — whose card. Seeded from the server's answer when the
   * tap was a plain post (`claimPlayerSlotForm`), so both ways draw one screen.
   */
  const [step, setStep] = useState<ClaimFormState["step"] | null>(() => claimPosted?.step ?? null);
  const [pending, startTransition] = useTransition();

  /**
   * THE GROUP THIS PHONE KEPT LAST TIME IN THIS TOURNAMENT (2026-11-05).
   * Read after the page is live (storage is the phone's, not the server's, so the
   * page the server drew can never differ from it), per event, through
   * `rememberedGroup` — which is null when that group has gone or changed. "Not my
   * group" (`showAll`) opens the full list. Blocked storage is simply no memory.
   */
  const [last, setLast] = useState<PlayGroup | null>(null);
  const [showAll, setShowAll] = useState(false);
  const rememberEventId = context?.eventId ?? "";
  useEffect(() => {
    if (!rememberEventId || groups.length === 0) {
      setLast(null);
      return;
    }
    setLast(rememberedIn(rememberEventId, groups));
  }, [rememberEventId, groups]);

  /**
   * THE CARD'S FILE STARTS DOWN THE MOMENT THIS PAGE IS LIVE (S5), while the code is typed and the
   * name is found; what the round turns out to need besides follows when its groups are known.
   */
  useEffect(() => {
    void allIn([FILES.card]);
  }, []);
  useEffect(() => {
    if (!context) return;
    const files = groups.length > 0 ? filesToOpen(groups[0], context.keepsGroups ?? false) : filesToOpen(null, context.keepsGroups ?? false);
    void allIn(files.map((f) => FILES[f]));
  }, [context, groups]);

  /* ── Step 1: enter the code ───────────────────────────────────────── */

  /**
   * THE NAME TAPPED OPENS THE CARD IN ONE TRIP, NOT TWO (2026-10-25).
   *
   * The claim's answer already carries the card: `claimPlayerSlot` revalidates
   * `/play`, so the server draws the page for the new session into the same
   * response and the router puts it on screen. The page then reloaded on top of
   * that, and the player waited for the whole page to come down again. Measured
   * on slow 3G (`e2e/round-code-on-3g.spec.ts`): 2.8 s from the tap to a pad
   * that takes a score, of which the reload was the larger part. The screen
   * is keyed by what is open, so the card starts from its own props.
   *
   * AND NOT BEFORE THE CARD'S OWN SCRIPT IS ON THE PHONE (S5, 11 Dec 2026): the
   * claim waits for the files it will open, so a card on the screen can always
   * be kept with no signal at all. They have been coming since the code page
   * woke (below), so there is nearly always nothing to wait for. If they cannot
   * be had, nothing is claimed and the press can be made again.
   */
  const claimName = (playerId: string, wanted: readonly PlayFile[], withCode = code) =>
    startTransition(async () => {
      const files = await allIn(wanted.map((f) => FILES[f]));
      if (files === "gone") {
        // This page is older than the app. The new page opens the same code; nothing has been claimed.
        const typed = codeShapeOf(withCode);
        if (typed.shape === "eight") history.replaceState(null, "", roundCodeLink("", typed.code));
        window.location.reload();
        return;
      }
      if (files === "late") {
        setError("Couldn't start your session.");
        return;
      }
      const res = await claimPlayerSlot(withCode, playerId);
      if (!res.ok) setError(res.error ?? "Couldn't start your session.");
    });

  /**
   * ONE CONFIRMATION, ONCE PER PHONE (2026-11-04).
   *
   * A group tapped is said back in full before anything is kept — "You're
   * keeping Group 3: Sam & Alex v Jo & Max · 12:54 off the 10th"
   * — because the cup's wrong card began with one wrong tap and nothing after it
   * said whose match it was. Asked once: the phone remembers the group it
   * confirmed for the round, and the same group tapped again goes straight
   * through. A DIFFERENT group is a different decision and is asked about.
   * Never per hole. Kept on the phone, never on the server: it is this phone's
   * answer, and storage that is blocked simply asks again.
   *
   * `at` is where the phone is when the round has only just been opened (a
   * scanned group, `openCode`): the state this closure was made with is older
   * than the round, so what the round is comes in with the call.
   *
   * AND ACROSS THE TOURNAMENT (2026-11-05): the group kept is also written per
   * EVENT (`thq-play-last:<event>`), with the people in it, so the next round
   * of the same tournament offers it first ("Last time: Group 3 — …") — read
   * back by `rememberedGroup`, which says nothing if that group has changed.
   */
  type At = { code: string; stageId: string; eventId: string; keepsGroups?: boolean };
  const confirmedBefore = (target: PlayTarget, at?: At) => {
    const stageId = at?.stageId ?? context?.stageId ?? "";
    try {
      return !!stageId && window.localStorage.getItem(`thq-play-kept:${stageId}`) === targetKey(target);
    } catch {
      return false;
    }
  };
  const keep = (target: PlayTarget, at?: At) => {
    const stageId = at?.stageId ?? context?.stageId ?? "";
    const eventId = at?.eventId ?? context?.eventId ?? "";
    try {
      if (stageId) window.localStorage.setItem(`thq-play-kept:${stageId}`, targetKey(target));
      if (eventId && target.kind === "group") window.localStorage.setItem(`thq-play-last:${eventId}`, JSON.stringify(rememberGroup(target.group)));
    } catch {
      // Blocked storage: the phone asks again next time, which is safe.
    }
    const withCode = at?.code ?? code;
    const keepsGroups = at?.keepsGroups ?? context?.keepsGroups ?? false;
    if (target.kind === "player") return claimName(target.id, filesToOpen(null, keepsGroups), withCode);
    const g = target.group;
    // A match kept by tapping is one card whoever opens it; any of its players
    // opens it — except where one phone keeps the group's card, when the phone
    // says which one it is (`groupNeedsName`), or every phone is side A's player.
    if (!groupNeedsName(g, keepsGroups)) return claimName(g.players[0]?.id ?? "", filesToOpen(g, keepsGroups), withCode);
    setStep({ kind: "pick", group: g });
  };
  const choose = (target: PlayTarget, at?: At) => {
    setError("");
    if (confirmedBefore(target, at)) keep(target, at);
    else setStep({ kind: "confirm", target });
  };
  /**
   * `wantGroup` is the group a scanned sign names (`linkFromHash`): once the round's
   * groups are in, a group that is one of them goes straight to the confirmation —
   * the list is skipped, never the question. A key the round no longer lists (a sign
   * printed before the draw changed) simply leaves the list on screen.
   */
  const openCode = (typed: string, wantGroup?: string | null) => {
    setError("");
    /**
     * ONE CODE BOX (2026-11-17): a round code OR a guest's player link code. The
     * shape is read first (`boxStepFor(…, "play")`), so a code of no shape is told
     * so with no request; anything else asks the one door (`openCode` in
     * actions/code-box.ts). A player link ends in the guest's Today.
     */
    const shape = codeShapeOf(typed);
    const box = boxStepFor(shape, "play");
    if (box.do === "refuse") {
      setError(box.words);
      return;
    }
    startTransition(async () => {
      const opened = await askTheDoor(typed);
      if (!opened.ok) {
        setError(opened.error);
        return;
      }
      if (opened.kind !== "round") {
        window.location.assign(opened.href);
        return;
      }
      const res = opened.round;
      const at = { code: opened.code, stageId: res.stageId, eventId: res.eventId, keepsGroups: res.keepsGroups };
      setPlayers(res.players);
      setGroups(res.groups);
      // In the same render as the list, so the full list is never drawn for a moment before "Last time".
      setLast(rememberedIn(at.eventId, res.groups));
      setShowAll(false);
      setContext({ eventName: res.eventName, roundLabel: res.roundLabel, stageId: at.stageId, eventId: at.eventId, keepsGroups: res.keepsGroups });
      setStep(null);
      // A pasted sign address names its group too (`codeShapeOf`).
      const group = wantGroup ?? (shape.shape === "eight" ? shape.group : null);
      const want = group ? res.groups.find((g) => g.key === group) : undefined;
      if (want) choose({ kind: "group", group: want }, at);
    });
  };

  const backToList = () => {
    setStep(null);
    setError("");
    // "No" to the group offered first means it is not theirs: the whole list.
    setShowAll(true);
    // Drawn by the server with no list behind it: ask for the list again.
    if (!players) openCode(code);
  };

  /**
   * A SCANNED SIGN OPENS ITS ROUND (2026-10-17).
   *
   * The sign's address carries the code after a `#` (`roundCodeLink`), so this
   * runs in the browser only: a link preview or a prefetch never redeems. A
   * code alone goes to the round's groups; a code with a group
   * (`#ABCD-EFGH.t3`, 2026-11-05) goes straight to the confirmation of that
   * group (`openCode`), skipping the list and never the question — so a scan
   * can never pick a group or a player without a yes. The `#` is cleared at
   * once so a reload does not open the round again. Somebody who typed into
   * the box before the page woke keeps what they typed.
   */
  useEffect(() => {
    if (props.stage !== "code") return;
    const fromSign = linkFromHash(window.location.hash);
    if (!fromSign.code) return;
    history.replaceState(null, "", window.location.pathname + window.location.search);
    const box = document.getElementById("play-round-code") as HTMLInputElement | null;
    if (box && box.value.trim()) return;
    setCode(formatAccessCode(fromSign.code));
    openCode(fromSign.code, fromSign.group);
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.stage]);

  /**
   * A PRESS MADE BEFORE THE PAGE WAS LIVE, TAKEN UP NOW IT IS (2026-10-25).
   * `HeldBeforeLoad` kept it, and the button has been marked busy since. Once,
   * on arrival: Continue with what is in the box, or the group or name that
   * was tapped — which is then confirmed like any tap (`choose`).
   */
  useEffect(() => {
    if (props.stage !== "code") return;
    const held = takeHeldPress();
    if (!held) return;
    if (held.kind === "code") {
      const typed = String(held.data.get("code") ?? "");
      setCode(typed);
      openCode(typed);
    } else if (held.kind === "group" && held.value) {
      const group = groups.find((g) => g.key === held.value);
      if (group) choose({ kind: "group", group });
    } else if (held.kind === "name" && held.value) {
      const player = players?.find((p) => p.id === held.value);
      if (player) choose({ kind: "player", id: player.id, name: player.name });
    }
    // Once, on arrival: the groups and names are those the page arrived with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.stage]);

  const submit = () => openCode(code);

  // Filtered, never reordered — see name-filter.ts for why, and for the
  // threshold below.
  const shownPlayers = filterNames(players ?? [], nameFilter);
  // A group stays listed while any name in it matches: the scorer finds
  // their GROUP by a name they know, and still taps the group.
  const shownGroups = nameFilter.trim() ? groups.filter((g) => filterNames(g.players, nameFilter).length > 0) : groups;
  // Anybody the groups leave out (a late entry nobody has put in one) is still reachable, by name.
  const grouped = new Set(groups.flatMap((g) => g.players.map((p) => p.id)));
  const ungrouped = groups.length > 0 ? shownPlayers.filter((p) => !grouped.has(p.id)) : [];
  // The group this phone kept last time in this tournament, still a group of this round, is offered first;
  // the full list sits behind "Not my group" (2026-11-05).
  const lastMode = !!last && groups.length > 0 && !showAll;

  /* ── The one confirmation: what this phone is about to keep ───────── */
  if (step?.kind === "confirm" && context) {
    const target = step.target;
    return (
      <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
        <section aria-label="Check it's yours" style={{ display: "flex", flexDirection: "column", gap: 18, paddingTop: 12 }}>
          <div>
            <div className="page-kicker">{[context.roundLabel, context.eventName].filter(Boolean).join(" · ")}</div>
            <h1 style={{ fontSize: 24, lineHeight: 1.3, margin: "8px 0 0", fontFamily: "var(--font-heading)", overflowWrap: "anywhere" }}>
              {keepingSentence(target)}
            </h1>
            {target.kind === "group" && groupNeedsName(target.group, context.keepsGroups ?? false) && (
              <p className="text-muted" style={{ margin: "8px 0 0", fontSize: 15 }}>
                {context.keepsGroups
                  ? "This phone keeps the whole group's card. Next you pick your own name."
                  : "Next you pick whose card you’re keeping."}
              </p>
            )}
          </div>
          {error && (
            <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
              <Icon name="warning-circle" /> {error}
            </p>
          )}
          {/* Plain forms, so the same two answers work with no script: yes is
              posted as confirmed (`claimPlayerSlotForm`), no asks for the list
              again (`openCodeForm`). With a script, both are taken here.
              `data-plain-post` tells `HeldBeforeLoad` this page works without
              script, so on a walk whose scripts never came it is stopped and
              painted (Safari) rather than left waiting for them. */}
          <form action={postName} data-plain-post="">
            <input type="hidden" name="code" value={code} />
            {target.kind === "group" ? (
              <input type="hidden" name="group" value={target.group.key} />
            ) : (
              <input type="hidden" name="playerId" value={target.id} />
            )}
            <input type="hidden" name="confirmed" value="yes" />
            <button
              type="submit"
              className="btn btn-primary btn-block"
              style={{ minHeight: 52, fontSize: 17 }}
              disabled={pending}
              onClick={(e) => {
                e.preventDefault();
                keep(target);
              }}
            >
              {pending ? "Opening…" : keepingYes(target)}
            </button>
          </form>
          <form action={postCode} data-plain-post="">
            <input type="hidden" name="code" value={code} />
            <button
              type="submit"
              className="btn btn-secondary btn-block"
              style={{ minHeight: 48 }}
              disabled={pending}
              onClick={(e) => {
                e.preventDefault();
                backToList();
              }}
            >
              No, go back
            </button>
          </form>
        </section>
      </Shell>
    );
  }

  /* ── A group of somebody's own cards: whose card ──────────────────── */
  if (step?.kind === "pick" && context) {
    const group = step.group;
    return (
      <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
        <div style={{ marginBottom: 16 }}>
          <div className="page-kicker">{[group.title, group.tee].filter(Boolean).join(" · ")}</div>
          <h1 style={{ fontSize: 24, margin: "5px 0 0", fontFamily: "var(--font-heading)" }}>
            {/* One scorer per group: the phone keeps everyone's card, so the name is who holds it. */}
            {context.keepsGroups ? "Which one are you?" : "Whose card are you keeping?"}
          </h1>
        </div>
        {error && (
          <p style={{ fontSize: 13, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> {error}
          </p>
        )}
        <form action={postName} data-plain-post="" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <input type="hidden" name="code" value={code} />
          <input type="hidden" name="group" value={group.key} />
          <input type="hidden" name="confirmed" value="yes" />
          {group.players.map((p) => (
            <button
              key={p.id}
              type="submit"
              name="playerId"
              value={p.id}
              className="btn btn-secondary btn-block"
              disabled={pending}
              style={{ minHeight: 52, fontSize: 16, justifyContent: "flex-start", overflowWrap: "anywhere" }}
              onClick={(e) => {
                e.preventDefault();
                claimName(p.id, filesToOpen(group, context.keepsGroups ?? false));
              }}
            >
              {p.name}
            </button>
          ))}
        </form>
        <form action={postCode} data-plain-post="">
          <input type="hidden" name="code" value={code} />
          <button
            type="submit"
            className="btn"
            style={{ marginTop: 12 }}
            onClick={(e) => {
              e.preventDefault();
              backToList();
            }}
          >
            Back to the groups
          </button>
        </form>
      </Shell>
    );
  }

  if (players && context) {
    return (
      <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
        <div style={{ marginBottom: 16 }}>
          <div className="page-kicker">{context.roundLabel}</div>
          <h1 style={{ fontSize: 24, margin: "5px 0 0", fontFamily: "var(--font-heading)" }}>
            {context.eventName}
          </h1>
          <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
            {groups.length > 0 ? "Tap your group to start scoring." : "Tap the name on the card you're keeping."}
          </p>
        </div>

        {error && (
          <p style={{ fontSize: 13, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> {error}
          </p>
        )}

        {/* A WAY TO FIND YOURSELF, once the list is long enough to need one.
            ──────────────────────────────────────────────────────────────
            This is the screen a player uses standing on the first tee, one
            handed, in daylight, having just been read a code out. The field
            arrives alphabetically and nothing else — on a thirty-three
            player event that is four screens of scrolling to tap your own
            name, and an open day is worse.

            The organizer's score-entry list got a search box at a comparable
            length, and it is used by one person sitting down. This one is
            used by everybody in the field, outdoors.

            SHOWN ONLY WHERE IT HELPS. A society four-ball does not want a
            search box over four names — it would be a control that costs a
            tap and saves nothing. The threshold is about the list, not about
            any particular event.

            It filters and never reorders: a player scanning alphabetically
            for their name must not have it move while they type. */}
        {!lastMode && showsNameFilter(players.length) && (
          <div className="field" style={{ marginBottom: 10 }}>
            <label htmlFor="play-name-filter">{groups.length > 0 ? "Find your group by a name" : "Find the name"}</label>
            <input
              id="play-name-filter"
              className="input"
              value={nameFilter}
              onChange={(e) => setNameFilter(e.target.value)}
              placeholder="Start typing…"
              autoComplete="off"
              // Not `type="search"`: the clear affordance a search input
              // draws is smaller than the touch minimum this screen is held
              // to, and there is a full-width list underneath doing the
              // same job.
              inputMode="text"
            />
          </div>
        )}

        {/* THE ROUND'S GROUPS, not its names (2026-11-04): each match, or each
            group off the tee sheet, as ONE large button — a scorer knows
            their group ("the 12:54 off the 10th") and finds it among five,
            where a name was a small target among twenty, and the cup's wrong
            card began with an opponent's name tapped. The group is then
            confirmed once (`choose`).

            A FORM, so a group tapped before the page's script has arrived
            still goes on: held until the page is live (`HeldBeforeLoad`), or
            with no script a plain post — the tapped button carries the group,
            the hidden box the code (`claimPlayerSlotForm`). */}
        {/* THE GROUP THIS PHONE KEPT LAST TIME, FIRST (2026-11-05): one large button for the group
            it kept earlier in this tournament, if that is still a group of this round, and the
            rest of the list behind "Not my group". Tapping it is still confirmed (`choose`) —
            once per round, like any group. */}
        {lastMode && last && (
          <div data-last-group="" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <button
              type="button"
              className="card elev-sm"
              disabled={pending}
              style={{
                display: "block",
                width: "100%",
                textAlign: "left",
                padding: "12px 14px",
                minHeight: 64,
                cursor: "pointer",
                color: "var(--color-text)",
                font: "inherit",
                overflowWrap: "anywhere",
              }}
              onClick={() => choose({ kind: "group", group: last })}
            >
              {last.tee && (
                <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--color-neutral-400)" }}>{last.tee}</span>
              )}
              <span style={{ display: "block", fontSize: 17, fontWeight: 600, marginTop: last.tee ? 3 : 0, lineHeight: 1.35 }}>
                {lastTimeSentence(last)}
              </span>
            </button>
            <button type="button" className="btn btn-secondary btn-block" style={{ minHeight: 48 }} disabled={pending} onClick={() => setShowAll(true)}>
              Not my group
            </button>
          </div>
        )}

        {groups.length > 0 && !lastMode ? (
          <form action={postName} data-held-until-live="group" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <input type="hidden" name="code" value={code} />
            {shownGroups.length === 0 && (
              <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
                No group has a name like “{nameFilter.trim()}”. Check the spelling, or clear the box to see every group.
              </p>
            )}
            {shownGroups.map((g) => (
              <button
                key={g.key}
                type="submit"
                name="group"
                value={g.key}
                className="card elev-sm"
                disabled={pending}
                style={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  padding: "12px 14px",
                  minHeight: 64,
                  cursor: "pointer",
                  color: "var(--color-text)",
                  font: "inherit",
                  overflowWrap: "anywhere",
                }}
                onClick={(e) => {
                  e.preventDefault();
                  dropHeldPress(e.currentTarget.form);
                  choose({ kind: "group", group: g });
                }}
              >
                <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--color-neutral-400)" }}>
                  {[g.title, g.tee].filter(Boolean).join(" · ")}
                </span>{" "}
                <span style={{ display: "block", fontSize: 17, fontWeight: 600, marginTop: 3, lineHeight: 1.35 }}>{g.names}</span>
              </button>
            ))}
          </form>
        ) : null}

        {/* A FORM, so a name tapped before the page's script has arrived still
            goes on: held until the page is live (`HeldBeforeLoad`), or with
            no script a plain post — the tapped button carries the player, the
            hidden box the code (`claimPlayerSlotForm`). The names are the
            list only where the round has no groups; otherwise only anybody
            the groups leave out. Either way the name is confirmed (`choose`). */}
        {!lastMode && (groups.length === 0 || ungrouped.length > 0) && (
        <form action={postName} data-held-until-live="name" style={{ marginTop: groups.length > 0 ? 14 : 0 }}>
        <input type="hidden" name="code" value={code} />
        {groups.length > 0 && (
          <h2 className="text-muted" style={{ fontSize: 13, margin: "0 0 8px", fontWeight: 600 }}>Not in a group</h2>
        )}
        <div className="card elev-sm" style={{ padding: 0, overflow: "hidden" }}>
          {groups.length === 0 && shownPlayers.length === 0 && (
            <p className="text-muted" style={{ fontSize: 13, margin: 0, padding: "13px 14px", lineHeight: 1.5 }}>
              No name matches “{nameFilter.trim()}”. Check the spelling, or clear the box to see
              everyone in the round.
            </p>
          )}
          {(groups.length > 0 ? ungrouped : shownPlayers).map((p) => (
            <button
              key={p.id}
              type="submit"
              name="playerId"
              value={p.id}
              disabled={pending}
              onClick={(e) => {
                e.preventDefault();
                dropHeldPress(e.currentTarget.form);
                choose({ kind: "player", id: p.id, name: p.name });
              }}
              style={{
                display: "block",
                width: "100%",
                textAlign: "left",
                padding: "13px 14px",
                fontSize: 15,
                background: "transparent",
                border: "none",
                borderBottom: "1px solid var(--color-divider)",
                color: "var(--color-text)",
                cursor: "pointer",
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
        </form>
        )}

        {/* Its own plain form too: before the script, the way back to an empty
            box is to open the code page afresh. */}
        <form action="/play" method="get">
        <button
          type="submit"
          className="btn"
          style={{ marginTop: 12 }}
          onClick={(e) => {
            e.preventDefault();
            setPlayers(null);
            setContext(null);
            // An EMPTY box (2026-10-17, the night before the first real cup):
            // it kept the code just used, and a phone puts the cursor at the
            // end, so typing the other nine's code made "RAE948RW-6J9B-QR7Z"
            // and "That code isn't valid" — to a player who typed it right.
            setCode("");
            setError("");
          }}
        >
          Use a different code
        </button>
        </form>
      </Shell>
    );
  }

  return (
    <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
      <div style={{ marginBottom: 16 }}>
        <h1 style={{ fontSize: 24, margin: 0, fontFamily: "var(--font-heading)" }}>Enter your score</h1>
        {/* TRUE FOR BOTH KINDS OF ROUND, because this screen cannot know
            which it is: the code has not been entered yet, so there is no
            event to ask about its shape.

            It read "the round code your organizer gave you — it's on the tee
            sheet". A casual round has no organizer and no tee sheet, and
            since a quick round started issuing codes this is the screen its
            players arrive on — somebody whose mate read them eight letters
            on the first tee, being told to look for a tee sheet that does
            not exist. "Whoever set the round up" covers a club secretary and
            a mate equally, and the tee sheet is kept as the second half,
            where it is an example rather than the instruction. */}
        <MoreInfo short={CODE_WORDS.boxHint} style={{ marginTop: 6 }}>
          Whoever set the round up will have read it out, or it may be on the tee sheet.
        </MoreInfo>
      </div>

      {/* A FORM THAT TAKES A PRESS THE MOMENT IT IS DRAWN. Before the page's
          script has arrived the press is held and taken up when it has
          (`HeldBeforeLoad`); with no script, it posts the plain way
          (`openCodeForm`) and the server draws the names, or says what
          is wrong with the code beside the button; once the page is live the
          press is taken here (`openCode`). So Continue is pressable from the
          first paint, and greyed only by a live page, over an empty box or
          while it checks. */}
      <form
        action={postCode}
        data-held-until-live="code"
        className="card elev-sm"
        style={{ gap: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          dropHeldPress(e.currentTarget);
          submit();
        }}
      >
        <div className="field">
          <label htmlFor="play-round-code">{CODE_WORDS.boxLabel}</label>
          <input
            id="play-round-code"
            name="code"
            autoComplete="off"
            className="input"
            value={code}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            placeholder="ABCD-EFGH"
            style={{ fontSize: 20, letterSpacing: "0.12em", textAlign: "center" }}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>

        {error && (
          <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> {error}
          </p>
        )}

        <button
          type="submit"
          className="btn btn-primary btn-block"
          disabled={live && (pending || code.trim().length === 0)}
        >
          {pending ? "Checking…" : "Continue"}
        </button>
      </form>
    </Shell>
  );
}

/** A session that keeps no card here: the club keeps them, or there is none for this player. Light, so it needs no file of its own. */
function NoCard(props: PlayProps) {
  const [pending, startTransition] = useTransition();

  /* ── Signed in with a code, on a tournament whose cards the club keeps ── */

  if (props.stage === "staff-kept") {
    const organizer = props.organizer ?? "organizer";
    return (
      <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
        <div className="card elev-sm">
          <h1 style={{ fontFamily: "var(--font-heading)", fontSize: 22, margin: 0 }}>{props.playerName}</h1>
          <span className="text-muted" style={{ fontSize: 13 }}>
            {props.eventName}
            {props.roundLabel ? ` · ${props.roundLabel}` : ""}
          </span>
          <span className="card-title" style={{ marginTop: 12 }}>Your club is keeping the cards</span>
          <p className="text-muted" style={{ fontSize: 14, lineHeight: 1.55, margin: "8px 0 0" }}>
            {props.staffKeptRound
              ? `The ${organizer} enters this round's scores from paper cards, so there is nothing to enter on this phone. `
              : `Scores for this tournament are entered by the ${organizer}, so there is nothing to enter on this phone. `}
            {props.boardHref
              ? "Follow the round on the board: the scores appear there as they go in."
              : `The scores go on the board as they are entered. Ask your ${organizer} for its link.`}
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
            {props.boardHref && (
              <a href={props.boardHref} className="btn btn-primary" style={{ minHeight: 44 }}>
                <Icon name="ranking" /> See the board
              </a>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: 44 }}
              disabled={pending}
              onClick={() => startTransition(async () => { await leavePlay(); window.location.reload(); })}
            >
              Enter a different code
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  /* ── Signed in with a code, but not playing this round ────────────── */

  return (
    <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
      <div className="card elev-sm">
        {props.sideRound ? (
          <>
            {/* A side's round — see `sideRound`. Not "no match for you". */}
            <span className="card-title">This round is kept on one phone</span>
            <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
              {props.playerName}, {props.sideRound} is scored side by side on one card, so whoever set the
              round up keeps it for everyone. There&rsquo;s nothing to enter here — the scores are on their phone.
            </p>
          </>
        ) : props.missedCutAfter ? (
          <>
            <span className="card-title">Missed the cut</span>
            <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
              {props.playerName}, you didn&rsquo;t make the cut after {props.missedCutAfter}, so there&rsquo;s no {props.roundLabel} card for
              you. If that&rsquo;s wrong, speak to your organizer.
            </p>
          </>
        ) : (
          <>
            <span className="card-title">No match for you in {props.roundLabel}</span>
            <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
              {props.playerName}, you don&rsquo;t have a match scheduled in this round of {props.eventName}.
              If you were given a code for a different round, enter that one instead — otherwise check with
              your organizer.
            </p>
          </>
        )}
        {/* A WAY FORWARD. This screen offered only "Sign out", which for a
            code holder is the same act but reads as the end of the road. The
            commonest cause is simply the wrong round's code. */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() => startTransition(async () => { await leavePlay(); window.location.reload(); })}
          >
            Enter a different code
          </button>
        </div>
      </div>
    </Shell>
  );
}
