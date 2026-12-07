/**
 * A teammate's Chats or Tasks while the app is not in the cache yet (a first visit, or after an
 * update): a live read over a tiny RPC client, laid over the page. It fetches the app quietly; a
 * tap starts the app and replays there. With the app cached, the app starts as it always did.
 */
import { openKinFirstRpc, type KinFirstRpc } from "./kinFirstRpc";
import { renderKinFirstChats, type KinFirstChatsData } from "./kinFirstChats";
import { renderKinFirstTasks, type KinFirstTasksData } from "./kinFirstTasks";
import { KIN_FIRST_CSS, kinFirstIcon } from "./kinFirstStyle";

const TEAMMATE_KEY = "t3code:kin:teammate";
const SETTINGS_KEY = "t3code:client-settings:v1";
// Waiting longer than this for the first read means the app is no slower to start.
const FIRST_READ_TIMEOUT_MS = 15_000;
// The overlay never outlives the app's start by more than this.
const TAKEOVER_CAP_MS = 30_000;

type Route =
  | { readonly kind: "chats" }
  | { readonly kind: "tasks"; readonly environmentId: string; readonly orgId: string };

function englishSettings(): boolean {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    const language =
      raw === null ? undefined : (JSON.parse(raw) as { language?: unknown }).language;
    if (language !== undefined && language !== "en" && language !== "system") return false;
  } catch {
    return false;
  }
  return /^en(?:-|$)/i.test(navigator.languages?.[0] ?? navigator.language ?? "en");
}

function firstScreenRoute(): Route | null {
  if ((window as { desktopBridge?: unknown }).desktopBridge !== undefined) return null;
  try {
    if (window.localStorage.getItem(TEAMMATE_KEY) !== "1") return null;
  } catch {
    return null;
  }
  if (window.location.search !== "" || window.location.hash !== "") return null;
  if (!englishSettings()) return null;
  const path = window.location.pathname.replace(/\/+$/, "");
  if (path === "/kin") return { kind: "chats" };
  const tasks = /^\/kin\/([^/]+)\/([^/]+)\/tasks$/.exec(path);
  if (tasks !== null)
    return {
      kind: "tasks",
      environmentId: decodeURIComponent(tasks[1]!),
      orgId: decodeURIComponent(tasks[2]!),
    };
  return null;
}

/** What the app does once it is up: click the control the person tapped, or replay a key. */
type Replay =
  | { readonly _tag: "none" }
  | { readonly _tag: "click"; readonly label: string }
  | { readonly _tag: "key"; readonly init: KeyboardEventInit };

function replayInApp(replay: Replay) {
  if (replay._tag === "none") return;
  if (replay._tag === "key") {
    // The app's shortcuts listen once mounted; give its effects a frame.
    setTimeout(() => document.dispatchEvent(new KeyboardEvent("keydown", replay.init)), 300);
    return;
  }
  const started = performance.now();
  const attempt = () => {
    if (performance.now() - started > 60_000) return;
    const target = Array.from(
      document.querySelectorAll<HTMLElement>("#root [aria-label], #root button, #root [role=tab]"),
    ).find((element) => {
      const name = element.getAttribute("aria-label") ?? element.textContent?.trim() ?? "";
      // A counted control is labelled "Team, 28".
      const named = name === replay.label || name.startsWith(`${replay.label}, `);
      return named && element.getBoundingClientRect().width > 0;
    });
    if (target === undefined) return void setTimeout(attempt, 100);
    target.click();
  };
  attempt();
}

const appIsUp = (root: HTMLElement) =>
  Array.from(root.children).some((child) => child.id !== "boot-shell");

const appFiles = () =>
  document.querySelector<HTMLMetaElement>('meta[name="kin-app-files"]')?.content.split(" ") ?? [];

