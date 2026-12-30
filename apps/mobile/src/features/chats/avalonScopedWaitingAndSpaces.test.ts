import type { AvalonHost, AvalonRouteHost } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonInboxState } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  avalonDockBack,
  avalonDockSelection,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import type { AvalonInboxScreenState } from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWaitingId,
  type AvalonWaitingItem,
} from "@t3tools/contracts/avalonChat";
import type { AvalonOpenRead } from "@t3tools/contracts/avalonOpen";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import { avalonAllSpacesTabAction } from "./avalonAllSpacesAction";
import { avalonBellBarAction, avalonDockBadgeCacheKey } from "./avalonHomeTabs";
import type { AvalonPhoneDockTab } from "./avalonPhoneDock";
import {
  filterAvalonInboxState,
  freezeAvalonWaitingTarget,
  isAvalonWaitingNewsRendered,
  parseAvalonWaitingParams,
  resolveAvalonWaitingTargetState,
} from "./avalonWaitingTarget";
import {
  INITIAL_AVALON_HOME_TAB_STATE,
  avalonHomeScope,
  avalonHomeTabAtom,
  avalonHomeTabEffect,
  avalonTargetScope,
  chooseAvalonHomeTab,
  findAvalonRecoveredEnvironmentId,
  requestAvalonHomeTab,
  selectAvalonHomeTab,
  setAvalonHomeTab,
  withAvalonHomeTab,
} from "./state/avalonHomeTab";
import { selectAvalonOverlaidCounts } from "./state/avalonOverlaidCounts";
import { nextAvalonShellReset, subscribeAvalonShellReset } from "./state/avalonShellReset";

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");
const ORG_SHARED = AvalonOrgId.make("org-shared");
const ORG_OTHER = AvalonOrgId.make("org-other");
const PERSON_A = AvalonPersonId.make("person-a");
const PERSON_A2 = AvalonPersonId.make("person-a-2");
const PERSON_B = AvalonPersonId.make("person-b");

const makeHost = (
  environmentId: EnvironmentId,
  personId: AvalonPersonId,
  connected = true,
  standInFor?: EnvironmentId,
): AvalonHost => ({
  _tag: "host",
  environmentId,
  connected,
  ...(standInFor === undefined ? {} : { standInFor }),
  probe: {
    _tag: "ready",
    orgs: {
      orgs: [
        {
          orgId: ORG_SHARED,
          name: `Company ${environmentId}`,
          createdAt: "2026-12-01T00:00:00.000Z",
          agents: [],
        },
      ],
      me: [{ orgId: ORG_SHARED, personId, displayName: `Viewer ${personId}` }],
    },
  },
});

const makeWaiting = (
  id: string,
  orgId: AvalonOrgId,
  chatId: string,
  personId: AvalonPersonId,
  question: string,
): AvalonWaitingItem =>
  ({
    waitingId: AvalonWaitingId.make(id),
    orgId,
    chatId: AvalonChatId.make(chatId),
    messageId: AvalonMessageId.make(`msg-${id}`),
    personId,
    reason: "question",
    question,
    createdAt: "2026-12-20T09:00:00.000Z",
    resolvedAt: null,
    resolvedBy: null,
    widgetId: null,
    askId: null,
  }) as unknown as AvalonWaitingItem;

const makeInboxState = (
  environmentId: EnvironmentId,
  waiting: ReadonlyArray<AvalonWaitingItem>,
  chats: AvalonInboxState["chats"] = [],
  connected = true,
): AvalonInboxScreenState => ({
  _tag: "ready",
  environmentId,
  connected,
  offline: !connected,
  inbox: {
    value: { chats, waiting },
    live: connected,
    savedAt: "2026-12-20T09:00:00.000Z",
  },
});

