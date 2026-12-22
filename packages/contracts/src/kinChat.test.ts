import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import * as Kin from "./kinChat.ts";
import { KIN_FIGURE_SCHEME, KIN_MESSAGE_PAGES_MAX } from "./kinEmbed.ts";
import { KinCheckRun } from "./kinApprovals.ts";
import { KinListUpdateInput } from "./kinFinance.ts";
import { KinPushRegisterDeviceInput } from "./kinPush.ts";
import { AuthKinChatScope, AuthKinTasksScope, sessionGrantsScope } from "./auth.ts";
import { KIN_RPC_AGGREGATES, kinRpcAccess } from "./kinRpcs.ts";
import { IsoDateTime, KinText, KinTrimmedText } from "./baseSchemas.ts";

const at = "2026-11-07T00:00:00.000Z";
const person = {
  personId: "person-1",
  orgId: "org-1",
  handle: "owner",
  displayName: "Owner",
  githubLogin: null,
};
const org = { orgId: "org-1", name: "Kin", createdAt: at };
const agent = {
  agentId: "agent-1",
  orgId: "org-1",
  displayName: "Lead",
  role: "lead",
  ownerPersonId: "person-1",
};
const principals = [
  { _tag: "person", personId: "person-1" },
  { _tag: "agent", agentId: "agent-1" },
];
const authors = [
  { _tag: "human", personId: "person-1", memberId: "member-1" },
  {
    _tag: "agent",
    agentId: "agent-1",
    memberId: "member-2",
    ownerPersonId: "person-1",
    threadId: "thread-1",
  },
  { _tag: "system" },
];
const chat = {
  orgId: "org-1",
  chatId: "chat-1",
  kind: "direct",
  title: null,
  teamId: null,
  lastSeq: 1,
  lastMessageAt: at,
  createdAt: at,
  archivedAt: null,
};
const member = {
  orgId: "org-1",
  chatId: "chat-1",
  memberId: "member-1",
  principal: principals[0],
  role: "owner",
  joinedAt: at,
  leftAt: null,
  mutedUntil: null,
};
const message = {
  orgId: "org-1",
  chatId: "chat-1",
  messageId: "message-1",
  seq: 1,
  author: authors[0],
  authorRole: "owner",
  kind: "text",
  body: "Hello",
  intent: null,
  mentions: [],
  replyTo: null,
  widgetId: null,
  floorRunId: null,
  status: "posted",
  sentBy: null,
  createdAt: at,
  editedAt: null,
};
// A tap item carries no url (signed only once asked for after a tap); hosts before that send one.
const withOutside = {
  ...message,
  messageId: "message-outside",
  outsideMedia: [
    {
      address: "https://cdn.example/a.png",
      url: "/api/kin/outside-media/a",
      load: "auto",
      kind: "media",
    },
    { address: "https://cdn.example/b.png", load: "tap", kind: "media" },
    {
      address: "https://cdn.example/c.png",
      url: "/api/kin/outside-media/c",
      load: "tap",
      kind: "media",
    },
  ],
};
const decodeMessage = Schema.decodeUnknownSync(Kin.KinMessage);
const decodeChoiceCard = Schema.decodeUnknownSync(Kin.KinChoiceCardState);
const decodeWaitingNew = Schema.decodeUnknownSync(Kin.KinWaitingItem);
const decodePersonalRef = Schema.decodeUnknownSync(
  Schema.Struct({ askId: Kin.KinAskId, personId: Kin.KinPersonId }),
);
const decodeAskReadInput = Schema.decodeSync(Kin.KinAsksGetRpc.payloadSchema);
const decodeAskReadResult = Schema.decodeUnknownSync(Kin.KinAsksGetRpc.successSchema);
const visualEmbed = {
  _tag: "visual",
  title: "This week",
  attachmentId: "figure-1",
  height: 90,
  heights: [
    [390, 95],
    [1280, 90],
  ],
  sensitive: true,
};
const task = {
  taskId: "task-1",
  environmentId: "env-1",
  threadId: "thread-1",
  remoteEnvironmentId: null,
  title: "Build contracts",
  model: null,
  status: "working",
  pullRequests: [{ url: "https://github.com/GLDRoger/t3code/pull/1", number: 1 }],
  lastError: null,
  updatedAt: at,
};
const widget = {
  orgId: "org-1",
  chatId: "chat-1",
  widgetId: "widget-1",
  messageId: "message-1",
  widgetClass: "native",
  type: "task",
  revision: 1,
  state: task,
  source: null,
  feed: null,
  awaiting: ["person-1"],
  pinnedAt: null,
  closedAt: null,
  updatedAt: at,
};
const waiting = {
  waitingId: "waiting-1",
  orgId: "org-1",
  personId: "person-1",
  chatId: "chat-1",
  messageId: "message-1",
  widgetId: null,
  reason: "question",
  createdAt: at,
  resolvedAt: null,
  resolution: null,
};
/** A row a co-owner sees read-only: it waits for the owner. */
const waitsForRow = {
  ...waiting,
  widgetId: "widget-1",
  card: "draft",
  excerpt: "Workshop, 6 hours at the day rate",
  waitsFor: { personId: "person-2", name: "Rhea" },
};
const activeWakeup = { agentId: "agent-1", wakeupId: "wakeup-1" };
const summary = { ...chat, members: [member], lastMessage: message, unread: 1 };
const reaction = {
  orgId: "org-1",
  chatId: "chat-1",
  messageId: "message-1",
  memberId: "member-1",
  emoji: "👍",
  createdAt: at,
  removedAt: null,
};
const presence = {
  agentId: "agent-1",
  wakeupId: "wakeup-1",
  state: "working",
  label: "Checking memory",
  startedAt: at,
  since: at,
};
const draft = { draftId: "item-1", agentId: "agent-1", text: "Here is" };
const choiceOptions = [
  { optionId: "yes", label: "Ship it", kind: "yes" },
  { optionId: "no", label: "Wait", kind: "no" },
];
const choice = { question: "Ship today?", detail: null, options: choiceOptions, answer: null };
const decidedCard = {
  ...choice,
  replaced: true,
  replacedBy: { widgetId: "widget-2", decided: { name: "Meera", label: "Cancel" } },
  answer: {
    optionId: "yes",
    personId: "person-1",
    via: "tap",
    emoji: null,
    answeredAt: "2026-11-07T00:00:00.000Z",
  },
  decidedBy: { personId: "person-1", name: "Rhea" },
};
const send = { chatId: "chat-1", clientMessageId: "client-1", body: "Hello" };
const sendCard = {
  service: "Gmail",
  action: "email",
  from: "owner@invented.example",
  to: ["ana@client.example"],
  cc: [],
  subject: "Invoice",
  body: "Attached.",
  attachments: [{ name: "INV-1.pdf", label: "Invoice INV-1", bytes: 1200 }],
  outcome: null,
};

