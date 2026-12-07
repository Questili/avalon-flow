import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

/** Code a first screen loads on its first tap, by what that tap opens. */
type KinNextCode = "task" | "chat" | "settings" | "newChat" | "newTask";

const loaders: Record<KinNextCode, () => Promise<unknown>> = {
  task: () => import("./KinWorkItemSheet"),
  // The chat screen's own modules; the router fetches its small route file on the press, as always.
  chat: () => Promise.all([import("./KinChatView"), import("./KinSidePanel")]),
  settings: () => import("./KinSettingsView"),
  newChat: () => import("./KinLeadDialog"),
  newTask: () => import("./KinWorkNewDialog"),
};

// Most likely first, from each first screen.
const NEXT: Record<"chats" | "tasks", ReadonlyArray<KinNextCode>> = {
  chats: ["chat", "task", "settings", "newChat"],
  tasks: ["task", "chat", "newTask", "settings"],
};

const loading = new Map<KinNextCode, Promise<unknown>>();
let started = false;

function loadKinNextCode(code: KinNextCode): Promise<unknown> {
  const known = loading.get(code);
  if (known !== undefined) return known;
  const load = loaders[code]().catch(() => {
    // A failed fetch is retried by the tap itself, which shows the reload guard if it fails again.
    loading.delete(code);
  });
  loading.set(code, load);
  return load;
}

const openingTitles = new Map<string, string>();

/**
 * A task row pressed or clicked: its code starts loading at once, and its title is kept for the
 * frame that shows while that code arrives.
 */
export function pressKinTask(key: string, title: string) {
  openingTitles.set(key, title);
  void loadKinNextCode("task");
}

/** The title of the row that opened this task, if one did. */
export const kinOpeningTitle = (key: string): string | null => openingTitles.get(key) ?? null;

const saveData = () =>
  (navigator as Navigator & { readonly connection?: { readonly saveData?: boolean } }).connection
    ?.saveData === true;

// Safari has no idle callback: a second after the list draws stands in for it.
const whenIdle = (run: () => void) =>
  typeof requestIdleCallback === "function"
    ? void requestIdleCallback(run, { timeout: 3_000 })
    : void scheduleKinBounded({ delayMs: 1_000, maxRuns: 1 }, run);

// The screen whose own list has to draw first: Chats at `/kin`, Tasks at its place.
const screenAt = (pathname: string): "chats" | "tasks" | null =>
  pathname === "/kin" || pathname === "/kin/"
    ? "chats"
    : /^\/kin\/[^/]+\/[^/]+\/tasks\/?$/.test(pathname)
      ? "tasks"
      : null;

/**
 * Once a first screen's own list has drawn and the page is idle, loads the code its likely taps
 * open, one at a time so none competes with the next, and not at all when the browser asks to save
 * data. A list drawn elsewhere (Chats kept beside Tasks, say) doesn't count.
 */
export function useKinNextCode(list: "chats" | "tasks", drawn: boolean) {
  const router = useRouter();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- network work after the list's first paint, once per page
  useEffect(() => {
    if (!drawn || started || saveData()) return;
    if (screenAt(router.state.location.pathname) !== list) return;
    started = true;
    whenIdle(() => {
      void NEXT[list].reduce<Promise<unknown>>(
        (previous, code) => previous.then(() => loadKinNextCode(code)),
        Promise.resolve(),
      );
    });
  }, [drawn, list, router]);
}
