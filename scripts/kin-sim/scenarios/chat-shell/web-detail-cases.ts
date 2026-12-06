// @effect-diagnostics nodeBuiltinImport:off - stages a local reconnect tape from invented fixture data.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DateTime, Schema } from "effect";
import { KinChatStreamEvent } from "@t3tools/contracts";
import {
  blankChat,
  chat,
  defect,
  delay,
  hang,
  inbox,
  inboxRows,
  mainChat,
  printableGroup,
  reject,
  replace,
  seedFor,
  snapshot,
  toChat,
  toMainChat,
  webCase,
} from "./fixture.ts";
import type { SimHandle, SimScenario } from "./types.local.ts";

const decodeChatEvent = Schema.decodeUnknownSync(KinChatStreamEvent);
const decodeChatEvents = Schema.decodeUnknownSync(Schema.Array(KinChatStreamEvent));
const screen = (id: string) => "web.kin-chat.screen." + id;
const view = (id: string) => "web.kin-chat." + id;
const pin = (id: string) => "web.chat-pins-strip." + id;
const list = (id: string) => "web.chat-list-kin-sidebar." + id;
const pickPin = (id: string) => "web.pin-to-chat-dialog." + id;
const groupTitle = "Print planning desk";
const detailButton = '[aria-label="' + groupTitle + ': open details"]';
const tap = (target: string) => ({ do: "tap", target }) as const;
const emptyGroup = (sim: SimHandle) =>
  printableGroup(sim, "Paper sample exchange").then((id) => toChat(sim, id));
const namedGroup = (sim: SimHandle) =>
  printableGroup(sim, groupTitle, { agents: true }).then((id) => toChat(sim, id));
const offline = async (sim: SimHandle) => {
  await sim.offline(90_000);
  await sim.drop();
};
const reconnect = async (sim: SimHandle) => {
  await sim.setRules([hang(chat)]);
  await sim.unloadTape();
  await sim.drop();
};

async function beforeReconnect(sim: SimHandle) {
  const chatId = await mainChat(sim);
  const seed = await seedFor(sim);
  const [backlog] = decodeChatEvents(await sim.rpc("owner", chat, { chatId }));
  if (backlog?._tag !== "backlog" || backlog.messages.length === 0) {
    throw new Error("The reconnect tape needs the live invented chat backlog.");
  }
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "kin-sim-chat-reconnect-"));
  const path = NodePath.join(dir, "disabled.ndjson");
  const entry = { conn: "one", id: "chat", person: seed.people.owner!.personId };
  const tape = [
    { tape: 1, commit: "chat-shell-fixture", seed: seed.name, recordedAt: seed.seededAt },
    { ...entry, kind: "request", t: 0, method: chat, payload: { chatId } },
    { ...entry, kind: "item", t: 0, payload: backlog },
    {
      ...entry,
      kind: "exit",
      t: 10,
      payload: {
        _tag: "Failure",
        cause: [
          {
            _tag: "Fail",
            error: { _tag: "KinChatError", reason: "disabled", message: "Chat disabled" },
          },
        ],
      },
    },
  ];
  try {
    await NodeFSP.writeFile(path, tape.map((frame) => JSON.stringify(frame)).join("\n") + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    await sim.loadTape(path);
    await sim.setRules([
      {
        id: "chat-disabled-once",
        match: { method: chat, person: "owner", payloadContains: { chatId } },
        action: { kind: "tape" },
      },
    ]);
  } finally {
    await NodeFSP.rm(path, { force: true });
    await NodeFSP.rmdir(dir);
  }
  return toChat(sim, chatId);
}

const taskRoute = async (sim: SimHandle) => (await toChat(sim, "tasks")) + "?task=W-1";
const openPinDialog = [tap('css:button[aria-label="More"]'), tap("Pin to a chat")];
const pickChief = [...openPinDialog, tap('css:[role="dialog"] button:has-text("Chief of staff")')];