/** Whether the app's main file is in this browser's cache already (a return visit). */
async function appCached(): Promise<boolean> {
  const [main] = appFiles();
  if (main === undefined || main === "") return false;
  try {
    const response = await fetch(`/${main}`, { cache: "only-if-cached", mode: "same-origin" });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Fetches the app's files (named by vite.config's kin:app-files) into the cache at the lowest
 * priority, without running them. Skipped when the browser asks to save data.
 */
function prefetchApp() {
  const saveData = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
  if (saveData === true) return;
  for (const file of appFiles()) {
    if (file === "") continue;
    const link = document.createElement("link");
    link.rel = "prefetch";
    link.href = `/${file}`;
    link.as = file.endsWith(".css") ? "style" : "script";
    document.head.append(link);
  }
}

/**
 * Starts the first screen when this page is a teammate's Chats or Tasks and the app is not cached;
 * null otherwise. Resolves when the app should load; the overlay stays until the app is up.
 */
export function startKinFirstScreen(): Promise<void> | null {
  const route = firstScreenRoute();
  if (route === null) return null;
  const root = document.getElementById("root");
  if (root === null) return null;
  return appCached().then((cached) => (cached ? undefined : showFirstScreen(route, root)));
}

function showFirstScreen(route: Route, root: HTMLElement): Promise<void> {
  return new Promise<void>((resolve) => {
    let leaving = false;
    let rpc: KinFirstRpc | null = null;
    const style = document.createElement("style");
    style.textContent = KIN_FIRST_CSS;
    document.head.append(style);
    const lite = document.createElement("div");
    lite.className = "kf";
    const finish = () => {
      if (!lite.isConnected) return;
      lite.remove();
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
      rpc?.close();
    };
    /** Takes the overlay away once `ready`, or after the cap. */
    const whenApp = (ready: () => boolean, then: () => void = () => {}) => {
      const since = performance.now();
      const tick = () => {
        if (!lite.isConnected) return;
        if (!ready() && performance.now() - since < TAKEOVER_CAP_MS)
          return void setTimeout(tick, 100);
        finish();
        then();
      };
      tick();
    };
    const handOff = (replay: Replay = { _tag: "none" }, href?: string) => {
      if (leaving) return;
      leaving = true;
      if (href !== undefined && href !== window.location.pathname + window.location.search)
        window.history.pushState(null, "", href);
      lite.classList.add("kf-leaving");
      resolve();
      whenApp(
        () => appIsUp(root),
        () => replayInApp(replay),
      );
    };
    const timer = setTimeout(() => handOff(), FIRST_READ_TIMEOUT_MS);
    lite.addEventListener("click", (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>(
        "a[href], [data-kf-replay]",
      );
      if (target === null) return;
      event.preventDefault();
      target.classList.add("kf-pressed");
      const href = target.getAttribute("href") ?? undefined;
      const label = target.dataset.kfReplay;
      handOff(label === undefined ? { _tag: "none" } : { _tag: "click", label }, href);
    });
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey || event.altKey) && event.key !== "/") return;
      event.preventDefault();
      handOff({
        _tag: "key",
        init: {
          key: event.key,
          code: event.code,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          bubbles: true,
          cancelable: true,
        },
      });
    };
    window.addEventListener("keydown", onKey, true);
    // The splash stays in #root, hidden, so a failed start still shows the boot error page. The
    // overlay sits outside #root: the app's first render empties it.
    const splash = document.getElementById("boot-shell");
    if (splash !== null) splash.style.display = "none";
    document.body.append(lite);
    const title = route.kind === "chats" ? "Chats" : "Tasks";
    lite.innerHTML = `<header class="kf-head"><button class="kf-icon" aria-label="Toggle Sidebar" data-kf-replay="Toggle Sidebar">${kinFirstIcon("panel")}</button><h1>${title}</h1><span class="kf-grow"></span></header><main class="kf-body" aria-busy="true"></main>`;
    const body = lite.querySelector<HTMLElement>(".kf-body")!;
    const head = lite.querySelector<HTMLElement>(".kf-head")!;
    const fail = () => handOff();
    const drawn = new MutationObserver(() => {
      if (body.hasAttribute("aria-busy")) return;
      drawn.disconnect();
      clearTimeout(timer);
      prefetchApp();
    });
    drawn.observe(body, { attributes: true, attributeFilter: ["aria-busy"] });
    const environment = fetch("/.well-known/t3/environment", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
      .then((descriptor: { environmentId: string }) => descriptor.environmentId);
    openKinFirstRpc(fail)
      .then(async (opened) => {
        rpc = opened;
        if (!lite.isConnected) return opened.close();
        if (route.kind === "chats") {
          const data: KinFirstChatsData = { environmentId: await environment, rpc: opened };
          renderKinFirstChats(data, head, body, fail);
        } else {
          const data: KinFirstTasksData = {
            environmentId: route.environmentId,
            orgId: route.orgId,
            rpc: opened,
          };
          renderKinFirstTasks(data, head, body, fail);
        }
      })
      .catch(fail);
  });
}