describe("Waiting explicit company/host targeting, stand-in freeze & news gating", () => {
  it("parses explicit, legacy parameterless, and malformed Waiting route params cleanly", () => {
    expect(parseAvalonWaitingParams({ environmentId: ENV_B, orgId: ORG_SHARED })).toEqual({
      kind: "target",
      target: { environmentId: ENV_B, orgId: ORG_SHARED },
    });
    expect(parseAvalonWaitingParams(undefined)).toEqual({ kind: "default" });
    expect(parseAvalonWaitingParams({})).toEqual({ kind: "default" });
    expect(parseAvalonWaitingParams({ environmentId: ENV_B })).toEqual({ kind: "invalid" });
    expect(parseAvalonWaitingParams({ environmentId: "", orgId: ORG_SHARED })).toEqual({
      kind: "invalid",
    });
  });

  it("scopes explicit Waiting target to host B (never A) even when both hosts share identical orgId", () => {
    const hostB = makeHost(ENV_B, PERSON_B);
    const waitB = makeWaiting("w-b1", ORG_SHARED, "chat-b1", PERSON_B, "Question on host B");
    const waitOtherOrg = makeWaiting(
      "w-other",
      ORG_OTHER,
      "chat-other",
      PERSON_B,
      "Question in another org",
    );
    const resolved = resolveAvalonWaitingTargetState({
      target: { environmentId: ENV_B, orgId: ORG_SHARED },
      routeHost: hostB,
      rawInboxState: makeInboxState(ENV_B, [waitB, waitOtherOrg]),
    });

    expect(resolved.openTarget).toEqual({ environmentId: ENV_B, orgId: ORG_SHARED });
    expect(resolved.viewerPersonId).toBe(PERSON_B);
    expect(resolved.inboxState._tag).toBe("ready");
    if (resolved.inboxState._tag === "ready") {
      expect(resolved.inboxState.environmentId).toBe(ENV_B);
      expect(resolved.inboxState.inbox.value.waiting.map((item) => item.waitingId)).toEqual([
        waitB.waitingId,
      ]);
    }
  });

  it("handles unpaired host B or missing org identity cleanly without falling back to host A", () => {
    const unpairedRouteHost: AvalonRouteHost = { _tag: "unpaired" };
    const unpaired = resolveAvalonWaitingTargetState({
      target: { environmentId: ENV_B, orgId: ORG_SHARED },
      routeHost: unpairedRouteHost,
      rawInboxState: { _tag: "noHost" },
    });
    expect(unpaired.openTarget).toBeNull();
    expect(unpaired.viewerPersonId).toBeNull();
    expect(
      isAvalonWaitingNewsRendered({
        openTarget: unpaired.openTarget,
        host: unpaired.host,
        routeHost: unpairedRouteHost,
        state: unpaired.inboxState,
        teammate: false,
        signedOut: [],
      }),
    ).toBe(false);

    const hostB = makeHost(ENV_B, PERSON_B);
    const wrongOrg = resolveAvalonWaitingTargetState({
      target: { environmentId: ENV_B, orgId: ORG_OTHER },
      routeHost: hostB,
      rawInboxState: makeInboxState(ENV_B, []),
    });
    expect(wrongOrg.openTarget).toBeNull();
    expect(wrongOrg.inboxState).toEqual({ _tag: "noIdentity" });
    expect(filterAvalonInboxState(makeInboxState(ENV_B, []), hostB, ORG_OTHER)).toEqual({
      _tag: "noIdentity",
    });
  });

  it("freezes the resolved target on a parameterless visit so stand-in return mid-visit never retargets to A", () => {
    const hostA = makeHost(ENV_A, PERSON_A);
    const standInB = makeHost(ENV_B, PERSON_B, true, ENV_A);

    // Mount while searching: stays null until resolved.
    const searching = freezeAvalonWaitingTarget(null, { _tag: "searching" });
    expect(searching).toBeNull();

    // Stand-in B resolves first: latches onto B.
    const latched = freezeAvalonWaitingTarget(searching, standInB);
    expect(latched).toEqual({ environmentId: ENV_B, orgId: ORG_SHARED });

    // Usual host A returns mid-visit: mounted Waiting stays frozen on B.
    const afterReturn = freezeAvalonWaitingTarget(latched, hostA);
    expect(afterReturn).toEqual({ environmentId: ENV_B, orgId: ORG_SHARED });
  });

  it("gates news mark-read on actually rendered news (false while loading, failed, offline, or signed out)", () => {
    const hostB = makeHost(ENV_B, PERSON_B);
    const targetB = { environmentId: ENV_B, orgId: ORG_SHARED };

    for (const blockedState of [
      { _tag: "loading" as const },
      { _tag: "error" as const, message: "Inbox failed", retry: "inbox" as const },
      { _tag: "offline" as const },
      { _tag: "noIdentity" as const },
      { _tag: "unauthorized" as const },
    ]) {
      expect(
        isAvalonWaitingNewsRendered({
          openTarget: targetB,
          host: hostB,
          routeHost: hostB,
          state: blockedState,
          teammate: false,
          signedOut: [],
        }),
      ).toBe(false);
    }

    // Signed-out owner on target host does not render ready content either.
    expect(
      isAvalonWaitingNewsRendered({
        openTarget: targetB,
        host: makeHost(ENV_B, PERSON_B, false),
        routeHost: makeHost(ENV_B, PERSON_B, false),
        state: makeInboxState(ENV_B, [], [], false),
        teammate: false,
        signedOut: [ENV_B],
      }),
    ).toBe(false);

    // Ready inbox on an active target host renders news and allows mark-read.
    expect(
      isAvalonWaitingNewsRendered({
        openTarget: targetB,
        host: hostB,
        routeHost: hostB,
        state: makeInboxState(ENV_B, []),
        teammate: false,
        signedOut: [],
      }),
    ).toBe(true);
  });
});

