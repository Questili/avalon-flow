import {
  avalonInboxAttention,
  NO_AVALON_LIST_ATTENTION,
  type AvalonList,
  type AvalonListAttention,
} from "@t3tools/client-runtime/avalon/avalonListSwitch";
import { avalonSpacePlaces } from "@t3tools/client-runtime/avalon/engine/places";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { selectAvalonInboxView } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { avalonMeIn } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  THREAD_JUMP_KEYBINDING_COMMANDS,
  type KeybindingCommand,
} from "@t3tools/contracts/keybindings";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import type { AnyRouter } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { isAppModalPage } from "../components/sidebar/mainAppLocation";
import { resolveShortcutCommand } from "../keybindings";
import { registerCommands } from "../shortcuts/dispatcher";
import { environmentPresentations } from "../state/presentation";
import { primaryServerKeybindingsAtom } from "../state/server";

import { avalonEngineShownAtom } from "./engine/avalonEngineHooks";
import { avalonClient } from "./avalonClient";
import { engineNavStorageKey, getEngineNavPrefs, orderEngineSpaces } from "./avalonEngineNavPrefs";
import {
  hasSavedAvalonHost,
  avalonHostAtom,
  avalonHostKeptTarget,
  avalonPageHostAtom,
  avalonPageHostIn,
} from "./useAvalonHost";
import { avalonCodingLanding } from "./avalonRootLanding";
import { startAvalonAppSettings } from "./avalonAppSettings";
import { AVALON_OPEN_DIALOG } from "./avalonFocus";
import { startAvalonBackToChat } from "./avalonLeftChat";
import { startAvalonStrayThreadLanding } from "./avalonStrayThread";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";

export function avalonListAt(pathname: string): AvalonList {
  return /^\/(?:avalon|kin)(?:\/|$)/.test(pathname) ? "avalon" : "threads";
}

let lastAvalonHref: string | null = null;
let codingOpen = false;
/** Whether the page last open in this tab was a coding one, so `/` leads back to coding. */
export const avalonCodingOpen = () => codingOpen;
// Kept for the tab, so Settings or Usage reloaded over Avalon doesn't swap the thread list in behind.
const BEHIND_MODAL_KEY = "t3code:avalon:list-behind-modal";
const readListBehindModal = (): AvalonList => {
  try {
    return window.sessionStorage.getItem(BEHIND_MODAL_KEY) === "avalon" ? "avalon" : "threads";
  } catch {
    return "threads";
  }
};
let listBehindModal: AvalonList = readListBehindModal();

/** A signed-out browser keeps no note of which list sat behind Settings. */
export function forgetAvalonListBehindModal(): void {
  listBehindModal = "threads";
  try {
    window.sessionStorage.removeItem(BEHIND_MODAL_KEY);
  } catch {}
}
/**
 * The list on screen at `pathname`. Settings and Usage open over the page they came from, so
 * they keep that page's list instead of swapping the thread list in behind them.
 */
export function avalonListShownAt(pathname: string): AvalonList {
  if (AVALON_WEB_ONLY) return "avalon";
  return isAppModalPage(pathname) ? listBehindModal : avalonListAt(pathname);
}

/** The way back into Avalon: the Avalon page last open, or Avalon's home. */
export function avalonReturnHref(): string {
  return lastAvalonHref ?? "/avalon";
}

/**
 * T3's keys for coding threads and project files. Avalon has neither, so over Avalon they never reach
 * the hidden thread list: New opens a new task, Previous and Next step through the chats in the
 * list, and the rest do nothing.
 */
const CODING_COMMANDS: ReadonlySet<KeybindingCommand> = new Set([
  "chat.new",
  "chat.newLocal",
  "chat.newWithoutProject",
  "thread.previous",
  "thread.next",
  "view.reopenClosed",
  "filePicker.toggle",
  "projectSearch.toggle",
  ...THREAD_JUMP_KEYBINDING_COMMANDS,
]);

// Before environments connect and answer, the resolver reads `none` or a host it hasn't probed; only a
// connected environment can say whether Avalon still runs.
export const settledAvalonHostAtom = Atom.make((get): AvalonHost => {
  const host = get(avalonHostAtom);
  if (host._tag === "host") {
    return host.connected && host.probe._tag !== "pending" ? host : { _tag: "searching" };
  }
  if (host._tag !== "none") return host;
  const anyConnected = [...get(environmentPresentations.presentationsAtom).values()].some(
    (presentation) => presentation.connection.phase === "connected",
  );
  return anyConnected ? host : { _tag: "searching" };
}).pipe(Atom.withLabel("avalon:host-settled"));

