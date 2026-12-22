import { STORED_ID } from "./avalonStoredIds.ts";
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import * as Avalon from "./avalonChat.ts";
import { AVALON_FIGURE_SCHEME, AVALON_MESSAGE_PAGES_MAX } from "./avalonEmbed.ts";
import { AvalonCheckRun } from "./avalonApprovals.ts";
import { AvalonListUpdateInput } from "./avalonFinance.ts";
import { AvalonPushRegisterDeviceInput } from "./avalonPush.ts";
import { AuthAvalonChatScope, AuthAvalonTasksScope, sessionGrantsScope } from "./auth.ts";
import { AVALON_RPC_AGGREGATES, avalonRpcAccess } from "./avalonRpcs.ts";
import { IsoDateTime, AvalonText, AvalonTrimmedText } from "./baseSchemas.ts";

const at = "2026-11-07T00:00:00.000Z";
const person = {
  personId: "person-1",
  orgId: "org-1",
  handle: "owner",
  displayName: "Owner",
  githubLogin: null,
};
const org = { orgId: "org-1", name: "Avalon", createdAt: at };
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
      url: "/api/avalon/outside-media/a",
      load: "auto",
      kind: "media",
    },
    { address: "https://cdn.example/b.png", load: "tap", kind: "media" },
    {
      address: "https://cdn.example/c.png",
      url: "/api/avalon/outside-media/c",
      load: "tap",
      kind: "media",
    },
  ],
};
const decodeMessage = Schema.decodeUnknownSync(Avalon.AvalonMessage);
const decodeChoiceCard = Schema.decodeUnknownSync(Avalon.AvalonChoiceCardState);
const decodeWaitingNew = Schema.decodeUnknownSync(Avalon.AvalonWaitingItem);
const decodePersonalRef = Schema.decodeUnknownSync(
  Schema.Struct({ askId: Avalon.AvalonAskId, personId: Avalon.AvalonPersonId }),
);
const decodeAskReadInput = Schema.decodeSync(Avalon.AvalonAsksGetRpc.payloadSchema);
const decodeAskReadResult = Schema.decodeUnknownSync(Avalon.AvalonAsksGetRpc.successSchema);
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
  [K in keyof typeof Avalon]: (typeof Avalon)[K] extends Schema.Top ? K : never;
}[keyof typeof Avalon];