describe("All Spaces pinned entries & scoped Home tab selection", () => {
  it("pushes targeted Space, Files, and Chats for non-default company B instead of popping to Home A", () => {
    const homeScopeA = avalonHomeScope(makeHost(ENV_A, PERSON_A));
    const targetB = { environmentId: ENV_B, orgId: ORG_SHARED };

    expect(
      avalonAllSpacesTabAction({
        target: targetB,
        tab: "engine:clinic",
        card: { opens: "clinic" },
        avalonIsHome: true,
        homeScope: homeScopeA,
      }),
    ).toEqual({ kind: "engine", target: targetB, space: "clinic" });

    expect(
      avalonAllSpacesTabAction({
        target: targetB,
        tab: "files",
        card: undefined,
        avalonIsHome: true,
        homeScope: homeScopeA,
      }),
    ).toEqual({ kind: "files", target: targetB });

    expect(
      avalonAllSpacesTabAction({
        target: targetB,
        tab: "chats",
        card: undefined,
        avalonIsHome: true,
        homeScope: homeScopeA,
      }),
    ).toEqual({ kind: "chats", target: targetB });

    expect(
      avalonAllSpacesTabAction({
        target: targetB,
        tab: "spaces",
        card: undefined,
        avalonIsHome: true,
        homeScope: homeScopeA,
      }),
    ).toEqual({ kind: "stay" });
  });

  it("switches Home tab only when Avalon is Home and sheet target matches Home's (environmentId, orgId)", () => {
    const homeScopeA = avalonHomeScope(makeHost(ENV_A, PERSON_A));
    const targetA = { environmentId: ENV_A, orgId: ORG_SHARED };

    expect(
      avalonAllSpacesTabAction({
        target: targetA,
        tab: "engine:clinic",
        card: { opens: "clinic" },
        avalonIsHome: true,
        homeScope: homeScopeA,
      }),
    ).toEqual({ kind: "homeTab", scope: homeScopeA, tab: "engine:clinic" });

    // When Avalon is not Home (coding workspace), even company A pushes targeted pages instead of popping.
    expect(
      avalonAllSpacesTabAction({
        target: targetA,
        tab: "files",
        card: undefined,
        avalonIsHome: false,
        homeScope: homeScopeA,
      }),
    ).toEqual({ kind: "files", target: targetA });
  });

  it("scopes Home tab state per (environmentId, orgId, viewer) so company B or another viewer never overwrites A", () => {
    const registry = AtomRegistry.make();
    const scopeA1 = avalonTargetScope(makeHost(ENV_A, PERSON_A), ORG_SHARED)!;
    const scopeA2 = avalonTargetScope(makeHost(ENV_A, PERSON_A2), ORG_SHARED)!;
    const scopeB = avalonTargetScope(makeHost(ENV_B, PERSON_B), ORG_SHARED)!;

    setAvalonHomeTab(registry, scopeA1, "files");
    // Reordering or selecting on company B writes B's slot without touching A1.
    setAvalonHomeTab(registry, scopeB, "engine:clinic");

    const state = registry.get(avalonHomeTabAtom);
    expect(selectAvalonHomeTab(state, scopeA1)).toBe("files");
    expect(selectAvalonHomeTab(state, scopeB)).toBe("engine:clinic");
    expect(selectAvalonHomeTab(state, scopeA2)).toBeNull();

    // A pending chat request targeting env-b applies only to env-b and never overwrites env-a.
    requestAvalonHomeTab(registry, "chats", ENV_B);
    expect(selectAvalonHomeTab(registry.get(avalonHomeTabAtom), scopeA1)).toBe("files");
    expect(selectAvalonHomeTab(registry.get(avalonHomeTabAtom), scopeB)).toBe("chats");

    const cleared = withAvalonHomeTab(INITIAL_AVALON_HOME_TAB_STATE, scopeA1, "chats");
    expect(selectAvalonHomeTab(cleared, scopeA1)).toBe("chats");
  });

  it("lets dock taps switch tabs before the company resolves without leaking across unresolved hosts", () => {
    const registry = AtomRegistry.make();
    const tabs: ReadonlyArray<AvalonPhoneDockTab> = ["chats", "files", "engine:clinic"];

    // Pending host A with cached dock: tapping Files selects Files immediately.
    chooseAvalonHomeTab(registry, {
      homeScope: null,
      hostEnvironmentId: ENV_A,
      tab: "files",
    });
    const heldForA = selectAvalonHomeTab(registry.get(avalonHomeTabAtom), null, ENV_A);
    expect(avalonDockSelection({ held: heldForA, tabs, known: false }).shown).toBe("files");

    // Another unresolved host B must NOT inherit host A's pending tab choice.
    const heldForB = selectAvalonHomeTab(registry.get(avalonHomeTabAtom), null, ENV_B);
    expect(heldForB).toBeNull();
    expect(avalonDockSelection({ held: heldForB, tabs, known: false }).shown).toBe("chats");

    // Once host A resolves, the pending choice promotes cleanly into A's scope and clears pending.
    const scopeA = avalonHomeScope(makeHost(ENV_A, PERSON_A))!;
    expect(selectAvalonHomeTab(registry.get(avalonHomeTabAtom), scopeA, ENV_A)).toBe("files");
    setAvalonHomeTab(registry, scopeA, "files");
    expect(registry.get(avalonHomeTabAtom).pending).toBeNull();
    expect(selectAvalonHomeTab(registry.get(avalonHomeTabAtom), scopeA, ENV_A)).toBe("files");
  });

  it("handles Android Back in the unresolved-company state by switching to the first tab", () => {
    const registry = AtomRegistry.make();
    const tabs: ReadonlyArray<AvalonPhoneDockTab> = ["engine:clinic", "chats", "files"];

    // Pending "chats" request (e.g. from a chat link or join) while company probe is still pending.
    requestAvalonHomeTab(registry, "chats", ENV_A);
    const beforeBack = avalonDockSelection({
      held: selectAvalonHomeTab(registry.get(avalonHomeTabAtom), null, ENV_A),
      tabs,
      known: false,
    }).shown;
    expect(beforeBack).toBe("chats");

    const backTarget = avalonDockBack(beforeBack, tabs);
    expect(backTarget).toBe("engine:clinic");

    // Pressing hardware Back switches to the first tab instead of being swallowed as a no-op.
    chooseAvalonHomeTab(registry, {
      homeScope: null,
      hostEnvironmentId: ENV_A,
      tab: backTarget!,
    });
    const afterBack = avalonDockSelection({
      held: selectAvalonHomeTab(registry.get(avalonHomeTabAtom), null, ENV_A),
      tabs,
      known: false,
    }).shown;
    expect(afterBack).toBe("engine:clinic");
    // Second Back sees null and lets Android exit the app.
    expect(avalonDockBack(afterBack, tabs)).toBeNull();
  });

  it("navigates to off-dock Chats/Files only for pending requests, never when unpinning or cold-opening", () => {
    // Unpinning Chats while on Chats (or cold-opening with saved Chats off-dock) clears selection without navigating.
    expect(
      avalonHomeTabEffect({
        known: true,
        leave: true,
        pendingMatch: false,
        pendingTab: null,
        heldNow: "chats",
      }),
    ).toEqual({ kind: "clear", open: null });
    expect(
      avalonHomeTabEffect({
        known: true,
        leave: true,
        pendingMatch: false,
        pendingTab: null,
        heldNow: "files",
      }),
    ).toEqual({ kind: "clear", open: null });

    // A pending link while dock is not yet known holds off so pending is not lost before leave is computed.
    expect(
      avalonHomeTabEffect({
        known: false,
        leave: false,
        pendingMatch: true,
        pendingTab: "chats",
        heldNow: "chats",
      }),
    ).toEqual({ kind: "none" });

    // Once known, an explicit pending link to off-dock Chats or Files clears pending and navigates to its page.
    expect(
      avalonHomeTabEffect({
        known: true,
        leave: true,
        pendingMatch: true,
        pendingTab: "chats",
        heldNow: "chats",
      }),
    ).toEqual({ kind: "clear", open: "AvalonCompanyChats" });
    expect(
      avalonHomeTabEffect({
        known: true,
        leave: true,
        pendingMatch: true,
        pendingTab: "files",
        heldNow: "files",
      }),
    ).toEqual({ kind: "clear", open: "AvalonFiles" });

    // A pending link to an on-dock tab promotes into the normal slot.
    expect(
      avalonHomeTabEffect({
        known: true,
        leave: false,
        pendingMatch: true,
        pendingTab: "chats",
        heldNow: "chats",
      }),
    ).toEqual({ kind: "promote", tab: "chats" });
  });

  it("keys badge caches per host while unresolved and scopes recovery tab requests to the recovered host", () => {
    const pendingA: AvalonHost = {
      _tag: "host",
      environmentId: ENV_A,
      connected: true,
      probe: { _tag: "pending" },
    };
    const pendingB: AvalonHost = {
      _tag: "host",
      environmentId: ENV_B,
      connected: true,
      probe: { _tag: "pending" },
    };

    expect(avalonDockBadgeCacheKey(null, pendingA)).toBe("env-a:unresolved");
    expect(avalonDockBadgeCacheKey(null, pendingB)).toBe("env-b:unresolved");
    expect(avalonDockBadgeCacheKey({ environmentId: ENV_A, orgId: ORG_SHARED }, pendingA)).toBe(
      "env-a:org-shared",
    );
    expect(avalonDockBadgeCacheKey(null, { _tag: "searching" })).toBeNull();

    // Recovery adding a new host picks the newly added id; re-pairing an existing host matches origin.
    const entries = [
      { environmentId: ENV_A, httpBaseUrls: ["https://alpha.example.com"] },
      { environmentId: ENV_B, httpBaseUrls: ["https://beta.example.com/api"] },
    ];
    expect(
      findAvalonRecoveredEnvironmentId({
        beforeIds: new Set([ENV_A]),
        entries,
        origin: "https://beta.example.com",
      }),
    ).toBe(ENV_B);
    expect(
      findAvalonRecoveredEnvironmentId({
        beforeIds: new Set([ENV_A, ENV_B]),
        entries,
        origin: "https://beta.example.com",
      }),
    ).toBe(ENV_B);
  });
});