/**
 * Remembers the last Avalon page, and opens a launch at `/` straight to Avalon in a browser that has
 * used it. A first sign-in, and `/` later on, are `AvalonHomeGate`'s.
 */
export function startAvalonListTracking(
  router: AnyRouter,
  registry: AtomRegistry.AtomRegistry,
): () => void {
  const record = () => {
    const { pathname, searchStr, href } = router.state.location;
    if (isAppModalPage(pathname)) return;
    const list = avalonListAt(pathname);
    if (list !== listBehindModal)
      try {
        window.sessionStorage.setItem(BEHIND_MODAL_KEY, list);
      } catch {}
    listBehindModal = list;
    if (pathname === "/") return;
    codingOpen = avalonCodingLanding(pathname) !== null;
    if (list !== "avalon") return;
    lastAvalonHref = href;
    registry.set(avalonPageHostAtom, avalonPageHostIn(pathname, searchStr));
  };
  record();
  const stopRecording = router.subscribe("onResolved", record);

  let stopSettle = () => {};
  let cancelled = false;
  const whenSettled = (onSettled: (host: AvalonHost) => void) => {
    let settled = false;
    const unsubscribe = registry.subscribe(
      settledAvalonHostAtom,
      (host) => {
        if (settled || host._tag === "searching") return;
        settled = true;
        stopSettle();
        onSettled(host);
      },
      { immediate: true },
    );
    stopSettle = unsubscribe;
    if (settled) unsubscribe();
  };
  const openStartList = async () => {
    if (cancelled || router.state.location.pathname !== "/") return;
    await router.navigate({ to: "/avalon", replace: true });
    if (cancelled) return;
    // The saved host may have turned Avalon off since; then the launch belongs on threads.
    whenSettled((host) => {
      if (
        !AVALON_WEB_ONLY &&
        host._tag === "none" &&
        router.state.location.pathname === "/avalon"
      ) {
        void router.navigate({ to: "/", replace: true });
      }
    });
  };
  if (hasSavedAvalonHost()) void openStartList();

  const stopStrayLanding = startAvalonStrayThreadLanding(router, registry);
  const stopBackToChat = startAvalonBackToChat(router, registry);
  const stopAppSettings = startAvalonAppSettings(router, registry);

  return () => {
    cancelled = true;
    stopRecording();
    stopSettle();
    stopStrayLanding();
    stopBackToChat();
    stopAppSettings();
  };
}

/**
 * Opens the chat after or before the open one, in the order the list shows them and around its
 * ends; with none open, the first or the last.
 */
function stepAvalonChat(step: 1 | -1) {
  const rows = [...document.querySelectorAll<HTMLElement>("[data-avalon-chat-row]")].filter(
    (row) => row.offsetParent !== null,
  );
  if (rows.length === 0) return;
  const at = rows.findIndex((row) => row.getAttribute("aria-current") === "page");
  const next = at === -1 ? (step === 1 ? 0 : rows.length - 1) : at + step;
  const row = rows[(next + rows.length) % rows.length];
  if (row === undefined || row === rows[at]) return;
  row.click();
  row.scrollIntoView({ block: "nearest" });
}

/**
 * Whether a form or Settings is open over the page: chat steps would leave it from behind, past
 * the form's own discard prompt.
 */
const avalonPageCovered = (router: AnyRouter) =>
  document.querySelector(AVALON_OPEN_DIALOG) !== null ||
  new URLSearchParams(router.state.location.searchStr).has("settings");