const turnChange = {
  key: "W-25",
  title: "Invented pricing page",
  what: "given to Finance",
  change: { agentId: "agent-1", seq: 12 },
  undoable: true,
  undone: false,
};
const pinId = `${STORED_ID.attachmentDash}pin-8e592342`;
const pinsInput = { orgId: STORED_ID.defaultOrg, chatId: `${STORED_ID.attachmentDash}13ad6ddc` };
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
  AvalonText: ["", "Hello\nworld", "  Markdown  "],
  AvalonTrimmedText: ["Avalon", "Owner name"],
  AvalonLabelText: ["GST", "Travel & stay"],
  AvalonOrgId: ["org-1"],
  AvalonPersonId: ["person-1"],
  AvalonAgentId: ["agent-1"],
  AvalonAskId: ["ASK-1"],
  AvalonAskRefEnded: [
    { ending: "answered", at: "2026-12-01T09:00:00.000Z" },
    { ending: "expired", at: "2026-12-09T00:00:00.000Z" },
  ],
  AvalonAskRefAsked: [
    { agent: "Chief", what: "payment" },
    { agent: "Chief", what: "action" },
  ],
  AvalonToolLapsed: [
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
  AvalonChatId: ["chat-1"],
  AvalonMemberId: ["member-1"],
  AvalonMessageId: ["message-1"],
  AvalonMessageRelay: [
    { kind: "sent_by", agentId: "agent-1" },
    { kind: "reply_from", agentId: "agent-1" },
  ],
  AvalonMessageOrigin: [{ agentId: "agent-1", chatId: "chat-1", messageId: "message-1" }],
  AvalonMessageWhen: [
    { at: "2026-11-17T04:30:00.000Z", zone: "Asia/Kolkata", text: "10:00 their time" },
  ],
  AvalonTurnChange: [turnChange],
  AvalonTurnChanges: [
    { count: 0, items: [], more: 0 },
    { count: 7, items: Array.from({ length: 5 }, () => turnChange), more: 2 },
  ],
  AvalonWidgetId: ["widget-1"],
  AvalonWaitingId: ["waiting-1"],
  AvalonWakeupId: ["wakeup-1"],
  AvalonChatKind: Avalon.AvalonChatKind.literals,
  AvalonRole: Avalon.AvalonRole.literals,
  AvalonAgentRole: Avalon.AvalonAgentRole.literals,
  AvalonAgentIntent: Avalon.AvalonAgentIntent.literals,
  AvalonMessageKind: Avalon.AvalonMessageKind.literals,
  AvalonMessageStatus: Avalon.AvalonMessageStatus.literals,
  AvalonWidgetClass: Avalon.AvalonWidgetClass.literals,
  AvalonNativeCardType: Avalon.AvalonNativeCardType.literals,
  AvalonWaitingReason: Avalon.AvalonWaitingReason.literals,
  AvalonReactionEmoji: Avalon.AvalonReactionEmoji.literals,
  AvalonReaction: [reaction, { ...reaction, emoji: "❤️", removedAt: at }],
  AvalonChoiceOption: [...choiceOptions, { optionId: "later", label: "Later" }],
  AvalonSendTry: [{ tryId: "ask-1", at }],
  AvalonSendAnswer: [
    { status: "elsewhere", personId: "mira", name: "Mira", agentId: "chief", agent: "Chief" },
    { status: "archived", personId: "mira", name: "Mira", agentId: "chief", agent: "Chief" },
  ],
  AvalonSendCard: [
    sendCard,
    { ...sendCard, outcome: { state: "failed", reason: "Google refused.", at } },
    { ...sendCard, mayHaveGone: { tryId: "ask-1", at } },
    { ...sendCard, action: "call", calendarDelete: true },
  ],
  AvalonChoiceCardState: [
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
  AvalonPresenceState: Avalon.AvalonPresenceState.literals,
  AvalonPresence: [presence, { ...presence, wakeupId: null, state: "seen", label: null }],
  AvalonDraft: [draft],
  AvalonOrg: [org],
  AvalonPersonAccess: ["owner", "co_owner", "member"],
  AvalonRoleTag: ["tech", "front-end", "q4"],
  AvalonRoleTags: [[], ["tech", "sales"]],
  AvalonPerson: [person, { ...person, githubLogin: "owner" }, { ...person, access: "co_owner" }],
  AvalonAgent: [agent],
  AvalonChat: [chat],
  AvalonPrincipal: principals,
  AvalonChatMember: [member, { ...member, pinnedAt: at }],
  AvalonAuthor: authors,
  AvalonMessage: [
    {
      ...message,
      body: `![This week](${AVALON_FIGURE_SCHEME}f_test000001)`,
      embeds: Array.from({ length: AVALON_MESSAGE_PAGES_MAX }, (_, i) => ({
        ...visualEmbed,
        attachmentId: `figure-${i}`,
      })),
    },
    ...authors.map((author) => ({ ...message, author })),
    { ...message, changeSeq: 2, clientMessageId: "pending" },
    { ...message, body: "", status: "deleted", withdrawn: { why: "The client paid", at } },
    { ...message, progress: true },
  ],
  AvalonMessageWithdrawn: [
    { why: "The client paid", at },
    { why: "The client paid", at, said: "Lumen Grove still owes INV-14." },
  ],
  AvalonWidget: [
    widget,
    { ...widget, widgetClass: "generated", source: { threadId: "thread-1", itemId: "item-1" } },
    { ...widget, widgetClass: "live", feed: { kind: "build", key: "build-1" } },
  ],
  AvalonTaskCardCancelInput: [{ widgetId: "widget-1" }],
  AvalonTaskCardSteerInput: [{ widgetId: "widget-1", text: "Check the narrow layout." }],
  AvalonTaskCardState: [
    task,
    { ...task, workKey: "W-12", workRecordId: "rec-12", progress: "Reading the spec" },
    { ...task, status: "failed", failure: "model_not_offered" },
  ],
  AvalonTaskFailure: ["model_not_offered", "signed_out", "unreachable", "usage_limit"],
  AvalonWaitingAsk: [
    {
      agent: "Finance",
      default: "Same rate",
      by: at,
      revision: 1,
      options: [{ optionId: "option-1", label: "Same rate" }],
    },
    { agent: "Finance", default: null, by: at, revision: 2, options: [] },
  ],
  AvalonWaitingItem: [
    waiting,
    { ...waiting, messageId: null, widgetId: "widget-1", resolvedAt: at, resolution: "superseded" },
    waitsForRow,
    { ...waiting, ordinaryTurnAsk: activeWakeup },
  ],
  AvalonChatPreview: [{ gist: "Approve the venue deposit", brief: true }],
  AvalonChatSummary: [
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
  AvalonInboxGroup: [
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
  AvalonChatListEvent: [
    { _tag: "snapshot", chats: [summary], waiting: [waiting], cursor: null },
    { _tag: "chat", chat: summary, cursor: "sample" },
    { _tag: "waiting", item: waiting, cursor: null },
  ],
  AvalonChatStreamEvent: [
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
  AvalonOrgsListInput: [{}],
  AvalonOrgsListResult: [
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
  AvalonChatsSubscribeInput: [
    { resumeFrom: null },
    { orgId: "org-1", resumeFrom: "sample" },
    { acceptPreview: true, resumeFrom: null },
    { acceptPreview: true, acceptCompact: true, resumeFrom: null },
  ],
  AvalonChatsCreateDirectInput: [{ orgId: "org-1", agentId: "agent-1" }],
  AvalonChatsWithPersonInput: [{ orgId: "org-1", personId: "person-1" }],
  AvalonGroupTitle: ["Launch"],
  AvalonChatsCreateGroupInput: [
    { orgId: "org-1", title: "Launch", agentIds: ["agent-1"], personIds: ["person-2"] },
    { orgId: "org-1", title: "Leads", agentIds: ["agent-1", "agent-2"], personIds: [] },
  ],
  AvalonChatMembersInput: [{ chatId: "chat-1" }],
  AvalonChatMembersResult: [
    {
      chat: { ...chat, kind: "team_group", title: "Launch", leadAgentId: "agent-1" },
      members: [{ ...member, displayName: "Priya" }],
    },
  ],
  AvalonGroupAddMemberInput: [
    { chatId: "chat-1", principal: { _tag: "agent", agentId: "agent-2" } },
    { chatId: "chat-1", principal: { _tag: "person", personId: "person-2" } },
    { chatId: "chat-1", principal: { _tag: "person", personId: "person-2" }, showEarlier: true },
  ],
  AvalonGroupRemoveMemberInput: [{ chatId: "chat-1", memberId: "member-2" }],
  AvalonGroupSetLeadInput: [
    { chatId: "chat-1", agentId: "agent-2" },
    { chatId: "chat-1", agentId: null },
  ],
  AvalonGroupRenameInput: [{ chatId: "chat-1", title: "Launch week" }],
  AvalonGroupDeleteInput: [{ chatId: "chat-1" }],
  AvalonGroupDone: [{}],
  AvalonGroupSetCompanyInput: [
    { orgId: "org-1", leadAgentId: "agent-1" },
    { orgId: "org-1", leadAgentId: null },
  ],
  AvalonGroupSetCompanyResult: [{ chat: null }],
  AvalonChatSubscribeEventTag: ["reads", "typing"],
  AvalonChatSubscribeInput: [
    { chatId: "chat-1" },
    { chatId: "chat-1", afterSeq: 0 },
    { chatId: "chat-1", afterSeq: 1, afterChangeSeq: 2 },
    { chatId: "chat-1", acceptEvents: ["reads", "typing"] },
  ],
  AvalonChatPinId: [pinId],
  AvalonChatPin: [
    ...livePins,
    { ...pinMeta, _tag: "gone" },
    { _tag: "gone", pinId },
    { _tag: "hidden", pinId },
  ],
  AvalonChatPinsInput: [pinsInput],
  AvalonChatPinInput: [{ ...pinsInput, key: "P-73" }],
  AvalonChatUnpinInput: [{ ...pinsInput, pinId }],
  AvalonChatPinsResult: [{ pins: [] }, { pins: livePins }],
  AvalonChatHistoryInput: [{ chatId: "chat-1", beforeSeq: 2, limit: 100 }],
  AvalonChatHistoryResult: [
    { messages: [message], widgets: [widget], hasMore: false },
    { messages: [message], widgets: [widget], hasMore: false, reactions: [reaction] },
    { messages: [withOutside, message], widgets: [], hasMore: false },
  ],
  AvalonMessagesSendInput: [send, { ...send, replyTo: "message-1" }],
  AvalonMessagesMarkReadInput: [{ chatId: "chat-1", seq: 1 }],
  AvalonMessagesMarkReadResult: [{}],
  AvalonWidgetsActInput: [
    { widgetId: "widget-1", revision: 1, actionId: "open", clientActionId: "action-1" },
    {
      widgetId: "widget-1",
      revision: 1,
      actionId: "choose",
      value: { choice: 1 },
      clientActionId: "action-2",
    },
  ],
  AvalonMessagesReactInput: [
    { messageId: "message-1", emoji: "👍", on: true },
    { messageId: "message-1", emoji: "👀", on: false },
  ],
  AvalonChatsMuteInput: [
    { chatId: "chat-1", muted: true },
    { chatId: "chat-1", muted: false },
  ],
  AvalonChatsPinInput: [
    { chatId: "chat-1", pinned: true },
    { chatId: "chat-1", pinned: false },
  ],
  AvalonChatsMarkUnreadInput: [{ chatId: "chat-1" }],
  AvalonChatsMarkUnreadResult: [{}],
  AvalonChatsClearInput: [{ chatId: "chat-1" }, { chatId: "chat-1", preview: true }],
  AvalonChatsClearResult: [{}, { keptFiles: 2 }],
  AvalonAgentMessageBody: ["Hello"],
  AvalonAttachment: [
    {
      type: "image",
      id: `${STORED_ID.attachmentDash}1`,
      name: "kite.png",
      mimeType: "image/png",
      sizeBytes: 12,
    },
    {
      type: "file",
      id: `${STORED_ID.attachmentDash}2`,
      name: "list.txt",
      mimeType: "text/plain",
      sizeBytes: 3,
    },
  ],
  AvalonDocSectionId: ["top", "pricing", "launch-plan-2"],
  AvalonMessageRefInput: [
    { _tag: "doc", key: "D-3", version: 2, section: "pricing" },
    { _tag: "doc", key: "D-3", version: 1, section: null },
  ],
  AvalonMessageLinkTarget: [
    { _tag: "chat", chatId: "chat-finance" },
    { _tag: "person", personId: "person-zoya" },
    { _tag: "record", key: "INV-1", kind: "entry" },
    { _tag: "settings" },
  ],
  AvalonFileId: ["F-1", "F-1204"],
  AvalonMessageFileRef: [{ id: "F-12" }],
  AvalonMessageFileChip: [
    { _tag: "open", id: "F-12", name: "Brief.md", path: "Clients › Harbourline", kind: "file" },
    { _tag: "trashed", id: "F-12", name: "Brief.md", daysLeft: 29, restorable: true },
    { _tag: "gone", id: "F-12" },
    { _tag: "locked", id: "F-12" },
  ],
  AvalonMessageLink: [
    { text: "W-1", to: { _tag: "record", key: "W-1", kind: "task" }, note: "Logo files · Open" },
    { text: "Finance", to: { _tag: "chat", chatId: "chat-finance" }, note: null },
  ],
  AvalonMessageRef: [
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
  AvalonLeadInterruptInput: [{ orgId: "org-1", wakeupId: "wakeup-1" }],
  AvalonLeadInterruptResult: [{ interrupted: true }, { interrupted: false }],
  AvalonChatStopAllInput: [{ chatId: "chat-1" }, { chatId: "chat-1", messageId: "msg-1" }],
  AvalonChatStopAllResult: [{ interrupted: 2, cancelled: 1 }],
  AvalonChatReadMark: [{ memberId: "member-1", seq: 3 }],
  AvalonChatTypingInput: [{ chatId: "chat-1" }, { chatId: "chat-1", typing: false }],
  AvalonChatTypingResult: [{}],
  AvalonChatWorkingResult: [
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
  AvalonChatError: [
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
      _tag: "AvalonChatError",
      reason,
      message: "Cannot do that",
    }))
    .concat({
      _tag: "AvalonChatError",
      reason: "conflict",
      message: "Tick first",
      mayHaveGone: { tryId: "ask-1", at },
    })
    .concat({
      _tag: "AvalonChatError",
      reason: "unavailable",
      message: "Paused, but some work could not be stopped",
      stillRunning: { agents: ["agent-1", "agent-2"], other: true },
    }),
  AvalonStillRunning: [
    { agents: [], other: true },
    { agents: ["agent-1", "agent-2"], other: false },
    { agents: ["agent-1"], other: false, hiddenAgents: 2 },
  ],
  AvalonChatTaskState: ["open", "doing", "waiting", "done", "dropped"],
  AvalonChatTaskRef: [
    {
      key: "W-12",
      title: "Fix deploy",
      state: "open",
      dueAt: at,
      dueAllDay: false,
      late: false,
      closedAt: null,
      steps: { done: 1, total: 3 },
    },
    {
      key: "W-12",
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
  AvalonChatRecordRef: [{ registerId: "purchase_orders", key: "PO-1", title: "Spring order" }],
  AvalonDocMessageRefInput: [
    { _tag: "doc", key: "D-12", version: 1, section: null },
    { _tag: "doc", key: "D-12", version: 2, section: "terms" },
  ],
  AvalonRecordMessageRefInput: [{ _tag: "record", key: "INV-16" }],
  AvalonSpaceMessageRefInput: [
    { _tag: "space", space: "tasks" },
    { _tag: "space", space: "money", page: "invoices" },
  ],
  AvalonDocMessageRef: [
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
  AvalonRecordMessageRef: [
    { _tag: "record", key: "W-4", title: "Send revised brief", kind: "task" },
    {
      _tag: "record",
      key: "INV-16",
      title: "April retainer",
      kind: "entry",
      number: "INV/26-27/016",
    },
  ],
  AvalonSpaceMessageRef: [
    { _tag: "space", space: "tasks", title: "Tasks" },
    { _tag: "space", space: "money", page: "invoices", title: "Money" },
  ],
} satisfies Record<SchemaName, ReadonlyArray<unknown>>;

const decodeSend = Schema.decodeUnknownSync(Avalon.AvalonMessagesSendInput);
const decodeTurnChanges = Schema.decodeSync(Avalon.AvalonTurnChanges);
const decodeHistory = Schema.decodeSync(Avalon.AvalonChatHistoryInput);

const decodePin = Schema.decodeUnknownSync(Avalon.AvalonChatPin);
const encodePin = Schema.encodeSync(Avalon.AvalonChatPin);

it("encodes a hidden pin without source or author metadata", () => {
  const value = {
    _tag: "hidden",
    pinId: `${STORED_ID.attachmentDash}pin-8e592342`,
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

describe("Avalon chat contracts", () => {
  it.each(Object.entries(samples))("round-trips %s", (name, values) => {
    const schema: Schema.Codec<unknown> = Avalon[name as SchemaName];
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
    { schema: Avalon.AvalonChat, value: { ...chat, title: "a\u0000b" } },
    { schema: Avalon.AvalonOrg, value: { ...org, name: "a\u0000b" } },
    { schema: Avalon.AvalonPerson, value: { ...person, displayName: "a\u0000b" } },
    { schema: Avalon.AvalonPerson, value: { ...person, githubLogin: "a\u0000b" } },
    { schema: Avalon.AvalonAgent, value: { ...agent, displayName: "a\u0000b" } },
    { schema: Avalon.AvalonWidget, value: { ...widget, type: "a\u0000b" } },
    { schema: Avalon.AvalonWidget, value: { ...widget, feed: { kind: "a\u0000b", key: "key" } } },
    { schema: Avalon.AvalonWidget, value: { ...widget, feed: { kind: "kind", key: "a\u0000b" } } },
    ...["title", "model", "lastError"].map((field) => ({
      schema: Avalon.AvalonTaskCardState,
      value: { ...task, [field]: "a\u0000b" },
    })),
    { schema: AvalonCheckRun, value: { name: "a\u0000b", required: true, status: "passed" } },
    {
      schema: AvalonPushRegisterDeviceInput,
      value: {
        orgId: "org",
        token: "a".repeat(64),
        platform: "ios",
        apsEnvironment: "production",
        deviceLabel: "a\u0000b",
      },
    },
    ...["a\u0000b", "a\nb", "a\tb", "a\u0007b", "a\u009fb"].flatMap((label) => [
      {
        schema: AvalonListUpdateInput,
        value: { orgId: "org", list: "dates", rev: 1, name: label },
      },
      {
        schema: AvalonListUpdateInput,
        value: { orgId: "org", list: "dates", rev: 1, categoryLabels: { gst: label } },
      },
    ]),
  ])("rejects NUL text %#", ({ schema, value }) => {
    const codec: Schema.Codec<unknown> = schema;
    expect(() => Schema.decodeSync(codec)(value)).toThrow();
  });

  it.each([
    { schema: Avalon.AvalonMessagesReactInput, value: { messageId: "m", emoji: "🦄", on: true } },
    {
      schema: Avalon.AvalonChoiceCardState,
      value: { ...choice, options: choiceOptions.slice(0, 1) },
    },
    { schema: Avalon.AvalonPresence, value: { ...presence, label: "x".repeat(61) } },
  ])("rejects out-of-range values %#", ({ schema, value }) => {
    const codec: Schema.Codec<unknown> = schema;
    expect(() => Schema.decodeSync(codec)(value)).toThrow();
  });

  it("a list update's null still stops a watch once it has crossed the wire as JSON", () => {
    const decode = Schema.decodeUnknownSync(Schema.toCodecJson(AvalonListUpdateInput));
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
      Avalon.avalonMessageLink({
        orgId: Avalon.AvalonOrgId.make("org-1"),
        chatId: Avalon.AvalonChatId.make("chat-1"),
        messageId: Avalon.AvalonMessageId.make("message-1"),
      }),
    ).toBe(`${STORED_ID.chatLink}org-1/chat-1/message-1`);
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
    const decodeSend = Schema.decodeUnknownSync(Avalon.AvalonMessagesSendInput);
    expect(decodeSend({ ...send, mentions: ["member-2"] })).toStrictEqual(send);
    const decodeSubscribeBefore = Schema.decodeUnknownSync(
      Avalon.AvalonChatSubscribeInput.mapFields(Struct.omit(["acceptEvents"])),
    );
    expect(
      decodeSubscribeBefore({ chatId: "chat-1", acceptEvents: ["reads", "typing"] }),
    ).toStrictEqual({ chatId: "chat-1" });
    const decodeChatBefore = Schema.decodeUnknownSync(
      Avalon.AvalonChat.mapFields(Struct.omit(["defaultAnswerer"])),
    );
    expect(decodeChatBefore({ ...chat, leadAgentId: null, defaultAnswerer: false })).toStrictEqual({
      ...chat,
      leadAgentId: null,
    });
  });

  it("assigns every chat RPC a scope and reserves person access for the private ask read", () => {
    const method = "avalon.asks.get";
    for (const rpc of Avalon.AvalonChatRpcs) {
      expect(Avalon.AVALON_CHAT_RPC_SCOPES[rpc._tag]).toBe(AuthAvalonChatScope);
    }
    expect(Avalon.AVALON_CHAT_WS_METHODS).toHaveProperty("asksGet", method);
    expect(Avalon.AvalonAsksGetRpc._tag).toBe(method);
    expect(Avalon.AvalonChatRpcs).toContain(Avalon.AvalonAsksGetRpc);
    expect(Avalon.AVALON_CHAT_RPC_SCOPES[method]).toBe(AuthAvalonChatScope);
    expect(
      sessionGrantsScope(
        { authenticated: true, scopes: [AuthAvalonTasksScope] },
        Avalon.AVALON_CHAT_RPC_SCOPES[method],
      ),
    ).toBe(false);
    expect(avalonRpcAccess(method)).toBe("person");
    expect(AVALON_RPC_AGGREGATES[method]).toBe("avalon-chat");
    expect(decodeAskReadInput({ askId: "ask-1" })).toStrictEqual({
      askId: "ask-1",
    });
    const result = { askId: "ask-1", chatId: widget.chatId, widget };
    expect(decodeAskReadResult(result)).toStrictEqual(result);
  });
});

const decodeMessageBefore = Schema.decodeUnknownSync(
  Avalon.AvalonMessage.mapFields(Struct.omit(["askRef"])),
);
// The waiting and choice schemas before waitsFor and decidedBy.
const AvalonWaitingItemBefore = Schema.Struct({
  waitingId: Avalon.AvalonWaitingId,
  orgId: Avalon.AvalonOrgId,
  personId: Avalon.AvalonPersonId,
  chatId: Avalon.AvalonChatId,
  messageId: Schema.NullOr(Avalon.AvalonMessageId),
  widgetId: Schema.NullOr(Avalon.AvalonWidgetId),
  reason: Avalon.AvalonWaitingReason,
  createdAt: IsoDateTime,
  resolvedAt: Schema.NullOr(IsoDateTime),
  resolution: Schema.NullOr(AvalonTrimmedText),
  question: Schema.optional(Schema.NullOr(AvalonTrimmedText)),
  ask: Schema.optional(Avalon.AvalonWaitingAsk),
});
const AvalonChoiceCardStateBefore = Schema.Struct({
  question: AvalonTrimmedText.check(Schema.isMaxLength(240)),
  detail: Schema.NullOr(AvalonText.check(Schema.isMaxLength(2000))),
  askedBy: Schema.optionalKey(AvalonTrimmedText.check(Schema.isMaxLength(500))),
  whileOpen: Schema.optionalKey(AvalonTrimmedText.check(Schema.isMaxLength(600))),
  options: Schema.Array(Avalon.AvalonChoiceOption).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(8),
  ),
  image: Schema.optionalKey(
    Schema.Struct({
      attachmentId: AvalonTrimmedText,
      mimeType: AvalonTrimmedText.check(Schema.isMaxLength(100)),
    }),
  ),
  send: Schema.optionalKey(Avalon.AvalonSendCard),
  replaced: Schema.optionalKey(Schema.Literal(true)),
  untilAnswered: Schema.optionalKey(Schema.Literal(true)),
  outcome: Schema.optionalKey(
    Schema.Struct({
      title: AvalonTrimmedText.check(Schema.isMaxLength(120)),
      text: AvalonText.check(Schema.isMaxLength(600)),
      undone: Schema.optionalKey(
        Schema.Struct({
          personId: Avalon.AvalonPersonId,
          name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
          at: IsoDateTime,
        }),
      ),
    }),
  ),
  answer: Schema.NullOr(
    Schema.Struct({
      optionId: AvalonTrimmedText,
      personId: Avalon.AvalonPersonId,
      via: Schema.Literals(["tap", "reaction"]),
      emoji: Schema.NullOr(Avalon.AvalonReactionEmoji),
      answeredAt: IsoDateTime,
    }),
  ),
});
const decodeWaitingBefore = Schema.decodeUnknownSync(AvalonWaitingItemBefore);
const decodeCardBefore = Schema.decodeUnknownSync(AvalonChoiceCardStateBefore);

const isInboxInput = Schema.is(Avalon.AvalonChatsSubscribeInput);
const isInboxEvent = Schema.is(Avalon.AvalonChatListEvent);

it("requires the inbox checkpoint fields on the wire", () => {
  expect(isInboxInput({})).toBe(false);
  expect(isInboxInput({ resumeFrom: null })).toBe(true);
  expect(isInboxEvent({ _tag: "snapshot", chats: [], waiting: [] })).toBe(false);
  expect(isInboxEvent({ _tag: "snapshot", chats: [], waiting: [], cursor: null })).toBe(true);
});

const decodeSendCard = Schema.decodeUnknownSync(Avalon.AvalonSendCard);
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
