/**
 * Chats as `KinNoChat` draws it on a narrow window, from `kin.first.chats` (the host's rows,
 * worked out from `kin.chats.subscribe`). Order and fold follow client-runtime's
 * `kinChatListRows` and `kinChatListFold`; those import the whole contracts package, so they are
 * restated here in plain terms.
 */
import { blobatarUri } from "blobatar/uri";

import type { KinFirstRpc } from "./kinFirstRpc";
import {
  kinFirstAgo,
  kinFirstEscape as esc,
  kinFirstIcon,
  kinFirstInitials,
  kinFirstTone,
} from "./kinFirstStyle";

export interface KinFirstChatsData {
  readonly environmentId: string;
  readonly rpc: KinFirstRpc;
}

/** `KinFirstChat` in contracts' kinFirstScreen.ts, as the wire carries it. */
interface Row {
  chatId: string;
  orgId: string;
  title: string;
  seed: string;
  author?: string;
  preview: string;
  at: string | null;
  created: string;
  unread: number;
  working?: true;
  fresh?: true;
  noMessages?: true;
  company?: true;
  teamRoom?: true;
  retired?: true;
  main?: true;
  muted?: true;
  pinnedAt?: string;
}
interface FirstChats {
  chats: Array<Row>;
  waiting: Array<{ title: string; chatId: string }>;
  agents: Array<{ agentId: string; name: string; intro?: string }>;
}

const SETTLED_OPEN_KEY = "kin:chats:settled-open";
const SETTLE_MS = 12 * 3_600_000;

