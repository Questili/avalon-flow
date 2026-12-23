import { describe, expect, it } from "vite-plus/test";

import { avalonChoiceActInput } from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import {
  AuthOrchestrationOperateScope,
  EnvironmentAuthorizationError,
  EnvironmentId,
  AVALON_CHOICE_CARD_ACTION,
  AvalonChatError,
  AvalonOrgId,
  AvalonWidgetId,
  type AvalonPushTopic,
  STORED_ID,
} from "@t3tools/contracts";

import { AVALON_NOTIFICATION_CATEGORIES } from "./avalonCategories";
import {
  AVALON_DEFAULT_ACTION_IDENTIFIER,
  avalonActionDelivery,
  avalonNotificationRoute,
  avalonClearedChat,
  avalonRefusedActionAlert,
  avalonDeliveredTopics,
  avalonIsSilentPush,
  avalonIncomingSettled,
  avalonReconcileRemovals,
  avalonSettledNotificationIds,
  avalonWithdrawal,
  avalonWithdrawnIds,
} from "./avalonPushPayload";

const chatLink = `/kin/env-1/${STORED_ID.defaultOrg}/chats/chat-1`;
const deferral = {
  kin: 1,
  orgId: STORED_ID.defaultOrg,
  chatId: "chat-1",
  widgetId: `deferral:${STORED_ID.defaultOrg}:item-7`,
  revision: 3,
  deepLink: chatLink,
};

function response(input: {
  readonly data: unknown;
  readonly action?: string;
  readonly category?: string | null;
  readonly identifier?: string;
  readonly date?: number;
}) {
  return {
    actionIdentifier: input.action ?? AVALON_DEFAULT_ACTION_IDENTIFIER,
    notification: {
      ...(input.date === undefined ? {} : { date: input.date }),
      request: {
        identifier: input.identifier ?? "note-1",
        content: { data: input.data, categoryIdentifier: input.category ?? null },
      },
    },
  };
}

