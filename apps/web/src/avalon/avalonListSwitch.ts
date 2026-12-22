import { avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  avalonInboxAttention,
  NO_AVALON_LIST_ATTENTION,
  type AvalonList,
  type AvalonListAttention,
} from "@t3tools/client-runtime/avalon/avalonListSwitch";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { selectAvalonInboxView } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  avalonPlaceSpace,
  avalonSpaceDestinations,
  avalonPrimarySpace,
  type AvalonDestination,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { avalonSeesClients } from "@t3tools/client-runtime/avalon/avalonSeesClients";
import {
  THREAD_JUMP_KEYBINDING_COMMANDS,
  type EnvironmentId,
  type KeybindingCommand,
} from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import type { AnyRouter } from "@tanstack/react-router";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import { isAppModalPage } from "../components/sidebar/mainAppLocation";
import { connectionAtomRuntime } from "../connection/runtime";
import { resolveShortcutCommand } from "../keybindings";
import { registerCommands } from "../shortcuts/dispatcher";
import { environmentPresentations } from "../state/presentation";
import { primaryServerKeybindingsAtom } from "../state/server";

import { avalonClient } from "./avalonClient";
import { AVALON_PLACE_PATH, AVALON_SPACE_PATH } from "./avalonPlacePaths";
import type { AvalonWorkTarget } from "./useAvalonWork";
import { hasSavedAvalonHost, avalonHostAtom, avalonHostKeptTarget } from "./useAvalonHost";
import { avalonOwnerLevelHereAtom, avalonPlacesAtom } from "./avalonPlacesAtom";
import { startAvalonStrayThreadLanding } from "./avalonStrayThread";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";

export function avalonListAt(pathname: string): AvalonList {
  return pathname === "/avalon" || pathname.startsWith("/avalon/") ? "avalon" : "threads";
}

let lastAvalonHref: string | null = null;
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
// The chat last open, for Chats on a wide window; null before one has been.
// With its host: every host uses the same org id, so a chat id means nothing on another one.
let lastAvalonChat: { readonly environmentId: string; readonly chatId: string } | null = null;

