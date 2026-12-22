import {
  kinInboxAttention,
  NO_KIN_LIST_ATTENTION,
  type KinList,
  type KinListAttention,
} from "@t3tools/client-runtime/kin/kinListSwitch";
import { kinSpacePlaces } from "@t3tools/client-runtime/kin/engine/places";
import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import { selectKinInboxView } from "@t3tools/client-runtime/kin/kinInboxModel";
import { kinPrimarySpace, type KinDestination } from "@t3tools/client-runtime/kin/kinNavigation";
import { kinMeIn } from "@t3tools/client-runtime/kin/kinScreenState";
import {
  THREAD_JUMP_KEYBINDING_COMMANDS,
  type EnvironmentId,
  type KeybindingCommand,
} from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import type { AnyRouter } from "@tanstack/react-router";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { isAppModalPage } from "../components/sidebar/mainAppLocation";
import { resolveShortcutCommand } from "../keybindings";
import { registerCommands } from "../shortcuts/dispatcher";
import { environmentPresentations } from "../state/presentation";
import { primaryServerKeybindingsAtom } from "../state/server";

import { kinEngineShownAtom } from "./engine/kinEngineHooks";
import { kinClient } from "./kinClient";
import { engineNavStorageKey, getEngineNavPrefs, orderEngineSpaces } from "./kinEngineNavPrefs";
import { KIN_PLACE_PATH, KIN_SPACE_PATH } from "./kinPlacePaths";
import type { KinWorkTarget } from "./useKinWork";
import { hasSavedKinHost, kinHostAtom, kinHostKeptTarget } from "./useKinHost";
import { kinPlacesAtom } from "./kinPlacesAtom";
import { startKinStrayThreadLanding } from "./kinStrayThread";
import { KIN_WEB_ONLY } from "./kinWebOnly";

export function kinListAt(pathname: string): KinList {
  return pathname === "/kin" || pathname.startsWith("/kin/") ? "kin" : "threads";
}

let lastKinHref: string | null = null;
// Kept for the tab, so Settings or Usage reloaded over Kin doesn't swap the thread list in behind.
const BEHIND_MODAL_KEY = "t3code:kin:list-behind-modal";
const readListBehindModal = (): KinList => {
  try {
    return window.sessionStorage.getItem(BEHIND_MODAL_KEY) === "kin" ? "kin" : "threads";
  } catch {
    return "threads";
  }
};
let listBehindModal: KinList = readListBehindModal();

/** A signed-out browser keeps no note of which list sat behind Settings. */
export function forgetKinListBehindModal(): void {
  listBehindModal = "threads";
  try {
    window.sessionStorage.removeItem(BEHIND_MODAL_KEY);
  } catch {}
}
// The chat last open, for Chats on a wide window; null before one has been.
// With its host: every host uses the same org id, so a chat id means nothing on another one.
let lastKinChat: { readonly environmentId: string; readonly chatId: string } | null = null;

// Pages under a company that aren't a chat; anything else there is a chat id.
const KIN_NOT_CHAT = new Set([
  "tasks",
  "money",
  "clients",
  "docs",
  "numbers",
  "settings",
  "team",
  "memory",
  "work",
  "files",
  "lists",
  "scheduled",
  "waiting",
]);

/** The chat open at `pathname`, or null on any other page. */
const kinChatAt = (pathname: string) => {
  const parts = pathname.split("/");
  const page = parts[4];
  return parts[1] === "kin" && parts.length === 5 && page !== undefined && !KIN_NOT_CHAT.has(page)
    ? page
    : null;
};

/**
 * Which of the five destinations `pathname` is in: a chat, the list or Settings are Chats; a list,
 * a page of its own off the dock, is none of them.
 */
export function kinDestinationAt(pathname: string): KinDestination | null {
  if (kinListAt(pathname) !== "kin") return null;
  const [, , , , page, space] = pathname.split("/");
  if (page === "space") return kinPrimarySpace(space);
  if (
    page === "engine" ||
    page === "list" ||
    page === "lists" ||
    page === "scheduled" ||
    page === "waiting"
  )
    return null;
  if (page === "tasks" || page === "money" || page === "clients" || page === "files") return page;
  // An old Docs address is on its way to Files.
  if (page === "docs") return "files";
  return "chats";
}

/**
 * The list on screen at `pathname`. Settings and Usage open over the page they came from, so
 * they keep that page's list instead of swapping the thread list in behind them.
 */
export function kinListShownAt(pathname: string): KinList {
  if (KIN_WEB_ONLY) return "kin";
  return isAppModalPage(pathname) ? listBehindModal : kinListAt(pathname);
}