type SchemaName = {
  [K in keyof typeof Kin]: (typeof Kin)[K] extends Schema.Top ? K : never;
}[keyof typeof Kin];

const turnChange = {
  key: "tasks:25",
  kind: "record" as const,
  space: "tasks",
  title: "Invented pricing page",
  what: "given to Finance",
  change: { agentId: "agent-1", seq: 12 },
  undoable: true,
  undone: false,
};
const pinId = "kin-chat-pin-8e592342";
const pinsInput = { orgId: "kin-default", chatId: "kin-chat-13ad6ddc" };
const pinMeta = { pinId, pinnedAt: at, pinnedBy: "Rhea" };
const livePins = [
  {
    ...pinMeta,
    _tag: "task",
    key: "W-142",
    title: "Check the cold room",
    state: "open",
    dueAt: at,
    dueAllDay: true,
    steps: { done: 2, total: 5 },
    late: false,
  },
  {
    ...pinMeta,
    _tag: "project",
    key: "P-73",
    name: "Tidewater Freight",
    state: "doing",
    targetAt: at,
    targetAllDay: false,
    done: 7,
    total: 12,
    late: 2,
  },
  {
    ...pinMeta,
    _tag: "goal",
    key: "G-22",
    title: "Juniper Cold Chain rollouts",
    state: "open",
    measure: "manual",
    unit: "rollouts",
    current: 62,
    target: 100,
    dueOn: "2026-11-20",
    behind: true,
  },
];
const samples = {
  KinText: ["", "Hello\nworld", "  Markdown  "],
  KinTrimmedText: ["Kin", "Owner name"],
  KinLabelText: ["GST", "Travel & stay"],
  KinOrgId: ["org-1"],
  KinPersonId: ["person-1"],
  KinAgentId: ["agent-1"],
  KinAskId: ["ASK-1"],
  KinAskRefEnded: [
    { ending: "answered", at: "2026-12-01T09:00:00.000Z" },
    { ending: "expired", at: "2026-12-09T00:00:00.000Z" },
  ],
  KinAskRefAsked: [
    { agent: "Chief", what: "payment" },
    { agent: "Chief", what: "action" },
  ],
  KinToolLapsed: [
    {
      tool: "refund_payment",
      connection: "Payments",
      mail: false,
      mode: true,
      ownerOnly: false,
      why: "sendsMoney",
    },
    {
      tool: "Archive (archive_record)",
      connection: "Records",
      mail: false,
      mode: false,
      ownerOnly: true,
      why: "replaced",
    },
  ],
  KinChatId: ["chat-1"],
  KinMemberId: ["member-1"],
  KinMessageId: ["message-1"],
  KinMessageRelay: [
    { kind: "sent_by", agentId: "agent-1" },
    { kind: "reply_from", agentId: "agent-1" },
  ],
  KinMessageOrigin: [{ agentId: "agent-1", chatId: "chat-1", messageId: "message-1" }],
  KinMessageWhen: [
    { at: "2026-11-17T04:30:00.000Z", zone: "Asia/Kolkata", text: "10:00 their time" },
  ],
  KinTurnChange: [turnChange],
  KinTurnChanges: [
    { count: 0, items: [], more: 0 },
    { count: 7, items: Array.from({ length: 5 }, () => turnChange), more: 2 },
  ],
  KinWidgetId: ["widget-1"],
  KinWaitingId: ["waiting-1"],
  KinWakeupId: ["wakeup-1"],
  KinChatKind: Kin.KinChatKind.literals,
  KinRole: Kin.KinRole.literals,
  KinAgentRole: Kin.KinAgentRole.literals,
  KinAgentIntent: Kin.KinAgentIntent.literals,
  KinMessageKind: Kin.KinMessageKind.literals,
  KinMessageStatus: Kin.KinMessageStatus.literals,
  KinWidgetClass: Kin.KinWidgetClass.literals,
  KinNativeCardType: Kin.KinNativeCardType.literals,
  KinWaitingReason: Kin.KinWaitingReason.literals,
  KinReactionEmoji: Kin.KinReactionEmoji.literals,
  KinReaction: [reaction, { ...reaction, emoji: "❤️", removedAt: at }],
  KinChoiceOption: [...choiceOptions, { optionId: "later", label: "Later" }],
  KinSendTry: [{ tryId: "ask-1", at }],
  KinSendAnswer: [
    { status: "elsewhere", personId: "mira", name: "Mira", agentId: "chief", agent: "Chief" },
    { status: "archived", personId: "mira", name: "Mira", agentId: "chief", agent: "Chief" },
  ],
  KinSendCard: [
    sendCard,
    { ...sendCard, outcome: { state: "failed", reason: "Google refused.", at } },
    { ...sendCard, mayHaveGone: { tryId: "ask-1", at } },
    { ...sendCard, action: "call", calendarDelete: true },
  ],
  KinChoiceCardState: [
    choice,
    { ...choice, send: sendCard },
    {
      ...choice,
      detail: "Two PRs are open.",
      answer: {
        optionId: "yes",
        personId: "person-1",
        via: "reaction",
        emoji: "👍",
        answeredAt: at,
      },
    },
    {
      ...choice,
      outcome: {
        title: "Undone",
        text: "Put W-3 back as it was.",
        undone: { personId: "person-1", name: "Rhea", at },
      },
    },
    decidedCard,
  ],
  KinPresenceState: Kin.KinPresenceState.literals,
  KinPresence: [presence, { ...presence, wakeupId: null, state: "seen", label: null }],
  KinDraft: [draft],
  KinOrg: [org],
  KinPersonAccess: ["owner", "co_owner", "member"],
  KinRoleTag: ["tech", "front-end", "q4"],
  KinRoleTags: [[], ["tech", "sales"]],
  KinPerson: [person, { ...person, githubLogin: "owner" }, { ...person, access: "co_owner" }],
  KinAgent: [agent],
  KinChat: [chat],
  KinPrincipal: principals,
  KinChatMember: [member, { ...member, pinnedAt: at }],
  KinAuthor: authors,
  KinMessage: [
    {
      ...message,
      body: `![This week](${KIN_FIGURE_SCHEME}f_test000001)`,
      embeds: Array.from({ length: KIN_MESSAGE_PAGES_MAX }, (_, i) => ({
        ...visualEmbed,
        attachmentId: `figure-${i}`,
      })),
    },
    ...authors.map((author) => ({ ...message, author })),
    { ...message, changeSeq: 2, clientMessageId: "pending" },
    { ...message, body: "", status: "deleted", withdrawn: { why: "The client paid", at } },
    { ...message, progress: true },
  ],
  KinMessageWithdrawn: [
    { why: "The client paid", at },
    { why: "The client paid", at, said: "Lumen Grove still owes INV-14." },
  ],
  KinWidget: [
    widget,
    { ...widget, widgetClass: "generated", source: { threadId: "thread-1", itemId: "item-1" } },
    { ...widget, widgetClass: "live", feed: { kind: "build", key: "build-1" } },
  ],
  KinTaskCardCancelInput: [{ widgetId: "widget-1" }],
  KinTaskCardSteerInput: [{ widgetId: "widget-1", text: "Check the narrow layout." }],
  KinTaskCardState: [
    task,
    { ...task, workKey: "W-12", workRecordId: "rec-12", progress: "Reading the spec" },
    { ...task, status: "failed", failure: "model_not_offered" },
  ],
  KinTaskFailure: ["model_not_offered", "signed_out", "unreachable", "usage_limit"],
  KinWaitingAsk: [
    {
      agent: "Finance",
      default: "Same rate",
      by: at,
      revision: 1,
      options: [{ optionId: "option-1", label: "Same rate" }],
    },
    { agent: "Finance", default: null, by: at, revision: 2, options: [] },
  ],
  KinWaitingItem: [
    waiting,
    { ...waiting, messageId: null, widgetId: "widget-1", resolvedAt: at, resolution: "superseded" },
    waitsForRow,
    { ...waiting, ordinaryTurnAsk: activeWakeup },
  ],
  KinChatPreview: [{ gist: "Approve the venue deposit", brief: true }],
  KinChatSummary: [
    summary,
    { ...summary, lastMessage: null, working: true, activeWakeups: [activeWakeup] },
    { ...summary, lastPreview: { gist: "Approve the venue deposit", brief: false } },
    {
      ...summary,
      lastMessage: null,
      lastLine: { text: "Approve the venue deposit", agentId: "agent-1" },
      lastPreview: { gist: "Approve the venue deposit", brief: false },
    },
  ],
  KinInboxGroup: [
    {
      orgId: "org-1",
      personId: "person-1",
      role: "owner",
      kind: "team_group",
      since: 0,
      rows: [
        ["chat-1", "member-1", "Rehearsal", 0, 1, 1, 0, "Starts at noon"],
        ["chat-2", "member-2", "Schedule", 0, 1, 1, 1, "Ready", ["person-2", "Reader"]],
      ],
      principals: [
        { _tag: "person", personId: "person-2" },
        { _tag: "agent", agentId: "agent-1" },
      ],
      faces: [[], [4, 1, 0]],
    },
    {
      orgId: "org-1",
      personId: "person-1",
      role: "owner",
      kind: "direct",
      agentId: "agent-1",
      since: 0,
      rows: [
        [
          "chat-3",
          "member-3",
          null,
          0,
          10,
          4,
          1,
          "Approve the venue deposit",
          0,
          "member-4",
          false,
        ],
        ["chat-4", "member-5", null, 5, 15, 2, 0, "Sounds good", null, "member-6"],
      ],
    },
    {
      orgId: "org-1",
      personId: "person-1",
      role: "owner",
      kind: "project_group",
      agentId: "agent-1",
      leadAgentId: "agent-1",
      since: 0,
      rows: [
        ["chat-5", "member-7", "Launch", 0, 20, 8, 2, "Approve the venue deposit", 0, null, true],
      ],
    },
  ],
  KinChatListEvent: [
    { _tag: "snapshot", chats: [summary], waiting: [waiting], cursor: null },
    { _tag: "chat", chat: summary, cursor: "sample" },
    { _tag: "waiting", item: waiting, cursor: null },
  ],
  KinChatStreamEvent: [
    { _tag: "backlog", messages: [message], widgets: [widget], lastSeq: 1 },
    { _tag: "backlog", messages: [message, withOutside], widgets: [], lastSeq: 2 },
    { _tag: "message", message: withOutside },
    { _tag: "reset", lastSeq: 1 },
    { _tag: "backlog", messages: [message], widgets: [widget], lastSeq: 1, lastChangeSeq: 2 },
    { _tag: "backlog", messages: [message], widgets: [widget], lastSeq: 1, clearUpdates: true },
    { _tag: "reset", lastSeq: 1, lastChangeSeq: 2 },
    { _tag: "message", message },
    { _tag: "widget", widget },
    { _tag: "member", member },
    { _tag: "read", memberId: "member-1", seq: 1 },
    { _tag: "reads", marks: [{ memberId: "member-2", seq: 3 }] },
    { _tag: "typing", memberId: "member-2", typing: true },
    {
      _tag: "backlog",
      messages: [message],
      widgets: [widget],
      lastSeq: 1,
      reactions: [reaction],
      presence: [presence],
      drafts: [draft],
    },
    { _tag: "draft", draftId: "item-1", agentId: "agent-1", offset: 0, text: "Here" },
    {
      _tag: "draft",
      draftId: "item-1",
      agentId: "agent-1",
      offset: 4,
      text: " is",
      end: { messageId: "message-1" },
    },
    {
      _tag: "draft",
      draftId: "item-2",
      agentId: "agent-1",
      offset: 0,
      text: "",
      end: { messageId: null },
    },
    { _tag: "presence", agentId: "agent-1", presence },
    { _tag: "presence", agentId: "agent-1", presence: null },
    { _tag: "reaction", reaction },
  ],
  KinOrgsListInput: [{}],
  KinOrgsListResult: [
    {
      orgs: [
        {
          ...org,
          agents: [
            { agentId: "agent-1", displayName: "Lead", retired: false },
            { agentId: "agent-retired", displayName: "Retired", retired: true },
          ],
        },
      ],
      me: [{ orgId: "org-1", personId: "person-1" }],
    },
    { orgs: [{ ...org, agents: [] }], me: [] },
  ],
  KinChatsSubscribeInput: [
    { resumeFrom: null },
    { orgId: "org-1", resumeFrom: "sample" },
    { acceptPreview: true, resumeFrom: null },
    { acceptPreview: true, acceptCompact: true, resumeFrom: null },
  ],
  KinChatsCreateDirectInput: [{ orgId: "org-1", agentId: "agent-1" }],
  KinChatsWithPersonInput: [{ orgId: "org-1", personId: "person-1" }],
  KinGroupTitle: ["Launch"],
  KinChatsCreateGroupInput: [
    { orgId: "org-1", title: "Launch", agentIds: ["agent-1"], personIds: ["person-2"] },
    { orgId: "org-1", title: "Leads", agentIds: ["agent-1", "agent-2"], personIds: [] },
  ],
  KinChatMembersInput: [{ chatId: "chat-1" }],
  KinChatMembersResult: [
    {
      chat: { ...chat, kind: "team_group", title: "Launch", leadAgentId: "agent-1" },
      members: [{ ...member, displayName: "Priya" }],
    },
  ],
  KinGroupAddMemberInput: [
    { chatId: "chat-1", principal: { _tag: "agent", agentId: "agent-2" } },
    { chatId: "chat-1", principal: { _tag: "person", personId: "person-2" } },
    { chatId: "chat-1", principal: { _tag: "person", personId: "person-2" }, showEarlier: true },
  ],
  KinGroupRemoveMemberInput: [{ chatId: "chat-1", memberId: "member-2" }],
  KinGroupSetLeadInput: [
    { chatId: "chat-1", agentId: "agent-2" },
    { chatId: "chat-1", agentId: null },
  ],
  KinGroupRenameInput: [{ chatId: "chat-1", title: "Launch week" }],
  KinGroupDeleteInput: [{ chatId: "chat-1" }],
  KinGroupDone: [{}],
  KinGroupSetCompanyInput: [
    { orgId: "org-1", leadAgentId: "agent-1" },
    { orgId: "org-1", leadAgentId: null },
  ],
  KinGroupSetCompanyResult: [{ chat: null }],
  KinChatSubscribeEventTag: ["reads", "typing"],
  KinChatSubscribeInput: [
    { chatId: "chat-1" },
    { chatId: "chat-1", afterSeq: 0 },
    { chatId: "chat-1", afterSeq: 1, afterChangeSeq: 2 },
    { chatId: "chat-1", acceptEvents: ["reads", "typing"] },
  ],
  KinChatPinId: [pinId],
  KinChatPin: [
    ...livePins,
    { ...pinMeta, _tag: "gone" },
    { _tag: "gone", pinId },
    { _tag: "hidden", pinId },
  ],
  KinChatPinsInput: [pinsInput],
  KinChatPinInput: [{ ...pinsInput, key: "P-73" }],
  KinChatUnpinInput: [{ ...pinsInput, pinId }],
  KinChatPinsResult: [{ pins: [] }, { pins: livePins }],
  KinChatHistoryInput: [{ chatId: "chat-1", beforeSeq: 2, limit: 100 }],
  KinChatHistoryResult: [
    { messages: [message], widgets: [widget], hasMore: false },
    { messages: [message], widgets: [widget], hasMore: false, reactions: [reaction] },
    { messages: [withOutside, message], widgets: [], hasMore: false },
  ],
  KinMessagesSendInput: [send, { ...send, replyTo: "message-1" }],
  KinMessagesMarkReadInput: [{ chatId: "chat-1", seq: 1 }],
  KinMessagesMarkReadResult: [{}],
  KinWidgetsActInput: [
    { widgetId: "widget-1", revision: 1, actionId: "open", clientActionId: "action-1" },
    {
      widgetId: "widget-1",
      revision: 1,
      actionId: "choose",
      value: { choice: 1 },
      clientActionId: "action-2",
    },
  ],
  KinMessagesReactInput: [
    { messageId: "message-1", emoji: "👍", on: true },
    { messageId: "message-1", emoji: "👀", on: false },
  ],
  KinChatsMuteInput: [
    { chatId: "chat-1", muted: true },
    { chatId: "chat-1", muted: false },
  ],
  KinChatsPinInput: [
    { chatId: "chat-1", pinned: true },
    { chatId: "chat-1", pinned: false },
  ],
  KinChatsMarkUnreadInput: [{ chatId: "chat-1" }],
  KinChatsMarkUnreadResult: [{}],
  KinChatsClearInput: [{ chatId: "chat-1" }, { chatId: "chat-1", preview: true }],
  KinChatsClearResult: [{}, { keptFiles: 2 }],
  KinAgentMessageBody: ["Hello"],
  KinAttachment: [
    { type: "image", id: "kin-chat-1", name: "kite.png", mimeType: "image/png", sizeBytes: 12 },
    { type: "file", id: "kin-chat-2", name: "list.txt", mimeType: "text/plain", sizeBytes: 3 },
  ],
  KinDocSectionId: ["top", "pricing", "launch-plan-2"],
  KinMessageRefInput: [
    { _tag: "doc", key: "D-3", version: 2, section: "pricing" },
    { _tag: "doc", key: "D-3", version: 1, section: null },
  ],
  KinMessageLinkTarget: [
    { _tag: "chat", chatId: "chat-finance" },
    { _tag: "person", personId: "person-zoya" },
    { _tag: "record", key: "INV-1", kind: "entry" },
    { _tag: "settings" },
  ],
  KinFileId: ["F-1", "F-1204"],
  KinMessageFileRef: [{ id: "F-12" }],
  KinMessageFileChip: [
    { _tag: "open", id: "F-12", name: "Brief.md", path: "Clients › Harbourline", kind: "file" },
    { _tag: "trashed", id: "F-12", name: "Brief.md", daysLeft: 29, restorable: true },
    { _tag: "gone", id: "F-12" },
    { _tag: "locked", id: "F-12" },
  ],
  KinMessageLink: [
    { text: "W-1", to: { _tag: "record", key: "W-1", kind: "task" }, note: "Logo files · Open" },
    { text: "Finance", to: { _tag: "chat", chatId: "chat-finance" }, note: null },
  ],
  KinMessageRef: [
    {
      _tag: "doc",
      key: "D-3",
      version: 2,
      section: "pricing",
      title: "Launch plan",
      sectionTitle: "Pricing",
    },
    {
      _tag: "doc",
      key: "D-3",
      version: 1,
      section: null,
      title: "Launch plan",
      sectionTitle: null,
    },
  ],
  KinLeadInterruptInput: [{ orgId: "org-1", wakeupId: "wakeup-1" }],
  KinLeadInterruptResult: [{ interrupted: true }, { interrupted: false }],
  KinChatStopAllInput: [{ chatId: "chat-1" }, { chatId: "chat-1", messageId: "msg-1" }],
  KinChatStopAllResult: [{ interrupted: 2, cancelled: 1 }],
  KinChatReadMark: [{ memberId: "member-1", seq: 3 }],
  KinChatTypingInput: [{ chatId: "chat-1" }, { chatId: "chat-1", typing: false }],
  KinChatTypingResult: [{}],
  KinChatWorkingResult: [
    { handoffs: [] },
    {
      handoffs: [
        {
          agentId: "lead-1",
          chatId: null,
          wakeupId: null,
          state: "queued",
          asked: "Chase the Ambermill invoice",
          since: at,
        },
        {
          agentId: "lead-2",
          chatId: "chat-1",
          wakeupId: "w-1",
          state: "running",
          asked: "",
          since: at,
        },
      ],
    },
  ],
  KinChatError: [
    "not_found",
    "not_allowed",
    "unavailable",
    "widget_changed",
    "use_approvals",
    "invalid_state",
    "limit",
    "floor_not_granted",
    "floor_closed",
  ]
    .map((reason): Record<string, unknown> => ({
      _tag: "KinChatError",
      reason,
      message: "Cannot do that",
    }))
    .concat({
      _tag: "KinChatError",
      reason: "conflict",
      message: "Tick first",
      mayHaveGone: { tryId: "ask-1", at },
    })
    .concat({
      _tag: "KinChatError",
      reason: "unavailable",
      message: "Paused, but some work could not be stopped",
      stillRunning: { agents: ["agent-1", "agent-2"], other: true },
    }),
  KinStillRunning: [
    { agents: [], other: true },
    { agents: ["agent-1", "agent-2"], other: false },
    { agents: ["agent-1"], other: false, hiddenAgents: 2 },
  ],
  KinChatTaskState: ["open", "doing", "waiting", "done", "dropped"],
  KinChatTaskRef: [
    {
      key: "tasks:12",
      space: "tasks",
      title: "Fix deploy",
      state: "open",
      dueAt: at,
      dueAllDay: false,
      late: false,
      closedAt: null,
      steps: { done: 1, total: 3 },
    },
    {
      key: "tasks:12",
      space: "tasks",
      title: "Fix deploy",
      state: "open",
      dueAt: at,
      dueAllDay: false,
      late: false,
      closedAt: null,
      steps: { done: 1, total: 3 },
      holderName: "Zoya",
      nextStep: "Roll back the cache",
    },
  ],
  KinChatRecordRef: [{ space: "stock", key: "orders:1", title: "Spring order" }],
  KinDocMessageRefInput: [
    { _tag: "doc", key: "D-12", version: 1, section: null },
    { _tag: "doc", key: "D-12", version: 2, section: "terms" },
  ],
  KinRecordMessageRefInput: [{ _tag: "record", key: "INV-16" }],
  KinSpaceMessageRefInput: [
    { _tag: "space", space: "tasks" },
    { _tag: "space", space: "money", page: "invoices" },
  ],
  KinDocMessageRef: [
    {
      _tag: "doc",
      key: "D-12",
      version: 1,
      section: null,
      title: "Service Agreement",
      sectionTitle: null,
    },
    {
      _tag: "doc",
      key: "D-12",
      version: 2,
      section: "terms",
      title: "Service Agreement",
      sectionTitle: "Payment terms",
    },
  ],
  KinRecordName: ["D-12", "task:12"],
  KinRecordMessageRef: [
    { _tag: "record", key: "W-4", title: "Send revised brief", kind: "task" },
    {
      _tag: "record",
      key: "INV-16",
      title: "April retainer",
      kind: "entry",
      number: "INV/26-27/016",
    },
  ],
  KinSpaceMessageRef: [
    { _tag: "space", space: "tasks", title: "Tasks" },
    { _tag: "space", space: "money", page: "invoices", title: "Money" },
  ],
} satisfies Record<SchemaName, ReadonlyArray<unknown>>;

