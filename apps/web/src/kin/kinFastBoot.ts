import "./kinFast.css";
import {
  chunkLoadState,
  isChunkLoadError,
  reloadOnceForChunkLoadError,
} from "../lib/chunkReloadGuard";
import { showBootError } from "../lib/bootError";

interface FastChatRow {
  readonly chatId: string;
  readonly orgId: string;
  readonly title: string;
  readonly isAgent: boolean;
  readonly initials: string;
  readonly author: string | null;
  readonly preview: string;
  readonly sentAtMs: number | null;
  readonly unread: number;
  readonly needsYou: boolean;
  readonly muted: boolean;
  readonly pinned: boolean;
  readonly company: boolean;
  readonly teamRoom: boolean;
  readonly retired: boolean;
  readonly href: string;
}

interface FastWaitingRow {
  readonly waitingId: string;
  readonly chatId: string;
  readonly orgId: string;
  readonly title: string;
  readonly summary: string;
  readonly href: string | null;
}

interface FastTaskRow {
  readonly key: string;
  readonly title: string;
  readonly state: string;
  readonly due: string | null;
  readonly dueMs: number | null;
  readonly dueLabel: string | null;
  readonly late: boolean;
  readonly urgent: boolean;
  readonly holderId: string | null;
  readonly holderName: string;
  readonly holderInitials: string;
  readonly holderIsMe: boolean;
  readonly holderIsAgent: boolean;
  readonly projectKey: string | null;
  readonly projectName: string | null;
  readonly clientName: string | null;
  readonly moveGroup: "needsYou" | "waiting" | "comingUp" | "noDate" | "rest";
  readonly inMine: boolean;
  readonly createdMs: number;
}

interface FastNav {
  readonly destinations: ReadonlyArray<{
    readonly id: "chats" | "tasks" | "money" | "clients" | "docs";
    readonly label: string;
    readonly href: string;
    readonly badge: number;
  }>;
}

interface FastChatsBoot {
  readonly kind: "chats";
  readonly environmentId: string;
  readonly orgId: string;
  readonly mePersonId: string;
  readonly isTeammate: boolean;
  readonly nowMs: number;
  readonly nav: FastNav;
  readonly waiting: ReadonlyArray<FastWaitingRow>;
  readonly up: ReadonlyArray<FastChatRow>;
  readonly settled: ReadonlyArray<FastChatRow>;
  readonly retired: ReadonlyArray<FastChatRow>;
  readonly todayTasks: ReadonlyArray<FastTaskRow>;
}

interface FastTasksBoot {
  readonly kind: "tasks";
  readonly environmentId: string;
  readonly orgId: string;
  readonly mePersonId: string;
  readonly isTeammate: boolean;
  readonly nowMs: number;
  readonly seq: number;
  readonly canEdit: boolean;
  readonly nav: FastNav;
  readonly counts: { readonly mine: number; readonly team: number };
  readonly tasks: ReadonlyArray<FastTaskRow>;
}

type FastBootPayload = FastChatsBoot | FastTasksBoot;
type TaskScope = "mine" | "team";
type TaskGroupBy = "me" | "project" | "person" | "due" | "status";

const SETTLED_KEY = "kin:chats:settled-open";
const GROUP_BY_KEY = "kin:tasks:groupBy";

const SVG_NS = "http://www.w3.org/2000/svg";