export function renderKinFirstChats(
  data: KinFirstChatsData,
  head: HTMLElement,
  body: HTMLElement,
  fail: () => void,
) {
  head.insertAdjacentHTML(
    "beforeend",
    `<button class="kf-icon" aria-label="Settings" data-kf-replay="Settings">${kinFirstIcon("settings")}</button><button class="kf-icon" aria-label="New chat, group, agent or teammate" data-kf-replay="New chat, group, agent or teammate">${kinFirstIcon("plus")}</button>`,
  );
  body.innerHTML = `<div class="kf-skel"></div><div class="kf-skel"></div><div class="kf-skel"></div>`;
  let first: FirstChats | null = null;
  let settledOpen = (() => {
    try {
      return JSON.parse(window.localStorage.getItem(SETTLED_OPEN_KEY) ?? "false") === true;
    } catch {
      return false;
    }
  })();

  const draw = () => {
    if (first === null) return;
    const now = Date.now();
    const needsYou = new Set(first.waiting.map((item) => item.chatId));
    const fold = (row: Row) => (needsYou.has(row.chatId) ? 0 : row.working ? 1 : 2);
    const activity = (row: Row) => row.at ?? row.created;
    const rows = [...first.chats].sort(
      (a, b) =>
        fold(a) - fold(b) ||
        activity(b).localeCompare(activity(a)) ||
        a.chatId.localeCompare(b.chatId),
    );
    const live = rows.filter((row) => !row.retired && !row.company && !row.teamRoom);
    const settledNew = (row: Row) => row.noMessages && fold(row) === 2;
    const ordered = [
      ...rows.filter((row) => row.company),
      ...rows.filter((row) => row.teamRoom),
      ...live.filter((row) => !settledNew(row)),
      ...live.filter(settledNew),
    ];
    const retiredRows = rows.filter((row) => row.retired);
    const fixed = [
      ...ordered.filter((r) => r.company),
      ...ordered.filter((r) => !r.company && r.main),
    ];
    const fixedIds = new Set(fixed.map((r) => r.chatId));
    const rest = ordered.filter((r) => !fixedIds.has(r.chatId));
    const pinned = rest
      .filter((r) => r.pinnedAt !== undefined)
      .sort((a, b) => a.pinnedAt!.localeCompare(b.pinnedAt!));
    const comesUp = (r: Row) => {
      const sent = r.at === null ? Number.NaN : Date.parse(r.at);
      return (
        r.unread > 0 ||
        r.fresh === true ||
        fold(r) < 2 ||
        (!Number.isNaN(sent) && now - sent < SETTLE_MS)
      );
    };
    const loose = rest.filter((r) => r.pinnedAt === undefined);
    let up = [...fixed, ...pinned, ...loose.filter(comesUp)];
    let settled = loose.filter((r) => !comesUp(r));
    if (up.length === 0) {
      up = settled.slice(0, 3);
      settled = settled.slice(3);
    }
    const href = (chatId: string, orgId: string) =>
      `/kin/${encodeURIComponent(data.environmentId)}/${encodeURIComponent(orgId)}/${encodeURIComponent(chatId)}`;
    // KinAvatar's md size: a person's initials on their colour, anyone else the seed's blobatar.
    const avatar = (seed: string, name: string) =>
      seed.startsWith("person:")
        ? `<span class="kf-av" style="background:${kinFirstTone(seed)}" aria-hidden="true">${esc(kinFirstInitials(name))}</span>`
        : `<img class="kf-av" src="${esc(blobatarUri(seed, { size: 32 }))}" width="32" height="32" alt="">`;
    const row = (r: Row) => {
      const unread = r.unread > 0;
      const sub = r.retired
        ? "Retired"
        : r.working
          ? "Working…"
          : `${r.author === undefined ? "" : `${esc(r.author)}: `}${esc(r.preview)}`;
      return `<li><a class="kf-row${unread ? " kf-unread" : ""}" href="${href(r.chatId, r.orgId)}">${avatar(r.seed, r.title)}<span class="kf-main"><span class="kf-line"><span class="kf-title">${esc(r.title)}</span><span class="kf-time">${kinFirstAgo(r.at, now)}</span></span><span class="kf-sub"><span class="kf-text">${sub}</span>${fold(r) === 0 ? `<span class="kf-badge kf-needs">Needs you</span>` : ""}${unread ? `<span class="kf-badge">${r.unread}</span>` : ""}</span></span></a></li>`;
    };
    const orgOf = new Map(rows.map((r) => [r.chatId, r.orgId]));
    const titleOf = new Map(rows.map((r) => [r.chatId, r.title]));
    body.removeAttribute("aria-busy");
    body.innerHTML = `<nav aria-label="Avalon Flow chats">${
      first.waiting.length === 0
        ? ""
        : `<p class="kf-section">Waiting on you</p><ul>${first.waiting
            .map(
              (item) =>
                `<li><a class="kf-row" href="${orgOf.has(item.chatId) ? href(item.chatId, orgOf.get(item.chatId)!) : "/kin"}"><span class="kf-main"><span class="kf-title">${esc(item.title)}</span><span class="kf-sub"><span class="kf-text">${esc(titleOf.get(item.chatId) ?? "")}</span></span></span></a></li>`,
            )
            .join("")}</ul>`
    }${rows.length === 0 ? `<p class="kf-section">No chats yet</p>` : `<ul>${up.map(row).join("")}</ul>`}${
      settled.length === 0
        ? ""
        : `<button class="kf-fold" aria-expanded="${settledOpen}" data-kf-fold>${kinFirstIcon(settledOpen ? "down" : "right")}<span class="kf-grow" style="text-align:start">Settled</span><span>${settled.length}</span></button>${settledOpen ? `<ul>${settled.map(row).join("")}</ul>` : ""}`
    }${
      first.agents.length === 0
        ? ""
        : `<p class="kf-section">Agents you can message</p><ul>${first.agents
            .map(
              (agent) =>
                `<li><button class="kf-row" style="width:100%;text-align:start" aria-label="Message ${esc(agent.name)}" data-kf-replay="Message ${esc(agent.name)}">${avatar(`agent:${agent.agentId}`, agent.name)}<span class="kf-main"><span class="kf-title">${esc(agent.name)}</span>${agent.intro === undefined ? "" : `<span class="kf-sub"><span class="kf-text">${esc(agent.intro)}</span></span>`}</span></button></li>`,
            )
            .join("")}</ul>`
    }${retiredRows.length === 0 ? "" : `<ul>${retiredRows.map(row).join("")}</ul>`}</nav>`;
  };

  body.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest("[data-kf-fold]");
    if (button === null) return;
    event.stopPropagation();
    settledOpen = !settledOpen;
    try {
      window.localStorage.setItem(SETTLED_OPEN_KEY, JSON.stringify(settledOpen));
    } catch {}
    draw();
  });

  data.rpc.stream(
    "kin.first.chats",
    {},
    (values) => {
      first = values.at(-1) as FirstChats;
      draw();
    },
    (failure) => {
      if (failure !== null) fail();
    },
  );
}