describe("Unified overlaid Bell/Home/Chats counts & spoken 'new updates' label", () => {
  it("computes Home Bell count from overlaid open stream (matching Waiting) while keeping unread chat marks separate", () => {
    const waiting1 = makeWaiting("w-1", ORG_SHARED, "chat-1", PERSON_A, "Still waiting");
    const waiting2 = makeWaiting("w-2", ORG_SHARED, "chat-2", PERSON_A, "Resolved in open stream");
    const waiting3 = makeWaiting("w-3", ORG_SHARED, "chat-3", PERSON_A, "Resolved in open stream");
    const chatRow = {
      chatId: AvalonChatId.make("chat-unread"),
      orgId: ORG_SHARED,
      title: "Team chat",
      kind: "group",
      createdAt: "2026-12-20T08:00:00.000Z",
      lastMessageAt: "2026-12-20T09:00:00.000Z",
      lastSeq: 4,
      unread: 4,
      archivedAt: null,
      teamId: null,
      lastMessage: null,
      lastLine: { text: "Hello", personId: PERSON_B },
      members: [
        {
          orgId: ORG_SHARED,
          chatId: AvalonChatId.make("chat-unread"),
          memberId: "m1",
          role: "member",
          principal: { _tag: "person", personId: PERSON_A },
          joinedAt: "2026-12-20T08:00:00.000Z",
          leftAt: null,
          mutedUntil: null,
        },
      ],
    } as unknown as AvalonInboxState["chats"][number];

    const rawState = makeInboxState(ENV_A, [waiting1, waiting2, waiting3], [chatRow]);
    const openStream: AvalonOpenRead = {
      counts: { waiting: 1, spaceWaits: 1 },
      rows: [
        { item: { _tag: "waiting", waiting: waiting1 } },
        {
          item: {
            _tag: "spaceWait",
            wait: {
              space: "clinic",
              recordId: "rec-1",
              title: "Follow up",
              dueAt: "2026-12-20T09:00:00.000Z",
            },
          },
        },
      ],
      bySpace: { clinic: 1 },
      batches: [],
    } as unknown as AvalonOpenRead;

    const overlaid = selectAvalonOverlaidCounts(rawState, ORG_SHARED, openStream);
    expect(overlaid.waiting).toBe(1);
    expect(overlaid.spaceWaits).toBe(1);
    expect(overlaid.totalWaiting).toBe(2);
    expect(overlaid.chatsMark).toBe(4);
  });

  it("exposes spoken 'new updates' on the news-only Bell dot and passes explicit target on press", () => {
    const opened: Array<{ readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId }> =
      [];
    const target = { environmentId: ENV_B, orgId: ORG_SHARED };
    const build = (needs: number, news: boolean) =>
      avalonBellBarAction({
        workTarget: target,
        needs,
        news,
        bellLabel: "Notifications",
        needYouLabel: (count) => `${count} need you`,
        newUpdatesLabel: "new updates",
        onOpen: (next) => opened.push(next),
      });

    const withWaits = build(2, true);
    expect(withWaits.count).toBe("2");
    expect(withWaits.accessibilityLabel).toBe("Notifications, 2 need you");
    withWaits.onPress();
    expect(opened).toEqual([target]);

    const newsOnly = build(0, true);
    expect(newsOnly.count).toBe("");
    expect(newsOnly.accessibilityLabel).toBe("Notifications, new updates");

    const quiet = build(0, false);
    expect(quiet.count).toBeUndefined();
    expect(quiet.accessibilityLabel).toBe("Notifications");
  });
});

describe("Shell transition reset baseline across transient loading", () => {
  it("fires reset for A -> loading -> B while ignoring A -> loading -> A and initial null -> A", () => {
    const registry = AtomRegistry.make();
    const shellAtom = Atom.make<string | null>("coding:full");
    let resets = 0;
    const stop = subscribeAvalonShellReset(registry, shellAtom, () => {
      resets += 1;
    });

    registry.set(shellAtom, null);
    expect(resets).toBe(0);

    registry.set(shellAtom, "avalon:chatOnly");
    expect(resets).toBe(1);

    registry.set(shellAtom, null);
    registry.set(shellAtom, "avalon:chatOnly");
    expect(resets).toBe(1);

    registry.set(shellAtom, "coding:full");
    expect(resets).toBe(2);
    stop();

    const first = nextAvalonShellReset(null, "avalon:full");
    expect(first).toEqual({ lastSettled: "avalon:full", reset: false });
    const loading = nextAvalonShellReset(first.lastSettled, null);
    expect(loading).toEqual({ lastSettled: "avalon:full", reset: false });
    const changed = nextAvalonShellReset(loading.lastSettled, "coding:full");
    expect(changed).toEqual({ lastSettled: "coding:full", reset: true });
  });
});