describe("avalonNotificationRoute", () => {
  it.each([
    [
      "a message",
      { kin: 1, orgId: STORED_ID.defaultOrg, chatId: "chat-1", deepLink: chatLink },
      chatLink,
    ],
    [
      "an encoded host id",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env%201/${STORED_ID.defaultOrg}/chats/c%2F1`,
      },
      `/kin/env%201/${STORED_ID.defaultOrg}/chats/c%2F1`,
    ],
    [
      "an old host’s approval push naming a chat, to the company’s Chats",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        chatId: "chat-1",
        pendingActionId: "act-1",
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/actions/act-1`,
      },
      `/kin/env-1/${STORED_ID.defaultOrg}/chats`,
    ],
    [
      "an old host’s approval push without a chat, to the company’s Chats",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/actions/act-1`,
      },
      `/kin/env-1/${STORED_ID.defaultOrg}/chats`,
    ],
    [
      "an already-delivered approval-settings push, to the company’s Chats",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/approvals`,
      },
      `/kin/env-1/${STORED_ID.defaultOrg}/chats`,
    ],
    [
      "a device linked to the person",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/people/zoya/devices`,
      },
      `/kin/env-1/${STORED_ID.defaultOrg}/people/zoya/devices`,
    ],
    ["JSON-encoded data", JSON.stringify(deferral), chatLink],
    // Each lead's DM and each group is its own chat, so each push opens its own chat.
    [
      "a lead's DM",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        chatId: "7ae13b6f-1a49-4bb5-ac5c-6ac6b4300978",
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/chats/7ae13b6f-1a49-4bb5-ac5c-6ac6b4300978`,
      },
      `/kin/env-1/${STORED_ID.defaultOrg}/chats/7ae13b6f-1a49-4bb5-ac5c-6ac6b4300978`,
    ],
    [
      "a group",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        chatId: "c1f0e2d4-group",
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/chats/c1f0e2d4-group`,
      },
      `/kin/env-1/${STORED_ID.defaultOrg}/chats/c1f0e2d4-group`,
    ],
    // What it is about opens over its chat, so Back from it, or a gone entry, lands in the chat.
    [
      "a card, to its message in the chat",
      { ...deferral, subject: { _tag: "message", messageId: "msg 7" } },
      `${chatLink}?message=msg%207`,
    ],
    [
      "a task's chat, to the message its landing names",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        chatId: "chat-1",
        deepLink: chatLink,
        landing: { _tag: "chat", chatId: "chat-1", messageId: "msg-9" },
      },
      `${chatLink}?message=msg-9`,
    ],
    [
      "a chat recap, to the first unread instead of the last message's record",
      {
        ...deferral,
        subject: { _tag: "record", kind: "task", key: "W-4" },
        landing: { _tag: "chat", chatId: "chat-1", messageId: "msg-1" },
      },
      `${chatLink}?message=msg-1`,
    ],
    [
      "a chat recap, to the first unread instead of the newest card",
      {
        ...deferral,
        subject: { _tag: "message", messageId: "msg-4" },
        landing: { _tag: "chat", chatId: "chat-1", messageId: "msg-1" },
      },
      `${chatLink}?message=msg-1`,
    ],
    [
      "a deal over the exact message it came from, not the legacy entry screen",
      {
        ...deferral,
        subject: { _tag: "record", key: "DL-4", kind: "entry" },
        landing: {
          _tag: "record",
          recordKind: "deal",
          key: "DL-4",
          fallback: { chatId: "chat-1", messageId: "msg 4" },
        },
      },
      [`${chatLink}?message=msg%204`, `/kin/env-1/${STORED_ID.defaultOrg}/records/deal/DL-4`],
    ],
    [
      "a task move, to the task over its source notice even without a chat link",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/work/W-4`,
        landing: {
          _tag: "record",
          recordKind: "task",
          key: "W-4",
          fallback: { chatId: "chat-1", messageId: "msg-4" },
        },
      },
      [`${chatLink}?message=msg-4`, `/kin/env-1/${STORED_ID.defaultOrg}/records/task/W-4`],
    ],
    [
      "a task taken back, to the notice instead of Tasks",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/work`,
        subject: { _tag: "tasks" },
        landing: { _tag: "notice", chatId: "chat-1", messageId: "msg-4" },
      },
      `${chatLink}?message=msg-4`,
    ],
    [
      "a device warning over the chat it came in",
      {
        ...deferral,
        landing: { _tag: "device", personId: "zoya", deviceId: "d-1" },
      },
      [chatLink, `/kin/env-1/${STORED_ID.defaultOrg}/people/zoya/devices`],
    ],
    [
      "a mismatched device landing only to the person named on the link",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/people/zoya/devices`,
        landing: { _tag: "device", personId: "someone-else", deviceId: "d-1" },
      },
      `/kin/env-1/${STORED_ID.defaultOrg}/people/zoya/devices`,
    ],
    [
      "a grouped update to Tasks instead of a single legacy record",
      {
        ...deferral,
        subject: { _tag: "record", kind: "task", key: "W-4" },
        landing: {
          _tag: "set",
          title: "Your tasks",
          records: [
            { recordKind: "task", key: "W-4" },
            { recordKind: "task", key: "W-5" },
          ],
        },
      },
      [chatLink, `/kin/env-1/${STORED_ID.defaultOrg}/work`],
    ],
    [
      "a task, to its sheet over the chat",
      { ...deferral, subject: { _tag: "record", key: "W-4", kind: "task" } },
      [chatLink, `/kin/env-1/${STORED_ID.defaultOrg}/records/task/W-4`],
    ],
    [
      "an invoice, to its entry over the chat",
      { ...deferral, subject: { _tag: "record", key: "INV-12", kind: "entry" } },
      [chatLink, `/kin/env-1/${STORED_ID.defaultOrg}/records/entry/INV-12`],
    ],
    [
      "a client, to its page over the chat",
      { ...deferral, subject: { _tag: "record", key: "C-1", kind: "client" } },
      [chatLink, `/kin/env-1/${STORED_ID.defaultOrg}/records/client/C-1`],
    ],
    [
      "a doc, to its page over the chat",
      { ...deferral, subject: { _tag: "record", key: "D-3", kind: "doc" } },
      [chatLink, `/kin/env-1/${STORED_ID.defaultOrg}/docs/D-3`],
    ],
    [
      "several tasks, to Tasks over the chat",
      { ...deferral, subject: { _tag: "tasks" } },
      [chatLink, `/kin/env-1/${STORED_ID.defaultOrg}/work`],
    ],
    [
      "a Waiting on you push",
      { kin: 1, orgId: "kin-default", deepLink: "/kin/env-1/kin-default/waiting" },
      "/kin/env-1/kin-default/waiting",
    ],
    [
      "a dynamic Space push",
      {
        kin: 1,
        orgId: "kin-default",
        deepLink: "/kin/env-1/kin-default/engine/clinic",
      },
      "/kin/env-1/kin-default/engine/clinic",
    ],
    [
      "a dynamic Space record push, stacked over its Space so Back lands in the Space",
      {
        kin: 1,
        orgId: "kin-default",
        deepLink: "/kin/env-1/kin-default/engine/clinic/records/rec-42",
      },
      [
        "/kin/env-1/kin-default/engine/clinic",
        "/kin/env-1/kin-default/engine/clinic/records/rec-42",
      ],
    ],
    [
      "an /app/ Space record push with a chat, stacked over that chat",
      {
        kin: 1,
        orgId: "kin-default",
        chatId: "chat-1",
        deepLink: "/kin/env-1/kin-default/app/clinic/records/rec-42",
      },
      [chatLink, "/kin/env-1/kin-default/engine/clinic/records/rec-42"],
    ],
    [
      "a Space draft push",
      {
        kin: 1,
        orgId: "kin-default",
        deepLink: "/kin/env-1/kin-default/engine/draft-9/draft",
      },
      "/kin/env-1/kin-default/engine/draft-9/draft",
    ],
    [
      "a dynamic engineRecord landing over its fallback chat message",
      {
        ...deferral,
        landing: {
          _tag: "engineRecord",
          space: "clinic",
          record: "rec-7",
          fallback: { chatId: "chat-1", messageId: "msg-8" },
        },
      },
      [`${chatLink}?message=msg-8`, "/kin/env-1/kin-default/engine/clinic/records/rec-7"],
    ],
    [
      "a dynamic engineRecord landing from a chat push without fallback",
      {
        ...deferral,
        landing: { _tag: "engineRecord", space: "stock", record: "item-5" },
      },
      [chatLink, "/kin/env-1/kin-default/engine/stock/records/item-5"],
    ],
    // A subject a later build sends, or one that isn't well formed, still opens the chat.
    [
      "a subject this build doesn't know, to the chat",
      { ...deferral, subject: { _tag: "meeting", meetingId: "m-1" } },
      chatLink,
    ],
    [
      "a malformed key, to the chat",
      { ...deferral, subject: { _tag: "record", key: "../settings", kind: "task" } },
      chatLink,
    ],
    [
      "a retired approval ignores its subject and opens the company’s Chats",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/approvals`,
        subject: { _tag: "record", key: "W-4", kind: "task" },
      },
      `/kin/env-1/${STORED_ID.defaultOrg}/chats`,
    ],
    // Someone's moves on the reader's tasks come in no chat.
    [
      "someone's moves on several of your tasks, to Tasks",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/work`,
      },
      `/kin/env-1/${STORED_ID.defaultOrg}/work`,
    ],
    [
      "someone's move on one task, to it over Tasks",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/work/W-31`,
      },
      [
        `/kin/env-1/${STORED_ID.defaultOrg}/work`,
        `/kin/env-1/${STORED_ID.defaultOrg}/records/task/W-31`,
      ],
    ],
    [
      "being put on a project, to the project",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/projects/P-2`,
      },
      `/kin/env-1/${STORED_ID.defaultOrg}/records/project/P-2`,
    ],
  ])("routes %s", (_name, data, path) => {
    const route = avalonNotificationRoute(response({ data }));
    expect(route?.paths).toEqual(typeof path === "string" ? [path] : path);
    expect(route?.act).toBeNull();
  });

  it.each([
    ["a thread link", { ...deferral, deepLink: "/threads/env-1/thread-1" }],
    ["a protocol-relative link", { ...deferral, deepLink: "//evil.example/avalon/x" }],
    ["an empty segment", { ...deferral, deepLink: `/kin//${STORED_ID.defaultOrg}/chats/chat-1` }],
    ["a blank host", { ...deferral, deepLink: `/kin/%20/${STORED_ID.defaultOrg}/chats/chat-1` }],
    ["a silent withdrawal", { ...deferral, withdraw: [{ topic: "q:card", version: 1 }] }],
    ["a query string", { ...deferral, deepLink: `${chatLink}?next=/settings` }],
    ["an unknown kind", { ...deferral, deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/settings/x` }],
    ["another org's link", { ...deferral, deepLink: "/kin/env-1/other-org/chats/chat-1" }],
    [
      "a link to another chat",
      { ...deferral, deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/chats/chat-2` },
    ],
    ["a dot segment", { ...deferral, deepLink: `/kin/../${STORED_ID.defaultOrg}/chats/chat-1` }],
    [
      "an encoded dot segment",
      { ...deferral, deepLink: `/kin/%2E%2E/${STORED_ID.defaultOrg}/chats/chat-1` },
    ],
    ["a trailing segment", { ...deferral, deepLink: `${chatLink}/extra` }],
    ["another org's approvals", { ...deferral, deepLink: "/kin/env-1/other-org/approvals" }],
    ["another org's Tasks", { ...deferral, deepLink: "/kin/env-1/other-org/work" }],
    [
      "another org's devices",
      { ...deferral, deepLink: "/kin/env-1/other-org/people/zoya/devices" },
    ],
    [
      "a person's other page",
      { ...deferral, deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/people/zoya/notes` },
    ],
    [
      "a link to another approval",
      {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        pendingActionId: "act-1",
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/actions/act-2`,
      },
    ],
    ["a missing version", { ...deferral, kin: undefined }],
    ["malformed JSON", '{"kin":1,'],
    ["an upstream agent push", { environmentId: "env-1", threadId: "thread-1" }],
    ["no data", undefined],
  ])("drops %s", (_name, data) => {
    expect(avalonNotificationRoute(response({ data }))).toBeNull();
  });

  it("turns a deferral button into the card's own widget action", () => {
    const route = avalonNotificationRoute(
      response({ data: deferral, action: "monday", category: "kin.deferral.heads_up" }),
    );
    expect(route).toEqual({
      responseKey: "note-1\u0000monday",
      environmentId: "env-1",
      paths: [chatLink],
      act: {
        widgetId: `deferral:${STORED_ID.defaultOrg}:item-7`,
        revision: 3,
        actionId: "monday",
        value: "item-7",
        clientActionId: "push:note-1:monday",
      },
      chatId: "chat-1",
    });
  });

  it("answers a two-answer question as a tap on its card would", () => {
    const question = {
      kin: 1,
      orgId: STORED_ID.defaultOrg,
      chatId: "chat-1",
      widgetId: "w-ask",
      revision: 1,
      choices: ["option-1", "option-2"],
      subject: { _tag: "message", messageId: "msg-ask" },
      deepLink: chatLink,
    };
    const answer = (action: string, data: object = question) =>
      avalonNotificationRoute(response({ data, action, category: "kin.choice" }));
    for (const [action, optionId] of [
      ["answer_1", "option-1"],
      ["answer_2", "option-2"],
    ] as const)
      expect(answer(action)).toEqual({
        responseKey: `note-1\u0000${action}`,
        environmentId: "env-1",
        // Opened at the card, which shows the answer once the host records it.
        paths: [`${chatLink}?message=msg-ask`],
        act: avalonChoiceActInput(
          { widgetId: AvalonWidgetId.make("w-ask"), revision: 1 },
          optionId,
          `push:note-1:${action}`,
        ),
        chatId: "chat-1",
      });
    // On Android the app draws the banner from FCM's data: the same answer, under FCM's id.
    expect(
      avalonNotificationRoute(
        response({
          data: question,
          action: "answer_2",
          category: "kin.choice",
          identifier: "0:1794096000%fcm",
        }),
      )?.act,
    ).toEqual(
      avalonChoiceActInput(
        { widgetId: AvalonWidgetId.make("w-ask"), revision: 1 },
        "option-2",
        "push:0:1794096000%fcm:answer_2",
      ),
    );
    // The banner itself, or a push without its choices, opens the card and answers nothing.
    expect(answer(AVALON_DEFAULT_ACTION_IDENTIFIER)?.act).toBeNull();
    expect(answer("answer_2", { ...question, choices: undefined })?.act).toBeNull();
    expect(
      answer("answer_1", {
        ...question,
        landing: { _tag: "chat", chatId: "chat-1", messageId: "msg-ask" },
      }),
    ).toEqual(answer("answer_1"));
    // A recap or an unfamiliar destination opens without answering the last card.
    expect(
      answer("answer_1", {
        ...question,
        landing: { _tag: "chat", chatId: "chat-1", messageId: "first" },
      }),
    ).toMatchObject({ paths: [`${chatLink}?message=first`], act: null });
    expect(answer("answer_1", { ...question, landing: { _tag: "future" } })).toMatchObject({
      paths: [`${chatLink}?message=msg-ask`],
      act: null,
    });
    // A build that doesn't know the category opens the card from either button.
    expect(
      avalonNotificationRoute(
        response({ data: question, action: "answer_1", category: "kin.later" }),
      ),
    ).toMatchObject({ paths: [`${chatLink}?message=msg-ask`], act: null });
  });

  it("acts once per delivery and button, whichever path delivers it", () => {
    const monday = (identifier: string, date?: number) =>
      avalonNotificationRoute(
        response({
          data: deferral,
          action: "monday",
          category: "kin.deferral.heads_up",
          identifier,
          ...(date === undefined ? {} : { date }),
        }),
      );
    expect(monday("note-1")?.act?.clientActionId).toBe(monday("note-1")?.act?.clientActionId);
    expect(monday("note-1")?.act?.clientActionId).not.toBe(monday("note-2")?.act?.clientActionId);
    const banner = avalonNotificationRoute(
      response({ data: deferral, category: "kin.deferral.heads_up" }),
    );
    expect(banner?.responseKey).not.toBe(monday("note-1")?.responseKey);
    // A chat's pushes share its collapse id as their identifier; only the date tells them apart.
    const tap = (date: number) =>
      avalonNotificationRoute(
        response({ data: deferral, identifier: "avalon:7d82459c4d43", date }),
      );
    expect(tap(1795000000.25)?.responseKey).toBe(tap(1795000000.25)?.responseKey);
    expect(tap(1795000090.5)?.responseKey).not.toBe(tap(1795000000.25)?.responseKey);
    expect(monday("avalon:7d82459c4d43", 1795000090.5)?.act?.clientActionId).not.toBe(
      monday("avalon:7d82459c4d43", 1795000000.25)?.act?.clientActionId,
    );
  });

  it("shows a deferral's buttons only where its card takes them, on iOS and Android alike", () => {
    const ids = (category: keyof typeof AVALON_NOTIFICATION_CATEGORIES) =>
      AVALON_NOTIFICATION_CATEGORIES[category].map((action) => action.identifier);
    expect(ids("kin.deferral.confirmed")).toEqual([]);
    expect(ids("kin.deferral.heads_up")).toEqual(["start_now", "monday", "cancel"]);
    // Android's banner comes from FCM's data under FCM's id: the same button, the same tap.
    for (const identifier of ["note-1", "0:1794096000%fcm"])
      expect(
        avalonNotificationRoute(
          response({
            data: deferral,
            action: "start_now",
            category: "kin.deferral.heads_up",
            identifier,
          }),
        )?.act?.actionId,
      ).toBe("start_now");
  });

  it.each([
    [
      "an anchor in another chat",
      "monday",
      "kin.deferral.heads_up",
      { ...deferral, landing: { _tag: "chat", chatId: "chat-2", messageId: "msg-2" } },
    ],
    [
      "a malformed device destination",
      "monday",
      "kin.deferral.heads_up",
      { ...deferral, landing: { _tag: "device", personId: "..", deviceId: "d-1" } },
    ],
    ["a button the category doesn't show", "monday", "kin.deferral.confirmed", deferral],
    // An older build registered these; the card no longer takes them, so the card just opens.
    ["an older build's Change", "change", "kin.deferral.confirmed", deferral],
    ["an older build's Just remind me", "remind", "kin.deferral.confirmed", deferral],
    ["Review, which only opens", "review", "kin.approval", deferral],
    [
      "a widget that isn't a deferral",
      "monday",
      "kin.deferral.heads_up",
      { ...deferral, widgetId: "task:1" },
    ],
    [
      "a deferral widget with no item",
      "monday",
      "kin.deferral.heads_up",
      { ...deferral, widgetId: `deferral:${STORED_ID.defaultOrg}:` },
    ],
    [
      "a push without a revision",
      "monday",
      "kin.deferral.heads_up",
      { ...deferral, revision: undefined },
    ],
    [
      "a revision the host can't accept",
      "monday",
      "kin.deferral.heads_up",
      { ...deferral, revision: 0 },
    ],
  ])("opens the chat without acting for %s", (_name, action, category, data) => {
    const route = avalonNotificationRoute(response({ data, action, category }));
    expect(route?.paths).toEqual([chatLink]);
    expect(route?.act).toBeNull();
  });
});

