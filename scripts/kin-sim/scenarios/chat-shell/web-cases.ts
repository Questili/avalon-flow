import {
  blankChat,
  chat,
  defect,
  delay,
  hang,
  inbox,
  inboxRows,
  noIdentity,
  orgs,
  reject,
  replace,
  snapshot,
  toMainChat,
  unauthorized,
  webCase,
} from "./fixture.ts";

const list = (suffix: string) => "web.chat-list-kin-sidebar." + suffix;
const connection = (suffix: string) => "web.connection.kin-chat-list:" + suffix;
const screen = (suffix: string) => "web.kin-chat.screen." + suffix;
const view = (suffix: string) => "web.kin-chat." + suffix;
const brokenHost = reject(orgs, "disabled", "Avalon Flow is off on this server.");
const emptyList = replace(inbox, snapshot());
const emptyFeed = replace(chat, blankChat);
const unavailable = { text: "This chat isn't available" };

export const webCases = {
  "list-loading": webCase(
    "list-loading",
    "Chat list waits for the first inbox item",
    [list("loading")],
    { label: "Loading chats" },
    { rules: [hang(inbox)] },
  ),
  "list-failed": webCase(
    "list-failed",
    "Chat list stream fails before the first inbox item",
    [connection("error"), list("banner-error")],
    { text: "The chat list is temporarily unavailable." },
    { rules: [reject(inbox, "invalid_state", "The chat list is temporarily unavailable.")] },
  ),
  "list-no-host": webCase(
    "list-no-host",
    "The paired server no longer offers Avalon Flow",
    [connection("noHost")],
    { text: "No server with Avalon Flow" },
    { rules: [brokenHost] },
  ),
  "list-unauthorized": webCase(
    "list-unauthorized",
    "Host probe refuses this browser's permission",
    [connection("unauthorized")],
    { text: "Signed out of Avalon Flow here" },
    { rules: [unauthorized(orgs)] },
  ),
  "list-no-identity": webCase(
    "list-no-identity",
    "Host answers but has no identity for this device",
    [connection("noIdentity")],
    { text: "You're not in Avalon Flow on this server yet" },
    {
      setup: async (sim) => {
        await sim.setRules([await noIdentity(sim)]);
        return "/kin";
      },
      hits: [orgs + ":replace"],
      route: "/kin",
    },
  ),
  "list-empty-owner": webCase(
    "list-empty-owner",
    "Owner sees the first-agent invitation with no chats",
    [
      list("empty-rows-length-0"),
      list("empty-kin-chats-empty-firstagent"),
      list("empty-agents-length-0"),
      list("role-canaddlead"),
    ],
    { text: "Create your first agent" },
    {
      rules: [emptyList, replace("kin.leads.list", { leads: [] })],
      hits: [emptyList.id, "kin.leads.list:replace"],
    },
  ),
  "list-empty-teammate": webCase(
    "list-empty-teammate",
    "Teammate has no chats to open",
    [],
    { text: "Welcome to the team" },
    { as: "teammate", rules: [emptyList] },
  ),
  "list-one": webCase(
    "list-one",
    "A single direct chat in the list",
    [list("empty.one")],
    { text: "Chief of staff" },
    {
      setup: async (sim) => {
        const [row] = (await inboxRows(sim)).filter((one) => one.kind === "direct");
        if (!row) throw new Error("No seeded direct chat");
        await sim.setRules([replace(inbox, snapshot([row]))]);
        return "/kin";
      },
      hits: [inbox + ":replace"],
      route: "/kin",
    },
  ),
  "list-many": webCase(
    "list-many",
    "Two hundred chat rows with long project names",
    [list("empty.huge")],
    { css: 'a[href$="/sim-print-desk-001"]' },
    {
      setup: async (sim) => {
        const first = (await inboxRows(sim)).find((row) => row.kind === "team_group");
        if (!first) throw new Error("No seeded room");
        const rows = Array.from({ length: 200 }, (_, index) => {
          const number = String(index + 1).padStart(3, "0");
          return {
            ...first,
            chatId: "sim-print-desk-" + number,
            title:
              "Print desk " +
              number +
              ": December exhibition wayfinding and large-format poster proofs",
            kind: "project_group",
            unread: 1,
          };
        });
        await sim.setRules([replace(inbox, snapshot(rows))]);
        return "/kin";
      },
      hits: [inbox + ":replace"],
      route: "/kin",
    },
  ),
  "chat-loading": webCase(
    "chat-loading",
    "Chat frame waits for the backlog while the header is available",
    [screen("loading"), view("loading-loading-chat")],
    { label: "Loading chat" },
    { setup: toMainChat, rules: [delay(chat)] },
  ),
  "chat-stream-failed": webCase(
    "chat-stream-failed",
    "Chat stream fails before history arrives",
    [screen("failed:chat-stream"), view("banner-error")],
    { text: "Avalon Flow didn't answer." },
    { setup: toMainChat, rules: [defect(chat, "The chat couldn't be loaded.")] },
  ),
  "chat-orgs-failed": webCase(
    "chat-orgs-failed",
    "The chat cannot resolve its host's team directory",
    [screen("failed:orgs")],
    { text: "The team directory couldn't be loaded." },
    {
      setup: toMainChat,
      rules: [reject(orgs, "invalid_state", "The team directory couldn't be loaded.")],
    },
  ),
  "chat-no-host": webCase(
    "chat-no-host",
    "A chat on a paired server that no longer offers Avalon Flow",
    [screen("no-host"), view("variant-state-tag-nohost")],
    { text: "No server with Avalon Flow" },
    { setup: toMainChat, rules: [brokenHost] },
  ),
  "chat-unpaired": webCase(
    "chat-unpaired",
    "A deep link targets a server this browser never paired",
    [screen("unpaired"), view("variant-state-tag-unpaired")],
    { text: "Not connected to this chat's server" },
    {
      setup: async (sim) =>
        (await toMainChat(sim)).replace(/\/kin\/[^/]+/, "/kin/sim-unpaired-environment"),
    },
  ),
  "chat-unauthorized": webCase(
    "chat-unauthorized",
    "Chat stream refuses this browser's permission",
    [screen("unauthorized")],
    { text: "Signed out of Avalon Flow here" },
    { setup: toMainChat, rules: [unauthorized(chat)] },
  ),
  "chat-no-identity": webCase(
    "chat-no-identity",
    "Chat server recognizes the session but not a team member",
    [screen("no-identity")],
    { text: "You're not in Avalon Flow on this server yet" },
    {
      setup: async (sim) => {
        await sim.setRules([await noIdentity(sim)]);
        return toMainChat(sim);
      },
      hits: [orgs + ":replace"],
    },
  ),
  "chat-disabled": webCase(
    "chat-disabled",
    "Chat stream reports Avalon Flow is switched off",
    [screen("gone:disabled")],
    { text: "Avalon Flow is turned off on this server" },
    { setup: toMainChat, rules: [reject(chat, "disabled", "Chat disabled")] },
  ),
  "chat-limit": webCase(
    "chat-limit",
    "The host refuses another open chat stream",
    [screen("gone:limit")],
    { text: "Too many chats are open" },
    { setup: toMainChat, rules: [reject(chat, "limit", "Chat subscription limit")] },
  ),
  "chat-not-found": webCase(
    "chat-not-found",
    "The requested chat has disappeared",
    [screen("gone:not-found")],
    unavailable,
    { setup: toMainChat, rules: [reject(chat, "not_found", "Chat not found")] },
  ),
  "chat-not-allowed": webCase(
    "chat-not-allowed",
    "The host does not allow this member to read the chat",
    [screen("gone:not-allowed")],
    unavailable,
    { setup: toMainChat, rules: [reject(chat, "not_allowed", "Not a chat member")] },
  ),
  "chat-router": webCase(
    "chat-router",
    "The notices chat uses a read-only composer line",
    [view("kind.router"), screen("composer-notice")],
    { text: "Avalon Flow posts notices here. To ask for something, message an agent." },
    {
      setup: async (sim) => {
        const notices = (await inboxRows(sim)).find((row) => row.kind === "router");
        if (!notices) throw new Error("No seeded notices chat");
        return (await toMainChat(sim)).replace(/[^/]+$/, notices.chatId);
      },
    },
  ),
  "chat-empty-agent": webCase(
    "chat-empty-agent",
    "A first conversation with the Chief of staff",
    [
      view("kind.direct-agent"),
      view("variant-state-tag-ready"),
      view("variant-showintro-props-agentname-null"),
      screen("intro:first-message"),
      view("variant-intro"),
      view("empty-kin-chat-copy-sayhello"),
      view("variant-prompt-send"),
      view("variant-files-canattach"),
    ],
    { text: "Say hello to Chief of staff" },
    { setup: toMainChat, rules: [emptyFeed] },
  ),
} as const;
