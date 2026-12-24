import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { NonNegativeInt } from "./baseSchemas.ts";
import { AvalonActionId } from "./avalonApprovals.ts";
import { AvalonChatId, AvalonOrgId, AvalonWidgetId } from "./avalonChat.ts";
import {
  AvalonPushCategory,
  AvalonPushData,
  AvalonPushRegisterDeviceInput,
  AvalonPushSubject,
} from "./avalonPush.ts";

// The schemas as phones already in use decode them, from before `kin.choice`.
const OldAvalonPushCategory = Schema.Literals([
  "kin.approval",
  "kin.deferral.confirmed",
  "kin.deferral.heads_up",
  "kin.message",
]);
const OldAvalonPushData = Schema.Struct({
  kin: Schema.Literal(1),
  orgId: AvalonOrgId,
  chatId: Schema.optional(AvalonChatId),
  widgetId: Schema.optional(AvalonWidgetId),
  revision: Schema.optional(NonNegativeInt),
  pendingActionId: Schema.optional(AvalonActionId),
  cleared: Schema.optional(Schema.Literal(true)),
  subject: Schema.optional(AvalonPushSubject),
  deepLink: Schema.String.check(
    Schema.makeFilter((value: string) => /^\/kin\/[A-Za-z0-9._~%/-]+$/.test(value), {
      expected: "a /kin/ app path",
    }),
  ),
});

const isCategory = Schema.is(AvalonPushCategory);
const wasCategory = Schema.is(OldAvalonPushCategory);
const decodeOld = Schema.decodeUnknownSync(OldAvalonPushData);
const decode = Schema.decodeUnknownSync(AvalonPushData);

describe("a two-answer question's push", () => {
  const data = {
    kin: 1,
    orgId: "org_01",
    chatId: "chat_dm",
    widgetId: "w_ask",
    revision: 1,
    choices: ["option-1", "option-2"],
    deepLink: "/kin/env/org_01/chats/chat_dm",
  };

  it("is a plain banner, opening its chat, on a build that doesn't know it", () => {
    expect(isCategory("kin.choice")).toBe(true);
    expect(wasCategory("kin.choice")).toBe(false);
    expect(decodeOld(data)).toEqual({
      kin: 1,
      orgId: "org_01",
      chatId: "chat_dm",
      widgetId: "w_ask",
      revision: 1,
      deepLink: "/kin/env/org_01/chats/chat_dm",
    });
    expect(decode(data).choices).toEqual(["option-1", "option-2"]);
  });
});

describe("notification landings", () => {
  const oldData = {
    kin: 1,
    orgId: "org_01",
    deepLink: "/kin/env/org_01/work",
  };
  const roundTrip = Schema.encodeSync(AvalonPushData);

  it.each([
    { _tag: "chat", chatId: "chat_dm", messageId: "m_1" },
    { _tag: "bell" },
    { _tag: "bell", to: { _tag: "record", key: "tasks:1", kind: "record", space: "tasks" } },
    { _tag: "bell", to: { _tag: "device", personId: "person_01", deviceId: "session_01" } },
  ])("round-trips %j and preserves the old route", (landing) => {
    const data = { ...oldData, landing };
    expect(roundTrip(decode(data))).toEqual(data);
    expect(decodeOld(data)).toEqual(oldData);
    expect(decode(oldData)).toEqual(oldData);
  });
});

describe("registering a phone", () => {
  const decodeRegister = Schema.decodeUnknownExit(AvalonPushRegisterDeviceInput);
  const input = { orgId: "org_01", apsEnvironment: "production" };
  it.each([
    ["an iPhone's APNs token", "ios", "a".repeat(64), true],
    [
      "an Android phone's FCM token, in mixed case",
      "android",
      "dQw4w9WgXcQ:APA91bH-Mixed_Case-0123456789",
      true,
    ],
    ["a token with spaces", "android", "not a token at all, with spaces in it", false],
    ["a token too short to be either", "android", "abc:def", false],
    ["a platform Avalon can't reach", "windows", "a".repeat(64), false],
  ] as const)("%s", (_name, platform, token, ok) => {
    expect(decodeRegister({ ...input, platform, token })._tag).toBe(ok ? "Success" : "Failure");
  });
});