describe("avalonRefusedActionAlert", () => {
  it.each([
    [
      "a card that changed",
      "start_now",
      new AvalonChatError({ reason: "widget_changed", message: "Stale." }),
      { title: "That wasn't done", message: "This card changed. Check it again." },
    ],
    [
      "a tap the person may not make",
      "cancel",
      new AvalonChatError({ reason: "not_allowed", message: "No." }),
      {
        title: "That wasn't done",
        message: "Avalon Flow didn't take that answer. Tell your agent in the chat instead.",
      },
    ],
    [
      "an answer on a question that changed",
      AVALON_CHOICE_CARD_ACTION,
      new AvalonChatError({ reason: "widget_changed", message: "Stale." }),
      { title: "Your answer wasn't recorded" },
    ],
    [
      "a session that lost access",
      "monday",
      new EnvironmentAuthorizationError({
        message: "Sign in again.",
        requiredScope: AuthOrchestrationOperateScope,
      }),
      { title: "That wasn't done", message: "Sign in again." },
    ],
  ])("says what happened to %s", (_name, actionId, failure, expected) => {
    expect(avalonRefusedActionAlert(actionId, failure)).toMatchObject(expected);
  });
});

describe("avalonActionDelivery", () => {
  const host = EnvironmentId.make("env-1");
  const ready = {
    hostEnvironmentId: host,
    targetEnvironmentId: host,
    connected: true,
    inFlight: false,
  };
  it.each([
    ["posts a tap for the connected Avalon host", ready, "post"],
    [
      "drops a tap from another host",
      { ...ready, targetEnvironmentId: EnvironmentId.make("env-2") },
      "drop",
    ],
    [
      "drops another host's tap even while disconnected",
      { ...ready, targetEnvironmentId: EnvironmentId.make("env-2"), connected: false },
      "drop",
    ],
    ["waits until this phone knows its Avalon host", { ...ready, hostEnvironmentId: null }, "wait"],
    ["waits for the host to connect", { ...ready, connected: false }, "wait"],
    ["waits while the same tap is in flight", { ...ready, inFlight: true }, "wait"],
  ] as const)("%s", (_name, input, delivery) => {
    expect(avalonActionDelivery(input)).toBe(delivery);
  });
});

