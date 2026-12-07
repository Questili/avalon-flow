/**
 * Chats as `KinNoChat` draws it on a narrow window, from `kin.chats.subscribe`, `kin.orgs.list`
 * and `kin.leads.list`. Order, fold and row words follow `kinChatListRows`, `kinChatListFold` and
 * `kinChatRowView` in client-runtime; those import the whole contracts package, so they are
 * restated here in plain terms.
 */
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

type Principal = { _tag: "person"; personId: string } | { _tag: "agent"; agentId: string };
interface Member {
  principal: Principal;
  leftAt: string | null;
  mutedUntil: string | null;
  pinnedAt?: string;
}
interface Message {
  author: { _tag: string; agentId?: string; personId?: string };
  kind: string;
  body: string;
  status?: string;
  widgetId?: string | null;
  withdrawn?: unknown;
  createdAt: string;
}
interface Chat {
  orgId: string;
  chatId: string;
  kind: string;
  title: string | null;
  teamId: string | null;
  createdAt: string;
  lastMessageAt: string | null;
  archivedAt: string | null;
  members: Array<Member>;
  lastMessage: Message | null;
  lastPreview?: { line: string; gist: string };
  lastAuthorName?: string;
  unread: number;
  working?: boolean;
  fresh?: boolean;
}
interface Waiting {
  waitingId: string;
  personId: string;
  chatId: string;
  reason: string;
  card?: string;
  question?: string | null;
  createdAt: string;
  resolvedAt: string | null;
  waitsFor?: unknown;
}
interface Orgs {
  orgs: Array<{
    orgId: string;
    agents: Array<{ agentId: string; displayName: string; retired: boolean }>;
  }>;
  me: Array<{ orgId: string; personId: string }>;
}
interface Leads {
  teamAgentId?: string | null;
  leads: Array<{ agentId: string; name: string; retired?: unknown }>;
  contacts?: Array<{ agentId: string; name: string; intro?: string }>;
  messageable?: Array<{ agentId: string; name: string; intro?: string }>;
}

const SETTLED_OPEN_KEY = "kin:chats:settled-open";
const SETTLE_MS = 12 * 3_600_000;