const decodeSend = Schema.decodeUnknownSync(Kin.KinMessagesSendInput);
const decodeTurnChanges = Schema.decodeSync(Kin.KinTurnChanges);
const decodeHistory = Schema.decodeSync(Kin.KinChatHistoryInput);

const decodePin = Schema.decodeUnknownSync(Kin.KinChatPin);
const encodePin = Schema.encodeSync(Kin.KinChatPin);

it("encodes a hidden pin without source or author metadata", () => {
  const value = {
    _tag: "hidden",
    pinId: "kin-chat-pin-8e592342",
    title: "Juniper Cold Chain",
    key: "P-5",
    pinnedBy: "Rhea",
    pinnedAt: at,
    total: 73451,
  };
  const decoded = decodePin(value);
  expect(encodePin(decoded)).toEqual({
    _tag: "hidden",
    pinId: value.pinId,
  });
});

describe("Kin chat contracts", () => {
  it.each(Object.entries(samples))("round-trips %s", (name, values) => {
    const schema: Schema.Codec<unknown> = Kin[name as SchemaName];
    const decode = Schema.decodeUnknownSync(schema);
    const encode = Schema.encodeUnknownSync(schema);
    for (const wire of values) {
      const decoded = decode(wire);
      expect(encode(decoded)).toEqual(wire);
      expect(decode(encode(decoded))).toEqual(decoded);
    }
  });

  it("lists at most five of a turn's changes", () => {
    expect(() =>
      decodeTurnChanges({
        count: 6,
        items: Array.from({ length: 6 }, () => turnChange),
        more: 0,
      }),
    ).toThrow();
  });

  it("rejects five message figures", () => {
    expect(() =>
      decodeMessage({ ...message, embeds: Array.from({ length: 5 }, () => ({ ...visualEmbed })) }),
    ).toThrow();
  });

  it("discards a client-supplied author", () => {
    const payload: unknown = { ...send, author: authors[1] };
    expect(decodeSend(payload)).toEqual(send);
  });

  it.each(["", "  \n ", "a\u0000b"])("rejects send body %j", (body) => {
    expect(() => decodeSend({ ...send, body })).toThrow();
  });

  it("rejects a body past the wire's bound", () => {
    expect(() => decodeSend({ ...send, body: "x".repeat(1_000_001) })).toThrow();
  });

  it("sends a person's long message whole, past the 16,000 characters once refused", () => {
    const body = "Invented notes from the site visit. ".repeat(1500);
    expect(decodeSend({ ...send, body }).body).toBe(body);
  });

  it.each([
    { schema: Kin.KinChat, value: { ...chat, title: "a\u0000b" } },
    { schema: Kin.KinOrg, value: { ...org, name: "a\u0000b" } },
    { schema: Kin.KinPerson, value: { ...person, displayName: "a\u0000b" } },
    { schema: Kin.KinPerson, value: { ...person, githubLogin: "a\u0000b" } },
    { schema: Kin.KinAgent, value: { ...agent, displayName: "a\u0000b" } },
    { schema: Kin.KinWidget, value: { ...widget, type: "a\u0000b" } },
    { schema: Kin.KinWidget, value: { ...widget, feed: { kind: "a\u0000b", key: "key" } } },
    { schema: Kin.KinWidget, value: { ...widget, feed: { kind: "kind", key: "a\u0000b" } } },
    ...["title", "model", "lastError"].map((field) => ({
      schema: Kin.KinTaskCardState,
      value: { ...task, [field]: "a\u0000b" },
    })),
    { schema: KinCheckRun, value: { name: "a\u0000b", required: true, status: "passed" } },
    {
      schema: KinPushRegisterDeviceInput,
      value: {
        orgId: "org",
        token: "a".repeat(64),
        platform: "ios",
        apsEnvironment: "production",
        deviceLabel: "a\u0000b",
      },
    },
    ...["a\u0000b", "a\nb", "a\tb", "a\u0007b", "a\u009fb"].flatMap((label) => [
      { schema: KinListUpdateInput, value: { orgId: "org", list: "dates", rev: 1, name: label } },
      {
        schema: KinListUpdateInput,
        value: { orgId: "org", list: "dates", rev: 1, categoryLabels: { gst: label } },
      },
    ]),
  ])("rejects NUL text %#", ({ schema, value }) => {
    const codec: Schema.Codec<unknown> = schema;
    expect(() => Schema.decodeSync(codec)(value)).toThrow();
  });

  it.each([
    { schema: Kin.KinMessagesReactInput, value: { messageId: "m", emoji: "🦄", on: true } },
    { schema: Kin.KinChoiceCardState, value: { ...choice, options: choiceOptions.slice(0, 1) } },
    { schema: Kin.KinPresence, value: { ...presence, label: "x".repeat(61) } },
  ])("rejects out-of-range values %#", ({ schema, value }) => {
    const codec: Schema.Codec<unknown> = schema;
    expect(() => Schema.decodeSync(codec)(value)).toThrow();
  });

  it("a list update's null still stops a watch once it has crossed the wire as JSON", () => {
    const decode = Schema.decodeUnknownSync(Schema.toCodecJson(KinListUpdateInput));
    const base = { orgId: "org", list: "stock", rev: 1 };
    expect(decode({ ...base, remindOn: null, check: null })).toEqual({
      ...base,
      remindOn: null,
      check: null,
    });
  });

  it.each([0, 101, 1.5])("rejects history limit %s", (limit) => {
    expect(() => decodeHistory({ chatId: "chat-1", beforeSeq: 2, limit })).toThrow();
  });

  it("formats a citable message link", () => {
    expect(
      Kin.kinMessageLink({
        orgId: Kin.KinOrgId.make("org-1"),
        chatId: Kin.KinChatId.make("chat-1"),
        messageId: Kin.KinMessageId.make("message-1"),
      }),
    ).toBe("kin-chat://org-1/chat-1/message-1");
  });

  it("an older client still reads a waiting row and a card with the newer fields", () => {
    const askId = "ask-1";
    const waitingFields = { askId, status: "Waiting" };
    const waitingWithAsk = { ...waitsForRow, ordinaryTurnAsk: activeWakeup, ...waitingFields };
    expect(decodeWaitingBefore(waitingWithAsk)).toStrictEqual(
      decodeWaitingBefore({ ...waiting, widgetId: "widget-1" }),
    );

    const blocks = {
      v: 1,
      show: [],
      ask: [],
      buttons: [{ id: "yes", label: "Ship it", does: "answer" }],
    };
    const card = {
      ...decidedCard,
      detail: "The shipment is ready.",
      options: [choiceOptions[0], { optionId: "other", label: "Reply in words" }],
    };
    const { decidedBy: _decided, replacedBy: _replaced, ...before } = card;
    expect(decodeCardBefore({ ...card, blocks, askId })).toStrictEqual(before);

    const line = { ...message, body: "Asked Rhea in a private chat." };
    const askRef = { askId, personId: "person-1" };
    const lineWithRef = { ...line, askRef };
    expect(decodeMessageBefore(lineWithRef)).toStrictEqual(line);
    const ownerRef = { ...line, askRef: { askId, personId: "person-1", ownerLevel: true } };
    expect(decodeMessageBefore(ownerRef)).toStrictEqual(line);
    expect(decodeMessage(ownerRef)).toStrictEqual(ownerRef);
    expect(decodePersonalRef(ownerRef.askRef)).toStrictEqual(askRef);
    const ownerCard = { ...card, blocks, askId, addressedTo: { kind: "owner_level" } };
    expect(decodeCardBefore(ownerCard)).toStrictEqual(before);
    expect(decodeChoiceCard(ownerCard)).toStrictEqual(ownerCard);

    expect
      .soft(decodeChoiceCard({ ...card, blocks, askId }))
      .toStrictEqual({ ...card, blocks, askId });
    expect.soft(decodeWaitingNew(waitingWithAsk)).toStrictEqual(waitingWithAsk);
    expect.soft(decodeMessage(lineWithRef)).toStrictEqual(lineWithRef);
  });

  it("accepts an older client's send payload with mentions and strips unknown fields", () => {
    const decodeSend = Schema.decodeUnknownSync(Kin.KinMessagesSendInput);
    expect(decodeSend({ ...send, mentions: ["member-2"] })).toStrictEqual(send);
    const decodeSubscribeBefore = Schema.decodeUnknownSync(
      Kin.KinChatSubscribeInput.mapFields(Struct.omit(["acceptEvents"])),
    );
    expect(
      decodeSubscribeBefore({ chatId: "chat-1", acceptEvents: ["reads", "typing"] }),
    ).toStrictEqual({ chatId: "chat-1" });
    const decodeChatBefore = Schema.decodeUnknownSync(
      Kin.KinChat.mapFields(Struct.omit(["defaultAnswerer"])),
    );
    expect(decodeChatBefore({ ...chat, leadAgentId: null, defaultAnswerer: false })).toStrictEqual({
      ...chat,
      leadAgentId: null,
    });
  });

  it("assigns every chat RPC a scope and reserves person access for the private ask read", () => {
    const method = "kin.asks.get";
    for (const rpc of Kin.KinChatRpcs) {
      expect(Kin.KIN_CHAT_RPC_SCOPES[rpc._tag]).toBe(AuthKinChatScope);
    }
    expect(Kin.KIN_CHAT_WS_METHODS).toHaveProperty("asksGet", method);
    expect(Kin.KinAsksGetRpc._tag).toBe(method);
    expect(Kin.KinChatRpcs).toContain(Kin.KinAsksGetRpc);
    expect(Kin.KIN_CHAT_RPC_SCOPES[method]).toBe(AuthKinChatScope);
    expect(
      sessionGrantsScope(
        { authenticated: true, scopes: [AuthKinTasksScope] },
        Kin.KIN_CHAT_RPC_SCOPES[method],
      ),
    ).toBe(false);
    expect(kinRpcAccess(method)).toBe("person");
    expect(KIN_RPC_AGGREGATES[method]).toBe("kin-chat");
    expect(decodeAskReadInput({ askId: "ask-1" })).toStrictEqual({
      askId: "ask-1",
    });
    const result = { askId: "ask-1", chatId: widget.chatId, widget };
    expect(decodeAskReadResult(result)).toStrictEqual(result);
  });
});