/** The way back into Kin: the Kin page last open, or Kin's home. */
export function kinReturnHref(): string {
  return lastKinHref ?? "/kin";
}

/**
 * T3's keys for coding threads and project files. Kin has neither, so over Kin they never reach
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
// connected environment can say whether Kin still runs.
const settledKinHostAtom = Atom.make((get): KinHost => {
  const host = get(kinHostAtom);
  if (host._tag === "host") {
    return host.connected && host.probe._tag !== "pending" ? host : { _tag: "searching" };
  }
  if (host._tag !== "none") return host;
  const anyConnected = [...get(environmentPresentations.presentationsAtom).values()].some(
    (presentation) => presentation.connection.phase === "connected",
  );
  return anyConnected ? host : { _tag: "searching" };
}).pipe(Atom.withLabel("kin:host-settled"));

/**
 * Remembers the last Kin page and chat, and always opens a fresh launch to Kin while a host runs it.
 * Only a launch at `/` is redirected; a deep link or a reload keeps its page.
 */
export function startKinListTracking(
  router: AnyRouter,
  registry: AtomRegistry.AtomRegistry,
): () => void {
  const record = () => {
    const { pathname, href } = router.state.location;
    if (isAppModalPage(pathname)) return;
    const list = kinListAt(pathname);
    if (list !== listBehindModal)
      try {
        window.sessionStorage.setItem(BEHIND_MODAL_KEY, list);
      } catch {}
    listBehindModal = list;
    if (pathname === "/") return;
    if (list === "kin") lastKinHref = href;
    const [, , environmentId] = pathname.split("/");
    const chatId = kinChatAt(pathname);
    if (environmentId !== undefined && chatId !== null) lastKinChat = { environmentId, chatId };
  };
  record();
  const stopRecording = router.subscribe("onResolved", record);

  let stopSettle = () => {};
  let cancelled = false;
  const whenSettled = (onSettled: (host: KinHost) => void) => {
    let settled = false;
    const unsubscribe = registry.subscribe(
      settledKinHostAtom,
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
    await router.navigate({ to: "/kin", replace: true });
    if (cancelled) return;
    // The saved host may have turned Kin off since; then the launch belongs on threads.
    whenSettled((host) => {
      if (!KIN_WEB_ONLY && host._tag === "none" && router.state.location.pathname === "/kin") {
        void router.navigate({ to: "/", replace: true });
      }
    });
  };
  if (router.state.location.pathname === "/") {
    if (hasSavedKinHost()) void openStartList();
    // A host first found during this launch still opens it to Kin.
    else
      whenSettled((host) => {
        if (host._tag === "host" && router.state.location.pathname === "/") {
          void router.navigate({ to: "/kin", replace: true });
        }
      });
  }

  const stopStrayLanding = startKinStrayThreadLanding(router, registry);

  return () => {
    cancelled = true;
    stopRecording();
    stopSettle();
    stopStrayLanding();
  };
}

/**
 * Opens the chat after or before the open one, in the order the list shows them and around its
 * ends; with none open, the first or the last.
 */
function stepKinChat(step: 1 | -1) {
  const rows = [...document.querySelectorAll<HTMLElement>("[data-kin-chat-row]")].filter(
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
const kinPageCovered = (router: AnyRouter) =>
  document.querySelector('[role="dialog"], [role="alertdialog"]') !== null ||
  new URLSearchParams(router.state.location.searchStr).has("settings");

/** Kin's shortcuts, and the coding ones turned to Kin's own use; all pass the key on while no host runs Kin. */
export function registerKinListCommands(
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
        registry.get(kinHostAtom)._tag === "host" &&
        kinListShownAt(router.state.location.pathname) === "kin",
      onKeyDown: (event) => {
        const command = resolveShortcutCommand(event, keybindings());
        if (command === null || !CODING_COMMANDS.has(command)) return false;
        event.preventDefault();
        if (event.repeat || kinPageCovered(router)) return;
        if (command === "thread.next") stepKinChat(1);
        else if (command === "thread.previous") stepKinChat(-1);
      },
    },
  );
  const stopDestinations = registerCommands(
    {},
    {
      // Over Kin, ⌘1..⌘9 (Ctrl elsewhere) jump to Chats, Files (if allowed), Waiting on you, and
      // the person's visible Spaces in their order, even while a narrow sidebar sheet is closed.
      capture: true,
      when: () => kinListShownAt(router.state.location.pathname) === "kin",
      onKeyDown: (event) => {
        const mod = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
        if (!mod || event.altKey || event.shiftKey || !/^Digit[1-9]$/.test(event.code))
          return false;
        const index = Number(event.code.slice(5)) - 1;
        const host = registry.get(kinHostAtom);
        const kept = kinHostKeptTarget(host);
        if (kept === null) return false;
        const places = registry.get(kinPlacesAtom(kept)).destinations;
        const engine = registry.get(kinEngineShownAtom(kept));
        const viewerId = kinMeIn(host, kept.orgId);
        const ordered = orderEngineSpaces(
          kinSpacePlaces(engine.spaces),
          getEngineNavPrefs(engineNavStorageKey(kept, viewerId)),
        );
        const targets: Array<() => void> = [
          () => void router.navigate({ to: "/kin/$environmentId/$orgId", params: kept }),
          ...(places.includes("files")
            ? [
                () =>
                  void router.navigate({
                    to: "/kin/$environmentId/$orgId/files",
                    params: kept,
                  }),
              ]
            : []),
          () => void router.navigate({ to: "/kin/$environmentId/$orgId/waiting", params: kept }),
          ...ordered.visible.map(
            (place) => () =>
              void router.navigate({
                to: "/kin/$environmentId/$orgId/engine/$space",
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
      "kin.switchList": (event) => {
        // Kin doesn't offer the coding threads, so the shortcut only leads back into Kin.
        if (registry.get(kinHostAtom)._tag !== "host") return false;
        if (kinListShownAt(router.state.location.pathname) === "kin") return false;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        void router.navigate({ href: kinReturnHref() });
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

const KIN_LIST_ATTENTION = {
  none: NO_KIN_LIST_ATTENTION,
  unread: { waiting: false, unread: true },
  waiting: { waiting: true, unread: false },
  both: { waiting: true, unread: true },
} as const satisfies Record<string, KinListAttention>;

// One shared object per state, so the mark re-renders only when its dot can change.
function stableAttention(attention: KinListAttention): KinListAttention {
  if (attention.waiting)
    return attention.unread ? KIN_LIST_ATTENTION.both : KIN_LIST_ATTENTION.waiting;
  return attention.unread ? KIN_LIST_ATTENTION.unread : KIN_LIST_ATTENTION.none;
}

/** The Kin inbox's unread and waiting state, read from the inbox stream the chat list uses. */
export const kinInboxAttentionAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): KinListAttention => {
    const result = get(kinClient.inbox({ environmentId, input: {} }));
    return result._tag === "Success"
      ? stableAttention(kinInboxAttention(result.value.value))
      : NO_KIN_LIST_ATTENTION;
  }).pipe(Atom.withLabel(`kin:inbox-attention:${environmentId}`)),
);

/** How many unread messages the Kin inbox holds, for the badge on Chats. */
export const kinInboxUnreadAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): number => {
    const result = get(kinClient.inbox({ environmentId, input: {} }));
    return result._tag === "Success" ? selectKinInboxView(result.value.value).unreadCount : 0;
  }).pipe(Atom.withLabel(`kin:inbox-unread:${environmentId}`)),
);

/** How many items are waiting on the viewer in the Kin inbox, for the Waiting on you badge. */
export const kinInboxWaitingCountAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): number => {
    const result = get(kinClient.inbox({ environmentId, input: {} }));
    return result._tag === "Success" ? selectKinInboxView(result.value.value).waiting.length : 0;
  }).pipe(Atom.withLabel(`kin:inbox-waiting-count:${environmentId}`)),
);

export const noAttentionAtom = Atom.make(NO_KIN_LIST_ATTENTION).pipe(
  Atom.withLabel("kin:no-attention"),
);

/** Where a destination opens; the nav, the command palette and the digits all go through it. */
export function kinDestinationLink(
  destination: KinDestination,
  target: KinWorkTarget,
  narrow = false,
  /** Where the person is: Chats pressed in a chat goes to the Chats home, as a tab pressed twice. */
  from: string | null = null,
  /** The Space it opens as (`kinPlaceSpace`), null for its own page. */
  space: string | null = null,
) {
  if (space !== null) return { to: KIN_SPACE_PATH, params: { ...target, space } } as const;
  if (destination !== "chats") return { to: KIN_PLACE_PATH[destination], params: target } as const;
  // A wide window shows the list beside the chat, so from elsewhere Chats comes back to the chat
  // you left.
  const chatId =
    narrow ||
    (from !== null && kinChatAt(from) !== null) ||
    lastKinChat?.environmentId !== target.environmentId
      ? null
      : lastKinChat.chatId;
  return chatId === null
    ? ({ to: "/kin" } as const)
    : ({ to: "/kin/$environmentId/$orgId/$chatId", params: { ...target, chatId } } as const);
}