// Pages under a company that aren't a chat; anything else there is a chat id.
const AVALON_NOT_CHAT = new Set([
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
const avalonChatAt = (pathname: string) => {
  const parts = pathname.split("/");
  const page = parts[4];
  return parts[1] === "avalon" &&
    parts.length === 5 &&
    page !== undefined &&
    !AVALON_NOT_CHAT.has(page)
    ? page
    : null;
};

/**
 * Which of the five destinations `pathname` is in: a chat, the list or Settings are Chats; a list,
 * a page of its own off the dock, is none of them.
 */
export function avalonDestinationAt(pathname: string): AvalonDestination | null {
  if (avalonListAt(pathname) !== "avalon") return null;
  const [, , , , page, space] = pathname.split("/");
  if (page === "space") return avalonPrimarySpace(space);
  if (page === "list" || page === "lists" || page === "scheduled" || page === "waiting")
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
const settledAvalonHostAtom = Atom.make((get): AvalonHost => {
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
 * Remembers the last Avalon page and chat, and always opens a fresh launch to Avalon while a host runs it.
 * Only a launch at `/` is redirected; a deep link or a reload keeps its page.
 */
export function startAvalonListTracking(
  router: AnyRouter,
  registry: AtomRegistry.AtomRegistry,
): () => void {
  const record = () => {
    const { pathname, href } = router.state.location;
    if (isAppModalPage(pathname)) return;
    const list = avalonListAt(pathname);
    if (list !== listBehindModal)
      try {
        window.sessionStorage.setItem(BEHIND_MODAL_KEY, list);
      } catch {}
    listBehindModal = list;
    if (pathname === "/") return;
    if (list === "avalon") lastAvalonHref = href;
    const [, , environmentId] = pathname.split("/");
    const chatId = avalonChatAt(pathname);
    if (environmentId !== undefined && chatId !== null) lastAvalonChat = { environmentId, chatId };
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
  if (router.state.location.pathname === "/") {
    if (hasSavedAvalonHost()) void openStartList();
    // A host first found during this launch still opens it to Avalon.
    else
      whenSettled((host) => {
        if (host._tag === "host" && router.state.location.pathname === "/") {
          void router.navigate({ to: "/avalon", replace: true });
        }
      });
  }

  const stopStrayLanding = startAvalonStrayThreadLanding(router, registry);

  return () => {
    cancelled = true;
    stopRecording();
    stopSettle();
    stopStrayLanding();
  };
}

/** A blank new task on Tasks, for whoever has Tasks and may add one. */
function openAvalonNewTask(router: AnyRouter, registry: AtomRegistry.AtomRegistry) {
  const target = avalonHostKeptTarget(registry.get(avalonHostAtom));
  if (target === null) return;
  if (!registry.get(avalonClient.workCreate.permissionAtom(target.environmentId))) return;
  if (!registry.get(avalonPlacesAtom(target)).destinations.includes("tasks")) return;
  void router.navigate({ to: AVALON_PLACE_PATH.tasks, params: target, search: { open: "new" } });
}

/**
 * Opens the chat after or before the open one, in the order the list shows them and around its
 * ends; with none open, the first or the last. Goes by the rows on screen, as the digits go by
 * the nav's links, so a folded group is skipped and an opened one is walked.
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

// The places' order on the phone's dock and in the palette, which the digits follow.
const AVALON_DESTINATION_ORDER: ReadonlyArray<string> = [
  "chats",
  "tasks",
  "money",
  "clients",
  "files",
] satisfies ReadonlyArray<AvalonDestination>;

/**
 * Whether a form or Settings is open over the page: New and the chat steps would leave it from
 * behind, past the form's own discard prompt.
 */
const avalonPageCovered = (router: AnyRouter) =>
  document.querySelector('[role="dialog"], [role="alertdialog"]') !== null ||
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
        if (command === "chat.new") openAvalonNewTask(router, registry);
        else if (command === "thread.next") stepAvalonChat(1);
        else if (command === "thread.previous") stepAvalonChat(-1);
      },
    },
  );
  const stopDestinations = registerCommands(
    {},
    {
      // Over Avalon, ⌘1 to ⌘5 (Ctrl elsewhere) open the destinations in the phone's and palette's
      // order, wherever the sidebar draws them (Files sits above the Spaces there).
      // Over threads the digits stay T3's thread jumps; capture runs ahead of the hidden thread list's.
      capture: true,
      when: () => avalonListShownAt(router.state.location.pathname) === "avalon",
      onKeyDown: (event) => {
        const mod = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
        if (!mod || event.altKey || event.shiftKey || !/^Digit[1-5]$/.test(event.code))
          return false;
        const shown = [
          ...document.querySelectorAll<HTMLElement>("[data-avalon-destination]"),
        ].filter((element) => element.offsetParent !== null);
        const index = Number(event.code.slice(5)) - 1;
        const kept = avalonHostKeptTarget(registry.get(avalonHostAtom));
        const linkFor = (destination: string) =>
          shown.find((element) => element.dataset.avalonDestination === destination);
        const shortcut = (target: AvalonWorkTarget | null) => {
          if (target === null) {
            const link = AVALON_DESTINATION_ORDER.map(linkFor).filter((row) => row !== undefined)[
              index
            ];
            return link ? () => link.click() : null;
          }
          const places = registry.get(avalonPlacesAtom(target)).destinations;
          const read = registry.get(
            avalonClient.spacesList({
              environmentId: target.environmentId,
              input: { orgId: target.orgId },
            }),
          );
          const directory = AsyncResult.getOrElse(read, () => null);
          const seesClients =
            registry.get(avalonOwnerLevelHereAtom(target.environmentId)) ||
            avalonSeesClients(
              registry.get(avalonAccessMeAtom(connectionAtomRuntime, target.environmentId)),
            );
          const destination = avalonSpaceDestinations(places, directory, seesClients)[index];
          if (!destination) return null;
          // A folded Space keeps its digit even when its link isn't mounted.
          const link = linkFor(destination);
          if (link) return () => link.click();
          const opens = avalonPlaceSpace(directory?.spaces ?? [], destination, seesClients);
          return () =>
            void router.navigate(
              avalonDestinationLink(destination, target, true, null, opens?.space ?? null),
            );
        };
        const go = shortcut(kept);
        if (go === null) return false;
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

/** How many unread messages the Avalon inbox holds, for the badge on Chats. */
export const avalonInboxUnreadAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): number => {
    const result = get(avalonClient.inbox({ environmentId, input: {} }));
    return result._tag === "Success" ? selectAvalonInboxView(result.value.value).unreadCount : 0;
  }).pipe(Atom.withLabel(`avalon:inbox-unread:${environmentId}`)),
);

/** How many items are waiting on the viewer in the Avalon inbox, for the Waiting on you badge. */
export const avalonInboxWaitingCountAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): number => {
    const result = get(avalonClient.inbox({ environmentId, input: {} }));
    return result._tag === "Success" ? selectAvalonInboxView(result.value.value).waiting.length : 0;
  }).pipe(Atom.withLabel(`avalon:inbox-waiting-count:${environmentId}`)),
);

export const noAttentionAtom = Atom.make(NO_AVALON_LIST_ATTENTION).pipe(
  Atom.withLabel("avalon:no-attention"),
);

/** Where a destination opens; the nav, the command palette and the digits all go through it. */
export function avalonDestinationLink(
  destination: AvalonDestination,
  target: AvalonWorkTarget,
  narrow = false,
  /** Where the person is: Chats pressed in a chat goes to the Chats home, as a tab pressed twice. */
  from: string | null = null,
  /** The Space it opens as (`avalonPlaceSpace`), null for its own page. */
  space: string | null = null,
) {
  if (space !== null) return { to: AVALON_SPACE_PATH, params: { ...target, space } } as const;
  if (destination !== "chats")
    return { to: AVALON_PLACE_PATH[destination], params: target } as const;
  // A wide window shows the list beside the chat, so from elsewhere Chats comes back to the chat
  // you left.
  const chatId =
    narrow ||
    (from !== null && avalonChatAt(from) !== null) ||
    lastAvalonChat?.environmentId !== target.environmentId
      ? null
      : lastAvalonChat.chatId;
  return chatId === null
    ? ({ to: "/avalon" } as const)
    : ({ to: "/avalon/$environmentId/$orgId/$chatId", params: { ...target, chatId } } as const);
}