function icon(paths: ReadonlyArray<string>, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

const ICONS = {
  settings: () =>
    icon([
      "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z",
      "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    ]),
  plus: () => icon(["M5 12h14", "M12 5v14"]),
  search: () => icon(["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3"]),
  chevronRight: () => icon(["m9 18 6-6-6-6"], 14),
  chevronDown: () => icon(["m6 9 6 6 6-6"], 14),
  sidebar: () =>
    icon([
      "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5z",
      "M9 3v18",
    ]),
  circle: () => icon(["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z"], 15),
  checkCircle: () =>
    icon(["M22 11.08V12a10 10 0 1 1-5.93-9.14", "m9 11 3 3L22 4"], 15),
  filter: () => icon(["M22 3H2l8 9.46V19l4 2v-8.54L22 3z"], 14),
  close: () => icon(["M18 6 6 18", "m6 6 12 12"], 16),
};

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | null | undefined>,
  ...children: Array<Node | string | null | undefined | false>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (v === true) el.setAttribute(k, "");
      else el.setAttribute(k, v);
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return el;
}

function relativeTime(sentAtMs: number | null, nowMs: number): string {
  if (sentAtMs === null) return "";
  const diffMin = Math.max(0, Math.floor((nowMs - sentAtMs) / 60_000));
  if (diffMin < 1) return "now";
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(
    new Date(sentAtMs),
  );
}

function readBoolStorage(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {}
  return fallback;
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {}
}

function readGroupBy(): TaskGroupBy {
  try {
    const raw = window.localStorage.getItem(GROUP_BY_KEY);
    if (raw) {
      const parsed = raw.replace(/^"|"$/g, "");
      if (
        parsed === "me" ||
        parsed === "project" ||
        parsed === "person" ||
        parsed === "due" ||
        parsed === "status"
      ) {
        return parsed;
      }
    }
  } catch {}
  return "me";
}

export function startKinFastBoot(): Promise<void> {
  const dataEl = document.getElementById("kin-boot-data");
  const root = document.getElementById("root");
  if (!dataEl || !root) {
    return import("../main").then(({ startup }) => startup);
  }

  let data: FastBootPayload;
  try {
    data = JSON.parse(dataEl.textContent || "") as FastBootPayload;
  } catch {
    return import("../main").then(({ startup }) => startup);
  }

  let settledOpen = readBoolStorage(SETTLED_KEY, false);
  let taskScope: TaskScope = "mine";
  let filterOpen = false;
  let searchQuery = "";
  let groupBy: TaskGroupBy = readGroupBy();
  let drawerOpen = false;
  let handedOff = false;
  let socket: WebSocket | null = null;
  let refreshTimer: number | null = null;
  const completedKeys = new Set<string>();

  const closeSocket = () => {
    if (refreshTimer !== null) {
      window.clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    if (socket) {
      const s = socket;
      socket = null;
      try {
        s.close();
      } catch {}
    }
  };

  const wideQuery = window.matchMedia("(min-width: 768px)");
  const onViewportChange = () => render();
  wideQuery.addEventListener("change", onViewportChange);

  const handoffToFullApp = (targetUrl?: string) => {
    if (handedOff) return;
    handedOff = true;
    closeSocket();
    window.removeEventListener("popstate", onPopState);
    wideQuery.removeEventListener("change", onViewportChange);
    if (targetUrl && targetUrl !== `${window.location.pathname}${window.location.search}`) {
      window.history.pushState({}, "", targetUrl);
    }
    const pill = h("div", { class: "kf-loading-pill", role: "status" }, "Opening…");
    root.appendChild(pill);
    void import("../main")
      .then(({ startup }) => startup)
      .catch((error: unknown) => {
        if (isChunkLoadError(error) && reloadOnceForChunkLoadError()) {
          chunkLoadState.reloadScheduled = true;
          return;
        }
        if (!chunkLoadState.reloadScheduled) {
          if (!document.getElementById("boot-shell")) {
            root.replaceChildren(h("div", { id: "boot-shell" }));
          }
          showBootError(error);
        }
      });
  };

  const fetchFastView = async (view: "chats" | "tasks", orgId: string, pushUrl?: string) => {
    if (handedOff) return;
    if (pushUrl) window.history.pushState({}, "", pushUrl);
    try {
      const res = await fetch(
        `/api/kin/fast/boot?view=${encodeURIComponent(view)}&orgId=${encodeURIComponent(orgId)}`,
        { credentials: "same-origin" },
      );
      if (!res.ok) {
        handoffToFullApp();
        return;
      }
      data = (await res.json()) as FastBootPayload;
      drawerOpen = false;
      render();
      connectWs();
    } catch {
      handoffToFullApp();
    }
  };

  const connectWs = () => {
    if (handedOff) return;
    closeSocket();
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${proto}//${window.location.host}/api/kin/fast/ws?view=${encodeURIComponent(data.kind)}&orgId=${encodeURIComponent(data.orgId)}`;
    try {
      const ws = new WebSocket(wsUrl);
      socket = ws;
      ws.onmessage = (ev) => {
        if (handedOff) return;
        try {
          const msg = JSON.parse(String(ev.data)) as { type?: string };
          if (msg.type === "changed") {
            if (refreshTimer !== null) window.clearTimeout(refreshTimer);
            refreshTimer = window.setTimeout(() => {
              refreshTimer = null;
              void fetchFastView(data.kind, data.orgId);
            }, 150);
          }
        } catch {}
      };
    } catch {}
  };

  const onPopState = () => {
    if (handedOff) return;
    const p = window.location.pathname.replace(/\/+$/, "") || "/";
    if (p === "/kin" && !window.location.search) {
      void fetchFastView("chats", data.orgId);
      return;
    }
    const m = /^\/kin\/([^/]+)\/([^/]+)\/tasks$/.exec(p);
    if (m && !window.location.search) {
      void fetchFastView("tasks", decodeURIComponent(m[2]!));
      return;
    }
    handoffToFullApp();
  };
  window.addEventListener("popstate", onPopState);

  const renderNavLinks = (current: "chats" | "tasks") => {
    const nav = h("nav", { "aria-label": "Avalon Flow", class: "kf-nav-list" });
    for (const dest of data.nav.destinations) {
      const isCurrent = dest.id === current;
      const link = h(
        "a",
        {
          href: dest.href,
          class: "kf-nav-link",
          "aria-current": isCurrent ? "page" : undefined,
        },
        h("span", { style: "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;" }, dest.label),
        dest.badge > 0
          ? h(
              "span",
              { class: dest.id === "tasks" ? "kf-badge kf-badge-danger" : "kf-badge" },
              String(dest.badge),
            )
          : null,
      );
      link.addEventListener("click", (ev) => {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
        ev.preventDefault();
        if (dest.id === "chats") {
          void fetchFastView("chats", data.orgId, "/kin");
        } else if (dest.id === "tasks") {
          void fetchFastView("tasks", data.orgId, dest.href);
        } else {
          handoffToFullApp(dest.href);
        }
      });
      nav.appendChild(link);
    }
    return nav;
  };

  const renderChatRow = (row: FastChatRow, nowMs: number) => {
    const timeStr = relativeTime(row.sentAtMs, nowMs);
    const previewLine = row.author ? `${row.author}: ${row.preview}` : row.preview;
    const ariaParts = [
      `${row.title}${row.isAgent ? ", agent" : ""}.`,
      previewLine,
      timeStr,
      row.unread > 0 ? `${row.unread} unread.` : "",
    ]
      .filter(Boolean)
      .join(" ");

    const a = h(
      "a",
      { href: row.href, class: "kf-row", "aria-label": ariaParts },
      h("span", { class: "kf-avatar", "aria-hidden": "true" }, row.initials),
      h(
        "span",
        { class: "kf-row-body" },
        h(
          "span",
          { class: "kf-row-top" },
          h(
            "span",
            { class: row.unread > 0 ? "kf-row-title kf-row-title-unread" : "kf-row-title" },
            row.title,
          ),
          timeStr ? h("span", { class: "kf-time" }, timeStr) : null,
        ),
        h(
          "span",
          { class: "kf-row-sub" },
          h("span", { class: "kf-preview" }, previewLine || "No messages yet"),
          row.unread > 0 ? h("span", { class: "kf-badge" }, String(row.unread)) : null,
        ),
      ),
    );
    a.addEventListener("click", (ev) => {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      ev.preventDefault();
      handoffToFullApp(row.href);
    });
    return h("li", undefined, a);
  };

  const renderChatsList = (chatsData: FastChatsBoot) => {
    const container = h("div", { style: "display:flex;flex-direction:column;gap:4px;" });

    if (chatsData.waiting.length > 0) {
      const waitHead = h(
        "div",
        { class: "kf-group-head" },
        h("span", undefined, "Waiting on you"),
        h("span", { class: "kf-badge kf-badge-danger" }, String(chatsData.waiting.length)),
      );
      const waitList = h("ul", { class: "kf-list" });
      for (const w of chatsData.waiting) {
        const el = h(
          "button",
          { type: "button", class: "kf-row" },
          h("span", { class: "kf-row-body" }, h("span", { class: "kf-row-title" }, w.summary)),
        );
        el.addEventListener("click", () => handoffToFullApp(w.href ?? "/kin"));
        waitList.appendChild(h("li", undefined, el));
      }
      container.appendChild(waitHead);
      container.appendChild(waitList);
    }

    const upList = h("ul", { class: "kf-list" });
    for (const row of chatsData.up) {
      upList.appendChild(renderChatRow(row, chatsData.nowMs));
    }
    container.appendChild(upList);

    if (chatsData.settled.length > 0) {
      const foldWrap = h("div", { style: "display:flex;flex-direction:column;" });
      const foldBtn = h(
        "button",
        {
          type: "button",
          class: "kf-fold-btn",
          "aria-expanded": settledOpen ? "true" : "false",
        },
        settledOpen ? ICONS.chevronDown() : ICONS.chevronRight(),
        h("span", { style: "flex:1;text-align:left;" }, "Settled"),
        h("span", { class: "kf-time" }, String(chatsData.settled.length)),
      );
      foldBtn.addEventListener("click", () => {
        settledOpen = !settledOpen;
        writeStorage(SETTLED_KEY, settledOpen ? "true" : "false");
        render();
      });
      foldWrap.appendChild(foldBtn);
      if (settledOpen) {
        const settledList = h("ul", { class: "kf-list" });
        for (const row of chatsData.settled) {
          settledList.appendChild(renderChatRow(row, chatsData.nowMs));
        }
        foldWrap.appendChild(settledList);
      }
      container.appendChild(foldWrap);
    }

    return container;
  };

  const renderTaskRow = (task: FastTaskRow, orgId: string) => {
    const isDone = completedKeys.has(task.key);
    const checkBtn = h(
      "button",
      {
        type: "button",
        class: "kf-check",
        "aria-label": isDone ? `Reopen: ${task.title}` : `Mark done: ${task.title}`,
        "aria-pressed": isDone ? "true" : "false",
      },
      isDone ? ICONS.checkCircle() : ICONS.circle(),
    );
    checkBtn.addEventListener("click", () => {
      const nextDone = !completedKeys.has(task.key);
      if (nextDone) completedKeys.add(task.key);
      else completedKeys.delete(task.key);
      render();
      void fetch("/api/kin/fast/task-done", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orgId, key: task.key, done: nextDone }),
      });
    });

    const ariaLabel = [
      task.title,
      task.holderName,
      task.dueLabel ?? "",
      task.projectName ?? "",
    ]
      .filter(Boolean)
      .join(". ");

    const meta = h("div", { class: "kf-task-meta" });
    if (!task.holderIsMe) {
      meta.appendChild(
        h("span", { class: "kf-avatar kf-avatar-sm", "aria-hidden": "true" }, task.holderInitials),
      );
      meta.appendChild(h("span", undefined, task.holderName));
    }
    if (task.dueLabel) {
      if (!task.holderIsMe) meta.appendChild(h("span", { "aria-hidden": "true" }, "·"));
      meta.appendChild(h("span", { class: task.late ? "kf-late" : undefined }, task.dueLabel));
    }

    const openBtn = h(
      "button",
      { type: "button", class: "kf-task-btn", "aria-label": ariaLabel },
      h("span", { class: "kf-task-title" }, task.title),
      meta.childNodes.length > 0 ? meta : null,
    );
    openBtn.addEventListener("click", () => {
      const base = `/kin/${encodeURIComponent(data.environmentId)}/${encodeURIComponent(data.orgId)}/tasks`;
      handoffToFullApp(`${base}?task=${encodeURIComponent(task.key)}`);
    });

    return h(
      "li",
      { class: isDone ? "kf-task-row kf-done" : "kf-task-row" },
      checkBtn,
      openBtn,
    );
  };

  const renderTasksBody = (tasksData: FastTasksBoot) => {
    const wrap = h("div", { class: "kf-content-wrap" });

    // Filter by scope and search query
    const q = searchQuery.trim().toLowerCase();
    const visible = tasksData.tasks.filter((t) => {
      if (taskScope === "mine" && !t.inMine) return false;
      if (q.length > 0) {
        const hay = `${t.title} ${t.holderName} ${t.projectName ?? ""} ${t.clientName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (groupBy === "me") {
      const needsYou = visible.filter((t) => t.moveGroup === "needsYou");
      const waiting = visible.filter((t) => t.moveGroup === "waiting");
      const rest = visible.filter((t) => t.moveGroup === "rest");
      const comingUp = visible.filter((t) => t.moveGroup === "comingUp");
      const noDate = visible.filter((t) => t.moveGroup === "noDate");

      const appendGroup = (
        title: string,
        rows: ReadonlyArray<FastTaskRow>,
        empty?: { readonly title: string; readonly detail: string },
      ) => {
        if (rows.length === 0 && !empty) return;
        const sec = h("section", { class: "kf-group" });
        sec.appendChild(
          h(
            "div",
            { class: "kf-group-head" },
            h("span", undefined, title),
            h("span", { class: "kf-badge kf-badge-muted" }, String(rows.length)),
          ),
        );
        if (rows.length === 0 && empty) {
          sec.appendChild(
            h("div", { class: "kf-empty-note" }, h("strong", undefined, empty.title), empty.detail),
          );
        } else {
          const ul = h("ul", { class: "kf-list" });
          for (const t of rows) ul.appendChild(renderTaskRow(t, tasksData.orgId));
          sec.appendChild(ul);
        }
        wrap.appendChild(sec);
      };

      appendGroup("Waiting on you", needsYou, {
        title: "No tasks need you right now",
        detail: "Nothing late or due. Cards waiting on you are in Chats.",
      });
      appendGroup("Waiting on others", waiting);
      if (taskScope === "team") appendGroup("Rest of the team", rest);
      appendGroup("Coming up", comingUp);
      appendGroup("No date", noDate);
    } else {
      const buckets = new Map<string, Array<FastTaskRow>>();
      for (const t of visible) {
        const key =
          groupBy === "project"
            ? (t.projectName ?? "No project")
            : groupBy === "person"
              ? t.holderName
              : groupBy === "status"
                ? t.state
                : t.dueLabel ?? "No date";
        const arr = buckets.get(key) ?? [];
        arr.push(t);
        buckets.set(key, arr);
      }
      for (const [heading, rows] of buckets.entries()) {
        const sec = h("section", { class: "kf-group" });
        sec.appendChild(
          h(
            "div",
            { class: "kf-group-head" },
            h("span", undefined, heading),
            h("span", { class: "kf-badge kf-badge-muted" }, String(rows.length)),
          ),
        );
        const ul = h("ul", { class: "kf-list" });
        for (const t of rows) ul.appendChild(renderTaskRow(t, tasksData.orgId));
        sec.appendChild(ul);
        wrap.appendChild(sec);
      }
    }

    return wrap;
  };

  const renderSidebarContent = (current: "chats" | "tasks") => {
    const frag = document.createDocumentFragment();
    frag.appendChild(renderNavLinks(current));
    const middle = h("div", { class: "kf-scroll" });
    if (data.kind === "chats") {
      middle.appendChild(renderChatsList(data));
    }
    frag.appendChild(middle);

    const foot = h("div", { class: "kf-sidebar-foot" });
    const settingsBtn = h("button", { type: "button", class: "kf-btn" }, ICONS.settings(), "Settings");
    settingsBtn.addEventListener("click", () => handoffToFullApp("/kin?settings=general"));
    foot.appendChild(settingsBtn);

    if (!data.isTeammate) {
      const threadsBtn = h("button", { type: "button", class: "kf-btn" }, "Threads");
      threadsBtn.addEventListener("click", () => handoffToFullApp("/"));
      foot.appendChild(threadsBtn);
    }
    frag.appendChild(foot);
    return frag;
  };

  const render = () => {
    if (handedOff) return;
    const isWide = wideQuery.matches;
    const shell = h("div", { class: "kf-shell" });

    // Desktop sidebar (mounted only on wide viewports to avoid hidden duplicate DOM on phones)
    if (isWide) {
      const sidebar = h("aside", { class: "kf-sidebar", "aria-label": "Avalon Flow sidebar" });
      sidebar.appendChild(renderSidebarContent(data.kind));
      shell.appendChild(sidebar);
    }

    // Main column
    const main = h("main", { class: "kf-main" });

    if (data.kind === "chats") {
      const chatsData = data;
      const header = h("header", { class: "kf-header" }, h("h1", undefined, "Chats"));
      const spacer = h("div", { class: "kf-spacer" });

      const settingsBtn = h(
        "button",
        { type: "button", class: "kf-btn kf-btn-icon", "aria-label": "Settings" },
        ICONS.settings(),
      );
      settingsBtn.addEventListener("click", () => handoffToFullApp("/kin?settings=general"));

      const newBtn = h(
        "button",
        {
          type: "button",
          class: "kf-btn kf-btn-icon",
          "aria-label": "New chat, group, agent or teammate",
        },
        ICONS.plus(),
      );
      newBtn.addEventListener("click", () => handoffToFullApp("/kin?settings=agents"));

      spacer.appendChild(settingsBtn);
      spacer.appendChild(newBtn);
      header.appendChild(spacer);
      main.appendChild(header);

      // Mobile shows chat list directly; desktop shows Needs attention / today
      if (!isWide) {
        const mobileNav = h(
          "nav",
          {
            class: "kf-scroll",
            style: "display:flex;flex-direction:column;",
            "aria-label": "Avalon Flow chats",
          },
          renderChatsList(chatsData),
        );
        main.appendChild(mobileNav);
      } else {
        const desktopPane = h("div", {
          class: "kf-scroll",
          style: "display:flex;flex-direction:column;",
        });
        const wrap = h("div", { class: "kf-content-wrap" });
        wrap.appendChild(
          h(
            "div",
            { class: "kf-group-head" },
            h("span", undefined, "Needs attention"),
            h("span", { class: "kf-badge kf-badge-muted" }, String(chatsData.todayTasks.length)),
          ),
        );
        if (chatsData.todayTasks.length === 0) {
          wrap.appendChild(
            h(
              "div",
              { class: "kf-empty-note" },
              h("strong", undefined, "All caught up"),
              "Pick a chat from the list to read and reply.",
            ),
          );
        } else {
          const ul = h("ul", { class: "kf-list" });
          for (const t of chatsData.todayTasks) ul.appendChild(renderTaskRow(t, chatsData.orgId));
          wrap.appendChild(ul);
        }
        desktopPane.appendChild(wrap);
        main.appendChild(desktopPane);
      }
    } else {
      const tasksData = data;
      const base = `/kin/${encodeURIComponent(tasksData.environmentId)}/${encodeURIComponent(tasksData.orgId)}/tasks`;
      const header = h("header", { class: "kf-header" }, h("h1", undefined, "Tasks"));
      const spacer = h("div", { class: "kf-spacer" });

      const searchBtn = h(
        "button",
        { type: "button", class: "kf-btn kf-btn-icon", "aria-label": "Search Work" },
        ICONS.search(),
      );
      searchBtn.addEventListener("click", () => {
        filterOpen = !filterOpen;
        render();
      });

      const newTaskBtn = h(
        "button",
        { type: "button", class: "kf-btn kf-btn-primary" },
        ICONS.plus(),
        "New task",
      );
      newTaskBtn.addEventListener("click", () => handoffToFullApp(`${base}?new=task`));

      spacer.appendChild(searchBtn);
      spacer.appendChild(newTaskBtn);
      header.appendChild(spacer);
      main.appendChild(header);

      const toolbar = h("div", { class: "kf-toolbar" });
      const mineBtn = h(
        "button",
        {
          type: "button",
          class: "kf-btn kf-btn-pill",
          "aria-label": `Mine, ${tasksData.counts.mine}`,
          "aria-pressed": taskScope === "mine" ? "true" : "false",
        },
        "Mine",
        h("span", { style: "opacity:0.75;font-variant-numeric:tabular-nums;" }, String(tasksData.counts.mine)),
      );
      mineBtn.addEventListener("click", () => {
        taskScope = "mine";
        render();
      });

      const teamBtn = h(
        "button",
        {
          type: "button",
          class: "kf-btn kf-btn-pill",
          "aria-label": `Team, ${tasksData.counts.team}`,
          "aria-pressed": taskScope === "team" ? "true" : "false",
        },
        "Team",
        h("span", { style: "opacity:0.75;font-variant-numeric:tabular-nums;" }, String(tasksData.counts.team)),
      );
      teamBtn.addEventListener("click", () => {
        taskScope = "team";
        render();
      });

      const filterBtn = h(
        "button",
        {
          type: "button",
          class: "kf-btn kf-btn-outline",
          style: "margin-left:auto;",
          "aria-expanded": filterOpen ? "true" : "false",
        },
        ICONS.filter(),
        "Filter",
      );
      filterBtn.addEventListener("click", () => {
        filterOpen = !filterOpen;
        render();
      });

      toolbar.appendChild(mineBtn);
      toolbar.appendChild(teamBtn);
      toolbar.appendChild(filterBtn);
      main.appendChild(toolbar);

      if (filterOpen) {
        const panel = h("div", { class: "kf-filter-panel" });
        const searchInput = h("input", {
          type: "search",
          class: "kf-input",
          placeholder: "Filter tasks…",
          value: searchQuery,
          "aria-label": "Filter tasks",
        });
        searchInput.addEventListener("input", () => {
          searchQuery = searchInput.value;
          render();
        });
        panel.appendChild(searchInput);

        const groupRow = h("div", { style: "display:flex;gap:6px;flex-wrap:wrap;align-items:center;" });
        groupRow.appendChild(h("span", { style: "font-size:12px;color:var(--kf-muted);" }, "Group:"));
        const modes: ReadonlyArray<readonly [TaskGroupBy, string]> = [
          ["me", "Move"],
          ["person", "Person"],
          ["project", "Project"],
          ["due", "Due"],
          ["status", "Status"],
        ];
        for (const [id, label] of modes) {
          const btn = h(
            "button",
            {
              type: "button",
              class: "kf-btn kf-btn-pill",
              "aria-pressed": groupBy === id ? "true" : "false",
            },
            label,
          );
          btn.addEventListener("click", () => {
            groupBy = id;
            writeStorage(GROUP_BY_KEY, JSON.stringify(id));
            render();
          });
          groupRow.appendChild(btn);
        }
        panel.appendChild(groupRow);
        main.appendChild(panel);
      }

      const scroll = h("div", { class: "kf-scroll" }, renderTasksBody(tasksData));
      main.appendChild(scroll);
    }

    // Mobile bottom sidebar toggle bar
    const mobileBar = h("div", { class: "kf-mobile-bar" });
    const toggleBtn = h(
      "button",
      { type: "button", class: "kf-btn", "aria-label": "Toggle main sidebar" },
      ICONS.sidebar(),
      "Toggle Sidebar",
    );
    toggleBtn.addEventListener("click", () => {
      drawerOpen = !drawerOpen;
      render();
    });
    mobileBar.appendChild(toggleBtn);
    main.appendChild(mobileBar);
    shell.appendChild(main);

    if (drawerOpen) {
      const backdrop = h("div", { class: "kf-drawer-backdrop" });
      backdrop.addEventListener("click", (ev) => {
        if (ev.target === backdrop) {
          drawerOpen = false;
          render();
        }
      });
      const drawer = h("aside", { class: "kf-drawer", "aria-label": "Avalon Flow navigation" });
      const drawerHead = h(
        "div",
        { class: "kf-header" },
        h("strong", undefined, "Avalon Flow"),
        h(
          "div",
          { class: "kf-spacer" },
          (() => {
            const closeBtn = h(
              "button",
              { type: "button", class: "kf-btn kf-btn-icon", "aria-label": "Close navigation" },
              ICONS.close(),
            );
            closeBtn.addEventListener("click", () => {
              drawerOpen = false;
              render();
            });
            return closeBtn;
          })(),
        ),
      );
      drawer.appendChild(drawerHead);
      drawer.appendChild(renderSidebarContent(data.kind));
      backdrop.appendChild(drawer);
      shell.appendChild(backdrop);
    }

    root.replaceChildren(shell);
  };

  render();
  connectWs();
  return Promise.resolve();
}