const decodeMessageBefore = Schema.decodeUnknownSync(
  Kin.KinMessage.mapFields(Struct.omit(["askRef"])),
);
// The waiting and choice schemas before waitsFor and decidedBy.
const KinWaitingItemBefore = Schema.Struct({
  waitingId: Kin.KinWaitingId,
  orgId: Kin.KinOrgId,
  personId: Kin.KinPersonId,
  chatId: Kin.KinChatId,
  messageId: Schema.NullOr(Kin.KinMessageId),
  widgetId: Schema.NullOr(Kin.KinWidgetId),
  reason: Kin.KinWaitingReason,
  createdAt: IsoDateTime,
  resolvedAt: Schema.NullOr(IsoDateTime),
  resolution: Schema.NullOr(KinTrimmedText),
  question: Schema.optional(Schema.NullOr(KinTrimmedText)),
  ask: Schema.optional(Kin.KinWaitingAsk),
});
const KinChoiceCardStateBefore = Schema.Struct({
  question: KinTrimmedText.check(Schema.isMaxLength(240)),
  detail: Schema.NullOr(KinText.check(Schema.isMaxLength(2000))),
  askedBy: Schema.optionalKey(KinTrimmedText.check(Schema.isMaxLength(500))),
  whileOpen: Schema.optionalKey(KinTrimmedText.check(Schema.isMaxLength(600))),
  options: Schema.Array(Kin.KinChoiceOption).check(Schema.isMinLength(2), Schema.isMaxLength(8)),
  image: Schema.optionalKey(
    Schema.Struct({
      attachmentId: KinTrimmedText,
      mimeType: KinTrimmedText.check(Schema.isMaxLength(100)),
    }),
  ),
  send: Schema.optionalKey(Kin.KinSendCard),
  replaced: Schema.optionalKey(Schema.Literal(true)),
  untilAnswered: Schema.optionalKey(Schema.Literal(true)),
  outcome: Schema.optionalKey(
    Schema.Struct({
      title: KinTrimmedText.check(Schema.isMaxLength(120)),
      text: KinText.check(Schema.isMaxLength(600)),
      undone: Schema.optionalKey(
        Schema.Struct({
          personId: Kin.KinPersonId,
          name: KinTrimmedText.check(Schema.isMaxLength(200)),
          at: IsoDateTime,
        }),
      ),
    }),
  ),
  answer: Schema.NullOr(
    Schema.Struct({
      optionId: KinTrimmedText,
      personId: Kin.KinPersonId,
      via: Schema.Literals(["tap", "reaction"]),
      emoji: Schema.NullOr(Kin.KinReactionEmoji),
      answeredAt: IsoDateTime,
    }),
  ),
});
const decodeWaitingBefore = Schema.decodeUnknownSync(KinWaitingItemBefore);
const decodeCardBefore = Schema.decodeUnknownSync(KinChoiceCardStateBefore);