/** `kinPreviewText` for the list: the words of a message's first lines, without Markdown marks. */
function plain(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function preview(chat: Chat): string {
  const last = chat.lastMessage;
  if (last === null) return "No messages yet";
  if (last.withdrawn !== undefined) return "Withdrew a message";
  if (last.status === "deleted") return "Message deleted";
  if (last.body.trim() === "" && last.widgetId) return "Sent a card";
  const text = chat.lastPreview?.line ?? chat.lastPreview?.gist ?? last.body;
  return plain(text) || "Message";
}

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
  let chats: Array<Chat> | null = null;
  let waiting: Array<Waiting> = [];
  let orgs: Orgs | null = null;
  let leads: Leads | null = null;
  let settledOpen = (() => {
    try {
      return JSON.parse(window.localStorage.getItem(SETTLED_OPEN_KEY) ?? "false") === true;
    } catch {
      return false;
    }
  })();

  const draw = () => {
    if (chats === null || orgs === null) return;
    const me = new Set(orgs.me.map((one) => one.personId));
    const agentNames = new Map(
      orgs.orgs.flatMap((org) =>
        org.agents.map((agent) => [agent.agentId, agent.displayName] as const),
      ),
    );
    const retired = new Set(
      orgs.orgs.flatMap((org) => org.agents.filter((a) => a.retired).map((a) => a.agentId)),
    );
    const now = Date.now();
    const mine = waiting.filter((item) => item.waitsFor === undefined && item.resolvedAt === null);
    const waitingByChat = new Map<string, number>();
    for (const item of mine)
      waitingByChat.set(item.chatId, (waitingByChat.get(item.chatId) ?? 0) + 1);
    const foldOf = (chat: Chat) =>
      (waitingByChat.get(chat.chatId) ?? 0) > 0 ? 0 : chat.working === true ? 1 : 2;
    const activity = (chat: Chat) => chat.lastMessageAt ?? chat.createdAt;
    const others = (chat: Chat) =>
      chat.members.filter(
        (m) =>
          m.leftAt === null && !(m.principal._tag === "person" && me.has(m.principal.personId)),
      );
    const directAgent = (chat: Chat) =>
      chat.kind === "direct"
        ? others(chat).find((m) => m.principal._tag === "agent")?.principal
        : undefined;
    const rows = chats
      .filter((chat) => chat.archivedAt === null)
      .filter((chat) => {
        const other = chat.members.find(
          (m) => m.principal._tag === "person" && !me.has(m.principal.personId),
        );
        const peopleChat = chat.kind === "direct" && directAgent(chat) === undefined;
        if (!peopleChat || other === undefined || other.leftAt === null || chat.unread > 0)
          return true;
        return !(
          chat.lastMessage === null ||
          Date.parse(chat.lastMessage.createdAt) <= Date.parse(other.leftAt)
        );
      })
      .sort(
        (a, b) =>
          foldOf(a) - foldOf(b) ||
          activity(b).localeCompare(activity(a)) ||
          a.chatId.localeCompare(b.chatId),
      )
      .map((chat) => {
        const agent = directAgent(chat);
        const agentId = agent?._tag === "agent" ? agent.agentId : null;
        const counterpart =
          others(chat).find((m) => m.principal._tag === "agent") ?? others(chat)[0];
        const title =
          chat.title ??
          (chat.kind !== "direct"
            ? "Chat"
            : agentId === null
              ? "Direct chat"
              : (agentNames.get(agentId) ?? "Direct chat"));
        const last = chat.lastMessage;
        const author =
          last === null || last.status === "deleted"
            ? null
            : last.author._tag === "agent"
              ? (agentNames.get(last.author.agentId ?? "") ?? null)
              : last.author._tag !== "human"
                ? null
                : me.has(last.author.personId ?? "")
                  ? "You"
                  : (chat.lastAuthorName ?? null);
        const pinnedAt =
          chat.members.find(
            (m) =>
              m.leftAt === null && m.principal._tag === "person" && me.has(m.principal.personId),
          )?.pinnedAt ?? null;
        const muted = chat.members.some(
          (m) =>
            m.leftAt === null &&
            m.principal._tag === "person" &&
            me.has(m.principal.personId) &&
            m.mutedUntil != null &&
            Date.parse(m.mutedUntil) > now,
        );
        return {
          chat,
          title,
          seed:
            counterpart?.principal._tag === "person"
              ? `person:${counterpart.principal.personId}`
              : chat.kind === "team_group" || chat.kind === "project_group"
                ? `chat:${chat.chatId}`
                : agentId !== null
                  ? `agent:${agentId}`
                  : `chat:${chat.chatId}`,
          person: counterpart?.principal._tag === "person" && chat.kind === "direct",
          author: author === "You" || chat.kind !== "direct" ? author : null,
          preview: preview(chat),
          needsYou: foldOf(chat) === 0,
          working: chat.working === true,
          fresh: chat.lastMessage === null,
          company: chat.teamId === "company",
          teamRoom: chat.teamId === "team-room",
          retired: agentId !== null && retired.has(agentId),
          main: agentId !== null && agentId === (leads?.teamAgentId ?? null),
          pinnedAt,
          muted,
        };
      });
    type Row = (typeof rows)[number];
    const live = rows.filter((row) => !row.retired && !row.company && !row.teamRoom);
    const settledNew = (row: Row) => row.fresh && !row.needsYou && !row.working;
    const ordered = [
      ...rows.filter((row) => row.company),
      ...rows.filter((row) => row.teamRoom),
      ...live.filter((row) => !settledNew(row)),
      ...live.filter(settledNew),
    ];
    const retiredRows = rows.filter((row) => row.retired);
    // `kinChatListFold`.
    const fixed = [
      ...ordered.filter((r) => r.company),
      ...ordered.filter((r) => !r.company && r.main),
    ];
    const fixedIds = new Set(fixed.map((r) => r.chat.chatId));
    const rest = ordered.filter((r) => !fixedIds.has(r.chat.chatId));
    const pinned = rest
      .filter((r) => r.pinnedAt !== null)
      .sort((a, b) => a.pinnedAt!.localeCompare(b.pinnedAt!));
    const comesUp = (r: Row) => {
      const sent = r.chat.lastMessageAt === null ? Number.NaN : Date.parse(r.chat.lastMessageAt);
      return (
        r.chat.unread > 0 ||
        r.chat.fresh === true ||
        r.needsYou ||
        r.working ||
        (!Number.isNaN(sent) && now - sent < SETTLE_MS)
      );
    };
    const loose = rest.filter((r) => r.pinnedAt === null);
    let up = [...fixed, ...pinned, ...loose.filter(comesUp)];
    let settled = loose.filter((r) => !comesUp(r));
    if (up.length === 0) {
      up = settled.slice(0, 3);
      settled = settled.slice(3);
    }
    const href = (r: Row) =>
      `/kin/${encodeURIComponent(data.environmentId)}/${encodeURIComponent(r.chat.orgId)}/${encodeURIComponent(r.chat.chatId)}`;
    const avatar = (seed: string, name: string, person: boolean) =>
      `<span class="kf-av${person ? "" : " kf-agent"}" style="background:${kinFirstTone(seed)}" aria-hidden="true">${person ? esc(kinFirstInitials(name)) : ""}</span>`;
    const row = (r: Row) => {
      const unread = r.chat.unread > 0;
      const sub = r.retired
        ? "Retired"
        : r.working
          ? "Working…"
          : `${r.author === null ? "" : `${esc(r.author)}: `}${esc(r.preview)}`;
      return `<li><a class="kf-row${unread ? " kf-unread" : ""}" href="${href(r)}">${avatar(r.seed, r.title, r.person)}<span class="kf-main"><span class="kf-line"><span class="kf-title">${esc(r.title)}</span><span class="kf-time">${kinFirstAgo(r.chat.lastMessageAt, now)}</span></span><span class="kf-sub"><span class="kf-text">${sub}</span>${r.needsYou ? `<span class="kf-badge kf-needs">Needs you</span>` : ""}${unread ? `<span class="kf-badge">${r.chat.unread}</span>` : ""}</span></span></a></li>`;
    };
    const talking = new Set(
      chats
        .filter(
          (c) =>
            c.kind === "direct" &&
            c.members.some((m) => m.principal._tag === "person" && me.has(m.principal.personId)),
        )
        .flatMap((c) =>
          c.members.flatMap((m) => (m.principal._tag === "agent" ? [m.principal.agentId] : [])),
        ),
    );
    const own = new Set((leads?.leads ?? []).map((lead) => lead.agentId));
    const listed =
      leads === null
        ? []
        : (leads.messageable ?? [
            ...leads.leads
              .filter((lead) => lead.retired === undefined)
              .map((lead) => ({ ...lead, intro: "" })),
            ...(leads.contacts ?? []).filter((contact) => !own.has(contact.agentId)),
          ]);
    const agents = listed.filter((agent) => !talking.has(agent.agentId));
    const waitingRows = mine
      .sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt) || a.waitingId.localeCompare(b.waitingId),
      )
      .map((item) => {
        const chat = rows.find((r) => r.chat.chatId === item.chatId);
        return `<li><a class="kf-row" href="${chat === undefined ? "/kin" : href(chat)}"><span class="kf-main"><span class="kf-line"><span class="kf-title">${esc(item.question ?? item.card ?? item.reason)}</span></span><span class="kf-sub"><span class="kf-text">${esc(chat?.title ?? "")}</span></span></span></a></li>`;
      });
    body.removeAttribute("aria-busy");
    body.innerHTML = `<nav aria-label="Avalon Flow chats">${
      waitingRows.length === 0
        ? ""
        : `<p class="kf-section">Waiting on you</p><ul>${waitingRows.join("")}</ul>`
    }${
      rows.length === 0
        ? `<p class="kf-section">No chats yet</p>`
        : `<ul>${up.map(row).join("")}</ul>`
    }${
      settled.length === 0
        ? ""
        : `<button class="kf-fold" aria-expanded="${settledOpen}" data-kf-fold>${kinFirstIcon(settledOpen ? "down" : "right")}<span class="kf-grow" style="text-align:start">Settled</span><span>${settled.length}</span></button>${settledOpen ? `<ul>${settled.map(row).join("")}</ul>` : ""}`
    }${
      agents.length === 0
        ? ""
        : `<p class="kf-section">Agents you can message</p><ul>${agents
            .map(
              (agent) =>
                `<li><button class="kf-row" style="width:100%;text-align:start" aria-label="Message ${esc(agent.name)}" data-kf-replay="Message ${esc(agent.name)}">${avatar(`agent:${agent.agentId}`, agent.name, false)}<span class="kf-main"><span class="kf-title">${esc(agent.name)}</span>${agent.intro ? `<span class="kf-sub"><span class="kf-text">${esc(agent.intro)}</span></span>` : ""}</span></button></li>`,
            )
            .join("")}</ul>`
    }${retiredRows.length === 0 ? "" : `<ul>${retiredRows.map(row).join("")}</ul>`}</nav>`;
  };

  body.addEventListener("click", (event) => {
    const fold = (event.target as HTMLElement).closest("[data-kf-fold]");
    if (fold === null) return;
    event.stopPropagation();
    settledOpen = !settledOpen;
    try {
      window.localStorage.setItem(SETTLED_OPEN_KEY, JSON.stringify(settledOpen));
    } catch {}
    draw();
  });

  data.rpc.call("kin.orgs.list", {}).then((value) => {
    orgs = value as Orgs;
    const orgId = orgs.me[0]?.orgId;
    if (orgId !== undefined)
      data.rpc.call("kin.leads.list", { orgId }).then(
        (result) => {
          leads = result as Leads;
          draw();
        },
        () => {},
      );
    draw();
  }, fail);
  data.rpc.stream(
    "kin.chats.subscribe",
    { acceptPreview: true, acceptWaitsFor: true },
    (values) => {
      for (const event of values as Array<
        | { _tag: "snapshot"; chats: Array<Chat>; waiting: Array<Waiting> }
        | { _tag: "chat"; chat: Chat }
        | { _tag: "waiting"; item: Waiting }
      >) {
        if (event._tag === "snapshot") {
          chats = [...event.chats];
          waiting = [...event.waiting];
        } else if (event._tag === "chat" && chats !== null) {
          chats = [...chats.filter((c) => c.chatId !== event.chat.chatId), event.chat];
        } else if (event._tag === "waiting") {
          waiting = [...waiting.filter((w) => w.waitingId !== event.item.waitingId), event.item];
        }
      }
      draw();
    },
    (failure) => {
      if (failure !== null) fail();
    },
  );
}