describe("avalonClearedChat", () => {
  const read = {
    kin: 1,
    orgId: STORED_ID.defaultOrg,
    chatId: "chat-1",
    deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/chats/chat-1`,
  };
  it.each([
    ["a read that left the chat with nothing unread", { ...read, cleared: true }, "chat-1"],
    ["a read with something still unread", read, null],
    ["a link to another chat than it names", { ...read, cleared: true, chatId: "chat-2" }, null],
  ] as const)("%s", (_name, body, chatId) => {
    const cleared = avalonClearedChat({ data: { dataString: JSON.stringify(body) }, aps: {} });
    expect(cleared?.chatId ?? null).toBe(chatId);
    if (chatId !== null) expect(cleared?.environmentId).toBe("env-1");
    // Android's background task gets FCM's message, its data map holding the same body.
    const android = avalonClearedChat({
      messageId: "0:1794096000%fcm",
      data: { body: JSON.stringify(body), dataString: JSON.stringify(body) },
      notification: null,
    });
    expect(android).toEqual(cleared);
  });
});

describe("avalonSettledNotificationIds", () => {
  it("picks this host's notifications for settled chats only", () => {
    const note = (identifier: string, data: unknown) => ({
      request: { identifier, content: { data } },
    });
    const message = (chatId: string, environmentId = "env-1") => ({
      kin: 1,
      orgId: STORED_ID.defaultOrg,
      chatId,
      deepLink: `/kin/${environmentId}/${STORED_ID.defaultOrg}/chats/${chatId}`,
    });
    const presented = [
      note("read", message("chat-1")),
      note("unread", message("chat-2")),
      note("read-card", { ...deferral, chatId: "chat-1" }),
      note("other-host", message("chat-1", "env-2")),
      // Upstream's thread notifications, and an approval no chat asked for.
      note("t3", { deepLink: "/threads/1" }),
      note("approval", {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/approvals`,
      }),
      // A remote push's data arrives as a JSON string.
      note("read-json", JSON.stringify(message("chat-1"))),
      // One that names its topic is the host's to settle: a question in a read chat still waits.
      note("question-open", { ...message("chat-1"), topic: "q:q-7", version: 1 }),
      note("chat-topic", { ...message("chat-1"), topic: "c:chat-1", version: 2 }),
    ];
    expect(
      avalonSettledNotificationIds(presented, EnvironmentId.make("env-1"), (id) => id === "chat-1"),
    ).toEqual(["read", "read-card", "read-json"]);
  });
});