async function seedPin(sim: SimHandle, count: 1 | 2) {
  const chatId = await printableGroup(
    sim,
    count === 1 ? "Printer proofs and one pin" : "Printer proofs and two pins",
  );
  await sim.rpc("owner", "kin.chat.pin", { chatId, key: "W-1" });
  if (count === 2) await sim.rpc("owner", "kin.chat.pin", { chatId, key: "W-2" });
  return toChat(sim, chatId);
}
async function feedAt(sim: SimHandle, count: number, firstSeq: number) {
  const chatId = await printableGroup(sim, "Paper sample exchange");
  const seed = await seedFor(sim);
  const personId = seed.people.owner!.personId;
  const rows = await inboxRows(sim);
  const group = rows.find((row) => row.chatId === chatId);
  const member = group?.members.find(
    (one) => one.principal._tag === "person" && one.principal.personId === personId,
  );
  if (!member) throw new Error("No owner membership in the fixture group.");
  const messages = Array.from({ length: count }, (_, index) => {
    const seq = firstSeq + index;
    return {
      orgId: "kin-default",
      chatId,
      messageId: "sim-proof-message-" + seq,
      seq,
      author: { _tag: "human", personId, memberId: member.memberId },
      authorRole: "owner",
      kind: "text",
      intent: null,
      mentions: [],
      replyTo: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      editedAt: null,
      body:
        count === 1
          ? "The cotton-paper samples are ready to compare."
          : "Proof sheet " +
            seq +
            ": the cotton-paper sample is ready to compare. " +
            "Check the registration marks, the three weights of grey, and the edge bleed. ".repeat(
              count <= 2 ? 1 : 5,
            ),
      widgetId: null,
      createdAt: DateTime.formatIso(
        DateTime.makeUnsafe(Date.UTC(2026, 10, 30 + Math.floor(index / 20), 10, index % 60)),
      ),
    };
  });
  const backlog = decodeChatEvent({
    ...blankChat,
    messages,
    lastSeq: firstSeq + count - 1,
  });
  await sim.addRule(replace(chat, backlog));
  if (count === 1 && firstSeq === 1) {
    await sim.addRule(
      replace(
        inbox,
        snapshot(
          rows.map((row) => (row.chatId === chatId ? { ...row, kind: "project_group" } : row)),
        ),
      ),
    );
  }
  return toChat(sim, chatId);
}

const group = (
  key: string,
  title: string,
  check: string,
  options: {
    readonly as?: SimScenario["as"];
    readonly rules?: NonNullable<SimScenario["rules"]>;
    readonly steps?: NonNullable<SimScenario["steps"]>;
  } = {},
) =>
  webCase(
    key,
    title,
    [],
    { text: check },
    {
      ...options,
      setup: namedGroup,
      steps: [tap("css:" + detailButton), ...(options.steps ?? [])],
    },
  );

