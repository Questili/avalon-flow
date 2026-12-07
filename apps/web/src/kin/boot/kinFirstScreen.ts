/**
 * A teammate's first screen before the app: Chats or Tasks, drawn from a live read over a tiny
 * RPC client with no React, Effect or contracts. Any tap or shortcut hands the page to the app,
 * which then opens what was tapped. Anything unexpected hands over at once, so the worst case is
 * the app's own start.
 */
import { openKinFirstRpc, type KinFirstRpc } from "./kinFirstRpc";
import { renderKinFirstChats, type KinFirstChatsData } from "./kinFirstChats";
import { renderKinFirstTasks, type KinFirstTasksData } from "./kinFirstTasks";
import { KIN_FIRST_CSS, kinFirstIcon } from "./kinFirstStyle";

const TEAMMATE_KEY = "t3code:kin:teammate";
const SETTINGS_KEY = "t3code:client-settings:v1";
// Waiting longer than this for the first read means the app is no slower to start.
const FIRST_READ_TIMEOUT_MS = 15_000;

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

function replayInApp(replay: Replay, root: HTMLElement, lite: HTMLElement) {
  if (replay._tag === "none") return;
  const started = performance.now();
  const attempt = () => {
    if (performance.now() - started > 60_000) return;
    if (root.contains(lite)) return void setTimeout(attempt, 100);
    if (replay._tag === "key") {
      // The app's shortcuts listen once mounted; give its effects a frame.
      setTimeout(() => document.dispatchEvent(new KeyboardEvent("keydown", replay.init)), 300);
      return;
    }
    const target = Array.from(
      document.querySelectorAll<HTMLElement>("[aria-label], button, [role=tab]"),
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

/**
 * Once the list is drawn, fetches the app's files (named by vite.config's kin:app-files) into the
 * cache at the lowest priority, without running them, so a tap starts the app from the cache.
 * Skipped when the browser asks to save data; a tap then fetches them itself.
 */
function prefetchApp(body: HTMLElement) {
  const files = document.querySelector<HTMLMetaElement>('meta[name="kin-app-files"]')?.content;
  const saveData = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
  if (files === undefined || files === "" || saveData === true) return;
  const start = () => {
    for (const file of files.split(" ")) {
      const link = document.createElement("link");
      link.rel = "prefetch";
      link.href = `/${file}`;
      if (file.endsWith(".css")) link.as = "style";
      else link.as = "script";
      document.head.append(link);
    }
  };
  const watch = new MutationObserver(() => {
    if (body.hasAttribute("aria-busy")) return;
    watch.disconnect();
    start();
  });
  watch.observe(body, { attributes: true, attributeFilter: ["aria-busy"] });
}

export interface KinFirstScreenData {
  readonly environmentId: string;
  readonly rpc: KinFirstRpc;
}

/**
 * Starts the first screen when this page is a teammate's Chats or Tasks; null otherwise. Resolves
 * when the app should load, with the address already moved to where the tap goes.
 */
export function startKinFirstScreen(): Promise<void> | null {
  const route = firstScreenRoute();
  const root = document.getElementById("root");
  if (route === null || root === null) return null;
  return new Promise<void>((resolve) => {
    let done = false;
    let rpc: KinFirstRpc | null = null;
    const style = document.createElement("style");
    style.textContent = KIN_FIRST_CSS;
    document.head.append(style);
    const lite = document.createElement("div");
    lite.className = "kf";
    const handOff = (replay: Replay = { _tag: "none" }, href?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      rpc?.close();
      if (href !== undefined && href !== window.location.pathname)
        window.history.pushState(null, "", href);
      lite.classList.add("kf-leaving");
      replayInApp(replay, root, lite);
      resolve();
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
      window.removeEventListener("keydown", onKey, true);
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
    // The splash stays in the page, hidden, so a failed start still shows the boot error page.
    const splash = document.getElementById("boot-shell");
    if (splash !== null) splash.style.display = "none";
    root.replaceChildren(...(splash === null ? [] : [splash]), lite);
    const title = route.kind === "chats" ? "Chats" : "Tasks";
    lite.innerHTML = `<header class="kf-head"><button class="kf-icon" aria-label="Toggle Sidebar" data-kf-replay="Toggle Sidebar">${kinFirstIcon("panel")}</button><h1>${title}</h1><span class="kf-grow"></span></header><main class="kf-body" aria-busy="true"></main>`;
    const body = lite.querySelector<HTMLElement>(".kf-body")!;
    const head = lite.querySelector<HTMLElement>(".kf-head")!;
    const fail = () => handOff();
    prefetchApp(body);
    const environment = fetch("/.well-known/t3/environment", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
      .then((descriptor: { environmentId: string }) => descriptor.environmentId);
    openKinFirstRpc(fail)
      .then(async (opened) => {
        rpc = opened;
        if (done) return opened.close();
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