describe("avalonWithdrawal", () => {
  const silent = {
    kin: 1,
    orgId: STORED_ID.defaultOrg,
    deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/work`,
    withdraw: [
      { topic: "c:chat-1", version: 3 },
      { topic: "w:card-7", version: 1 },
    ],
    badge: 4,
  } as { [key: string]: unknown; badge?: number };
  it.each([
    ["a host's withdrawal", silent, silent.withdraw],
    [
      "a read's badge, from a host before topics",
      { ...silent, withdraw: undefined, badge: undefined },
      null,
    ],
    ["only the badge moved", { ...silent, withdraw: undefined, badge: 2 }, []],
    ["nothing to withdraw", { ...silent, withdraw: [], badge: undefined }, null],
    ["a topic that isn't one", { ...silent, withdraw: [{ topic: "chat 1", version: 1 }] }, null],
    ["a topic with no version", { ...silent, withdraw: ["c:chat-1"] }, null],
    ["a link that is no Avalon path", { ...silent, deepLink: "/threads/1" }, null],
  ] as const)("%s", (_name, body, withdraw) => {
    const ios = avalonWithdrawal({ data: { dataString: JSON.stringify(body) }, aps: {} });
    expect(ios?.withdraw ?? null).toEqual(withdraw);
    expect(ios?.badge).toBe(withdraw === null ? undefined : body.badge);
    if (withdraw !== null) expect(ios?.environmentId).toBe("env-1");
    const android = avalonWithdrawal({
      messageId: "0:1794096000%fcm",
      data: { body: JSON.stringify(body), dataString: JSON.stringify(body) },
      notification: null,
    });
    expect(android).toEqual(ios);
  });
});

describe("avalonWithdrawnIds", () => {
  it("removes this host's notifications the host settled, and keeps the rest", () => {
    const note = (identifier: string, data: unknown) => ({
      request: { identifier, content: { data } },
    });
    const about = (
      topic: string | undefined,
      environmentId = "env-1",
      orgId: string = STORED_ID.defaultOrg,
      version = 1,
    ) => ({
      kin: 1,
      orgId,
      chatId: "chat-1",
      deepLink: `/kin/${environmentId}/${orgId}/chats/chat-1`,
      ...(topic === undefined ? {} : { topic, version }),
    });
    const presented = [
      note("chat", about("c:chat-1")),
      note("card", JSON.stringify(about("w:card-7", "env-1", STORED_ID.defaultOrg, 2))),
      note("question", about("q:q-1")),
      // Shown after the withdrawal below was sent: a newer push about the same thing.
      note("approval-v4", about("a:act-1", "env-1", STORED_ID.defaultOrg, 4)),
      // Sent before this build matched by topic, from another host, and upstream's own.
      note("older", about(undefined)),
      note("other-host", about("c:chat-1", "env-2")),
      note("other-org", about("c:chat-1", "env-1", "other-org")),
      note("t3", { deepLink: "/threads/1" }),
    ];
    const env = EnvironmentId.make("env-1");
    const here = { environmentId: env, orgId: AvalonOrgId.make(STORED_ID.defaultOrg) };
    // What the phone asks about: only this host's topics.
    expect(avalonDeliveredTopics(presented, env).map((one) => [one.topic, one.version])).toEqual([
      ["c:chat-1", 1],
      ["w:card-7", 2],
      ["q:q-1", 1],
      ["a:act-1", 4],
      ["c:chat-1", 1],
    ]);
    // The host's answer: the chat was read and the card answered, at or after what is shown; the
    // question still waits; the approval was withdrawn at version 3, before version 4 was sent.
    // The same chat id in another company on this host is not touched.
    const withdrawn = (topic: string, version: number) => ({
      topic: topic as AvalonPushTopic,
      version,
    });
    expect(
      avalonWithdrawnIds(presented, here, [
        withdrawn("c:chat-1", 1),
        withdrawn("w:card-7", 5),
        withdrawn("a:act-1", 3),
        withdrawn("a:never-shown", 1),
      ]),
    ).toEqual(["chat", "card"]);
    // Withdrawn at an older version than the one shown: kept.
    expect(avalonWithdrawnIds(presented, here, [withdrawn("w:card-7", 1)])).toEqual([]);
    expect(avalonWithdrawnIds(presented, here, [])).toEqual([]);
  });
});

describe("avalonIsSilentPush", () => {
  const delivered = (content: object) => ({ request: { identifier: "n", content } });
  const data = {
    kin: 1,
    orgId: STORED_ID.defaultOrg,
    deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/work`,
  };
  it.each([
    [
      "a withdrawal, drawn by nothing",
      { title: null, body: null, data: { ...data, withdraw: [{ topic: "c:chat-1", version: 1 }] } },
      true,
    ],
    [
      "a read's badge as Android gets it",
      { title: "", body: "", data: JSON.stringify(data) },
      true,
    ],
    ["a message", { title: "Finance · 2 new", body: "Invoice 15 is late", data }, false],
    [
      "upstream's own silent push",
      { title: null, body: null, data: { deepLink: "/threads/1" } },
      false,
    ],
  ] as const)("%s", (_name, content, silent) => {
    expect(avalonIsSilentPush(delivered(content))).toBe(silent);
  });
});