export const detailCases = {
  "pairing-dialog": webCase(
    "pairing-dialog",
    "The no-host connection action opens Pairing",
    [],
    { label: "Pairing code" },
    {
      steps: [tap("Connect a server")],
      rules: [reject("kin.orgs.list", "disabled", "No Kin on this host.")],
    },
  ),
  "invite-spent": webCase(
    "invite-spent",
    "A well-formed join credential rejected by the local invite endpoint",
    [],
    { text: "This invite link no longer works" },
    { route: "/kin/invite#invalid-simulator-invite" },
  ),
  "group-header-loading": webCase(
    "group-header-loading",
    "Group name is readable while its details are still loading",
    [view("loading-props-onopenprofile-null")],
    { css: "main h1:has-text('Print planning desk')" },
    { setup: namedGroup, rules: [hang("kin.chat.members")] },
  ),
  "pin-strip-empty": webCase(
    "pin-strip-empty",
    "No pinned strip on a chat without pins",
    [pin("empty-supported-strip-count-0-strip-first-null")],
    { text: "No messages yet" },
    {
      setup: emptyGroup,
      rules: [replace("kin.chat.pins", { pins: [] })],
    },
  ),
  "chat-removed": webCase(
    "chat-removed",
    "Viewer receives their own departure from a group",
    [screen("gone:left")],
    { text: "You were removed from this chat" },
    {
      setup: async (sim) => {
        const route = await emptyGroup(sim);
        const id = route.split("/").at(-1);
        const row = (await inboxRows(sim)).find((one) => one.chatId === id);
        const member = row?.members[0];
        if (!member) throw new Error("No membership in the fixture group.");
        await sim.addRule(
          replace(chat, [
            blankChat,
            { _tag: "member", member: { ...member, leftAt: "2026-12-01T09:00:00.000Z" } },
          ]),
        );
        return route;
      },
      hits: [chat + ":replace"],
    },
  ),
  "chat-empty-group": webCase(
    "chat-empty-group",
    "A writable group with no messages yet",
    [
      view("empty-2"),
      view("empty-kin-chat-copy-none"),
      view("variant-state-tag-ready"),
      view("variant-files-canattach"),
    ],
    { text: "No messages yet" },
    { setup: emptyGroup, rules: [replace(chat, blankChat)] },
  ),
  "chat-direct-person": webCase(
    "chat-direct-person",
    "The private conversation with a teammate",
    [view("kind.direct-person")],
    { text: "No messages yet" },
    {
      setup: async (sim) => {
        const seed = await seedFor(sim);
        const pair = (await sim.rpc("owner", "kin.chats.withPerson", {
          personId: seed.people.zoya!.personId,
        })) as { readonly chatId: string };
        return toChat(sim, pair.chatId);
      },
    },
  ),
  "chat-team-room": webCase(
    "chat-team-room",
    "The agents' Team room has its own header",
    [view("kind.team-group")],
    { text: "Team room" },
    {
      setup: async (sim) => {
        const row = (await inboxRows(sim)).find((one) => one.kind === "team_group");
        if (!row) throw new Error("No Team room in the seed.");
        return toChat(sim, row.chatId);
      },
    },
  ),
  "chat-one-message": webCase(
    "chat-one-message",
    "One message in a project-group chat",
    [
      view("kind.project-group"),
      view("row.message"),
      view("row.day-divider"),
      view("empty-2.one"),
      view("empty-kin-chat-copy-none.one"),
    ],
    { text: "The cotton-paper samples are ready to compare." },
    { setup: (sim) => feedAt(sim, 1, 1), hits: [chat + ":replace"] },
  ),
  "chat-huge-feed": webCase(
    "chat-huge-feed",
    "Two hundred message rows over several days",
    [view("empty-2.huge"), view("empty-kin-chat-copy-none.huge")],
    { css: 'p:has-text("Proof sheet 200:")' },
    { setup: (sim) => feedAt(sim, 200, 1), hits: [chat + ":replace"] },
  ),
  "chat-earlier-available": webCase(
    "chat-earlier-available",
    "Earlier history has not been read yet",
    [view("variant-canloadearlier")],
    { text: "Load earlier" },
    {
      setup: (sim) => feedAt(sim, 2, 50),
      hits: [chat + ":replace"],
      steps: [{ do: "scroll", target: "Load earlier" }],
    },
  ),
  "chat-earlier-loading": webCase(
    "chat-earlier-loading",
    "Waiting for older chat messages",
    [view("loading-kin-chat-copy-loadingearlier")],
    { text: "Loading earlier messages…" },
    {
      setup: async (sim) => {
        const route = await feedAt(sim, 2, 50);
        await sim.addRule(hang("kin.chat.history"));
        return route;
      },
      hits: [chat + ":replace", "kin.chat.history:hang"],
      steps: [tap("Load earlier")],
    },
  ),
  "chat-earlier-failed": webCase(
    "chat-earlier-failed",
    "Earlier chat history fails, with the latest messages still visible",
    [view("failed-const-pagefailed-paging-error-null"), view("banner-error-3")],
    { text: "Retry loading earlier" },
    {
      setup: async (sim) => {
        const route = await feedAt(sim, 2, 50);
        await sim.addRule(
          reject("kin.chat.history", "invalid_state", "Earlier history is not available."),
        );
        return route;
      },
      hits: [chat + ":replace", "kin.chat.history:invalid_state"],
      steps: [tap("Load earlier")],
    },
  ),
  "chat-offline": webCase(
    "chat-offline",
    "A known host goes offline before this chat has loaded",
    [screen("offline")],
    { text: "This chat loads when Avalon Flow reconnects." },
    {
      setup: async (sim) => {
        const route = await toMainChat(sim);
        await sim.addRule(hang(chat));
        return route;
      },
      hits: [chat + ":hang"],
      when: { label: "Loading chat" },
      onPage: offline,
    },
  ),
  "list-offline": webCase(
    "list-offline",
    "A known host goes offline before sending the inbox",
    ["web.connection.kin-chat-list:offline"],
    { text: "Your chats come back when the connection does." },
    {
      rules: [hang(inbox)],
      when: { label: "Loading chats" },
      onPage: offline,
    },
  ),
  "chat-offline-saved": webCase(
    "chat-offline-saved",
    "Cached chat stays visible after going offline",
    [screen("stale:offline-saved")],
    { css: 'p[role="status"]:has-text("Offline.")' },
    {
      setup: toMainChat,
      when: { text: "Wrote the brief." },
      onPage: offline,
    },
  ),
  "chat-reconnecting": webCase(
    "chat-reconnecting",
    "Cached chat stays visible while the socket reconnects",
    [screen("stale:reconnecting-updating")],
    { css: 'p[role="status"]:has-text("Updating")' },
    {
      setup: beforeReconnect,
      when: { text: "Avalon Flow is turned off on this server" },
      onPage: reconnect,
      hits: [chat + ":hang"],
    },
  ),
  "chat-failed-over-cache": webCase(
    "chat-failed-over-cache",
    "Chat stream fails on redial after loading once",
    [screen("stream-failed-over-cache"), view("banner-error-2")],
    { text: "Avalon Flow didn't answer." },
    {
      setup: toMainChat,
      when: { text: "Wrote the brief." },
      onPage: async (sim) => {
        await sim.addRule(defect(chat, "Updates to this chat couldn't load."));
        await sim.drop();
      },
    },
  ),
  "list-stale": webCase(
    "list-stale",
    "Cached chat list remains available while offline",
    [list("variant-stale")],
    { text: "Offline. Showing the last update." },
    {
      when: { text: "Wrote the brief." },
      onPage: offline,
    },
  ),
  "list-agent-open-failed": webCase(
    "list-agent-open-failed",
    "Opening an agent from an empty inbox fails",
    [list("toast-error-problem")],
    { text: "Unable to open the print desk chat." },
    {
      rules: [
        replace(inbox, snapshot()),
        reject("kin.chats.createDirect", "invalid_state", "Unable to open the print desk chat."),
      ],
      steps: [tap('css:[aria-label="Message Chief of staff"]')],
    },
  ),
  "list-settled-open": webCase(
    "list-settled-open",
    "The Settled shelf reveals quiet chats",
    [],
    { css: 'button[aria-expanded="true"]:has-text("Settled")' },
    { steps: [tap('css:button:has-text("Settled")')] },
  ),
  "group-owner": group(
    "group-owner",
    "Owner sees group members and editing controls",
    "Rename group",
  ),
  "group-teammate": group(
    "group-teammate",
    "Teammate sees group members without managing the group",
    "Dev Malhotra",
    { as: "teammate" },
  ),
  "group-delete-confirm": group(
    "group-delete-confirm",
    "The owner is asked before deleting the group",
    "Delete Print planning desk?",
    { steps: [tap("Delete group")] },
  ),
  "group-rename-failed": group(
    "group-rename-failed",
    "A group rename fails without losing the details",
    "The printer's group name wasn't saved.",
    {
      rules: [
        reject("kin.groups.rename", "invalid_state", "The printer's group name wasn't saved."),
      ],
      steps: [
        tap("Rename group"),
        { do: "type", target: "Name", value: "Paper and ink planning" },
        tap("Save name"),
      ],
    },
  ),
  "pin-strip-one": webCase(
    "pin-strip-one",
    "One task pinned under the chat title",
    [
      pin("empty-supported-strip-count-0-strip-first-null.one"),
      pin("first-run-firstopens-null"),
      view("variant-pinsready"),
    ],
    { label: "Show pinned item" },
    { setup: (sim) => seedPin(sim, 1) },
  ),
  "pin-strip-menu": webCase(
    "pin-strip-menu",
    "Two pinned tasks, each with an unpin action",
    [
      pin("popover-kin-pins-copy-sheettitle"),
      pin("variant-opens-null"),
      pin("variant-item-canunpin"),
    ],
    { css: 'button[aria-label^="Unpin "]' },
    { setup: (sim) => seedPin(sim, 2), steps: [tap('css:[aria-label="Show all 2 pinned items"]')] },
  ),
  "pin-strip-unpin-failed": webCase(
    "pin-strip-unpin-failed",
    "Unpin fails while the pinned task stays visible",
    [pin("failed-asyncresult-isfailure-outcome")],
    { text: "The pinned task couldn't be removed." },
    {
      setup: (sim) => seedPin(sim, 2),
      rules: [reject("kin.chat.unpin", "invalid_state", "The pinned task couldn't be removed.")],
      steps: [
        tap('css:[aria-label="Show all 2 pinned items"]'),
        tap('css:button[aria-label^="Unpin "]'),
      ],
    },
  ),
  "pin-dialog-loading": webCase(
    "pin-dialog-loading",
    "Pin picker opened while waiting for chat destinations",
    [
      pickPin("dialog-kin-pins-copy-pintochat"),
      pickPin("loading-chats-null"),
      pickPin("loading-kin-pins-copy-loadingchats"),
    ],
    { text: "Loading chats…" },
    { setup: taskRoute, steps: openPinDialog, rules: [hang(inbox)] },
  ),
  "pin-dialog-pending": webCase(
    "pin-dialog-pending",
    "Pinning a task is in progress",
    [pickPin("pending"), pickPin("loading")],
    { css: '[role="dialog"] button:disabled:has-text("Chief of staff")' },
    { setup: taskRoute, steps: pickChief, rules: [delay("kin.chat.pin")] },
  ),
  "pin-dialog-failed": webCase(
    "pin-dialog-failed",
    "Pinning fails and the destination picker stays open",
    [pickPin("failed-asyncresult-isfailure-outcome"), pickPin("banner-error")],
    { text: "The task wasn't pinned." },
    {
      setup: taskRoute,
      steps: pickChief,
      rules: [reject("kin.chat.pin", "invalid_state", "The task wasn't pinned.")],
    },
  ),
  "pin-dialog-success": webCase(
    "pin-dialog-success",
    "Pinning finishes and names the destination",
    [pickPin("toast-success-kin-pins-copy-pinnedto")],
    { text: "Pinned to Chief of staff." },
    { setup: taskRoute, steps: pickChief },
  ),
  "list-invalid-link": webCase(
    "list-invalid-link",
    "A bad link does not open an unrelated list",
    ["web.kin-routes.notice-kin-place-path"],
    { text: "This link doesn't open a list" },
    { setup: (sim) => toChat(sim, "list/NOT-A-LIST") },
  ),
  "invite-malformed": webCase(
    "invite-malformed",
    "A truncated join link has a readable dead end",
    [],
    { text: "Can't open this join link" },
    { route: "/kin/invite?incomplete" },
  ),
} as const;