const isInboxInput = Schema.is(Kin.KinChatsSubscribeInput);
const isInboxEvent = Schema.is(Kin.KinChatListEvent);

it("requires the inbox checkpoint fields on the wire", () => {
  expect(isInboxInput({})).toBe(false);
  expect(isInboxInput({ resumeFrom: null })).toBe(true);
  expect(isInboxEvent({ _tag: "snapshot", chats: [], waiting: [] })).toBe(false);
  expect(isInboxEvent({ _tag: "snapshot", chats: [], waiting: [], cursor: null })).toBe(true);
});

const decodeSendCard = Schema.decodeUnknownSync(Kin.KinSendCard);
// A phone build from before this decodes the card with its old bounds.
const isWithinOldBounds = Schema.is(
  Schema.Struct({
    to: Schema.Array(Schema.String).check(Schema.isMaxLength(50)),
    body: Schema.String.check(Schema.isMaxLength(24_000)),
  }),
);

it("carries a send card as wide and as long as its provider takes", () => {
  const decode = decodeSendCard;
  const wide = {
    ...sendCard,
    to: Array.from({ length: 60 }, (_, index) => `buyer${index}@lumen.example`),
    cc: Array.from({ length: 60 }, (_, index) => `buyer${index}@juniper.example`),
    subject: "Quarterly figures ".repeat(40),
    body: "The figures are below.\n".repeat(2_000),
    attachments: Array.from({ length: 12 }, (_, index) => ({
      name: `INV-${index}.pdf`,
      label: null,
      bytes: 1200,
    })),
  };
  expect(decode(wide)).toEqual(wide);
  // It fails there, so that phone doesn't draw this one card; the chat and other cards show.
  expect(isWithinOldBounds(wide)).toBe(false);
  expect(isWithinOldBounds(sendCard)).toBe(true);
});