describe("avalonReconcileRemovals", () => {
  it("removes what the host settled, and what it forgot once older than a week", () => {
    const now = Date.parse("2026-11-23T12:00:00Z");
    const day = 24 * 60 * 60 * 1000;
    // iOS gives a notification's date in seconds, Android in milliseconds.
    const note = (identifier: string, topic: string, daysOld: number, seconds = false) => ({
      date: seconds ? (now - daysOld * day) / 1000 : now - daysOld * day,
      request: {
        identifier,
        content: {
          data: {
            kin: 1,
            orgId: STORED_ID.defaultOrg,
            deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/work`,
            topic,
            version: 1,
          },
        },
      },
    });
    const presented = [
      note("settled", "w:card-1", 1),
      note("forgotten-old", "a:act-1", 8),
      // The host may simply not be the one that sent it: younger than a week, it stays.
      note("forgotten-young", "a:act-2", 3),
      note("standing", "q:q-1", 9),
      note("forgotten-old-ios", "a:act-1", 8, true),
      note("forgotten-young-ios", "a:act-2", 0, true),
    ];
    const here = {
      environmentId: EnvironmentId.make("env-1"),
      orgId: AvalonOrgId.make(STORED_ID.defaultOrg),
    };
    expect(
      avalonReconcileRemovals(
        presented,
        here,
        {
          remove: [{ topic: "w:card-1" as AvalonPushTopic, version: 1 }],
          unknown: ["a:act-1", "a:act-2"] as Array<AvalonPushTopic>,
        },
        now,
      ),
    ).toEqual(["settled", "forgotten-old", "forgotten-old-ios"]);
  });
});

describe("avalonIncomingSettled", () => {
  const arriving = (topic: string | undefined, version = 2) => ({
    date: Date.parse("2026-11-23T12:00:00Z"),
    request: {
      identifier: "avalon:t:abc",
      content: {
        data: {
          kin: 1,
          orgId: STORED_ID.defaultOrg,
          deepLink: `/kin/env-1/${STORED_ID.defaultOrg}/work`,
          ...(topic === undefined ? {} : { topic, version }),
        },
      },
    },
  });
  const env = EnvironmentId.make("env-1");
  it("asks the host about the push that just arrived, and hides it only if it is settled", async () => {
    const asked: Array<unknown> = [];
    const answer =
      (remove: Array<{ topic: AvalonPushTopic; version: number }>) => (input: unknown) => {
        asked.push(input);
        return Promise.resolve({ remove, unknown: [] });
      };
    // Settled while it was on its way: not shown.
    expect(
      await avalonIncomingSettled(
        arriving("q:q-1"),
        env,
        answer([{ topic: "q:q-1" as AvalonPushTopic, version: 2 }]),
      ),
    ).toBe(true);
    expect(asked).toEqual([{ orgId: STORED_ID.defaultOrg, topics: ["q:q-1"] }]);
    // An older version settled; this newer one still stands.
    expect(
      await avalonIncomingSettled(
        arriving("q:q-1", 3),
        env,
        answer([{ topic: "q:q-1" as AvalonPushTopic, version: 2 }]),
      ),
    ).toBe(false);
    expect(await avalonIncomingSettled(arriving("q:q-1"), env, answer([]))).toBe(false);
    // No answer in time: shown.
    expect(await avalonIncomingSettled(arriving("q:q-1"), env, () => Promise.resolve(null))).toBe(
      false,
    );
    // Nothing to ask about another host's, or a push with no topic.
    asked.length = 0;
    expect(await avalonIncomingSettled(arriving(undefined), env, answer([]))).toBe(false);
    expect(
      await avalonIncomingSettled(arriving("q:q-1"), EnvironmentId.make("env-2"), answer([])),
    ).toBe(false);
    expect(asked).toEqual([]);
  });
});