/** Avalon's shortcuts, and the coding ones turned to Avalon's own use; all pass the key on while no host runs Avalon. */
export function registerAvalonListCommands(
  router: AnyRouter,
  registry: AtomRegistry.AtomRegistry,
): () => void {
  const keybindings = () => registry.get(primaryServerKeybindingsAtom);
  const stopCoding = registerCommands(
    {},
    {
      // Capture runs ahead of the hidden thread list's listener; the destinations below run first.
      capture: true,
      when: () =>
        registry.get(avalonHostAtom)._tag === "host" &&
        avalonListShownAt(router.state.location.pathname) === "avalon",
      onKeyDown: (event) => {
        const command = resolveShortcutCommand(event, keybindings());
        if (command === null || !CODING_COMMANDS.has(command)) return false;
        event.preventDefault();
        if (event.repeat || avalonPageCovered(router)) return;
        if (command === "thread.next") stepAvalonChat(1);
        else if (command === "thread.previous") stepAvalonChat(-1);
      },
    },
  );
  const stopDestinations = registerCommands(
    {},
    {
      // Over Avalon, ⌘1..⌘9 (Ctrl elsewhere) jump to Home, Files, and the
      // person's visible Spaces in their order, even while a narrow sidebar sheet is closed.
      capture: true,
      when: () => avalonListShownAt(router.state.location.pathname) === "avalon",
      onKeyDown: (event) => {
        const mod = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
        if (!mod || event.altKey || event.shiftKey || !/^Digit[1-9]$/.test(event.code))
          return false;
        const index = Number(event.code.slice(5)) - 1;
        const host = registry.get(avalonHostAtom);
        const kept = avalonHostKeptTarget(host);
        if (kept === null) return false;
        const engine = registry.get(avalonEngineShownAtom(kept));
        const viewerId = avalonMeIn(host, kept.orgId);
        const ordered = orderEngineSpaces(
          avalonSpacePlaces(engine.spaces),
          getEngineNavPrefs(engineNavStorageKey(kept, viewerId)),
        );
        const targets: Array<() => void> = [
          () => void router.navigate({ to: "/avalon/$environmentId/$orgId", params: kept }),
          () => void router.navigate({ to: "/avalon/$environmentId/$orgId/files", params: kept }),
          ...ordered.visible.map(
            (place) => () =>
              void router.navigate({
                to: "/avalon/$environmentId/$orgId/engine/$space",
                params: { ...kept, space: place.opens },
              }),
          ),
        ];
        const go = targets[index];
        if (go === undefined) return false;
        event.preventDefault();
        if (!event.repeat) go();
      },
    },
  );
  const stopSwitch = registerCommands(
    {
      "avalon.switchList": (event) => {
        // Avalon doesn't offer the coding threads, so the shortcut only leads back into Avalon.
        if (registry.get(avalonHostAtom)._tag !== "host") return false;
        if (avalonListShownAt(router.state.location.pathname) === "avalon") return false;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        void router.navigate({ href: avalonReturnHref() });
      },
    },
    { keybindings },
  );
  return () => {
    stopDestinations();
    stopCoding();
    stopSwitch();
  };
}

const AVALON_LIST_ATTENTION = {
  none: NO_AVALON_LIST_ATTENTION,
  unread: { waiting: false, unread: true },
  waiting: { waiting: true, unread: false },
  both: { waiting: true, unread: true },
} as const satisfies Record<string, AvalonListAttention>;

// One shared object per state, so the mark re-renders only when its dot can change.
function stableAttention(attention: AvalonListAttention): AvalonListAttention {
  if (attention.waiting)
    return attention.unread ? AVALON_LIST_ATTENTION.both : AVALON_LIST_ATTENTION.waiting;
  return attention.unread ? AVALON_LIST_ATTENTION.unread : AVALON_LIST_ATTENTION.none;
}

/** The Avalon inbox's unread and waiting state, read from the inbox stream the chat list uses. */
export const avalonInboxAttentionAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): AvalonListAttention => {
    const result = get(avalonClient.inbox({ environmentId, input: {} }));
    return result._tag === "Success"
      ? stableAttention(avalonInboxAttention(result.value.value))
      : NO_AVALON_LIST_ATTENTION;
  }).pipe(Atom.withLabel(`avalon:inbox-attention:${environmentId}`)),
);

/** The number on Chats: the marks of its rows together. */
export const avalonInboxChatsMarkAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): number => {
    const result = get(avalonClient.inbox({ environmentId, input: {} }));
    return result._tag === "Success" ? selectAvalonInboxView(result.value.value).chatsMark : 0;
  }).pipe(Atom.withLabel(`avalon:inbox-chats-mark:${environmentId}`)),
);

/** How many items are waiting on the viewer in the Avalon inbox, for Home's badge. */
export const avalonInboxWaitingCountAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): number => {
    const result = get(avalonClient.inbox({ environmentId, input: {} }));
    return result._tag === "Success" ? selectAvalonInboxView(result.value.value).waiting.length : 0;
  }).pipe(Atom.withLabel(`avalon:inbox-waiting-count:${environmentId}`)),
);

export const noAttentionAtom = Atom.make(NO_AVALON_LIST_ATTENTION).pipe(
  Atom.withLabel("avalon:no-attention"),
);
